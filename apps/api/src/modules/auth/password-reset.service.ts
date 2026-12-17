import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
} from '@nestjs/common';
import { OtpDeliveryService } from '../notifications/otp-delivery.service';
import { ConfigService } from '@nestjs/config';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { Connection, Model, Types } from 'mongoose';
import { createHash, randomInt } from 'node:crypto';

import { User, UserDocument } from '../../database/schemas/user.schema';
import { PasswordService } from '../../common/utils/password.service';
import {
  OtpPurpose,
  RegistrationOtp,
  RegistrationOtpDocument,
} from './schemas/registration-otp.schema';
import { ForgotPasswordRequestDto, ResetPasswordDto } from './dto/password-reset.dto';
import { RequestOtpResult } from './registration.service';

// The same policy as signup's OTP: 5-minute code, 3 guesses, 60 s cooldown.
const OTP_TTL_MINUTES = 5;
const MAX_OTP_ATTEMPTS = 3;
const RESEND_COOLDOWN_SECONDS = 60;

/**
 * ════════════════════════════════════════════════════════════════════════
 *  FORGOT PASSWORD — request a code, then trade it for a new password
 * ════════════════════════════════════════════════════════════════════════
 *
 *   POST /auth/forgot-password/request-otp { identifier }
 *     → { requestId, expiresInSec, devOtp? }
 *   POST /auth/forgot-password/reset { requestId, otp, newPassword }
 *     → { reset: true }
 *
 * The code always goes to the account's PHONE, whichever identifier was
 * typed: the phone is the one identifier the platform has proven (by OTP,
 * at signup), so it is the one a reset can rely on.
 *
 * ── No user enumeration ──────────────────────────────────────────────────
 * An identifier that matches no account gets the same answer, the same
 * cooldown and a real `requestId` — backed by a challenge that has no
 * `userId` and therefore can never reset anything. "Is this email
 * registered?" cannot be read off this endpoint. (Outside production the
 * dev-only `devOtp` is present only for a real account; that is a test
 * convenience, and it is absent in production like signup's.)
 *
 * ── What a reset does ────────────────────────────────────────────────────
 * The hash is replaced and the refresh-token family is revoked in the same
 * write, so every device that was signed in — including whoever made the
 * owner reset it — is signed out. The client signs in again with the new
 * password; a reset deliberately does not hand out a session itself.
 */
@Injectable()
export class PasswordResetService {
  private readonly logger = new Logger(PasswordResetService.name);

  constructor(
    @InjectConnection() private readonly connection: Connection,
    @InjectModel(User.name) private readonly users: Model<UserDocument>,
    @InjectModel(RegistrationOtp.name)
    private readonly otps: Model<RegistrationOtpDocument>,
    private readonly config: ConfigService,
    private readonly passwords: PasswordService,
    private readonly otpDelivery: OtpDeliveryService,
  ) {}

  private sha256(value: string): string {
    return createHash('sha256').update(value).digest('hex');
  }

  async requestOtp(dto: ForgotPasswordRequestDto): Promise<RequestOtpResult> {
    const identifier = dto.identifier;
    const user = await this.users
      .findOne(identifier.includes('@') ? { email: identifier } : { phone: identifier })
      .select('_id phone email deletedAt')
      .lean()
      .exec();
    // A closed account is anonymised and cannot sign in; it is treated
    // exactly like one that never existed.
    const account = user && !user.deletedAt ? user : null;

    // The cooldown key: the real phone when there is an account, otherwise
    // an opaque stand-in for the identifier, so a second request inside 60 s
    // is a 429 either way.
    const phoneKey = account ? account.phone : `none:${this.sha256(identifier)}`;

    const latest = await this.otps
      .findOne({ phone: phoneKey })
      .sort({ createdAt: -1 })
      .select('createdAt')
      .lean<{ createdAt: Date } | null>()
      .exec();
    if (latest?.createdAt) {
      const elapsedMs = Date.now() - latest.createdAt.getTime();
      if (elapsedMs < RESEND_COOLDOWN_SECONDS * 1000) {
        throw new HttpException(
          'Please wait before requesting another OTP',
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
    }

    const otp = String(randomInt(0, 1_000_000)).padStart(6, '0');
    // Typed an email → the code goes to that email; a phone → by SMS.
    const channel = identifier.includes('@') ? 'email' : 'sms';
    const record = await this.otps.create({
      phone: phoneKey,
      purpose: OtpPurpose.PASSWORD_RESET,
      userId: account?._id ?? null,
      channel,
      email: channel === 'email' ? identifier : null,
      otpHash: this.sha256(otp),
      attempts: 0,
      expiresAt: new Date(Date.now() + OTP_TTL_MINUTES * 60_000),
    });

    // `quiet`: the answer must be identical with or without an account, so
    // a delivery failure for a real one cannot become a tell-tale 503.
    const sent = account
      ? await this.otpDelivery.send({
          channel,
          to: channel === 'email' ? identifier : account.phone,
          otp,
          use: 'password_reset',
          ttlMinutes: OTP_TTL_MINUTES,
          quiet: true,
        })
      : null;

    return {
      requestId: record._id.toString(),
      expiresInSec: OTP_TTL_MINUTES * 60,
      ...(sent?.devOtp ? { devOtp: sent.devOtp } : {}),
    };
  }

  async reset(dto: ResetPasswordDto): Promise<{ reset: true }> {
    const invalid = new BadRequestException('Invalid or expired OTP request');
    const locked = new BadRequestException(
      'Too many incorrect attempts. Request a new OTP.',
    );

    // Hashed before the transaction: argon2 is deliberately slow and has
    // no business holding a session open.
    const passwordHash = await this.passwords.hash(dto.newPassword);

    const session = await this.connection.startSession();
    let userId: string | null = null;
    try {
      await session.withTransaction(async () => {
        const record = await this.otps
          .findById(new Types.ObjectId(dto.requestId))
          .select('+otpHash')
          .session(session)
          .exec();

        if (!record || record.purpose !== OtpPurpose.PASSWORD_RESET) throw invalid;
        if (record.consumedAt || record.expiresAt.getTime() < Date.now()) throw invalid;
        if (record.attempts >= MAX_OTP_ATTEMPTS) throw locked;

        if (this.sha256(dto.otp) !== record.otpHash || !record.userId) {
          // Counted even for a challenge with no account behind it, so a
          // wrong guess looks identical whether or not one exists. The
          // throw aborts this transaction, so the catch below records it.
          throw new AttemptCounted(
            record.attempts + 1 >= MAX_OTP_ATTEMPTS ? locked : invalid,
          );
        }

        const updated = await this.users
          .updateOne(
            { _id: record.userId, deletedAt: null },
            {
              $set: {
                passwordHash,
                refreshTokenHash: null,
                refreshTokenFamily: null,
              },
            },
            { session },
          )
          .exec();
        if (updated.matchedCount !== 1) throw invalid;

        record.verifiedAt = new Date();
        record.consumedAt = new Date();
        await record.save({ session });
        userId = record.userId.toString();
      });
    } catch (error) {
      if (error instanceof AttemptCounted) {
        // Written outside the aborted transaction — a wrong guess must
        // always count, or the 3-attempt lockout would never trip.
        await this.otps
          .updateOne(
            { _id: new Types.ObjectId(dto.requestId) },
            { $inc: { attempts: 1 } },
          )
          .exec();
        throw error.reply;
      }
      throw error;
    } finally {
      await session.endSession();
    }

    this.logger.log(`Password reset for user ${userId ?? '?'}`);
    return { reset: true };
  }
}

/** A wrong guess: carries the reply out of the aborted transaction. */
class AttemptCounted extends Error {
  constructor(readonly reply: HttpException) {
    super('otp attempt counted');
  }
}
