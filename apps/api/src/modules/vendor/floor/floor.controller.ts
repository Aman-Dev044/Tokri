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
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';

import { Permission } from '../../../common/constants/permissions';
import { Role } from '../../../common/constants/roles.enum';
import {
  CurrentUser,
  JwtUser,
} from '../../../common/decorators/current-user.decorator';
import {
  RequirePermission,
  StoreMember,
} from '../../../common/decorators/require-permission.decorator';
import { Roles } from '../../../common/decorators/roles.decorator';
import { Paginated } from '../../../common/dto/paginated';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto';
import { VendorScope } from '../common/vendor-scope.decorator';
import { AccessRequestView, FloorAccessService } from './access.service';
import {
  AlertView,
  ChatMessageView,
  ChatThreadView,
  FloorCommsService,
  NoticeView,
} from './comms.service';
import {
  ApplyLeaveDto,
  ChatHistoryQueryDto,
  ChatMessageDto,
  CreateAccessRequestDto,
  CreateNoticeDto,
  DateQueryDto,
  DecideNoteDto,
  FloorNoteDto,
  ListAccessRequestsQueryDto,
  ListLeavesQueryDto,
  ListNoticesQueryDto,
  MonthQueryDto,
  PunchOutDto,
  RejectDto,
  RespondAlertDto,
  SummonDto,
  UpdateNoticeDto,
} from './dto';
import {
  FloorPeopleService,
  LeaveView,
  MyActivity,
  MyAttendance,
  ShiftView,
  TeamAnalyticsRow,
  TeamAttendanceRow,
  TeamMember,
} from './people.service';

/**
 * ════════════════════════════════════════════════════════════════════════
 *  STORE FLOOR — the employee app's shared tools
 * ════════════════════════════════════════════════════════════════════════
 *
 * Owner and staff. Routes any employee needs for their OWN day — the
 * directory, punching in, their leave, their alerts, the notice board,
 * floor chat — are `@StoreMember()`, each deliberately added to the
 * allowlist pinned in `test/integration/store-staff.spec.ts`. Everything
 * that reads or acts on OTHER employees needs `staff.manage`.
 */
@ApiTags('vendor/floor')
@ApiBearerAuth()
@ApiForbiddenResponse({ description: 'Not a member of this store, or missing staff.manage.' })
@Controller('vendor')
@Roles(Role.VENDOR, Role.STAFF)
export class VendorFloorPeopleController {
  constructor(private readonly people: FloorPeopleService) {}

  @StoreMember()
  @Get('team/directory')
  @ApiOperation({
    summary: 'Everyone in this store — owner and active staff',
    description: 'For the chat list, Call Owner and the summon picker. `onShift` = punched in now.',
  })
  directory(@VendorScope() scope: string): Promise<TeamMember[]> {
    return this.people.directory(scope);
  }

  @StoreMember()
  @Post('attendance/punch-in')
  @ApiOperation({ summary: 'Punch in and begin your shift' })
  @ApiConflictResponse({ description: 'Already punched in.' })
  punchIn(@VendorScope() scope: string, @CurrentUser() actor: JwtUser): Promise<ShiftView> {
    return this.people.punchIn(scope, actor);
  }

  @StoreMember()
  @Post('attendance/punch-out')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Punch out and end your shift',
    description: 'Optional `report` is the end-of-shift activity note.',
  })
  @ApiConflictResponse({ description: 'Not punched in.' })
  punchOut(
    @VendorScope() scope: string,
    @CurrentUser() actor: JwtUser,
    @Body() dto: PunchOutDto,
  ): Promise<ShiftView> {
    return this.people.punchOut(scope, actor, dto);
  }

  @StoreMember()
  @Get('attendance/me')
  @ApiOperation({
    summary: 'Your attendance for a month',
    description: 'The live shift (if any), monthly statistics and a day-by-day timeline. `?month=YYYY-MM`.',
  })
  myAttendance(
    @VendorScope() scope: string,
    @CurrentUser() actor: JwtUser,
    @Query() query: MonthQueryDto,
  ): Promise<MyAttendance> {
    return this.people.myAttendance(scope, actor, query);
  }

  @RequirePermission(Permission.STAFF_MANAGE)
  @Get('attendance')
  @ApiOperation({ summary: 'Who worked on a day, and who was on leave', description: '`?date=YYYY-MM-DD`, IST.' })
  teamAttendance(
    @VendorScope() scope: string,
    @Query() query: DateQueryDto,
  ): Promise<TeamAttendanceRow[]> {
    return this.people.teamAttendance(scope, query);
  }

  @StoreMember()
  @Post('leaves')
  @ApiOperation({
    summary: 'Apply for leave',
    description: 'Employees only. Overlapping pending/approved leave is a 409. Managers are notified.',
  })
  @ApiConflictResponse({ description: 'Overlaps an existing request.' })
  applyLeave(
    @VendorScope() scope: string,
    @CurrentUser() actor: JwtUser,
    @Body() dto: ApplyLeaveDto,
  ): Promise<LeaveView> {
    return this.people.applyLeave(scope, actor, dto);
  }

  @StoreMember()
  @Get('leaves')
  @ApiOperation({
    summary: 'Leave requests',
    description: '`?scope=mine` (default) or `?scope=all` (needs staff.manage); `?status=` filters.',
  })
  listLeaves(
    @VendorScope() scope: string,
    @CurrentUser() actor: JwtUser,
    @Query() query: ListLeavesQueryDto,
  ): Promise<Paginated<LeaveView>> {
    return this.people.listLeaves(scope, actor, query);
  }

  @RequirePermission(Permission.STAFF_MANAGE)
  @Patch('leaves/:id/approve')
  @ApiOperation({ summary: 'Confirm a leave request', description: 'Nobody decides their own leave.' })
  @ApiNotFoundResponse({ description: 'No such request in this store.' })
  approveLeave(
    @VendorScope() scope: string,
    @CurrentUser() actor: JwtUser,
    @Param('id') id: string,
    @Body() dto: DecideNoteDto,
  ): Promise<LeaveView> {
    return this.people.decideLeave(scope, actor, id, true, dto);
  }

  @RequirePermission(Permission.STAFF_MANAGE)
  @Patch('leaves/:id/reject')
  @ApiOperation({ summary: 'Reject a leave request', description: '`reason` is required and shown to the employee.' })
  @ApiNotFoundResponse({ description: 'No such request in this store.' })
  rejectLeave(
    @VendorScope() scope: string,
    @CurrentUser() actor: JwtUser,
    @Param('id') id: string,
    @Body() dto: RejectDto,
  ): Promise<LeaveView> {
    return this.people.decideLeave(scope, actor, id, false, dto);
  }

  @StoreMember()
  @Post('leaves/:id/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Withdraw your own pending leave request' })
  cancelLeave(
    @VendorScope() scope: string,
    @CurrentUser() actor: JwtUser,
    @Param('id') id: string,
  ): Promise<LeaveView> {
    return this.people.cancelLeave(scope, actor, id);
  }

  @StoreMember()
  @Get('activity/me')
  @ApiOperation({
    summary: 'Your work on a day: orders, billing, restock',
    description: 'Counted from the audit trail every store action writes. `?date=YYYY-MM-DD`.',
  })
  myActivity(
    @VendorScope() scope: string,
    @CurrentUser() actor: JwtUser,
    @Query() query: DateQueryDto,
  ): Promise<MyActivity> {
    return this.people.myActivity(scope, actor, query);
  }

  @RequirePermission(Permission.STAFF_MANAGE)
  @Get('team/analytics')
  @ApiOperation({
    summary: 'Every employee’s work on a day',
    description: 'Minutes worked plus orders / billing / restock actions, per person. `?date=YYYY-MM-DD`.',
  })
  teamAnalytics(
    @VendorScope() scope: string,
    @Query() query: DateQueryDto,
  ): Promise<TeamAnalyticsRow[]> {
    return this.people.teamAnalytics(scope, query);
  }
}

@ApiTags('vendor/floor')
@ApiBearerAuth()
@ApiForbiddenResponse({ description: 'Not a member of this store, or missing staff.manage.' })
@Controller('vendor')
@Roles(Role.VENDOR, Role.STAFF)
export class VendorFloorCommsController {
  constructor(private readonly comms: FloorCommsService) {}

  // ── Pager ─────────────────────────────────────────────────────────

  @RequirePermission(Permission.STAFF_MANAGE)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('staff/:id/summon')
  @ApiOperation({
    summary: 'Page an employee to the cabin (20-second ring)',
    description:
      'Sends a `staff_summon` notification (push + in-app). The app rings for ' +
      '`data.ringSeconds` and shows "I’m On My Way" / "Silence".',
  })
  @ApiNotFoundResponse({ description: 'Not a member of this store.' })
  summon(
    @VendorScope() scope: string,
    @CurrentUser() actor: JwtUser,
    @Param('id') id: string,
    @Body() dto: SummonDto,
  ): Promise<AlertView> {
    return this.comms.summon(scope, actor, id, dto);
  }

  @RequirePermission(Permission.STAFF_MANAGE)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('team/notify')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Quick cabin notification to some or all employees',
    description: 'No ring. Leave `staffIds` out to send to every active employee.',
  })
  notify(
    @VendorScope() scope: string,
    @CurrentUser() actor: JwtUser,
    @Body() dto: FloorNoteDto,
  ): Promise<{ sent: number }> {
    return this.comms.note(scope, actor, dto);
  }

  @StoreMember()
  @Get('alerts/active')
  @ApiOperation({
    summary: 'Summons still ringing for you',
    description: 'Unanswered summons from the last 10 minutes — the heads-up banner.',
  })
  activeAlerts(@VendorScope() scope: string, @CurrentUser() actor: JwtUser): Promise<AlertView[]> {
    return this.comms.activeAlerts(scope, actor);
  }

  @StoreMember()
  @Post('alerts/:id/respond')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Answer a summon: on my way, silence or dismiss',
    description: '`on_my_way` notifies whoever sent it.',
  })
  @ApiNotFoundResponse({ description: 'No such alert for you.' })
  respond(
    @VendorScope() scope: string,
    @CurrentUser() actor: JwtUser,
    @Param('id') id: string,
    @Body() dto: RespondAlertDto,
  ): Promise<AlertView> {
    return this.comms.respond(scope, actor, id, dto);
  }

  @RequirePermission(Permission.STAFF_MANAGE)
  @Get('alerts')
  @ApiOperation({ summary: 'Floor Summons & Alert Log', description: 'Newest first. Kept 30 days.' })
  alertLog(
    @VendorScope() scope: string,
    @Query() query: PaginationQueryDto,
  ): Promise<Paginated<AlertView>> {
    return this.comms.alertLog(scope, query);
  }

  // ── Notice board & SOPs ───────────────────────────────────────────

  @StoreMember()
  @Get('notices')
  @ApiOperation({
    summary: 'Notice board or SOPs',
    description:
      '`?kind=notice` (default) or `?kind=sop`. Until the store writes its own SOPs, five ' +
      'built-in ones are returned with `builtIn: true`.',
  })
  listNotices(
    @VendorScope() scope: string,
    @CurrentUser() actor: JwtUser,
    @Query() query: ListNoticesQueryDto,
  ): Promise<NoticeView[]> {
    return this.comms.listNotices(scope, actor, query);
  }

  @RequirePermission(Permission.STAFF_MANAGE)
  @Post('notices')
  @ApiOperation({ summary: 'Post a notice or an SOP', description: 'A new notice notifies every employee.' })
  createNotice(
    @VendorScope() scope: string,
    @CurrentUser() actor: JwtUser,
    @Body() dto: CreateNoticeDto,
  ): Promise<NoticeView> {
    return this.comms.createNotice(scope, actor, dto);
  }

  @RequirePermission(Permission.STAFF_MANAGE)
  @Patch('notices/:id')
  @ApiOperation({ summary: 'Edit or pin a notice / SOP' })
  @ApiNotFoundResponse({ description: 'No such notice in this store.' })
  updateNotice(
    @VendorScope() scope: string,
    @CurrentUser() actor: JwtUser,
    @Param('id') id: string,
    @Body() dto: UpdateNoticeDto,
  ): Promise<NoticeView> {
    return this.comms.updateNotice(scope, actor, id, dto);
  }

  @RequirePermission(Permission.STAFF_MANAGE)
  @Delete('notices/:id')
  @ApiOperation({ summary: 'Delete a notice / SOP' })
  @ApiNotFoundResponse({ description: 'No such notice in this store.' })
  deleteNotice(@VendorScope() scope: string, @Param('id') id: string): Promise<{ deleted: true }> {
    return this.comms.deleteNotice(scope, id);
  }

  @StoreMember()
  @Post('notices/:id/like')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Like or unlike a notice (toggle)' })
  @ApiNotFoundResponse({ description: 'No such notice in this store.' })
  like(
    @VendorScope() scope: string,
    @CurrentUser() actor: JwtUser,
    @Param('id') id: string,
  ): Promise<{ liked: boolean; likeCount: number }> {
    return this.comms.toggleLike(scope, actor, id);
  }

  // ── Floor chat ────────────────────────────────────────────────────

  @StoreMember()
  @Get('chat/threads')
  @ApiOperation({
    summary: 'Your floor-chat threads',
    description:
      'The store channel (`thread: "store"`) plus every direct thread you are in, newest ' +
      'activity first, with unread counts. New messages also arrive as `team.message` on the socket.',
  })
  threads(@VendorScope() scope: string, @CurrentUser() actor: JwtUser): Promise<ChatThreadView[]> {
    return this.comms.threads(scope, actor);
  }

  @StoreMember()
  @Get('chat/store/messages')
  @ApiOperation({
    summary: 'Store channel messages, oldest → newest',
    description: '`?before=<ISO>` pages back. Reading the latest page marks the thread read.',
  })
  storeHistory(
    @VendorScope() scope: string,
    @CurrentUser() actor: JwtUser,
    @Query() query: ChatHistoryQueryDto,
  ): Promise<ChatMessageView[]> {
    return this.comms.history(scope, actor, null, query);
  }

  @StoreMember()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('chat/store/messages')
  @ApiOperation({ summary: 'Post to the store channel' })
  storeSend(
    @VendorScope() scope: string,
    @CurrentUser() actor: JwtUser,
    @Body() dto: ChatMessageDto,
  ): Promise<ChatMessageView> {
    return this.comms.send(scope, actor, null, dto);
  }

  @StoreMember()
  @Get('chat/dm/:userId/messages')
  @ApiOperation({
    summary: 'Direct messages with one colleague',
    description: '`userId` must be the owner or an active employee of this store.',
  })
  @ApiNotFoundResponse({ description: 'Not a member of this store.' })
  dmHistory(
    @VendorScope() scope: string,
    @CurrentUser() actor: JwtUser,
    @Param('userId') userId: string,
    @Query() query: ChatHistoryQueryDto,
  ): Promise<ChatMessageView[]> {
    return this.comms.history(scope, actor, userId, query);
  }

  @StoreMember()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('chat/dm/:userId/messages')
  @ApiOperation({ summary: 'Send a direct message to a colleague' })
  @ApiNotFoundResponse({ description: 'Not a member of this store.' })
  dmSend(
    @VendorScope() scope: string,
    @CurrentUser() actor: JwtUser,
    @Param('userId') userId: string,
    @Body() dto: ChatMessageDto,
  ): Promise<ChatMessageView> {
    return this.comms.send(scope, actor, userId, dto);
  }
}

@ApiTags('vendor/floor')
@ApiBearerAuth()
@ApiForbiddenResponse({ description: 'Not a member of this store, or missing staff.manage.' })
@Controller('vendor/access-requests')
@Roles(Role.VENDOR, Role.STAFF)
export class VendorFloorAccessController {
  constructor(private readonly access: FloorAccessService) {}

  @StoreMember()
  @Post()
  @ApiOperation({
    summary: 'Request access elevation',
    description: 'Employees only. Permissions you already hold are dropped; at most 3 pending.',
  })
  create(
    @VendorScope() scope: string,
    @CurrentUser() actor: JwtUser,
    @Body() dto: CreateAccessRequestDto,
  ): Promise<AccessRequestView> {
    return this.access.create(scope, actor, dto);
  }

  @StoreMember()
  @Get()
  @ApiOperation({
    summary: 'Access requests',
    description: '`?scope=mine` (default) or `?scope=all` (needs staff.manage).',
  })
  list(
    @VendorScope() scope: string,
    @CurrentUser() actor: JwtUser,
    @Query() query: ListAccessRequestsQueryDto,
  ): Promise<Paginated<AccessRequestView>> {
    return this.access.list(scope, actor, query);
  }

  @RequirePermission(Permission.STAFF_MANAGE)
  @Patch(':id/approve')
  @ApiOperation({
    summary: 'Grant a request',
    description:
      'Moves the employee to CUSTOM with the extra permissions — through the same ' +
      'rules as editing them: you cannot grant what you do not hold.',
  })
  approve(
    @VendorScope() scope: string,
    @CurrentUser() actor: JwtUser,
    @Param('id') id: string,
    @Body() dto: DecideNoteDto,
  ): Promise<AccessRequestView> {
    return this.access.decide(scope, actor, id, true, dto);
  }

  @RequirePermission(Permission.STAFF_MANAGE)
  @Patch(':id/reject')
  @ApiOperation({ summary: 'Decline a request' })
  reject(
    @VendorScope() scope: string,
    @CurrentUser() actor: JwtUser,
    @Param('id') id: string,
    @Body() dto: DecideNoteDto,
  ): Promise<AccessRequestView> {
    return this.access.decide(scope, actor, id, false, dto);
  }
}
