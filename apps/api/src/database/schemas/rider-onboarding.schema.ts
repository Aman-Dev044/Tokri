import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

import { VehicleType } from './delivery-partner.schema';

export type RiderOnboardingDocument = HydratedDocument<RiderOnboarding>;

/**
 * ════════════════════════════════════════════════════════════════════════
 *  RIDER ONBOARDING — a customer's "Become a Delivery Partner" application
 * ════════════════════════════════════════════════════════════════════════
 *
 * The wizard, saved step by step so the app can be closed half-way and
 * picked up again:
 *
 *   1. vehicle   type + registration number, checked (format, and not
 *                already on another rider)
 *   2. details   name, mobile, optional email, Aadhaar, PAN, driving
 *                licence — checked the same way
 *   3. otp       a code to the mobile (or the email), verified
 *   → submitted  a DeliveryPartner is created, PENDING + KYC SUBMITTED,
 *                and an activation time is drawn at random inside the
 *                next 24 hours
 *   → activated  the activation sweeper made the partner ACTIVE + KYC
 *                VERIFIED at that time (unless an admin rejected first)
 *
 * One per user (UNIQUE). The identity numbers are `select: false`, exactly
 * like on `DeliveryPartner`: the app gets them back masked.
 */
@Schema({ timestamps: true, collection: 'rider_onboardings' })
export class RiderOnboarding {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  userId: Types.ObjectId;

  // ── Step 1: vehicle ───────────────────────────────────────────────
  @Prop({ type: String, enum: VehicleType, default: null })
  vehicleType?: VehicleType | null;

  /** Normalised (`DL8SAB2048`); null for a bicycle. */
  @Prop({ type: String, default: null, trim: true, uppercase: true })
  vehicleNumber?: string | null;

  @Prop({ type: Date, default: null })
  vehicleVerifiedAt?: Date | null;

  // ── Step 2: details ───────────────────────────────────────────────
  @Prop({ type: String, default: null, trim: true })
  name?: string | null;

  @Prop({ type: String, default: null, trim: true })
  phone?: string | null;

  @Prop({ type: String, default: null, trim: true, lowercase: true })
  email?: string | null;

  @Prop({ type: String, default: null, select: false })
  aadhaarNumber?: string | null;

  @Prop({ type: String, default: null, select: false })
  panNumber?: string | null;

  @Prop({ type: String, default: null, select: false })
  drivingLicenceNumber?: string | null;

  @Prop({ type: Date, default: null })
  detailsVerifiedAt?: Date | null;

  // ── Step 3: OTP ───────────────────────────────────────────────────
  @Prop({ type: Types.ObjectId, ref: 'RegistrationOtp', default: null })
  otpRequestId?: Types.ObjectId | null;

  @Prop({ type: String, enum: ['sms', 'email'], default: null })
  otpChannel?: 'sms' | 'email' | null;

  @Prop({ type: Date, default: null })
  otpVerifiedAt?: Date | null;

  // ── After submission ──────────────────────────────────────────────
  @Prop({ type: Date, default: null })
  submittedAt?: Date | null;

  @Prop({ type: Types.ObjectId, ref: 'DeliveryPartner', default: null })
  partnerId?: Types.ObjectId | null;

  /**
   * When the activation sweeper turns the partner on — drawn at random
   * inside 24 hours of submission. Null when automatic activation is off
   * (an admin decides instead).
   */
  @Prop({ type: Date, default: null })
  activationAt?: Date | null;

  @Prop({ type: Date, default: null })
  activatedAt?: Date | null;

  /** Set when an admin rejected or suspended before the activation time. */
  @Prop({ type: Date, default: null })
  activationCancelledAt?: Date | null;

  createdAt?: Date;
  updatedAt?: Date;
}

export const RiderOnboardingSchema = SchemaFactory.createForClass(RiderOnboarding);

RiderOnboardingSchema.index({ userId: 1 }, { unique: true });
// The activation sweep: submitted, due, not yet decided.
RiderOnboardingSchema.index(
  { activationAt: 1 },
  { partialFilterExpression: { activatedAt: null, activationCancelledAt: null } },
);
RiderOnboardingSchema.index({ vehicleNumber: 1 });
