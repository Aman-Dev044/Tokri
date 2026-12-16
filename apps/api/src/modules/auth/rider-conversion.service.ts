import {
  ConflictException,
  ForbiddenException,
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
} from '../../database/schemas/delivery-partner.schema';
import { User, UserDocument } from '../../database/schemas/user.schema';
import { problem } from '../shop/common/problem';
import { AuthService, TokenPair } from './auth.service';
import { RiderApplicationDto, SwitchRoleDto } from './dto/rider-application.dto';
import { isDuplicateKeyError } from './registration.service';

export interface RiderApplicationView {
  applicationId: string;
  status: PartnerStatus;
  kycStatus: KycStatus;
  /** What the app should do next, so it never has to infer it. */
  next: 'switch_to_delivery_and_submit_kyc';
}

export type SwitchRoleResult = Awaited<ReturnType<AuthService['loginView']>> &
  TokenPair;

/**
 * ════════════════════════════════════════════════════════════════════════
 *  CUSTOMER → DELIVERY PARTNER, on the same account
 * ════════════════════════════════════════════════════════════════════════
 *
 *  1. `POST /auth/me/rider-application { vehicleType }` (as CUSTOMER)
 *     creates a DeliveryPartner for THIS user — status PENDING, KYC
 *     not_started — and marks the account switchable between customer and
 *     delivery. No second account, so no 409 on the customer's own phone.
 *  2. `POST /auth/switch-role { role: 'delivery' }` moves the account into
 *     delivery mode, where the existing KYC routes take the Aadhaar / PAN /
 *     licence numbers, the vehicle RC and insurance, and the front/back
 *     photos.
 *  3. An admin verifies the KYC and approves the partner. Until BOTH have
 *     happened `PATCH /delivery/availability { isOnline: true }` is a 403,
 *     the dispatcher never offers it an order (it already filters on
 *     `status: active` and `kycStatus: verified`), and accepting is a 403.
 *  4. `POST /auth/switch-role { role: 'customer' }` goes back to shopping,
 *     refused while the rider is carrying an order.
 *
 * ── Why the role flips instead of the account holding two ───────────────
 * Every guard, the socket rooms and the JWT strategy read one `role` from
 * the database. Giving an account two roles at once would mean auditing
 * each of those for "which role is this request acting as" — a switch
 * keeps that question answered by the same single field.
 */
@Injectable()
export class RiderConversionService {
  private readonly logger = new Logger(RiderConversionService.name);

  constructor(
    @InjectConnection() private readonly connection: Connection,
    @InjectModel(User.name) private readonly users: Model<UserDocument>,
    @InjectModel(DeliveryPartner.name)
    private readonly partners: Model<DeliveryPartnerDocument>,
    private readonly auth: AuthService,
  ) {}

  async apply(userId: string, dto: RiderApplicationDto): Promise<RiderApplicationView> {
    const owner = new Types.ObjectId(userId);
    const existing = await this.partners
      .findOne({ userId: owner })
      .select('status kycStatus')
      .lean()
      .exec();
    if (existing) {
      throw new ConflictException(
        problem(
          'RIDER_APPLICATION_EXISTS',
          'You have already applied to deliver. Switch to delivery mode to see its status.',
          { applicationId: existing._id.toString(), status: existing.status },
        ),
      );
    }

    const session = await this.connection.startSession();
    let created: DeliveryPartnerDocument | null = null;
    try {
      await session.withTransaction(async () => {
        const user = await this.users
          .findOne({ _id: owner, role: Role.CUSTOMER, status: UserStatus.ACTIVE })
          .session(session)
          .exec();
        if (!user) throw new UnauthorizedException();

        [created] = await this.partners.create(
          [
            {
              userId: owner,
              vendorId: null,
              vehicleType: dto.vehicleType,
              isOnline: false,
              isAvailable: false,
              status: PartnerStatus.PENDING,
            },
          ],
          { session },
        );

        user.switchableRoles = [Role.CUSTOMER, Role.DELIVERY];
        await user.save({ session });
      });
    } catch (error) {
      if (isDuplicateKeyError(error)) {
        throw new ConflictException(
          problem('RIDER_APPLICATION_EXISTS', 'You have already applied to deliver.'),
        );
      }
      throw error;
    } finally {
      await session.endSession();
    }

    const partner = created as DeliveryPartnerDocument | null;
    if (!partner) throw new ConflictException('Application did not complete');
    this.logger.log(`Customer ${userId} applied to deliver (partner ${partner._id.toString()})`);

    return {
      applicationId: partner._id.toString(),
      status: partner.status,
      kycStatus: partner.kycStatus,
      next: 'switch_to_delivery_and_submit_kyc',
    };
  }

  async switchRole(userId: string, dto: SwitchRoleDto): Promise<SwitchRoleResult> {
    const user = await this.users.findById(userId).exec();
    if (!user || user.status !== UserStatus.ACTIVE) throw new UnauthorizedException();

    const allowed = user.switchableRoles ?? [];
    if (!allowed.includes(dto.role) || !allowed.includes(user.role)) {
      throw new ForbiddenException(
        problem(
          'ROLE_NOT_AVAILABLE',
          dto.role === Role.DELIVERY
            ? 'Apply to deliver from your profile first.'
            : 'This account cannot switch to that role.',
          { role: dto.role },
        ),
      );
    }

    const partner = await this.partners.findOne({ userId: user._id }).exec();
    if (!partner) {
      throw new ForbiddenException(
        problem('ROLE_NOT_AVAILABLE', 'Apply to deliver from your profile first.', {
          role: dto.role,
        }),
      );
    }

    if (dto.role !== user.role) {
      if (dto.role === Role.DELIVERY && partner.status === PartnerStatus.SUSPENDED) {
        throw new ForbiddenException(
          problem(
            'RIDER_SUSPENDED',
            'Your delivery profile is suspended. Contact support.',
            { reason: partner.statusReason ?? null },
          ),
        );
      }

      if (dto.role === Role.CUSTOMER) {
        if (partner.activeOrderId) {
          throw new ConflictException(
            problem(
              'ACTIVE_DELIVERY',
              'Finish or hand back the order you are carrying before switching.',
              { orderId: partner.activeOrderId.toString() },
            ),
          );
        }
        // Leaving delivery mode takes the rider out of the dispatch pool.
        partner.isOnline = false;
        partner.isAvailable = false;
        await partner.save();
      }

      user.role = dto.role;
      await user.save();
      this.logger.log(`User ${userId} switched to ${dto.role}`);
    }

    // A fresh pair: the access token's `role` claim is what the apps read
    // to pick a navigator, and it would otherwise say the old role for up
    // to 15 minutes. (The server never trusts that claim either way.)
    const tokens = await this.auth.issueTokens(user);
    return { ...(await this.auth.loginView(user)), ...tokens };
  }
}
