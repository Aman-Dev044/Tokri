import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';

import { Role, UserStatus } from '../../../common/constants/roles.enum';
import { JwtUser } from '../../../common/decorators/current-user.decorator';
import { Paginated, paginate } from '../../../common/dto/paginated';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto';
import {
  StaffAlert,
  StaffAlertDocument,
  StaffAlertKind,
  StaffAlertResponse,
  StoreNotice,
  StoreNoticeDocument,
  StoreNoticeKind,
  TeamMessage,
  TeamMessageDocument,
  TeamThreadRead,
  TeamThreadReadDocument,
} from '../../../database/schemas/store-floor.schema';
import { User, UserDocument } from '../../../database/schemas/user.schema';
import { Vendor, VendorDocument } from '../../../database/schemas/vendor.schema';
import { RealtimeService } from '../../../realtime/realtime.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { NotificationTemplates } from '../../notifications/templates';
import { iso } from '../common/dto';
import { scopeId } from '../common/vendor-scope.decorator';
import {
  ChatHistoryQueryDto,
  ChatMessageDto,
  CreateNoticeDto,
  FloorNoteDto,
  ListNoticesQueryDto,
  RespondAlertDto,
  SummonDto,
  UpdateNoticeDto,
} from './dto';

/** A summon is "active" — the banner and the ring — for this long. */
export const SUMMON_ACTIVE_MS = 10 * 60_000;
export const SUMMON_RING_SECONDS = 20;
export const STORE_THREAD = 'store';

export interface AlertView {
  id: string;
  kind: StaffAlertKind;
  from: { id: string; name: string };
  to: { id: string; name: string };
  message: string;
  location: string | null;
  ringSeconds: number;
  response: StaffAlertResponse | null;
  respondedAt: string | null;
  createdAt: string;
}

export interface NoticeView {
  id: string;
  kind: StoreNoticeKind;
  title: string;
  body: string;
  pinned: boolean;
  author: { id: string; name: string } | null;
  likeCount: number;
  likedByMe: boolean;
  /** Built-in SOPs shown until the store writes its own; read-only. */
  builtIn: boolean;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface ChatMessageView {
  id: string;
  from: { id: string; name: string };
  mine: boolean;
  body: string;
  at: string;
}

export interface ChatThreadView {
  /** `store`, or the other person's user id. */
  thread: string;
  kind: 'channel' | 'direct';
  title: string;
  lastMessage: ChatMessageView | null;
  unread: number;
}

const DEFAULT_SOPS: readonly { title: string; body: string }[] = [
  {
    title: 'Opening the store',
    body:
      'Punch in. Switch the store to Open only after the counters are stocked. Check the ' +
      'Low Stock list and the pending orders before the first customer arrives.',
  },
  {
    title: 'Picking and packing an online order',
    body:
      'Start Pick, collect every item, check expiry dates, then Mark Packed. If an item is ' +
      'missing, edit the order items before marking it ready — never send a short bag.',
  },
  {
    title: 'Handing over to the delivery partner',
    body:
      'Match the order number on the bag with the rider’s screen. Hand over only sealed bags. ' +
      'The order moves to Picked Up when the rider confirms it.',
  },
  {
    title: 'Counter billing (POS)',
    body:
      'Enter the customer’s mobile number, scan or search each item, choose Cash, UPI or Card, ' +
      'then Generate Bill. Cash tendered must cover the total. Voids need a manager.',
  },
  {
    title: 'Safety and hygiene',
    body:
      'Keep fire exits clear, wear gloves for loose produce, store chilled items within 15 ' +
      'minutes of delivery, and report any spill or damage to the manager at once.',
  },
];

type UserLean = { _id: Types.ObjectId; name: string; role: Role; vendorId?: Types.ObjectId | null };

/**
 * ════════════════════════════════════════════════════════════════════════
 *  STORE FLOOR — communication: pager, notice board & SOPs, floor chat
 * ════════════════════════════════════════════════════════════════════════
 *
 * Everything is inside one store. A summon, a note or a direct message
 * may only target a member of the caller's OWN store (owner or active
 * staff); any other id is a 404, so ids from another store cannot even
 * be probed.
 */
@Injectable()
export class FloorCommsService {
  constructor(
    @InjectModel(User.name) private readonly users: Model<UserDocument>,
    @InjectModel(Vendor.name) private readonly vendors: Model<VendorDocument>,
    @InjectModel(StaffAlert.name) private readonly alerts: Model<StaffAlertDocument>,
    @InjectModel(StoreNotice.name) private readonly notices: Model<StoreNoticeDocument>,
    @InjectModel(TeamMessage.name) private readonly messages: Model<TeamMessageDocument>,
    @InjectModel(TeamThreadRead.name) private readonly reads: Model<TeamThreadReadDocument>,
    private readonly notifications: NotificationsService,
    private readonly realtime: RealtimeService,
  ) {}

  // ──────────────────────────────────────────────────────────────────
  //  Pager
  // ──────────────────────────────────────────────────────────────────

  async summon(
    vendorScope: string,
    actor: JwtUser,
    targetId: string,
    dto: SummonDto,
  ): Promise<AlertView> {
    const target = await this.mustFindMember(vendorScope, targetId);
    if (target._id.toString() === actor.sub) {
      throw new BadRequestException('You cannot summon yourself.');
    }
    const from = await this.mustFindMember(vendorScope, actor.sub);
    const alert = await this.alerts.create({
      vendorId: scopeId(vendorScope),
      fromUserId: from._id,
      toUserId: target._id,
      kind: StaffAlertKind.SUMMON,
      message: dto.message?.trim() || 'Please come to the cabin',
      location: dto.location?.trim() ?? null,
    });

    const event = NotificationTemplates.staffSummon(from.name, alert.message, alert.location ?? null);
    await this.notifications.notify(target._id.toString(), {
      ...event,
      data: { ...event.data, alertId: alert._id.toString(), ringSeconds: SUMMON_RING_SECONDS },
    });
    return toAlert(alert.toObject() as AlertLean, new Map([
      [from._id.toString(), from.name],
      [target._id.toString(), target.name],
    ]));
  }

  /** A floor note to some or all employees. No ring. */
  async note(vendorScope: string, actor: JwtUser, dto: FloorNoteDto): Promise<{ sent: number }> {
    const vendorId = scopeId(vendorScope);
    const from = await this.mustFindMember(vendorScope, actor.sub);

    const filter: Record<string, unknown> = { role: Role.STAFF, vendorId, status: UserStatus.ACTIVE };
    if (dto.staffIds) filter._id = { $in: dto.staffIds.map((id) => new Types.ObjectId(id)) };
    const targets = (
      await this.users.find(filter).select('_id').lean<{ _id: Types.ObjectId }[]>().exec()
    ).filter((target) => target._id.toString() !== actor.sub);
    if (dto.staffIds && targets.length !== dto.staffIds.filter((id) => id !== actor.sub).length) {
      throw new NotFoundException('One or more staff members were not found in this store.');
    }

    const message = dto.message.trim();
    const location = dto.location?.trim() ?? null;
    if (targets.length > 0) {
      await this.alerts.insertMany(
        targets.map((target) => ({
          vendorId,
          fromUserId: from._id,
          toUserId: target._id,
          kind: StaffAlertKind.NOTE,
          message,
          location,
        })),
      );
      await this.notifications.notifyMany(
        targets.map((target) => target._id.toString()),
        NotificationTemplates.staffNotice(from.name, message, location),
      );
    }
    return { sent: targets.length };
  }

  /** Summons still ringing for me: the banner and the full-screen ring. */
  async activeAlerts(vendorScope: string, actor: JwtUser): Promise<AlertView[]> {
    const rows = await this.alerts
      .find({
        vendorId: scopeId(vendorScope),
        toUserId: new Types.ObjectId(actor.sub),
        kind: StaffAlertKind.SUMMON,
        response: null,
        createdAt: { $gte: new Date(Date.now() - SUMMON_ACTIVE_MS) },
      })
      .sort({ createdAt: -1 })
      .lean<AlertLean[]>()
      .exec();
    const names = await this.names(rows.flatMap((row) => [row.fromUserId, row.toUserId]));
    return rows.map((row) => toAlert(row, names));
  }

  async respond(
    vendorScope: string,
    actor: JwtUser,
    id: string,
    dto: RespondAlertDto,
  ): Promise<AlertView> {
    if (!Types.ObjectId.isValid(id)) throw new NotFoundException('Alert not found');
    const alert = await this.alerts
      .findOneAndUpdate(
        { _id: new Types.ObjectId(id), vendorId: scopeId(vendorScope), toUserId: new Types.ObjectId(actor.sub) },
        { $set: { response: dto.response, respondedAt: new Date() } },
        { new: true },
      )
      .lean<AlertLean | null>()
      .exec();
    if (!alert) throw new NotFoundException('Alert not found');

    if (dto.response === StaffAlertResponse.ON_MY_WAY && alert.kind === StaffAlertKind.SUMMON) {
      const me = await this.users.findById(actor.sub).select('name').lean<{ name: string } | null>().exec();
      await this.notifications.notify(alert.fromUserId.toString(), {
        ...NotificationTemplates.staffNotice(me?.name ?? 'Your colleague', 'On my way.', alert.location ?? null),
        data: { alertId: id, response: dto.response },
      });
    }
    return toAlert(alert, await this.names([alert.fromUserId, alert.toUserId]));
  }

  /** `staff.manage`: the Floor Summons & Alert Log. */
  async alertLog(vendorScope: string, query: PaginationQueryDto): Promise<Paginated<AlertView>> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const filter = { vendorId: scopeId(vendorScope) };
    const [rows, total] = await Promise.all([
      this.alerts
        .find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean<AlertLean[]>()
        .exec(),
      this.alerts.countDocuments(filter).exec(),
    ]);
    const names = await this.names(rows.flatMap((row) => [row.fromUserId, row.toUserId]));
    return paginate(rows.map((row) => toAlert(row, names)), total, page, limit);
  }

  // ──────────────────────────────────────────────────────────────────
  //  Notice board & SOPs
  // ──────────────────────────────────────────────────────────────────

  async listNotices(
    vendorScope: string,
    actor: JwtUser,
    query: ListNoticesQueryDto,
  ): Promise<NoticeView[]> {
    const kind = query.kind ?? StoreNoticeKind.NOTICE;
    const rows = await this.notices
      .find({ vendorId: scopeId(vendorScope), kind })
      .sort({ pinned: -1, createdAt: -1 })
      .limit(100)
      .lean<NoticeLean[]>()
      .exec();

    if (rows.length === 0 && kind === StoreNoticeKind.SOP) {
      return DEFAULT_SOPS.map((sop, index) => ({
        id: `default-sop-${index + 1}`,
        kind: StoreNoticeKind.SOP,
        title: sop.title,
        body: sop.body,
        pinned: false,
        author: null,
        likeCount: 0,
        likedByMe: false,
        builtIn: true,
        createdAt: null,
        updatedAt: null,
      }));
    }

    const names = await this.names(rows.map((row) => row.authorId));
    return rows.map((row) => toNotice(row, actor.sub, names));
  }

  async createNotice(vendorScope: string, actor: JwtUser, dto: CreateNoticeDto): Promise<NoticeView> {
    const vendorId = scopeId(vendorScope);
    const notice = await this.notices.create({
      vendorId,
      kind: dto.kind,
      title: dto.title.trim(),
      body: dto.body.trim(),
      pinned: dto.pinned ?? false,
      authorId: new Types.ObjectId(actor.sub),
      likedBy: [],
    });

    if (dto.kind === StoreNoticeKind.NOTICE) {
      const staff = await this.users
        .find({ role: Role.STAFF, vendorId, status: UserStatus.ACTIVE })
        .select('_id')
        .lean<{ _id: Types.ObjectId }[]>()
        .exec();
      await this.notifications.notifyMany(
        staff.map((row) => row._id.toString()).filter((id) => id !== actor.sub),
        { ...NotificationTemplates.noticePosted(notice.title), data: { noticeId: notice._id.toString() } },
      );
    }

    const lean = notice.toObject() as NoticeLean;
    return toNotice(lean, actor.sub, await this.names([lean.authorId]));
  }

  async updateNotice(
    vendorScope: string,
    actor: JwtUser,
    id: string,
    dto: UpdateNoticeDto,
  ): Promise<NoticeView> {
    const set: Record<string, unknown> = {};
    if (dto.title !== undefined) set.title = dto.title.trim();
    if (dto.body !== undefined) set.body = dto.body.trim();
    if (dto.pinned !== undefined) set.pinned = dto.pinned;
    const notice = await this.notices
      .findOneAndUpdate(this.noticeFilter(vendorScope, id), { $set: set }, { new: true })
      .lean<NoticeLean | null>()
      .exec();
    if (!notice) throw new NotFoundException('Notice not found');
    return toNotice(notice, actor.sub, await this.names([notice.authorId]));
  }

  async deleteNotice(vendorScope: string, id: string): Promise<{ deleted: true }> {
    const result = await this.notices.deleteOne(this.noticeFilter(vendorScope, id)).exec();
    if (result.deletedCount !== 1) throw new NotFoundException('Notice not found');
    return { deleted: true };
  }

  /** Toggles the caller's like. */
  async toggleLike(
    vendorScope: string,
    actor: JwtUser,
    id: string,
  ): Promise<{ liked: boolean; likeCount: number }> {
    const me = new Types.ObjectId(actor.sub);
    const filter = this.noticeFilter(vendorScope, id);
    const existing = await this.notices.findOne(filter).select('likedBy').lean<{ likedBy: Types.ObjectId[] } | null>().exec();
    if (!existing) throw new NotFoundException('Notice not found');

    const liked = !existing.likedBy.some((userId) => userId.equals(me));
    const updated = await this.notices
      .findOneAndUpdate(filter, liked ? { $addToSet: { likedBy: me } } : { $pull: { likedBy: me } }, { new: true })
      .select('likedBy')
      .lean<{ likedBy: Types.ObjectId[] } | null>()
      .exec();
    return { liked, likeCount: updated?.likedBy.length ?? 0 };
  }

  // ──────────────────────────────────────────────────────────────────
  //  Floor chat — REST with a realtime push. `GET` the history, `POST`
  //  to send; every other person in the thread gets `team.message` on
  //  their user room the moment it is stored.
  // ──────────────────────────────────────────────────────────────────

  async threads(vendorScope: string, actor: JwtUser): Promise<ChatThreadView[]> {
    const vendorId = scopeId(vendorScope);
    const me = actor.sub;
    const myThreads = await this.messages
      .aggregate<{ _id: string; last: TeamMessageLean }>([
        {
          $match: {
            vendorId,
            $or: [{ thread: STORE_THREAD }, { thread: { $regex: `^dm:(.*:)?${me}(:|$)` } }],
          },
        },
        { $sort: { createdAt: -1 } },
        { $group: { _id: '$thread', last: { $first: '$$ROOT' } } },
      ])
      .exec();

    const store = await this.vendors.findById(vendorId).select('storeName').lean<{ storeName: string } | null>().exec();
    const otherIds = myThreads
      .filter((row) => row._id !== STORE_THREAD)
      .map((row) => otherParty(row._id, me))
      .filter((id): id is string => id !== null);
    const names = await this.names([
      ...otherIds.map((id) => new Types.ObjectId(id)),
      ...myThreads.map((row) => row.last.fromUserId),
    ]);

    const reads = await this.reads
      .find({ userId: new Types.ObjectId(me), thread: { $in: myThreads.map((row) => row._id) } })
      .lean<{ thread: string; lastReadAt: Date }[]>()
      .exec();
    const readAt = new Map(reads.map((row) => [row.thread, row.lastReadAt]));

    const views: ChatThreadView[] = await Promise.all(
      myThreads.map(async (row) => {
        const since = readAt.get(row._id) ?? new Date(0);
        const unread = await this.messages
          .countDocuments({
            vendorId,
            thread: row._id,
            createdAt: { $gt: since },
            fromUserId: { $ne: new Types.ObjectId(me) },
          })
          .exec();
        const other = otherParty(row._id, me);
        return {
          thread: row._id === STORE_THREAD ? STORE_THREAD : (other ?? row._id),
          kind: row._id === STORE_THREAD ? ('channel' as const) : ('direct' as const),
          title: row._id === STORE_THREAD ? (store?.storeName ?? 'Store floor') : (names.get(other ?? '') ?? 'Colleague'),
          lastMessage: toChat(row.last, me, names),
          unread,
        };
      }),
    );

    // The store channel is always listed, even before its first message.
    if (!views.some((view) => view.thread === STORE_THREAD)) {
      views.push({
        thread: STORE_THREAD,
        kind: 'channel',
        title: store?.storeName ?? 'Store floor',
        lastMessage: null,
        unread: 0,
      });
    }
    return views.sort(
      (a, b) => (b.lastMessage?.at ?? '').localeCompare(a.lastMessage?.at ?? ''),
    );
  }

  async history(
    vendorScope: string,
    actor: JwtUser,
    other: string | null,
    query: ChatHistoryQueryDto,
  ): Promise<ChatMessageView[]> {
    const thread = await this.threadKey(vendorScope, actor, other);
    const vendorId = scopeId(vendorScope);
    const filter: Record<string, unknown> = { vendorId, thread };
    if (query.before) filter.createdAt = { $lt: new Date(query.before) };

    const rows = await this.messages
      .find(filter)
      .sort({ createdAt: -1 })
      .limit(query.limit ?? 50)
      .lean<TeamMessageLean[]>()
      .exec();

    if (!query.before) {
      await this.reads
        .updateOne(
          { userId: new Types.ObjectId(actor.sub), thread },
          { $set: { vendorId, lastReadAt: new Date() } },
          { upsert: true },
        )
        .exec();
    }

    const names = await this.names(rows.map((row) => row.fromUserId));
    return rows.reverse().map((row) => toChat(row, actor.sub, names));
  }

  async send(
    vendorScope: string,
    actor: JwtUser,
    other: string | null,
    dto: ChatMessageDto,
  ): Promise<ChatMessageView> {
    const thread = await this.threadKey(vendorScope, actor, other);
    const vendorId = scopeId(vendorScope);
    const message = await this.messages.create({
      vendorId,
      thread,
      fromUserId: new Types.ObjectId(actor.sub),
      body: dto.body.trim(),
    });
    await this.reads
      .updateOne(
        { userId: new Types.ObjectId(actor.sub), thread },
        { $set: { vendorId, lastReadAt: message.createdAt } },
        { upsert: true },
      )
      .exec();

    const me = await this.users.findById(actor.sub).select('name').lean<{ name: string } | null>().exec();
    const fromName = me?.name ?? '';
    const recipients =
      thread === STORE_THREAD
        ? (await this.memberIds(vendorId)).filter((id) => id !== actor.sub)
        : [other as string];
    for (const userId of recipients) {
      this.realtime.emitToUser(userId, 'team.message', {
        thread: thread === STORE_THREAD ? STORE_THREAD : actor.sub,
        id: message._id.toString(),
        fromUserId: actor.sub,
        fromName,
        body: message.body,
        at: message.createdAt.toISOString(),
      });
    }

    return toChat(message.toObject() as TeamMessageLean, actor.sub, new Map([[actor.sub, fromName]]));
  }

  // ──────────────────────────────────────────────────────────────────

  private async threadKey(vendorScope: string, actor: JwtUser, other: string | null): Promise<string> {
    if (other === null) return STORE_THREAD;
    if (other === actor.sub) throw new BadRequestException('You cannot message yourself.');
    await this.mustFindMember(vendorScope, other);
    return `dm:${[actor.sub, other].sort().join(':')}`;
  }

  private noticeFilter(vendorScope: string, id: string): Record<string, unknown> {
    if (!Types.ObjectId.isValid(id)) throw new NotFoundException('Notice not found');
    return { _id: new Types.ObjectId(id), vendorId: scopeId(vendorScope) };
  }

  /** The owner, or an ACTIVE employee, of this store. Anyone else is a 404. */
  private async mustFindMember(vendorScope: string, id: string): Promise<UserLean> {
    if (!Types.ObjectId.isValid(id)) throw new NotFoundException('Team member not found');
    const vendorId = scopeId(vendorScope);
    const user = await this.users
      .findOne({ _id: new Types.ObjectId(id), vendorId, status: UserStatus.ACTIVE, role: { $in: [Role.VENDOR, Role.STAFF] } })
      .select('name role vendorId')
      .lean<UserLean | null>()
      .exec();
    if (user) return user;

    // The owner's own user may not carry `vendorId`; the store's `ownerId` decides.
    const vendor = await this.vendors.findById(vendorId).select('ownerId').lean<{ ownerId: Types.ObjectId } | null>().exec();
    if (vendor?.ownerId.toString() === id) {
      const owner = await this.users.findById(id).select('name role vendorId').lean<UserLean | null>().exec();
      if (owner) return owner;
    }
    throw new NotFoundException('Team member not found');
  }

  private async memberIds(vendorId: Types.ObjectId): Promise<string[]> {
    const [vendor, staff] = await Promise.all([
      this.vendors.findById(vendorId).select('ownerId').lean<{ ownerId: Types.ObjectId } | null>().exec(),
      this.users
        .find({ role: Role.STAFF, vendorId, status: UserStatus.ACTIVE })
        .select('_id')
        .lean<{ _id: Types.ObjectId }[]>()
        .exec(),
    ]);
    const ids = staff.map((row) => row._id.toString());
    if (vendor) ids.push(vendor.ownerId.toString());
    return [...new Set(ids)];
  }

  private async names(ids: Types.ObjectId[]): Promise<Map<string, string>> {
    if (ids.length === 0) return new Map();
    const rows = await this.users
      .find({ _id: { $in: ids } })
      .select('name')
      .lean<{ _id: Types.ObjectId; name: string }[]>()
      .exec();
    return new Map(rows.map((row) => [row._id.toString(), row.name]));
  }
}

// ── Mapping ─────────────────────────────────────────────────────────────

type AlertLean = StaffAlert & { _id: Types.ObjectId };
type NoticeLean = StoreNotice & { _id: Types.ObjectId; createdAt?: Date; updatedAt?: Date };
type TeamMessageLean = TeamMessage & { _id: Types.ObjectId };

function toAlert(row: AlertLean, names: Map<string, string>): AlertView {
  const from = row.fromUserId.toString();
  const to = row.toUserId.toString();
  return {
    id: row._id.toString(),
    kind: row.kind,
    from: { id: from, name: names.get(from) ?? '' },
    to: { id: to, name: names.get(to) ?? '' },
    message: row.message,
    location: row.location ?? null,
    ringSeconds: row.kind === StaffAlertKind.SUMMON ? SUMMON_RING_SECONDS : 0,
    response: row.response ?? null,
    respondedAt: iso(row.respondedAt),
    createdAt: new Date(row.createdAt).toISOString(),
  };
}

function toNotice(row: NoticeLean, me: string, names: Map<string, string>): NoticeView {
  const author = row.authorId.toString();
  return {
    id: row._id.toString(),
    kind: row.kind,
    title: row.title,
    body: row.body,
    pinned: row.pinned ?? false,
    author: { id: author, name: names.get(author) ?? '' },
    likeCount: row.likedBy?.length ?? 0,
    likedByMe: (row.likedBy ?? []).some((id) => id.toString() === me),
    builtIn: false,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
}

function toChat(row: TeamMessageLean, me: string, names: Map<string, string>): ChatMessageView {
  const from = row.fromUserId.toString();
  return {
    id: row._id.toString(),
    from: { id: from, name: names.get(from) ?? '' },
    mine: from === me,
    body: row.body,
    at: new Date(row.createdAt).toISOString(),
  };
}

/** The other user id in a `dm:a:b` key, or null for the store channel. */
function otherParty(thread: string, me: string): string | null {
  if (!thread.startsWith('dm:')) return null;
  const [a, b] = thread.slice(3).split(':');
  return a === me ? b : a;
}
