import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsEnum,
  IsIn,
  IsMongoId,
  IsOptional,
  IsString,
  Length,
  Matches,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

import { PaginationQueryDto } from '../../common/dto/pagination-query.dto';
import { IssueStatus, IssueType } from '../../database/schemas/issue.schema';

export const FAQ_CATEGORIES = ['orders', 'payments', 'delivery', 'account', 'stores', 'other'] as const;
export type FaqCategory = (typeof FAQ_CATEGORIES)[number];

export const TICKET_STATUS_FILTERS = ['open', 'closed', 'in_progress', 'resolved'] as const;
export type TicketStatusFilter = (typeof TICKET_STATUS_FILTERS)[number];

export class ListTicketsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    enum: ['open', 'closed'],
    description: '`open` = open or in progress; `closed` = resolved or closed.',
  })
  @IsOptional()
  @IsIn(['open', 'closed'])
  state?: 'open' | 'closed';

  @ApiPropertyOptional({
    enum: TICKET_STATUS_FILTERS,
    description:
      'The mobile app’s name for the filter. `open`/`closed` group like ' +
      '`state`; `in_progress` or `resolved` match that status exactly.',
  })
  @IsOptional()
  @IsIn(TICKET_STATUS_FILTERS)
  status?: TicketStatusFilter;
}

export class CreateTicketDto {
  @ApiPropertyOptional({
    enum: IssueType,
    default: IssueType.OTHER,
    description:
      'What it is about. The quick replies map as: "Where is my order?" → `late`, ' +
      '"Payment issue" → `payment`, "Refund status" → `refund_request`, ' +
      '"Change address" → `other`.',
  })
  @IsOptional()
  @IsEnum(IssueType)
  type?: IssueType;

  @ApiProperty({ example: 'Where is my order?', minLength: 3, maxLength: 160 })
  @IsString()
  @Length(3, 160)
  subject: string;

  @ApiPropertyOptional({
    example: 'It said 20 minutes an hour ago.',
    minLength: 1,
    maxLength: 2000,
    description: 'The first message. Send this or `description`.',
  })
  @ValidateIf((o: CreateTicketDto) => o.description === undefined)
  @IsString()
  @Length(1, 2000)
  message?: string;

  @ApiPropertyOptional({
    example: 'It said 20 minutes an hour ago.',
    minLength: 1,
    maxLength: 2000,
    description: 'The mobile app’s name for `message`. Send one of the two.',
  })
  @ValidateIf((o: CreateTicketDto) => o.message === undefined)
  @IsString()
  @Length(1, 2000)
  description?: string;

  @ApiPropertyOptional({ description: 'An order of yours this is about.' })
  @IsOptional()
  @IsMongoId()
  orderId?: string;
}

export class TicketMessageDto {
  @ApiProperty({ minLength: 1, maxLength: 2000 })
  @IsString()
  @Length(1, 2000)
  body: string;
}

export class FaqDto {
  @ApiProperty({ enum: FAQ_CATEGORIES })
  @IsIn(FAQ_CATEGORIES)
  category: FaqCategory;

  @ApiProperty({ minLength: 5, maxLength: 200 })
  @IsString()
  @Length(5, 200)
  question: string;

  @ApiProperty({ minLength: 5, maxLength: 2000 })
  @IsString()
  @Length(5, 2000)
  answer: string;

  @ApiPropertyOptional({
    enum: ['all', 'customer', 'delivery', 'vendor'],
    default: 'all',
    description: 'Which app shows it.',
  })
  @IsOptional()
  @IsIn(['all', 'customer', 'delivery', 'vendor'])
  audience?: 'all' | 'customer' | 'delivery' | 'vendor';
}

export class ReplaceFaqsDto {
  @ApiProperty({ type: [FaqDto], maxItems: 100 })
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => FaqDto)
  faqs: FaqDto[];
}

export class FaqQueryDto {
  @ApiPropertyOptional({
    enum: ['customer', 'delivery', 'vendor'],
    description: 'Only the questions for this app (plus the shared ones).',
  })
  @IsOptional()
  @IsIn(['customer', 'delivery', 'vendor'])
  audience?: 'customer' | 'delivery' | 'vendor';

  @ApiPropertyOptional({ description: 'Matches question or answer text.' })
  @IsOptional()
  @IsString()
  @Matches(/^.{1,80}$/)
  q?: string;
}

export const OPEN_TICKET_STATUSES = [IssueStatus.OPEN, IssueStatus.IN_PROGRESS];
