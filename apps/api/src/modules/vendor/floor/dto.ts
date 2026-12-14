import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsMongoId,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  Min,
} from 'class-validator';

import { Permission } from '../../../common/constants/permissions';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto';
import {
  AccessRequestStatus,
  LeaveCategory,
  LeaveStatus,
  StaffAlertResponse,
  StoreNoticeKind,
} from '../../../database/schemas/store-floor.schema';

const DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/** The value exactly as sent — see `tokri-boolean-conversion-trap`. */
const raw = ({ obj, key }: { obj: Record<string, unknown>; key: string }) => obj[key];

// ── Attendance ──────────────────────────────────────────────────────────

export class PunchOutDto {
  @ApiPropertyOptional({
    maxLength: 1000,
    description: 'End-of-shift activity note ("Export & Submit Shift Activity Report").',
  })
  @IsOptional()
  @IsString()
  @Length(1, 1000)
  report?: string;
}

export class MonthQueryDto {
  @ApiPropertyOptional({ example: '2026-12', description: 'Defaults to this month (IST).' })
  @IsOptional()
  @Matches(MONTH, { message: 'month must be YYYY-MM' })
  month?: string;
}

export class DateQueryDto {
  @ApiPropertyOptional({ example: '2026-12-14', description: 'Defaults to today (IST).' })
  @IsOptional()
  @Matches(DATE, { message: 'date must be YYYY-MM-DD' })
  date?: string;
}

// ── Leave ───────────────────────────────────────────────────────────────

export class ApplyLeaveDto {
  @ApiProperty({ enum: LeaveCategory })
  @IsEnum(LeaveCategory)
  category: LeaveCategory;

  @ApiProperty({ example: '2026-12-20' })
  @Matches(DATE, { message: 'from must be YYYY-MM-DD' })
  from: string;

  @ApiProperty({ example: '2026-12-21', description: 'Inclusive. Same as `from` for one day.' })
  @Matches(DATE, { message: 'to must be YYYY-MM-DD' })
  to: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @Transform(raw)
  @IsBoolean()
  halfDay?: boolean;

  @ApiProperty({ minLength: 3, maxLength: 500 })
  @IsString()
  @Length(3, 500)
  reason: string;
}

export class ListLeavesQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    enum: ['mine', 'all'],
    default: 'mine',
    description: '`all` (every employee’s) needs `staff.manage`.',
  })
  @IsOptional()
  @IsIn(['mine', 'all'])
  scope?: 'mine' | 'all';

  @ApiPropertyOptional({ enum: LeaveStatus })
  @IsOptional()
  @IsEnum(LeaveStatus)
  status?: LeaveStatus;
}

export class DecideNoteDto {
  @ApiPropertyOptional({ maxLength: 300 })
  @IsOptional()
  @IsString()
  @Length(1, 300)
  note?: string;
}

export class RejectDto {
  @ApiProperty({ minLength: 3, maxLength: 300, description: 'Required — shown to the employee.' })
  @IsString()
  @Length(3, 300)
  reason: string;
}

// ── Pager ───────────────────────────────────────────────────────────────

export class SummonDto {
  @ApiPropertyOptional({ default: 'Please come to the cabin', maxLength: 200 })
  @IsOptional()
  @IsString()
  @Length(1, 200)
  message?: string;

  @ApiPropertyOptional({ example: 'Cabin', maxLength: 60 })
  @IsOptional()
  @IsString()
  @Length(1, 60)
  location?: string;
}

export class FloorNoteDto {
  @ApiProperty({ minLength: 1, maxLength: 500 })
  @IsString()
  @Length(1, 500)
  message: string;

  @ApiPropertyOptional({ example: 'Billing counter', maxLength: 60 })
  @IsOptional()
  @IsString()
  @Length(1, 60)
  location?: string;

  @ApiPropertyOptional({
    type: [String],
    description: 'Staff user ids. Leave out to send to every active employee.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ArrayUnique()
  @IsMongoId({ each: true })
  staffIds?: string[];
}

export class RespondAlertDto {
  @ApiProperty({ enum: StaffAlertResponse })
  @IsEnum(StaffAlertResponse)
  response: StaffAlertResponse;
}

// ── Notices & SOPs ──────────────────────────────────────────────────────

export class ListNoticesQueryDto {
  @ApiPropertyOptional({ enum: StoreNoticeKind, default: StoreNoticeKind.NOTICE })
  @IsOptional()
  @IsEnum(StoreNoticeKind)
  kind?: StoreNoticeKind;
}

export class CreateNoticeDto {
  @ApiProperty({ enum: StoreNoticeKind })
  @IsEnum(StoreNoticeKind)
  kind: StoreNoticeKind;

  @ApiProperty({ minLength: 3, maxLength: 120 })
  @IsString()
  @Length(3, 120)
  title: string;

  @ApiProperty({ minLength: 1, maxLength: 4000 })
  @IsString()
  @Length(1, 4000)
  body: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @Transform(raw)
  @IsBoolean()
  pinned?: boolean;
}

export class UpdateNoticeDto {
  @ApiPropertyOptional({ minLength: 3, maxLength: 120 })
  @IsOptional()
  @IsString()
  @Length(3, 120)
  title?: string;

  @ApiPropertyOptional({ minLength: 1, maxLength: 4000 })
  @IsOptional()
  @IsString()
  @Length(1, 4000)
  body?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(raw)
  @IsBoolean()
  pinned?: boolean;
}

// ── Chat ────────────────────────────────────────────────────────────────

export class ChatMessageDto {
  @ApiProperty({ minLength: 1, maxLength: 1000 })
  @IsString()
  @Length(1, 1000)
  body: string;
}

export class ChatHistoryQueryDto {
  @ApiPropertyOptional({ description: 'ISO time; returns messages older than this (paging back).' })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/, { message: 'before must be an ISO UTC timestamp' })
  before?: string;

  @ApiPropertyOptional({ default: 50, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

// ── Access requests ─────────────────────────────────────────────────────

export class CreateAccessRequestDto {
  @ApiProperty({ enum: Permission, isArray: true })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(12)
  @ArrayUnique()
  @IsEnum(Permission, { each: true })
  permissions: Permission[];

  @ApiProperty({ minLength: 3, maxLength: 300 })
  @IsString()
  @Length(3, 300)
  reason: string;
}

export class ListAccessRequestsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: ['mine', 'all'], default: 'mine' })
  @IsOptional()
  @IsIn(['mine', 'all'])
  scope?: 'mine' | 'all';

  @ApiPropertyOptional({ enum: AccessRequestStatus })
  @IsOptional()
  @IsEnum(AccessRequestStatus)
  status?: AccessRequestStatus;
}
