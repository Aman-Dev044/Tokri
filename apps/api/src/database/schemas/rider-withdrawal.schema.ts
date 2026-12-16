import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

import { PayoutMethod } from './rider-payout-account.schema';

export type RiderWithdrawalDocument = HydratedDocument<RiderWithdrawal>;

/**
 *   REQUESTED  the money is HELD (debited from the wallet) and waiting
 *              for an admin to transfer it
 *   PAID       transferred; `utr` is the bank / UPI reference
 *   REJECTED   an admin refused it; the held money went back
 *   CANCELLED  the rider withdrew the request; the held money went back
 */
export enum WithdrawalStatus {
  REQUESTED = 'requested',
  PAID = 'paid',
  REJECTED = 'rejected',
  CANCELLED = 'cancelled',
}

/** The payout account as it was when the request was made. */
@Schema({ _id: false })
export class WithdrawalDestination {
  @Prop({ type: String, enum: PayoutMethod, required: true })
  method: PayoutMethod;

  @Prop({ required: true })
  accountHolderName: string;

  @Prop({ type: String, default: null })
  accountNumber?: string | null;

  @Prop({ type: String, default: null })
  ifsc?: string | null;

  @Prop({ type: String, default: null })
  bankName?: string | null;

  @Prop({ type: String, default: null })
  upiId?: string | null;
}
export const WithdrawalDestinationSchema =
  SchemaFactory.createForClass(WithdrawalDestination);

/**
 * ════════════════════════════════════════════════════════════════════════
 *  RIDER WITHDRAWAL — a request to be paid out of the wallet
 * ════════════════════════════════════════════════════════════════════════
 *
 * The money leaves the wallet the moment the request is made (a
 * WITHDRAWAL ledger row), not when an admin pays it. Holding it up front
 * is what stops a rider spending the same rupee twice — once on a pick
 * fee and once in their bank account — while the request sits in a
 * queue. A rejection or cancellation writes a WITHDRAWAL_REVERSAL that
 * gives it back.
 *
 * At most ONE request may be open per rider (partial UNIQUE index), so
 * the payout queue never holds two transfers an admin must reconcile
 * against one balance.
 */
@Schema({ timestamps: true, collection: 'rider_withdrawals' })
export class RiderWithdrawal {
  @Prop({ type: Types.ObjectId, ref: 'DeliveryPartner', required: true })
  partnerId: Types.ObjectId;

  /** INTEGER PAISE, positive. */
  @Prop({ type: Number, required: true, min: 1 })
  amountPaise: number;

  @Prop({
    type: String,
    enum: WithdrawalStatus,
    required: true,
    default: WithdrawalStatus.REQUESTED,
  })
  status: WithdrawalStatus;

  @Prop({ type: WithdrawalDestinationSchema, required: true })
  destination: WithdrawalDestination;

  /** The WITHDRAWAL ledger row that held the money. */
  @Prop({ type: Types.ObjectId, ref: 'WalletTransaction', default: null })
  holdTransactionId?: Types.ObjectId | null;

  /** The WITHDRAWAL_REVERSAL row, when the money went back. */
  @Prop({ type: Types.ObjectId, ref: 'WalletTransaction', default: null })
  reversalTransactionId?: Types.ObjectId | null;

  @Prop({ type: Date, required: true })
  requestedAt: Date;

  @Prop({ type: Date, default: null })
  processedAt?: Date | null;

  @Prop({ type: Types.ObjectId, ref: 'User', default: null })
  processedBy?: Types.ObjectId | null;

  /** Bank UTR / UPI reference of the transfer. */
  @Prop({ type: String, default: null, trim: true })
  utr?: string | null;

  @Prop({ type: String, default: null, trim: true })
  note?: string | null;

  @Prop({ type: String, default: null, trim: true })
  rejectionReason?: string | null;
}

export const RiderWithdrawalSchema =
  SchemaFactory.createForClass(RiderWithdrawal);

RiderWithdrawalSchema.index({ partnerId: 1, requestedAt: -1 });
RiderWithdrawalSchema.index({ status: 1, requestedAt: 1 });
RiderWithdrawalSchema.index(
  { partnerId: 1, status: 1 },
  {
    unique: true,
    partialFilterExpression: { status: WithdrawalStatus.REQUESTED },
    name: 'one_open_withdrawal_per_rider',
  },
);
