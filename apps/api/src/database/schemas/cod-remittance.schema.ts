import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type CodRemittanceDocument = HydratedDocument<CodRemittance>;

/** How the rider handed the cash over. */
export enum RemittanceMode {
  /** Paid in cash at the hub / office. */
  CASH_DEPOSIT = 'cash_deposit',
  UPI = 'upi',
  BANK_TRANSFER = 'bank_transfer',
  /** Handed to a store the platform collects from. */
  STORE_HANDOVER = 'store_handover',
}

/**
 *   SUBMITTED  the rider says they paid; nothing has moved yet
 *   VERIFIED   an admin matched it against the deposit; cash-in-hand fell
 *   REJECTED   no matching deposit; cash-in-hand is unchanged
 *   SETTLED    not submitted by the rider — an admin netted the cash
 *              against the rider's wallet balance (`walletTransactionId`)
 */
export enum RemittanceStatus {
  SUBMITTED = 'submitted',
  VERIFIED = 'verified',
  REJECTED = 'rejected',
  SETTLED = 'settled',
}

/**
 * ════════════════════════════════════════════════════════════════════════
 *  COD REMITTANCE — cash a rider collected, handed back to the platform
 * ════════════════════════════════════════════════════════════════════════
 *
 * The rider's cash-in-hand (`RiderWallet.codCashInHandPaise`) rises on
 * every COD delivery. It only falls on an admin action: verifying a
 * remittance the rider submitted, or settling the amount against their
 * wallet. A rider's word that they paid is a SUBMITTED row and nothing
 * more — money is reconciled by the side that can see the bank account.
 */
@Schema({ timestamps: true, collection: 'cod_remittances' })
export class CodRemittance {
  @Prop({ type: Types.ObjectId, ref: 'DeliveryPartner', required: true })
  partnerId: Types.ObjectId;

  /** INTEGER PAISE, positive. */
  @Prop({ type: Number, required: true, min: 1 })
  amountPaise: number;

  @Prop({ type: String, enum: RemittanceMode, required: true })
  mode: RemittanceMode;

  /** UTR / UPI ref / deposit slip number. */
  @Prop({ type: String, default: null, trim: true })
  reference?: string | null;

  /** For STORE_HANDOVER: which store took the cash. */
  @Prop({ type: Types.ObjectId, ref: 'Vendor', default: null })
  vendorId?: Types.ObjectId | null;

  @Prop({ type: String, default: null, trim: true })
  note?: string | null;

  @Prop({
    type: String,
    enum: RemittanceStatus,
    required: true,
    default: RemittanceStatus.SUBMITTED,
  })
  status: RemittanceStatus;

  @Prop({ type: Date, required: true })
  submittedAt: Date;

  @Prop({ type: Date, default: null })
  processedAt?: Date | null;

  @Prop({ type: Types.ObjectId, ref: 'User', default: null })
  processedBy?: Types.ObjectId | null;

  @Prop({ type: String, default: null, trim: true })
  rejectionReason?: string | null;

  /** SETTLED only: the COD_SETTLEMENT ledger row. */
  @Prop({ type: Types.ObjectId, ref: 'WalletTransaction', default: null })
  walletTransactionId?: Types.ObjectId | null;
}

export const CodRemittanceSchema = SchemaFactory.createForClass(CodRemittance);

CodRemittanceSchema.index({ partnerId: 1, submittedAt: -1 });
CodRemittanceSchema.index({ status: 1, submittedAt: 1 });
