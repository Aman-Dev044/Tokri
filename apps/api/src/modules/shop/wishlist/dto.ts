import { ApiProperty } from '@nestjs/swagger';
import { IsMongoId } from 'class-validator';

/** `POST /wishlist` — the body-addressed form of `POST /wishlist/:productId`. */
export class WishlistProductDto {
  @ApiProperty()
  @IsMongoId()
  productId: string;
}

/** `DELETE /wishlist?productId=` — required, so it can never mean "clear all". */
export class WishlistRemoveQueryDto {
  @ApiProperty()
  @IsMongoId()
  productId: string;
}
