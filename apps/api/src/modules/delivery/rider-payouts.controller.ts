import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';

import { Role } from '../../common/constants/roles.enum';
import { Roles } from '../../common/decorators/roles.decorator';
import {
  CurrentUser,
  JwtUser,
} from '../../common/decorators/current-user.decorator';
import { Paginated } from '../../common/dto/paginated';
import { DeliveryService } from './delivery.service';
import {
  ListRemittancesQueryDto,
  ListWithdrawalsQueryDto,
  RequestWithdrawalDto,
  SubmitRemittanceDto,
  UpsertPayoutAccountDto,
} from './payouts.dto';
import {
  CodSummary,
  PayoutAccountView,
  RemittanceRow,
  RiderPayoutsService,
  WithdrawalRow,
  WithdrawalSummary,
} from './rider-payouts.service';

/**
 * ════════════════════════════════════════════════════════════════════════
 *  RIDER — PAYOUTS & COD CASH
 * ════════════════════════════════════════════════════════════════════════
 *
 * `@Roles(Role.DELIVERY)` on the controller. Every route resolves the
 * partner from the verified token — there is no rider id in any path, so
 * a rider can only ever read or move their own money.
 */
@ApiTags('delivery/payouts')
@ApiBearerAuth()
@Controller('delivery')
@Roles(Role.DELIVERY)
@ApiForbiddenResponse({
  description: 'The caller is authenticated but is not a delivery partner.',
})
export class RiderPayoutsController {
  constructor(
    private readonly delivery: DeliveryService,
    private readonly payouts: RiderPayoutsService,
  ) {}

  // ── Payout account ─────────────────────────────────────────────────

  @Get('payout-account')
  @ApiOperation({
    summary: 'The bank account or UPI id withdrawals go to',
    description:
      '`null` until the rider saves one. The account number is returned ' +
      'MASKED (`accountNumberMasked`, last four digits) — never in full.',
  })
  async getAccount(@CurrentUser() user: JwtUser): Promise<PayoutAccountView | null> {
    const partner = await this.delivery.requirePartner(user);
    return this.payouts.getPayoutAccount(partner._id);
  }

  @Put('payout-account')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Save the payout account (replaces it)',
    description:
      '`method: "bank"` needs `accountNumber` (9–18 digits) and `ifsc`; ' +
      '`method: "upi"` needs `upiId`. Switching method clears the other ' +
      'half. A withdrawal already requested keeps the account it was ' +
      'requested to — editing this cannot redirect money in flight.',
  })
  async putAccount(
    @CurrentUser() user: JwtUser,
    @Body() dto: UpsertPayoutAccountDto,
  ): Promise<PayoutAccountView> {
    const partner = await this.delivery.requirePartner(user);
    return this.payouts.upsertPayoutAccount(partner, dto);
  }

  // ── Withdrawals ────────────────────────────────────────────────────

  @Get('wallet/withdrawals/summary')
  @ApiOperation({
    summary: 'What the rider can withdraw now, and why not if they cannot',
    description:
      '`withdrawablePaise` = balance − COD cash in hand. `canWithdraw` ' +
      'and `blockedReason` (KYC_NOT_VERIFIED | RIDER_SUSPENDED | ' +
      'PAYOUT_ACCOUNT_REQUIRED | WITHDRAWAL_PENDING | BELOW_MIN_WITHDRAWAL) ' +
      'let the app explain a disabled button instead of failing on tap.',
  })
  async withdrawalSummary(@CurrentUser() user: JwtUser): Promise<WithdrawalSummary> {
    const partner = await this.delivery.requirePartner(user);
    return this.payouts.withdrawalSummary(partner);
  }

  @Get('wallet/withdrawals')
  @ApiOperation({ summary: 'The rider\'s withdrawal requests, newest first' })
  async listWithdrawals(
    @CurrentUser() user: JwtUser,
    @Query() query: ListWithdrawalsQueryDto,
  ): Promise<Paginated<WithdrawalRow>> {
    const partner = await this.delivery.requirePartner(user);
    return this.payouts.listWithdrawals(partner._id, query);
  }

  @Post('wallet/withdrawals')
  @HttpCode(HttpStatus.CREATED)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Ask to be paid out',
    description:
      'The amount is HELD from the wallet immediately (a `withdrawal` ' +
      'ledger row) and an admin transfers it to the saved account. One ' +
      'open request at a time.',
  })
  @ApiCreatedResponse({ description: 'The withdrawal, status `requested`.' })
  @ApiConflictResponse({
    description:
      'PAYOUT_ACCOUNT_REQUIRED, WITHDRAWAL_PENDING or ' +
      'INSUFFICIENT_WITHDRAWABLE_BALANCE.',
  })
  async requestWithdrawal(
    @CurrentUser() user: JwtUser,
    @Body() dto: RequestWithdrawalDto,
  ): Promise<WithdrawalRow> {
    const partner = await this.delivery.requirePartner(user);
    return this.payouts.requestWithdrawal(user, partner, dto);
  }

  @Post('wallet/withdrawals/:id/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Cancel an open withdrawal — the held amount goes back',
  })
  @ApiNotFoundResponse({ description: 'No such withdrawal, or not this rider\'s.' })
  @ApiConflictResponse({ description: 'WITHDRAWAL_NOT_OPEN.' })
  async cancelWithdrawal(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
  ): Promise<WithdrawalRow> {
    const partner = await this.delivery.requirePartner(user);
    return this.payouts.cancelWithdrawal(user, partner, id);
  }

  // ── COD cash ───────────────────────────────────────────────────────

  @Get('cod')
  @ApiOperation({
    summary: 'COD cash the rider is holding',
    description:
      '`cashInHandPaise` rises on every COD delivery and falls when an ' +
      'admin verifies a deposit or nets it against the wallet. ' +
      '`remittablePaise` is what is left to report.',
  })
  @ApiOkResponse({ description: 'The COD summary.' })
  async codSummary(@CurrentUser() user: JwtUser): Promise<CodSummary> {
    const partner = await this.delivery.requirePartner(user);
    return this.payouts.codSummary(partner);
  }

  @Get('cod/remittances')
  @ApiOperation({ summary: 'Deposits the rider reported, newest first' })
  async listRemittances(
    @CurrentUser() user: JwtUser,
    @Query() query: ListRemittancesQueryDto,
  ): Promise<Paginated<RemittanceRow>> {
    const partner = await this.delivery.requirePartner(user);
    return this.payouts.listRemittances(partner._id, query);
  }

  @Post('cod/remittances')
  @HttpCode(HttpStatus.CREATED)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Report a COD cash deposit',
    description:
      'Creates a `submitted` remittance. Nothing moves until an admin ' +
      'verifies it against the deposit. `reference` (UTR / UPI ref) is ' +
      'required for `upi` and `bank_transfer`; `vendorId` for ' +
      '`store_handover`.',
  })
  @ApiConflictResponse({ description: 'REMITTANCE_EXCEEDS_CASH_IN_HAND.' })
  async submitRemittance(
    @CurrentUser() user: JwtUser,
    @Body() dto: SubmitRemittanceDto,
  ): Promise<RemittanceRow> {
    const partner = await this.delivery.requirePartner(user);
    return this.payouts.submitRemittance(partner, dto);
  }
}
