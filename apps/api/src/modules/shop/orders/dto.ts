import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { ArrayMaxSize, IsEnum, IsOptional } from 'class-validator';

import { OrderStatus } from '../../../common/constants/order-status.enum';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto';

/** `GET /orders?page=&limit=&status=` */
export class ListMyOrdersQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    description:
      'Comma-separated statuses, any case: `status=placed,accepted`. ' +
      'Omit for every order.',
    example: 'PLACED,ACCEPTED',
  })
  @IsOptional()
  // Split here so `@IsEnum({ each })` checks every part. Unknown names
  // stay as written and fail validation rather than being dropped.
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string'
      ? value
          .split(',')
          .map((part) => part.trim().toUpperCase())
          .filter(Boolean)
      : value,
  )
  @ArrayMaxSize(Object.keys(OrderStatus).length)
  @IsEnum(OrderStatus, { each: true })
  status?: OrderStatus[];
}
