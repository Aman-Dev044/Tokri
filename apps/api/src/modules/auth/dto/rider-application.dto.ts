import { ApiProperty } from '@nestjs/swagger';
import { IsEnum, IsIn } from 'class-validator';

import { Role } from '../../../common/constants/roles.enum';
import { VehicleType } from '../../../database/schemas/delivery-partner.schema';

/**
 * `POST /auth/me/rider-application` — a signed-in customer asks to deliver.
 *
 * Only the vehicle type: identity numbers, vehicle registration, insurance
 * and the front/back photos go through the existing KYC routes
 * (`/delivery/profile/kyc*`) once the account switches into delivery mode,
 * so there is one KYC path to validate, mask and audit, not two.
 */
export class RiderApplicationDto {
  @ApiProperty({ enum: VehicleType })
  @IsEnum(VehicleType)
  vehicleType: VehicleType;
}

/** The two roles an account can move between. Nothing else is switchable. */
export const SWITCHABLE_ROLES = [Role.CUSTOMER, Role.DELIVERY] as const;

/** `POST /auth/switch-role` */
export class SwitchRoleDto {
  @ApiProperty({ enum: SWITCHABLE_ROLES })
  @IsIn(SWITCHABLE_ROLES)
  role: (typeof SWITCHABLE_ROLES)[number];
}
