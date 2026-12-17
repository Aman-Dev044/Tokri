import { createHash, randomInt } from 'node:crypto';

import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { Connection, Model, Types } from 'mongoose';

import { Role, UserStatus } from '../../common/constants/roles.enum';
import {
  DeliveryPartner,
  DeliveryPartnerDocument,
  KycStatus,
  PartnerStatus,
  VehicleType,
} from '../../database/schemas/delivery-partner.schema';
import {
  RiderOnboarding,
  RiderOnboardingDocument,
} from '../../database/schemas/rider-onboarding.schema';
import { Setting, SettingDocument } from '../../database/schemas/setting.schema';
import { User, UserDocument } from '../../database/schemas/user.schema';
import { isIndianPlate } from '../delivery/rider-vehicle';
import { maskAadhaar, maskTail } from '../delivery/rider-kyc.service';
import { NotificationsService } from '../notifications/notifications.service';
import { NotificationTemplates } from '../notifications/templates';
import {
  OtpDeliveryService,
  maskDestination,
} from '../notifications/otp-delivery.service';
import { problem } from '../shop/common/problem';
import {
  OnboardingDetailsDto,
  OnboardingSendOtpDto,
  OnboardingVehicleDto,
  OnboardingVerifyOtpDto,
} from './dto/rider-onboarding.dto';
import {
  OtpPurpose,
  RegistrationOtp,
  RegistrationOtpDocument,
} from './schemas/registration-otp.schema';

const OTP_TTL_MINUTES = 5;
const MAX_OTP_ATTEMPTS = 3;
const RESEND_COOLDOWN_SECONDS = 60;
/** Activation is drawn uniformly in [10 min, 24 h] after submission. */
const ACTIVATION_MIN_MS = 10 * 60_000;
const ACTIVATION_MAX_MS = 24 * 60 * 60_000;
const AUTO_ACTIVATION_SETTING = 'riderAutoActivation';

export type OnboardingStep = 'vehicle' | 'details' | 'otp' | 'submitted' | 'active';

export interface OnboardingView {
  step: OnboardingStep;
  vehicle: {
    type: VehicleType | null;
    number: string | null;
    verified: boolean;
  };
  details: {
    name: string | null;
    phone: string | null;
    email: string | null;
    aadhaarMasked: string | null;
    panMasked: string | null;
    drivingLicenceMasked: string | null;
    verified: boolean;
  };
  otp: { channel: 'sms' | 'email'; sentTo: string } | null;
  application: {
    partnerId: string;
    status: PartnerStatus;
    kycStatus: KycStatus;
    kycRejectedReason: string | null;
    submittedAt: string | null;
    /** The promise: active by this time at the latest (submission + 24 h). */
    activeBy: string | null;
    activatedAt: string | null;
    /** True once the partner can switch to delivery mode and go online. */
    canSwitchToDelivery: boolean;
  } | null;
}

export interface OtpSentView {
  channel: 'sms' | 'email';
  sentTo: string;
  expiresInSec: number;
  resendInSec: number;
  devOtp?: string;
}

/**
 * ════════════════════════════════════════════════════════════════════════
 *  "BECOME A DELIVERY PARTNER" — the customer-side application
 * ════════════════════════════════════════════════════════════════════════
 *
 * Every step is checked on the server before the next is allowed:
 *
 *   vehicle  the plate is a real Indian format (state code + series, or a
 *            BH plate) and is not already registered to another rider;
 *   details  Aadhaar passes its Verhoeff checksum, PAN is an individual's
 *            (4th letter P), the licence starts with a state code, and
 *            none of the three — nor the mobile or email — belongs to
 *            someone else;
 *   otp      the code reached the mobile (or the email) and came back.
 *
 * "Verified" here means the numbers are well-formed, consistent and
 * unique. It does not mean a government database agreed — that needs an
 * eKYC/Vahan provider contract. The admin KYC queue still holds every
 * application, and an admin can reject it before it activates.
 *
 * Submission creates the DeliveryPartner (PENDING, KYC SUBMITTED) and
 * draws an activation time at random within 24 hours. The activation
 * sweeper turns the partner on at that moment unless an admin rejected or
 * suspended first. `riderAutoActivation: false` in platform settings turns
 * the automatic step off; admins then decide within the same 24 h SLA.
 */
@Injectable()
export class RiderOnboardingService {
  private readonly logger = new Logger(RiderOnboardingService.name);

  constructor(
    @InjectConnection() private readonly connection: Connection,
    @InjectModel(RiderOnboarding.name)
    private readonly onboardings: Model<RiderOnboardingDocument>,
    @InjectModel(User.name) private readonly users: Model<UserDocument>,
    @InjectModel(DeliveryPartner.name)
    private readonly partners: Model<DeliveryPartnerDocument>,
    @InjectModel(RegistrationOtp.name)
    private readonly otps: Model<RegistrationOtpDocument>,
    @InjectModel(Setting.name) private readonly settings: Model<SettingDocument>,
    private readonly otpDelivery: OtpDeliveryService,
    private readonly notifications: NotificationsService,
  ) {}

  // ══════════════════════════════════════════════════════════════════
  //  Read
  // ══════════════════════════════════════════════════════════════════

  async view(userId: string): Promise<OnboardingView> {
    const owner = new Types.ObjectId(userId);
    const [user, draft, partner] = await Promise.all([
      this.users.findById(owner).select('name phone email').lean().exec(),
      this.onboardings
        .findOne({ userId: owner })
        .select('+aadhaarNumber +panNumber +drivingLicenceNumber')
        .lean<RiderOnboarding & { _id: Types.ObjectId } | null>()
        .exec(),
      this.partners
        .findOne({ userId: owner })
        .select('status kycStatus kycRejectedReason kycSubmittedAt kycVerifiedAt')
        .lean()
        .exec(),
    ]);
    if (!user) throw new UnauthorizedException();

    const submitted = !!draft?.submittedAt || (partner && partner.kycStatus !== KycStatus.NOT_STARTED);
    const active =
      partner?.status === PartnerStatus.ACTIVE && partner.kycStatus === KycStatus.VERIFIED;

    const step: OnboardingStep = active
      ? 'active'
      : submitted
        ? 'submitted'
        : !draft?.vehicleVerifiedAt
          ? 'vehicle'
          : !draft.detailsVerifiedAt
            ? 'details'
            : 'otp';

    const submittedAt = draft?.submittedAt ?? partner?.kycSubmittedAt ?? null;

    return {
      step,
      vehicle: {
        type: draft?.vehicleType ?? null,
        number: draft?.vehicleNumber ?? null,
        verified: !!draft?.vehicleVerifiedAt,
      },
      details: {
        // Prefilled from the account so the form opens with what we know.
        name: draft?.name ?? user.name ?? null,
        phone: draft?.phone ?? user.phone ?? null,
        email: draft?.email ?? user.email ?? null,
        aadhaarMasked: maskAadhaar(draft?.aadhaarNumber ?? null),
        panMasked: maskTail(draft?.panNumber ?? null),
        drivingLicenceMasked: maskTail(draft?.drivingLicenceNumber ?? null),
        verified: !!draft?.detailsVerifiedAt,
      },
      otp:
        draft?.otpRequestId && draft.otpChannel && !submitted
          ? {
              channel: draft.otpChannel,
              sentTo: maskDestination(
                draft.otpChannel,
                (draft.otpChannel === 'email' ? draft.email : draft.phone) ?? '',
              ),
            }
          : null,
      application: partner
        ? {
            partnerId: partner._id.toString(),
            status: partner.status,
            kycStatus: partner.kycStatus,
            kycRejectedReason: partner.kycRejectedReason ?? null,
            submittedAt: iso(submittedAt),
            activeBy: submittedAt
              ? new Date(new Date(submittedAt).getTime() + ACTIVATION_MAX_MS).toISOString()
              : null,
            activatedAt: iso(draft?.activatedAt ?? (active ? partner.kycVerifiedAt : null)),
            canSwitchToDelivery: active,
          }
        : null,
    };
  }

  // ══════════════════════════════════════════════════════════════════
  //  Step 1 — vehicle
  // ══════════════════════════════════════════════════════════════════

  async saveVehicle(userId: string, dto: OnboardingVehicleDto): Promise<OnboardingView> {
    const owner = await this.requireApplicant(userId);
    await this.assertNotSubmitted(owner._id);

    let vehicleNumber: string | null = null;
    if (dto.vehicleType !== VehicleType.BICYCLE) {
      const plate = dto.vehicleNumber ?? '';
      if (!isIndianPlate(plate)) {
        throw new BadRequestException(
          problem(
            'VEHICLE_NUMBER_INVALID',
            'That is not a valid Indian registration number. Type it as on the plate, e.g. MH 12 AB 1234.',
            { field: 'vehicleNumber' },
          ),
        );
      }
      const taken =
        (await this.partners
          .exists({ vehicleRegistrationNumber: plate, userId: { $ne: owner._id } })
          .exec()) ||
        (await this.onboardings
          .exists({ vehicleNumber: plate, userId: { $ne: owner._id }, submittedAt: { $ne: null } })
          .exec());
      if (taken) {
        throw new ConflictException(
          problem(
            'VEHICLE_ALREADY_REGISTERED',
            'This vehicle is already registered to another delivery partner.',
            { field: 'vehicleNumber' },
          ),
        );
      }
      vehicleNumber = plate;
    }

    await this.onboardings
      .updateOne(
        { userId: owner._id },
        {
          $set: {
            vehicleType: dto.vehicleType,
            vehicleNumber,
            vehicleVerifiedAt: new Date(),
            // A changed vehicle invalidates a code already sent for the
            // previous answers: the person confirms what they submit.
            otpRequestId: null,
            otpChannel: null,
          },
          $setOnInsert: { userId: owner._id },
        },
        { upsert: true },
      )
      .exec();

    return this.view(userId);
  }

  // ══════════════════════════════════════════════════════════════════
  //  Step 2 — identity and contact
  // ══════════════════════════════════════════════════════════════════

  async saveDetails(userId: string, dto: OnboardingDetailsDto): Promise<OnboardingView> {
    const owner = await this.requireApplicant(userId);
    await this.assertNotSubmitted(owner._id);

    const draft = await this.onboardings.findOne({ userId: owner._id }).lean().exec();
    if (!draft?.vehicleVerifiedAt) {
      throw new ConflictException(
        problem('ONBOARDING_STEP_OUT_OF_ORDER', 'Add and verify your vehicle first.', { step: 'vehicle' }),
      );
    }

    if (!isValidAadhaar(dto.aadhaarNumber)) {
      throw new BadRequestException(
        problem('AADHAAR_INVALID', 'That Aadhaar number is not valid. Check the 12 digits on your card.', {
          field: 'aadhaarNumber',
        }),
      );
    }

    // Nobody else's — the same person cannot become two riders, and a
    // number already on file is someone's identity.
    const elsewhere = { userId: { $ne: owner._id } };
    const [aadhaar, pan, dl, phone, email] = await Promise.all([
      this.partners.exists({ ...elsewhere, aadhaarNumber: dto.aadhaarNumber }).exec(),
      this.partners.exists({ ...elsewhere, panNumber: dto.panNumber }).exec(),
      this.partners.exists({ ...elsewhere, drivingLicenceNumber: dto.drivingLicenceNumber }).exec(),
      this.users.exists({ _id: { $ne: owner._id }, phone: dto.phone }).exec(),
      dto.email ? this.users.exists({ _id: { $ne: owner._id }, email: dto.email }).exec() : null,
    ]);
    const clash = aadhaar
      ? ['AADHAAR_ALREADY_REGISTERED', 'aadhaarNumber', 'This Aadhaar number is already registered to another delivery partner.']
      : pan
        ? ['PAN_ALREADY_REGISTERED', 'panNumber', 'This PAN is already registered to another delivery partner.']
        : dl
          ? ['LICENCE_ALREADY_REGISTERED', 'drivingLicenceNumber', 'This driving licence is already registered to another delivery partner.']
          : phone
            ? ['PHONE_IN_USE', 'phone', 'This mobile number belongs to another account.']
            : email
              ? ['EMAIL_IN_USE', 'email', 'This email belongs to another account.']
              : null;
    if (clash) {
      throw new ConflictException(problem(clash[0] as string, clash[2] as string, { field: clash[1] }));
    }

    await this.onboardings
      .updateOne(
        { userId: owner._id },
        {
          $set: {
            name: dto.name,
            phone: dto.phone,
            email: dto.email ?? null,
            aadhaarNumber: dto.aadhaarNumber,
            panNumber: dto.panNumber,
            drivingLicenceNumber: dto.drivingLicenceNumber,
            detailsVerifiedAt: new Date(),
            otpRequestId: null,
            otpChannel: null,
          },
        },
      )
      .exec();

    return this.view(userId);
  }

  // ══════════════════════════════════════════════════════════════════
  //  Step 3 — OTP to the mobile or the email
  // ══════════════════════════════════════════════════════════════════

  async sendOtp(userId: string, dto: OnboardingSendOtpDto): Promise<OtpSentView> {
    const owner = await this.requireApplicant(userId);
    await this.assertNotSubmitted(owner._id);

    const draft = await this.onboardings.findOne({ userId: owner._id }).lean().exec();
    if (!draft?.vehicleVerifiedAt || !draft.detailsVerifiedAt || !draft.phone) {
      throw new ConflictException(
        problem('ONBOARDING_STEP_OUT_OF_ORDER', 'Finish your vehicle and personal details first.', {
          step: draft?.vehicleVerifiedAt ? 'details' : 'vehicle',
        }),
      );
    }
    if (dto.channel === 'email' && !draft.email) {
      throw new BadRequestException(
        problem('EMAIL_REQUIRED', 'Add an email address in your details to get the code by email.'),
      );
    }

    const latest = await this.otps
      .findOne({ userId: owner._id, purpose: OtpPurpose.RIDER_ONBOARDING })
      .sort({ createdAt: -1 })
      .select('createdAt')
      .lean<{ createdAt: Date } | null>()
      .exec();
    if (latest?.createdAt) {
      const waitSec = Math.ceil(
        RESEND_COOLDOWN_SECONDS - (Date.now() - latest.createdAt.getTime()) / 1000,
      );
      if (waitSec > 0) {
        throw new HttpException(
          problem('OTP_COOLDOWN', `Please wait ${waitSec} seconds before asking for another code.`, {
            retryAfterSec: waitSec,
          }),
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
    }

    const otp = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const to = dto.channel === 'email' ? (draft.email as string) : draft.phone;
    const sent = await this.otpDelivery.send({
      channel: dto.channel,
      to,
      otp,
      use: 'rider_onboarding',
      ttlMinutes: OTP_TTL_MINUTES,
    });

    const record = await this.otps.create({
      phone: draft.phone,
      purpose: OtpPurpose.RIDER_ONBOARDING,
      userId: owner._id,
      channel: dto.channel,
      email: dto.channel === 'email' ? draft.email : null,
      otpHash: sha256(otp),
      attempts: 0,
      expiresAt: new Date(Date.now() + OTP_TTL_MINUTES * 60_000),
    });

    await this.onboardings
      .updateOne(
        { userId: owner._id },
        { $set: { otpRequestId: record._id, otpChannel: dto.channel } },
      )
      .exec();

    return {
      channel: dto.channel,
      sentTo: maskDestination(dto.channel, to),
      expiresInSec: OTP_TTL_MINUTES * 60,
      resendInSec: RESEND_COOLDOWN_SECONDS,
      ...(sent.devOtp ? { devOtp: sent.devOtp } : {}),
    };
  }

  /**
   * The code comes back → the application is submitted, in one
   * transaction: the partner record, the account's delivery role, and the
   * verified mobile / email on the account.
   */
  async verifyAndSubmit(userId: string, dto: OnboardingVerifyOtpDto): Promise<OnboardingView> {
    const owner = await this.requireApplicant(userId);
    await this.assertNotSubmitted(owner._id);

    const draft = await this.onboardings
      .findOne({ userId: owner._id })
      .select('+aadhaarNumber +panNumber +drivingLicenceNumber')
      .exec();
    if (!draft?.otpRequestId) {
      throw new ConflictException(
        problem('ONBOARDING_STEP_OUT_OF_ORDER', 'Ask for a code first.', { step: 'otp' }),
      );
    }

    const record = await this.otps.findById(draft.otpRequestId).select('+otpHash').exec();
    const invalid = new BadRequestException(
      problem('OTP_INVALID', 'That code has expired. Ask for a new one.'),
    );
    if (
      !record ||
      record.purpose !== OtpPurpose.RIDER_ONBOARDING ||
      !record.userId?.equals(owner._id) ||
      record.consumedAt ||
      record.expiresAt.getTime() < Date.now()
    ) {
      throw invalid;
    }
    if (record.attempts >= MAX_OTP_ATTEMPTS) {
      throw new BadRequestException(
        problem('OTP_LOCKED', 'Too many wrong codes. Ask for a new one.', { attemptsRemaining: 0 }),
      );
    }
    if (sha256(dto.otp) !== record.otpHash) {
      record.attempts += 1;
      await record.save();
      const remaining = Math.max(0, MAX_OTP_ATTEMPTS - record.attempts);
      throw new BadRequestException(
        problem('OTP_INCORRECT', 'That code is not right.', { attemptsRemaining: remaining }),
      );
    }

    const now = new Date();
    const autoActivation = await this.autoActivationEnabled();
    const activationAt = autoActivation
      ? new Date(now.getTime() + randomInt(ACTIVATION_MIN_MS, ACTIVATION_MAX_MS + 1))
      : null;

    const session = await this.connection.startSession();
    let partnerId: Types.ObjectId | null = null;
    try {
      await session.withTransaction(async () => {
        const claimed = await this.otps
          .updateOne(
            { _id: record._id, consumedAt: null },
            { $set: { consumedAt: now, verifiedAt: now } },
            { session },
          )
          .exec();
        if (claimed.modifiedCount === 0) throw invalid;

        const user = await this.users
          .findOne({ _id: owner._id, status: UserStatus.ACTIVE })
          .session(session)
          .exec();
        if (!user) throw new UnauthorizedException();

        const kyc = {
          vehicleType: draft.vehicleType ?? VehicleType.SCOOTER,
          vehicleRegistrationNumber: draft.vehicleNumber ?? null,
          aadhaarNumber: draft.aadhaarNumber,
          panNumber: draft.panNumber,
          drivingLicenceNumber: draft.drivingLicenceNumber,
          kycStatus: KycStatus.SUBMITTED,
          kycSubmittedAt: now,
          kycSlaDueAt: new Date(now.getTime() + ACTIVATION_MAX_MS),
          kycRejectedReason: null,
        };

        // An earlier "apply to deliver" left a bare PENDING record: fill it
        // in rather than refuse the person for having applied twice.
        const existing = await this.partners.findOne({ userId: owner._id }).session(session).exec();
        if (existing) {
          existing.set(kyc);
          await existing.save({ session });
          partnerId = existing._id;
        } else {
          const [created] = await this.partners.create(
            [
              {
                userId: owner._id,
                vendorId: null,
                isOnline: false,
                isAvailable: false,
                status: PartnerStatus.PENDING,
                ...kyc,
              },
            ],
            { session },
          );
          partnerId = created._id;
        }

        user.switchableRoles = [Role.CUSTOMER, Role.DELIVERY];
        user.name = draft.name ?? user.name;
        // The OTP proved this mobile (or email) is the applicant's.
        if (draft.phone && draft.phone !== user.phone && record.channel === 'sms') {
          user.phone = draft.phone;
        }
        if (draft.email && !user.email) user.email = draft.email;
        await user.save({ session });

        draft.otpVerifiedAt = now;
        draft.submittedAt = now;
        draft.partnerId = partnerId;
        draft.activationAt = activationAt;
        draft.activatedAt = null;
        draft.activationCancelledAt = null;
        await draft.save({ session });
      });
    } catch (error) {
      if (isDuplicateKeyError(error)) {
        throw new ConflictException(
          problem(
            'DETAILS_ALREADY_REGISTERED',
            'One of these details was just registered by another account. Check them and try again.',
          ),
        );
      }
      throw error;
    } finally {
      await session.endSession();
    }

    this.logger.log(
      `Delivery partner application submitted by ${userId}` +
        (activationAt ? `, activates at ${activationAt.toISOString()}` : ', awaiting admin review'),
    );
    await this.notifications.notify(userId, NotificationTemplates.kycSubmitted(24));

    return this.view(userId);
  }

  // ══════════════════════════════════════════════════════════════════
  //  Activation — called by RiderActivationSweeperService
  // ══════════════════════════════════════════════════════════════════

  /**
   * Turns on every application whose random time has come. Idempotent:
   * the partner update is conditional on it still being PENDING with KYC
   * SUBMITTED, and the draft is marked either way, so a second run (or a
   * second replica) does nothing.
   *
   * An application an admin already decided is left as the admin left
   * it: verified → just marked activated; rejected or suspended →
   * cancelled.
   */
  async activateDue(now = new Date(), limit = 50): Promise<number> {
    // Re-read every pass: turning automatic activation off in Settings
    // holds back applications already waiting, not just new ones — they
    // stay PENDING for an admin to approve or reject.
    if (!(await this.autoActivationEnabled())) return 0;

    const due = await this.onboardings
      .find({
        submittedAt: { $ne: null },
        activationAt: { $ne: null, $lte: now },
        activatedAt: null,
        activationCancelledAt: null,
      })
      .sort({ activationAt: 1 })
      .limit(limit)
      .lean()
      .exec();

    let activated = 0;
    for (const draft of due) {
      const partner = draft.partnerId
        ? await this.partners.findById(draft.partnerId).select('status kycStatus userId').lean().exec()
        : null;

      const decidedAgainst =
        !partner ||
        partner.status === PartnerStatus.SUSPENDED ||
        partner.kycStatus === KycStatus.REJECTED ||
        partner.kycStatus === KycStatus.NOT_STARTED;
      if (decidedAgainst) {
        await this.onboardings
          .updateOne({ _id: draft._id, activatedAt: null }, { $set: { activationCancelledAt: now } })
          .exec();
        continue;
      }

      const switched = await this.partners
        .updateOne(
          {
            _id: partner._id,
            status: PartnerStatus.PENDING,
            kycStatus: { $in: [KycStatus.SUBMITTED, KycStatus.VERIFIED] },
          },
          {
            $set: {
              status: PartnerStatus.ACTIVE,
              statusReason: null,
              kycStatus: KycStatus.VERIFIED,
              kycVerifiedAt: now,
              kycSlaDueAt: null,
            },
          },
        )
        .exec();

      await this.onboardings
        .updateOne({ _id: draft._id, activatedAt: null }, { $set: { activatedAt: now } })
        .exec();

      if (switched.modifiedCount > 0) {
        activated += 1;
        await this.notifications.notify(
          partner.userId.toString(),
          NotificationTemplates.riderActivated(),
        );
      }
    }
    return activated;
  }

  // ══════════════════════════════════════════════════════════════════
  //  Internals
  // ══════════════════════════════════════════════════════════════════

  private async requireApplicant(userId: string): Promise<UserDocument> {
    const user = await this.users.findById(userId).exec();
    if (!user || user.status !== UserStatus.ACTIVE) throw new UnauthorizedException();
    // A customer applies; a delivery account that switched in is already one.
    if (user.role !== Role.CUSTOMER) {
      throw new ForbiddenException(
        problem('CUSTOMERS_ONLY', 'Switch to your customer account to apply.'),
      );
    }
    return user;
  }

  private async assertNotSubmitted(owner: Types.ObjectId): Promise<void> {
    const [draft, partner] = await Promise.all([
      this.onboardings.findOne({ userId: owner }).select('submittedAt').lean().exec(),
      this.partners.findOne({ userId: owner }).select('kycStatus status').lean().exec(),
    ]);
    const filed =
      !!draft?.submittedAt ||
      (partner && partner.kycStatus !== KycStatus.NOT_STARTED && partner.kycStatus !== KycStatus.REJECTED);
    if (filed) {
      throw new ConflictException(
        problem(
          'RIDER_APPLICATION_EXISTS',
          'Your delivery partner application is already submitted.',
          { status: partner?.status ?? null, kycStatus: partner?.kycStatus ?? null },
        ),
      );
    }
  }

  private async autoActivationEnabled(): Promise<boolean> {
    const row = await this.settings
      .findOne({ key: AUTO_ACTIVATION_SETTING })
      .lean<{ value: unknown } | null>()
      .exec();
    return row?.value !== false;
  }
}

// ══════════════════════════════════════════════════════════════════════
//  Aadhaar — the Verhoeff checksum UIDAI uses for the 12th digit
// ══════════════════════════════════════════════════════════════════════

const VERHOEFF_D = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 2, 3, 4, 0, 6, 7, 8, 9, 5],
  [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
  [3, 4, 0, 1, 2, 8, 9, 5, 6, 7],
  [4, 0, 1, 2, 3, 9, 5, 6, 7, 8],
  [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
  [6, 5, 9, 8, 7, 1, 0, 4, 3, 2],
  [7, 6, 5, 9, 8, 2, 1, 0, 4, 3],
  [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
  [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
];
const VERHOEFF_P = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 5, 7, 6, 2, 8, 3, 0, 9, 4],
  [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
  [8, 9, 1, 6, 0, 4, 3, 5, 2, 7],
  [9, 4, 5, 3, 1, 2, 6, 8, 7, 0],
  [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
  [2, 7, 9, 3, 8, 0, 6, 4, 1, 5],
  [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
];

/** 12 digits, not starting 0/1, and the Verhoeff checksum holds. */
export function isValidAadhaar(value: string): boolean {
  if (!/^[2-9]\d{11}$/.test(value)) return false;
  let c = 0;
  const digits = value.split('').reverse().map(Number);
  for (let i = 0; i < digits.length; i += 1) {
    const row = VERHOEFF_P[i % 8] as number[];
    c = (VERHOEFF_D[c] as number[])[row[digits[i] as number] as number] as number;
  }
  return c === 0;
}

const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');
const iso = (value?: Date | null): string | null => (value ? new Date(value).toISOString() : null);
const isDuplicateKeyError = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && (error as { code?: number }).code === 11000;
