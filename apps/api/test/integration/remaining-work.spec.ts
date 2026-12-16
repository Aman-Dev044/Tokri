import 'reflect-metadata';
import { ConfigService } from '@nestjs/config';
import { getModelToken } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import request from 'supertest';
import type { Server } from 'node:http';

import { Role } from '../../src/common/constants/roles.enum';
import { StaffRole } from '../../src/common/constants/permissions';
import {
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
} from '../../src/common/constants/order-status.enum';
import { PasswordService } from '../../src/common/utils/password.service';
import {
  DeliveryPartner,
  DeliveryPartnerDocument,
  KycStatus,
  PartnerStatus,
  VehicleType,
} from '../../src/database/schemas/delivery-partner.schema';
import { point } from '../../src/database/schemas/geo-point';
import { Order, OrderDocument } from '../../src/database/schemas/order.schema';
import {
  RiderWallet,
  RiderWalletDocument,
} from '../../src/database/schemas/rider-wallet.schema';
import {
  WalletTransaction,
  WalletTransactionDocument,
} from '../../src/database/schemas/wallet-transaction.schema';
import { User, UserDocument } from '../../src/database/schemas/user.schema';
import {
  Vendor,
  VendorDocument,
  VendorStatus,
} from '../../src/database/schemas/vendor.schema';
import { AssignmentService } from '../../src/modules/delivery/assignment.service';
import { pickupCodeFor } from '../../src/modules/delivery/pickup-code';
import { TestContext, closeTestApp, createTestApp, nextIp } from '../utils/test-app';
import { SeededStore, StoreSeeder, runPassword } from '../utils/store-fixtures';

const PASSWORD = runPassword();
/** The seeded store sits at Pune (73.8567, 18.5204). */
const STORE = { lat: 18.5204, lng: 73.8567 };
const DROP = { lat: 18.53, lng: 73.87 };

/**
 * ════════════════════════════════════════════════════════════════════════
 *  "REMAINING BACKEND & SERVER WORK" (2026-12-16)
 * ════════════════════════════════════════════════════════════════════════
 *
 * Rider earnings credited per delivery, bank/UPI withdrawals, COD cash
 * settlement, per-store free-delivery threshold, store dispatch mode,
 * floor prices, settlement order breakdown, the pickup handover code and
 * the banners CMS.
 */
describe('Remaining backend work (integration)', () => {
  let ctx: TestContext;
  let server: Server;
  let seed: StoreSeeder;
  let users: Model<UserDocument>;
  let partners: Model<DeliveryPartnerDocument>;
  let orders: Model<OrderDocument>;
  let wallets: Model<RiderWalletDocument>;
  let ledger: Model<WalletTransactionDocument>;
  let vendors: Model<VendorDocument>;
  let passwords: PasswordService;
  let assignments: AssignmentService;
  let secret: string;

  let store: SeededStore;
  let superToken: string;
  let adminToken: string;
  let customerId: Types.ObjectId;
  let counter = 0;

  const as = (token: string, method: 'get' | 'post' | 'put' | 'patch' | 'delete', path: string) =>
    seed.as(token, method, path);
  const anon = (path: string) => request(server).get(path).set('X-Forwarded-For', nextIp());

  /** A verified, active rider at the store door, with a wallet. */
  async function rider(options: {
    vendorId?: Types.ObjectId | null;
    balancePaise?: number;
    kycStatus?: KycStatus;
    at?: { lat: number; lng: number };
  } = {}): Promise<{ token: string; partnerId: Types.ObjectId; userId: Types.ObjectId }> {
    const user = await seed.user(Role.DELIVERY, new Types.ObjectId(store.vendorId));
    const at = options.at ?? STORE;
    const partner = await partners.create({
      userId: user._id,
      vendorId: options.vendorId === undefined ? null : options.vendorId,
      vehicleType: VehicleType.SCOOTER,
      isOnline: true,
      isAvailable: true,
      currentLocation: point(at.lng, at.lat),
      locationAt: new Date(),
      status: PartnerStatus.ACTIVE,
      kycStatus: options.kycStatus ?? KycStatus.VERIFIED,
    });
    await wallets.create({ partnerId: partner._id, balancePaise: options.balancePaise ?? 0 });
    return { token: await seed.token(user.phone), partnerId: partner._id, userId: user._id };
  }

  /** An order already in the rider's hands, at the given status. */
  async function orderFor(
    partnerId: Types.ObjectId | null,
    status: OrderStatus,
    options: { otp?: string; cod?: boolean; grandTotal?: number; deliveredAt?: Date } = {},
  ): Promise<OrderDocument> {
    const n = String(++counter).padStart(4, '0');
    const grandTotal = options.grandTotal ?? 10_900;
    const order = await orders.create({
      orderNo: `RW-20261216-${n}`,
      customerId,
      vendorId: new Types.ObjectId(store.vendorId),
      deliveryPartnerId: partnerId,
      items: [
        {
          productId: new Types.ObjectId(store.products[0]?.id),
          name: 'Rice',
          unit: '500 g',
          price: 8_000,
          qty: 1,
          lineTotal: 8_000,
        },
      ],
      pricing: {
        itemsSubtotal: 8_000,
        discount: 0,
        deliveryFee: 2_900,
        taxes: 0,
        grandTotal,
        commissionPct: 12,
        commissionAmount: 960,
        vendorPayout: 7_040,
      },
      address: {
        label: 'Home',
        line1: '7 Lane',
        city: 'Pune',
        pincode: '411001',
        location: point(DROP.lng, DROP.lat),
        phone: '9000012345',
      },
      payment: {
        method: options.cod === false ? PaymentMethod.ONLINE : PaymentMethod.COD,
        status: options.cod === false ? PaymentStatus.PAID : PaymentStatus.PENDING,
      },
      status,
      statusHistory: [],
      deliveryOtpHash: options.otp ? await passwords.hash(options.otp) : null,
      placedAt: new Date(),
      readyAt: new Date(),
      deliveredAt: options.deliveredAt ?? null,
    });
    if (partnerId && status !== OrderStatus.DELIVERED) {
      await partners.updateOne(
        { _id: partnerId },
        { $set: { activeOrderId: order._id, isAvailable: false } },
      );
    }
    return order;
  }

  /** Delivers through the real endpoint so the credit path is exercised. */
  async function deliver(
    token: string,
    partnerId: Types.ObjectId,
    options: { cod?: boolean } = {},
  ): Promise<OrderDocument> {
    const order = await orderFor(partnerId, OrderStatus.OUT_FOR_DELIVERY, {
      otp: '2468',
      cod: options.cod,
    });
    const res = await as(token, 'post', `/delivery/orders/${order._id.toString()}/deliver`).send({
      otp: '2468',
    });
    expect(res.status).toBe(200);
    return order;
  }

  beforeAll(async () => {
    ctx = await createTestApp();
    server = ctx.app.getHttpServer() as Server;
    seed = new StoreSeeder(ctx, PASSWORD);
    users = ctx.app.get(getModelToken(User.name));
    partners = ctx.app.get(getModelToken(DeliveryPartner.name));
    orders = ctx.app.get(getModelToken(Order.name));
    wallets = ctx.app.get(getModelToken(RiderWallet.name));
    ledger = ctx.app.get(getModelToken(WalletTransaction.name));
    vendors = ctx.app.get(getModelToken(Vendor.name));
    passwords = ctx.app.get(PasswordService);
    assignments = ctx.app.get(AssignmentService);
    secret = ctx.app.get(ConfigService).getOrThrow<string>('jwt.accessSecret');

    store = await seed.store('Delta', [
      { name: 'Delta Rice', price: 8_000, mrp: 9_000 },
      { name: 'Delta Dal', price: 12_000, mrp: 15_000 },
    ]);
    await vendors.updateOne({ _id: store.vendorId }, { $set: { serviceRadiusKm: 5 } });

    const customer = await seed.user(Role.CUSTOMER, null);
    customerId = customer._id;

    const superAdmin = await seed.user(Role.SUPER_ADMIN, null);
    superToken = await seed.token(superAdmin.phone);
    const admin = await seed.user(Role.ADMIN, null);
    adminToken = await seed.token(admin.phone);
  }, 240_000);

  afterAll(async () => {
    if (ctx) await closeTestApp(ctx);
  });

  // ══════════════════════════════════════════════════════════════════
  //  Earnings credit and COD cash in hand
  // ══════════════════════════════════════════════════════════════════

  describe('a delivery pays the rider', () => {
    it('credits the payout as an EARNING and holds back COD cash', async () => {
      const r = await rider();
      const order = await deliver(r.token, r.partnerId);

      const rows = await ledger.find({ orderId: order._id, type: 'earning' }).lean();
      expect(rows).toHaveLength(1);
      const payout = rows[0]?.amountPaise ?? 0;
      expect(payout).toBeGreaterThan(0);

      const wallet = await as(r.token, 'get', '/delivery/wallet');
      expect(wallet.status).toBe(200);
      expect(wallet.body.balancePaise).toBe(payout);
      expect(wallet.body.lifetimeEarnedPaise).toBe(payout);
      expect(wallet.body.codCashInHandPaise).toBe(10_900);
      // The cash the rider holds is the platform's: nothing is withdrawable
      // until it is settled.
      expect(wallet.body.withdrawablePaise).toBe(Math.max(0, payout - 10_900));

      const cod = await as(r.token, 'get', '/delivery/cod');
      expect(cod.body).toMatchObject({
        cashInHandPaise: 10_900,
        pendingRemittancePaise: 0,
        remittablePaise: 10_900,
        lifetimeCollectedPaise: 10_900,
      });
    });

    it('never pays the same order twice — the earning index is unique', async () => {
      const r = await rider();
      const order = await deliver(r.token, r.partnerId, { cod: false });
      await expect(
        ledger.create({
          partnerId: r.partnerId,
          type: 'earning',
          amountPaise: 100,
          balanceAfterPaise: 0,
          orderId: order._id,
        }),
      ).rejects.toMatchObject({ code: 11000 });
    });
  });

  // ══════════════════════════════════════════════════════════════════
  //  Payout account and withdrawals
  // ══════════════════════════════════════════════════════════════════

  describe('withdrawals', () => {
    it('masks the bank account and clears it when switching to UPI', async () => {
      const r = await rider();
      expect((await as(r.token, 'get', '/delivery/payout-account')).body).toEqual({});

      const bank = await as(r.token, 'put', '/delivery/payout-account').send({
        method: 'bank',
        accountHolderName: 'Ravi Kumar',
        accountNumber: '50100123456789',
        ifsc: 'hdfc0001234',
      });
      expect(bank.status).toBe(200);
      expect(bank.body.accountNumberMasked).toBe('XXXXXXXXXX6789');
      expect(bank.body.ifsc).toBe('HDFC0001234');
      expect(JSON.stringify(bank.body)).not.toContain('50100123456789');

      const bad = await as(r.token, 'put', '/delivery/payout-account').send({
        method: 'bank',
        accountHolderName: 'Ravi Kumar',
        accountNumber: '12',
        ifsc: 'NOPE',
      });
      expect(bad.status).toBe(400);

      const upi = await as(r.token, 'put', '/delivery/payout-account').send({
        method: 'upi',
        accountHolderName: 'Ravi Kumar',
        upiId: 'Ravi@OkHdfc',
      });
      expect(upi.status).toBe(200);
      expect(upi.body).toMatchObject({ method: 'upi', upiId: 'ravi@okhdfc', accountNumberMasked: null, ifsc: null });
    });

    it('explains why a rider cannot withdraw, then holds and gives back the money', async () => {
      const r = await rider({ balancePaise: 60_000 });

      let summary = await as(r.token, 'get', '/delivery/wallet/withdrawals/summary');
      expect(summary.body).toMatchObject({
        canWithdraw: false,
        blockedReason: 'PAYOUT_ACCOUNT_REQUIRED',
        withdrawablePaise: 60_000,
        minWithdrawalPaise: 10_000,
      });
      const noAccount = await as(r.token, 'post', '/delivery/wallet/withdrawals').send({ amountPaise: 20_000 });
      expect(noAccount.status).toBe(409);
      expect(noAccount.body.errors.code).toBe('PAYOUT_ACCOUNT_REQUIRED');

      await as(r.token, 'put', '/delivery/payout-account').send({
        method: 'upi',
        accountHolderName: 'Ravi Kumar',
        upiId: 'ravi@okhdfc',
      });

      const tooSmall = await as(r.token, 'post', '/delivery/wallet/withdrawals').send({ amountPaise: 5_000 });
      expect(tooSmall.status).toBe(400);
      expect(tooSmall.body.errors.code).toBe('BELOW_MIN_WITHDRAWAL');

      const tooBig = await as(r.token, 'post', '/delivery/wallet/withdrawals').send({ amountPaise: 70_000 });
      expect(tooBig.status).toBe(409);
      expect(tooBig.body.errors.code).toBe('INSUFFICIENT_WITHDRAWABLE_BALANCE');

      const made = await as(r.token, 'post', '/delivery/wallet/withdrawals').send({ amountPaise: 25_000 });
      expect(made.status).toBe(201);
      expect(made.body).toMatchObject({ status: 'requested', amountPaise: 25_000 });
      expect(made.body.destination).toMatchObject({ method: 'upi', upiId: 'ravi@okhdfc' });
      expect((await wallets.findOne({ partnerId: r.partnerId }).lean())?.balancePaise).toBe(35_000);

      const second = await as(r.token, 'post', '/delivery/wallet/withdrawals').send({ amountPaise: 10_000 });
      expect(second.status).toBe(409);
      expect(second.body.errors.code).toBe('WITHDRAWAL_PENDING');

      summary = await as(r.token, 'get', '/delivery/wallet/withdrawals/summary');
      expect(summary.body.blockedReason).toBe('WITHDRAWAL_PENDING');
      expect(summary.body.pendingWithdrawal.id).toBe(made.body.id);

      const cancelled = await as(r.token, 'post', `/delivery/wallet/withdrawals/${made.body.id}/cancel`).send({});
      expect(cancelled.status).toBe(200);
      expect(cancelled.body.status).toBe('cancelled');
      expect((await wallets.findOne({ partnerId: r.partnerId }).lean())?.balancePaise).toBe(60_000);

      const again = await as(r.token, 'post', `/delivery/wallet/withdrawals/${made.body.id}/cancel`).send({});
      expect(again.status).toBe(409);
      expect(again.body.errors.code).toBe('WITHDRAWAL_NOT_OPEN');

      const types = (await ledger.find({ partnerId: r.partnerId }).lean()).map((row) => row.type);
      expect(types).toEqual(expect.arrayContaining(['withdrawal', 'withdrawal_reversal']));
    });

    it('keeps COD cash back from what can be withdrawn', async () => {
      const r = await rider({ balancePaise: 30_000 });
      await wallets.updateOne({ partnerId: r.partnerId }, { $set: { codCashInHandPaise: 25_000 } });
      await as(r.token, 'put', '/delivery/payout-account').send({
        method: 'upi',
        accountHolderName: 'Asha',
        upiId: 'asha@ybl',
      });
      const res = await as(r.token, 'post', '/delivery/wallet/withdrawals').send({ amountPaise: 10_000 });
      expect(res.status).toBe(409);
      expect(res.body.errors.code).toBe('INSUFFICIENT_WITHDRAWABLE_BALANCE');
    });

    it('refuses a rider whose KYC is not verified', async () => {
      const r = await rider({ balancePaise: 30_000, kycStatus: KycStatus.SUBMITTED });
      const res = await as(r.token, 'post', '/delivery/wallet/withdrawals').send({ amountPaise: 10_000 });
      expect(res.status).toBe(403);
      expect(res.body.errors.code).toBe('KYC_NOT_VERIFIED');
    });

    it('lets an admin pay (SUPER_ADMIN only) or reject, and shows the full account to the payer', async () => {
      const r = await rider({ balancePaise: 80_000 });
      await as(r.token, 'put', '/delivery/payout-account').send({
        method: 'bank',
        accountHolderName: 'Ravi Kumar',
        accountNumber: '50100123456789',
        ifsc: 'HDFC0001234',
      });
      const first = await as(r.token, 'post', '/delivery/wallet/withdrawals').send({ amountPaise: 30_000 });
      expect(first.status).toBe(201);

      const list = await as(adminToken, 'get', `/admin/rider-payouts?status=requested&partnerId=${r.partnerId.toString()}`);
      expect(list.status).toBe(200);
      expect(list.body.data[0].destination.accountNumberMasked).toBe('XXXXXXXXXX6789');
      expect(list.body.data[0].destination.accountNumber).toBeUndefined();
      expect(list.body.data[0].rider.partnerId).toBe(r.partnerId.toString());

      const detail = await as(adminToken, 'get', `/admin/rider-payouts/${first.body.id}`);
      expect(detail.body.destination.accountNumber).toBe('50100123456789');

      const adminPay = await as(adminToken, 'post', `/admin/rider-payouts/${first.body.id}/pay`).send({ utr: 'HDFCN5202612160001' });
      expect(adminPay.status).toBe(403);

      const paid = await as(superToken, 'post', `/admin/rider-payouts/${first.body.id}/pay`).send({ utr: 'HDFCN5202612160001' });
      expect(paid.status).toBe(200);
      expect(paid.body).toMatchObject({ status: 'paid', utr: 'HDFCN5202612160001' });
      const twice = await as(superToken, 'post', `/admin/rider-payouts/${first.body.id}/pay`).send({ utr: 'HDFCN5202612160001' });
      expect(twice.status).toBe(409);
      expect((await wallets.findOne({ partnerId: r.partnerId }).lean())?.lifetimeWithdrawnPaise).toBe(30_000);

      const second = await as(r.token, 'post', '/delivery/wallet/withdrawals').send({ amountPaise: 20_000 });
      expect(second.status).toBe(201);
      const rejected = await as(adminToken, 'post', `/admin/rider-payouts/${second.body.id}/reject`).send({
        reason: 'Account name does not match KYC',
      });
      expect(rejected.status).toBe(200);
      expect(rejected.body).toMatchObject({ status: 'rejected', rejectionReason: 'Account name does not match KYC' });
      // 80k − 30k paid; the rejected 20k came back.
      expect((await wallets.findOne({ partnerId: r.partnerId }).lean())?.balancePaise).toBe(50_000);
    });

    it('reads the minimum from platform settings', async () => {
      const put = await as(superToken, 'put', '/admin/settings').send({ riderMinWithdrawalPaise: 50_000 });
      expect(put.status).toBe(200);
      expect(put.body.riderMinWithdrawalPaise).toBe(50_000);
      const r = await rider({ balancePaise: 60_000 });
      const summary = await as(r.token, 'get', '/delivery/wallet/withdrawals/summary');
      expect(summary.body.minWithdrawalPaise).toBe(50_000);
      await as(superToken, 'put', '/admin/settings').send({ riderMinWithdrawalPaise: 10_000 });
    });
  });

  // ══════════════════════════════════════════════════════════════════
  //  COD cash settlement
  // ══════════════════════════════════════════════════════════════════

  describe('COD cash', () => {
    it('reports, verifies, rejects and nets cash against the wallet', async () => {
      const r = await rider({ balancePaise: 40_000 });
      await wallets.updateOne({ partnerId: r.partnerId }, { $set: { codCashInHandPaise: 30_000 } });

      const over = await as(r.token, 'post', '/delivery/cod/remittances').send({
        amountPaise: 40_000,
        mode: 'upi',
        reference: 'UPI123456',
      });
      expect(over.status).toBe(409);
      expect(over.body.errors.code).toBe('REMITTANCE_EXCEEDS_CASH_IN_HAND');

      const noRef = await as(r.token, 'post', '/delivery/cod/remittances').send({ amountPaise: 10_000, mode: 'upi' });
      expect(noRef.status).toBe(400);

      const a = await as(r.token, 'post', '/delivery/cod/remittances').send({
        amountPaise: 10_000,
        mode: 'upi',
        reference: 'UPI123456',
      });
      expect(a.status).toBe(201);
      expect(a.body.status).toBe('submitted');
      const b = await as(r.token, 'post', '/delivery/cod/remittances').send({
        amountPaise: 5_000,
        mode: 'cash_deposit',
      });
      expect(b.status).toBe(201);

      let cod = await as(r.token, 'get', '/delivery/cod');
      expect(cod.body).toMatchObject({ cashInHandPaise: 30_000, pendingRemittancePaise: 15_000, remittablePaise: 15_000 });

      const balances = await as(adminToken, 'get', '/admin/cod/balances');
      const mine = balances.body.data.find((row: { partnerId: string }) => row.partnerId === r.partnerId.toString());
      expect(mine).toMatchObject({ cashInHandPaise: 30_000, pendingRemittancePaise: 15_000 });

      const verified = await as(adminToken, 'post', `/admin/cod/remittances/${a.body.id}/verify`).send({});
      expect(verified.status).toBe(200);
      expect(verified.body.status).toBe('verified');
      const reverify = await as(adminToken, 'post', `/admin/cod/remittances/${a.body.id}/verify`).send({});
      expect(reverify.status).toBe(409);

      const rejected = await as(adminToken, 'post', `/admin/cod/remittances/${b.body.id}/reject`).send({ reason: 'No deposit found' });
      expect(rejected.status).toBe(200);

      cod = await as(r.token, 'get', '/delivery/cod');
      expect(cod.body).toMatchObject({ cashInHandPaise: 20_000, pendingRemittancePaise: 0, lifetimeRemittedPaise: 10_000 });

      const adminSettle = await as(adminToken, 'post', `/admin/cod/riders/${r.partnerId.toString()}/settle`).send({
        amountPaise: 20_000,
        note: 'Weekly netting',
      });
      expect(adminSettle.status).toBe(403);

      const settled = await as(superToken, 'post', `/admin/cod/riders/${r.partnerId.toString()}/settle`).send({
        amountPaise: 20_000,
        note: 'Weekly netting',
      });
      expect(settled.status).toBe(200);
      expect(settled.body).toMatchObject({ balancePaise: 20_000, cashInHandPaise: 0 });
      expect(settled.body.remittance.status).toBe('settled');

      const tooMuch = await as(superToken, 'post', `/admin/cod/riders/${r.partnerId.toString()}/settle`).send({
        amountPaise: 1_000,
        note: 'Nothing left',
      });
      expect(tooMuch.status).toBe(409);
    });
  });

  // ══════════════════════════════════════════════════════════════════
  //  Store settings: threshold and dispatch mode
  // ══════════════════════════════════════════════════════════════════

  describe('store settings', () => {
    it('prices delivery against the store’s own free-delivery threshold', async () => {
      const buyer = await seed.user(Role.CUSTOMER, null);
      const token = await seed.token(buyer.phone);

      const put = await as(store.ownerToken, 'put', '/vendor/profile').send({ freeDeliveryThresholdPaise: 5_000 });
      expect(put.status).toBe(200);
      expect(put.body.freeDeliveryThresholdPaise).toBe(5_000);

      const cart = await as(token, 'post', '/cart').send({ vendorId: store.vendorId, productId: store.products[0]?.id, qty: 1 });
      expect(cart.status).toBe(201);
      const read = await as(token, 'get', '/cart');
      expect(read.body.pricing.freeDeliveryThresholdPaise).toBe(5_000);
      expect(read.body.pricing.deliveryFee).toBe(0);

      const detail = await anon(`/stores/${store.slug}`);
      expect(detail.body.freeDeliveryThreshold).toBe(5_000);

      await as(store.ownerToken, 'put', '/vendor/profile').send({ freeDeliveryThresholdPaise: null });
      const reset = await as(token, 'get', '/cart');
      expect(reset.body.pricing.freeDeliveryThresholdPaise).toBe(49_900);
      expect(reset.body.pricing.deliveryFee).toBeGreaterThan(0);
    });

    it('offers orders only to the pool the store chose', async () => {
      // Everyone else offline, so the pool is exactly these two riders.
      await partners.updateMany({}, { $set: { isOnline: false, isAvailable: false } });
      const platformRider = await rider({ vendorId: null });
      const ownRider = await rider({ vendorId: new Types.ObjectId(store.vendorId), at: { lat: STORE.lat + 0.01, lng: STORE.lng } });

      const put = await as(store.ownerToken, 'put', '/vendor/profile').send({ dispatchMode: 'own_riders_only' });
      expect(put.status).toBe(200);
      expect(put.body.dispatchMode).toBe('own_riders_only');

      const own = await orderFor(null, OrderStatus.READY_FOR_PICKUP);
      const first = await assignments.dispatch(own._id);
      expect(first).toMatchObject({ result: 'offered', partnerId: ownRider.partnerId.toString() });

      await as(store.ownerToken, 'put', '/vendor/profile').send({ dispatchMode: 'platform_only' });
      const pool = await orderFor(null, OrderStatus.READY_FOR_PICKUP);
      const second = await assignments.dispatch(pool._id);
      expect(second).toMatchObject({ result: 'offered', partnerId: platformRider.partnerId.toString() });

      const bad = await as(store.ownerToken, 'put', '/vendor/profile').send({ dispatchMode: 'anyone' });
      expect(bad.status).toBe(400);
      await as(store.ownerToken, 'put', '/vendor/profile').send({ dispatchMode: 'mixed' });
    });
  });

  // ══════════════════════════════════════════════════════════════════
  //  Floor price
  // ══════════════════════════════════════════════════════════════════

  describe('floor price', () => {
    it('lets the owner set a floor, refuses prices under it, and keeps staff off it', async () => {
      const productId = store.products[1]?.id ?? '';
      const set = await as(store.ownerToken, 'patch', `/vendor/products/${productId}`).send({ floorPrice: 10_000 });
      expect(set.status).toBe(200);
      expect(set.body.floorPrice).toBe(10_000);

      const under = await as(store.ownerToken, 'patch', `/vendor/products/${productId}`).send({ price: 9_000 });
      expect(under.status).toBe(400);
      expect(under.body.errors.code).toBe('PRICE_BELOW_FLOOR');

      const aboveMrp = await as(store.ownerToken, 'patch', `/vendor/products/${productId}`).send({ floorPrice: 20_000 });
      expect(aboveMrp.status).toBe(400);
      expect(aboveMrp.body.errors.code).toBe('FLOOR_ABOVE_MRP');

      const staff = await users.create({
        name: 'Delta Stock Clerk',
        phone: `95${String(Date.now()).slice(-8)}`,
        passwordHash: await passwords.hash(PASSWORD),
        role: Role.STAFF,
        status: 'active',
        vendorId: new Types.ObjectId(store.vendorId),
        staffProfile: { staffRole: StaffRole.CUSTOM, permissions: ['products.view', 'products.manage'] },
      });
      const staffToken = await seed.token(staff.phone);
      const staffFloor = await as(staffToken, 'patch', `/vendor/products/${productId}`).send({ floorPrice: 1_000 });
      expect(staffFloor.status).toBe(403);
      expect(staffFloor.body.errors.code).toBe('FLOOR_PRICE_FORBIDDEN');
      const staffUnder = await as(staffToken, 'patch', `/vendor/products/${productId}`).send({ price: 9_500 });
      expect(staffUnder.status).toBe(400);
      const staffOk = await as(staffToken, 'patch', `/vendor/products/${productId}`).send({ price: 11_000 });
      expect(staffOk.status).toBe(200);

      const cleared = await as(store.ownerToken, 'patch', `/vendor/products/${productId}`).send({ floorPrice: null });
      expect(cleared.body.floorPrice).toBeNull();
    });
  });

  // ══════════════════════════════════════════════════════════════════
  //  Settlement order breakdown
  // ══════════════════════════════════════════════════════════════════

  describe('settlement detail', () => {
    it('lists every order in the payout', async () => {
      const yesterday = new Date(Date.now() - 86_400_000);
      const a = await orderFor(null, OrderStatus.DELIVERED, { deliveredAt: yesterday });
      const b = await orderFor(null, OrderStatus.DELIVERED, { deliveredAt: yesterday, cod: false });
      const day = yesterday.toISOString().slice(0, 10);

      const gen = await as(superToken, 'post', '/admin/settlements/generate').send({
        periodStart: `${day}T00:00:00.000Z`,
        periodEnd: `${day}T23:59:59.999Z`,
        vendorId: store.vendorId,
      });
      expect(gen.status).toBe(201);
      const settlementId = gen.body.created[0]?.id as string;
      expect(settlementId).toBeTruthy();

      const detail = await as(store.ownerToken, 'get', `/vendor/settlements/${settlementId}`);
      expect(detail.status).toBe(200);
      const lines = detail.body.orders as { orderNo: string; salePaise: number; commissionPaise: number; netPaise: number; paymentMethod: string }[];
      const numbers = lines.map((line) => line.orderNo);
      expect(numbers).toEqual(expect.arrayContaining([a.orderNo, b.orderNo]));
      const line = lines.find((row) => row.orderNo === a.orderNo);
      expect(line).toMatchObject({ salePaise: 8_000, commissionPaise: 960, netPaise: 7_040, paymentMethod: 'cod' });
      expect(Array.isArray(detail.body.adjustments)).toBe(true);
    });
  });

  // ══════════════════════════════════════════════════════════════════
  //  Pickup handover code
  // ══════════════════════════════════════════════════════════════════

  describe('pickup handover', () => {
    it('makes the store confirm the rider’s code when it requires one', async () => {
      const r = await rider();
      await as(store.ownerToken, 'put', '/vendor/profile').send({ requirePickupOtp: true });
      const order = await orderFor(r.partnerId, OrderStatus.ASSIGNED);
      const id = order._id.toString();
      const code = pickupCodeFor(secret, id, r.partnerId.toString());

      const active = await as(r.token, 'get', '/delivery/orders/active');
      expect(active.body.pickupCode).toBe(code);
      expect(active.body.pickupHandover).toEqual({ required: true, verifiedAt: null });

      const tap = await as(r.token, 'patch', `/delivery/orders/${id}/picked-up`).send({});
      expect(tap.status).toBe(409);
      expect(tap.body.errors.code).toBe('PICKUP_HANDOVER_REQUIRED');

      const wrongCode = code === '0000' ? '1111' : '0000';
      const wrong = await as(store.ownerToken, 'post', `/vendor/orders/${id}/handover`).send({ code: wrongCode });
      expect(wrong.status).toBe(400);
      expect(wrong.body.errors).toMatchObject({ code: 'PICKUP_CODE_INVALID', attemptsRemaining: 4 });

      const ok = await as(store.ownerToken, 'post', `/vendor/orders/${id}/handover`).send({ code });
      expect(ok.status).toBe(200);
      expect(ok.body.status).toBe(OrderStatus.PICKED_UP);
      expect(ok.body.proof.pickupVerifiedAt).toBeTruthy();

      const after = await as(r.token, 'get', '/delivery/orders/active');
      expect(after.body.status).toBe(OrderStatus.PICKED_UP);
      expect(after.body.pickupCode).toBeNull();

      const late = await as(store.ownerToken, 'post', `/vendor/orders/${id}/handover`).send({ code });
      expect(late.status).toBe(409);
      expect(late.body.errors.code).toBe('HANDOVER_NOT_EXPECTED');
      await as(store.ownerToken, 'put', '/vendor/profile').send({ requirePickupOtp: false });
    });

    it('locks the handover after five wrong codes', async () => {
      const r = await rider();
      const order = await orderFor(r.partnerId, OrderStatus.ASSIGNED);
      const id = order._id.toString();
      const code = pickupCodeFor(secret, id, r.partnerId.toString());
      const wrongCode = code === '0000' ? '1111' : '0000';
      for (let i = 0; i < 5; i += 1) {
        const res = await as(store.ownerToken, 'post', `/vendor/orders/${id}/handover`).send({ code: wrongCode });
        expect(res.status).toBe(400);
      }
      const locked = await as(store.ownerToken, 'post', `/vendor/orders/${id}/handover`).send({ code });
      expect(locked.status).toBe(423);
      expect(locked.body.errors.code).toBe('PICKUP_CODE_LOCKED');

      // Without the store requirement the rider can still mark it picked up.
      const tap = await as(r.token, 'patch', `/delivery/orders/${id}/picked-up`).send({});
      expect(tap.status).toBe(200);
    });
  });

  // ══════════════════════════════════════════════════════════════════
  //  Banners
  // ══════════════════════════════════════════════════════════════════

  describe('banners', () => {
    it('runs the CMS and serves only live banners of approved stores', async () => {
      const customer = await seed.user(Role.CUSTOMER, null);
      const customerToken = await seed.token(customer.phone);
      const body = {
        title: 'Diwali sweets',
        imageUrl: 'https://cdn.example.com/banners/diwali.webp',
        link: { type: 'store', value: store.vendorId },
        vendorId: store.vendorId,
        priority: 5,
      };

      expect((await as(customerToken, 'post', '/admin/banners').send(body)).status).toBe(403);
      const http = await as(adminToken, 'post', '/admin/banners').send({ ...body, imageUrl: 'http://cdn.example.com/x.png' });
      expect(http.status).toBe(400);
      const badLink = await as(adminToken, 'post', '/admin/banners').send({ ...body, link: { type: 'url', value: 'javascript:alert(1)' } });
      expect(badLink.status).toBe(400);

      const created = await as(adminToken, 'post', '/admin/banners').send(body);
      expect(created.status).toBe(201);
      expect(created.body).toMatchObject({ state: 'live', storeName: 'Delta Store', priority: 5 });

      const platform = await as(adminToken, 'post', '/admin/banners').send({
        title: 'Free delivery week',
        imageUrl: 'https://cdn.example.com/banners/free.webp',
        link: { type: 'coupon', value: 'freeship' },
      });
      expect(platform.status).toBe(201);
      expect(platform.body.link).toEqual({ type: 'coupon', value: 'FREESHIP' });

      const future = await as(adminToken, 'post', '/admin/banners').send({
        title: 'Coming soon',
        imageUrl: 'https://cdn.example.com/banners/soon.webp',
        validFrom: new Date(Date.now() + 86_400_000).toISOString(),
      });
      expect(future.body.state).toBe('scheduled');

      let feed = await anon('/banners');
      expect(feed.status).toBe(200);
      const ids = feed.body.data.map((row: { id: string }) => row.id);
      expect(ids[0]).toBe(created.body.id);
      expect(ids).toContain(platform.body.id);
      expect(ids).not.toContain(future.body.id);
      // The app routes by slug, so the API resolves it for store links.
      expect(feed.body.data[0].link).toMatchObject({ type: 'store', storeSlug: store.slug });

      const off = await as(adminToken, 'patch', `/admin/banners/${platform.body.id}`).send({ isActive: false });
      expect(off.body.state).toBe('inactive');
      const inactive = await as(adminToken, 'get', '/admin/banners?isActive=false');
      expect(inactive.body.data.map((row: { id: string }) => row.id)).toEqual([platform.body.id]);

      await vendors.updateOne({ _id: store.vendorId }, { $set: { status: VendorStatus.SUSPENDED } });
      feed = await anon('/banners');
      expect(feed.body.data.map((row: { id: string }) => row.id)).not.toContain(created.body.id);
      await vendors.updateOne({ _id: store.vendorId }, { $set: { status: VendorStatus.APPROVED } });

      const removed = await as(adminToken, 'delete', `/admin/banners/${future.body.id}`);
      expect(removed.status).toBe(204);
      expect((await as(adminToken, 'get', `/admin/banners/${future.body.id}`)).status).toBe(404);
    });
  });
});
