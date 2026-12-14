import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { FilterQuery, Model, Types } from 'mongoose';

import { Permission } from '../../../common/constants/permissions';
import { Role, UserStatus } from '../../../common/constants/roles.enum';
import { JwtUser } from '../../../common/decorators/current-user.decorator';
import { Paginated, paginate } from '../../../common/dto/paginated';
import { storeTeamWith } from '../../../common/utils/store-team';
import {
  AuditLog,
  AuditLogDocument,
} from '../../../database/schemas/audit-log.schema';
import {
  LeaveStatus,
  StaffLeave,
  StaffLeaveDocument,
  StaffShift,
  StaffShiftDocument,
} from '../../../database/schemas/store-floor.schema';
import { User, UserDocument } from '../../../database/schemas/user.schema';
import { Vendor, VendorDocument } from '../../../database/schemas/vendor.schema';
import { AuditService } from '../../admin/audit/audit.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { NotificationTemplates } from '../../notifications/templates';
import { iso } from '../common/dto';
import { scopeId } from '../common/vendor-scope.decorator';
import {
  ApplyLeaveDto,
  DateQueryDto,
  DecideNoteDto,
  ListLeavesQueryDto,
  MonthQueryDto,
  PunchOutDto,
  RejectDto,
} from './dto';
import { istDay, istDayRange, istMonth, istMonthRange } from './ist';

export interface TeamMember {
  id: string;
  name: string;
  phone: string | null;
  isOwner: boolean;
  staffRole: string | null;
  shiftLabel: string | null;
  /** Punched in right now. Always false for the owner unless they punched in. */
  onShift: boolean;
}

export interface ShiftView {
  id: string;
  punchInAt: string;
  punchOutAt: string | null;
  minutes: number | null;
  report: string | null;
}

export interface MyAttendance {
  onShift: ShiftView | null;
  month: string;
  stats: {
    daysPresent: number;
    shifts: number;
    totalMinutes: number;
    averageMinutesPerDay: number;
    approvedLeaveDays: number;
  };
  /** Day by day for the month, newest first. */
  days: { date: string; minutes: number; shifts: ShiftView[] }[];
}

export interface TeamAttendanceRow {
  member: TeamMember;
  minutes: number;
  shifts: ShiftView[];
  onLeave: boolean;
}

export interface LeaveView {
  id: string;
  staff: { id: string; name: string };
  category: string;
  from: string;
  to: string;
  days: number;
  halfDay: boolean;
  reason: string;
  status: LeaveStatus;
  decidedAt: string | null;
  decisionNote: string | null;
  createdAt: string | null;
}

export interface ActivityCounts {
  orders: number;
  billing: number;
  restock: number;
  total: number;
}

export interface MyActivity {
  date: string;
  counts: ActivityCounts;
  entries: { action: string; kind: 'orders' | 'billing' | 'restock' | 'other'; entityId: string | null; at: string }[];
}

export interface TeamAnalyticsRow {
  member: TeamMember;
  minutesWorked: number;
  counts: ActivityCounts;
}

const ORDER_ACTIONS = /^vendor\.order\./;
const BILLING_ACTIONS = /^vendor\.pos\./;
const RESTOCK_ACTIONS = /^vendor\.(inventory|product)\./;

type ShiftLean = StaffShift & { _id: Types.ObjectId };
type LeaveLean = StaffLeave & { _id: Types.ObjectId; createdAt?: Date };
type MemberLean = {
  _id: Types.ObjectId;
  name: string;
  phone?: string | null;
  role: Role;
  staffProfile?: { staffRole?: string | null; shiftLabel?: string | null } | null;
};

/**
 * ════════════════════════════════════════════════════════════════════════
 *  STORE FLOOR — people: directory, attendance, leave, work analytics
 * ════════════════════════════════════════════════════════════════════════
 *
 * Every query is filtered by the caller's own store (`vendorScope`, from
 * the verified token). "Mine" routes act on `actor.sub` only; the
 * whole-team views need `staff.manage`, checked against the permissions
 * the guard resolved from the database on this request.
 */
@Injectable()
export class FloorPeopleService {
  constructor(
    @InjectModel(User.name) private readonly users: Model<UserDocument>,
    @InjectModel(Vendor.name) private readonly vendors: Model<VendorDocument>,
    @InjectModel(StaffShift.name) private readonly shifts: Model<StaffShiftDocument>,
    @InjectModel(StaffLeave.name) private readonly leaves: Model<StaffLeaveDocument>,
    @InjectModel(AuditLog.name) private readonly logs: Model<AuditLogDocument>,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
  ) {}

  // ──────────────────────────────────────────────────────────────────
  //  Directory
  // ──────────────────────────────────────────────────────────────────

  /** Owner first, then active staff by name. Every member may read it. */
  async directory(vendorScope: string): Promise<TeamMember[]> {
    const vendorId = scopeId(vendorScope);
    const members = await this.members(vendorId);
    const open = await this.shifts
      .find({ vendorId, open: true })
      .select('userId')
      .lean<{ userId: Types.ObjectId }[]>()
      .exec();
    const onShift = new Set(open.map((row) => row.userId.toString()));
    return members.map((member) => toMember(member, onShift));
  }

  // ──────────────────────────────────────────────────────────────────
  //  Attendance
  // ──────────────────────────────────────────────────────────────────

  async punchIn(vendorScope: string, actor: JwtUser): Promise<ShiftView> {
    try {
      const shift = await this.shifts.create({
        vendorId: scopeId(vendorScope),
        userId: new Types.ObjectId(actor.sub),
        punchInAt: new Date(),
        open: true,
      });
      return toShift(shift.toObject() as ShiftLean);
    } catch (error) {
      if ((error as { code?: unknown }).code === 11000) {
        throw new ConflictException('You are already punched in. Punch out first.');
      }
      throw error;
    }
  }

  async punchOut(vendorScope: string, actor: JwtUser, dto: PunchOutDto): Promise<ShiftView> {
    const now = new Date();
    const open = await this.shifts
      .findOne({ vendorId: scopeId(vendorScope), userId: new Types.ObjectId(actor.sub), open: true })
      .exec();
    if (!open) throw new ConflictException('You are not punched in.');

    open.punchOutAt = now;
    open.open = false;
    open.minutes = Math.max(0, Math.round((now.getTime() - open.punchInAt.getTime()) / 60_000));
    if (dto.report) open.report = dto.report.trim();
    await open.save();
    return toShift(open.toObject() as ShiftLean);
  }

  async myAttendance(
    vendorScope: string,
    actor: JwtUser,
    query: MonthQueryDto,
  ): Promise<MyAttendance> {
    const vendorId = scopeId(vendorScope);
    const me = new Types.ObjectId(actor.sub);
    const month = query.month ?? istMonth();
    const [start, end] = istMonthRange(month);

    const [rows, open, leaves] = await Promise.all([
      this.shifts
        .find({ vendorId, userId: me, punchInAt: { $gte: start, $lt: end } })
        .sort({ punchInAt: -1 })
        .lean<ShiftLean[]>()
        .exec(),
      this.shifts.findOne({ vendorId, userId: me, open: true }).lean<ShiftLean | null>().exec(),
      this.leaves
        .find({
          vendorId,
          userId: me,
          status: LeaveStatus.APPROVED,
          from: { $lte: `${month}-31` },
          to: { $gte: `${month}-01` },
        })
        .lean<LeaveLean[]>()
        .exec(),
    ]);

    const byDay = new Map<string, ShiftView[]>();
    for (const row of rows) {
      const day = istDay(row.punchInAt);
      byDay.set(day, [...(byDay.get(day) ?? []), toShift(row)]);
    }
    const days = [...byDay.entries()].map(([date, shifts]) => ({
      date,
      minutes: shifts.reduce((sum, shift) => sum + (shift.minutes ?? 0), 0),
      shifts,
    }));
    const totalMinutes = days.reduce((sum, day) => sum + day.minutes, 0);

    return {
      onShift: open ? toShift(open) : null,
      month,
      stats: {
        daysPresent: days.length,
        shifts: rows.length,
        totalMinutes,
        averageMinutesPerDay: days.length ? Math.round(totalMinutes / days.length) : 0,
        approvedLeaveDays: leaves.reduce(
          (sum, leave) => sum + overlapDays(leave.from, leave.to, month) * (leave.halfDay ? 0.5 : 1),
          0,
        ),
      },
      days,
    };
  }

  /** `staff.manage`: who worked on one day, and who was on leave. */
  async teamAttendance(vendorScope: string, query: DateQueryDto): Promise<TeamAttendanceRow[]> {
    const vendorId = scopeId(vendorScope);
    const date = query.date ?? istDay();
    const [start, end] = istDayRange(date);

    const [members, rows, onLeave] = await Promise.all([
      this.members(vendorId),
      this.shifts
        .find({ vendorId, punchInAt: { $gte: start, $lt: end } })
        .sort({ punchInAt: 1 })
        .lean<ShiftLean[]>()
        .exec(),
      this.leaves
        .find({ vendorId, status: LeaveStatus.APPROVED, from: { $lte: date }, to: { $gte: date } })
        .select('userId')
        .lean<{ userId: Types.ObjectId }[]>()
        .exec(),
    ]);
    const openNow = new Set(rows.filter((row) => row.open).map((row) => row.userId.toString()));
    const leaveSet = new Set(onLeave.map((row) => row.userId.toString()));

    return members.map((member) => {
      const id = member._id.toString();
      const mine = rows.filter((row) => row.userId.toString() === id).map(toShift);
      return {
        member: toMember(member, openNow),
        minutes: mine.reduce((sum, shift) => sum + (shift.minutes ?? 0), 0),
        shifts: mine,
        onLeave: leaveSet.has(id),
      };
    });
  }

  // ──────────────────────────────────────────────────────────────────
  //  Leave
  // ──────────────────────────────────────────────────────────────────

  async applyLeave(vendorScope: string, actor: JwtUser, dto: ApplyLeaveDto): Promise<LeaveView> {
    if (actor.role !== Role.STAFF) {
      throw new ForbiddenException('Only employees apply for leave.');
    }
    if (dto.to < dto.from) throw new BadRequestException('`to` is before `from`.');
    if (dto.from < istDay(new Date(Date.now() - 30 * 86_400_000))) {
      throw new BadRequestException('Leave cannot start more than 30 days in the past.');
    }
    if (spanDays(dto.from, dto.to) > 60) {
      throw new BadRequestException('One request can cover at most 60 days.');
    }
    if (dto.halfDay && dto.from !== dto.to) {
      throw new BadRequestException('A half day is a single date: `from` and `to` must match.');
    }

    const vendorId = scopeId(vendorScope);
    const me = new Types.ObjectId(actor.sub);
    const clash = await this.leaves
      .exists({
        vendorId,
        userId: me,
        status: { $in: [LeaveStatus.PENDING, LeaveStatus.APPROVED] },
        from: { $lte: dto.to },
        to: { $gte: dto.from },
      })
      .exec();
    if (clash) throw new ConflictException('You already have leave requested for some of those dates.');

    const leave = await this.leaves.create({
      vendorId,
      userId: me,
      category: dto.category,
      from: dto.from,
      to: dto.to,
      halfDay: dto.halfDay ?? false,
      reason: dto.reason.trim(),
      status: LeaveStatus.PENDING,
    });

    const managers = (
      await storeTeamWith(this.users, this.vendors, vendorId, Permission.STAFF_MANAGE)
    ).filter((id) => id !== actor.sub);
    await this.notifications.notifyMany(
      managers,
      withData(NotificationTemplates.leaveRequested(actor.name ?? 'An employee', dto.from, dto.to), {
        leaveId: leave._id.toString(),
      }),
    );

    return this.leaveView(leave.toObject() as LeaveLean);
  }

  async listLeaves(
    vendorScope: string,
    actor: JwtUser,
    query: ListLeavesQueryDto,
  ): Promise<Paginated<LeaveView>> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const filter: FilterQuery<StaffLeaveDocument> = { vendorId: scopeId(vendorScope) };
    if ((query.scope ?? 'mine') === 'all') {
      this.assertManager(actor);
    } else {
      filter.userId = new Types.ObjectId(actor.sub);
    }
    if (query.status) filter.status = query.status;

    const [rows, total] = await Promise.all([
      this.leaves
        .find(filter)
        .sort({ from: -1, createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean<LeaveLean[]>()
        .exec(),
      this.leaves.countDocuments(filter).exec(),
    ]);
    const names = await this.names(rows.map((row) => row.userId));
    return paginate(rows.map((row) => toLeave(row, names)), total, page, limit);
  }

  async decideLeave(
    vendorScope: string,
    actor: JwtUser,
    id: string,
    approve: boolean,
    dto: DecideNoteDto | RejectDto,
  ): Promise<LeaveView> {
    const leave = await this.mustFindLeave(vendorScope, id);
    if (leave.userId.toString() === actor.sub) {
      throw new ForbiddenException('Someone else has to decide your own leave.');
    }
    if (leave.status !== LeaveStatus.PENDING) {
      throw new ConflictException(`This request is already ${leave.status}.`);
    }

    const note = 'reason' in dto ? dto.reason : (dto.note ?? null);
    leave.status = approve ? LeaveStatus.APPROVED : LeaveStatus.REJECTED;
    leave.decidedBy = new Types.ObjectId(actor.sub);
    leave.decidedAt = new Date();
    leave.decisionNote = note;
    await leave.save();

    await this.audit.record({
      action: approve ? 'vendor.leave.approve' : 'vendor.leave.reject',
      entity: 'StaffLeave',
      entityId: id,
      before: { status: LeaveStatus.PENDING },
      after: { status: leave.status, note },
      actor,
    });
    await this.notifications.notify(
      leave.userId.toString(),
      withData(NotificationTemplates.leaveDecided(approve, leave.from, leave.to, note), {
        leaveId: id,
      }),
    );

    return this.leaveView(leave.toObject() as LeaveLean);
  }

  /** The employee withdraws a request nobody has decided yet. */
  async cancelLeave(vendorScope: string, actor: JwtUser, id: string): Promise<LeaveView> {
    const leave = await this.mustFindLeave(vendorScope, id);
    if (leave.userId.toString() !== actor.sub) throw new NotFoundException('Leave request not found');
    if (leave.status !== LeaveStatus.PENDING) {
      throw new ConflictException('Only a pending request can be withdrawn.');
    }
    leave.status = LeaveStatus.CANCELLED;
    await leave.save();
    return this.leaveView(leave.toObject() as LeaveLean);
  }

  // ──────────────────────────────────────────────────────────────────
  //  Work analytics — read from the audit trail every store action
  //  already writes, so nothing here can disagree with it.
  // ──────────────────────────────────────────────────────────────────

  async myActivity(vendorScope: string, actor: JwtUser, query: DateQueryDto): Promise<MyActivity> {
    const date = query.date ?? istDay();
    const [start, end] = istDayRange(date);
    const rows = await this.logs
      .find({ actorId: new Types.ObjectId(actor.sub), at: { $gte: start, $lt: end }, action: /^vendor\./ })
      .sort({ at: -1 })
      .limit(200)
      .select('action entityId at')
      .lean<{ action: string; entityId?: string | null; at: Date }[]>()
      .exec();

    const entries = rows.map((row) => ({
      action: row.action,
      kind: kindOf(row.action),
      entityId: row.entityId ?? null,
      at: row.at.toISOString(),
    }));
    return { date, counts: countKinds(entries.map((entry) => entry.kind)), entries };
  }

  async teamAnalytics(vendorScope: string, query: DateQueryDto): Promise<TeamAnalyticsRow[]> {
    const vendorId = scopeId(vendorScope);
    const date = query.date ?? istDay();
    const [start, end] = istDayRange(date);
    const members = await this.members(vendorId);
    const ids = members.map((member) => member._id);

    const [logs, shiftRows] = await Promise.all([
      this.logs
        .aggregate<{ _id: { actorId: Types.ObjectId; action: string }; count: number }>([
          { $match: { actorId: { $in: ids }, at: { $gte: start, $lt: end }, action: /^vendor\./ } },
          { $group: { _id: { actorId: '$actorId', action: '$action' }, count: { $sum: 1 } } },
        ])
        .exec(),
      this.shifts
        .find({ vendorId, punchInAt: { $gte: start, $lt: end } })
        .lean<ShiftLean[]>()
        .exec(),
    ]);
    const openNow = new Set(shiftRows.filter((row) => row.open).map((row) => row.userId.toString()));

    return members.map((member) => {
      const id = member._id.toString();
      const kinds: ('orders' | 'billing' | 'restock' | 'other')[] = [];
      for (const row of logs) {
        if (row._id.actorId.toString() !== id) continue;
        for (let n = 0; n < row.count; n += 1) kinds.push(kindOf(row._id.action));
      }
      const now = Date.now();
      const minutesWorked = shiftRows
        .filter((row) => row.userId.toString() === id)
        .reduce(
          (sum, row) =>
            sum + (row.minutes ?? Math.round((now - row.punchInAt.getTime()) / 60_000)),
          0,
        );
      return { member: toMember(member, openNow), minutesWorked, counts: countKinds(kinds) };
    });
  }

  // ──────────────────────────────────────────────────────────────────

  assertManager(actor: JwtUser): void {
    if (!(actor.permissions ?? []).includes(Permission.STAFF_MANAGE)) {
      throw new ForbiddenException('Needs the staff.manage permission.');
    }
  }

  private async members(vendorId: Types.ObjectId): Promise<MemberLean[]> {
    const vendor = await this.vendors
      .findById(vendorId)
      .select('ownerId')
      .lean<{ ownerId: Types.ObjectId } | null>()
      .exec();
    const rows = await this.users
      .find({
        $or: [
          { _id: vendor?.ownerId ?? null },
          { role: Role.STAFF, vendorId, status: UserStatus.ACTIVE },
        ],
      })
      .select('name phone role staffProfile')
      .sort({ name: 1 })
      .lean<MemberLean[]>()
      .exec();
    return rows.sort((a, b) => Number(b.role === Role.VENDOR) - Number(a.role === Role.VENDOR));
  }

  private async names(ids: Types.ObjectId[]): Promise<Map<string, string>> {
    const rows = await this.users
      .find({ _id: { $in: ids } })
      .select('name')
      .lean<{ _id: Types.ObjectId; name: string }[]>()
      .exec();
    return new Map(rows.map((row) => [row._id.toString(), row.name]));
  }

  private async leaveView(leave: LeaveLean): Promise<LeaveView> {
    return toLeave(leave, await this.names([leave.userId]));
  }

  private async mustFindLeave(vendorScope: string, id: string): Promise<StaffLeaveDocument> {
    if (!Types.ObjectId.isValid(id)) throw new NotFoundException('Leave request not found');
    const leave = await this.leaves
      .findOne({ _id: new Types.ObjectId(id), vendorId: scopeId(vendorScope) })
      .exec();
    if (!leave) throw new NotFoundException('Leave request not found');
    return leave;
  }
}

// ── Mapping ─────────────────────────────────────────────────────────────

function toMember(member: MemberLean, onShift: Set<string>): TeamMember {
  return {
    id: member._id.toString(),
    name: member.name,
    phone: member.phone ?? null,
    isOwner: member.role === Role.VENDOR,
    staffRole: member.staffProfile?.staffRole ?? null,
    shiftLabel: member.staffProfile?.shiftLabel ?? null,
    onShift: onShift.has(member._id.toString()),
  };
}

function toShift(row: ShiftLean): ShiftView {
  return {
    id: row._id.toString(),
    punchInAt: row.punchInAt.toISOString(),
    punchOutAt: iso(row.punchOutAt),
    minutes: row.minutes ?? null,
    report: row.report ?? null,
  };
}

function toLeave(row: LeaveLean, names: Map<string, string>): LeaveView {
  const id = row.userId.toString();
  return {
    id: row._id.toString(),
    staff: { id, name: names.get(id) ?? '' },
    category: row.category,
    from: row.from,
    to: row.to,
    days: row.halfDay ? 0.5 : spanDays(row.from, row.to),
    halfDay: row.halfDay ?? false,
    reason: row.reason,
    status: row.status,
    decidedAt: iso(row.decidedAt),
    decisionNote: row.decisionNote ?? null,
    createdAt: iso(row.createdAt),
  };
}

function kindOf(action: string): 'orders' | 'billing' | 'restock' | 'other' {
  if (ORDER_ACTIONS.test(action)) return 'orders';
  if (BILLING_ACTIONS.test(action)) return 'billing';
  if (RESTOCK_ACTIONS.test(action)) return 'restock';
  return 'other';
}

function countKinds(kinds: readonly string[]): ActivityCounts {
  const orders = kinds.filter((kind) => kind === 'orders').length;
  const billing = kinds.filter((kind) => kind === 'billing').length;
  const restock = kinds.filter((kind) => kind === 'restock').length;
  return { orders, billing, restock, total: kinds.length };
}

/** Inclusive day count between two `YYYY-MM-DD` dates. */
function spanDays(from: string, to: string): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;
}

/** How many days of [from, to] fall inside `month` (`YYYY-MM`). */
function overlapDays(from: string, to: string, month: string): number {
  const start = from > `${month}-01` ? from : `${month}-01`;
  const lastDay = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0))
    .toISOString()
    .slice(0, 10);
  const end = to < lastDay ? to : lastDay;
  return end < start ? 0 : spanDays(start, end);
}

function withData<T extends { data?: Record<string, unknown> | null }>(
  event: T,
  data: Record<string, unknown>,
): T {
  return { ...event, data: { ...(event.data ?? {}), ...data } };
}
