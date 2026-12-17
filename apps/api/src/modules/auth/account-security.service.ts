import { createHash, randomInt } from 'node:crypto';

import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';

import { PasswordService } from '../../common/utils/password.service';
import { User, UserDocument } from '../../database/schemas/user.schema';
import {
  OtpDeliveryService,
  maskDestination,
} from '../notifications/otp-delivery.service';
import { problem } from '../shop/common/problem';
import {
  PresignedUpload,
  VendorImagesService,
  avatarPrefix,
} from '../vendor/catalog/images.service';
import { AuthService } from './auth.service';
import {
  ChangePasswordDto,
  ImageUploadDto,
  LoginOtpRequestDto,
  LoginOtpVerifyDto,
  SetAvatarDto,
} from './dto/account-security.dto';
import {
  OtpPurpose,
  RegistrationOtp,
  RegistrationOtpDocument,
} from './schemas/registration-otp.schema';

const OTP_TTL_MINUTES = 5;
const MAX_OTP_ATTEMPTS = 3;
const RESEND_COOLDOWN_SECONDS = 60;

export interface LoginOtpRequested {
  requestId: string;
  channel: 'sms' | 'email';
  /** Masked destination when an account matched; null otherwise. */
  sentTo: string | null;
  expiresInSec: number;
  devOtp?: string;
}

/**
 * ════════════════════════════════════════════════════════════════════════
 *  ACCOUNT SECURITY — OTP sign-in, change password, profile photo
 * ════════════════════════════════════════════════════════════════════════
 *
 * OTP sign-in reuses every rule password sign-in has (account status,
 * staff of an inactive store) by finishing through
 * `AuthService.completeLogin`. Its first step answers the same way whether
 * or not an account matches, like forgot-password, so it cannot be used to
 * learn which numbers are registered.
 *
 * Changing the password starts a NEW refresh-token family: every other
 * device is signed out at its next refresh; this one gets fresh tokens.
 */
@Injectable()
export class AccountSecurityService {
  constructor(
    @InjectModel(User.name) private readonly users: Model<UserDocument>,
    @InjectModel(RegistrationOtp.name)
    private readonly otps: Model<RegistrationOtpDocument>,
    private readonly auth: AuthService,
    private readonly passwords: PasswordService,
    private readonly otpDelivery: OtpDeliveryService,
    private readonly images: VendorImagesService,
  ) {}

  // ── OTP sign-in ────────────────────────────────────────────────────

  async requestLoginOtp(dto: LoginOtpRequestDto): Promise<LoginOtpRequested> {
    const byEmail = dto.identifier.includes('@');
    const user = await this.users
      .findOne(byEmail ? { email: dto.identifier } : { phone: dto.identifier })
      .select('_id phone email deletedAt status')
      .lean()
      .exec();
    const account = user && !user.deletedAt ? user : null;

    const channel: 'sms' | 'email' = dto.channel ?? (byEmail ? 'email' : 'sms');
    const destination =
      account && channel === 'email' ? (account.email ?? null) : account ? account.phone : null;

    const phoneKey = account ? account.phone : `none:${sha256(dto.identifier)}`;
    const latest = await this.otps
      .findOne({ phone: phoneKey, purpose: OtpPurpose.LOGIN })
      .sort({ createdAt: -1 })
      .select('createdAt')
      .lean<{ createdAt: Date } | null>()
      .exec();
    if (latest?.createdAt && Date.now() - latest.createdAt.getTime() < RESEND_COOLDOWN_SECONDS * 1000) {
      throw new HttpException(
        'Please wait before requesting another OTP',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const otp = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const record = await this.otps.create({
      phone: phoneKey,
      purpose: OtpPurpose.LOGIN,
      userId: account?._id ?? null,
      channel,
      email: channel === 'email' ? destination : null,
      otpHash: sha256(otp),
      attempts: 0,
      expiresAt: new Date(Date.now() + OTP_TTL_MINUTES * 60_000),
    });

    // `quiet`: a 503 for real accounts only would say which numbers exist.
    const sent = destination
      ? await this.otpDelivery.send({
          channel,
          to: destination,
          otp,
          use: 'login',
          ttlMinutes: OTP_TTL_MINUTES,
          quiet: true,
        })
      : null;

    return {
      requestId: record._id.toString(),
      channel,
      sentTo: destination ? maskDestination(channel, destination) : null,
      expiresInSec: OTP_TTL_MINUTES * 60,
      ...(sent?.devOtp ? { devOtp: sent.devOtp } : {}),
    };
  }

  async verifyLoginOtp(dto: LoginOtpVerifyDto) {
    const invalid = new UnauthorizedException('Invalid or expired code');
    const record = await this.otps.findById(dto.requestId).select('+otpHash').exec();
    if (
      !record ||
      record.purpose !== OtpPurpose.LOGIN ||
      !record.userId ||
      record.consumedAt ||
      record.expiresAt.getTime() < Date.now()
    ) {
      throw invalid;
    }
    if (record.attempts >= MAX_OTP_ATTEMPTS) {
      throw new UnauthorizedException(
        problem('OTP_LOCKED', 'Too many wrong codes. Ask for a new one.', { attemptsRemaining: 0 }),
      );
    }
    if (sha256(dto.otp) !== record.otpHash) {
      record.attempts += 1;
      await record.save();
      throw new UnauthorizedException(
        problem('OTP_INCORRECT', 'That code is not right.', {
          attemptsRemaining: Math.max(0, MAX_OTP_ATTEMPTS - record.attempts),
        }),
      );
    }

    // Spent once, atomically — a replay of the same code fails here.
    const claimed = await this.otps
      .updateOne({ _id: record._id, consumedAt: null }, { $set: { consumedAt: new Date(), verifiedAt: new Date() } })
      .exec();
    if (claimed.modifiedCount === 0) throw invalid;

    const user = await this.users.findById(record.userId).exec();
    if (!user || user.deletedAt) throw invalid;
    return this.auth.completeLogin(user);
  }

  // ── Change password ────────────────────────────────────────────────

  async changePassword(userId: string, dto: ChangePasswordDto) {
    const user = await this.users.findById(userId).select('+passwordHash').exec();
    if (!user) throw new UnauthorizedException();

    const ok = await this.passwords.verify(user.passwordHash, dto.currentPassword);
    if (!ok) {
      throw new BadRequestException(
        problem('CURRENT_PASSWORD_INCORRECT', 'Your current password is not right.', {
          field: 'currentPassword',
        }),
      );
    }
    if (await this.passwords.verify(user.passwordHash, dto.newPassword)) {
      throw new BadRequestException(
        problem('PASSWORD_UNCHANGED', 'Choose a password different from the current one.', {
          field: 'newPassword',
        }),
      );
    }

    user.passwordHash = await this.passwords.hash(dto.newPassword);
    await user.save();
    // A fresh family: the refresh token every other device holds no longer
    // matches, so they are signed out at their next refresh.
    const tokens = await this.auth.issueTokens(user);
    return { changed: true as const, ...tokens };
  }

  // ── Profile photo ──────────────────────────────────────────────────

  presignAvatar(userId: string, dto: ImageUploadDto): PresignedUpload {
    return this.images.presignAvatar(userId, dto.contentType, dto.sizeBytes);
  }

  async setAvatar(userId: string, dto: SetAvatarDto) {
    if (dto.url !== null && !this.images.isOwnUpload(dto.url, avatarPrefix(userId))) {
      throw new BadRequestException(
        problem(
          'UPLOAD_NOT_RECOGNISED',
          'Upload the photo with POST /auth/me/avatar/upload-url and send back its publicUrl.',
          { field: 'url' },
        ),
      );
    }
    await this.users
      .updateOne({ _id: new Types.ObjectId(userId) }, { $set: { avatarUrl: dto.url } })
      .exec();
    return this.auth.me(userId);
  }
}

const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');
