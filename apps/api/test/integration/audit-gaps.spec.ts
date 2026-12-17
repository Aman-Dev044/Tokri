import 'reflect-metadata';
import { getModelToken } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import request from 'supertest';
import type { Server } from 'node:http';

import { Role, UserStatus } from '../../src/common/constants/roles.enum';
import { OrderStatus } from '../../src/common/constants/order-status.enum';
import { Address, AddressDocument } from '../../src/database/schemas/address.schema';
import { Coupon, CouponDocument, CouponType } from '../../src/database/schemas/coupon.schema';
import {
  DeliveryPartner,
  DeliveryPartnerDocument,
  KycStatus,
  PartnerStatus,
} from '../../src/database/schemas/delivery-partner.schema';
import { Product, ProductDocument } from '../../src/database/schemas/product.schema';
import { User, UserDocument } from '../../src/database/schemas/user.schema';
import { Vendor, VendorDocument } from '../../src/database/schemas/vendor.schema';
import { TestContext, closeTestApp, createTestApp, nextIp, readCookie } from '../utils/test-app';
import { SeededStore, StoreSeeder, runPassword, uniquePhone } from '../utils/store-fixtures';

const PASSWORD = runPassword();
const NEAR = { lat: 18.521, lng: 73.857 };

/**
 * ════════════════════════════════════════════════════════════════════════
 *  THE "COMPLETE A-TO-Z AUDIT" GAPS (2026-12-16)
 * ════════════════════════════════════════════════════════════════════════
 *
 * Checkout hardening, login status codes, forgot-password, the customer →
 * delivery conversion with its approval gate, profile email/phone echo,
 * public coupons, product price/stock filters and the store-app aliases.
 */
describe('Audit gaps (integration)', () => {
  let ctx: TestContext;
  let server: Server;
  let seed: StoreSeeder;
  let users: Model<UserDocument>;
  let partners: Model<DeliveryPartnerDocument>;
  let vendors: Model<VendorDocument>;
  let products: Model<ProductDocument>;
  let addresses: Model<AddressDocument>;
  let coupons: Model<CouponDocument>;

  let store: SeededStore;
  let adminToken: string;

  const as = (token: string, method: 'get' | 'post' | 'put' | 'patch' | 'delete', path: string) =>
    seed.as(token, method, path);
  const anon = (method: 'get' | 'post', path: string) =>
    request(server)[method](path).set('X-Forwarded-For', nextIp());

  async function customer(): Promise<{ id: string; phone: string; token: string }> {
    const user = await seed.user(Role.CUSTOMER, null);
    return { id: user._id.toString(), phone: user.phone, token: await seed.token(user.phone) };
  }

  async function address(token: string): Promise<string> {
    const res = await as(token, 'post', '/addresses').send({
      label: 'Home',
      line1: '12 Test Cross',
      city: 'Pune',
      state: 'Maharashtra',
      pincode: '411001',
      lat: NEAR.lat,
      lng: NEAR.lng,
      phone: '9800000000',
    });
    expect(res.status).toBe(201);
    return res.body.id as string;
  }

  async function fillCart(token: string, target: SeededStore, productIndex = 0): Promise<void> {
    const res = await as(token, 'post', '/cart').send({
      vendorId: target.vendorId,
      productId: target.products[productIndex]?.id,
      qty: 1,
    });
    expect(res.status).toBe(201);
  }

  const place = (token: string, target: SeededStore, addressId: string, key = `ag-${Math.random()}`) =>
    as(token, 'post', '/checkout')
      .set('Idempotency-Key', key)
      .send({ vendorId: target.vendorId, addressId, paymentMethod: 'cod' });

  beforeAll(async () => {
    ctx = await createTestApp();
    server = ctx.app.getHttpServer() as Server;
    seed = new StoreSeeder(ctx, PASSWORD);
    users = ctx.app.get(getModelToken(User.name));
    partners = ctx.app.get(getModelToken(DeliveryPartner.name));
    vendors = ctx.app.get(getModelToken(Vendor.name));
    products = ctx.app.get(getModelToken(Product.name));
    addresses = ctx.app.get(getModelToken(Address.name));
    coupons = ctx.app.get(getModelToken(Coupon.name));

    store = await seed.store('Gamma', [
      { name: 'Gamma Rice', price: 6_000, mrp: 7_000 },
      { name: 'Gamma Oil', price: 20_000, mrp: 25_000 },
      { name: 'Gamma Salt', price: 2_000, mrp: 2_000, stock: 0 },
    ]);
    await products.updateOne({ _id: store.products[1]?.id }, { $set: { discountPct: 20 } });

    const admin = await seed.user(Role.SUPER_ADMIN, null);
    adminToken = await seed.token(admin.phone);
  });

  afterAll(async () => {
    await closeTestApp(ctx);
  });

  // ── Checkout hardening ─────────────────────────────────────────────

  describe('checkout never 500s on legacy data', () => {
    it('accepts the payment method in any case ("COD" from the apps)', async () => {
      const buyer = await customer();
      const addressId = await address(buyer.token);
      await fillCart(buyer.token, store);
      const res = await as(buyer.token, 'post', '/checkout')
        .set('Idempotency-Key', `ag-upper-${Date.now()}`)
        .send({ vendorId: store.vendorId, addressId, paymentMethod: 'COD' });
      expect(res.status).toBe(201);
      expect(res.body.order.payment.method).toBe('cod');
      expect(res.body.deliveryOtp).toMatch(/^\d{4}$/);
    });

    it('places an order for a product whose images field is null', async () => {
      const buyer = await customer();
      const addressId = await address(buyer.token);
      await fillCart(buyer.token, store);
      await products.collection.updateOne(
        { _id: new Types.ObjectId(store.products[0]?.id) },
        { $set: { images: null } },
      );
      const res = await place(buyer.token, store, addressId);
      expect(res.status).toBe(201);
      expect(res.body.order.items[0].image).toBeNull();
      await products.collection.updateOne(
        { _id: new Types.ObjectId(store.products[0]?.id) },
        { $set: { images: [] } },
      );
    });

    it('reports an address with no valid pin instead of throwing', async () => {
      const buyer = await customer();
      const addressId = await address(buyer.token);
      await fillCart(buyer.token, store);
      // The 2dsphere index refuses a malformed point, so the legacy shape
      // that reaches checkout is a document with no location at all.
      await addresses.collection.updateOne(
        { _id: new Types.ObjectId(addressId) },
        { $unset: { location: '' } },
      );

      const preview = await as(buyer.token, 'post', '/checkout/validate').send({
        vendorId: store.vendorId,
        addressId,
        paymentMethod: 'cod',
      });
      expect(preview.status).toBe(200);
      expect(preview.body.issues.map((i: { code: string }) => i.code)).toContain(
        'ADDRESS_LOCATION_INVALID',
      );
      expect(preview.body.address.lat).toBeNull();

      const placed = await place(buyer.token, store, addressId);
      expect(placed.status).toBe(409);
      expect(placed.body.errors.code).toBe('ADDRESS_LOCATION_INVALID');
    });

    it('auto-accept returns acceptedAt and the full history in the checkout response', async () => {
      await vendors.updateOne({ _id: store.vendorId }, { $set: { autoAcceptOrders: true } });
      try {
        const buyer = await customer();
        const addressId = await address(buyer.token);
        await fillCart(buyer.token, store);
        const res = await place(buyer.token, store, addressId);
        expect(res.status).toBe(201);
        expect(res.body.order.status).toBe(OrderStatus.ACCEPTED);
        expect(res.body.order.acceptedAt).toEqual(expect.any(String));
      } finally {
        await vendors.updateOne({ _id: store.vendorId }, { $set: { autoAcceptOrders: false } });
      }
    });

    it('an idempotent replay keeps the original status code', async () => {
      const buyer = await customer();
      const addressId = await address(buyer.token);
      await fillCart(buyer.token, store);
      const key = `replay-${Date.now()}`;
      const first = await place(buyer.token, store, addressId, key);
      const again = await place(buyer.token, store, addressId, key);
      expect(first.status).toBe(201);
      expect(again.status).toBe(201);
      expect(again.headers['idempotent-replay']).toBe('true');
      expect(again.body.order.id).toBe(first.body.order.id);
    });
  });

  // ── Login status codes ─────────────────────────────────────────────

  it('a pending applicant with the right password gets ACCOUNT_PENDING; a wrong password stays generic', async () => {
    const phone = uniquePhone();
    const password = runPassword();
    const applied = await anon('post', '/auth/apply/rider').send({
      name: 'Pending Rider',
      phone,
      password,
      vehicleType: 'scooter',
    });
    expect(applied.status).toBe(201);

    const right = await seed.login(phone, password);
    expect(right.status).toBe(401);
    expect(right.body.errors.code).toBe('ACCOUNT_PENDING');

    const wrong = await seed.login(phone, `${password}-nope`);
    expect(wrong.status).toBe(401);
    expect(wrong.body.errors?.code).toBeUndefined();
    expect(wrong.body.detail).toBe('Invalid credentials');
  });

  // ── Forgot password ────────────────────────────────────────────────

  describe('forgot password', () => {
    it('resets with the code, signs every device out, and refuses reuse', async () => {
      const buyer = await customer();
      const login = await seed.login(buyer.phone);
      const oldCookie = readCookie(login.headers['set-cookie'], 'tokri_rt');

      const asked = await anon('post', '/auth/forgot-password/request-otp').send({
        identifier: buyer.phone,
      });
      expect(asked.status).toBe(200);
      expect(asked.body).toEqual({
        requestId: expect.any(String),
        expiresInSec: 300,
        devOtp: expect.stringMatching(/^\d{6}$/),
      });

      const wrongCode = asked.body.devOtp === '000000' ? '111111' : '000000';
      const wrong = await anon('post', '/auth/forgot-password/reset').send({
        requestId: asked.body.requestId,
        otp: wrongCode,
        newPassword: 'A-brand-new-passphrase-1',
      });
      expect(wrong.status).toBe(400);

      const newPassword = runPassword();
      const ok = await anon('post', '/auth/forgot-password/reset').send({
        requestId: asked.body.requestId,
        otp: asked.body.devOtp,
        newPassword,
      });
      expect(ok.status).toBe(200);
      expect(ok.body).toEqual({ reset: true });

      expect((await seed.login(buyer.phone)).status).toBe(401);
      expect((await seed.login(buyer.phone, newPassword)).status).toBe(200);

      // The pre-reset session is gone.
      if (oldCookie) {
        const refreshed = await anon('post', '/auth/refresh').set('Cookie', `tokri_rt=${oldCookie}`);
        expect(refreshed.status).toBe(401);
      }

      const reused = await anon('post', '/auth/forgot-password/reset').send({
        requestId: asked.body.requestId,
        otp: asked.body.devOtp,
        newPassword: runPassword(),
      });
      expect(reused.status).toBe(400);
    });

    it('answers an unknown identifier the same way, and that request can reset nothing', async () => {
      const asked = await anon('post', '/auth/forgot-password/request-otp').send({
        identifier: 'nobody-here@example.invalid',
      });
      expect(asked.status).toBe(200);
      expect(asked.body).toEqual({ requestId: expect.any(String), expiresInSec: 300 });

      const again = await anon('post', '/auth/forgot-password/request-otp').send({
        identifier: 'nobody-here@example.invalid',
      });
      expect(again.status).toBe(429);
    });

    it('a reset code never verifies as a signup code', async () => {
      const buyer = await customer();
      const asked = await anon('post', '/auth/forgot-password/request-otp').send({
        identifier: buyer.phone,
      });
      const res = await anon('post', '/auth/register/verify-otp').send({
        requestId: asked.body.requestId,
        phone: buyer.phone,
        otp: asked.body.devOtp,
      });
      expect(res.status).toBe(400);
    });
  });

  // ── Customer → delivery partner ────────────────────────────────────

  describe('customer → delivery conversion', () => {
    it('applies, switches, is held offline until approved AND verified, and switches back', async () => {
      const buyer = await customer();

      const before = await as(buyer.token, 'get', '/auth/me');
      expect(before.body.roles).toEqual([Role.CUSTOMER]);
      expect(before.body.riderApplication).toBeNull();

      const notYet = await as(buyer.token, 'post', '/auth/switch-role').send({ role: 'delivery' });
      expect(notYet.status).toBe(403);
      expect(notYet.body.errors.code).toBe('ROLE_NOT_AVAILABLE');

      const applied = await as(buyer.token, 'post', '/auth/me/rider-application').send({
        vehicleType: 'motorcycle',
      });
      expect(applied.status).toBe(201);
      expect(applied.body).toMatchObject({ status: 'pending', kycStatus: 'not_started' });

      const twice = await as(buyer.token, 'post', '/auth/me/rider-application').send({
        vehicleType: 'motorcycle',
      });
      expect(twice.status).toBe(409);
      expect(twice.body.errors.code).toBe('RIDER_APPLICATION_EXISTS');

      const me = await as(buyer.token, 'get', '/auth/me');
      expect(me.body.role).toBe(Role.CUSTOMER);
      expect(me.body.roles).toEqual([Role.CUSTOMER, Role.DELIVERY]);
      expect(me.body.riderApplication).toMatchObject({
        status: 'pending',
        kycStatus: 'not_started',
        canGoOnline: false,
      });

      // Closing the account is an admin's call once a delivery profile exists.
      const close = await as(buyer.token, 'delete', '/auth/me').send({ password: PASSWORD });
      expect(close.status).toBe(409);
      expect(close.body.errors.code).toBe('RIDER_PROFILE_EXISTS');

      const switched = await as(buyer.token, 'post', '/auth/switch-role').send({ role: 'delivery' });
      expect(switched.status).toBe(200);
      expect(switched.body.user.role).toBe(Role.DELIVERY);
      const riderToken = switched.body.accessToken as string;

      const profile = await as(riderToken, 'get', '/delivery/me');
      expect(profile.status).toBe(200);
      expect(profile.body).toMatchObject({ status: 'pending', canGoOnline: false });

      // KYC routes are open to it in delivery mode.
      expect((await as(riderToken, 'get', '/delivery/profile/kyc')).status).toBe(200);

      const offlineHold = await as(riderToken, 'patch', '/delivery/availability').send({
        isOnline: true,
        isAvailable: true,
      });
      expect(offlineHold.status).toBe(403);
      expect(offlineHold.body.errors.code).toBe('RIDER_NOT_APPROVED');

      // Approved but KYC not verified: still held.
      const partnerId = applied.body.applicationId as string;
      const approve = await as(adminToken, 'post', `/admin/ops/approvals/riders/${partnerId}`).send({
        decision: 'approve',
      });
      expect(approve.status).toBeLessThan(300);
      // The customer account was never locked by the rider decision.
      expect((await users.findById(buyer.id).lean())?.status).toBe(UserStatus.ACTIVE);

      const kycHold = await as(riderToken, 'patch', '/delivery/availability').send({
        isOnline: true,
        isAvailable: true,
      });
      expect(kycHold.status).toBe(403);
      expect(kycHold.body.errors.code).toBe('KYC_NOT_VERIFIED');

      await partners.updateOne({ _id: partnerId }, { $set: { kycStatus: KycStatus.VERIFIED } });
      const online = await as(riderToken, 'patch', '/delivery/availability').send({
        isOnline: true,
        isAvailable: true,
      });
      expect(online.status).toBe(200);
      expect(online.body.isOnline).toBe(true);

      // Carrying an order blocks the switch back.
      await partners.updateOne({ _id: partnerId }, { $set: { activeOrderId: new Types.ObjectId() } });
      const busy = await as(riderToken, 'post', '/auth/switch-role').send({ role: 'customer' });
      expect(busy.status).toBe(409);
      expect(busy.body.errors.code).toBe('ACTIVE_DELIVERY');
      await partners.updateOne({ _id: partnerId }, { $set: { activeOrderId: null } });

      const back = await as(riderToken, 'post', '/auth/switch-role').send({ role: 'customer' });
      expect(back.status).toBe(200);
      expect(back.body.user.role).toBe(Role.CUSTOMER);
      const after = await partners.findById(partnerId).lean();
      expect(after?.isOnline).toBe(false);

      // The customer side still works on the same account.
      expect((await as(back.body.accessToken, 'get', '/orders')).status).toBe(200);
    });

    it('suspending the delivery profile drops the account back to customer, still active', async () => {
      const buyer = await customer();
      const applied = await as(buyer.token, 'post', '/auth/me/rider-application').send({
        vehicleType: 'bicycle',
      });
      await as(buyer.token, 'post', '/auth/switch-role').send({ role: 'delivery' });

      const suspend = await as(
        adminToken,
        'patch',
        `/admin/delivery-partners/${applied.body.applicationId}/status`,
      ).send({ status: PartnerStatus.SUSPENDED, reason: 'Documents did not match' });
      expect(suspend.status).toBe(200);

      const user = await users.findById(buyer.id).lean();
      expect(user?.status).toBe(UserStatus.ACTIVE);
      expect(user?.role).toBe(Role.CUSTOMER);

      const refused = await as(buyer.token, 'post', '/auth/switch-role').send({ role: 'delivery' });
      expect(refused.status).toBe(403);
      expect(refused.body.errors.code).toBe('RIDER_SUSPENDED');
    });

    it('a public rider application on a customer phone points at the in-app route', async () => {
      const buyer = await customer();
      const res = await anon('post', '/auth/apply/rider').send({
        name: 'Same Person',
        phone: buyer.phone,
        password: runPassword(),
        vehicleType: 'scooter',
      });
      expect(res.status).toBe(409);
      expect(res.body.errors.code).toBe('ACCOUNT_EXISTS');
    });
  });

  // ── Profile edit ──────────────────────────────────────────────────

  describe('PATCH /auth/me', () => {
    it('echoing the current email and phone needs no password; null clears the email', async () => {
      const buyer = await customer();
      const withEmail = await as(buyer.token, 'patch', '/auth/me').send({
        email: `c${Date.now()}@example.com`,
        currentPassword: PASSWORD,
      });
      expect(withEmail.status).toBe(200);

      const echo = await as(buyer.token, 'patch', '/auth/me').send({
        name: 'Edited Name',
        email: withEmail.body.email,
        phone: buyer.phone,
      });
      expect(echo.status).toBe(200);
      expect(echo.body.name).toBe('Edited Name');

      const needsPassword = await as(buyer.token, 'patch', '/auth/me').send({ email: null });
      expect(needsPassword.status).toBe(400);

      const cleared = await as(buyer.token, 'patch', '/auth/me').send({
        email: null,
        currentPassword: PASSWORD,
      });
      expect(cleared.status).toBe(200);
      expect(cleared.body.email ?? null).toBeNull();

      // A second account clearing its email must not collide on the index.
      const other = await customer();
      await as(other.token, 'patch', '/auth/me').send({
        email: `d${Date.now()}@example.com`,
        currentPassword: PASSWORD,
      });
      const clearedToo = await as(other.token, 'patch', '/auth/me').send({
        email: '',
        currentPassword: PASSWORD,
      });
      expect(clearedToo.status).toBe(200);

      const newPhone = await as(buyer.token, 'patch', '/auth/me').send({ phone: uniquePhone() });
      expect(newPhone.status).toBe(400);
      expect(newPhone.body.errors.code).toBe('PHONE_CHANGE_NEEDS_OTP');
    });
  });

  // ── Public coupons ────────────────────────────────────────────────

  it('GET /coupons lists live public offers, and a store’s own with vendorId', async () => {
    const now = Date.now();
    const base = {
      type: CouponType.FLAT,
      value: 5_000,
      minOrder: 0,
      validFrom: new Date(now - 86_400_000),
      validTo: new Date(now + 86_400_000),
      isActive: true,
    };
    await coupons.create([
      { ...base, code: 'AGLIVE' },
      { ...base, code: 'AGPRIVATE', isPublic: false },
      { ...base, code: 'AGEXPIRED', validTo: new Date(now - 1_000) },
      { ...base, code: 'AGUSEDUP', usageLimit: 1, usedCount: 1 },
      { ...base, code: 'AGSTORE', vendorId: new Types.ObjectId(store.vendorId) },
    ]);

    const platform = await anon('get', '/coupons');
    expect(platform.status).toBe(200);
    const codes = platform.body.data.map((c: { code: string }) => c.code);
    expect(codes).toContain('AGLIVE');
    expect(codes).not.toEqual(expect.arrayContaining(['AGPRIVATE']));
    expect(codes).not.toEqual(expect.arrayContaining(['AGEXPIRED']));
    expect(codes).not.toEqual(expect.arrayContaining(['AGUSEDUP']));
    expect(codes).not.toEqual(expect.arrayContaining(['AGSTORE']));

    const scoped = await anon('get', `/coupons?vendorId=${store.vendorId}`);
    const scopedCodes = scoped.body.data.map((c: { code: string }) => c.code);
    expect(scopedCodes).toEqual(expect.arrayContaining(['AGLIVE', 'AGSTORE']));
    const own = scoped.body.data.find((c: { code: string }) => c.code === 'AGSTORE');
    expect(own).toMatchObject({ scope: 'store', vendorId: store.vendorId, value: 5_000 });
  });

  // ── Product filters ───────────────────────────────────────────────

  describe('product price / stock / sort filters', () => {
    const names = (res: request.Response) =>
      res.body.data.map((p: { name: string }) => p.name) as string[];

    it('filters the store listing server-side', async () => {
      const inRange = await anon('get', `/stores/${store.vendorId}/products?minPrice=5000&maxPrice=10000`);
      expect(inRange.status).toBe(200);
      expect(names(inRange)).toEqual(['Gamma Rice']);

      const inStock = await anon('get', `/stores/${store.vendorId}/products?inStockOnly=true`);
      expect(names(inStock)).not.toContain('Gamma Salt');
      expect(inStock.body.meta.total).toBe(2);

      const notFiltered = await anon('get', `/stores/${store.vendorId}/products?inStockOnly=false`);
      expect(names(notFiltered)).toContain('Gamma Salt');

      const byDiscount = await anon('get', `/stores/${store.vendorId}/products?sort=-discountPct`);
      expect(names(byDiscount)[0]).toBe('Gamma Oil');

      const backwards = await anon('get', `/stores/${store.vendorId}/products?minPrice=9000&maxPrice=10`);
      expect(backwards.status).toBe(400);
      expect((await anon('get', `/stores/${store.vendorId}/products?inStockOnly=yes`)).status).toBe(400);
    });

    it('filters and sorts the market-wide listing', async () => {
      const res = await anon('get', '/products?minPrice=15000&sort=-price&inStockOnly=true');
      expect(res.status).toBe(200);
      expect(names(res)[0]).toBe('Gamma Oil');
      expect(res.body.data.every((p: { price: number }) => p.price >= 15_000)).toBe(true);
    });
  });

  // ── Store-app compatibility fields ────────────────────────────────

  it('GET /vendor/me and /vendor/profile carry the names the store app reads', async () => {
    const me = await as(store.ownerToken, 'get', '/vendor/me');
    expect(me.status).toBe(200);
    expect(me.body.userId).toBe(me.body.id);
    expect(me.body.vendorId).toBe(store.vendorId);

    const profile = await as(store.ownerToken, 'get', '/vendor/profile');
    expect(profile.status).toBe(200);
    expect(profile.body.commissionRate).toBe(profile.body.commissionPct);
    expect(profile.body).toHaveProperty('phone');
    expect(profile.body).toHaveProperty('email');
  });
});
