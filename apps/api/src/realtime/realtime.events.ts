import { Role } from '../common/constants/roles.enum';
import {
  OrderStatus,
  PaymentStatus,
} from '../common/constants/order-status.enum';

/**
 * ════════════════════════════════════════════════════════════════════════
 *  THE SOCKET.IO CONTRACT (§6.3)
 * ════════════════════════════════════════════════════════════════════════
 *
 * The seven events, their payload shapes and the room each one is emitted
 * to. Three frontends code against this file, so it is deliberately the
 * ONLY place an event name is written down: a typo in a string literal is
 * a silent no-op at runtime, whereas a typo in `RealtimeEvent` does not
 * compile.
 *
 * Every timestamp crosses the wire as an ISO-8601 string, never a `Date`.
 * Socket.IO serialises a Date to a string anyway; declaring it as one
 * means the browser's type and the server's type agree.
 *
 * Every money field is INTEGER PAISE.
 */

// ── Payloads ────────────────────────────────────────────────────────────

export interface OrderCreatedPayload {
  orderId: string;
  orderNo: string;
  itemCount: number;
  /** Grand total, integer paise. */
  total: number;
  placedAt: string;
}

export interface OrderAcceptedPayload {
  orderId: string;
  status: OrderStatus;
  etaMinutes: number | null;
  acceptedAt: string;
}

export interface OrderStatusChangedPayload {
  orderId: string;
  from: OrderStatus | null;
  to: OrderStatus;
  at: string;
  /**
   * `'system'` when the platform itself drove the transition — an offer
   * accepted through the assignment engine, or an order returned to the
   * pool because its rider went dark. A UI that attributes those to a
   * person is lying about who did it.
   */
  actorRole: Role | 'system';
}

export interface AssignmentWaypoint {
  /** Store name for the pickup, street line for the drop. */
  label: string;
  lat: number;
  lng: number;
}

export interface DeliveryAssignedPayload {
  assignmentId: string;
  orderId: string;
  orderNo: string;
  pickup: AssignmentWaypoint;
  drop: AssignmentWaypoint;
  /** Rider payout, integer paise. */
  payout: number;
  distanceKm: number;
  /** The offer dies at this instant — 45 seconds after it was made. */
  expiresAt: string;
}

export interface DeliveryLocationUpdatedPayload {
  orderId: string;
  lat: number;
  lng: number;
  at: string;
  etaMinutes: number | null;
}

/**
 * The customer's shared position, to the RIDER's user room only — never
 * the order room, which also holds the vendor, its staff and admins.
 * `sharing: false` (with null coordinates) means the customer stopped.
 */
export interface CustomerLocationUpdatedPayload {
  orderId: string;
  sharing: boolean;
  lat: number | null;
  lng: number | null;
  /** Metres, as reported by the customer's handset. */
  accuracy: number | null;
  at: string;
}

export interface PaymentUpdatedPayload {
  orderId: string;
  status: PaymentStatus;
  /** Integer paise. */
  amount: number;
  at: string;
}

/**
 * The rider's wallet balance changed — a pick fee charged, a top-up
 * credited, an admin adjustment, a refund.
 *
 * Emitted to `user:{riderUserId}` AFTER the transaction commits, never
 * inside it: a balance broadcast from inside an aborted transaction is a
 * number the database does not have, and a refresh takes it away again.
 */
export interface WalletUpdatedPayload {
  /** Integer paise. */
  balancePaise: number;
  /** `balancePaise <= thresholdPaise`, computed server-side. */
  lowBalance: boolean;
}

/**
 * The balance is at or below `RIDER_LOW_BALANCE_WARN_PAISE`.
 *
 * A separate event rather than a flag on `wallet.updated` so the app can
 * raise a banner exactly when it crosses, without re-deriving the
 * threshold on the client — the threshold is server configuration and
 * the client must not hold a second copy of it.
 */
export interface WalletLowBalancePayload {
  balancePaise: number;
  thresholdPaise: number;
}

/**
 * A KYC decision was made, by an admin or by the rider submitting.
 *
 * Carries NO identifier number. The whole point of `select: false` on
 * `aadhaarNumber` / `panNumber` is defeated the moment one crosses a
 * socket to every device the rider has open.
 */
export interface KycStatusChangedPayload {
  /** `KycStatus` — 'not_started' | 'submitted' | 'verified' | 'rejected'. */
  status: string;
  /** Present only on a rejection. */
  reason: string | null;
  /** ISO-8601 verification deadline while SUBMITTED, else null. */
  slaDueAt: string | null;
  at: string;
}

/** A floor-chat message, to every other person in the thread. */
export interface TeamMessagePayload {
  /** `store`, or the OTHER person's user id for a direct message. */
  thread: string;
  id: string;
  fromUserId: string;
  fromName: string;
  body: string;
  at: string;
}

export interface NotificationCreatedPayload {
  id: string;
  type: string;
  title: string;
  body: string;
  data: Record<string, unknown>;
}

// ── The map ─────────────────────────────────────────────────────────────

export interface RealtimeEventMap {
  'order.created': OrderCreatedPayload;
  'order.accepted': OrderAcceptedPayload;
  'order.status_changed': OrderStatusChangedPayload;
  'delivery.assigned': DeliveryAssignedPayload;
  'delivery.location_updated': DeliveryLocationUpdatedPayload;
  'customer.location_updated': CustomerLocationUpdatedPayload;
  'payment.updated': PaymentUpdatedPayload;
  'notification.created': NotificationCreatedPayload;
  'wallet.updated': WalletUpdatedPayload;
  'wallet.low_balance': WalletLowBalancePayload;
  'kyc.status_changed': KycStatusChangedPayload;
  'team.message': TeamMessagePayload;
}

export type RealtimeEvent = keyof RealtimeEventMap;

/**
 * Which events each room may carry.
 *
 * These unions are the §6.3 table expressed as types. `emitToOrder` will
 * not compile with `order.created` because an order room is subscribed by
 * the customer — and `order.created` is the vendor's new-work bell.
 */
export type OrderRoomEvent =
  | 'order.accepted'
  | 'order.status_changed'
  | 'delivery.location_updated'
  | 'payment.updated';

/**
 * The three wallet/KYC events are USER-room only, never order or admin.
 *
 * A rider's balance and their verification state are personal facts. The
 * order room contains the customer and the vendor, and `emitToOrder`
 * will not compile with any of them — which is the type system enforcing
 * that, rather than a comment asking nicely.
 */
export type UserRoomEvent =
  | 'delivery.assigned'
  | 'customer.location_updated'
  | 'notification.created'
  | 'wallet.updated'
  | 'wallet.low_balance'
  | 'kyc.status_changed'
  | 'team.message';

export type VendorRoomEvent = 'order.created' | 'notification.created';

export type AdminRoomEvent = 'payment.updated' | 'notification.created';

// ── Client → server messages ────────────────────────────────────────────

/** The only three messages a client may send. Everything else is ignored. */
export const CLIENT_MESSAGES = {
  ORDER_SUBSCRIBE: 'order:subscribe',
  ORDER_UNSUBSCRIBE: 'order:unsubscribe',
  RIDER_HEARTBEAT: 'rider:heartbeat',
} as const;

/** Rider heartbeat cadence, in milliseconds (§8.5). */
export const HEARTBEAT_INTERVAL_MS = 30_000;

/**
 * Two consecutive misses, plus five seconds of slack for a slow network.
 * Past this a rider is treated as gone.
 */
export const HEARTBEAT_GRACE_MS = HEARTBEAT_INTERVAL_MS * 2 + 5_000;
