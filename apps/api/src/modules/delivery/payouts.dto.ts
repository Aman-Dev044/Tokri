import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsMongoId,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  Min,
  ValidateIf,
} from 'class-validator';

import { PaginationQueryDto } from '../../common/dto/pagination-query.dto';
import { PayoutMethod } from '../../database/schemas/rider-payout-account.schema';
import {
  RemittanceMode,
  RemittanceStatus,
} from '../../database/schemas/cod-remittance.schema';
import { WithdrawalStatus } from '../../database/schemas/rider-withdrawal.schema';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/** Indian bank IFSC: 4 letters, a zero, 6 alphanumerics. */
const IFSC = /^[A-Z]{4}0[A-Z0-9]{6}$/;
/** A VPA: `name@handle`. Deliberately loose on the handle — banks add new ones. */
const UPI_ID = /^[a-z0-9._-]{2,256}@[a-z][a-z0-9.-]{1,64}$/;

/**
 * `PUT /delivery/payout-account` — replaces the rider's payout account.
 *
 * `method` decides which half is required: BANK needs the account number
 * and IFSC, UPI needs the VPA. The other half is ignored and cleared, so
 * a rider who switches from bank to UPI does not leave a stale account
 * number that a later withdrawal could be sent to.
 */
export class UpsertPayoutAccountDto {
  @ApiProperty({ enum: PayoutMethod, example: PayoutMethod.BANK })
  @IsEnum(PayoutMethod)
  method: PayoutMethod;

  @ApiProperty({ description: 'As printed on the passbook / UPI app.', example: 'Ravi Kumar' })
  @Transform(trim)
  @IsString()
  @Length(2, 80)
  accountHolderName: string;

  @ApiPropertyOptional({ description: 'BANK only. 9–18 digits.', example: '50100123456789' })
  @ValidateIf((dto: UpsertPayoutAccountDto) => dto.method === PayoutMethod.BANK)
  @Transform(({ value }) => (typeof value === 'string' ? value.replace(/\s/g, '') : value))
  @IsString()
  @Matches(/^\d{9,18}$/, { message: 'accountNumber must be 9 to 18 digits' })
  accountNumber?: string;

  @ApiPropertyOptional({ description: 'BANK only.', example: 'HDFC0001234' })
  @ValidateIf((dto: UpsertPayoutAccountDto) => dto.method === PayoutMethod.BANK)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value))
  @IsString()
  @Matches(IFSC, { message: 'ifsc must look like HDFC0001234' })
  ifsc?: string;

  @ApiPropertyOptional({ description: 'BANK only, optional.', example: 'HDFC Bank' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(2, 80)
  bankName?: string;

  @ApiPropertyOptional({ description: 'UPI only.', example: 'ravi@okhdfcbank' })
  @ValidateIf((dto: UpsertPayoutAccountDto) => dto.method === PayoutMethod.UPI)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  @IsString()
  @Matches(UPI_ID, { message: 'upiId must look like name@bank' })
  upiId?: string;
}

/** `POST /delivery/wallet/withdrawals` — `{ amountPaise }`. */
export class RequestWithdrawalDto {
  @ApiProperty({
    description:
      'INTEGER PAISE. At least the platform minimum (`minWithdrawalPaise` on ' +
      '`GET /delivery/wallet/withdrawals/summary`), at most ₹50,000 per request.',
    example: 50_000,
  })
  @Type(() => Number)
  @IsInt()
  @Min(100)
  @Max(5_000_000)
  amountPaise: number;
}

export class ListWithdrawalsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: WithdrawalStatus })
  @IsOptional()
  @IsEnum(WithdrawalStatus)
  status?: WithdrawalStatus;
}

/** `POST /delivery/cod/remittances` — the rider says they paid cash in. */
export class SubmitRemittanceDto {
  @ApiProperty({ description: 'INTEGER PAISE.', example: 125_000 })
  @Type(() => Number)
  @IsInt()
  @Min(100)
  @Max(10_000_000)
  amountPaise: number;

  @ApiProperty({ enum: RemittanceMode, example: RemittanceMode.UPI })
  @IsEnum(RemittanceMode)
  mode: RemittanceMode;

  @ApiPropertyOptional({
    description:
      'UTR / UPI reference / deposit-slip number. Required for every mode ' +
      'except `cash_deposit` and `store_handover`.',
    example: '412345678901',
  })
  @ValidateIf(
    (dto: SubmitRemittanceDto) =>
      dto.mode === RemittanceMode.UPI || dto.mode === RemittanceMode.BANK_TRANSFER || dto.reference !== undefined,
  )
  @Transform(trim)
  @IsString()
  @Length(4, 64)
  reference?: string;

  @ApiPropertyOptional({ description: 'STORE_HANDOVER only: the store that took the cash.' })
  @ValidateIf((dto: SubmitRemittanceDto) => dto.mode === RemittanceMode.STORE_HANDOVER)
  @IsMongoId()
  vendorId?: string;

  @ApiPropertyOptional({ example: 'Deposited at the Kothrud hub' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(1, 300)
  note?: string;
}

export class ListRemittancesQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: RemittanceStatus })
  @IsOptional()
  @IsEnum(RemittanceStatus)
  status?: RemittanceStatus;
}

// ── Admin ────────────────────────────────────────────────────────────

export class AdminListWithdrawalsQueryDto extends ListWithdrawalsQueryDto {
  @ApiPropertyOptional({ description: 'One rider (DeliveryPartner id).' })
  @IsOptional()
  @IsMongoId()
  partnerId?: string;
}

/** `POST /admin/rider-payouts/:id/pay` — the money has been sent. */
export class MarkWithdrawalPaidDto {
  @ApiProperty({ description: 'Bank UTR / UPI reference of the transfer.', example: 'HDFCN52026121612345' })
  @Transform(trim)
  @IsString()
  @Length(6, 40)
  @Matches(/^[A-Za-z0-9-]+$/, { message: 'utr may contain letters, digits and dashes only' })
  utr: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(1, 300)
  note?: string;
}

/** A refusal, shown to the rider verbatim — so it is mandatory. */
export class RejectWithReasonDto {
  @ApiProperty({ example: 'Bank account name does not match KYC' })
  @Transform(trim)
  @IsString()
  @Length(4, 300)
  reason: string;
}

export class AdminListRemittancesQueryDto extends ListRemittancesQueryDto {
  @ApiPropertyOptional({ description: 'One rider (DeliveryPartner id).' })
  @IsOptional()
  @IsMongoId()
  partnerId?: string;
}

export class AdminCodBalancesQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    description: 'Only riders holding at least this much cash, INTEGER PAISE.',
    example: 1,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  minCashPaise?: number;
}

/** `POST /admin/cod/riders/:partnerId/settle` — net cash against the wallet. */
export class SettleCodFromWalletDto {
  @ApiProperty({ description: 'INTEGER PAISE.', example: 50_000 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10_000_000)
  amountPaise: number;

  @ApiProperty({ example: 'Weekly COD netting' })
  @Transform(trim)
  @IsString()
  @Length(4, 300)
  note: string;
}
