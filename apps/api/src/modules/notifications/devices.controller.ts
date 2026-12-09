import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

import {
  CurrentUser,
  JwtUser,
} from '../../common/decorators/current-user.decorator';
import { DeviceView, DevicesService } from './devices.service';
import { RegisterDeviceDto, UnregisterDeviceDto } from './dto';

/**
 * Push-notification device registration, for every signed-in role — a
 * customer, a rider and a store owner all get pushes. Nothing here is
 * `@Public()`, and the token is always attached to the caller from the
 * verified access token, never to a user id in the body.
 *
 * Unregister is a POST with a body rather than `DELETE /devices/:token`:
 * an FCM token is long and contains `:`, which is a poor fit for a path
 * segment, and several HTTP clients drop the body of a DELETE.
 */
@ApiTags('devices')
@ApiBearerAuth()
@Controller('devices')
export class DevicesController {
  constructor(private readonly devices: DevicesService) {}

  @Post('register')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Register this device for push notifications',
    description:
      'Call after sign-in and whenever FCM hands the app a new token. ' +
      'Registering a token already held by another account moves it to you.',
  })
  register(
    @CurrentUser() user: JwtUser,
    @Body() dto: RegisterDeviceDto,
  ): Promise<DeviceView> {
    return this.devices.register(user.sub, dto);
  }

  @Post('unregister')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Stop push notifications on this device',
    description: 'Call before logging out, while the access token is still valid.',
  })
  unregister(
    @CurrentUser() user: JwtUser,
    @Body() dto: UnregisterDeviceDto,
  ): Promise<{ removed: boolean }> {
    return this.devices.unregister(user.sub, dto.token);
  }
}
