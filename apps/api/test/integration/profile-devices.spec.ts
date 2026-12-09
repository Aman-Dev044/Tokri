import 'reflect-metadata';
import { getModelToken } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import request from 'supertest';
import type { Server } from 'node:http';

import { User, UserDocument } from '../../src/database/schemas/user.schema';
import {
  DeviceToken,
  DeviceTokenDocument,
} from '../../src/database/schemas/device-token.schema';
import {
  NotificationDocument,
  Notification,
  NotificationType,
} from '../../src/database/schemas/notification.schema';
import {
  NotificationOutbox,
  NotificationOutboxDocument,
} from '../../src/database/schemas/notification-outbox.schema';
import { Role, UserStatus } from '../../src/common/constants/roles.enum';
import { PasswordService } from '../../src/common/utils/password.service';
import { NotificationsService } from '../../src/modules/notifications/notifications.service';
import { MAX_DEVICES_PER_USER } from '../../src/modules/notifications/devices.service';
import {
  TestContext,
  closeTestApp,
  createTestApp,
  nextIp,
} from '../utils/test-app';

const PASSWORD = `Pw-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

let counter = 0;
const uniqueSuffix = (): string => String(++counter).padStart(4, '0');
const freshPhone = (): string =>
  `7${String(Date.now()).slice(-5)}${uniqueSuffix()}`.slice(0, 10);
const fakeFcmToken = (n: number): string => `dGVzdC10b2tlbi${n}:APA91b${'x'.repeat(40)}${n}`;

/**
 * ════════════════════════════════════════════════════════════════════════
 *  PROFILE, ACCOUNT DELETION, NOTIFICATION INBOX & PREFERENCES, DEVICES
 * ════════════════════════════════════════════════════════════════════════
 *
 * The endpoints the mobile app needed and the API did not have:
 *   PATCH/DELETE /auth/me, DELETE /notifications(/:id), ?unreadOnly,
 *   GET/PATCH /notifications/preferences, POST /devices/(un)register.
 */
describe('Profile, inbox, preferences and devices (integration)', () => {
  let ctx: TestContext;
  let server: Server;

  let users: Model<UserDocument>;
  let devices: Model<DeviceTokenDocument>;
  let notifications: Model<NotificationDocument>;
  let outbox: Model<NotificationOutboxDocument>;
  let passwords: PasswordService;
  let notifier: NotificationsService;

  async function seedUser(role: Role = Role.CUSTOMER) {
    const n = uniqueSuffix();
    const email = `profile${n}@test.invalid`;
    const user = await users.create({
      name: `Profile User ${n}`,
      email,
      phone: freshPhone(),
      passwordHash: await passwords.hash(PASSWORD),
      role,
      status: UserStatus.ACTIVE,
    });
    const res = await request(server)
      .post('/auth/login')
      .set('X-Forwarded-For', nextIp())
      .send({ identifier: email, password: PASSWORD });
    expect(res.status).toBe(200);
    return { id: user._id.toString(), email, token: res.body.accessToken as string };
  }

  async function verifiedPhone(): Promise<{ phone: string; phoneToken: string }> {
    const phone = freshPhone();
    const otp = await request(server)
      .post('/auth/register/request-otp')
      .set('X-Forwarded-For', nextIp())
      .send({ phone });
    expect(otp.status).toBe(200);
    const verify = await request(server)
      .post('/auth/register/verify-otp')
      .set('X-Forwarded-For', nextIp())
      .send({ requestId: otp.body.requestId, phone, otp: otp.body.devOtp });
    expect(verify.status).toBe(200);
    return { phone, phoneToken: verify.body.registrationToken as string };
  }

  const as = (token: string) => ({
    // A fresh source IP per call, so ThrottlerGuard's per-IP counters do
    // not bleed between cases (see `nextIp`).
    get: (url: string) => request(server).get(url).set('Authorization', `Bearer ${token}`).set('X-Forwarded-For', nextIp()),
    patch: (url: string) => request(server).patch(url).set('Authorization', `Bearer ${token}`).set('X-Forwarded-For', nextIp()),
    post: (url: string) => request(server).post(url).set('Authorization', `Bearer ${token}`).set('X-Forwarded-For', nextIp()),
    delete: (url: string) => request(server).delete(url).set('Authorization', `Bearer ${token}`).set('X-Forwarded-For', nextIp()),
  });

  beforeAll(async () => {
    delete process.env.FCM_SERVICE_ACCOUNT_JSON;
    ctx = await createTestApp();
    server = ctx.app.getHttpServer() as Server;
    users = ctx.app.get(getModelToken(User.name));
    devices = ctx.app.get(getModelToken(DeviceToken.name));
    notifications = ctx.app.get(getModelToken(Notification.name));
    outbox = ctx.app.get(getModelToken(NotificationOutbox.name));
    passwords = ctx.app.get(PasswordService);
    notifier = ctx.app.get(NotificationsService);
  }, 180_000);

  afterAll(async () => {
    if (ctx) await closeTestApp(ctx);
  });

  // ══════════════════════════════════════════════════════════════════
  describe('PATCH /auth/me', () => {
    it('changes the name and returns the GET /auth/me shape', async () => {
      const me = await seedUser();
      const res = await as(me.token).patch('/auth/me').send({ name: '  Asha Rao  ' });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ id: me.id, name: 'Asha Rao', role: Role.CUSTOMER });

      const again = await as(me.token).get('/auth/me');
      expect(again.body.name).toBe('Asha Rao');
    });

    it('refuses an empty body, a role, and an unauthenticated call', async () => {
      const me = await seedUser();
      expect((await as(me.token).patch('/auth/me').send({})).status).toBe(400);
      expect((await as(me.token).patch('/auth/me').send({ role: 'admin' })).status).toBe(400);
      expect((await request(server).patch('/auth/me').send({ name: 'Nope' })).status).toBe(401);
      expect((await users.findById(me.id).lean())?.role).toBe(Role.CUSTOMER);
    });

    it('changes email only with the current password, 400 (not 401) on a wrong one', async () => {
      const me = await seedUser();
      const email = `changed${uniqueSuffix()}@test.invalid`;

      expect((await as(me.token).patch('/auth/me').send({ email })).status).toBe(400);
      const wrong = await as(me.token)
        .patch('/auth/me')
        .send({ email, currentPassword: 'not-the-password' });
      expect(wrong.status).toBe(400);

      const ok = await as(me.token).patch('/auth/me').send({ email, currentPassword: PASSWORD });
      expect(ok.status).toBe(200);
      expect(ok.body.email).toBe(email);
    });

    it('409s on an email another account already uses', async () => {
      const me = await seedUser();
      const other = await seedUser();
      const res = await as(me.token)
        .patch('/auth/me')
        .send({ email: other.email, currentPassword: PASSWORD });
      expect(res.status).toBe(409);
    });

    it('changes phone only through a verified OTP token, and the token is single-use', async () => {
      const me = await seedUser();
      const { phone, phoneToken } = await verifiedPhone();

      const ok = await as(me.token)
        .patch('/auth/me')
        .send({ phoneToken, currentPassword: PASSWORD });
      expect(ok.status).toBe(200);
      expect(ok.body.phone).toBe(phone);

      const other = await seedUser();
      const replay = await as(other.token)
        .patch('/auth/me')
        .send({ phoneToken, currentPassword: PASSWORD });
      expect(replay.status).toBe(400);
    });

    it('refuses a raw phone field and a forged token', async () => {
      const me = await seedUser();
      const raw = await as(me.token)
        .patch('/auth/me')
        .send({ phone: '9999999999', currentPassword: PASSWORD });
      expect(raw.status).toBe(400);

      const forged = await as(me.token)
        .patch('/auth/me')
        .send({ phoneToken: 'not.a.token', currentPassword: PASSWORD });
      expect(forged.status).toBe(400);
    });
  });

  // ══════════════════════════════════════════════════════════════════
  describe('DELETE /auth/me', () => {
    it('closes a customer account: anonymised, cannot sign in, personal data gone', async () => {
      const me = await seedUser();
      await as(me.token).post('/devices/register').send({ token: fakeFcmToken(1), platform: 'android' });
      await notifier.notify(me.id, { type: NotificationType.GENERIC, title: 'Hi', body: 'Hello' });

      expect((await as(me.token).delete('/auth/me').send({ password: 'wrong-password' })).status).toBe(400);

      const res = await as(me.token).delete('/auth/me').send({ password: PASSWORD });
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ deleted: true });

      const row = await users.findById(me.id).lean();
      expect(row?.name).toBe('Deleted user');
      expect(row?.email).toBeUndefined();
      expect(row?.status).toBe(UserStatus.SUSPENDED);
      expect(row?.deletedAt).toBeInstanceOf(Date);
      expect(await devices.countDocuments({ userId: row?._id })).toBe(0);
      expect(await notifications.countDocuments({ userId: row?._id })).toBe(0);

      const login = await request(server)
        .post('/auth/login')
        .set('X-Forwarded-For', nextIp())
        .send({ identifier: me.email, password: PASSWORD });
      expect(login.status).toBe(401);
      // The old access token dies with the account.
      expect((await as(me.token).get('/auth/me')).status).toBe(401);
    });

    it('refuses non-customer roles', async () => {
      const rider = await seedUser(Role.DELIVERY);
      const res = await as(rider.token).delete('/auth/me').send({ password: PASSWORD });
      expect(res.status).toBe(403);
    });
  });

  // ══════════════════════════════════════════════════════════════════
  describe('notification inbox', () => {
    it('filters unread, deletes one, clears all — only the caller\'s own', async () => {
      const me = await seedUser();
      const other = await seedUser();
      for (const title of ['One', 'Two', 'Three']) {
        await notifier.notify(me.id, { type: NotificationType.GENERIC, title, body: title });
      }
      await notifier.notify(other.id, { type: NotificationType.GENERIC, title: 'Theirs', body: 'x' });

      const all = await as(me.token).get('/notifications');
      expect(all.body.meta.total).toBe(3);
      expect(all.body.meta.pages).toBe(1);

      await as(me.token).patch(`/notifications/${all.body.data[0].id}/read`);
      const unread = await as(me.token).get('/notifications?unreadOnly=true');
      expect(unread.status).toBe(200);
      expect(unread.body.meta.total).toBe(2);
      expect((await as(me.token).get('/notifications?unreadOnly=false')).body.meta.total).toBe(3);
      expect((await as(me.token).get('/notifications?unreadOnly=yes')).status).toBe(400);

      const theirs = await as(other.token).get('/notifications');
      const theirId = theirs.body.data[0].id as string;
      expect((await as(me.token).delete(`/notifications/${theirId}`)).status).toBe(404);

      const del = await as(me.token).delete(`/notifications/${all.body.data[1].id}`);
      expect(del.status).toBe(200);
      expect(del.body).toEqual({ deleted: true });

      const clear = await as(me.token).delete('/notifications');
      expect(clear.status).toBe(200);
      expect(clear.body).toEqual({ deleted: 2 });
      expect((await as(other.token).get('/notifications')).body.meta.total).toBe(1);
    });
  });

  // ══════════════════════════════════════════════════════════════════
  describe('notification preferences', () => {
    it('defaults to all-on, saves partial updates, and rejects unknown keys', async () => {
      const me = await seedUser();
      const first = await as(me.token).get('/notifications/preferences');
      expect(first.body).toEqual({ push: true, email: true, sms: true, orderUpdates: true, offers: true });

      const res = await as(me.token).patch('/notifications/preferences').send({ offers: false, sms: false });
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ push: true, email: true, sms: false, orderUpdates: true, offers: false });

      expect((await as(me.token).get('/notifications/preferences')).body.offers).toBe(false);
      expect((await as(me.token).patch('/notifications/preferences').send({ marketing: true })).status).toBe(400);
      expect((await as(me.token).patch('/notifications/preferences').send({ push: 'no' })).status).toBe(400);
    });

    it('the outbox honours them; the in-app row is always written', async () => {
      const me = await seedUser();
      await as(me.token).patch('/notifications/preferences').send({ orderUpdates: false, email: false });

      await notifier.notify(me.id, { type: NotificationType.ORDER_PLACED, title: 'Placed', body: 'x' });
      await notifier.notify(me.id, { type: NotificationType.WALLET_CREDITED, title: 'Credited', body: 'x' });

      expect(await notifications.countDocuments({ userId: new Types.ObjectId(me.id) })).toBe(2);
      const rows = await outbox.find({ userId: new Types.ObjectId(me.id) }).lean();
      // Order update muted entirely; the wallet notice goes out on SMS +
      // push but not email.
      expect(rows.map((r) => r.channel).sort()).toEqual(['push', 'sms']);
    });
  });

  // ══════════════════════════════════════════════════════════════════
  describe('POST /devices/register | unregister', () => {
    it('registers, moves a token between accounts, unregisters only your own', async () => {
      const a = await seedUser();
      const b = await seedUser();
      const token = fakeFcmToken(2);

      const reg = await as(a.token).post('/devices/register').send({ token, platform: 'android' });
      expect(reg.status).toBe(200);
      expect(reg.body.platform).toBe('android');
      expect(reg.body.token).toBeUndefined();

      await as(b.token).post('/devices/register').send({ token, platform: 'android' });
      const row = await devices.findOne({ token }).lean();
      expect(row?.userId.toString()).toBe(b.id);

      const notMine = await as(a.token).post('/devices/unregister').send({ token });
      expect(notMine.body).toEqual({ removed: false });
      const mine = await as(b.token).post('/devices/unregister').send({ token });
      expect(mine.body).toEqual({ removed: true });
    });

    it('validates the body and caps devices per account', async () => {
      const me = await seedUser();
      expect((await as(me.token).post('/devices/register').send({ token: 'short', platform: 'android' })).status).toBe(400);
      expect((await as(me.token).post('/devices/register').send({ token: fakeFcmToken(3), platform: 'nokia' })).status).toBe(400);
      expect((await as(me.token).post('/devices/register').send({ token: fakeFcmToken(3), platform: 'ios', userId: 'x' })).status).toBe(400);
      expect((await request(server).post('/devices/register').send({ token: fakeFcmToken(3), platform: 'ios' })).status).toBe(401);

      for (let i = 0; i < MAX_DEVICES_PER_USER + 3; i += 1) {
        await as(me.token).post('/devices/register').send({ token: fakeFcmToken(100 + i), platform: 'web' });
      }
      expect(await devices.countDocuments({ userId: new Types.ObjectId(me.id) })).toBe(MAX_DEVICES_PER_USER);
    });
  });

  // ══════════════════════════════════════════════════════════════════
  describe('addresses carry an optional state', () => {
    it('saves, returns and edits state', async () => {
      const me = await seedUser();
      const body = {
        line1: '12 MG Road',
        city: 'Bengaluru',
        state: 'Karnataka',
        pincode: '560001',
        lat: 12.9716,
        lng: 77.5946,
        phone: '9800000000',
      };
      const created = await as(me.token).post('/addresses').send(body);
      expect(created.status).toBe(201);
      expect(created.body.state).toBe('Karnataka');

      const edited = await as(me.token).patch(`/addresses/${created.body.id}`).send({ state: 'KA' });
      expect(edited.body.state).toBe('KA');

      const { state: _omit, ...withoutState } = body;
      const plain = await as(me.token).post('/addresses').send(withoutState);
      expect(plain.body.state).toBeNull();
    });
  });
});
