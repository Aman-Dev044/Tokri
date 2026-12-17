import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEnum, IsMongoId, IsOptional, IsString, Length } from 'class-validator';

import { PaymentMethod } from '../../../common/constants/order-status.enum';

/**
 * `"COD"`, `"Cod"` and `" cod "` all mean cash on delivery. A store app that
 * sends the upper-case label it shows should not get a 400 at the very last
 * step of checkout for a spelling.
 */
const lowerCaseMethod = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toLowerCase() : value;

/**
 * `POST /checkout/validate`
 *
 * Note what is NOT here: items, quantities, prices, totals. The basket
 * comes from the CART COLLECTION and the prices from the PRODUCT
 * collection. A client-sent price is never an input to anything — see
 * `PricingService`.
 */
export class ValidateCheckoutDto {
  @ApiProperty({ description: 'The store being checked out.' })
  @IsMongoId()
  vendorId: string;

  @ApiPropertyOptional({
    description: 'Drop address. Serviceability is checked against it.',
  })
  @IsOptional()
  @IsMongoId()
  addressId?: string;

  @ApiPropertyOptional({ example: 'MANDI50' })
  @IsOptional()
  @IsString()
  @Length(3, 40)
  couponCode?: string;

  @ApiPropertyOptional({ enum: PaymentMethod })
  @IsOptional()
  @Transform(lowerCaseMethod)
  @IsEnum(PaymentMethod)
  paymentMethod?: PaymentMethod;
}

/** `POST /checkout` — the address and the payment method are now required. */
export class PlaceOrderDto {
  @ApiProperty()
  @IsMongoId()
  vendorId: string;

  @ApiProperty()
  @IsMongoId()
  addressId: string;

  @ApiProperty({ enum: PaymentMethod, description: 'Case-insensitive: "COD" is accepted.' })
  @Transform(lowerCaseMethod)
  @IsEnum(PaymentMethod)
  paymentMethod: PaymentMethod;

  @ApiPropertyOptional({ example: 'MANDI50' })
  @IsOptional()
  @IsString()
  @Length(3, 40)
  couponCode?: string;
}
