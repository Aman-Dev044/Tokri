import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiNotFoundResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';

import { Owns } from '../../common/decorators/owns.decorator';
import {
  CurrentUser,
  JwtUser,
} from '../../common/decorators/current-user.decorator';
import { Paginated } from '../../common/dto/paginated';
import { Notification } from '../../database/schemas/notification.schema';
import { NotificationPrefs } from '../../database/schemas/user.schema';
import { ListNotificationsQueryDto, UpdateNotificationPrefsDto } from './dto';
import { NotificationRow, NotificationsService } from './notifications.service';

/**
 * The caller's own notifications. No `@Roles()`: a customer, a vendor, a
 * rider and an admin all receive notifications, so authentication alone
 * is the gate — every query below is additionally scoped to `user.sub`,
 * never to an id taken from a param, query or body.
 *
 * `PATCH :id/read` and `DELETE :id` carry `@Owns(...)`, so `ResourceOwnerGuard` (an
 * APP_GUARD, already wired globally) turns another user's notification
 * id into a 404 before the handler runs — never a 403, for the same
 * enumeration-oracle reason every other owned resource in this API uses
 * 404.
 *
 * Nothing here is `@Public()`.
 */
@ApiTags('notifications')
@ApiBearerAuth()
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  @ApiOperation({ summary: 'The caller\'s notifications, newest first' })
  list(
    @CurrentUser() user: JwtUser,
    @Query() query: ListNotificationsQueryDto,
  ): Promise<Paginated<NotificationRow>> {
    return this.notifications.list(user.sub, query);
  }

  @Get('preferences')
  @ApiOperation({ summary: 'Which notifications the caller gets, and on which channels' })
  getPrefs(@CurrentUser() user: JwtUser): Promise<NotificationPrefs> {
    return this.notifications.getPrefs(user.sub);
  }

  @Patch('preferences')
  @ApiOperation({
    summary: 'Change notification switches',
    description:
      'Send only the switches you change. In-app notifications are always kept; ' +
      'these gate push, email and SMS.',
  })
  updatePrefs(
    @CurrentUser() user: JwtUser,
    @Body() dto: UpdateNotificationPrefsDto,
  ): Promise<NotificationPrefs> {
    return this.notifications.updatePrefs(user.sub, dto);
  }

  @Get('unread-count')
  @ApiOperation({ summary: 'How many are unread' })
  unreadCount(@CurrentUser() user: JwtUser): Promise<{ count: number }> {
    return this.notifications.unreadCount(user.sub);
  }

  @Patch(':id/read')
  @Owns({ model: Notification.name, param: 'id', field: 'userId' })
  @ApiOperation({ summary: 'Mark one notification read' })
  @ApiNotFoundResponse({
    description: 'Unknown id, malformed id, or another user\'s notification — all 404.',
  })
  markRead(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
  ): Promise<NotificationRow> {
    return this.notifications.markRead(user.sub, id);
  }

  @Post('read-all')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Mark every one of the caller\'s notifications read' })
  markAllRead(@CurrentUser() user: JwtUser): Promise<{ updated: number }> {
    return this.notifications.markAllRead(user.sub);
  }

  @Delete(':id')
  @Owns({ model: Notification.name, param: 'id', field: 'userId' })
  @ApiOperation({ summary: 'Delete one notification' })
  @ApiNotFoundResponse({
    description: "Unknown id, malformed id, or another user's notification — all 404.",
  })
  remove(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
  ): Promise<{ deleted: true }> {
    return this.notifications.remove(user.sub, id);
  }

  @Delete()
  @ApiOperation({ summary: "Delete every one of the caller's notifications" })
  clearAll(@CurrentUser() user: JwtUser): Promise<{ deleted: number }> {
    return this.notifications.clearAll(user.sub);
  }
}
