import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { randomBytes } from 'node:crypto';
import { Connection, Model, Types } from 'mongoose';

import { Role, UserStatus } from '../../common/constants/roles.enum';
import { TERMINAL_STATUSES } from '../../common/constants/order-status.enum';
import { PasswordService } from '../../common/utils/password.service';
import { Address, AddressDocument } from '../../database/schemas/address.schema';
import {
  DeviceToken,
  DeviceTokenDocument,
} from '../../database/schemas/device-token.schema';
import {
  Notification,
  NotificationDocument,
} from '../../database/schemas/notification.schema';
import { Order, OrderDocument } from '../../database/schemas/order.schema';
import { User, UserDocument } from '../../database/schemas/user.schema';
import { Cart, CartDocument } from '../shop/schemas/cart.schema';
import {
  WishlistItem,
  WishlistItemDocument,
} from '../shop/schemas/wishlist-item.schema';
import { AuthService } from './auth.service';
import { DeleteAccountDto, UpdateProfileDto } from './dto/update-profile.dto';
import { isDuplicateKeyError, RegistrationService } from './registration.service';
import {
  RegistrationOtp,
  RegistrationOtpDocument,
} from './schemas/registration-otp.schema';

type Me = Awaited<ReturnType<AuthService['me']>>;

/**
 * A 400, not a 401: every client treats a 401 as "the session expired" and
 * refreshes or signs the user out, which is the wrong response to a typo.
 */
const INCORRECT_PASSWORD = 'Incorrect password';

/**
 * The signed-in user editing — or closing — their own account.
 *
 * Every write is keyed on the id from the verified access token. Nothing
 * in either DTO names a user, a role or a status.
 */
@Injectable()
export class ProfileService {
  constructor(
    @InjectModel(User.name) private readonly users: Model<UserDocument>,
    @InjectModel(RegistrationOtp.name)
    private readonly otps: Model<RegistrationOtpDocument>,
    @InjectModel(Order.name) private readonly orders: Model<OrderDocument>,
    @InjectModel(Address.name) private readonly addresses: Model<AddressDocument>,
    @InjectModel(Cart.name) private readonly carts: Model<CartDocument>,
    @InjectModel(WishlistItem.name)
    private readonly wishlist: Model<WishlistItemDocument>,
    @InjectModel(DeviceToken.name)
    private readonly devices: Model<DeviceTokenDocument>,
    @InjectModel(Notification.name)
    private readonly notifications: Model<NotificationDocument>,
    @InjectConnection() private readonly connection: Connection,
    private readonly auth: AuthService,
    private readonly registration: RegistrationService,
    private readonly passwords: PasswordService,
  ) {}

  async update(userId: string, dto: UpdateProfileDto): Promise<Me> {
    const changesIdentifier = dto.email !== undefined || dto.phoneToken !== undefined;
    if (
      dto.name === undefined &&
      dto.gender === undefined &&
      dto.language === undefined &&
      !changesIdentifier
    ) {
      throw new BadRequestException('Nothing to update');
    }

    if (changesIdentifier) await this.checkPassword(userId, dto.currentPassword);

    // Verified before the transaction: a bad signature should not open one.
    const phoneClaim = dto.phoneToken
      ? await this.registration.decodePhoneToken(dto.phoneToken).catch(() => {
          throw new BadRequestException('Invalid or expired phone verification');
        })
      : null;

    const session = await this.connection.startSession();
    try {
      await session.withTransaction(async () => {
        const patch: Record<string, unknown> = {};
        if (dto.name !== undefined) patch.name = dto.name;
        if (dto.gender !== undefined) patch.gender = dto.gender;
        if (dto.language !== undefined) patch.language = dto.language;
        if (dto.email !== undefined) patch.email = dto.email;

        if (phoneClaim) {
          // Re-read inside the transaction so two requests with the same
          // token cannot both spend it — the same rule as signup.
          const record = await this.otps
            .findById(phoneClaim.requestId)
            .session(session)
            .exec();
          if (
            !record ||
            record.phone !== phoneClaim.phone ||
            !record.verifiedAt ||
            record.consumedAt
          ) {
            throw new BadRequestException('Invalid or expired phone verification');
          }
          patch.phone = record.phone;
          record.consumedAt = new Date();
          await record.save({ session });
        }

        await this.users.updateOne({ _id: userId }, { $set: patch }, { session }).exec();
      });
    } catch (error) {
      if (isDuplicateKeyError(error)) {
        throw new ConflictException('That phone number or email is already in use');
      }
      throw error;
    } finally {
      await session.endSession();
    }

    return this.auth.me(userId);
  }

  /**
   * `DELETE /auth/me` — closes a CUSTOMER account (an app-store
   * requirement for any app that lets people sign up).
   *
   * The user row is ANONYMISED rather than removed: past orders are tax
   * and settlement records that point at it, and a vendor's payout
   * history must still add up after a customer leaves. Name, email and
   * phone are replaced, the password becomes unguessable random bytes,
   * the session is revoked and the account is marked suspended with a
   * `deletedAt`, so it can never sign in again. Personal data that has
   * no accounting value — saved addresses, carts, wishlist, push devices,
   * the notification inbox — is deleted outright.
   *
   * Vendors, riders, staff and admins are refused: closing them touches a
   * store, a wallet or other people's access, which is an admin's call.
   */
  async remove(userId: string, dto: DeleteAccountDto): Promise<{ deleted: true }> {
    const user = await this.users.findById(userId).select('+passwordHash').exec();
    if (!user) throw new UnauthorizedException();

    if (user.role !== Role.CUSTOMER) {
      throw new ForbiddenException(
        'Only customer accounts can be closed from the app. Ask an admin to close this one.',
      );
    }
    if (!(await this.passwords.verify(user.passwordHash, dto.password))) {
      throw new BadRequestException(INCORRECT_PASSWORD);
    }

    const open = await this.orders
      .countDocuments({ customerId: user._id, status: { $nin: TERMINAL_STATUSES } })
      .exec();
    if (open > 0) {
      throw new ConflictException(
        'You have an order in progress. You can close your account once it is delivered or cancelled.',
      );
    }

    const owner = new Types.ObjectId(userId);
    await this.users
      .updateOne(
        { _id: owner },
        {
          $set: {
            name: 'Deleted user',
            // Unique and never a real 10-digit number, so the old number
            // is free to sign up again.
            phone: `deleted-${userId}`,
            passwordHash: await this.passwords.hash(randomBytes(32).toString('hex')),
            status: UserStatus.SUSPENDED,
            deletedAt: new Date(),
            refreshTokenHash: null,
            refreshTokenFamily: null,
            notificationPrefs: null,
          },
          $unset: { email: '' },
        },
      )
      .exec();

    await Promise.all([
      this.addresses.deleteMany({ customerId: owner }).exec(),
      this.carts.deleteMany({ customerId: owner }).exec(),
      this.wishlist.deleteMany({ customerId: owner }).exec(),
      this.devices.deleteMany({ userId: owner }).exec(),
      this.notifications.deleteMany({ userId: owner }).exec(),
    ]);

    return { deleted: true };
  }

  private async checkPassword(userId: string, password: string | undefined): Promise<void> {
    if (!password) {
      throw new BadRequestException('currentPassword is required to change email or phone');
    }
    const user = await this.users.findById(userId).select('+passwordHash').exec();
    if (!user || !(await this.passwords.verify(user.passwordHash, password))) {
      throw new BadRequestException(INCORRECT_PASSWORD);
    }
  }
}
