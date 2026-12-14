import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';

import {
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
} from '../../common/constants/order-status.enum';
import { Permission } from '../../common/constants/permissions';
import { Role } from '../../common/constants/roles.enum';
import { storeTeamWith } from '../../common/utils/store-team';
import { NotificationType } from '../../database/schemas/notification.schema';
import { Order, OrderDocument } from '../../database/schemas/order.schema';
import { User, UserDocument } from '../../database/schemas/user.schema';
import { Vendor, VendorDocument } from '../../database/schemas/vendor.schema';
import { RealtimeService } from '../../realtime/realtime.service';
import { NotificationsService } from './notifications.service';
import { NotificationEvent, NotificationTemplates } from './templates';

/** The slice of an order this service reads. */
export interface NotifiableOrder {
  _id: Types.ObjectId;
  orderNo: string;
  customerId: Types.ObjectId;
  vendorId: Types.ObjectId;
  status: OrderStatus;
  items?: unknown[];
  pricing?: { grandTotal?: number };
  payment: { method: PaymentMethod; status: PaymentStatus; refundedAmount?: number };
  statusHistory?: unknown[];
  cancellation?: { by?: Role | null; reason?: string | null } | null;
  placedAt?: Date;
}

const CAPTURED: readonly PaymentStatus[] = [
  PaymentStatus.AUTHORIZED,
  PaymentStatus.PAID,
  PaymentStatus.PARTIALLY_REFUNDED,
  PaymentStatus.REFUNDED,
];

const RETRY_MS = 5_000;

/**
 * ════════════════════════════════════════════════════════════════════════
 *  ORDER NOTIFICATIONS
 * ════════════════════════════════════════════════════════════════════════
 *
 * Tells the customer and the store about every order transition, from
 * ONE place: a MongoDB change stream on `orders`. Transitions happen in
 * the checkout, the payment webhook, the vendor console, the rider app,
 * the admin console and three sweepers; wiring a call into each of them
 * is how one of them gets forgotten.
 *
 * Every notification carries a `dedupeKey` built from the order id, the
 * status and the length of its history, and `Notification` has a unique
 * index on it. Two API processes watching the same stream, or a replay
 * after a reconnect, therefore produce one notification, not two.
 *
 * Off in `env=test`; the integration tests call `handle()` directly.
 */
@Injectable()
export class OrderNotifierService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(OrderNotifierService.name);
  private stream: ReturnType<Model<OrderDocument>['watch']> | null = null;
  private retry: NodeJS.Timeout | null = null;
  private stopped = false;

  constructor(
    @InjectModel(Order.name) private readonly orders: Model<OrderDocument>,
    @InjectModel(Vendor.name) private readonly vendors: Model<VendorDocument>,
    @InjectModel(User.name) private readonly users: Model<UserDocument>,
    private readonly notifications: NotificationsService,
    private readonly realtime: RealtimeService,
    private readonly config: ConfigService,
  ) {}

  onApplicationBootstrap(): void {
    if (this.config.getOrThrow<string>('env') === 'test') return;
    this.open();
  }

  async onModuleDestroy(): Promise<void> {
    this.stopped = true;
    if (this.retry) clearTimeout(this.retry);
    await this.stream?.close().catch(() => undefined);
  }

  private open(): void {
    try {
      this.stream = this.orders.watch(
        [{ $match: { operationType: { $in: ['insert', 'update', 'replace'] } } }],
        { fullDocument: 'updateLookup' },
      );
    } catch (error) {
      this.scheduleReopen(error);
      return;
    }

    this.stream.on('change', (change: Record<string, unknown>) => {
      if (!touchesStatus(change)) return;
      const order = change.fullDocument as NotifiableOrder | undefined;
      if (!order) return;
      this.handle(order).catch((error: unknown) =>
        this.logger.error(
          `Order notification failed for ${order.orderNo}: ` +
            `${error instanceof Error ? error.message : String(error)}`,
        ),
      );
    });
    this.stream.on('error', (error: unknown) => this.scheduleReopen(error));
  }

  private scheduleReopen(error: unknown): void {
    this.logger.warn(
      `Order change stream unavailable, retrying in ${RETRY_MS / 1000}s: ` +
        `${error instanceof Error ? error.message : String(error)}`,
    );
    void this.stream?.close().catch(() => undefined);
    this.stream = null;
    if (this.stopped) return;
    this.retry = setTimeout(() => this.open(), RETRY_MS);
  }

  /** Everything one order's current state owes its customer and store. */
  async handle(order: NotifiableOrder): Promise<void> {
    const id = order._id.toString();
    const customer = order.customerId.toString();
    const online = order.payment.method === PaymentMethod.ONLINE;
    const paid = !online || CAPTURED.includes(order.payment.status);
    const failed =
      order.status === OrderStatus.CANCELLED || order.status === OrderStatus.REJECTED;
    const with_ = (event: NotificationEvent): NotificationEvent => ({
      ...event,
      data: { ...(event.data ?? {}), orderId: id },
    });

    // ── Placed: COD at once, online only once the money is in ─────────
    if (paid && !failed) {
      const told = await this.notifications.notify(
        customer,
        with_(NotificationTemplates.orderPlaced(order.orderNo)),
        { dedupeKey: `order:${id}:placed` },
      );
      if (told) {
        const team = await storeTeamWith(
          this.users,
          this.vendors,
          order.vendorId,
          Permission.ORDERS_VIEW,
        );
        await this.notifications.notifyMany(
          team,
          with_(
            NotificationTemplates.storeNewOrder(
              order.orderNo,
              order.items?.length ?? 0,
              order.pricing?.grandTotal ?? 0,
            ),
          ),
          { dedupeKey: `order:${id}:placed` },
        );
        this.realtime.emitToVendor(order.vendorId.toString(), 'order.created', {
          orderId: id,
          orderNo: order.orderNo,
          itemCount: order.items?.length ?? 0,
          total: order.pricing?.grandTotal ?? 0,
          placedAt: (order.placedAt ?? new Date()).toISOString(),
        });
      }
    }

    // ── The status itself ─────────────────────────────────────────────
    // An online order nobody has paid for yet is not news to anyone,
    // except when it is cancelled for exactly that reason.
    if (paid || order.status === OrderStatus.CANCELLED) {
      const event = this.statusEvent(order);
      if (event) {
        const dedupeKey = `order:${id}:${order.status}:${order.statusHistory?.length ?? 0}`;
        await this.notifications.notify(customer, with_(event), { dedupeKey });

        if (
          order.status === OrderStatus.CANCELLED &&
          order.cancellation?.by === Role.CUSTOMER &&
          paid
        ) {
          const team = await storeTeamWith(
            this.users,
            this.vendors,
            order.vendorId,
            Permission.ORDERS_VIEW,
          );
          await this.notifications.notifyMany(
            team,
            with_({
              type: NotificationType.STORE_NEW_ORDER,
              title: 'Order cancelled by customer',
              body: `Order ${order.orderNo} was cancelled by the customer. Stop packing it.`,
              data: { orderNo: order.orderNo },
            }),
            { dedupeKey },
          );
        }
      }
    }

    // ── Refunds ───────────────────────────────────────────────────────
    const refunded = order.payment.refundedAmount ?? 0;
    if (online && refunded > 0) {
      await this.notifications.notify(
        customer,
        with_(NotificationTemplates.orderRefunded(order.orderNo, refunded)),
        { dedupeKey: `order:${id}:refund:${refunded}` },
      );
    }
  }

  private statusEvent(order: NotifiableOrder): NotificationEvent | null {
    switch (order.status) {
      case OrderStatus.ACCEPTED:
        return NotificationTemplates.orderAccepted(order.orderNo);
      case OrderStatus.READY_FOR_PICKUP:
        return NotificationTemplates.orderReady(order.orderNo);
      case OrderStatus.OUT_FOR_DELIVERY:
        return NotificationTemplates.orderOutForDelivery(order.orderNo);
      case OrderStatus.DELIVERED:
        return NotificationTemplates.orderDelivered(order.orderNo);
      case OrderStatus.DELIVERY_FAILED:
        return NotificationTemplates.orderDeliveryFailed(order.orderNo);
      case OrderStatus.REJECTED:
        return NotificationTemplates.orderRejected(
          order.orderNo,
          order.cancellation?.reason ?? null,
        );
      case OrderStatus.CANCELLED:
        return NotificationTemplates.orderCancelled(
          order.orderNo,
          order.cancellation?.reason ?? null,
        );
      default:
        return null;
    }
  }
}

/** Inserts always; updates only when the status or payment moved. */
function touchesStatus(change: Record<string, unknown>): boolean {
  if (change.operationType !== 'update') return true;
  const fields = Object.keys(
    ((change.updateDescription as { updatedFields?: object } | undefined)?.updatedFields ??
      {}) as object,
  );
  return fields.some((field) => field === 'status' || field.startsWith('payment'));
}
