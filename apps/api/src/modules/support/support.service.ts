import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { FilterQuery, Model, Types } from 'mongoose';

import { Role } from '../../common/constants/roles.enum';
import { JwtUser } from '../../common/decorators/current-user.decorator';
import { Paginated, paginate } from '../../common/dto/paginated';
import { insertIssueWithCode } from '../../common/utils/issue-code';
import {
  DeliveryPartner,
  DeliveryPartnerDocument,
} from '../../database/schemas/delivery-partner.schema';
import {
  Issue,
  IssueDocument,
  IssuePriority,
  IssueStatus,
  IssueType,
  ISSUE_PRIORITY_RANK,
} from '../../database/schemas/issue.schema';
import { Order, OrderDocument } from '../../database/schemas/order.schema';
import { AuditService } from '../admin/audit/audit.service';
import {
  CreateTicketDto,
  ListTicketsQueryDto,
  OPEN_TICKET_STATUSES,
  TicketMessageDto,
} from './dto';

/** One person may have this many unresolved tickets at once. */
export const MAX_OPEN_TICKETS = 10;

export interface TicketRow {
  id: string;
  code: string;
  type: IssueType;
  status: IssueStatus;
  subject: string;
  order: { id: string; orderNo: string } | null;
  messageCount: number;
  lastMessageAt: string | null;
  /** True when the newest message is from support. */
  awaitingYou: boolean;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface TicketMessage {
  /** `me` for the caller, `support` for the platform team. */
  from: 'me' | 'support';
  body: string;
  at: string;
}

export interface TicketDetail extends TicketRow {
  messages: TicketMessage[];
  /** What support did, once resolved. */
  resolution: string | null;
  resolvedAt: string | null;
}

type IssueRecord = Issue & {
  _id: Types.ObjectId;
  createdAt?: Date;
  updatedAt?: Date;
};

const iso = (date?: Date | null): string | null =>
  date ? new Date(date).toISOString() : null;

/**
 * ════════════════════════════════════════════════════════════════════════
 *  HELP & LIVE CHAT — the app side of the support queue
 * ════════════════════════════════════════════════════════════════════════
 *
 * A ticket opened here is an ordinary `Issue`: it lands in the same ops
 * queue (`/admin/ops/issues`) an admin already works from, and an admin's
 * reply there comes back here as a `support` message plus a notification.
 *
 * Every read and write is filtered by `raisedByUserId = caller`. Another
 * user's ticket id is a 404, never a 403 — the same rule `@Owns` applies
 * everywhere else, so an id cannot be probed for existence.
 *
 * Nothing about the admin side leaks through: no assignee, no priority,
 * no internal admin ids. A message is `me` or `support`.
 */
@Injectable()
export class SupportService {
  constructor(
    @InjectModel(Issue.name) private readonly issues: Model<IssueDocument>,
    @InjectModel(Order.name) private readonly orders: Model<OrderDocument>,
    @InjectModel(DeliveryPartner.name)
    private readonly partners: Model<DeliveryPartnerDocument>,
    private readonly audit: AuditService,
  ) {}

  async list(actor: JwtUser, query: ListTicketsQueryDto): Promise<Paginated<TicketRow>> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const filter: FilterQuery<IssueDocument> = { raisedByUserId: new Types.ObjectId(actor.sub) };
    const group = query.status ?? query.state;
    if (group === 'open') filter.status = { $in: OPEN_TICKET_STATUSES };
    else if (group === 'closed') filter.status = { $nin: OPEN_TICKET_STATUSES };
    else if (group) filter.status = group;

    const [rows, total] = await Promise.all([
      this.issues
        .find(filter)
        .sort({ updatedAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean<IssueRecord[]>()
        .exec(),
      this.issues.countDocuments(filter).exec(),
    ]);

    const orderNos = await this.orderNumbers(rows);
    return paginate(
      rows.map((row) => toRow(row, actor.sub, orderNos)),
      total,
      page,
      limit,
    );
  }

  async findOne(actor: JwtUser, id: string): Promise<TicketDetail> {
    const issue = await this.mustFindOwn(actor, id);
    return toDetail(issue, actor.sub, await this.orderNumbers([issue]));
  }

  async create(actor: JwtUser, dto: CreateTicketDto): Promise<TicketDetail> {
    const me = new Types.ObjectId(actor.sub);
    // The web sends `message`, the mobile app `description`; same field.
    const firstMessage = (dto.message ?? dto.description ?? '').trim();
    if (!firstMessage) {
      throw new BadRequestException('Describe the problem in a few words');
    }

    const open = await this.issues
      .countDocuments({ raisedByUserId: me, status: { $in: OPEN_TICKET_STATUSES } })
      .exec();
    if (open >= MAX_OPEN_TICKETS) {
      throw new ConflictException(
        `You already have ${open} open tickets. Reply on one of those, or wait for ` +
          'support to resolve one before opening another.',
      );
    }

    const parties = await this.partiesFor(actor, dto.orderId);
    const now = new Date();
    const type = dto.type ?? IssueType.OTHER;

    const created = await insertIssueWithCode(
      this.issues,
      {
        orderId: parties.orderId,
        customerId: parties.customerId,
        vendorId: parties.vendorId,
        riderId: parties.riderId,
        type,
        priority: IssuePriority.NORMAL,
        status: IssueStatus.OPEN,
        priorityRank: ISSUE_PRIORITY_RANK[IssuePriority.NORMAL],
        subject: dto.subject.trim(),
        description: firstMessage,
        assignedToUserId: null,
        resolution: null,
        resolvedAt: null,
        resolvedBy: null,
        messages: [{ byUserId: me, byRole: actor.role, body: firstMessage, at: now }],
        raisedByUserId: me,
        raisedByRole: actor.role,
        isDemo: false,
      },
      now,
    );

    await this.audit.record({
      action: 'support.ticket.create',
      entity: 'Issue',
      entityId: created._id.toString(),
      after: { code: created.code, type, orderId: parties.orderId?.toString() ?? null },
      actor,
    });

    return this.findOne(actor, created._id.toString());
  }

  /**
   * A reply from the person who opened it. Replying on a RESOLVED ticket
   * reopens it — "that did not fix it" must reach a human. A CLOSED one
   * is final: open a new ticket.
   */
  async reply(actor: JwtUser, id: string, dto: TicketMessageDto): Promise<TicketDetail> {
    const issue = await this.mustFindOwnDoc(actor, id);
    if (issue.status === IssueStatus.CLOSED) {
      throw new ConflictException('This ticket is closed. Open a new one if you still need help.');
    }

    issue.messages.push({
      byUserId: new Types.ObjectId(actor.sub),
      byRole: actor.role,
      body: dto.body.trim(),
      at: new Date(),
    });
    if (issue.status === IssueStatus.RESOLVED) {
      issue.status = IssueStatus.OPEN;
      issue.resolvedAt = null;
      issue.resolvedBy = null;
    }
    await issue.save();

    return this.findOne(actor, id);
  }

  // ──────────────────────────────────────────────────────────────────

  /**
   * Who the ticket is about. With an `orderId`, the order must be the
   * caller's own — as its customer, its store (owner or staff) or its
   * rider. Anyone else's order is a 404.
   */
  private async partiesFor(
    actor: JwtUser,
    orderId?: string,
  ): Promise<{
    orderId: Types.ObjectId | null;
    customerId: Types.ObjectId | null;
    vendorId: Types.ObjectId | null;
    riderId: Types.ObjectId | null;
  }> {
    const me = new Types.ObjectId(actor.sub);
    const ownVendor =
      actor.vendorId && Types.ObjectId.isValid(actor.vendorId)
        ? new Types.ObjectId(actor.vendorId)
        : null;
    const base = {
      orderId: null,
      customerId: actor.role === Role.CUSTOMER ? me : null,
      vendorId: actor.role === Role.VENDOR || actor.role === Role.STAFF ? ownVendor : null,
      riderId: null as Types.ObjectId | null,
    };

    let partnerId: Types.ObjectId | null = null;
    if (actor.role === Role.DELIVERY) {
      const partner = await this.partners
        .findOne({ userId: me })
        .select('_id')
        .lean<{ _id: Types.ObjectId } | null>()
        .exec();
      partnerId = partner?._id ?? null;
      base.riderId = partnerId;
    }

    if (!orderId) return base;

    const scope: FilterQuery<OrderDocument> = { _id: new Types.ObjectId(orderId) };
    if (actor.role === Role.CUSTOMER) scope.customerId = me;
    else if (actor.role === Role.VENDOR || actor.role === Role.STAFF) scope.vendorId = ownVendor;
    else if (actor.role === Role.DELIVERY) scope.deliveryPartnerId = partnerId;
    else throw new NotFoundException('Order not found');

    const order = await this.orders
      .findOne(scope)
      .select('_id customerId vendorId deliveryPartnerId')
      .lean<{
        _id: Types.ObjectId;
        customerId: Types.ObjectId;
        vendorId: Types.ObjectId;
        deliveryPartnerId?: Types.ObjectId | null;
      } | null>()
      .exec();
    if (!order) throw new NotFoundException('Order not found');

    return {
      orderId: order._id,
      customerId: order.customerId,
      vendorId: order.vendorId,
      riderId: order.deliveryPartnerId ?? base.riderId,
    };
  }

  private async mustFindOwn(actor: JwtUser, id: string): Promise<IssueRecord> {
    if (!Types.ObjectId.isValid(id)) throw new NotFoundException('Ticket not found');
    const issue = await this.issues
      .findOne({ _id: new Types.ObjectId(id), raisedByUserId: new Types.ObjectId(actor.sub) })
      .lean<IssueRecord | null>()
      .exec();
    if (!issue) throw new NotFoundException('Ticket not found');
    return issue;
  }

  private async mustFindOwnDoc(actor: JwtUser, id: string): Promise<IssueDocument> {
    if (!Types.ObjectId.isValid(id)) throw new NotFoundException('Ticket not found');
    const issue = await this.issues
      .findOne({ _id: new Types.ObjectId(id), raisedByUserId: new Types.ObjectId(actor.sub) })
      .exec();
    if (!issue) throw new NotFoundException('Ticket not found');
    return issue;
  }

  private async orderNumbers(rows: IssueRecord[]): Promise<Map<string, string>> {
    const ids = rows.flatMap((row) => (row.orderId ? [row.orderId] : []));
    if (ids.length === 0) return new Map();
    const orders = await this.orders
      .find({ _id: { $in: ids } })
      .select('orderNo')
      .lean<{ _id: Types.ObjectId; orderNo: string }[]>()
      .exec();
    return new Map(orders.map((order) => [order._id.toString(), order.orderNo]));
  }
}

function toRow(issue: IssueRecord, me: string, orderNos: Map<string, string>): TicketRow {
  const messages = issue.messages ?? [];
  const last = messages[messages.length - 1];
  const orderId = issue.orderId?.toString() ?? null;
  return {
    id: issue._id.toString(),
    code: issue.code,
    type: issue.type,
    status: issue.status,
    subject: issue.subject,
    order: orderId ? { id: orderId, orderNo: orderNos.get(orderId) ?? '' } : null,
    messageCount: messages.length,
    lastMessageAt: last ? iso(last.at) : null,
    awaitingYou: last ? last.byUserId?.toString() !== me : false,
    createdAt: iso(issue.createdAt),
    updatedAt: iso(issue.updatedAt),
  };
}

function toDetail(issue: IssueRecord, me: string, orderNos: Map<string, string>): TicketDetail {
  return {
    ...toRow(issue, me, orderNos),
    messages: (issue.messages ?? []).map((message) => ({
      from: message.byUserId?.toString() === me ? 'me' : 'support',
      body: message.body,
      at: new Date(message.at).toISOString(),
    })),
    resolution: issue.status === IssueStatus.RESOLVED || issue.status === IssueStatus.CLOSED
      ? (issue.resolution ?? null)
      : null,
    resolvedAt: iso(issue.resolvedAt),
  };
}
