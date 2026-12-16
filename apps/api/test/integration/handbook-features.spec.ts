import 'reflect-metadata';
import { getModelToken } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import request from 'supertest';
import type { Server } from 'node:http';

import { Role } from '../../src/common/constants/roles.enum';
import { Permission, StaffRole } from '../../src/common/constants/permissions';
import { OrderStatus } from '../../src/common/constants/order-status.enum';
import {
  Notification,
  NotificationDocument,
  NotificationType,
} from '../../src/database/schemas/notification.schema';
import { Order, OrderDocument } from '../../src/database/schemas/order.schema';
import { Vendor, VendorDocument } from '../../src/database/schemas/vendor.schema';
import {
  DeliveryPartner,
  DeliveryPartnerDocument,
  KycStatus,
  PartnerStatus,
  VehicleType,
} from '../../src/database/schemas/delivery-partner.schema';
import { RealtimeService } from '../../src/realtime/realtime.service';
import { OrderNotifierService } from '../../src/modules/notifications/order-notifier.service';
import { TestContext, closeTestApp, createTestApp, nextIp } from '../utils/test-app';
import {
  SeededStore,
  StoreSeeder,
  runPassword,
  uniquePhone,
} from '../utils/store-fixtures';

const PASSWORD = runPassword();
const NEAR = { lat: 18.521, lng: 73.857 };

/**
 * ════════════════════════════════════════════════════════════════════════
 *  THE MOBILE-APP HANDBOOK GAPS
 * ════════════════════════════════════════════════════════════════════════
 *
 * Support tickets & FAQs, the body-addressed cart/wishlist routes, the
 * store settings fields, auto-accept, order notifications, and the store
 * floor (attendance, leave, pager, notices, chat, access requests).
 */
describe('Handbook features (integration)', () => {
  let ctx: TestContext;
  let server: Server;
  let seed: StoreSeeder;
  let orders: Model<OrderDocument>;
  let vendors: Model<VendorDocument>;
  let notifications: Model<NotificationDocument>;
  let partners: Model<DeliveryPartnerDocument>;

  let alpha: SeededStore;
  let bravo: SeededStore;
  let adminToken: string;

  const as = (token: string, method: 'get' | 'post' | 'put' | 'patch' | 'delete', path: string) =>
    seed.as(token, method, path);

  async function customer(): Promise<{ id: string; token: string }> {
    const user = await seed.user(Role.CUSTOMER, null);
    return { id: user._id.toString(), token: await seed.token(user.phone) };
  }

  async function hire(
    store: SeededStore,
    staffRole: StaffRole,
    permissions?: Permission[],
  ): Promise<{ id: string; token: string }> {
    const phone = uniquePhone();
    const password = runPassword();
    const res = await as(store.ownerToken, 'post', '/vendor/staff').send({
      name: `${staffRole} ${phone.slice(-4)}`,
      phone,
      password,
      staffRole,
      ...(permissions ? { permissions } : {}),
    });
    expect(res.status).toBe(201);
    return { id: res.body.id as string, token: await seed.token(phone, password) };
  }

  async function codOrder(token: string, store: SeededStore): Promise<string> {
    const address = await as(token, 'post', '/addresses').send({
      label: 'Home',
      line1: '12 Test Cross',
      city: 'Pune',
      state: 'Maharashtra',
      pincode: '411001',
      lat: NEAR.lat,
      lng: NEAR.lng,
      phone: '9800000000',
    });
    expect(address.status).toBe(201);
    const added = await as(token, 'post', '/cart').send({
      vendorId: store.vendorId,
      productId: store.products[0]?.id,
      qty: 1,
    });
    expect(added.status).toBe(201);
    const placed = await as(token, 'post', '/checkout')
      .set('Idempotency-Key', `hb-${Date.now()}-${Math.random()}`)
      .send({ vendorId: store.vendorId, addressId: address.body.id, paymentMethod: 'cod' });
    expect(placed.status).toBe(201);
    return placed.body.order.id as string;
  }

  beforeAll(async () => {
    ctx = await createTestApp();
    server = ctx.app.getHttpServer() as Server;
    seed = new StoreSeeder(ctx, PASSWORD);
    orders = ctx.app.get(getModelToken(Order.name));
    vendors = ctx.app.get(getModelToken(Vendor.name));
    notifications = ctx.app.get(getModelToken(Notification.name));
    partners = ctx.app.get(getModelToken(DeliveryPartner.name));

    alpha = await seed.store('Alpha', [{ name: 'Alpha Rice', price: 6_000, mrp: 7_000 }]);
    bravo = await seed.store('Bravo', [{ name: 'Bravo Dal', price: 9_000, mrp: 9_500 }]);
    const admin = await seed.user(Role.ADMIN, null);
    adminToken = await seed.token(admin.phone);
  }, 240_000);

  afterAll(async () => {
    if (ctx) await closeTestApp(ctx);
  });

  // ══════════════════════════════════════════════════════════════════
  describe('support', () => {
    it('serves FAQs without a token, filtered by app and search', async () => {
      const all = await request(server).get('/support/faqs').set('X-Forwarded-For', nextIp());
      expect(all.status).toBe(200);
      expect(all.body.length).toBeGreaterThan(5);

      const rider = await request(server)
        .get('/support/faqs?audience=delivery')
        .set('X-Forwarded-For', nextIp());
      expect(rider.body.every((faq: { audience: string }) => ['all', 'delivery'].includes(faq.audience))).toBe(true);

      const search = await request(server).get('/support/faqs?q=refund').set('X-Forwarded-For', nextIp());
      expect(search.body.length).toBeGreaterThan(0);
    });

    it('an admin replaces the FAQs; a customer cannot', async () => {
      const shopper = await customer();
      const body = { faqs: [{ category: 'orders', question: 'Is this a test?', answer: 'Yes it is.' }] };
      expect((await as(shopper.token, 'put', '/admin/support/faqs').send(body)).status).toBe(403);

      const saved = await as(adminToken, 'put', '/admin/support/faqs').send(body);
      expect(saved.status).toBe(200);
      const read = await request(server).get('/support/faqs').set('X-Forwarded-For', nextIp());
      expect(read.body).toEqual([
        expect.objectContaining({ question: 'Is this a test?', audience: 'all' }),
      ]);
    });

    it('a ticket on your own order lands in the ops queue; the admin reply comes back as support + a notification', async () => {
      const shopper = await customer();
      const orderId = await codOrder(shopper.token, alpha);

      const opened = await as(shopper.token, 'post', '/support/tickets').send({
        type: 'late',
        subject: 'Where is my order?',
        message: 'It said 20 minutes.',
        orderId,
      });
      expect(opened.status).toBe(201);
      expect(opened.body).toMatchObject({
        status: 'open',
        order: { id: orderId },
        messages: [{ from: 'me', body: 'It said 20 minutes.' }],
      });
      const ticketId = opened.body.id as string;

      // Another customer: 404, and the ticket is not in their list.
      const stranger = await customer();
      expect((await as(stranger.token, 'get', `/support/tickets/${ticketId}`)).status).toBe(404);
      expect((await as(stranger.token, 'get', '/support/tickets')).body.meta.total).toBe(0);
      // Nor can they attach someone else's order.
      expect(
        (await as(stranger.token, 'post', '/support/tickets').send({ subject: 'Hmm', message: 'x', orderId })).status,
      ).toBe(404);

      // The admin sees it in the existing queue, with who raised it.
      const queue = await as(adminToken, 'get', `/admin/ops/issues/${ticketId}`);
      expect(queue.status).toBe(200);
      expect(queue.body).toMatchObject({ raisedByUserId: shopper.id, raisedByRole: Role.CUSTOMER });

      const replied = await as(adminToken, 'post', `/admin/ops/issues/${ticketId}/messages`).send({ body: 'Rider is 2 minutes away.' });
      expect(replied.status).toBe(200);

      const mine = await as(shopper.token, 'get', `/support/tickets/${ticketId}`);
      expect(mine.body.messages.map((m: { from: string }) => m.from)).toEqual(['me', 'support']);
      expect(mine.body.awaitingYou).toBe(true);
      expect(
        await notifications.countDocuments({
          userId: new Types.ObjectId(shopper.id),
          type: NotificationType.SUPPORT_UPDATE,
        }),
      ).toBe(1);

      // Resolve, then a customer reply reopens it.
      await as(adminToken, 'patch', `/admin/ops/issues/${ticketId}`).send({ status: 'resolved', resolution: 'Delivered.' });
      const reopened = await as(shopper.token, 'post', `/support/tickets/${ticketId}/messages`).send({ body: 'Not yet!' });
      expect(reopened.status).toBe(201);
      expect(reopened.body.status).toBe('open');
    });

    it("accepts the mobile app's names: `description` for the first message, `?status=` for the filter", async () => {
      const shopper = await customer();
      const opened = await as(shopper.token, 'post', '/support/tickets').send({
        type: 'payment',
        subject: 'Payment issue',
        description: 'Money debited, order not placed.',
      });
      expect(opened.status).toBe(201);
      expect(opened.body.messages).toEqual([
        expect.objectContaining({ from: 'me', body: 'Money debited, order not placed.' }),
      ]);

      // Neither field, or a blank one → 400.
      expect((await as(shopper.token, 'post', '/support/tickets').send({ subject: 'Hello' })).status).toBe(400);
      expect(
        (await as(shopper.token, 'post', '/support/tickets').send({ subject: 'Hello', description: '   ' })).status,
      ).toBe(400);

      const open = await as(shopper.token, 'get', '/support/tickets?status=open&page=1&limit=10');
      expect(open.status).toBe(200);
      expect(open.body.meta.total).toBe(1);
      expect((await as(shopper.token, 'get', '/support/tickets?status=closed')).body.meta.total).toBe(0);
      expect((await as(shopper.token, 'get', '/support/tickets?status=bogus')).status).toBe(400);
    });

    it('a store employee and the owner can open tickets too', async () => {
      const biller = await hire(alpha, StaffRole.BILLER);
      expect(
        (await as(biller.token, 'post', '/support/tickets').send({ subject: 'Printer', message: 'POS printer jammed' })).status,
      ).toBe(201);
      expect(
        (await as(alpha.ownerToken, 'post', '/support/tickets').send({ subject: 'Payout', message: 'When?' })).status,
      ).toBe(201);
    });
  });

  // ══════════════════════════════════════════════════════════════════
  describe("the Smart-Mart app's contract (alignment handoff)", () => {
    it('login returns the account status; addresses carry flat lat/lng', async () => {
      const user = await seed.user(Role.CUSTOMER, null);
      const login = await seed.login(user.phone);
      expect(login.status).toBe(200);
      expect(login.body.user.status).toBe('active');

      const token = login.body.accessToken as string;
      const created = await as(token, 'post', '/addresses').send({
        line1: '4 Flat Lane',
        city: 'Pune',
        pincode: '411001',
        lat: NEAR.lat,
        lng: NEAR.lng,
        phone: '9800000000',
      });
      expect(created.status).toBe(201);
      expect(created.body).toMatchObject({ lat: NEAR.lat, lng: NEAR.lng, location: NEAR });
    });

    it('GET /orders filters on comma-separated statuses, any case', async () => {
      const shopper = await customer();
      const kept = await codOrder(shopper.token, alpha);
      const cancelled = await codOrder(shopper.token, alpha);
      await as(shopper.token, 'post', `/orders/${cancelled}/cancel`).send({ reason: 'Changed my mind' });

      const open = await as(shopper.token, 'get', '/orders?status=placed,accepted');
      expect(open.status).toBe(200);
      expect(open.body.data.map((o: { id: string }) => o.id)).toEqual([kept]);
      const gone = await as(shopper.token, 'get', '/orders?status=CANCELLED');
      expect(gone.body.data.map((o: { id: string }) => o.id)).toEqual([cancelled]);
      expect((await as(shopper.token, 'get', '/orders')).body.meta.total).toBe(2);
      expect((await as(shopper.token, 'get', '/orders?status=placed,bogus')).status).toBe(400);
    });

    it('GET /stores/:id/reviews lists order ratings without any customer id', async () => {
      const shopper = await customer();
      const orderId = await codOrder(shopper.token, bravo);
      await orders
        .updateOne(
          { _id: new Types.ObjectId(orderId) },
          { $set: { status: OrderStatus.DELIVERED, deliveredAt: new Date() } },
        )
        .exec();
      const rated = await as(shopper.token, 'post', `/orders/${orderId}/rating`).send({
        storeRating: 4,
        comment: 'Fresh dal',
      });
      expect(rated.status).toBeLessThan(300);

      const page = await request(server)
        .get(`/stores/${bravo.vendorId}/reviews`)
        .set('X-Forwarded-For', nextIp());
      expect(page.status).toBe(200);
      expect(page.body.summary).toEqual({ average: 4, count: 1 });
      expect(page.body.data).toEqual([
        expect.objectContaining({ rating: 4, comment: 'Fresh dal', verifiedPurchase: true }),
      ]);
      const raw = JSON.stringify(page.body);
      expect(raw).not.toContain(shopper.id);
      expect(raw).not.toContain(orderId);

      const unknown = await request(server)
        .get(`/stores/${new Types.ObjectId().toString()}/reviews`)
        .set('X-Forwarded-For', nextIp());
      expect(unknown.status).toBe(404);
    });

    it("the store's accept / packing / ready moves reach the order room live", async () => {
      const shopper = await customer();
      const orderId = await codOrder(shopper.token, alpha);
      const realtime = ctx.app.get(RealtimeService);
      const emit = jest.spyOn(realtime, 'emitToOrder');
      try {
        expect((await as(alpha.ownerToken, 'patch', `/vendor/orders/${orderId}/accept`).send({ etaMinutes: 12 })).status).toBe(200);
        expect((await as(alpha.ownerToken, 'patch', `/vendor/orders/${orderId}/status`).send({ status: 'PACKING' })).status).toBe(200);

        const events = emit.mock.calls.filter(([id]) => id === orderId).map(([, event, payload]) => [event, payload]);
        expect(events).toEqual([
          ['order.status_changed', expect.objectContaining({ from: 'PLACED', to: 'ACCEPTED', actorRole: Role.VENDOR })],
          ['order.accepted', expect.objectContaining({ status: 'ACCEPTED', etaMinutes: 12 })],
          ['order.status_changed', expect.objectContaining({ from: 'ACCEPTED', to: 'PACKING' })],
        ]);
      } finally {
        emit.mockRestore();
      }
    });

    it('PATCH /delivery/availability stores lat/lng for an idle rider; one without the other is 400', async () => {
      const user = await seed.user(Role.DELIVERY, null);
      const partner = await partners.create({
        userId: user._id,
        vehicleType: VehicleType.SCOOTER,
        status: PartnerStatus.ACTIVE,
      });
      const token = await seed.token(user.phone);

      // Going online needs verified KYC (the dispatcher's own filter).
      const unverified = await as(token, 'patch', '/delivery/availability').send({
        isOnline: true,
        isAvailable: true,
      });
      expect(unverified.status).toBe(403);
      expect(unverified.body.errors.code).toBe('KYC_NOT_VERIFIED');
      await partners.updateOne({ _id: partner._id }, { $set: { kycStatus: KycStatus.VERIFIED } });

      const online = await as(token, 'patch', '/delivery/availability').send({
        isOnline: true,
        isAvailable: true,
        lat: NEAR.lat,
        lng: NEAR.lng,
      });
      expect(online.status).toBe(200);
      const saved = await partners.findById(partner._id).lean().exec();
      expect(saved?.currentLocation?.coordinates).toEqual([NEAR.lng, NEAR.lat]);
      expect(saved?.locationAt).toBeInstanceOf(Date);

      const half = await as(token, 'patch', '/delivery/availability').send({
        isOnline: true,
        isAvailable: true,
        lat: NEAR.lat,
      });
      expect(half.status).toBe(400);
    });
  });

  // ══════════════════════════════════════════════════════════════════
  describe('cart and wishlist body routes', () => {
    it('PATCH /cart sets and removes a line; POST/DELETE /wishlist save and unsave', async () => {
      const shopper = await customer();
      const productId = bravo.products[0]?.id as string;

      expect((await as(shopper.token, 'post', '/cart').send({ vendorId: bravo.vendorId, productId, qty: 1 })).status).toBe(201);
      const set = await as(shopper.token, 'patch', '/cart').send({ productId, qty: 3 });
      expect(set.status).toBe(200);
      expect(set.body.items[0].qty).toBe(3);
      const removed = await as(shopper.token, 'patch', '/cart').send({ productId, qty: 0 });
      expect(removed.body.items ?? []).toHaveLength(0);

      expect((await as(shopper.token, 'post', '/wishlist').send({ productId })).status).toBe(200);
      expect((await as(shopper.token, 'get', '/wishlist')).body).toHaveLength(1);
      expect((await as(shopper.token, 'delete', '/wishlist')).status).toBe(400);
      expect((await as(shopper.token, 'delete', `/wishlist?productId=${productId}`)).status).toBe(200);
      expect((await as(shopper.token, 'get', '/wishlist')).body).toHaveLength(0);
    });
  });

  // ══════════════════════════════════════════════════════════════════
  describe('store settings', () => {
    it('saves GSTIN, FSSAI, contact, tagline and address extras; rejects a bad GSTIN', async () => {
      const res = await as(bravo.ownerToken, 'put', '/vendor/profile').send({
        tagline: 'Fresh every morning',
        primaryCategory: 'Grocery',
        gstin: '27aapfu0939f1zv',
        fssaiLicense: '11223344556677',
        contact: { ownerName: 'Bravo Owner', whatsapp: '9876500000' },
        address: {
          line1: '1 Market Lane',
          city: 'Pune',
          state: 'Maharashtra',
          pincode: '411001',
          unit: 'Shop 4',
          landmark: 'Near the bus depot',
        },
      });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        tagline: 'Fresh every morning',
        gstin: '27AAPFU0939F1ZV',
        contact: { ownerName: 'Bravo Owner', whatsapp: '9876500000', phone: null },
        address: { unit: 'Shop 4', landmark: 'Near the bus depot' },
      });

      expect((await as(bravo.ownerToken, 'put', '/vendor/profile').send({ gstin: 'NOT-A-GSTIN' })).status).toBe(400);
      expect((await as(bravo.ownerToken, 'put', '/vendor/profile').send({ tagline: 'x'.repeat(151) })).status).toBe(400);

      const store = await request(server).get(`/stores/${bravo.slug}`).set('X-Forwarded-For', nextIp());
      expect(store.body).toMatchObject({ tagline: 'Fresh every morning', holiday: null });
    });

    it('"false" as a string is a 400, never an open shutter', async () => {
      const res = await as(bravo.ownerToken, 'patch', '/vendor/store/status').send({ isOpen: 'false' });
      expect(res.status).toBe(400);
    });

    it('a holiday pause closes the store and blocks reopening until it ends', async () => {
      const paused = await as(bravo.ownerToken, 'put', '/vendor/store/vacation').send({
        active: true,
        until: '2027-01-05',
        note: 'Family wedding',
      });
      expect(paused.status).toBe(200);
      expect(paused.body).toMatchObject({ isOpen: false, vacation: { active: true, note: 'Family wedding' } });

      expect((await as(bravo.ownerToken, 'patch', '/vendor/store/status').send({ isOpen: true })).status).toBe(400);
      const store = await request(server).get(`/stores/${bravo.slug}`).set('X-Forwarded-For', nextIp());
      expect(store.body.holiday).toMatchObject({ note: 'Family wedding' });

      await as(bravo.ownerToken, 'put', '/vendor/store/vacation').send({ active: false });
      expect((await as(bravo.ownerToken, 'patch', '/vendor/store/status').send({ isOpen: true })).status).toBe(200);
    });

    it('auto-accept moves a COD order straight to ACCEPTED', async () => {
      expect((await as(alpha.ownerToken, 'put', '/vendor/profile').send({ autoAcceptOrders: true })).status).toBe(200);
      const shopper = await customer();
      const orderId = await codOrder(shopper.token, alpha);

      const order = await orders.findById(orderId).lean();
      expect(order?.status).toBe(OrderStatus.ACCEPTED);
      expect(order?.statusHistory.at(-1)).toMatchObject({ from: OrderStatus.PLACED, to: OrderStatus.ACCEPTED });

      await as(alpha.ownerToken, 'put', '/vendor/profile').send({ autoAcceptOrders: false });
      const next = await codOrder((await customer()).token, alpha);
      expect((await orders.findById(next).lean())?.status).toBe(OrderStatus.PLACED);
    });
  });

  // ══════════════════════════════════════════════════════════════════
  describe('order notifications', () => {
    it('tells the customer and the whole store team once, however often the event is seen', async () => {
      const packer = await hire(bravo, StaffRole.ORDERS);
      const biller = await hire(bravo, StaffRole.BILLER); // no orders.view
      const shopper = await customer();
      const orderId = await codOrder(shopper.token, bravo);
      const notifier = ctx.app.get(OrderNotifierService);

      const order = await orders.findById(orderId).lean();
      await notifier.handle(order as never);
      await notifier.handle(order as never);

      const count = (userId: string, type: NotificationType) =>
        notifications.countDocuments({ userId: new Types.ObjectId(userId), type });
      expect(await count(shopper.id, NotificationType.ORDER_PLACED)).toBe(1);
      expect(await count(bravo.ownerId, NotificationType.STORE_NEW_ORDER)).toBe(1);
      expect(await count(packer.id, NotificationType.STORE_NEW_ORDER)).toBe(1);
      expect(await count(biller.id, NotificationType.STORE_NEW_ORDER)).toBe(0);

      const accepted = await as(bravo.ownerToken, 'patch', `/vendor/orders/${orderId}/accept`).send({});
      expect(accepted.status).toBe(200);
      await notifier.handle((await orders.findById(orderId).lean()) as never);
      expect(await count(shopper.id, NotificationType.ORDER_ACCEPTED)).toBe(1);

      const inbox = await as(shopper.token, 'get', '/notifications?category=orders');
      expect(inbox.body.data.map((row: { type: string }) => row.type)).toEqual([
        NotificationType.ORDER_ACCEPTED,
        NotificationType.ORDER_PLACED,
      ]);
      expect(inbox.body.data[0].data.orderId).toBe(orderId);
      expect((await as(shopper.token, 'get', '/notifications?category=offers')).body.data).toHaveLength(0);
    });
  });

  // ══════════════════════════════════════════════════════════════════
  describe('store floor', () => {
    let manager: { id: string; token: string };
    let packer: { id: string; token: string };
    let outsider: { id: string; token: string };

    beforeAll(async () => {
      manager = await hire(alpha, StaffRole.MANAGER);
      packer = await hire(alpha, StaffRole.ORDERS);
      outsider = await hire(bravo, StaffRole.ORDERS);
    });

    it('/vendor/me carries the CRUD permission matrix', async () => {
      const me = await as(packer.token, 'get', '/vendor/me');
      expect(me.body.permissionMatrix).toMatchObject({
        orders: { view: true, update: true },
        billing: { view: false },
        staff: { manage: false },
      });
    });

    it('punch in, refuse a second punch-in, punch out with a report', async () => {
      expect((await as(packer.token, 'post', '/vendor/attendance/punch-in')).status).toBe(201);
      expect((await as(packer.token, 'post', '/vendor/attendance/punch-in')).status).toBe(409);
      const dir = await as(packer.token, 'get', '/vendor/team/directory');
      expect(dir.body.find((m: { id: string }) => m.id === packer.id).onShift).toBe(true);

      const out = await as(packer.token, 'post', '/vendor/attendance/punch-out').send({ report: 'Packed 12 orders' });
      expect(out.status).toBe(200);
      expect(out.body).toMatchObject({ report: 'Packed 12 orders', minutes: 0 });
      expect((await as(packer.token, 'post', '/vendor/attendance/punch-out').send({})).status).toBe(409);

      const mine = await as(packer.token, 'get', '/vendor/attendance/me');
      expect(mine.body.stats).toMatchObject({ daysPresent: 1, shifts: 1 });
      expect((await as(packer.token, 'get', '/vendor/attendance')).status).toBe(403);
      expect((await as(manager.token, 'get', '/vendor/attendance')).status).toBe(200);
    });

    it('leave: apply, managers notified, nobody decides their own, reject needs a reason', async () => {
      const applied = await as(packer.token, 'post', '/vendor/leaves').send({
        category: 'sick',
        from: '2027-01-10',
        to: '2027-01-11',
        reason: 'Fever',
      });
      expect(applied.status).toBe(201);
      expect(applied.body).toMatchObject({ status: 'pending', days: 2 });
      expect(
        (await as(packer.token, 'post', '/vendor/leaves').send({ category: 'casual', from: '2027-01-11', to: '2027-01-11', reason: 'Again' })).status,
      ).toBe(409);
      expect(
        await notifications.countDocuments({ userId: new Types.ObjectId(manager.id), type: NotificationType.STAFF_LEAVE }),
      ).toBe(1);

      expect((await as(packer.token, 'get', '/vendor/leaves?scope=all')).status).toBe(403);
      expect((await as(manager.token, 'get', '/vendor/leaves?scope=all')).body.meta.total).toBe(1);
      expect((await as(outsider.token, 'get', '/vendor/leaves?scope=all')).status).toBe(403);

      const id = applied.body.id as string;
      expect((await as(manager.token, 'patch', `/vendor/leaves/${id}/reject`).send({})).status).toBe(400);
      const approved = await as(manager.token, 'patch', `/vendor/leaves/${id}/approve`).send({ note: 'Get well' });
      expect(approved.body.status).toBe('approved');
      expect((await as(alpha.ownerToken, 'patch', `/vendor/leaves/${id}/approve`).send({})).status).toBe(409);
      // Another store's manager cannot even see it.
      const bravoManager = await hire(bravo, StaffRole.MANAGER);
      expect((await as(bravoManager.token, 'patch', `/vendor/leaves/${id}/approve`).send({})).status).toBe(404);
    });

    it('summon rings the employee, who answers "on my way"; another store’s employee is a 404', async () => {
      const summoned = await as(manager.token, 'post', `/vendor/staff/${packer.id}/summon`).send({ location: 'Cabin' });
      expect(summoned.status).toBe(201);
      expect(summoned.body).toMatchObject({ kind: 'summon', ringSeconds: 20, location: 'Cabin' });
      expect((await as(manager.token, 'post', `/vendor/staff/${outsider.id}/summon`).send({})).status).toBe(404);
      expect((await as(packer.token, 'post', `/vendor/staff/${manager.id}/summon`).send({})).status).toBe(403);

      const active = await as(packer.token, 'get', '/vendor/alerts/active');
      expect(active.body).toHaveLength(1);
      expect(active.body[0].from.id).toBe(manager.id);
      expect(active.body[0].from.name).not.toBe('');
      const answered = await as(packer.token, 'post', `/vendor/alerts/${active.body[0].id}/respond`).send({ response: 'on_my_way' });
      expect(answered.body.response).toBe('on_my_way');
      expect((await as(packer.token, 'get', '/vendor/alerts/active')).body).toHaveLength(0);
      expect((await as(manager.token, 'get', '/vendor/alerts')).body.meta.total).toBeGreaterThan(0);
    });

    it('notices: built-in SOPs, posting notifies staff, likes toggle', async () => {
      const sops = await as(packer.token, 'get', '/vendor/notices?kind=sop');
      expect(sops.body).toHaveLength(5);
      expect(sops.body[0].builtIn).toBe(true);

      expect((await as(packer.token, 'post', '/vendor/notices').send({ kind: 'notice', title: 'Hi', body: 'x' })).status).toBe(403);
      const posted = await as(manager.token, 'post', '/vendor/notices').send({ kind: 'notice', title: 'Stock audit Friday', body: 'Everyone stays till 9.' });
      expect(posted.status).toBe(201);

      const liked = await as(packer.token, 'post', `/vendor/notices/${posted.body.id}/like`);
      expect(liked.body).toEqual({ liked: true, likeCount: 1 });
      expect((await as(packer.token, 'post', `/vendor/notices/${posted.body.id}/like`)).body).toEqual({ liked: false, likeCount: 0 });
      expect((await as(outsider.token, 'post', `/vendor/notices/${posted.body.id}/like`)).status).toBe(404);
    });

    it('chat: store channel and direct messages, never across stores', async () => {
      expect((await as(packer.token, 'post', '/vendor/chat/store/messages').send({ body: 'Out of bags' })).status).toBe(201);
      expect((await as(packer.token, 'post', `/vendor/chat/dm/${manager.id}/messages`).send({ body: 'Can I take a break?' })).status).toBe(201);
      expect((await as(packer.token, 'post', `/vendor/chat/dm/${outsider.id}/messages`).send({ body: 'hi' })).status).toBe(404);

      const threads = await as(manager.token, 'get', '/vendor/chat/threads');
      const direct = threads.body.find((t: { kind: string }) => t.kind === 'direct');
      expect(direct).toMatchObject({ thread: packer.id, unread: 1 });
      const history = await as(manager.token, 'get', `/vendor/chat/dm/${packer.id}/messages`);
      expect(history.body.map((m: { body: string }) => m.body)).toEqual(['Can I take a break?']);
      const after = await as(manager.token, 'get', '/vendor/chat/threads');
      expect(after.body.find((t: { kind: string }) => t.kind === 'direct').unread).toBe(0);

      const bravoThreads = await as(outsider.token, 'get', '/vendor/chat/threads');
      expect(bravoThreads.body).toEqual([expect.objectContaining({ thread: 'store', lastMessage: null })]);
    });

    it('access request: approval grants through the escalation rules', async () => {
      const asked = await as(packer.token, 'post', '/vendor/access-requests').send({
        permissions: [Permission.BILLING_VIEW, Permission.ORDERS_VIEW],
        reason: 'Covering the counter today',
      });
      expect(asked.status).toBe(201);
      // orders.view was already held, so only billing.view is asked for.
      expect(asked.body.permissions).toEqual([Permission.BILLING_VIEW]);

      const approved = await as(manager.token, 'patch', `/vendor/access-requests/${asked.body.id}/approve`).send({});
      expect(approved.status).toBe(200);
      const me = await as(packer.token, 'get', '/vendor/me');
      expect(me.body.staffRole).toBe(StaffRole.CUSTOM);
      expect(me.body.permissions).toEqual(expect.arrayContaining([Permission.BILLING_VIEW, Permission.ORDERS_VIEW]));

      // A manager cannot grant earnings.view, which they do not hold.
      const greedy = await as(packer.token, 'post', '/vendor/access-requests').send({
        permissions: [Permission.EARNINGS_VIEW],
        reason: 'Curious',
      });
      expect((await as(manager.token, 'patch', `/vendor/access-requests/${greedy.body.id}/approve`).send({})).status).toBe(403);
      expect((await as(alpha.ownerToken, 'post', '/vendor/access-requests').send({ permissions: [Permission.BILLING_VIEW], reason: 'x'.repeat(5) })).status).toBe(403);
    });

    it('work analytics count what each person did from the audit trail', async () => {
      const analytics = await as(manager.token, 'get', '/vendor/team/analytics');
      expect(analytics.status).toBe(200);
      const owner = analytics.body.find((row: { member: { isOwner: boolean } }) => row.member.isOwner);
      expect(owner.counts.total).toBeGreaterThan(0); // the profile edits above
      expect((await as(packer.token, 'get', '/vendor/activity/me')).status).toBe(200);
    });
  });

  // ══════════════════════════════════════════════════════════════════
  describe('profile', () => {
    it('gender and language round-trip through PATCH /auth/me', async () => {
      const shopper = await customer();
      const res = await as(shopper.token, 'patch', '/auth/me').send({ gender: 'female', language: 'hi' });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ gender: 'female', language: 'hi' });
      expect((await as(shopper.token, 'patch', '/auth/me').send({ language: 'fr' })).status).toBe(400);
      expect((await as(shopper.token, 'patch', '/auth/me').send({ gender: null })).body.gender).toBeNull();
    });
  });

  it('vendors fixture is untouched by the floor', async () => {
    expect(await vendors.countDocuments({ _id: new Types.ObjectId(alpha.vendorId) })).toBe(1);
  });
});
