import { Body, Controller, Get, HttpCode, HttpStatus, Post, Put } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';

import { Role } from '../../common/constants/roles.enum';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import {
  OnboardingDetailsDto,
  OnboardingSendOtpDto,
  OnboardingVehicleDto,
  OnboardingVerifyOtpDto,
} from './dto/rider-onboarding.dto';
import {
  OnboardingView,
  OtpSentView,
  RiderOnboardingService,
} from './rider-onboarding.service';

/**
 * ════════════════════════════════════════════════════════════════════════
 *  BECOME A DELIVERY PARTNER — the customer's step-by-step application
 * ════════════════════════════════════════════════════════════════════════
 *
 *   GET  /auth/me/rider-onboarding           where the customer is, prefilled
 *   PUT  /auth/me/rider-onboarding/vehicle   1. vehicle type + number
 *   PUT  /auth/me/rider-onboarding/details   2. name, mobile, email?, Aadhaar, PAN, DL
 *   POST /auth/me/rider-onboarding/otp       3. code by SMS or email
 *   POST /auth/me/rider-onboarding/verify    4. code back → submitted
 *
 * CUSTOMER only. After submission the partner activates by itself at a
 * random time within 24 hours (unless an admin rejects first, or turned
 * automatic activation off), and `POST /auth/switch-role` takes the
 * account into delivery mode.
 */
@ApiTags('auth/rider-onboarding')
@ApiBearerAuth()
@Controller('auth/me/rider-onboarding')
@Roles(Role.CUSTOMER)
export class RiderOnboardingController {
  constructor(private readonly onboarding: RiderOnboardingService) {}

  @Get()
  @ApiOperation({
    summary: 'Where the application stands (and the form prefilled)',
    description:
      '`step` is `vehicle` → `details` → `otp` → `submitted` → `active`. ' +
      'Identity numbers come back masked. `application.activeBy` is the ' +
      'latest moment the partner will be activated (submission + 24 h).',
  })
  view(@CurrentUser('sub') userId: string): Promise<OnboardingView> {
    return this.onboarding.view(userId);
  }

  @Put('vehicle')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Step 1 — vehicle type and registration number',
    description:
      'The number is checked for a valid Indian format (state code + series, ' +
      'or a BH plate) and that no other rider has it. Not needed for a bicycle.',
  })
  @ApiConflictResponse({ description: 'VEHICLE_ALREADY_REGISTERED or RIDER_APPLICATION_EXISTS.' })
  vehicle(
    @CurrentUser('sub') userId: string,
    @Body() dto: OnboardingVehicleDto,
  ): Promise<OnboardingView> {
    return this.onboarding.saveVehicle(userId, dto);
  }

  @Put('details')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Step 2 — name, mobile, optional email, Aadhaar, PAN, driving licence',
    description:
      'Aadhaar is checked with its Verhoeff checksum, PAN must be an ' +
      'individual PAN, the licence must start with a state code, and none ' +
      'of them (nor the mobile / email) may belong to someone else.',
  })
  @ApiConflictResponse({
    description:
      'AADHAAR_ALREADY_REGISTERED, PAN_ALREADY_REGISTERED, LICENCE_ALREADY_REGISTERED, PHONE_IN_USE, EMAIL_IN_USE or ONBOARDING_STEP_OUT_OF_ORDER.',
  })
  details(
    @CurrentUser('sub') userId: string,
    @Body() dto: OnboardingDetailsDto,
  ): Promise<OnboardingView> {
    return this.onboarding.saveDetails(userId, dto);
  }

  @Post('otp')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Step 3 — send the code by SMS or by email',
    description:
      '`channel: "email"` needs an email in step 2. One code a minute (429 ' +
      '`OTP_COOLDOWN`). 503 `OTP_DELIVERY_UNAVAILABLE` when that channel cannot ' +
      'send right now — offer the other one. `devOtp` only on test servers.',
  })
  sendOtp(
    @CurrentUser('sub') userId: string,
    @Body() dto: OnboardingSendOtpDto,
  ): Promise<OtpSentView> {
    return this.onboarding.sendOtp(userId, dto);
  }

  @Post('verify')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Step 4 — verify the code and submit the application',
    description:
      'Three wrong codes lock it (`OTP_LOCKED`; ask for a new one). On ' +
      'success the application is submitted and `step` becomes `submitted`; ' +
      'the partner is activated within 24 hours.',
  })
  verify(
    @CurrentUser('sub') userId: string,
    @Body() dto: OnboardingVerifyOtpDto,
  ): Promise<OnboardingView> {
    return this.onboarding.verifyAndSubmit(userId, dto);
  }
}
