import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type RiderPayoutAccountDocument = HydratedDocument<RiderPayoutAccount>;

/** Where a rider's withdrawals are sent. */
export enum PayoutMethod {
  BANK = 'bank',
  UPI = 'upi',
}

/**
 * ════════════════════════════════════════════════════════════════════════
 *  RIDER PAYOUT ACCOUNT — the bank account or UPI id withdrawals go to
 * ════════════════════════════════════════════════════════════════════════
 *
 * One per rider (UNIQUE on `partnerId`), in its own collection for the
 * same reason the wallet is: `DeliveryPartner` is rewritten by every
 * location ping, and payout details do not belong in that write path.
 *
 * `accountNumber` is `select: false`, like the KYC identifiers on
 * `DeliveryPartner`. The rider's own screens get the last four digits;
 * the full number is read in exactly one place — the admin payout
 * detail, which is audited — because that is the person typing it into
 * a bank portal.
 *
 * A withdrawal SNAPSHOTS these fields when it is requested, so editing
 * the account afterwards cannot redirect money already on its way.
 */
@Schema({ timestamps: true, collection: 'rider_payout_accounts' })
export class RiderPayoutAccount {
  @Prop({ type: Types.ObjectId, ref: 'DeliveryPartner', required: true })
  partnerId: Types.ObjectId;

  @Prop({ type: String, enum: PayoutMethod, required: true })
  method: PayoutMethod;

  @Prop({ required: true, trim: true })
  accountHolderName: string;

  @Prop({ type: String, default: null, trim: true, select: false })
  accountNumber?: string | null;

  @Prop({ type: String, default: null, trim: true, uppercase: true })
  ifsc?: string | null;

  @Prop({ type: String, default: null, trim: true })
  bankName?: string | null;

  @Prop({ type: String, default: null, trim: true, lowercase: true })
  upiId?: string | null;

  @Prop({ type: Date, default: () => new Date() })
  updatedAt: Date;
}

export const RiderPayoutAccountSchema =
  SchemaFactory.createForClass(RiderPayoutAccount);

RiderPayoutAccountSchema.index({ partnerId: 1 }, { unique: true });
