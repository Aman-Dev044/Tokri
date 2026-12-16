import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';
import { GeoPoint, GeoPointSchema } from './geo-point';

export type VendorDocument = HydratedDocument<Vendor>;

export enum VendorStatus {
  PENDING = 'pending',
  APPROVED = 'approved',
  SUSPENDED = 'suspended',
}

/**
 * Which riders dispatch may offer this store's orders to.
 *
 *   MIXED            the store's own riders AND the platform pool (default)
 *   OWN_RIDERS_ONLY  only riders attached to this store (`vendorId`)
 *   PLATFORM_ONLY    only the shared platform pool
 *
 * A store's manual "assign to my rider" is not affected: it is the store
 * choosing, not dispatch.
 */
export enum DispatchMode {
  MIXED = 'mixed',
  OWN_RIDERS_ONLY = 'own_riders_only',
  PLATFORM_ONLY = 'platform_only',
}

@Schema({ _id: false })
export class VendorAddress {
  @Prop({ required: true, trim: true })
  line1: string;

  @Prop({ type: String, default: null, trim: true })
  line2?: string | null;

  @Prop({ required: true, trim: true })
  city: string;

  @Prop({ required: true, trim: true })
  state: string;

  @Prop({ required: true, trim: true })
  pincode: string;

  /** Shop / unit / floor — the part a rider asks for at the gate. */
  @Prop({ type: String, default: null, trim: true })
  unit?: string | null;

  /** Building or market name. */
  @Prop({ type: String, default: null, trim: true })
  building?: string | null;

  @Prop({ type: String, default: null, trim: true })
  landmark?: string | null;
}
export const VendorAddressSchema = SchemaFactory.createForClass(VendorAddress);

@Schema({ _id: false })
export class OpeningHour {
  /** 0 = Sunday … 6 = Saturday, matching `Date#getDay()`. */
  @Prop({ type: Number, required: true, min: 0, max: 6 })
  day: number;

  /** 24-hour `HH:mm`. */
  @Prop({ required: true })
  open: string;

  @Prop({ required: true })
  close: string;
}
export const OpeningHourSchema = SchemaFactory.createForClass(OpeningHour);

/** How a customer, a rider or the platform reaches the store. */
@Schema({ _id: false })
export class VendorContact {
  @Prop({ type: String, default: null, trim: true })
  ownerName?: string | null;

  /** 10 digits. */
  @Prop({ type: String, default: null, trim: true })
  phone?: string | null;

  @Prop({ type: String, default: null, trim: true, lowercase: true })
  email?: string | null;

  /** Alternate / WhatsApp dispatch number, 10 digits. */
  @Prop({ type: String, default: null, trim: true })
  whatsapp?: string | null;
}
export const VendorContactSchema = SchemaFactory.createForClass(VendorContact);

/**
 * Holiday pause. While `active`, the store is closed and cannot be
 * opened from the shutter toggle — ending the pause is a deliberate act.
 */
@Schema({ _id: false })
export class VendorVacation {
  @Prop({ type: Boolean, default: false })
  active: boolean;

  /** When the owner expects to be back. Informational, shown to customers. */
  @Prop({ type: Date, default: null })
  until?: Date | null;

  @Prop({ type: String, default: null, trim: true })
  note?: string | null;
}
export const VendorVacationSchema = SchemaFactory.createForClass(VendorVacation);

@Schema({ timestamps: true, collection: 'vendors' })
export class Vendor {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  ownerId: Types.ObjectId;

  @Prop({ required: true, trim: true })
  storeName: string;

  // Unique index declared once below, via VendorSchema.index().
  @Prop({ required: true, lowercase: true, trim: true })
  slug: string;

  @Prop({ type: String, default: null })
  description?: string | null;

  @Prop({ type: String, default: null })
  logoUrl?: string | null;

  @Prop({ type: String, default: null })
  bannerUrl?: string | null;

  @Prop({ type: VendorAddressSchema, required: true })
  address: VendorAddress;

  @Prop({ type: GeoPointSchema, required: true })
  location: GeoPoint;

  @Prop({ type: Number, default: 5 })
  serviceRadiusKm: number;

  /**
   * Admin-set platform commission, in percent.
   *
   * COPIED onto every order at creation time (`pricing.commissionPct`).
   * Changing it here never rewrites financial history — that snapshot is
   * the difference between a rate change and a retroactive re-billing of
   * every order the vendor has ever fulfilled.
   */
  @Prop({ type: Number, required: true, min: 0, max: 100 })
  commissionPct: number;

  @Prop({ type: Boolean, default: true })
  codEnabled: boolean;

  /** INTEGER PAISE. Rs 2,000 is stored as 200000. */
  @Prop({ type: Number, default: 200000 })
  codMaxAmount: number;

  @Prop({ type: Boolean, default: true })
  isOpen: boolean;

  @Prop({ type: [OpeningHourSchema], default: [] })
  openingHours: OpeningHour[];

  /** Minutes before closing time the store stops taking new orders. */
  @Prop({ type: Number, default: 0, min: 0, max: 120 })
  closingBufferMins: number;

  @Prop({ type: VendorVacationSchema, default: () => ({ active: false }) })
  vacation: VendorVacation;

  /**
   * Accept every order the moment it is placed (COD) or paid (online),
   * without waiting for someone to tap Accept.
   */
  @Prop({ type: Boolean, default: false })
  autoAcceptOrders: boolean;

  /**
   * The store's own free-delivery threshold, INTEGER PAISE. `null` means
   * "use the platform setting" — the default for every store, so the
   * global value keeps working until a store chooses otherwise.
   */
  @Prop({ type: Number, default: null, min: 0 })
  freeDeliveryThresholdPaise?: number | null;

  @Prop({ type: String, enum: DispatchMode, default: DispatchMode.MIXED })
  dispatchMode: DispatchMode;

  /**
   * When true, the rider cannot mark an order picked up on their own: the
   * store must enter the rider's pickup code
   * (`POST /vendor/orders/:id/handover`), which records the handover and
   * moves the order to PICKED_UP.
   */
  @Prop({ type: Boolean, default: false })
  requirePickupOtp: boolean;

  /** One line under the store name. Max 150 characters. */
  @Prop({ type: String, default: null, trim: true })
  tagline?: string | null;

  /** e.g. "Grocery", "Fruits & vegetables". Free text, shown on the store card. */
  @Prop({ type: String, default: null, trim: true })
  primaryCategory?: string | null;

  @Prop({ type: VendorContactSchema, default: () => ({}) })
  contact: VendorContact;

  /** 15-character GSTIN, upper case. Printed on POS invoices. */
  @Prop({ type: String, default: null, trim: true, uppercase: true })
  gstin?: string | null;

  /** 14-digit FSSAI licence number. */
  @Prop({ type: String, default: null, trim: true })
  fssaiLicense?: string | null;

  @Prop({ type: String, enum: VendorStatus, default: VendorStatus.PENDING })
  status: VendorStatus;

  /**
   * 0-5, one decimal place — the mean of every customer's order rating.
   *
   * Written ONLY by `OrderRatingService`, in the same transaction that
   * claims the order's one rating, and always as `ratingSum / ratingCount`.
   * Keeping the sum beside the count is what makes the mean exact: an
   * incremental average recomputed from its own rounded value drifts a
   * little further from the truth with every rating it absorbs.
   */
  @Prop({ type: Number, default: 0 })
  rating: number;

  /** How many order ratings `rating` is the mean of. */
  @Prop({ type: Number, default: 0, min: 0 })
  ratingCount: number;

  /** Sum of every store rating received (each 1-5). */
  @Prop({ type: Number, default: 0, min: 0 })
  ratingSum: number;

  /** Reason recorded the last time an admin suspended or re-pended it. */
  @Prop({ type: String, default: null })
  statusReason?: string | null;

  /** Planted by `seed:demo`; the only records `--fresh` will delete. */
  @Prop({ type: Boolean, default: false })
  isDemo: boolean;
}

export const VendorSchema = SchemaFactory.createForClass(Vendor);

VendorSchema.index({ location: '2dsphere' });
VendorSchema.index({ slug: 1 }, { unique: true });
VendorSchema.index({ status: 1, isOpen: 1 });
VendorSchema.index({ ownerId: 1 });
VendorSchema.index({ isDemo: 1 });
