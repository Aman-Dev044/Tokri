import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsEmail,
  IsInt,
  IsLatitude,
  IsLongitude,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

import { DispatchMode } from '../../../database/schemas/vendor.schema';

/** 24-hour `HH:mm`, the format `Vendor.openingHours` stores. */
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * The value exactly as sent. The global pipe's implicit conversion would
 * read the string `"false"` as `true` — for the shop shutter that means
 * "close the store" opening it.
 */
const raw = ({ obj, key }: { obj: Record<string, unknown>; key: string }) => obj[key];

/** Present and not null: validate. `null` clears the field. */
const unlessNull = ValidateIf((_object: object, value: unknown) => value !== null && value !== undefined);

const GSTIN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

export class StoreAddressDto {
  @ApiProperty({ example: '12 Mandi Road' })
  @IsString()
  @IsNotEmpty()
  @Matches(/^.{3,160}$/s)
  line1: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  @Matches(/^.{0,160}$/s)
  line2?: string;

  @ApiProperty({ example: 'Pune' })
  @IsString()
  @Matches(/^.{2,80}$/)
  city: string;

  @ApiProperty({ example: 'Maharashtra' })
  @IsString()
  @Matches(/^.{2,80}$/)
  state: string;

  @ApiProperty({ example: '411001' })
  @IsString()
  @Matches(/^\d{6}$/, { message: 'pincode must be 6 digits' })
  pincode: string;

  @ApiPropertyOptional({ example: 'Shop 4, Ground floor', nullable: true })
  @unlessNull
  @IsString()
  @Matches(/^.{1,120}$/)
  unit?: string | null;

  @ApiPropertyOptional({ example: 'Shivaji Market', nullable: true })
  @unlessNull
  @IsString()
  @Matches(/^.{1,120}$/)
  building?: string | null;

  @ApiPropertyOptional({ example: 'Opposite the bus depot', nullable: true })
  @unlessNull
  @IsString()
  @Matches(/^.{1,120}$/)
  landmark?: string | null;
}

/** Every field optional; `null` clears one. */
export class StoreContactDto {
  @ApiPropertyOptional({ example: 'Ramesh Sharma', nullable: true })
  @unlessNull
  @IsString()
  @Matches(/^.{2,80}$/)
  ownerName?: string | null;

  @ApiPropertyOptional({ example: '9876543210', nullable: true })
  @unlessNull
  @IsString()
  @Matches(/^\d{10}$/, { message: 'phone must be 10 digits' })
  phone?: string | null;

  @ApiPropertyOptional({ example: 'orders@sharmafresh.in', nullable: true })
  @unlessNull
  @IsEmail()
  email?: string | null;

  @ApiPropertyOptional({
    example: '9876500000',
    nullable: true,
    description: 'Alternate / WhatsApp dispatch number.',
  })
  @unlessNull
  @IsString()
  @Matches(/^\d{10}$/, { message: 'whatsapp must be 10 digits' })
  whatsapp?: string | null;
}

export class StoreLocationDto {
  @ApiProperty({ example: 18.5204 })
  @Type(() => Number)
  @IsLatitude()
  lat: number;

  @ApiProperty({ example: 73.8567 })
  @Type(() => Number)
  @IsLongitude()
  lng: number;
}

/**
 * The editable slice of the store profile.
 *
 * `commissionPct`, `status`, `slug`, `rating` and `ownerId` are absent by
 * design — they are platform decisions, not vendor ones. With the global
 * `ValidationPipe` running `forbidNonWhitelisted: true`, sending one of
 * them is a 400 rather than a silently ignored field, so a vendor who
 * tries to re-price their own commission is told no rather than left
 * believing it worked.
 */
export class UpdateStoreProfileDto {
  @ApiPropertyOptional({ example: 'Sharma Fresh Mandi' })
  @IsOptional()
  @IsString()
  @Matches(/^.{2,120}$/)
  storeName?: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  @Matches(/^.{0,1000}$/s)
  description?: string;

  @ApiPropertyOptional({ description: 'Absolute URL, https only.' })
  @IsOptional()
  @IsString()
  @Matches(/^https:\/\/\S{3,500}$/)
  logoUrl?: string;

  @ApiPropertyOptional({ description: 'Absolute URL, https only.' })
  @IsOptional()
  @IsString()
  @Matches(/^https:\/\/\S{3,500}$/)
  bannerUrl?: string;

  @ApiPropertyOptional({ type: StoreAddressDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => StoreAddressDto)
  address?: StoreAddressDto;

  @ApiPropertyOptional({ type: StoreLocationDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => StoreLocationDto)
  location?: StoreLocationDto;

  @ApiPropertyOptional({ minimum: 1, maximum: 25, example: 5 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(25)
  serviceRadiusKm?: number;

  @ApiPropertyOptional({ description: 'Locked decision #3 — per-vendor.' })
  @IsOptional()
  @Transform(raw)
  @IsBoolean()
  codEnabled?: boolean;

  @ApiPropertyOptional({
    description:
      'Accept each order automatically once it is placed (COD) or paid (online).',
  })
  @IsOptional()
  @Transform(raw)
  @IsBoolean()
  autoAcceptOrders?: boolean;

  @ApiPropertyOptional({ maxLength: 150, nullable: true, example: 'Fresh from the mandi every morning' })
  @unlessNull
  @IsString()
  @Matches(/^.{1,150}$/s, { message: 'tagline must be at most 150 characters' })
  tagline?: string | null;

  @ApiPropertyOptional({ example: 'Grocery', nullable: true })
  @unlessNull
  @IsString()
  @Matches(/^.{2,60}$/)
  primaryCategory?: string | null;

  @ApiPropertyOptional({ type: StoreContactDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => StoreContactDto)
  contact?: StoreContactDto;

  @ApiPropertyOptional({ example: '27AAPFU0939F1ZV', nullable: true })
  @unlessNull
  @IsString()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  )
  @Matches(GSTIN, { message: 'gstin must be a valid 15-character GSTIN' })
  gstin?: string | null;

  @ApiPropertyOptional({ example: '11223344556677', nullable: true })
  @unlessNull
  @IsString()
  @Matches(/^\d{14}$/, { message: 'fssaiLicense must be 14 digits' })
  fssaiLicense?: string | null;

  @ApiPropertyOptional({
    description: 'INTEGER PAISE. Platform ceiling is 200000 (Rs 2,000).',
    maximum: 200000,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(200000)
  codMaxAmount?: number;

  @ApiPropertyOptional({
    description:
      'This store\'s free-delivery threshold, INTEGER PAISE. `null` = use ' +
      'the platform setting (`GET /settings/public`).',
    nullable: true,
    example: 29900,
  })
  @unlessNull
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(10_000_000)
  freeDeliveryThresholdPaise?: number | null;

  @ApiPropertyOptional({
    enum: DispatchMode,
    description:
      'Who dispatch offers this store\'s orders to: `mixed` (own riders + ' +
      'platform pool, default), `own_riders_only`, or `platform_only`.',
  })
  @IsOptional()
  @IsEnum(DispatchMode)
  dispatchMode?: DispatchMode;

  @ApiPropertyOptional({
    description:
      'Require the store to enter the rider\'s pickup code before an ' +
      'order counts as picked up.',
  })
  @IsOptional()
  @Transform(raw)
  @IsBoolean()
  requirePickupOtp?: boolean;
}

export class UpdateStoreStatusDto {
  @ApiProperty({ description: 'Whether the store is accepting orders now.' })
  @Transform(raw)
  @IsBoolean()
  isOpen: boolean;
}

export class UpdateStoreVacationDto {
  @ApiProperty({ description: 'true pauses the store (it closes at once).' })
  @Transform(raw)
  @IsBoolean()
  active: boolean;

  @ApiPropertyOptional({ example: '2026-12-31', nullable: true, description: 'Expected return date.' })
  @unlessNull
  @IsDateString()
  until?: string | null;

  @ApiPropertyOptional({ example: 'Closed for Diwali', nullable: true })
  @unlessNull
  @IsString()
  @Matches(/^.{1,200}$/s)
  note?: string | null;
}

export class OpeningHourDto {
  @ApiProperty({ minimum: 0, maximum: 6, description: '0 = Sunday.' })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(6)
  day: number;

  @ApiProperty({ example: '07:30' })
  @IsString()
  @Matches(HHMM, { message: 'open must be 24-hour HH:mm' })
  open: string;

  @ApiProperty({ example: '22:00' })
  @IsString()
  @Matches(HHMM, { message: 'close must be 24-hour HH:mm' })
  close: string;
}

export class UpdateStoreHoursDto {
  @ApiProperty({ type: [OpeningHourDto], maxItems: 21 })
  @ValidateNested({ each: true })
  @Type(() => OpeningHourDto)
  @ArrayMaxSize(21)
  hours: OpeningHourDto[];

  @ApiPropertyOptional({
    minimum: 0,
    maximum: 120,
    description: 'Minutes before closing that new orders stop. Left out = unchanged.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(120)
  closingBufferMins?: number;
}

/** `POST /vendor/profile/media/upload-url` — a presigned upload for the logo or cover. */
export class StoreMediaUploadDto {
  @ApiProperty({ enum: ['logo', 'banner'], example: 'logo' })
  @IsEnum(['logo', 'banner'] as unknown as object)
  kind: 'logo' | 'banner';

  @ApiProperty({ example: 'image/webp' })
  @IsString()
  @Matches(/^image\/(jpeg|png|webp|avif)$/, {
    message: 'contentType must be image/jpeg, image/png, image/webp or image/avif',
  })
  contentType: string;

  @ApiProperty({ description: 'Exact byte size; at most 5 MB.', example: 200_000 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(5 * 1024 * 1024)
  sizeBytes: number;
}
