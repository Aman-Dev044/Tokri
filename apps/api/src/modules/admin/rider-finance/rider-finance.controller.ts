import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  UseInterceptors,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiNotFoundResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';

import { Role } from '../../../common/constants/roles.enum';
import { Roles } from '../../../common/decorators/roles.decorator';
import {
  CurrentUser,
  JwtUser,
} from '../../../common/decorators/current-user.decorator';
import { Paginated } from '../../../common/dto/paginated';
import { AuditInterceptor } from '../../../common/interceptors/audit.interceptor';
import {
  AdminCodBalancesQueryDto,
  AdminListRemittancesQueryDto,
  AdminListWithdrawalsQueryDto,
  MarkWithdrawalPaidDto,
  RejectWithReasonDto,
  SettleCodFromWalletDto,
} from '../../delivery/payouts.dto';
import {
  CodBalanceRow,
  RemittanceRow,
  RiderPayoutsService,
  WithdrawalRow,
} from '../../delivery/rider-payouts.service';
import { AuditService } from '../audit/audit.service';

/**
 * ════════════════════════════════════════════════════════════════════════
 *  ADMIN — RIDER PAYOUTS & COD CASH
 * ════════════════════════════════════════════════════════════════════════
 *
 * `@Roles(Role.ADMIN)` on the controller; the two routes that send or
 * net real money — paying a withdrawal and settling COD from a wallet —
 * are SUPER_ADMIN, the same line `POST /admin/settlements/:id/pay` and
 * `POST /admin/riders/:id/wallet/credit` draw. Rejecting gives money
 * BACK to the rider and verifying a deposit only records cash the
 * platform already has, so day-to-day operations can do both.
 *
 * Every decision writes an audit row with the amount and outcome;
 * reading a withdrawal in full — the one place a whole bank account
 * number is returned — writes one too.
 */
@ApiTags('admin/rider-finance')
@ApiBearerAuth()
@Controller('admin')
@Roles(Role.ADMIN)
@UseInterceptors(AuditInterceptor)
export class AdminRiderFinanceController {
  constructor(
    private readonly payouts: RiderPayoutsService,
    private readonly audit: AuditService,
  ) {}

  // ── Withdrawals ────────────────────────────────────────────────────

  @Get('rider-payouts')
  @ApiOperation({
    summary: 'Rider withdrawal requests',
    description:
      'Filter by `status` (requested | paid | rejected | cancelled) and ' +
      '`partnerId`. Account numbers are MASKED here.',
  })
  list(@Query() query: AdminListWithdrawalsQueryDto): Promise<Paginated<WithdrawalRow>> {
    return this.payouts.adminListWithdrawals(query);
  }

  @Get('rider-payouts/:id')
  @ApiOperation({
    summary: 'One withdrawal, with the FULL account number',
    description:
      'The person making the transfer needs the whole number. Every call ' +
      'is audited as `admin.rider_payouts.read`.',
  })
  @ApiNotFoundResponse({ description: 'No such withdrawal.' })
  async findOne(
    @Param('id') id: string,
    @CurrentUser() actor: JwtUser,
  ): Promise<WithdrawalRow> {
    const row = await this.payouts.adminGetWithdrawal(id);
    await this.audit.record({
      action: 'admin.rider_payouts.read',
      entity: 'RiderWithdrawal',
      entityId: id,
      before: null,
      after: { revealed: 'destination.accountNumber' },
      actor,
    });
    return row;
  }

  @Post('rider-payouts/:id/pay')
  @Roles(Role.SUPER_ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Mark a withdrawal paid (SUPER_ADMIN)',
    description:
      'Call AFTER the bank / UPI transfer, with its UTR. The rider is ' +
      'notified. Conditional on `requested`, so a second click is a 409, ' +
      'never a second payout.',
  })
  @ApiConflictResponse({ description: 'WITHDRAWAL_NOT_OPEN.' })
  async pay(
    @Param('id') id: string,
    @Body() dto: MarkWithdrawalPaidDto,
    @CurrentUser() actor: JwtUser,
  ): Promise<WithdrawalRow> {
    const row = await this.payouts.adminPayWithdrawal(id, dto, actor);
    await this.audit.record({
      action: 'admin.rider_payouts.pay',
      entity: 'RiderWithdrawal',
      entityId: id,
      before: { status: 'requested' },
      after: { status: row.status, amountPaise: row.amountPaise, utr: row.utr },
      actor,
    });
    return row;
  }

  @Post('rider-payouts/:id/reject')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Reject a withdrawal — the held amount goes back to the wallet',
    description: 'The reason is shown to the rider verbatim.',
  })
  @ApiConflictResponse({ description: 'WITHDRAWAL_NOT_OPEN.' })
  async reject(
    @Param('id') id: string,
    @Body() dto: RejectWithReasonDto,
    @CurrentUser() actor: JwtUser,
  ): Promise<WithdrawalRow> {
    const row = await this.payouts.adminRejectWithdrawal(id, dto, actor);
    await this.audit.record({
      action: 'admin.rider_payouts.reject',
      entity: 'RiderWithdrawal',
      entityId: id,
      before: { status: 'requested' },
      after: { status: row.status, amountPaise: row.amountPaise, reason: dto.reason },
      actor,
    });
    return row;
  }

  // ── COD cash ───────────────────────────────────────────────────────

  @Get('cod/balances')
  @ApiOperation({
    summary: 'Riders holding COD cash, most first',
    description:
      '`cashInHandPaise` is what each rider owes the platform; ' +
      '`pendingRemittancePaise` is what they have reported depositing.',
  })
  balances(@Query() query: AdminCodBalancesQueryDto): Promise<Paginated<CodBalanceRow>> {
    return this.payouts.adminCodBalances(query);
  }

  @Get('cod/remittances')
  @ApiOperation({ summary: 'COD deposits riders reported, newest first' })
  remittances(
    @Query() query: AdminListRemittancesQueryDto,
  ): Promise<Paginated<RemittanceRow>> {
    return this.payouts.adminListRemittances(query);
  }

  @Post('cod/remittances/:id/verify')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Confirm a deposit — lowers the rider\'s cash in hand',
  })
  @ApiConflictResponse({
    description: 'REMITTANCE_NOT_OPEN or REMITTANCE_EXCEEDS_CASH_IN_HAND.',
  })
  async verify(
    @Param('id') id: string,
    @CurrentUser() actor: JwtUser,
  ): Promise<RemittanceRow> {
    const row = await this.payouts.adminVerifyRemittance(id, actor);
    await this.audit.record({
      action: 'admin.cod.remittance.verify',
      entity: 'CodRemittance',
      entityId: id,
      before: { status: 'submitted' },
      after: { status: row.status, amountPaise: row.amountPaise },
      actor,
    });
    return row;
  }

  @Post('cod/remittances/:id/reject')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reject a deposit that does not match' })
  @ApiConflictResponse({ description: 'REMITTANCE_NOT_OPEN.' })
  async rejectRemittance(
    @Param('id') id: string,
    @Body() dto: RejectWithReasonDto,
    @CurrentUser() actor: JwtUser,
  ): Promise<RemittanceRow> {
    const row = await this.payouts.adminRejectRemittance(id, dto, actor);
    await this.audit.record({
      action: 'admin.cod.remittance.reject',
      entity: 'CodRemittance',
      entityId: id,
      before: { status: 'submitted' },
      after: { status: row.status, amountPaise: row.amountPaise, reason: dto.reason },
      actor,
    });
    return row;
  }

  @Post('cod/riders/:partnerId/settle')
  @Roles(Role.SUPER_ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Net COD cash against the rider\'s wallet (SUPER_ADMIN)',
    description:
      'Takes `amountPaise` from the wallet balance and lowers cash in ' +
      'hand by the same amount, in one transaction. Both must cover it.',
  })
  @ApiConflictResponse({ description: 'INSUFFICIENT_WALLET_BALANCE.' })
  async settle(
    @Param('partnerId') partnerId: string,
    @Body() dto: SettleCodFromWalletDto,
    @CurrentUser() actor: JwtUser,
  ): Promise<{ remittance: RemittanceRow; balancePaise: number; cashInHandPaise: number }> {
    const result = await this.payouts.adminSettleCodFromWallet(partnerId, dto, actor);
    await this.audit.record({
      action: 'admin.cod.settle_from_wallet',
      entity: 'RiderWallet',
      entityId: partnerId,
      before: null,
      after: {
        amountPaise: dto.amountPaise,
        note: dto.note,
        balancePaise: result.balancePaise,
        cashInHandPaise: result.cashInHandPaise,
      },
      actor,
    });
    return result;
  }
}
