import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsEnum,
  IsLatitude,
  IsLongitude,
  IsNumber,
  IsOptional,
  Max,
  Min,
} from 'class-validator';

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

/** `POST /orders/:id/live-location` — one fix from the customer's phone. */
export class ShareLocationDto {
  @ApiProperty({ example: 12.9716, description: 'Degrees, -90 to 90.' })
  @Type(() => Number)
  @IsLatitude()
  lat: number;

  @ApiProperty({ example: 77.5946, description: 'Degrees, -180 to 180.' })
  @Type(() => Number)
  @IsLongitude()
  lng: number;

  @ApiPropertyOptional({ description: 'Metres, as reported by the handset.' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(10_000)
  accuracy?: number;
}
