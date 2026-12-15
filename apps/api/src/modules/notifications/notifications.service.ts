import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';

import { Paginated, paginate } from '../../common/dto/paginated';
import {
  Notification,
  NotificationCategory,
  NotificationDocument,
  NotificationType,
} from '../../database/schemas/notification.schema';
import {
  NotificationChannel,
  NotificationOutbox,
  NotificationOutboxDocument,
  OutboxStatus,
} from '../../database/schemas/notification-outbox.schema';
import {
  NotificationPrefs,
  User,
  UserDocument,
} from '../../database/schemas/user.schema';
import { RealtimeService } from '../../realtime/realtime.service';
import { ListNotificationsQueryDto, UpdateNotificationPrefsDto } from './dto';
import { NotificationEvent } from './templates';

export interface NotificationRow {
  id: string;
  type: NotificationType;
  title: string;
  body: string;
  data: Record<string, unknown> | null;
  readAt: string | null;
  createdAt: string;
}

interface NotificationLean {
  _id: Types.ObjectId;
  type: NotificationType;
  title: string;
  body: string;
  data?: Record<string, unknown> | null;
  readAt?: Date | null;
  createdAt?: Date;
}

/** A user who never touched a switch gets everything. */
export const DEFAULT_NOTIFICATION_PREFS: Readonly<NotificationPrefs> = {
  push: true,
  email: true,
  sms: true,
  orderUpdates: true,
  offers: true,
};

const ORDER_TYPES: ReadonlySet<NotificationType> = new Set([
  NotificationType.ORDER_PLACED,
  NotificationType.ORDER_ACCEPTED,
  NotificationType.ORDER_READY,
  NotificationType.ORDER_OUT_FOR_DELIVERY,
  NotificationType.ORDER_DELIVERED,
  NotificationType.ORDER_CANCELLED,
  NotificationType.ORDER_REFUNDED,
  NotificationType.ORDER_REJECTED,
  NotificationType.ORDER_DELIVERY_FAILED,
  NotificationType.STORE_NEW_ORDER,
  NotificationType.DELIVERY_OFFER,
]);

/** The stored types behind each tab. SYSTEM is everything else. */
export function typesFor(category: NotificationCategory): NotificationType[] {
  if (category === NotificationCategory.ORDERS) return [...ORDER_TYPES];
  if (category === NotificationCategory.OFFERS) return [NotificationType.PROMOTION];
  return Object.values(NotificationType).filter(
    (type) => !ORDER_TYPES.has(type) && type !== NotificationType.PROMOTION,
  );
}

/**
 * The external channels one event may go out on for one user.
 *
 * Two gates, both from the user's own preferences: the TOPIC (order
 * updates, offers) and then the CHANNEL (push, email, SMS). Anything that
 * is neither an order update nor an offer — wallet, KYC, generic account
 * notices — passes the topic gate unconditionally. The providers then
 * apply a third, independent gate of their own: each one no-ops when its
 * vendor keys are not configured.
 */
export function channelsFor(
  type: NotificationType,
  prefs: NotificationPrefs,
): NotificationChannel[] {
  if (ORDER_TYPES.has(type) && !prefs.orderUpdates) return [];
  if (type === NotificationType.PROMOTION && !prefs.offers) return [];

  const channels: NotificationChannel[] = [];
  if (prefs.email) channels.push(NotificationChannel.EMAIL);
  if (prefs.sms) channels.push(NotificationChannel.SMS);
  if (prefs.push) channels.push(NotificationChannel.PUSH);
  return channels;
}

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    @InjectModel(Notification.name)
    private readonly notifications: Model<NotificationDocument>,
    @InjectModel(NotificationOutbox.name)
    private readonly outbox: Model<NotificationOutboxDocument>,
    @InjectModel(User.name) private readonly users: Model<UserDocument>,
    private readonly realtime: RealtimeService,
  ) {}

  // ──────────────────────────────────────────────────────────────────
  //  THE fan-out
  // ──────────────────────────────────────────────────────────────────

  /**
   * Fans one event out to every channel this user has available.
   *
   * IN-APP is unconditional and finishes before this resolves: the
   * `Notification` row is written and `notification.created` is emitted
   * to `user:{userId}` through the existing `RealtimeService` — no new
   * gateway, no new room, both already shaped for this event (see
   * `realtime.events.ts`).
   *
   * EMAIL / SMS / PUSH are queued as `NotificationOutbox` rows and
   * returned to immediately — nothing here calls a provider or awaits a
   * network round trip. `NotificationOutboxSweeperService` drains them
   * on its own interval. That split is what keeps a slow SendGrid call
   * from ever holding an order API open.
   *
   * Never throws: a broken notification path must not be the reason an
   * order placement, an accept, or a delivery transition fails. Errors
   * are logged and swallowed, exactly as `RealtimeService.emit` already
   * does one layer down.
   */
  async notify(
    userId: string,
    event: NotificationEvent,
    options: { dedupeKey?: string } = {},
  ): Promise<boolean> {
    if (!Types.ObjectId.isValid(userId)) {
      this.logger.error(`notify() called with a malformed userId: "${userId}"`);
      return false;
    }

    try {
      let doc: NotificationDocument;
      try {
        doc = await this.notifications.create({
          userId: new Types.ObjectId(userId),
          type: event.type,
          title: event.title,
          body: event.body,
          data: event.data ?? null,
          ...(options.dedupeKey ? { dedupeKey: options.dedupeKey } : {}),
        });
      } catch (error) {
        // Already told this user about this exact event — another process
        // (or a replay) got there first. Not an error; nothing to send.
        if (options.dedupeKey && isDuplicateKey(error)) return false;
        throw error;
      }

      this.realtime.emitToUser(userId, 'notification.created', {
        id: doc._id.toString(),
        type: doc.type,
        title: doc.title,
        body: doc.body,
        data: doc.data ?? {},
      });

      await this.enqueueOutbox(doc);
      return true;
    } catch (error) {
      this.logger.error(
        `notify() failed for user ${userId}: ` +
          `${error instanceof Error ? error.message : String(error)}`,
      );
      return false;
    }
  }

  private async enqueueOutbox(doc: NotificationDocument): Promise<void> {
    const prefs = await this.prefsOf(doc.userId);
    const channels = channelsFor(doc.type, prefs);
    if (channels.length === 0) return;

    const payload = {
      title: doc.title,
      body: doc.body,
      // `type` and the inbox id ride along so a push handler can tell a
      // summon from an order update and open the right screen.
      data: { ...(doc.data ?? {}), type: doc.type, notificationId: doc._id.toString() },
    };
    const now = new Date();

    try {
      await this.outbox.insertMany(
        channels.map((channel) => ({
          userId: doc.userId,
          notificationId: doc._id,
          channel,
          status: OutboxStatus.PENDING,
          attempts: 0,
          nextAttemptAt: now,
          payload,
        })),
        { ordered: false },
      );
    } catch (error) {
      // The in-app row above already landed and was already emitted —
      // losing the outbox rows means email/SMS/push miss this one event,
      // not that the customer never hears about it at all.
      this.logger.error(
        `Failed to enqueue outbox rows for notification ${doc._id.toString()}: ` +
          `${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  // ──────────────────────────────────────────────────────────────────
  //  Customer-facing API
  // ──────────────────────────────────────────────────────────────────

  /** The same event to several users — one store's owner and staff, say. */
  async notifyMany(
    userIds: readonly string[],
    event: NotificationEvent,
    options: { dedupeKey?: string } = {},
  ): Promise<void> {
    await Promise.all(
      [...new Set(userIds)].map((userId) => this.notify(userId, event, options)),
    );
  }

  /** `GET /notifications?page=&limit=&unreadOnly=&category=` — the caller's own, newest first. */
  async list(
    userId: string,
    query: ListNotificationsQueryDto,
  ): Promise<Paginated<NotificationRow>> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const filter: Record<string, unknown> = { userId: new Types.ObjectId(userId) };
    if (query.unreadOnly === true) filter.readAt = null;
    if (query.category) filter.type = { $in: typesFor(query.category) };

    const [docs, total] = await Promise.all([
      this.notifications
        .find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean<NotificationLean[]>()
        .exec(),
      this.notifications.countDocuments(filter).exec(),
    ]);

    return paginate(docs.map(toRow), total, page, limit);
  }

  /** `GET /notifications/unread-count`. */
  async unreadCount(userId: string): Promise<{ count: number }> {
    const count = await this.notifications
      .countDocuments({ userId: new Types.ObjectId(userId), readAt: null })
      .exec();
    return { count };
  }

  /**
   * `PATCH /notifications/:id/read`.
   *
   * The controller already carries `@Owns({ model: 'Notification', field:
   * 'userId' })`, so `ResourceOwnerGuard` has already turned another
   * user's notification id into a 404 before this runs. The `userId`
   * clause here is kept anyway — the same defence-in-depth every other
   * service in this codebase applies at its own filter (see
   * `VendorInventoryService.applyAdjustment`), so ownership is never
   * enforced in exactly one place.
   */
  async markRead(userId: string, id: string): Promise<NotificationRow> {
    if (!Types.ObjectId.isValid(id)) {
      throw new NotFoundException('Notification not found');
    }

    const doc = await this.notifications
      .findOne({ _id: new Types.ObjectId(id), userId: new Types.ObjectId(userId) })
      .exec();

    if (!doc) throw new NotFoundException('Notification not found');

    if (!doc.readAt) {
      doc.readAt = new Date();
      await doc.save();
    }

    return toRow(doc);
  }

  /** `POST /notifications/read-all`. */
  async markAllRead(userId: string): Promise<{ updated: number }> {
    const result = await this.notifications
      .updateMany(
        { userId: new Types.ObjectId(userId), readAt: null },
        { $set: { readAt: new Date() } },
      )
      .exec();

    return { updated: result.modifiedCount };
  }

  /**
   * `DELETE /notifications/:id`. Ownership is checked twice, exactly as in
   * `markRead`: once by `@Owns` on the route, once in this filter.
   */
  async remove(userId: string, id: string): Promise<{ deleted: true }> {
    if (!Types.ObjectId.isValid(id)) {
      throw new NotFoundException('Notification not found');
    }

    const result = await this.notifications
      .deleteOne({ _id: new Types.ObjectId(id), userId: new Types.ObjectId(userId) })
      .exec();

    if (result.deletedCount === 0) throw new NotFoundException('Notification not found');
    return { deleted: true };
  }

  /** `DELETE /notifications` — clears the caller's whole inbox. */
  async clearAll(userId: string): Promise<{ deleted: number }> {
    const result = await this.notifications
      .deleteMany({ userId: new Types.ObjectId(userId) })
      .exec();
    return { deleted: result.deletedCount };
  }

  // ──────────────────────────────────────────────────────────────────
  //  Preferences
  // ──────────────────────────────────────────────────────────────────

  /** `GET /notifications/preferences`. */
  async getPrefs(userId: string): Promise<NotificationPrefs> {
    return this.prefsOf(new Types.ObjectId(userId));
  }

  /**
   * `PATCH /notifications/preferences`. Only the switches sent change; the
   * stored object is always complete, so a reader never has to merge
   * defaults over a half-written row.
   */
  async updatePrefs(
    userId: string,
    dto: UpdateNotificationPrefsDto,
  ): Promise<NotificationPrefs> {
    const id = new Types.ObjectId(userId);
    const next: NotificationPrefs = { ...(await this.prefsOf(id)) };
    for (const key of Object.keys(DEFAULT_NOTIFICATION_PREFS) as (keyof NotificationPrefs)[]) {
      const value = dto[key];
      if (typeof value === 'boolean') next[key] = value;
    }

    await this.users.updateOne({ _id: id }, { $set: { notificationPrefs: next } }).exec();
    return next;
  }

  private async prefsOf(userId: Types.ObjectId): Promise<NotificationPrefs> {
    const user = await this.users
      .findById(userId)
      .select('notificationPrefs')
      .lean<{ notificationPrefs?: Partial<NotificationPrefs> | null } | null>()
      .exec();
    return { ...DEFAULT_NOTIFICATION_PREFS, ...(user?.notificationPrefs ?? {}) };
  }
}

function toRow(doc: NotificationLean | NotificationDocument): NotificationRow {
  return {
    id: doc._id.toString(),
    type: doc.type,
    title: doc.title,
    body: doc.body,
    data: doc.data ?? null,
    readAt: doc.readAt ? new Date(doc.readAt).toISOString() : null,
    createdAt: doc.createdAt ? new Date(doc.createdAt).toISOString() : new Date().toISOString(),
  };
}

function isDuplicateKey(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === 11000
  );
}
