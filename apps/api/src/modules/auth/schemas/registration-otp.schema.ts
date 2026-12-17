import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

/**
 * What a challenge is FOR. A code issued to reset a password must never
 * mint a registration token, and the reverse — the two flows share the
 * collection, the cooldown and the attempt counter, not their authority.
 */
export enum OtpPurpose {
  REGISTRATION = 'registration',
  PASSWORD_RESET = 'password_reset',
  /** `POST /auth/login/otp/*` — signing in with a code instead of a password. */
  LOGIN = 'login',
  /** The customer → delivery-partner application's final confirmation. */
  RIDER_ONBOARDING = 'rider_onboarding',
}

export type RegistrationOtpDocument = HydratedDocument<RegistrationOtp>;

/**
 * A single OTP challenge issued for phone verification during customer
 * signup (`POST /auth/register/request-otp`).
 *
 * ── Why a whole collection for a 6-digit code ───────────────────────────
 * `requestId` (this document's `_id`) is the thing the client carries
 * across all three signup calls, and the record itself is what makes the
 * later `registrationToken` single-use: `verifiedAt` proves the code was
 * checked, `consumedAt` proves it has not already been spent on an
 * account. Both are set inside the same transaction that creates the
 * `User`, so a replayed token cannot create two accounts even under
 * concurrent requests.
 *
 * ── Hashing ──────────────────────────────────────────────────────────────
 * SHA-256, not argon2id: this is a random 6-digit code with a 5-minute
 * lifetime and a 3-attempt lockout, so the thing doing the protecting is
 * the TTL and the attempt counter, not hash cost. Argon2 exists to slow
 * down an offline attack against a human-chosen, long-lived secret; an
 * OTP is neither.
 *
 * ── Cleanup ──────────────────────────────────────────────────────────────
 * The TTL index below purges every document 15 minutes after creation,
 * regardless of its state, so abandoned OTP challenges never accumulate.
 * 15 minutes comfortably covers the 5-minute OTP window plus the
 * 10-minute `registrationToken` window that can follow it.
 */
@Schema({ timestamps: true, collection: 'registration_otps' })
export class RegistrationOtp {
  @Prop({ required: true, trim: true, index: true })
  phone: string;

  @Prop({ type: String, enum: OtpPurpose, default: OtpPurpose.REGISTRATION })
  purpose: OtpPurpose;

  /**
   * PASSWORD_RESET only: the account the code resets. Null on a challenge
   * issued for an identifier that matches no account — that record exists
   * so the response and the cooldown look the same either way, and a null
   * here is what makes it unusable.
   */
  @Prop({ type: Types.ObjectId, ref: 'User', default: null })
  userId?: Types.ObjectId | null;

  /** Where the code went: `sms` to `phone`, or `email` to `email`. */
  @Prop({ type: String, enum: ['sms', 'email'], default: 'sms' })
  channel: 'sms' | 'email';

  @Prop({ type: String, default: null, lowercase: true, trim: true })
  email?: string | null;

  /**
   * SHA-256 of the 6-digit code. `select: false` keeps it out of every
   * query result unless a caller explicitly asks for it — the same
   * discipline as `User.passwordHash`.
   */
  @Prop({ required: true, select: false })
  otpHash: string;

  /** Wrong guesses so far. Locked out once this reaches MAX_OTP_ATTEMPTS. */
  @Prop({ type: Number, default: 0 })
  attempts: number;

  /** The OTP CODE's own validity window — 5 minutes from creation. */
  @Prop({ type: Date, required: true })
  expiresAt: Date;

  /** Set once `verify-otp` succeeds. A `registrationToken` is only ever issued for a verified record. */
  @Prop({ type: Date, default: null })
  verifiedAt?: Date | null;

  /**
   * Set once `POST /auth/register` succeeds using this record's
   * `requestId`. Makes the `registrationToken` single-use: a second
   * `/auth/register` call presenting the same (still unexpired) token
   * finds `consumedAt` already set and is rejected with 401.
   */
  @Prop({ type: Date, default: null })
  consumedAt?: Date | null;
}

export const RegistrationOtpSchema = SchemaFactory.createForClass(RegistrationOtp);

RegistrationOtpSchema.index({ phone: 1, createdAt: -1 });

// TTL cleanup — see the class comment above for the 15-minute choice.
RegistrationOtpSchema.index({ createdAt: 1 }, { expireAfterSeconds: 900 });
