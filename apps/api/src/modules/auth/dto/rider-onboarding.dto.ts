import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsEnum,
  IsIn,
  IsString,
  Length,
  Matches,
  ValidateIf,
} from 'class-validator';

import { VehicleType } from '../../../database/schemas/delivery-partner.schema';
import { normalisePlate } from '../../delivery/rider-vehicle';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;
const noSpaces = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.replace(/[\s-]+/g, '') : value;
const upperNoSpaces = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.replace(/[\s-]+/g, '').toUpperCase() : value;
/** `""` → undefined, so an empty optional email box means "no email". */
const blankToUndefined = ({ value }: { value: unknown }) =>
  typeof value === 'string' && value.trim() === '' ? undefined : typeof value === 'string' ? value.trim().toLowerCase() : value;

/** Step 1 — `PUT /auth/me/rider-onboarding/vehicle`. */
export class OnboardingVehicleDto {
  @ApiProperty({ enum: VehicleType, example: VehicleType.SCOOTER })
  @IsEnum(VehicleType)
  vehicleType: VehicleType;

  @ApiPropertyOptional({
    description:
      'Registration number as on the plate (`DL 8S AB 2048`, `22 BH 1234 AA`). ' +
      'Required for every vehicle except a bicycle. Spaces and dashes are ignored.',
    example: 'MH12AB1234',
  })
  @ValidateIf((dto: OnboardingVehicleDto) => dto.vehicleType !== VehicleType.BICYCLE)
  @Transform(({ value }) => normalisePlate(value))
  @IsString()
  @Length(6, 12)
  vehicleNumber?: string;
}

/** Step 2 — `PUT /auth/me/rider-onboarding/details`. */
export class OnboardingDetailsDto {
  @ApiProperty({ example: 'Ravi Kumar', description: 'As on the Aadhaar card.' })
  @Transform(trim)
  @IsString()
  @Length(2, 80)
  @Matches(/^[\p{L} .'-]+$/u, { message: 'name may contain letters, spaces, dots and hyphens only' })
  name: string;

  @ApiProperty({ example: '9876543210', description: '10-digit Indian mobile. The OTP goes here.' })
  @Transform(noSpaces)
  @Matches(/^[6-9]\d{9}$/, { message: 'phone must be a 10-digit Indian mobile number' })
  phone: string;

  @ApiPropertyOptional({ example: 'ravi@example.com', description: 'Optional. Lets the OTP go by email instead.' })
  @Transform(blankToUndefined)
  @ValidateIf((_o: object, value: unknown) => value !== undefined && value !== null)
  @IsEmail({}, { message: 'email must be a valid email address' })
  email?: string;

  @ApiProperty({ example: '2345 6789 0124', description: '12 digits; spaces ignored. Checked with the Aadhaar checksum.' })
  @Transform(noSpaces)
  @Matches(/^[2-9]\d{11}$/, { message: 'aadhaarNumber must be 12 digits and cannot start with 0 or 1' })
  aadhaarNumber: string;

  @ApiProperty({ example: 'ABCPE1234F', description: 'Individual PAN: 5 letters (4th is P), 4 digits, 1 letter.' })
  @Transform(upperNoSpaces)
  @Matches(/^[A-Z]{3}P[A-Z][0-9]{4}[A-Z]$/, {
    message: 'panNumber must be an individual PAN like ABCPE1234F',
  })
  panNumber: string;

  @ApiProperty({ example: 'MH1220190012345', description: 'State code + 6–14 letters/digits. Spaces and dashes ignored.' })
  @Transform(upperNoSpaces)
  @Matches(/^[A-Z]{2}[0-9A-Z]{6,18}$/, {
    message: 'drivingLicenceNumber must start with the state code, like MH1220190012345',
  })
  drivingLicenceNumber: string;
}

/** Step 3a — `POST /auth/me/rider-onboarding/otp`. */
export class OnboardingSendOtpDto {
  @ApiProperty({ enum: ['sms', 'email'], example: 'sms', description: 'email needs an email in step 2.' })
  @IsIn(['sms', 'email'])
  channel: 'sms' | 'email';
}

/** Step 3b — `POST /auth/me/rider-onboarding/verify`. */
export class OnboardingVerifyOtpDto {
  @ApiProperty({ example: '123456' })
  @Transform(trim)
  @Matches(/^\d{6}$/, { message: 'otp must be 6 digits' })
  otp: string;
}
