import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsOptional,
  IsString,
  Length,
  Matches,
} from 'class-validator';

import { PaginationQueryDto } from '../../common/dto/pagination-query.dto';
import { DevicePlatform } from '../../database/schemas/device-token.schema';
import { NotificationCategory } from '../../database/schemas/notification.schema';

/**
 * `GET /notifications?page=&limit=&unreadOnly=`
 *
 * The list is always "the caller's own notifications, newest first".
 * `unreadOnly` narrows it; there is deliberately no `userId` filter — that
 * would be attacker-controlled input pretending to be one.
 */
export class ListNotificationsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    description: '`true` returns only notifications not yet read.',
    example: true,
  })
  @IsOptional()
  // A query string is always text, and the global pipe's implicit
  // conversion would turn `'false'` into `true` (any non-empty string is
  // truthy). Read the raw value instead: only the two literals become
  // booleans, anything else stays a string and fails `@IsBoolean()`.
  @Transform(({ obj, key }: { obj: Record<string, unknown>; key: string }) => {
    const raw = obj[key];
    return raw === 'true' ? true : raw === 'false' ? false : raw;
  })
  @IsBoolean()
  unreadOnly?: boolean;

  @ApiPropertyOptional({
    enum: NotificationCategory,
    description: 'The inbox tab. Leave out for All.',
  })
  @IsOptional()
  @IsEnum(NotificationCategory)
  category?: NotificationCategory;
}

/**
 * The value exactly as the client sent it. The global pipe's implicit
 * conversion would otherwise accept `"no"` for a boolean as `true`; a
 * switch that turns ON when the app sends the wrong type is worse than a
 * 400.
 */
const raw = ({ obj, key }: { obj: Record<string, unknown>; key: string }) => obj[key];

/** `PATCH /notifications/preferences` — send only the switches you change. */
export class UpdateNotificationPrefsDto {
  @ApiPropertyOptional({ description: 'Push notifications on this account.' })
  @IsOptional()
  @Transform(raw)
  @IsBoolean()
  push?: boolean;

  @ApiPropertyOptional({ description: 'Email notifications.' })
  @IsOptional()
  @Transform(raw)
  @IsBoolean()
  email?: boolean;

  @ApiPropertyOptional({ description: 'SMS notifications.' })
  @IsOptional()
  @Transform(raw)
  @IsBoolean()
  sms?: boolean;

  @ApiPropertyOptional({
    description: 'Order placed / accepted / out for delivery / delivered / cancelled.',
  })
  @IsOptional()
  @Transform(raw)
  @IsBoolean()
  orderUpdates?: boolean;

  @ApiPropertyOptional({ description: 'Offers and promotions.' })
  @IsOptional()
  @Transform(raw)
  @IsBoolean()
  offers?: boolean;
}

/**
 * FCM registration tokens are base64url-ish text with `:` separators and
 * are well under 4 KB. The pattern keeps whitespace, quotes and control
 * characters out — a token is never interpolated anywhere, but there is no
 * reason to store something that cannot be one.
 */
const FCM_TOKEN_PATTERN = /^[A-Za-z0-9_:\-.]+$/;

/** `POST /devices/register` */
export class RegisterDeviceDto {
  @ApiProperty({ description: 'The FCM registration token from the app or browser.' })
  @IsString()
  @Length(20, 4096)
  @Matches(FCM_TOKEN_PATTERN, { message: 'token is not a valid FCM token' })
  token: string;

  @ApiProperty({ enum: DevicePlatform, example: DevicePlatform.ANDROID })
  @IsEnum(DevicePlatform)
  platform: DevicePlatform;
}

/** `POST /devices/unregister` — call it BEFORE logging out on the device. */
export class UnregisterDeviceDto {
  @ApiProperty({ description: 'The FCM registration token to forget.' })
  @IsString()
  @Length(20, 4096)
  @Matches(FCM_TOKEN_PATTERN, { message: 'token is not a valid FCM token' })
  token: string;
}
