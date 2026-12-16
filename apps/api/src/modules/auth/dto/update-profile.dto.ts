import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  ValidateIf,
} from 'class-validator';

import { AppLanguage, Gender } from '../../../database/schemas/user.schema';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/**
 * `PATCH /auth/me` — send only what changes.
 *
 * The name changes freely. The two sign-in identifiers do not:
 *
 *  - `phoneToken` is the `registrationToken` from
 *    `POST /auth/register/request-otp` → `verify-otp`, run for the NEW
 *    number. The number is read from inside that token, never from this
 *    body, so nobody can move an account onto a phone they do not hold.
 *  - `email` and `phoneToken` both need `currentPassword`. A stolen
 *    access token is good for 15 minutes; it must not be enough to swap
 *    the account's sign-in identifiers and keep it.
 *
 * There is no `role`, `status` or `vendorId` here, and the global
 * `ValidationPipe` (`forbidNonWhitelisted`) turns any attempt to send one
 * into a 400.
 */
export class UpdateProfileDto {
  @ApiPropertyOptional({ example: 'Aman Sharma' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Matches(/^.{2,80}$/, { message: 'name must be 2-80 characters' })
  name?: string;

  @ApiPropertyOptional({ enum: Gender, nullable: true, description: '`null` clears it.' })
  @IsOptional()
  @Transform(({ obj, key }: { obj: Record<string, unknown>; key: string }) => obj[key])
  @IsEnum(Gender)
  gender?: Gender | null;

  @ApiPropertyOptional({ enum: AppLanguage })
  @IsOptional()
  @IsEnum(AppLanguage)
  language?: AppLanguage;

  @ApiPropertyOptional({
    example: 'aman@example.com',
    nullable: true,
    description:
      '`null` or `""` removes the email. Needs currentPassword only when it ' +
      'actually changes (sending the current value, or clearing an empty one, is a no-op).',
  })
  // `IsOptional` would also skip `null`; this skips only "not sent", so a
  // null reaches the service as "remove it".
  @ValidateIf((_o, value) => value !== undefined && value !== null)
  @Transform(({ obj, key }: { obj: Record<string, unknown>; key: string }) => {
    const raw = obj[key];
    if (typeof raw !== 'string') return raw;
    const value = raw.trim().toLowerCase();
    return value === '' ? null : value;
  })
  @IsEmail()
  @MaxLength(254)
  email?: string | null;

  @ApiPropertyOptional({
    example: '9876543210',
    description:
      'Accepted only when it equals the current number (edit forms send the whole form back). ' +
      'A different number is a 400 PHONE_CHANGE_NEEDS_OTP — change it with phoneToken instead.',
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Matches(/^\d{10}$/, { message: 'phone must be 10 digits' })
  phone?: string;

  @ApiPropertyOptional({
    description:
      'registrationToken from request-otp → verify-otp for the NEW phone number. Needs currentPassword.',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  phoneToken?: string;

  @ApiPropertyOptional({ description: 'Required when changing email or phone.' })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  currentPassword?: string;
}

/** `DELETE /auth/me` — the password, so a borrowed unlocked phone cannot do it. */
export class DeleteAccountDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  password: string;
}
