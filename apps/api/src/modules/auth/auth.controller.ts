import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Patch,
  Post,
  Put,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Throttle } from '@nestjs/throttler';
import { authThrottle } from '../../config/throttle';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { isIP } from 'node:net';
import { Request, Response } from 'express';
import { AuthService } from './auth.service';
import { RegistrationService } from './registration.service';
import { ProfileService } from './profile.service';
import { DeleteAccountDto, UpdateProfileDto } from './dto/update-profile.dto';
import { LoginDto } from './dto/login.dto';
import { RegisterDto, RequestOtpDto, VerifyOtpDto } from './dto/register.dto';
import { ApplyVendorDto } from './dto/apply-vendor.dto';
import { ApplyRiderDto } from './dto/apply-rider.dto';
import { ForgotPasswordRequestDto, ResetPasswordDto } from './dto/password-reset.dto';
import { RiderApplicationDto, SwitchRoleDto } from './dto/rider-application.dto';
import { PasswordResetService } from './password-reset.service';
import { RiderConversionService } from './rider-conversion.service';
import { AccountSecurityService } from './account-security.service';
import {
  ChangePasswordDto,
  ImageUploadDto,
  LoginOtpRequestDto,
  LoginOtpVerifyDto,
  SetAvatarDto,
} from './dto/account-security.dto';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/constants/roles.enum';
import {
  CurrentUser,
  JwtUser,
} from '../../common/decorators/current-user.decorator';

/**
 * The refresh-cookie name comes from REFRESH_COOKIE_NAME, not a literal,
 * so renaming the product is an env change. It is also namespaced per
 * brand on purpose: two deployments sharing a parent domain would
 * otherwise overwrite each other's session cookie.
 */
const cookieName = (config: ConfigService) =>
  config.getOrThrow<string>('brand.refreshCookieName');

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly registration: RegistrationService,
    private readonly profile: ProfileService,
    private readonly passwordReset: PasswordResetService,
    private readonly riderConversion: RiderConversionService,
    private readonly security: AccountSecurityService,
    private readonly config: ConfigService,
  ) {}

  /**
   * The refresh token lives in an httpOnly cookie, never in localStorage.
   * JavaScript cannot read it, so an XSS payload cannot exfiltrate it.
   * The access token is returned in the body and held in memory only.
   */
  private setRefreshCookie(res: Response, token: string) {
    const domain = this.config.getOrThrow<string>('cookie.domain');

    res.cookie(cookieName(this.config), token, {
      httpOnly: true,
      secure: this.config.getOrThrow<boolean>('cookie.secure'),
      sameSite: 'strict',
      // Omit Domain for localhost. `Domain=localhost` is accepted by curl
      // but is a hostname with no dot, which browsers treat inconsistently;
      // a rejected cookie looks exactly like a failed login. Omitting the
      // attribute yields a host-only cookie, which is both stricter and
      // what every browser handles the same way.
      // The same holds for a bare IP: some browsers reject a Domain
      // attribute naming an IP, and host-only is what an IP needs anyway.
      ...(domain === 'localhost' || isIP(domain) ? {} : { domain }),
      path: '/',
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });
  }

  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  // The ONE throttle on this controller that is an operations knob rather
  // than a fixed security decision, so it is the one that reads the
  // environment (THROTTLE_AUTH_LIMIT). See `src/config/throttle.ts` for
  // why it has to be a function and not a number.
  @Throttle({ default: authThrottle() })
  @ApiOperation({ summary: 'Sign in with email or phone' })
  async login(
    @Body() dto: LoginDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { refreshToken, ...rest } = await this.auth.login(dto);
    this.setRefreshCookie(res, refreshToken);
    return rest;
  }

  // ── OTP sign-in ────────────────────────────────────────────────────

  @Public()
  @Post('login/otp/request')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Sign in with a code — step 1: send it',
    description:
      '`identifier` = the mobile or email the account signs in with. The code ' +
      'goes by SMS (mobile) or email; `channel: "email"` with a mobile sends ' +
      'to that account\'s email. Same answer whether or not an account exists ' +
      '(`sentTo` is null when none matched). One code a minute.',
  })
  requestLoginOtp(@Body() dto: LoginOtpRequestDto) {
    return this.security.requestLoginOtp(dto);
  }

  @Public()
  @Post('login/otp/verify')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Sign in with a code — step 2: verify it',
    description:
      'Returns exactly what `POST /auth/login` returns and sets the refresh ' +
      'cookie. Three wrong codes lock the request (`OTP_LOCKED`).',
  })
  async verifyLoginOtp(
    @Body() dto: LoginOtpVerifyDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { refreshToken, ...rest } = await this.security.verifyLoginOtp(dto);
    this.setRefreshCookie(res, refreshToken);
    return rest;
  }

  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({ summary: 'Rotate the refresh token' })
  async refresh(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const token = req.cookies?.[cookieName(this.config)];
    if (!token) throw new UnauthorizedException('No refresh token');

    const { accessToken, refreshToken } = await this.auth.refresh(token);
    this.setRefreshCookie(res, refreshToken);
    return { accessToken };
  }

  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Revoke the session' })
  async logout(
    @CurrentUser('sub') userId: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.auth.logout(userId);
    res.clearCookie(cookieName(this.config), { path: '/' });
  }

  // ── Password and profile photo ─────────────────────────────────────

  @Post('me/password')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Change your password',
    description:
      'Needs the current password. Every other device is signed out; this ' +
      'one receives a new `accessToken` (and refresh cookie).',
  })
  async changePassword(
    @CurrentUser('sub') userId: string,
    @Body() dto: ChangePasswordDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { refreshToken, ...rest } = await this.security.changePassword(userId, dto);
    this.setRefreshCookie(res, refreshToken);
    return rest;
  }

  @Post('me/avatar/upload-url')
  @HttpCode(HttpStatus.CREATED)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Presigned S3 upload for your profile photo',
    description:
      'PUT the file to `uploadUrl` with the returned headers, then send ' +
      '`publicUrl` to `PUT /auth/me/avatar`. 503 while storage is not configured.',
  })
  presignAvatar(@CurrentUser('sub') userId: string, @Body() dto: ImageUploadDto) {
    return this.security.presignAvatar(userId, dto);
  }

  @Put('me/avatar')
  @ApiOperation({
    summary: 'Set (or remove, with null) your profile photo',
    description: 'Only a URL from your own avatar upload is accepted. Returns GET /auth/me.',
  })
  setAvatar(@CurrentUser('sub') userId: string, @Body() dto: SetAvatarDto) {
    return this.security.setAvatar(userId, dto);
  }

  @Get('me')
  @ApiOperation({ summary: 'Current authenticated user' })
  me(@CurrentUser() user: JwtUser) {
    return this.auth.me(user.sub);
  }

  // Changing a sign-in identifier checks the current password, so this is
  // throttled like the other routes that verify one.
  @Patch('me')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Edit your own profile',
    description:
      'Name changes freely. Changing email, or phone (via phoneToken from ' +
      'register/request-otp → verify-otp for the new number), needs currentPassword. ' +
      'Returns the same shape as GET /auth/me.',
  })
  updateMe(@CurrentUser() user: JwtUser, @Body() dto: UpdateProfileDto) {
    return this.profile.update(user.sub, dto);
  }

  // Vendors, riders, staff and admins are closed by an admin — see
  // ProfileService.remove, which refuses them a second time. (Comments sit
  // ABOVE the decorator run: `docs:api` reads a route's roles from the
  // contiguous `@…` lines around its verb.)
  @Delete('me')
  @Roles(Role.CUSTOMER)
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Close your customer account',
    description:
      'Customers only, password required, refused while an order is in progress. ' +
      'Addresses, cart, wishlist, devices and notifications are deleted; past orders are kept, anonymised.',
  })
  async deleteMe(
    @CurrentUser() user: JwtUser,
    @Body() dto: DeleteAccountDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.profile.remove(user.sub, dto);
    res.clearCookie(cookieName(this.config), { path: '/' });
    return result;
  }

  // ═══════════════════════════════════════════════════════════════
  //  FORGOT PASSWORD — see PasswordResetService (no enumeration, the
  //  code goes to the account's phone, a reset signs every device out).
  // ═══════════════════════════════════════════════════════════════

  @Public()
  @Post('forgot-password/request-otp')
  @HttpCode(HttpStatus.OK)
  // As hard as signup's request-otp: both send an SMS.
  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Forgot password — send a 6-digit code to the account phone',
    description:
      'identifier is the email or phone the account signs in with. The answer is the same ' +
      'whether or not an account exists. devOtp is returned outside production only.',
  })
  forgotPasswordRequest(@Body() dto: ForgotPasswordRequestDto) {
    return this.passwordReset.requestOtp(dto);
  }

  @Public()
  @Post('forgot-password/reset')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Forgot password — set a new password with the code',
    description:
      'Three wrong codes lock the request. Success signs out every device; sign in again with the new password.',
  })
  forgotPasswordReset(@Body() dto: ResetPasswordDto) {
    return this.passwordReset.reset(dto);
  }

  // ═══════════════════════════════════════════════════════════════
  //  CUSTOMER ⇄ DELIVERY on one account — see RiderConversionService.
  // ═══════════════════════════════════════════════════════════════

  @Post('me/rider-application')
  @Roles(Role.CUSTOMER)
  @HttpCode(HttpStatus.CREATED)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Apply to deliver from your customer account',
    description:
      'Creates a pending delivery profile on THIS account. Next: switch-role to delivery, ' +
      'submit KYC + vehicle + front/back photos under /delivery/profile/kyc, then wait for an admin. ' +
      'Going online stays 403 until the profile is approved and the KYC verified.',
  })
  applyToDeliver(@CurrentUser() user: JwtUser, @Body() dto: RiderApplicationDto) {
    return this.riderConversion.apply(user.sub, dto);
  }

  @Post('switch-role')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Switch this account between customer and delivery mode',
    description:
      'Only for an account listed with both roles in GET /auth/me `roles`. Returns a fresh ' +
      'session (same shape as login) — reconnect the socket with the new access token. ' +
      'Switching to customer is refused while carrying an order.',
  })
  async switchRole(
    @CurrentUser() user: JwtUser,
    @Body() dto: SwitchRoleDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { refreshToken, ...rest } = await this.riderConversion.switchRole(user.sub, dto);
    this.setRefreshCookie(res, refreshToken);
    return rest;
  }

  // ═══════════════════════════════════════════════════════════════
  //  SIGNUP
  //
  //  Three independent flows — see RegistrationService for the full
  //  design rationale (no user enumeration, single-use registration
  //  token, why vendor/rider applications start PENDING).
  //
  //  There is deliberately NO admin/super-admin self-signup route.
  //  Nothing here ever reads a `role` off a request body — every DTO
  //  hardcodes the role it creates, and `ValidationPipe`'s
  //  `forbidNonWhitelisted: true` turns any attempt to smuggle one in
  //  (`{ role: 'admin' }`) into a 400.
  // ═══════════════════════════════════════════════════════════════

  @Public()
  @Post('register/request-otp')
  @HttpCode(HttpStatus.OK)
  // The hardest-throttled route in the API: this is the one an attacker
  // would use to spam SMS costs or brute-force-probe phone numbers.
  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  @ApiOperation({ summary: 'Request a 6-digit OTP to verify a phone number for signup' })
  requestOtp(@Body() dto: RequestOtpDto) {
    return this.registration.requestOtp(dto);
  }

  @Public()
  @Post('register/verify-otp')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({ summary: 'Verify the OTP and receive a short-lived registrationToken' })
  verifyOtp(@Body() dto: VerifyOtpDto) {
    return this.registration.verifyOtp(dto);
  }

  @Public()
  @Post('register')
  @HttpCode(HttpStatus.CREATED)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({ summary: 'Complete customer signup with a verified registrationToken' })
  async register(
    @Body() dto: RegisterDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { refreshToken, ...rest } = await this.registration.register(dto);
    this.setRefreshCookie(res, refreshToken);
    return rest;
  }

  @Public()
  @Post('apply/vendor')
  @HttpCode(HttpStatus.CREATED)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiOperation({ summary: 'Apply to become a vendor (pending admin approval)' })
  applyVendor(@Body() dto: ApplyVendorDto) {
    return this.registration.applyVendor(dto);
  }

  @Public()
  @Post('apply/rider')
  @HttpCode(HttpStatus.CREATED)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiOperation({ summary: 'Apply to become a platform-pool delivery rider (pending admin approval)' })
  applyRider(@Body() dto: ApplyRiderDto) {
    return this.registration.applyRider(dto);
  }
}
