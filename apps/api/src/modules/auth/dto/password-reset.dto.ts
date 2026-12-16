import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsMongoId,
  IsNotEmpty,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

import { IsNotCommonPassword } from './common-password.validator';

/** `POST /auth/forgot-password/request-otp` */
export class ForgotPasswordRequestDto {
  @ApiProperty({
    example: '9876543210',
    description: 'The email address or 10-digit phone number the account signs in with',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  identifier: string;
}

/** `POST /auth/forgot-password/reset` */
export class ResetPasswordDto {
  @ApiProperty({ description: 'requestId returned by forgot-password/request-otp' })
  @IsMongoId()
  requestId: string;

  @ApiProperty({ example: '482913', description: '6-digit code sent to the account phone' })
  @IsString()
  @Matches(/^\d{6}$/, { message: 'otp must be 6 digits' })
  otp: string;

  @ApiProperty({
    minLength: 8,
    description: 'Minimum 8 characters; not one of the 20 most common passwords.',
  })
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  @IsNotCommonPassword()
  newPassword: string;
}
