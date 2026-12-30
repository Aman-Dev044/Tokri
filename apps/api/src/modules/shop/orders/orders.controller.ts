import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiNotFoundResponse,
  ApiOperation,
  ApiProperty,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { IsString, Length } from 'class-validator';

import { Roles } from '../../../common/decorators/roles.decorator';
import { Role } from '../../../common/constants/roles.enum';
import { Owns } from '../../../common/decorators/owns.decorator';
import { Order } from '../../../database/schemas/order.schema';
import {
  CurrentUser,
  JwtUser,
} from '../../../common/decorators/current-user.decorator';
import { Paginated } from '../../../common/dto/paginated';
import { ListMyOrdersQueryDto, ShareLocationDto } from './dto';
import { LiveLocationAck, OrderLiveLocationService } from './live-location.service';
import { ShopOrdersService, TrackView } from './orders.service';
import { OrderDetail, OrderSummary } from './order-view';

export class CancelOrderDto {
  @ApiProperty({ example: 'Ordered by mistake' })
  @IsString()
  @Length(3, 300)
  reason: string;
}

/**
 * The customer's own orders.
 *
 * `@Owns({ model: 'Order', field: 'customerId' })` on every
 * single-resource route: `ResourceOwnerGuard` loads the order and
 * compares `customerId` with the token's `sub` before the handler runs.
 * Another customer's order id returns **404, not 403** — a 403 would
 * confirm the id is real, and order ids are sequential enough in spirit
 * that confirming them leaks order volume.
 */
@ApiTags('shop/orders')
@ApiBearerAuth()
@Controller('orders')
@Roles(Role.CUSTOMER)
export class ShopOrdersController {
  constructor(
    private readonly orders: ShopOrdersService,
    private readonly liveLocation: OrderLiveLocationService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'The caller\'s orders, newest first' })
  list(
    @CurrentUser() user: JwtUser,
    @Query() query: ListMyOrdersQueryDto,
  ): Promise<Paginated<OrderSummary>> {
    return this.orders.list(user.sub, query);
  }

  @Get(':id')
  @Owns({ model: Order.name, param: 'id', field: 'customerId' })
  @ApiOperation({ summary: 'One order in full' })
  @ApiNotFoundResponse({
    description:
      'Unknown id, malformed id, or another customer\'s order — all 404.',
  })
  findOne(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
  ): Promise<OrderDetail> {
    return this.orders.findOne(user.sub, id);
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @Owns({ model: Order.name, param: 'id', field: 'customerId' })
  @ApiOperation({
    summary: 'Cancel an order',
    description:
      'Free while the order is still PLACED — the reserved stock goes ' +
      'straight back on the shelf and any coupon use is released. Once ' +
      'the store has accepted it, 409 `CANCELLATION_NEEDS_APPROVAL` ' +
      '(locked decision #8).',
  })
  @ApiConflictResponse({
    description: '`CANCELLATION_NEEDS_APPROVAL` or `ORDER_CLOSED`.',
  })
  cancel(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: CancelOrderDto,
  ): Promise<OrderDetail> {
    return this.orders.cancel(user.sub, id, dto.reason);
  }

  @Post(':id/delivery-otp')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 3, ttl: 10 * 60_000 } })
  @Owns({ model: Order.name, param: 'id', field: 'customerId' })
  @ApiOperation({
    summary: 'Get a new delivery code (if you lost the first one)',
    description:
      'Issues a fresh 4-digit code — the old one stops working — returns it ' +
      'to you and SMSes it to the delivery phone when SMS is configured. Up ' +
      'to 5 per order (429 `DELIVERY_OTP_RESEND_LIMIT`); not for a closed order.',
  })
  @ApiConflictResponse({ description: '`ORDER_CLOSED`.' })
  resendDeliveryOtp(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
  ): Promise<{ deliveryOtp: string; sentBySms: boolean; sentTo: string }> {
    return this.orders.resendDeliveryOtp(user.sub, id);
  }

  @Post(':id/live-location')
  @HttpCode(HttpStatus.OK)
  // A fix every ~10 seconds while sharing; 30 a minute leaves room for a
  // phone catching up after a tunnel, the same budget as the rider's pings.
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Owns({ model: Order.name, param: 'id', field: 'customerId' })
  @ApiOperation({
    summary: 'Share your live location with your rider',
    description:
      'Opt-in, per order. Send one fix every ~10 seconds while sharing. ' +
      'Only the rider on this order receives it (socket ' +
      '`customer.location_updated` to their user room; also in ' +
      '`GET /delivery/orders/:id/tracking` as `customer`). The vendor and ' +
      'admins never see it. Accepted only while the order is ASSIGNED, ' +
      'PICKED_UP or OUT_FOR_DELIVERY.',
  })
  @ApiConflictResponse({ description: '`LIVE_LOCATION_NOT_ACTIVE` — no rider on the way.' })
  shareLocation(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: ShareLocationDto,
  ): Promise<LiveLocationAck> {
    return this.liveLocation.share(user.sub, id, dto);
  }

  @Delete(':id/live-location')
  @Owns({ model: Order.name, param: 'id', field: 'customerId' })
  @ApiOperation({
    summary: 'Stop sharing your live location',
    description:
      'Clears the stored position and tells the rider. Idempotent; allowed ' +
      'in any status.',
  })
  stopSharingLocation(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
  ): Promise<LiveLocationAck> {
    return this.liveLocation.stop(user.sub, id);
  }

  @Get(':id/track')
  @Owns({ model: Order.name, param: 'id', field: 'customerId' })
  @ApiOperation({
    summary: 'Where the order is',
    description:
      'The rider position is reported exactly as last received, with ' +
      '`lastSeenAt` and `ageSeconds`. It is never interpolated or ' +
      'refreshed server-side. `eta.basis` says where the time came from.',
  })
  track(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
  ): Promise<TrackView> {
    return this.orders.track(user.sub, id);
  }
}
