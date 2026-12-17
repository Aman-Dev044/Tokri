import {
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { randomUUID, createHash } from 'node:crypto';
import { User, UserDocument } from '../../database/schemas/user.schema';
import { Role, UserStatus } from '../../common/constants/roles.enum';
import { Vendor, VendorDocument, VendorStatus } from '../../database/schemas/vendor.schema';
import {
  DeliveryPartner,
  DeliveryPartnerDocument,
  KycStatus,
  PartnerStatus,
} from '../../database/schemas/delivery-partner.schema';
import { PasswordService } from '../../common/utils/password.service';
import { LoginDto } from './dto/login.dto';
import { problem } from '../shop/common/problem';

/**
 * The machine-readable reason a correct password still did not sign in.
 * Only ever sent AFTER the password checked out, so it tells the account
 * holder something about their own account and nobody else anything.
 */
const INACTIVE_CODE: Readonly<Record<string, string>> = {
  [UserStatus.PENDING]: 'ACCOUNT_PENDING',
  [UserStatus.SUSPENDED]: 'ACCOUNT_SUSPENDED',
};

const INACTIVE_DETAIL: Readonly<Record<string, string>> = {
  [UserStatus.PENDING]:
    'Account is pending — your application is waiting for admin approval',
  [UserStatus.SUSPENDED]: 'Account is suspended — contact support',
};

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    @InjectModel(User.name) private readonly users: Model<UserDocument>,
    @InjectModel(Vendor.name) private readonly vendors: Model<VendorDocument>,
    @InjectModel(DeliveryPartner.name)
    private readonly partners: Model<DeliveryPartnerDocument>,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly passwords: PasswordService,
  ) {}

  private sha256(value: string) {
    return createHash('sha256').update(value).digest('hex');
  }

  async login(dto: LoginDto) {
    const isEmail = dto.identifier.includes('@');
    const user = await this.users
      .findOne(
        isEmail ? { email: dto.identifier } : { phone: dto.identifier },
      )
      .select('+passwordHash');

    // One generic message for "no such user" AND "wrong password".
    // Distinguishing them turns the login form into a user enumeration
    // oracle: an attacker learns which emails are registered.
    const invalid = new UnauthorizedException('Invalid credentials');

    if (!user) {
      // Spend comparable time even when the user does not exist, so
      // response timing does not reveal account existence either.
      await this.passwords.hash(dto.password);
      throw invalid;
    }

    const ok = await this.passwords.verify(user.passwordHash, dto.password);
    if (!ok) throw invalid;

    return this.completeLogin(user);
  }

  /**
   * Everything after the credential check, shared by password and OTP
   * sign-in so both apply the same account rules: status, then a staff
   * member's store, then tokens.
   */
  async completeLogin(user: UserDocument) {
    if (user.status !== UserStatus.ACTIVE) {
      throw new UnauthorizedException(
        problem(
          INACTIVE_CODE[user.status] ?? 'ACCOUNT_INACTIVE',
          INACTIVE_DETAIL[user.status] ?? `Account is ${user.status}`,
          { status: user.status, role: user.role },
        ),
      );
    }

    // The same rule JwtStrategy applies per request, refused up front so a
    // store's staff are not handed a session that fails on its first call.
    if (user.role === Role.STAFF) {
      const store = user.vendorId
        ? await this.vendors.findById(user.vendorId).select('status').lean()
        : null;
      if (!store || store.status !== VendorStatus.APPROVED) {
        throw new UnauthorizedException(
          problem('STORE_NOT_ACTIVE', 'This store is not active'),
        );
      }
    }

    const tokens = await this.issueTokens(user);

    user.lastLoginAt = new Date();
    await user.save();

    return { ...this.loginView(user), ...tokens };
  }

  /** The `user` block of a sign-in response (login, switch-role). */
  loginView(user: UserDocument) {
    return {
      user: {
        id: user._id.toString(),
        name: user.name,
        email: user.email,
        phone: user.phone,
        role: user.role,
        status: user.status,
        // Included so the login response matches GET /auth/me. Omitting it
        // left a vendor client without its tenant id until a second call.
        vendorId: user.vendorId?.toString() ?? null,
        roles: rolesOf(user),
        avatarUrl: user.avatarUrl ?? null,
      },
    };
  }

  /**
   * Issues an access/refresh pair and starts (or continues) a token family.
   * The refresh token is stored only as a SHA-256 hash, so a database leak
   * does not hand an attacker usable session tokens.
   *
   * Public (not `private`) so `RegistrationService` can log a brand-new
   * account straight in after signup, without duplicating the token
   * machinery or the refresh-token-family bookkeeping.
   */
  async issueTokens(
    user: UserDocument,
    // Explicitly `string`: an inferred default from randomUUID() narrows the
    // parameter to a UUID template-literal type, which a family id read back
    // off a decoded token cannot satisfy.
    family: string = randomUUID(),
  ): Promise<TokenPair> {
    const jti = randomUUID();

    const accessToken = await this.jwt.signAsync(
      {
        sub: user._id.toString(),
        role: user.role,
        vendorId: user.vendorId?.toString(),
        jti,
      },
      {
        secret: this.config.getOrThrow<string>('jwt.accessSecret'),
        expiresIn: this.config.getOrThrow<string>('jwt.accessTtl'),
      },
    );

    const refreshToken = await this.jwt.signAsync(
      { sub: user._id.toString(), family, jti },
      {
        secret: this.config.getOrThrow<string>('jwt.refreshSecret'),
        expiresIn: this.config.getOrThrow<string>('jwt.refreshTtl'),
      },
    );

    await this.users.updateOne(
      { _id: user._id },
      {
        refreshTokenFamily: family,
        refreshTokenHash: this.sha256(refreshToken),
      },
    );

    return { accessToken, refreshToken };
  }

  /**
   * Refresh rotation WITH REUSE DETECTION.
   *
   * Each refresh mints a new token and invalidates the previous one. If a
   * token that has already been used is presented, the whole family is
   * revoked and everyone — legitimate user and thief alike — is logged
   * out. That is what makes a stolen refresh token useless: the thief's
   * first use locks the account, and the real user notices immediately.
   */
  async refresh(token: string) {
    let payload: { sub: string; family: string };
    try {
      payload = await this.jwt.verifyAsync(token, {
        secret: this.config.getOrThrow<string>('jwt.refreshSecret'),
      });
    } catch {
      throw new UnauthorizedException('Invalid refresh token');
    }

    const user = await this.users
      .findById(payload.sub)
      .select('+refreshTokenHash +refreshTokenFamily');

    if (!user) throw new UnauthorizedException('Invalid refresh token');

    const presented = this.sha256(token);

    if (user.refreshTokenHash !== presented) {
      // Replay detected — revoke the entire family.
      this.logger.warn(
        `Refresh token reuse detected for user ${user._id.toString()}. Family revoked.`,
      );
      await this.users.updateOne(
        { _id: user._id },
        { refreshTokenHash: null, refreshTokenFamily: null },
      );
      throw new UnauthorizedException('Session revoked — please sign in again');
    }

    if (user.status !== UserStatus.ACTIVE) {
      throw new UnauthorizedException(`Account is ${user.status}`);
    }

    return this.issueTokens(user, payload.family);
  }

  async logout(userId: string) {
    await this.users.updateOne(
      { _id: userId },
      { refreshTokenHash: null, refreshTokenFamily: null },
    );
  }

  async me(userId: string) {
    const user = await this.users.findById(userId).lean();
    if (!user) throw new UnauthorizedException();
    return {
      id: user._id.toString(),
      name: user.name,
      email: user.email,
      phone: user.phone,
      role: user.role,
      status: user.status,
      vendorId: user.vendorId?.toString() ?? null,
      gender: user.gender ?? null,
      language: user.language ?? 'en',
      avatarUrl: user.avatarUrl ?? null,
      roles: rolesOf(user),
      riderApplication: await this.riderApplication(user),
    };
  }

  /**
   * The delivery side of a customer who applied to deliver, so the
   * profile screen can route "Switch to delivery" without guessing:
   * `null` → show "Apply to deliver"; `canGoOnline: false` → show the
   * KYC / approval state; `true` → let them switch and go online.
   *
   * Also filled for a plain DELIVERY account, which is the same question
   * asked from the other side.
   */
  private async riderApplication(user: {
    _id: unknown;
    role: Role;
    switchableRoles?: Role[] | null;
  }) {
    if (user.role !== Role.DELIVERY && !(user.switchableRoles ?? []).length) {
      return null;
    }
    const partner = await this.partners
      .findOne({ userId: user._id })
      .select('status statusReason kycStatus kycRejectedReason')
      .lean()
      .exec();
    if (!partner) return null;
    return {
      partnerId: partner._id.toString(),
      status: partner.status,
      statusReason: partner.statusReason ?? null,
      kycStatus: partner.kycStatus,
      kycRejectedReason: partner.kycRejectedReason ?? null,
      canGoOnline:
        partner.status === PartnerStatus.ACTIVE &&
        partner.kycStatus === KycStatus.VERIFIED,
    };
  }
}

/** Every role the account can act as; just `[role]` for almost everyone. */
function rolesOf(user: { role: Role; switchableRoles?: Role[] | null }): Role[] {
  const roles = user.switchableRoles ?? [];
  return roles.length ? [...roles] : [user.role];
}
