import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { ClientSession, Connection, FilterQuery, Model, Types } from 'mongoose';

import { JwtUser } from '../../common/decorators/current-user.decorator';
import { Paginated, paginate } from '../../common/dto/paginated';
import {
  CodRemittance,
  CodRemittanceDocument,
  RemittanceMode,
  RemittanceStatus,
} from '../../database/schemas/cod-remittance.schema';
import {
  DeliveryPartner,
  DeliveryPartnerDocument,
  KycStatus,
  PartnerStatus,
} from '../../database/schemas/delivery-partner.schema';
import {
  PayoutMethod,
  RiderPayoutAccount,
  RiderPayoutAccountDocument,
} from '../../database/schemas/rider-payout-account.schema';
import {
  RiderWallet,
  RiderWalletDocument,
} from '../../database/schemas/rider-wallet.schema';
import {
  RiderWithdrawal,
  RiderWithdrawalDocument,
  WithdrawalStatus,
} from '../../database/schemas/rider-withdrawal.schema';
import { Setting, SettingDocument } from '../../database/schemas/setting.schema';
import { User, UserDocument } from '../../database/schemas/user.schema';
import { Vendor, VendorDocument } from '../../database/schemas/vendor.schema';
import { WalletTxnType } from '../../database/schemas/wallet-transaction.schema';
import { NotificationsService } from '../notifications/notifications.service';
import { NotificationTemplates } from '../notifications/templates';
import { problem } from '../shop/common/problem';
import {
  AdminCodBalancesQueryDto,
  AdminListRemittancesQueryDto,
  AdminListWithdrawalsQueryDto,
  ListRemittancesQueryDto,
  ListWithdrawalsQueryDto,
  MarkWithdrawalPaidDto,
  RejectWithReasonDto,
  RequestWithdrawalDto,
  SettleCodFromWalletDto,
  SubmitRemittanceDto,
  UpsertPayoutAccountDto,
} from './payouts.dto';
import { maskTail } from './rider-kyc.service';
import { RiderWalletService, withdrawableOf } from './rider-wallet.service';

/** Used until an admin sets `riderMinWithdrawalPaise` in platform settings. */
export const DEFAULT_MIN_WITHDRAWAL_PAISE = 10_000;

// ══════════════════════════════════════════════════════════════════════
//  Views
// ══════════════════════════════════════════════════════════════════════

export interface PayoutAccountView {
  method: PayoutMethod;
  accountHolderName: string;
  /** Last four digits only — `XXXXXXXXXX6789`. Null for UPI. */
  accountNumberMasked: string | null;
  ifsc: string | null;
  bankName: string | null;
  upiId: string | null;
  updatedAt: string | null;
}

export interface WithdrawalDestinationView extends Omit<PayoutAccountView, 'updatedAt'> {
  /** Present ONLY on the admin detail view, which is audited. */
  accountNumber?: string | null;
}

export interface RiderRef {
  partnerId: string;
  name: string | null;
  phone: string | null;
}

export interface WithdrawalRow {
  id: string;
  partnerId: string;
  amountPaise: number;
  status: WithdrawalStatus;
  destination: WithdrawalDestinationView;
  requestedAt: string;
  processedAt: string | null;
  utr: string | null;
  note: string | null;
  rejectionReason: string | null;
  /** Admin lists only. */
  rider?: RiderRef;
}

export interface WithdrawalSummary {
  balancePaise: number;
  codCashInHandPaise: number;
  withdrawablePaise: number;
  minWithdrawalPaise: number;
  lifetimeWithdrawnPaise: number;
  payoutAccount: PayoutAccountView | null;
  pendingWithdrawal: WithdrawalRow | null;
  /** True when a request for `minWithdrawalPaise` would be accepted now. */
  canWithdraw: boolean;
  /** Machine-readable reason `canWithdraw` is false, else null. */
  blockedReason:
    | 'KYC_NOT_VERIFIED'
    | 'RIDER_SUSPENDED'
    | 'PAYOUT_ACCOUNT_REQUIRED'
    | 'WITHDRAWAL_PENDING'
    | 'BELOW_MIN_WITHDRAWAL'
    | null;
}

export interface RemittanceRow {
  id: string;
  partnerId: string;
  amountPaise: number;
  mode: RemittanceMode;
  reference: string | null;
  vendorId: string | null;
  note: string | null;
  status: RemittanceStatus;
  submittedAt: string;
  processedAt: string | null;
  rejectionReason: string | null;
  rider?: RiderRef;
}

export interface CodSummary {
  /** Cash collected on COD deliveries and not yet handed back. */
  cashInHandPaise: number;
  /** Sum of SUBMITTED remittances an admin has not decided yet. */
  pendingRemittancePaise: number;
  /** What the rider may still submit: in hand minus pending. */
  remittablePaise: number;
  lifetimeCollectedPaise: number;
  lifetimeRemittedPaise: number;
}

export interface CodBalanceRow extends RiderRef {
  cashInHandPaise: number;
  balancePaise: number;
  pendingRemittancePaise: number;
  lifetimeCollectedPaise: number;
  lifetimeRemittedPaise: number;
}

type WithdrawalLean = RiderWithdrawal & {
  _id: Types.ObjectId;
};
type RemittanceLean = CodRemittance & { _id: Types.ObjectId };

/**
 * ════════════════════════════════════════════════════════════════════════
 *  RIDER PAYOUTS & COD CASH
 * ════════════════════════════════════════════════════════════════════════
 *
 * The policy, in one place:
 *
 *   • Every delivery credits its payout to the rider's wallet as an
 *     EARNING (`DeliveryOrdersService.deliver`), in the delivery's own
 *     transaction.
 *   • A rider withdraws to ONE saved payout account — a bank account or
 *     a UPI id. The money is HELD from the wallet when the request is
 *     made, and an admin pays it (recording the UTR) or rejects it
 *     (giving it back). One open request at a time.
 *   • COD cash the rider collects is tracked as cash-in-hand. It is NOT
 *     withdrawable: withdrawable = balance − cash in hand. It comes down
 *     when an admin verifies a deposit the rider reports, or nets it
 *     against the rider's balance (COD_SETTLEMENT).
 *
 * Every money move is a guarded `$inc` plus a ledger row inside one
 * transaction, and every state change is a conditional update on the
 * current status — so a double-click, a retry or two admins on one row
 * move money once.
 */
@Injectable()
export class RiderPayoutsService {
  private readonly logger = new Logger(RiderPayoutsService.name);

  constructor(
    @InjectConnection() private readonly connection: Connection,
    @InjectModel(RiderPayoutAccount.name)
    private readonly accounts: Model<RiderPayoutAccountDocument>,
    @InjectModel(RiderWithdrawal.name)
    private readonly withdrawals: Model<RiderWithdrawalDocument>,
    @InjectModel(CodRemittance.name)
    private readonly remittances: Model<CodRemittanceDocument>,
    @InjectModel(RiderWallet.name)
    private readonly wallets: Model<RiderWalletDocument>,
    @InjectModel(DeliveryPartner.name)
    private readonly partners: Model<DeliveryPartnerDocument>,
    @InjectModel(User.name) private readonly users: Model<UserDocument>,
    @InjectModel(Vendor.name) private readonly vendors: Model<VendorDocument>,
    @InjectModel(Setting.name)
    private readonly settings: Model<SettingDocument>,
    private readonly wallet: RiderWalletService,
    private readonly notifications: NotificationsService,
  ) {}

  // ══════════════════════════════════════════════════════════════════
  //  Payout account (rider)
  // ══════════════════════════════════════════════════════════════════

  async getPayoutAccount(partnerId: Types.ObjectId): Promise<PayoutAccountView | null> {
    const row = await this.accounts
      .findOne({ partnerId })
      .select('+accountNumber')
      .lean<RiderPayoutAccount | null>()
      .exec();
    return row ? toAccountView(row) : null;
  }

  async upsertPayoutAccount(
    partner: DeliveryPartnerDocument,
    dto: UpsertPayoutAccountDto,
  ): Promise<PayoutAccountView> {
    const isBank = dto.method === PayoutMethod.BANK;

    const row = await this.accounts
      .findOneAndUpdate(
        { partnerId: partner._id },
        {
          $set: {
            method: dto.method,
            accountHolderName: dto.accountHolderName,
            // The other half is CLEARED, never left behind: a stale
            // account number is somewhere a payout could still be sent.
            accountNumber: isBank ? (dto.accountNumber ?? null) : null,
            ifsc: isBank ? (dto.ifsc ?? null) : null,
            bankName: isBank ? (dto.bankName ?? null) : null,
            upiId: isBank ? null : (dto.upiId ?? null),
            updatedAt: new Date(),
          },
          $setOnInsert: { partnerId: partner._id },
        },
        { new: true, upsert: true },
      )
      .select('+accountNumber')
      .lean<RiderPayoutAccount>()
      .exec();

    return toAccountView(row);
  }

  // ══════════════════════════════════════════════════════════════════
  //  Withdrawals (rider)
  // ══════════════════════════════════════════════════════════════════

  async minWithdrawalPaise(): Promise<number> {
    const row = await this.settings
      .findOne({ key: 'riderMinWithdrawalPaise' })
      .lean<{ value: unknown } | null>()
      .exec();
    const value = row?.value;
    return typeof value === 'number' && Number.isInteger(value) && value >= 100
      ? value
      : DEFAULT_MIN_WITHDRAWAL_PAISE;
  }

  async withdrawalSummary(partner: DeliveryPartnerDocument): Promise<WithdrawalSummary> {
    const [wallet, account, pending, min] = await Promise.all([
      this.wallet.ensureWallet(partner._id),
      this.getPayoutAccount(partner._id),
      this.withdrawals
        .findOne({ partnerId: partner._id, status: WithdrawalStatus.REQUESTED })
        .lean<WithdrawalLean | null>()
        .exec(),
      this.minWithdrawalPaise(),
    ]);

    const withdrawable = withdrawableOf(wallet);
    const blockedReason: WithdrawalSummary['blockedReason'] =
      partner.status === PartnerStatus.SUSPENDED
        ? 'RIDER_SUSPENDED'
        : partner.kycStatus !== KycStatus.VERIFIED
          ? 'KYC_NOT_VERIFIED'
          : !account
            ? 'PAYOUT_ACCOUNT_REQUIRED'
            : pending
              ? 'WITHDRAWAL_PENDING'
              : withdrawable < min
                ? 'BELOW_MIN_WITHDRAWAL'
                : null;

    return {
      balancePaise: wallet.balancePaise,
      codCashInHandPaise: wallet.codCashInHandPaise ?? 0,
      withdrawablePaise: withdrawable,
      minWithdrawalPaise: min,
      lifetimeWithdrawnPaise: wallet.lifetimeWithdrawnPaise ?? 0,
      payoutAccount: account,
      pendingWithdrawal: pending ? toWithdrawalRow(pending) : null,
      canWithdraw: blockedReason === null,
      blockedReason,
    };
  }

  async requestWithdrawal(
    user: JwtUser,
    partner: DeliveryPartnerDocument,
    dto: RequestWithdrawalDto,
  ): Promise<WithdrawalRow> {
    if (partner.status === PartnerStatus.SUSPENDED) {
      throw new ForbiddenException(
        problem('RIDER_SUSPENDED', 'Your delivery profile is suspended. Contact support.'),
      );
    }
    if (partner.kycStatus !== KycStatus.VERIFIED) {
      throw new ForbiddenException(
        problem(
          'KYC_NOT_VERIFIED',
          'Your documents must be verified before you can withdraw.',
          { kycStatus: partner.kycStatus },
        ),
      );
    }

    const account = await this.accounts
      .findOne({ partnerId: partner._id })
      .select('+accountNumber')
      .lean<RiderPayoutAccount | null>()
      .exec();
    if (!account) {
      throw new ConflictException(
        problem(
          'PAYOUT_ACCOUNT_REQUIRED',
          'Add a bank account or UPI id before requesting a withdrawal.',
        ),
      );
    }

    const min = await this.minWithdrawalPaise();
    if (dto.amountPaise < min) {
      throw new BadRequestException(
        problem(
          'BELOW_MIN_WITHDRAWAL',
          `The smallest withdrawal is ₹${(min / 100).toFixed(2)}.`,
          { minWithdrawalPaise: min },
        ),
      );
    }

    const open = await this.withdrawals
      .exists({ partnerId: partner._id, status: WithdrawalStatus.REQUESTED })
      .exec();
    if (open) throw pendingWithdrawal();

    await this.wallet.ensureWallet(partner._id);

    let created: RiderWithdrawalDocument | null = null;
    let balanceAfterPaise = 0;
    const now = new Date();

    const session = await this.connection.startSession();
    try {
      await session.withTransaction(async () => {
        const held = await this.wallet.debit({
          partnerId: partner._id,
          type: WalletTxnType.WITHDRAWAL,
          amountPaise: dto.amountPaise,
          note: `Withdrawal to ${describeDestination(account)}`,
          session,
        });
        balanceAfterPaise = held.balanceAfterPaise;

        const [row] = await this.withdrawals.create(
          [
            {
              partnerId: partner._id,
              amountPaise: dto.amountPaise,
              status: WithdrawalStatus.REQUESTED,
              destination: {
                method: account.method,
                accountHolderName: account.accountHolderName,
                accountNumber: account.accountNumber ?? null,
                ifsc: account.ifsc ?? null,
                bankName: account.bankName ?? null,
                upiId: account.upiId ?? null,
              },
              holdTransactionId: held.transactionId,
              requestedAt: now,
            },
          ],
          { session },
        );
        created = row;
      });
    } catch (error) {
      // The partial UNIQUE index lost a race with a second tap.
      if (isDuplicateKeyError(error)) throw pendingWithdrawal();
      throw error;
    } finally {
      await session.endSession();
    }

    const row = created as unknown as RiderWithdrawalDocument | null;
    if (!row) throw new ConflictException('Withdrawal could not be created');

    await this.wallet.announceBalance(user.sub, balanceAfterPaise);
    return toWithdrawalRow(row.toObject() as WithdrawalLean);
  }

  async listWithdrawals(
    partnerId: Types.ObjectId,
    query: ListWithdrawalsQueryDto,
  ): Promise<Paginated<WithdrawalRow>> {
    const filter: FilterQuery<RiderWithdrawalDocument> = { partnerId };
    if (query.status) filter.status = query.status;
    return this.pageWithdrawals(filter, query, false);
  }

  /** The rider changes their mind. The held money goes straight back. */
  async cancelWithdrawal(
    user: JwtUser,
    partner: DeliveryPartnerDocument,
    id: string,
  ): Promise<WithdrawalRow> {
    const row = await this.reverseWithdrawal({
      id,
      partnerId: partner._id,
      to: WithdrawalStatus.CANCELLED,
      reason: null,
      actorId: user.sub,
    });
    await this.wallet.announceBalance(user.sub, row.balanceAfterPaise);
    return row.view;
  }

  // ══════════════════════════════════════════════════════════════════
  //  Withdrawals (admin)
  // ══════════════════════════════════════════════════════════════════

  adminListWithdrawals(
    query: AdminListWithdrawalsQueryDto,
  ): Promise<Paginated<WithdrawalRow>> {
    const filter: FilterQuery<RiderWithdrawalDocument> = {};
    if (query.status) filter.status = query.status;
    if (query.partnerId) filter.partnerId = new Types.ObjectId(query.partnerId);
    return this.pageWithdrawals(filter, query, true);
  }

  /** The one read that returns the FULL account number. Audited by the caller. */
  async adminGetWithdrawal(id: string): Promise<WithdrawalRow> {
    const row = await this.findWithdrawal(id);
    const [withRider] = await this.attachRiders([toWithdrawalRow(row, true)]);
    return withRider;
  }

  async adminPayWithdrawal(
    id: string,
    dto: MarkWithdrawalPaidDto,
    actor: JwtUser,
  ): Promise<WithdrawalRow> {
    const existing = await this.findWithdrawal(id);
    const now = new Date();
    let updated: WithdrawalLean | null = null;

    const session = await this.connection.startSession();
    try {
      await session.withTransaction(async () => {
        // Conditional on REQUESTED: a second click, or a second admin,
        // matches nothing and is told so instead of paying twice.
        updated = await this.withdrawals
          .findOneAndUpdate(
            { _id: existing._id, status: WithdrawalStatus.REQUESTED },
            {
              $set: {
                status: WithdrawalStatus.PAID,
                utr: dto.utr,
                note: dto.note ?? null,
                processedAt: now,
                processedBy: toObjectId(actor.sub),
              },
            },
            { new: true, session },
          )
          .lean<WithdrawalLean | null>()
          .exec();

        if (!updated) throw notOpen(existing.status);
        await this.wallet.markWithdrawn(existing.partnerId, existing.amountPaise, session);
      });
    } finally {
      await session.endSession();
    }

    const paid = updated as unknown as WithdrawalLean;
    const riderUserId = await this.riderUserId(existing.partnerId);
    if (riderUserId) {
      await this.notifications.notify(
        riderUserId,
        NotificationTemplates.withdrawalPaid(paid.amountPaise, dto.utr),
      );
    }

    const [view] = await this.attachRiders([toWithdrawalRow(paid)]);
    return view;
  }

  async adminRejectWithdrawal(
    id: string,
    dto: RejectWithReasonDto,
    actor: JwtUser,
  ): Promise<WithdrawalRow> {
    const result = await this.reverseWithdrawal({
      id,
      partnerId: null,
      to: WithdrawalStatus.REJECTED,
      reason: dto.reason,
      actorId: actor.sub,
    });

    const riderUserId = await this.riderUserId(new Types.ObjectId(result.view.partnerId));
    if (riderUserId) {
      await this.wallet.announceBalance(riderUserId, result.balanceAfterPaise);
      await this.notifications.notify(
        riderUserId,
        NotificationTemplates.withdrawalRejected(result.view.amountPaise, dto.reason),
      );
    }

    const [view] = await this.attachRiders([result.view]);
    return view;
  }

  // ══════════════════════════════════════════════════════════════════
  //  COD cash (rider)
  // ══════════════════════════════════════════════════════════════════

  async codSummary(partner: DeliveryPartnerDocument): Promise<CodSummary> {
    const [wallet, pending] = await Promise.all([
      this.wallet.ensureWallet(partner._id),
      this.pendingRemittancePaise(partner._id),
    ]);
    const cash = wallet.codCashInHandPaise ?? 0;
    return {
      cashInHandPaise: cash,
      pendingRemittancePaise: pending,
      remittablePaise: Math.max(0, cash - pending),
      lifetimeCollectedPaise: wallet.lifetimeCodCollectedPaise ?? 0,
      lifetimeRemittedPaise: wallet.lifetimeCodRemittedPaise ?? 0,
    };
  }

  async submitRemittance(
    partner: DeliveryPartnerDocument,
    dto: SubmitRemittanceDto,
  ): Promise<RemittanceRow> {
    const summary = await this.codSummary(partner);
    if (dto.amountPaise > summary.remittablePaise) {
      throw new ConflictException(
        problem(
          'REMITTANCE_EXCEEDS_CASH_IN_HAND',
          summary.remittablePaise === 0
            ? 'You are not holding any COD cash that is not already reported.'
            : `You can report at most ₹${(summary.remittablePaise / 100).toFixed(2)}.`,
          { remittablePaise: summary.remittablePaise },
        ),
      );
    }

    let vendorId: Types.ObjectId | null = null;
    if (dto.mode === RemittanceMode.STORE_HANDOVER) {
      const store = dto.vendorId
        ? await this.vendors.exists({ _id: new Types.ObjectId(dto.vendorId) }).exec()
        : null;
      if (!store) {
        throw new BadRequestException(
          problem('STORE_NOT_FOUND', 'Choose the store you handed the cash to.'),
        );
      }
      vendorId = new Types.ObjectId(dto.vendorId);
    }

    const row = await this.remittances.create({
      partnerId: partner._id,
      amountPaise: dto.amountPaise,
      mode: dto.mode,
      reference: dto.reference ?? null,
      vendorId,
      note: dto.note ?? null,
      status: RemittanceStatus.SUBMITTED,
      submittedAt: new Date(),
    });

    return toRemittanceRow(row.toObject() as RemittanceLean);
  }

  listRemittances(
    partnerId: Types.ObjectId,
    query: ListRemittancesQueryDto,
  ): Promise<Paginated<RemittanceRow>> {
    const filter: FilterQuery<CodRemittanceDocument> = { partnerId };
    if (query.status) filter.status = query.status;
    return this.pageRemittances(filter, query, false);
  }

  // ══════════════════════════════════════════════════════════════════
  //  COD cash (admin)
  // ══════════════════════════════════════════════════════════════════

  adminListRemittances(
    query: AdminListRemittancesQueryDto,
  ): Promise<Paginated<RemittanceRow>> {
    const filter: FilterQuery<CodRemittanceDocument> = {};
    if (query.status) filter.status = query.status;
    if (query.partnerId) filter.partnerId = new Types.ObjectId(query.partnerId);
    return this.pageRemittances(filter, query, true);
  }

  async adminVerifyRemittance(id: string, actor: JwtUser): Promise<RemittanceRow> {
    const existing = await this.findRemittance(id);
    let updated: RemittanceLean | null = null;

    const session = await this.connection.startSession();
    try {
      await session.withTransaction(async () => {
        updated = await this.remittances
          .findOneAndUpdate(
            { _id: existing._id, status: RemittanceStatus.SUBMITTED },
            {
              $set: {
                status: RemittanceStatus.VERIFIED,
                processedAt: new Date(),
                processedBy: toObjectId(actor.sub),
              },
            },
            { new: true, session },
          )
          .lean<RemittanceLean | null>()
          .exec();
        if (!updated) throw remittanceNotOpen(existing.status);

        // Throws 409 when it is more than the rider holds, which aborts
        // the status change above too.
        await this.wallet.clearCodCash(existing.partnerId, existing.amountPaise, session);
      });
    } finally {
      await session.endSession();
    }

    const done = updated as unknown as RemittanceLean;
    await this.notifyRider(
      existing.partnerId,
      NotificationTemplates.codRemittanceDecided(done.amountPaise, true, null),
    );
    const [view] = await this.attachRiders([toRemittanceRow(done)]);
    return view;
  }

  async adminRejectRemittance(
    id: string,
    dto: RejectWithReasonDto,
    actor: JwtUser,
  ): Promise<RemittanceRow> {
    const existing = await this.findRemittance(id);
    const updated = await this.remittances
      .findOneAndUpdate(
        { _id: existing._id, status: RemittanceStatus.SUBMITTED },
        {
          $set: {
            status: RemittanceStatus.REJECTED,
            rejectionReason: dto.reason,
            processedAt: new Date(),
            processedBy: toObjectId(actor.sub),
          },
        },
        { new: true },
      )
      .lean<RemittanceLean | null>()
      .exec();
    if (!updated) throw remittanceNotOpen(existing.status);

    await this.notifyRider(
      existing.partnerId,
      NotificationTemplates.codRemittanceDecided(updated.amountPaise, false, dto.reason),
    );
    const [view] = await this.attachRiders([toRemittanceRow(updated)]);
    return view;
  }

  /** Riders holding COD cash, most cash first. */
  async adminCodBalances(query: AdminCodBalancesQueryDto): Promise<Paginated<CodBalanceRow>> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const filter = { codCashInHandPaise: { $gte: Math.max(1, query.minCashPaise ?? 1) } };

    const [rows, total] = await Promise.all([
      this.wallets
        .find(filter)
        .sort({ codCashInHandPaise: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean<(RiderWallet & { _id: Types.ObjectId })[]>()
        .exec(),
      this.wallets.countDocuments(filter).exec(),
    ]);

    const partnerIds = rows.map((row) => row.partnerId);
    const [riders, pending] = await Promise.all([
      this.riderRefs(partnerIds),
      this.remittances
        .aggregate<{ _id: Types.ObjectId; total: number }>([
          { $match: { partnerId: { $in: partnerIds }, status: RemittanceStatus.SUBMITTED } },
          { $group: { _id: '$partnerId', total: { $sum: '$amountPaise' } } },
        ])
        .exec(),
    ]);
    const pendingBy = new Map(pending.map((row) => [row._id.toString(), row.total]));

    return paginate(
      rows.map((row) => {
        const key = row.partnerId.toString();
        const rider = riders.get(key);
        return {
          partnerId: key,
          name: rider?.name ?? null,
          phone: rider?.phone ?? null,
          cashInHandPaise: row.codCashInHandPaise ?? 0,
          balancePaise: row.balancePaise,
          pendingRemittancePaise: pendingBy.get(key) ?? 0,
          lifetimeCollectedPaise: row.lifetimeCodCollectedPaise ?? 0,
          lifetimeRemittedPaise: row.lifetimeCodRemittedPaise ?? 0,
        };
      }),
      total,
      page,
      limit,
    );
  }

  /**
   * COD netting: the cash the rider owes is taken from the money the
   * platform owes them. One guarded debit lowers the balance and the
   * cash-in-hand together, and a SETTLED remittance row records it.
   */
  async adminSettleCodFromWallet(
    partnerId: string,
    dto: SettleCodFromWalletDto,
    actor: JwtUser,
  ): Promise<{ remittance: RemittanceRow; balancePaise: number; cashInHandPaise: number }> {
    const partner = await this.findPartner(partnerId);
    await this.wallet.ensureWallet(partner._id);

    let remittance: CodRemittanceDocument | null = null;
    let balanceAfterPaise = 0;

    const session = await this.connection.startSession();
    try {
      await session.withTransaction(async () => {
        const debit = await this.wallet.debit({
          partnerId: partner._id,
          type: WalletTxnType.COD_SETTLEMENT,
          amountPaise: dto.amountPaise,
          note: dto.note,
          createdBy: toObjectId(actor.sub),
          session,
        });
        balanceAfterPaise = debit.balanceAfterPaise;

        const [row] = await this.remittances.create(
          [
            {
              partnerId: partner._id,
              amountPaise: dto.amountPaise,
              mode: RemittanceMode.CASH_DEPOSIT,
              reference: 'wallet',
              note: dto.note,
              status: RemittanceStatus.SETTLED,
              submittedAt: new Date(),
              processedAt: new Date(),
              processedBy: toObjectId(actor.sub),
              walletTransactionId: debit.transactionId,
            },
          ],
          { session },
        );
        remittance = row;
      });
    } finally {
      await session.endSession();
    }

    const settled = remittance as unknown as CodRemittanceDocument;
    const wallet = await this.wallet.ensureWallet(partner._id);
    const riderUserId = partner.userId.toString();
    await this.wallet.announceBalance(riderUserId, balanceAfterPaise);
    await this.notifications.notify(
      riderUserId,
      NotificationTemplates.codSettledFromWallet(dto.amountPaise, balanceAfterPaise),
    );

    const [view] = await this.attachRiders([toRemittanceRow(settled.toObject() as RemittanceLean)]);
    return {
      remittance: view,
      balancePaise: balanceAfterPaise,
      cashInHandPaise: wallet.codCashInHandPaise ?? 0,
    };
  }

  // ══════════════════════════════════════════════════════════════════
  //  Internals
  // ══════════════════════════════════════════════════════════════════

  /**
   * REQUESTED → CANCELLED / REJECTED, giving the held money back in the
   * same transaction. `partnerId` scopes a rider's own cancel; null is
   * the admin path.
   */
  private async reverseWithdrawal(input: {
    id: string;
    partnerId: Types.ObjectId | null;
    to: WithdrawalStatus.CANCELLED | WithdrawalStatus.REJECTED;
    reason: string | null;
    actorId: string;
  }): Promise<{ view: WithdrawalRow; balanceAfterPaise: number }> {
    const existing = await this.findWithdrawal(input.id, input.partnerId);
    let updated: WithdrawalLean | null = null;
    let balanceAfterPaise = 0;

    const session = await this.connection.startSession();
    try {
      await session.withTransaction(async () => {
        const credited = await this.creditBack(existing, input.to, session);
        balanceAfterPaise = credited.balanceAfterPaise;

        updated = await this.withdrawals
          .findOneAndUpdate(
            { _id: existing._id, status: WithdrawalStatus.REQUESTED },
            {
              $set: {
                status: input.to,
                rejectionReason: input.reason,
                processedAt: new Date(),
                processedBy: toObjectId(input.actorId),
                reversalTransactionId: new Types.ObjectId(credited.transactionId),
              },
            },
            { new: true, session },
          )
          .lean<WithdrawalLean | null>()
          .exec();

        // Aborts the credit above as well: nothing moves for a request
        // that was already paid, rejected or cancelled.
        if (!updated) throw notOpen(existing.status);
      });
    } finally {
      await session.endSession();
    }

    return {
      view: toWithdrawalRow(updated as unknown as WithdrawalLean),
      balanceAfterPaise,
    };
  }

  private creditBack(
    existing: WithdrawalLean,
    to: WithdrawalStatus,
    session: ClientSession,
  ): Promise<{ balanceAfterPaise: number; transactionId: string }> {
    return this.wallet.credit({
      partnerId: existing.partnerId,
      type: WalletTxnType.WITHDRAWAL_REVERSAL,
      amountPaise: existing.amountPaise,
      reference: existing._id.toString(),
      note: to === WithdrawalStatus.CANCELLED ? 'Withdrawal cancelled' : 'Withdrawal rejected',
      session,
    });
  }

  private async findWithdrawal(
    id: string,
    partnerId: Types.ObjectId | null = null,
  ): Promise<WithdrawalLean> {
    if (!Types.ObjectId.isValid(id)) throw new NotFoundException('Withdrawal not found');
    const filter: FilterQuery<RiderWithdrawalDocument> = { _id: new Types.ObjectId(id) };
    // A rider's lookup carries ownership in the filter: another rider's
    // request is a 404, never a 403.
    if (partnerId) filter.partnerId = partnerId;
    const row = await this.withdrawals.findOne(filter).lean<WithdrawalLean | null>().exec();
    if (!row) throw new NotFoundException('Withdrawal not found');
    return row;
  }

  private async findRemittance(id: string): Promise<RemittanceLean> {
    if (!Types.ObjectId.isValid(id)) throw new NotFoundException('Remittance not found');
    const row = await this.remittances
      .findById(new Types.ObjectId(id))
      .lean<RemittanceLean | null>()
      .exec();
    if (!row) throw new NotFoundException('Remittance not found');
    return row;
  }

  private async findPartner(id: string): Promise<DeliveryPartnerDocument> {
    if (!Types.ObjectId.isValid(id)) throw new NotFoundException('Rider not found');
    const partner = await this.partners.findById(new Types.ObjectId(id)).exec();
    if (!partner) throw new NotFoundException('Rider not found');
    return partner;
  }

  private async pageWithdrawals(
    filter: FilterQuery<RiderWithdrawalDocument>,
    query: { page?: number; limit?: number },
    withRiders: boolean,
  ): Promise<Paginated<WithdrawalRow>> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const [rows, total] = await Promise.all([
      this.withdrawals
        .find(filter)
        .sort({ requestedAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean<WithdrawalLean[]>()
        .exec(),
      this.withdrawals.countDocuments(filter).exec(),
    ]);
    const views = rows.map((row) => toWithdrawalRow(row));
    return paginate(withRiders ? await this.attachRiders(views) : views, total, page, limit);
  }

  private async pageRemittances(
    filter: FilterQuery<CodRemittanceDocument>,
    query: { page?: number; limit?: number },
    withRiders: boolean,
  ): Promise<Paginated<RemittanceRow>> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const [rows, total] = await Promise.all([
      this.remittances
        .find(filter)
        .sort({ submittedAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean<RemittanceLean[]>()
        .exec(),
      this.remittances.countDocuments(filter).exec(),
    ]);
    const views = rows.map(toRemittanceRow);
    return paginate(withRiders ? await this.attachRiders(views) : views, total, page, limit);
  }

  private async pendingRemittancePaise(partnerId: Types.ObjectId): Promise<number> {
    const [row] = await this.remittances
      .aggregate<{ total: number }>([
        { $match: { partnerId, status: RemittanceStatus.SUBMITTED } },
        { $group: { _id: null, total: { $sum: '$amountPaise' } } },
      ])
      .exec();
    return row?.total ?? 0;
  }

  private async attachRiders<T extends { partnerId: string; rider?: RiderRef }>(
    rows: T[],
  ): Promise<T[]> {
    const ids = [...new Set(rows.map((row) => row.partnerId))].map(
      (id) => new Types.ObjectId(id),
    );
    const refs = await this.riderRefs(ids);
    return rows.map((row) => ({
      ...row,
      rider: refs.get(row.partnerId) ?? { partnerId: row.partnerId, name: null, phone: null },
    }));
  }

  /** Name and phone per partner — two queries for the whole page. */
  private async riderRefs(partnerIds: Types.ObjectId[]): Promise<Map<string, RiderRef>> {
    if (partnerIds.length === 0) return new Map();
    const partners = await this.partners
      .find({ _id: { $in: partnerIds } })
      .select('userId')
      .lean<{ _id: Types.ObjectId; userId: Types.ObjectId }[]>()
      .exec();
    const users = await this.users
      .find({ _id: { $in: partners.map((row) => row.userId) } })
      .select('name phone')
      .lean<{ _id: Types.ObjectId; name?: string; phone?: string }[]>()
      .exec();
    const userBy = new Map(users.map((row) => [row._id.toString(), row]));
    return new Map(
      partners.map((row) => {
        const user = userBy.get(row.userId.toString());
        return [
          row._id.toString(),
          {
            partnerId: row._id.toString(),
            name: user?.name ?? null,
            phone: user?.phone ?? null,
          },
        ];
      }),
    );
  }

  private async riderUserId(partnerId: Types.ObjectId): Promise<string | null> {
    const partner = await this.partners
      .findById(partnerId)
      .select('userId')
      .lean<{ userId: Types.ObjectId } | null>()
      .exec();
    return partner ? partner.userId.toString() : null;
  }

  private async notifyRider(
    partnerId: Types.ObjectId,
    event: Parameters<NotificationsService['notify']>[1],
  ): Promise<void> {
    const userId = await this.riderUserId(partnerId);
    if (!userId) return;
    try {
      await this.notifications.notify(userId, event);
    } catch (error) {
      this.logger.error(
        `Failed to notify rider ${partnerId.toString()}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }
}

// ══════════════════════════════════════════════════════════════════════
//  Mapping
// ══════════════════════════════════════════════════════════════════════

const iso = (value?: Date | null): string | null =>
  value ? new Date(value).toISOString() : null;

const toObjectId = (value: string): Types.ObjectId | null =>
  Types.ObjectId.isValid(value) ? new Types.ObjectId(value) : null;

function toAccountView(row: RiderPayoutAccount): PayoutAccountView {
  return {
    method: row.method,
    accountHolderName: row.accountHolderName,
    accountNumberMasked: maskTail(row.accountNumber ?? null),
    ifsc: row.ifsc ?? null,
    bankName: row.bankName ?? null,
    upiId: row.upiId ?? null,
    updatedAt: iso(row.updatedAt),
  };
}

function toWithdrawalRow(row: WithdrawalLean, revealAccount = false): WithdrawalRow {
  const destination = row.destination;
  return {
    id: row._id.toString(),
    partnerId: row.partnerId.toString(),
    amountPaise: row.amountPaise,
    status: row.status,
    destination: {
      method: destination.method,
      accountHolderName: destination.accountHolderName,
      accountNumberMasked: maskTail(destination.accountNumber ?? null),
      ifsc: destination.ifsc ?? null,
      bankName: destination.bankName ?? null,
      upiId: destination.upiId ?? null,
      ...(revealAccount ? { accountNumber: destination.accountNumber ?? null } : {}),
    },
    requestedAt: iso(row.requestedAt) ?? new Date(0).toISOString(),
    processedAt: iso(row.processedAt),
    utr: row.utr ?? null,
    note: row.note ?? null,
    rejectionReason: row.rejectionReason ?? null,
  };
}

function toRemittanceRow(row: RemittanceLean): RemittanceRow {
  return {
    id: row._id.toString(),
    partnerId: row.partnerId.toString(),
    amountPaise: row.amountPaise,
    mode: row.mode,
    reference: row.reference ?? null,
    vendorId: row.vendorId ? row.vendorId.toString() : null,
    note: row.note ?? null,
    status: row.status,
    submittedAt: iso(row.submittedAt) ?? new Date(0).toISOString(),
    processedAt: iso(row.processedAt),
    rejectionReason: row.rejectionReason ?? null,
  };
}

function describeDestination(account: RiderPayoutAccount): string {
  return account.method === PayoutMethod.UPI
    ? `UPI ${account.upiId ?? ''}`.trim()
    : `bank ${maskTail(account.accountNumber ?? null) ?? ''}`.trim();
}

const pendingWithdrawal = () =>
  new ConflictException(
    problem(
      'WITHDRAWAL_PENDING',
      'You already have a withdrawal waiting to be paid. Cancel it or wait for it to be processed.',
    ),
  );

const notOpen = (status: WithdrawalStatus) =>
  new ConflictException(
    problem('WITHDRAWAL_NOT_OPEN', `This withdrawal is already ${status}.`, { status }),
  );

const remittanceNotOpen = (status: RemittanceStatus) =>
  new ConflictException(
    problem('REMITTANCE_NOT_OPEN', `This remittance is already ${status}.`, { status }),
  );

const isDuplicateKeyError = (error: unknown): boolean =>
  typeof error === 'object' &&
  error !== null &&
  (error as { code?: number }).code === 11000;
