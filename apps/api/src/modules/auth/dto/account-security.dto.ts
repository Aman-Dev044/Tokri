import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsMongoId,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';

import { IsNotCommonPassword } from './common-password.validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/** `POST /auth/login/otp/request` — sign in with a code instead of a password. */
export class LoginOtpRequestDto {
  @ApiProperty({
    example: '9876543210',
    description: 'The email or 10-digit mobile the account signs in with.',
  })
  @Transform(({ value }) =>
    typeof value === 'string'
      ? value.includes('@')
        ? value.trim().toLowerCase()
        : value.replace(/[\s-]/g, '').replace(/^\+91/, '')
      : value,
  )
  @IsString()
  @Matches(/^([6-9]\d{9}|[^\s@]+@[^\s@]+\.[^\s@]{2,})$/, {
    message: 'identifier must be a 10-digit mobile number or an email address',
  })
  identifier: string;

  @ApiPropertyOptional({
    enum: ['sms', 'email'],
    description:
      'Where to send the code. Defaults to SMS for a mobile number and email ' +
      'for an email address. `email` with a mobile number sends to the email ' +
      'on that account, if it has one.',
  })
  @IsOptional()
  @IsIn(['sms', 'email'])
  channel?: 'sms' | 'email';
}

/** `POST /auth/login/otp/verify`. */
export class LoginOtpVerifyDto {
  @ApiProperty()
  @IsMongoId()
  requestId: string;

  @ApiProperty({ example: '123456' })
  @Transform(trim)
  @Matches(/^\d{6}$/, { message: 'otp must be 6 digits' })
  otp: string;
}

/** `POST /auth/me/password` — change the password while signed in. */
export class ChangePasswordDto {
  @ApiProperty({ description: 'The password in use now.' })
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  currentPassword: string;

  @ApiProperty({
    minLength: 8,
    description: 'Minimum 8 characters; not one of the most common passwords.',
  })
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  @IsNotCommonPassword()
  newPassword: string;
}

/** Presign body shared by avatar, store media and review photos. */
export class ImageUploadDto {
  @ApiProperty({ example: 'image/jpeg' })
  @IsString()
  @Matches(/^image\/(jpeg|png|webp|avif)$/, {
    message: 'contentType must be image/jpeg, image/png, image/webp or image/avif',
  })
  contentType: string;

  @ApiProperty({ description: 'Exact byte size; at most 5 MB.', example: 180_000 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(5 * 1024 * 1024)
  sizeBytes: number;
}

/** `PUT /auth/me/avatar` — attach an uploaded photo, or `null` to remove it. */
export class SetAvatarDto {
  @ApiProperty({
    nullable: true,
    description: 'The `publicUrl` from `POST /auth/me/avatar/upload-url`, or null to remove.',
  })
  @ValidateIf((_o: object, value: unknown) => value !== null)
  @IsString()
  @MaxLength(1000)
  url: string | null;
}
