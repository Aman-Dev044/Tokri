import 'reflect-metadata';
import { getModelToken } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import request from 'supertest';
import type { Server } from 'node:http';

import { Role } from '../../src/common/constants/roles.enum';
import {
  DeliveryPartner,
  DeliveryPartnerDocument,
  KycStatus,
  PartnerStatus,
} from '../../src/database/schemas/delivery-partner.schema';
import {
  RiderOnboarding,
  RiderOnboardingDocument,
} from '../../src/database/schemas/rider-onboarding.schema';
import { Order, OrderDocument } from '../../src/database/schemas/order.schema';
import { User, UserDocument } from '../../src/database/schemas/user.schema';
import { isValidAadhaar, RiderOnboardingService } from '../../src/modules/auth/rider-onboarding.service';
import { TestContext, closeTestApp, createTestApp, nextIp } from '../utils/test-app';
import { SeededStore, StoreSeeder, runPassword } from '../utils/store-fixtures';

const PASSWORD = runPassword();
const oid = (id: string) => new Types.ObjectId(id);
const S3_ENV = {
  S3_ENDPOINT: 'https://s3.ap-south-1.amazonaws.com',
  S3_REGION: 'ap-south-1',
  S3_BUCKET: 'smartmartkart-test-bucket',
  S3_ACCESS_KEY_ID: 'AKIATESTONLYEXAMPLE1',
  S3_SECRET_ACCESS_KEY: 'test-only-secret-not-a-real-key-000000000',
};

/** A 12-digit number that passes the Aadhaar Verhoeff checksum. */
function aadhaar(prefix11: string): string {
  for (let d = 0; d <= 9; d += 1) {
    const candidate = `${prefix11}${d}`;
    if (isValidAadhaar(candidate)) return candidate;
  }
  throw new Error('no checksum digit');
}

let plateCounter = 1000;
const plate = (): string => `MH 12 AB ${++plateCounter}`;
let docCounter = 100;
const identity = () => {
  docCounter += 1;
  return {
    aadhaarNumber: aadhaar(`2345678${String(docCounter).padStart(4, '0')}`),
    panNumber: `ABCP${String.fromCharCode(65 + (docCounter % 26))}${String(1000 + docCounter).slice(-4)}F`,
    drivingLicenceNumber: `MH12${String(20190000000 + docCounter)}`,
  };
};

/**
 * ════════════════════════════════════════════════════════════════════════
 *  "BECOME A DELIVERY PARTNER", OTP SIGN-IN, PASSWORD, PHOTOS (2026-12-17)
 * ════════════════════════════════════════════════════════════════════════
 */
describe('Partner onboarding & account security (integration)', () => {
  let ctx: TestContext;
  let server: Server;
  let seed: StoreSeeder;
  let users: Model<UserDocument>;
  let partners: Model<DeliveryPartnerDocument>;
  let onboardings: Model<RiderOnboardingDocument>;
  let orders: Model<OrderDocument>;
  let onboarding: RiderOnboardingService;
  let store: SeededStore;
  let superToken: string;
  const saved: Record<string, string | undefined> = {};

  const as = (token: string, method: 'get' | 'post' | 'put' | 'patch' | 'delete', path: string) =>
    seed.as(token, method, path);
  const anon = (path: string) => request(server).post(path).set('X-Forwarded-For', nextIp());

  async function customer(): Promise<{ id: string; phone: string; token: string }> {
    const user = await seed.user(Role.CUSTOMER, null, 'Ravi Kumar');
    return { id: user._id.toString(), phone: user.phone, token: await seed.token(user.phone) };
  }

  /** Runs a customer through vehicle + details; returns their token. */
  async function upToOtp(
    c: { token: string; phone: string },
    overrides: Partial<ReturnType<typeof identity> & { email: string; vehicleNumber: string }> = {},
  ) {
    const { vehicleNumber, ...rest } = overrides;
    const v = await as(c.token, 'put', '/auth/me/rider-onboarding/vehicle').send({
      vehicleType: 'scooter',
      vehicleNumber: vehicleNumber ?? plate(),
    });
    expect(v.status).toBe(200);
    const d = await as(c.token, 'put', '/auth/me/rider-onboarding/details').send({
      name: 'Ravi Kumar',
      phone: c.phone,
      ...identity(),
      ...rest,
    });
    expect({ status: d.status, body: d.body }).toMatchObject({ status: 200 });
    return d;
  }

  beforeAll(async () => {
    for (const [key, value] of Object.entries(S3_ENV)) {
      saved[key] = process.env[key];
      process.env[key] = value;
    }
    ctx = await createTestApp();
    server = ctx.app.getHttpServer() as Server;
    seed = new StoreSeeder(ctx, PASSWORD);
    users = ctx.app.get(getModelToken(User.name));
    partners = ctx.app.get(getModelToken(DeliveryPartner.name));
    onboardings = ctx.app.get(getModelToken(RiderOnboarding.name));
    orders = ctx.app.get(getModelToken(Order.name));
    onboarding = ctx.app.get(RiderOnboardingService);
    store = await seed.store('Echo', [{ name: 'Echo Rice', price: 6_000, mrp: 7_000 }]);
    const admin = await seed.user(Role.SUPER_ADMIN, null);
    superToken = await seed.token(admin.phone);
  }, 240_000);

  afterAll(async () => {
    if (ctx) await closeTestApp(ctx);
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  // ══════════════════════════════════════════════════════════════════
  //  Become a Delivery Partner
  // ══════════════════════════════════════════════════════════════════

  describe('become a delivery partner', () => {
    it('walks vehicle → details → OTP → submitted → activated within 24 h → switch', async () => {
      const c = await customer();

      const start = await as(c.token, 'get', '/auth/me/rider-onboarding');
      expect(start.status).toBe(200);
      expect(start.body.step).toBe('vehicle');
      expect(start.body.details).toMatchObject({ name: 'Ravi Kumar', phone: c.phone });

      const early = await as(c.token, 'put', '/auth/me/rider-onboarding/details').send({
        name: 'Ravi Kumar', phone: c.phone, ...identity(),
      });
      expect(early.status).toBe(409);
      expect(early.body.errors.code).toBe('ONBOARDING_STEP_OUT_OF_ORDER');

      const badPlate = await as(c.token, 'put', '/auth/me/rider-onboarding/vehicle').send({
        vehicleType: 'scooter', vehicleNumber: 'ZZ 99 XX 1',
      });
      expect(badPlate.status).toBe(400);
      expect(badPlate.body.errors.code).toBe('VEHICLE_NUMBER_INVALID');

      const myPlate = plate();
      const vehicle = await as(c.token, 'put', '/auth/me/rider-onboarding/vehicle').send({
        vehicleType: 'motorcycle', vehicleNumber: myPlate,
      });
      expect(vehicle.status).toBe(200);
      expect(vehicle.body.step).toBe('details');
      expect(vehicle.body.vehicle).toEqual({
        type: 'motorcycle', number: myPlate.replace(/\s/g, ''), verified: true,
      });

      const ids = identity();
      const badAadhaar = await as(c.token, 'put', '/auth/me/rider-onboarding/details').send({
        name: 'Ravi Kumar', phone: c.phone, ...ids,
        aadhaarNumber: `${ids.aadhaarNumber.slice(0, 11)}${(Number(ids.aadhaarNumber[11]) + 1) % 10}`,
      });
      expect(badAadhaar.status).toBe(400);
      expect(badAadhaar.body.errors).toMatchObject({ code: 'AADHAAR_INVALID', field: 'aadhaarNumber' });

      const badPan = await as(c.token, 'put', '/auth/me/rider-onboarding/details').send({
        name: 'Ravi Kumar', phone: c.phone, ...ids, panNumber: 'ABCDE1234F',
      });
      expect(badPan.status).toBe(400);

      const details = await as(c.token, 'put', '/auth/me/rider-onboarding/details').send({
        name: 'Ravi Kumar', phone: c.phone, email: '', ...ids,
        aadhaarNumber: `${ids.aadhaarNumber.slice(0, 4)} ${ids.aadhaarNumber.slice(4, 8)} ${ids.aadhaarNumber.slice(8)}`,
      });
      expect(details.status).toBe(200);
      expect(details.body.step).toBe('otp');
      expect(details.body.details.aadhaarMasked).toBe(`XXXX XXXX ${ids.aadhaarNumber.slice(-4)}`);
      expect(JSON.stringify(details.body)).not.toContain(ids.aadhaarNumber);
      expect(details.body.details.email).toBeNull();

      const noEmail = await as(c.token, 'post', '/auth/me/rider-onboarding/otp').send({ channel: 'email' });
      expect(noEmail.status).toBe(400);
      expect(noEmail.body.errors.code).toBe('EMAIL_REQUIRED');

      const sms = await as(c.token, 'post', '/auth/me/rider-onboarding/otp').send({ channel: 'sms' });
      expect(sms.status).toBe(200);
      expect(sms.body).toMatchObject({ channel: 'sms', expiresInSec: 300, resendInSec: 60 });
      expect(sms.body.devOtp).toMatch(/^\d{6}$/);
      expect(sms.body.sentTo).toContain('•');

      const again = await as(c.token, 'post', '/auth/me/rider-onboarding/otp').send({ channel: 'sms' });
      expect(again.status).toBe(429);
      expect(again.body.errors.code).toBe('OTP_COOLDOWN');

      const wrong = sms.body.devOtp === '000000' ? '111111' : '000000';
      const bad = await as(c.token, 'post', '/auth/me/rider-onboarding/verify').send({ otp: wrong });
      expect(bad.status).toBe(400);
      expect(bad.body.errors).toMatchObject({ code: 'OTP_INCORRECT', attemptsRemaining: 2 });

      const before = Date.now();
      const done = await as(c.token, 'post', '/auth/me/rider-onboarding/verify').send({ otp: sms.body.devOtp });
      expect(done.status).toBe(200);
      expect(done.body.step).toBe('submitted');
      expect(done.body.application).toMatchObject({
        status: PartnerStatus.PENDING, kycStatus: KycStatus.SUBMITTED, canSwitchToDelivery: false,
      });

      const draft = await onboardings.findOne({ userId: new Types.ObjectId(c.id) }).lean();
      expect(draft).toMatchObject({ submittedAt: expect.any(Date) });
      const at = draft?.activationAt?.getTime() ?? 0;
      expect(at).toBeGreaterThanOrEqual(before + 10 * 60_000 - 1000);
      expect(at).toBeLessThanOrEqual(Date.now() + 24 * 3_600_000);

      const partner = await partners.findOne({ userId: oid(c.id) }).select('+aadhaarNumber +panNumber +vehicleRegistrationNumber').lean();
      expect(partner).toMatchObject({
        vehicleRegistrationNumber: myPlate.replace(/\s/g, ''),
        aadhaarNumber: ids.aadhaarNumber,
        panNumber: ids.panNumber,
      });

      const me = await as(c.token, 'get', '/auth/me');
      expect(me.body.roles).toEqual(['customer', 'delivery']);

      const twice = await as(c.token, 'put', '/auth/me/rider-onboarding/vehicle').send({
        vehicleType: 'scooter', vehicleNumber: plate(),
      });
      expect(twice.status).toBe(409);
      expect(twice.body.errors.code).toBe('RIDER_APPLICATION_EXISTS');

      // Not yet: activation is in the future.
      expect(await onboarding.activateDue(new Date())).toBe(0);
      const later = new Date(Date.now() + 25 * 3_600_000);
      expect(await onboarding.activateDue(later)).toBeGreaterThanOrEqual(1);

      const active = await as(c.token, 'get', '/auth/me/rider-onboarding');
      expect(active.body.step).toBe('active');
      expect(active.body.application.canSwitchToDelivery).toBe(true);
      const switched = await as(c.token, 'post', '/auth/switch-role').send({ role: 'delivery' });
      expect(switched.status).toBe(200);
      expect(switched.body.user.role).toBe('delivery');
    });

    it('refuses a vehicle, Aadhaar, mobile or email that belongs to someone else', async () => {
      const first = await customer();
      const sharedPlate = plate();
      const ids = identity();
      await upToOtp(first, { vehicleNumber: sharedPlate, ...ids });
      const code = (await as(first.token, 'post', '/auth/me/rider-onboarding/otp').send({ channel: 'sms' })).body.devOtp;
      expect((await as(first.token, 'post', '/auth/me/rider-onboarding/verify').send({ otp: code })).status).toBe(200);

      const second = await customer();
      const vehicle = await as(second.token, 'put', '/auth/me/rider-onboarding/vehicle').send({
        vehicleType: 'scooter', vehicleNumber: sharedPlate,
      });
      expect(vehicle.status).toBe(409);
      expect(vehicle.body.errors.code).toBe('VEHICLE_ALREADY_REGISTERED');

      await as(second.token, 'put', '/auth/me/rider-onboarding/vehicle').send({ vehicleType: 'bicycle' });
      const sameAadhaar = await as(second.token, 'put', '/auth/me/rider-onboarding/details').send({
        name: 'Second Person', phone: second.phone, ...identity(), aadhaarNumber: ids.aadhaarNumber,
      });
      expect(sameAadhaar.status).toBe(409);
      expect(sameAadhaar.body.errors).toMatchObject({ code: 'AADHAAR_ALREADY_REGISTERED', field: 'aadhaarNumber' });

      const samePhone = await as(second.token, 'put', '/auth/me/rider-onboarding/details').send({
        name: 'Second Person', phone: first.phone, ...identity(),
      });
      expect(samePhone.status).toBe(409);
      expect(samePhone.body.errors.code).toBe('PHONE_IN_USE');
    });

    it('sends the code by email when asked, and cancels activation an admin rejected', async () => {
      const c = await customer();
      await upToOtp(c, { email: `ravi.${Date.now()}@example.com` });
      const mail = await as(c.token, 'post', '/auth/me/rider-onboarding/otp').send({ channel: 'email' });
      expect(mail.status).toBe(200);
      expect(mail.body.channel).toBe('email');
      expect(mail.body.sentTo).toMatch(/^ra.*@example\.com$/);
      const view = await as(c.token, 'get', '/auth/me/rider-onboarding');
      expect(view.body.otp.channel).toBe('email');
      expect((await as(c.token, 'post', '/auth/me/rider-onboarding/verify').send({ otp: mail.body.devOtp })).status).toBe(200);
      // The verified email lands on the account, which had none.
      expect((await users.findById(oid(c.id)).lean())?.email).toMatch(/@example\.com$/);

      const partner = await partners.findOne({ userId: oid(c.id) }).lean();
      const reject = await as(superToken, 'post', `/admin/riders/${partner?._id.toString()}/kyc/reject`).send({
        reason: 'Licence photo does not match',
      });
      expect(reject.status).toBe(200);
      await onboarding.activateDue(new Date(Date.now() + 25 * 3_600_000));
      const after = await partners.findOne({ userId: oid(c.id) }).lean();
      expect(after?.status).toBe(PartnerStatus.PENDING);
      expect(after?.kycStatus).toBe(KycStatus.REJECTED);
      const draft = await onboardings.findOne({ userId: oid(c.id) }).lean();
      expect(draft?.activationCancelledAt).toBeTruthy();
    });

    it('leaves activation to admins when riderAutoActivation is off', async () => {
      const off = await as(superToken, 'put', '/admin/settings').send({ riderAutoActivation: false });
      expect(off.status).toBe(200);
      expect(off.body.riderAutoActivation).toBe(false);
      const c = await customer();
      await upToOtp(c);
      const code = (await as(c.token, 'post', '/auth/me/rider-onboarding/otp').send({ channel: 'sms' })).body.devOtp;
      await as(c.token, 'post', '/auth/me/rider-onboarding/verify').send({ otp: code });
      expect((await onboardings.findOne({ userId: oid(c.id) }).lean())?.activationAt).toBeNull();
      await onboarding.activateDue(new Date(Date.now() + 48 * 3_600_000));
      expect((await partners.findOne({ userId: oid(c.id) }).lean())?.status).toBe(PartnerStatus.PENDING);

      // Submitted while ON, then switched OFF before its time: held back too.
      await as(superToken, 'put', '/admin/settings').send({ riderAutoActivation: true });
      const early = await customer();
      await upToOtp(early);
      const code2 = (await as(early.token, 'post', '/auth/me/rider-onboarding/otp').send({ channel: 'sms' })).body.devOtp;
      await as(early.token, 'post', '/auth/me/rider-onboarding/verify').send({ otp: code2 });
      await as(superToken, 'put', '/admin/settings').send({ riderAutoActivation: false });
      expect(await onboarding.activateDue(new Date(Date.now() + 48 * 3_600_000))).toBe(0);
      expect((await partners.findOne({ userId: oid(early.id) }).lean())?.status).toBe(PartnerStatus.PENDING);
      await as(superToken, 'put', '/admin/settings').send({ riderAutoActivation: true });
    });

    it('is for customers only', async () => {
      const res = await as(store.ownerToken, 'get', '/auth/me/rider-onboarding');
      expect(res.status).toBe(403);
    });
  });

  // ══════════════════════════════════════════════════════════════════
  //  OTP sign-in and change password
  // ══════════════════════════════════════════════════════════════════

  describe('OTP sign-in', () => {
    it('signs in with a code and answers the same for unknown numbers', async () => {
      const c = await customer();
      const req1 = await anon('/auth/login/otp/request').send({ identifier: c.phone });
      expect(req1.status).toBe(200);
      expect(req1.body).toMatchObject({ channel: 'sms', expiresInSec: 300 });
      expect(req1.body.devOtp).toMatch(/^\d{6}$/);

      const wrong = req1.body.devOtp === '000000' ? '111111' : '000000';
      const bad = await anon('/auth/login/otp/verify').send({ requestId: req1.body.requestId, otp: wrong });
      expect(bad.status).toBe(401);
      expect(bad.body.errors).toMatchObject({ code: 'OTP_INCORRECT', attemptsRemaining: 2 });

      const ok = await anon('/auth/login/otp/verify').send({ requestId: req1.body.requestId, otp: req1.body.devOtp });
      expect(ok.status).toBe(200);
      expect(ok.body.accessToken).toBeTruthy();
      expect(ok.body.user.id).toBe(c.id);
      expect(String(ok.headers['set-cookie'])).toContain('tokri_rt=');

      const replay = await anon('/auth/login/otp/verify').send({ requestId: req1.body.requestId, otp: req1.body.devOtp });
      expect(replay.status).toBe(401);

      const ghost = await anon('/auth/login/otp/request').send({ identifier: '9111111119' });
      expect(ghost.status).toBe(200);
      expect(ghost.body.sentTo).toBeNull();
      expect(ghost.body.devOtp).toBeUndefined();
    });
  });

  describe('change password', () => {
    it('needs the current password and signs in with the new one', async () => {
      const c = await customer();
      const wrong = await as(c.token, 'post', '/auth/me/password').send({
        currentPassword: 'not-the-password', newPassword: 'Brand-New-Passw0rd',
      });
      expect(wrong.status).toBe(400);
      expect(wrong.body.errors.code).toBe('CURRENT_PASSWORD_INCORRECT');

      const same = await as(c.token, 'post', '/auth/me/password').send({
        currentPassword: PASSWORD, newPassword: PASSWORD,
      });
      expect(same.status).toBe(400);
      expect(same.body.errors.code).toBe('PASSWORD_UNCHANGED');

      const ok = await as(c.token, 'post', '/auth/me/password').send({
        currentPassword: PASSWORD, newPassword: 'Brand-New-Passw0rd',
      });
      expect(ok.status).toBe(200);
      expect(ok.body).toMatchObject({ changed: true });
      expect(ok.body.accessToken).toBeTruthy();
      expect((await seed.login(c.phone)).status).toBe(401);
      expect((await seed.login(c.phone, 'Brand-New-Passw0rd')).status).toBe(200);
    });
  });

  // ══════════════════════════════════════════════════════════════════
  //  Uploads: avatar, store media, review photos
  // ══════════════════════════════════════════════════════════════════

  describe('photo uploads', () => {
    it('presigns and attaches only your own avatar upload', async () => {
      const c = await customer();
      const pre = await as(c.token, 'post', '/auth/me/avatar/upload-url').send({ contentType: 'image/jpeg', sizeBytes: 120_000 });
      expect(pre.status).toBe(201);
      expect(pre.body.publicUrl).toContain(`/smartmartkart-test-bucket/users/${c.id}/avatar/`);
      expect(pre.body.uploadUrl).toContain('X-Amz-Signature=');

      const foreign = await as(c.token, 'put', '/auth/me/avatar').send({ url: 'https://evil.example.com/x.jpg' });
      expect(foreign.status).toBe(400);
      expect(foreign.body.errors.code).toBe('UPLOAD_NOT_RECOGNISED');
      const other = await as(c.token, 'put', '/auth/me/avatar').send({
        url: pre.body.publicUrl.replace(`/users/${c.id}/`, `/users/${new Types.ObjectId().toString()}/`),
      });
      expect(other.status).toBe(400);

      const set = await as(c.token, 'put', '/auth/me/avatar').send({ url: pre.body.publicUrl });
      expect(set.status).toBe(200);
      expect(set.body.avatarUrl).toBe(pre.body.publicUrl);
      const cleared = await as(c.token, 'put', '/auth/me/avatar').send({ url: null });
      expect(cleared.body.avatarUrl).toBeNull();
    });

    it('presigns a store logo under the store’s own prefix', async () => {
      const res = await as(store.ownerToken, 'post', '/vendor/profile/media/upload-url').send({
        kind: 'logo', contentType: 'image/png', sizeBytes: 50_000,
      });
      expect(res.status).toBe(201);
      expect(res.body.publicUrl).toContain(`/vendors/${store.vendorId}/store/logo/`);
      const saved = await as(store.ownerToken, 'put', '/vendor/profile').send({ logoUrl: res.body.publicUrl });
      expect(saved.status).toBe(200);
      expect(saved.body.logoUrl).toBe(res.body.publicUrl);
    });

    it('lets a customer who received the product attach review photos', async () => {
      const c = await customer();
      const productId = store.products[0]?.id ?? '';
      const before = await as(c.token, 'post', `/products/${productId}/reviews/photo-upload-url`).send({
        contentType: 'image/jpeg', sizeBytes: 90_000,
      });
      expect(before.status).toBe(403);

      await orders.create({
        orderNo: `PO-20261217-${Date.now() % 100000}`,
        customerId: new Types.ObjectId(c.id),
        vendorId: new Types.ObjectId(store.vendorId),
        items: [{ productId: new Types.ObjectId(productId), name: 'Echo Rice', unit: '500 g', price: 6_000, qty: 1, lineTotal: 6_000 }],
        pricing: { itemsSubtotal: 6_000, discount: 0, deliveryFee: 0, taxes: 0, grandTotal: 6_000, commissionPct: 12, commissionAmount: 720, vendorPayout: 5_280 },
        address: { line1: '1 Lane', city: 'Pune', pincode: '411001', location: { type: 'Point', coordinates: [73.86, 18.52] }, phone: '9000000001' },
        payment: { method: 'cod', status: 'pending' },
        status: 'DELIVERED',
        placedAt: new Date(),
        deliveredAt: new Date(),
      });

      const pre = await as(c.token, 'post', `/products/${productId}/reviews/photo-upload-url`).send({
        contentType: 'image/jpeg', sizeBytes: 90_000,
      });
      expect(pre.status).toBe(201);
      expect(pre.body.publicUrl).toContain(`/reviews/${c.id}/`);

      const foreign = await as(c.token, 'post', `/products/${productId}/reviews`).send({
        rating: 5, photos: ['https://evil.example.com/a.jpg'],
      });
      expect(foreign.status).toBe(400);

      const tooMany = await as(c.token, 'post', `/products/${productId}/reviews`).send({
        rating: 5, photos: [pre.body.publicUrl, pre.body.publicUrl, pre.body.publicUrl, pre.body.publicUrl],
      });
      expect(tooMany.status).toBe(400);

      const created = await as(c.token, 'post', `/products/${productId}/reviews`).send({
        rating: 5, comment: 'Great rice', photos: [pre.body.publicUrl],
      });
      expect(created.status).toBe(201);
      expect(created.body.photos).toEqual([pre.body.publicUrl]);

      const list = await request(server).get(`/products/${productId}/reviews`).set('X-Forwarded-For', nextIp());
      expect(list.body.data[0].photos).toEqual([pre.body.publicUrl]);
    });
  });

  // ══════════════════════════════════════════════════════════════════
  //  Delivery code
  // ══════════════════════════════════════════════════════════════════

  describe('delivery code', () => {
    it('issues a fresh code to the owner, five times at most', async () => {
      const c = await customer();
      const order = await orders.create({
        orderNo: `DO-20261217-${Date.now() % 100000}`,
        customerId: new Types.ObjectId(c.id),
        vendorId: new Types.ObjectId(store.vendorId),
        items: [{ productId: new Types.ObjectId(store.products[0]?.id), name: 'Echo Rice', unit: '500 g', price: 6_000, qty: 1, lineTotal: 6_000 }],
        pricing: { itemsSubtotal: 6_000, discount: 0, deliveryFee: 0, taxes: 0, grandTotal: 6_000, commissionPct: 12, commissionAmount: 720, vendorPayout: 5_280 },
        address: { line1: '1 Lane', city: 'Pune', pincode: '411001', location: { type: 'Point', coordinates: [73.86, 18.52] }, phone: '9000000002' },
        payment: { method: 'cod', status: 'pending' },
        status: 'ACCEPTED',
        placedAt: new Date(),
      });
      const path = `/orders/${order._id.toString()}/delivery-otp`;
      const first = await as(c.token, 'post', path).send({});
      expect(first.status).toBe(200);
      expect(first.body.deliveryOtp).toMatch(/^\d{4}$/);
      expect(first.body.sentTo).toBe('90••••••02');

      const stranger = await customer();
      expect((await as(stranger.token, 'post', path).send({})).status).toBe(404);

      await orders.updateOne({ _id: order._id }, { $set: { deliveryOtpResends: 5 } });
      const capped = await as(c.token, 'post', path).send({});
      expect(capped.status).toBe(429);
      expect(capped.body.errors.code).toBe('DELIVERY_OTP_RESEND_LIMIT');
    });
  });
});
