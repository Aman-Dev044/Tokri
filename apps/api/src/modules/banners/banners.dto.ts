import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsISO8601,
  IsMongoId,
  IsOptional,
  IsString,
  IsUrl,
  Length,
  Matches,
  Max,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

import { PaginationQueryDto } from '../../common/dto/pagination-query.dto';
import {
  BannerLinkType,
  BannerPlacement,
} from '../../database/schemas/banner.schema';

/**
 * The value exactly as sent: implicit conversion reads the string
 * `"false"` as `true`, which for `isActive=false` lists the live banners.
 */
const rawBoolean = ({ obj, key }: { obj: Record<string, unknown>; key: string }) => {
  const value = obj[key];
  return value === 'true' ? true : value === 'false' ? false : value;
};

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/** Present and not null: validate. `null` clears the field. */
const unlessNull = ValidateIf(
  (_object: object, value: unknown) => value !== null && value !== undefined,
);

const HTTPS_URL = { require_protocol: true, protocols: ['https'], require_tld: false };

export class BannerLinkDto {
  @ApiProperty({ enum: BannerLinkType, example: BannerLinkType.STORE })
  @IsEnum(BannerLinkType)
  type: BannerLinkType;

  @ApiPropertyOptional({
    description:
      'store/category/product: the id. coupon: the code. url: an https ' +
      'URL. Omit for `none`.',
    example: '66f0c0ffee0000000000abcd',
  })
  @ValidateIf((dto: BannerLinkDto) => dto.type !== BannerLinkType.NONE)
  @Transform(trim)
  @IsString()
  @Length(1, 500)
  value?: string;
}

export class CreateBannerDto {
  @ApiProperty({ example: 'Diwali sweets are here' })
  @Transform(trim)
  @IsString()
  @Length(2, 80)
  title: string;

  @ApiPropertyOptional({ example: 'Up to 20% off at Sharma Sweets', nullable: true })
  @unlessNull
  @Transform(trim)
  @IsString()
  @Length(1, 140)
  subtitle?: string | null;

  @ApiProperty({
    description:
      'https only. Upload with `POST /admin/banners/image-upload` and use ' +
      'the returned `publicUrl`, or paste a CDN link.',
    example: 'https://cdn.example.com/banners/diwali.webp',
  })
  @Transform(trim)
  @IsUrl(HTTPS_URL, { message: 'imageUrl must be an https URL' })
  @Length(10, 1000)
  imageUrl: string;

  @ApiPropertyOptional({ example: 'Shop now', nullable: true })
  @unlessNull
  @Transform(trim)
  @IsString()
  @Length(1, 24)
  ctaLabel?: string | null;

  @ApiPropertyOptional({ type: BannerLinkDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => BannerLinkDto)
  link?: BannerLinkDto;

  @ApiPropertyOptional({ enum: BannerPlacement, default: BannerPlacement.HOME })
  @IsOptional()
  @IsEnum(BannerPlacement)
  placement?: BannerPlacement;

  @ApiPropertyOptional({
    description: 'A banner about one store. Null / omitted = platform-wide.',
    nullable: true,
  })
  @unlessNull
  @IsMongoId()
  vendorId?: string | null;

  @ApiPropertyOptional({ description: 'Higher shows first.', default: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(-1000)
  @Max(1000)
  priority?: number;

  @ApiPropertyOptional({ example: '2026-10-20T00:00:00+05:30', nullable: true })
  @unlessNull
  @IsISO8601()
  validFrom?: string | null;

  @ApiPropertyOptional({ example: '2026-11-05T23:59:59+05:30', nullable: true })
  @unlessNull
  @IsISO8601()
  validTo?: string | null;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @Transform(rawBoolean)
  @IsBoolean()
  isActive?: boolean;
}

/** PATCH — every field optional; `null` clears a nullable one. */
export class UpdateBannerDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(2, 80)
  title?: string;

  @ApiPropertyOptional({ nullable: true })
  @unlessNull
  @Transform(trim)
  @IsString()
  @Length(1, 140)
  subtitle?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsUrl(HTTPS_URL, { message: 'imageUrl must be an https URL' })
  @Length(10, 1000)
  imageUrl?: string;

  @ApiPropertyOptional({ nullable: true })
  @unlessNull
  @Transform(trim)
  @IsString()
  @Length(1, 24)
  ctaLabel?: string | null;

  @ApiPropertyOptional({ type: BannerLinkDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => BannerLinkDto)
  link?: BannerLinkDto;

  @ApiPropertyOptional({ enum: BannerPlacement })
  @IsOptional()
  @IsEnum(BannerPlacement)
  placement?: BannerPlacement;

  @ApiPropertyOptional({ nullable: true })
  @unlessNull
  @IsMongoId()
  vendorId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(-1000)
  @Max(1000)
  priority?: number;

  @ApiPropertyOptional({ nullable: true })
  @unlessNull
  @IsISO8601()
  validFrom?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @unlessNull
  @IsISO8601()
  validTo?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(rawBoolean)
  @IsBoolean()
  isActive?: boolean;
}

export class ListPublicBannersQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: BannerPlacement, description: 'Default `home`.' })
  @IsOptional()
  @IsEnum(BannerPlacement)
  placement?: BannerPlacement;

  @ApiPropertyOptional({
    description: "Only this store's banners plus platform-wide ones.",
  })
  @IsOptional()
  @IsMongoId()
  vendorId?: string;
}

export class AdminListBannersQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: BannerPlacement })
  @IsOptional()
  @IsEnum(BannerPlacement)
  placement?: BannerPlacement;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(rawBoolean)
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({ enum: ['live', 'scheduled', 'expired', 'inactive'] })
  @IsOptional()
  @IsIn(['live', 'scheduled', 'expired', 'inactive'])
  state?: 'live' | 'scheduled' | 'expired' | 'inactive';
}

/** `POST /admin/banners/image-upload` — the same rules as product images. */
export class PresignBannerImageDto {
  @ApiProperty({ example: 'image/webp' })
  @IsString()
  @Matches(/^image\/(jpeg|png|webp|avif)$/, {
    message: 'contentType must be image/jpeg, image/png, image/webp or image/avif',
  })
  contentType: string;

  @ApiProperty({ description: 'Exact byte size; at most 5 MB.', example: 240_000 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(5 * 1024 * 1024)
  sizeBytes: number;
}
