/**
 * The shapes the vendor panel reads and writes.
 *
 * ── THE SOURCE OF TRUTH IS THE RUNNING API ──────────────────────────────────
 * Every interface here was transcribed from `apps/api/src/modules/vendor/**`
 * — the service return types and the request DTOs — and verified against live
 * responses. It is NOT a sketch of what the panel would like to receive.
 *
 * If a field is not in this file, the API does not send it. Keeping an
 * invented field "just in case" is what produced
 * `profile.ratingCount.toLocaleString()` on a payload that has no
 * `ratingCount`, and a white screen in place of a dashboard.
 *
 * ── TWO RULES THIS FILE ENCODES ─────────────────────────────────────────────
 *   · EVERY amount is INTEGER PAISE. ₹149.50 is `14950`, never `149.5`.
 *     `<Money value/>` is the only thing that divides.
 *   · Stock lives ONLY on the inventory record. A `VendorProduct` carries a
 *     joined-for-display `stock`; nothing writes through it — the authority is
 *     `PATCH /vendor/inventory/:productId`.
 *
 * ── NULLABILITY IS NOT DECORATION ───────────────────────────────────────────
 * The API emits `string | null` for every date it does not have, and
 * `name: string | null` for a party whose user record was removed. Those nulls
 * are transcribed verbatim so the compiler forces a guard at the point of use.
 */

import type { AisleKey } from '@mandi/design-system';

/* ================================================================== */
/* Envelope                                                            */
/* ================================================================== */

/** `{ data, meta }` — returned by every vendor list endpoint. */
export interface Paged<T> {
  data: T[];
  meta: { page: number; limit: number; total: number; pages: number };
}

/** The inclusive window every range-aware endpoint echoes back. */
export interface ApiRange {
  from: string;
  to: string;
}

/* ================================================================== */
/* Store — GET/PUT /vendor/profile, PATCH /vendor/store/status,        */
/*         PUT /vendor/store/hours, GET /vendor/dashboard              */
/* ================================================================== */

export type VendorStatus = 'pending' | 'approved' | 'suspended';

/** `0 = Sunday`, matching `Date#getDay`. There is no "closed all day" flag: */
/** a day the shop does not open is a day with no row in `openingHours`. */
export interface OpeningHour {
  day: number;
  /** `HH:mm`, 24-hour. */
  open: string;
  close: string;
}

export interface VendorAddress {
  line1: string;
  line2: string | null;
  city: string;
  state: string;
  pincode: string;
  /** Shop / unit number, e.g. "Shop 4, Ground floor". */
  unit: string | null;
  /** Building or market name. */
  building: string | null;
  landmark: string | null;
}

/** The store's public contact card. Every field is nullable. */
export interface VendorContact {
  ownerName: string | null;
  phone: string | null;
  email: string | null;
  /** Alternate / WhatsApp dispatch number. */
  whatsapp: string | null;
}

/** The holiday pause. Read-only on the profile; written by `PUT /vendor/store/vacation`. */
export interface VendorVacation {
  active: boolean;
  /** ISO instant of the expected return, or null for open-ended. */
  until: string | null;
  note: string | null;
}

/** Plain lat/lng — NOT GeoJSON. The API converts at its own boundary. */
export interface VendorLocation {
  lat: number;
  lng: number;
}

/** `StoreProfile` in `store.service.ts`. */
export interface VendorProfile {
  id: string;
  storeName: string;
  slug: string;
  description: string | null;
  logoUrl: string | null;
  bannerUrl: string | null;
  address: VendorAddress;
  location: VendorLocation;
  serviceRadiusKm: number;
  /** At most 150 characters. */
  tagline: string | null;
  primaryCategory: string | null;
  contact: VendorContact;
  /** 15-character GSTIN, upper-cased by the server. */
  gstin: string | null;
  /** 14 digits. */
  fssaiLicense: string | null;
  autoAcceptOrders: boolean;
  /** Minutes before closing that new orders stop. Written through the hours endpoint. */
  closingBufferMins: number;
  vacation: VendorVacation;
  /** Admin-set, snapshotted onto every order. Read-only here. */
  commissionPct: number;
  codEnabled: boolean;
  /** INTEGER PAISE. Platform ceiling 200000. */
  codMaxAmount: number;
  /**
   * This store's free-delivery threshold, INTEGER PAISE. `null` = the
   * platform setting (`GET /settings/public`) applies.
   */
  freeDeliveryThresholdPaise: number | null;
  /** Who dispatch offers this store's orders to. */
  dispatchMode: DispatchMode;
  /** The store types the rider's 4-digit pickup code before an order counts as picked up. */
  requirePickupOtp: boolean;
  isOpen: boolean;
  openingHours: OpeningHour[];
  status: VendorStatus;
  rating: number;
  createdAt: string | null;
  updatedAt: string | null;
}

/**
 * `DispatchMode` in `vendor.schema.ts`: `mixed` offers an order to the
 * store's own riders and the platform pool, `own_riders_only` to the store's
 * riders alone (no active store rider → the order waits), `platform_only` to
 * the pool alone.
 */
export type DispatchMode = 'mixed' | 'own_riders_only' | 'platform_only';

/**
 * The body of `PUT /vendor/profile` — `UpdateStoreProfileDto`.
 *
 * `forbidNonWhitelisted` is on, so sending `slug`, `commissionPct`, `status`,
 * `rating`, `isOpen` or `openingHours` here is a 400, not a silent no-op.
 * Hours have their own endpoint; the open/closed switch has another.
 */
export interface VendorProfileUpdate {
  storeName?: string;
  description?: string;
  /**
   * https only. `null` removes the picture — `@IsOptional()` lets a null
   * through and the service stores it as-is.
   */
  logoUrl?: string | null;
  /** Same rules as `logoUrl`. */
  bannerUrl?: string | null;
  /**
   * A full REPLACEMENT: the server rewrites the whole address, so an extra
   * left out (unit, building, landmark) comes back null.
   */
  address?: {
    line1: string;
    line2?: string;
    city: string;
    state: string;
    pincode: string;
    unit?: string | null;
    building?: string | null;
    landmark?: string | null;
  };
  location?: VendorLocation;
  /** Integer, 1–25. */
  serviceRadiusKm?: number;
  codEnabled?: boolean;
  /** INTEGER PAISE, 0–200000. */
  codMaxAmount?: number;
  autoAcceptOrders?: boolean;
  /** 1–150 characters; `null` clears. An empty string is a 400. */
  tagline?: string | null;
  /** 2–60 characters; `null` clears. */
  primaryCategory?: string | null;
  /** Merged key by key: a key left out keeps its value, `null` clears it. */
  contact?: Partial<VendorContact>;
  gstin?: string | null;
  fssaiLicense?: string | null;
  /** INTEGER PAISE, 0–10,000,000; `null` = use the platform default. */
  freeDeliveryThresholdPaise?: number | null;
  dispatchMode?: DispatchMode;
  requirePickupOtp?: boolean;
}

/** The body of `PUT /vendor/store/hours`. A full replacement, not a merge. */
export interface VendorHoursUpdate {
  hours: OpeningHour[];
  /** 0–120. Left out = unchanged. */
  closingBufferMins?: number;
}

/**
 * `UpdateStoreVacationDto`. Starting a pause closes the store; ending one
 * leaves it closed, and `PATCH /vendor/store/status {isOpen:true}` is a 400
 * while a pause is active.
 */
export interface VendorVacationUpdate {
  active: boolean;
  /** `YYYY-MM-DD`. */
  until?: string | null;
  /** 1–200 characters. */
  note?: string | null;
}

/** `StoreStatus` — the reply to `PATCH /vendor/store/status`. */
export interface VendorStoreStatus {
  id: string;
  isOpen: boolean;
  status: VendorStatus;
  updatedAt: string | null;
}

export interface DashboardSparkPoint {
  /** `YYYY-MM-DD`, local time. */
  date: string;
  orders: number;
  /** INTEGER PAISE. */
  revenue: number;
}

/** `VendorDashboard` — the whole home screen in one call. */
export interface VendorDashboard {
  vendorId: string;
  storeName: string;
  isOpen: boolean;
  status: VendorStatus;
  rating: number;
  /** Local midnight of the day these numbers cover, as an ISO instant. */
  today: string;
  ordersToday: {
    total: number;
    byStatus: Record<OrderStatus, number>;
  };
  revenueToday: {
    /** INTEGER PAISE. */
    gross: number;
    itemsSubtotal: number;
    commission: number;
    net: number;
    orderCount: number;
  };
  /** PLACED orders waiting for accept/reject. */
  pendingCount: number;
  inFlightCount: number;
  lowStockCount: number;
  outOfStockCount: number;
  /** Oldest first, last 7 days including today. */
  sparkline: DashboardSparkPoint[];
}

/* ================================================================== */
/* Orders                                                              */
/* ================================================================== */

export type OrderStatus =
  | 'PLACED'
  | 'ACCEPTED'
  | 'PACKING'
  | 'READY_FOR_PICKUP'
  | 'ASSIGNED'
  | 'PICKED_UP'
  | 'OUT_FOR_DELIVERY'
  | 'DELIVERED'
  | 'DELIVERY_FAILED'
  | 'REJECTED'
  | 'CANCELLED';

export type PaymentMethod = 'online' | 'cod';

export type PaymentStatus =
  | 'pending'
  | 'authorized'
  | 'paid'
  | 'failed'
  | 'refunded'
  | 'partially_refunded';

export type ApiRole = 'super_admin' | 'admin' | 'vendor' | 'staff' | 'customer' | 'delivery';

export interface OrderItem {
  productId: string;
  name: string;
  image: string | null;
  unit: string;
  /** INTEGER PAISE, snapshot at order time. */
  price: number;
  qty: number;
  /** INTEGER PAISE — price × qty, as the API computed it. */
  lineTotal: number;
  fulfilled: boolean;
}

/** `OrderPricingRow` — the checkout snapshot plus one convenience alias. */
export interface OrderPricing {
  itemsSubtotal: number;
  discount: number;
  deliveryFee: number;
  taxes: number;
  grandTotal: number;
  /** Percent. The SNAPSHOT taken at checkout — never re-read. */
  commissionPct: number;
  commissionAmount: number;
  vendorPayout: number;
  /** Equals `grandTotal`. */
  customerTotal: number;
}

/** A customer or a rider on an order row. Every field can be null. */
export interface OrderParty {
  id: string | null;
  name: string | null;
  phone: string | null;
}

/** `OrderRow` — the list payload, and the base of the detail payload. */
export interface VendorOrder {
  id: string;
  orderNo: string;
  status: OrderStatus;
  itemCount: number;
  /** INTEGER PAISE. */
  itemsSubtotal: number;
  grandTotal: number;
  commissionAmount: number;
  vendorPayout: number;
  payment: {
    method: PaymentMethod;
    status: PaymentStatus;
    /** INTEGER PAISE. */
    refundedAmount: number;
  };
  customer: OrderParty;
  deliveryPartner: OrderParty | null;
  placedAt: string | null;
  acceptedAt: string | null;
  readyAt: string | null;
  pickedUpAt: string | null;
  deliveredAt: string | null;
}

export interface OrderStatusEvent {
  from: OrderStatus | null;
  to: OrderStatus;
  byUserId: string | null;
  byRole: ApiRole | null;
  reason: string | null;
  at: string | null;
}

/** `OrderDetail`. The delivery OTP hash is never serialised. */
export interface VendorOrderDetail extends VendorOrder {
  items: OrderItem[];
  pricing: OrderPricing;
  address: {
    label: string | null;
    line1: string;
    line2: string | null;
    city: string;
    pincode: string;
    location: VendorLocation | null;
    phone: string;
  };
  statusHistory: OrderStatusEvent[];
  cancellation: {
    by: ApiRole | null;
    reason: string | null;
    at: string | null;
  } | null;
  proof: {
    otpVerifiedAt: string | null;
    photoUrl: string | null;
    /** When the store confirmed the handover with the rider's pickup code. */
    pickupVerifiedAt: string | null;
  };
}

/**
 * The body of `POST /vendor/orders/:id/handover` — the 4-digit code the
 * rider shows at the counter. Only an ASSIGNED order takes one; a match
 * moves it to PICKED_UP and the reply is the updated `OrderDetail`.
 *
 *   409 HANDOVER_NOT_EXPECTED — the order is not ASSIGNED
 *   400 PICKUP_CODE_INVALID   — `errors.attemptsRemaining`, `errors.locked`
 *   423 PICKUP_CODE_LOCKED    — `errors.lockedUntil`
 */
export interface HandoverVerify {
  code: string;
}

/** The body of `PATCH /vendor/orders/:id/items` — send EVERY line. */
export interface FulfilmentUpdate {
  items: Array<{ productId: string; fulfilled: boolean }>;
  reason?: string;
}

/** `PartialFulfilmentResult` — what that PATCH returns. */
export interface PartialFulfilmentResult {
  order: VendorOrderDetail;
  /** INTEGER PAISE owed back to the customer. */
  refundDelta: number;
  /** INTEGER PAISE the vendor will no longer be paid. */
  payoutDelta: number;
  droppedLineCount: number;
  ledgerEntryId: string | null;
}

/** The body of `PATCH /vendor/orders/:id/status`. Items do NOT go here. */
export interface OrderStatusUpdate {
  status: OrderStatus;
  /** Required when moving to CANCELLED. */
  reason?: string;
}

/* ================================================================== */
/* Catalogue                                                           */
/* ================================================================== */

export type ProductUnit = 'kg' | 'g' | 'l' | 'ml' | 'piece' | 'pack';

/** `CategoryRow`. `GET /vendor/categories` returns a bare array. */
export interface VendorCategory {
  id: string;
  vendorId: string | null;
  /** `true` when `vendorId` is null — the shared platform taxonomy. */
  isGlobal: boolean;
  name: string;
  slug: string;
  aisleKey: AisleKey;
  parentId: string | null;
  imageUrl: string | null;
  sortOrder: number;
  isActive: boolean;
  productCount: number;
  createdAt: string | null;
}

/** `ProductRow`. */
export interface VendorProduct {
  id: string;
  vendorId: string;
  categoryId: string;
  categoryName: string | null;
  aisleKey: AisleKey | null;
  name: string;
  slug: string;
  description: string | null;
  images: string[];
  brand: string | null;
  unit: ProductUnit;
  unitValue: number;
  sku: string;
  /** The pack's scannable code, or `null`. Unique per store when set. */
  barcode: string | null;
  /** INTEGER PAISE. */
  mrp: number;
  /** INTEGER PAISE. */
  price: number;
  /**
   * INTEGER PAISE — the lowest the selling price may go, or `null` for no
   * floor. Setting or clearing it needs `store.manage`.
   */
  floorPrice: number | null;
  discountPct: number;
  isActive: boolean;
  stock: number;
  reserved: number;
  lowStockThreshold: number;
  isLowStock: boolean;
  createdAt: string | null;
  updatedAt: string | null;
}

/**
 * `CreateProductDto`. `sku` is required on create and ABSENT from the update
 * DTO — a SKU is the vendor's own immutable code, and sending one on a PATCH
 * is a 400.
 */
export interface ProductCreate {
  name: string;
  categoryId: string;
  description?: string;
  images?: string[];
  brand?: string;
  unit: ProductUnit;
  /** Integer ≥ 1, in `unit`. */
  unitValue: number;
  sku: string;
  /** Omitted when blank on create; `null` on update clears it. */
  barcode?: string | null;
  /** INTEGER PAISE. */
  mrp: number;
  /** INTEGER PAISE, must not exceed `mrp`. */
  price: number;
  /**
   * INTEGER PAISE, `floor ≤ price` and `floor ≤ mrp`; `null` clears it. Sent
   * ONLY when it changed: any `floorPrice` key, even an unchanged one, is a
   * 403 FLOOR_PRICE_FORBIDDEN for staff without `store.manage`.
   */
  floorPrice?: number | null;
  openingStock?: number;
  lowStockThreshold?: number;
  isActive?: boolean;
}

/** `UpdateProductDto` — no `sku`, no `openingStock`, no `lowStockThreshold`. */
export type ProductUpdate = Omit<
  ProductCreate,
  'sku' | 'openingStock' | 'lowStockThreshold'
>;

/** What the drawer holds while it is being edited. */
export interface ProductDraft {
  id?: string;
  name: string;
  description: string;
  sku: string;
  /** '' means "no barcode". */
  barcode: string;
  brand: string;
  categoryId: string;
  images: string[];
  unit: ProductUnit;
  unitValue: number;
  mrp: number;
  price: number;
  /** INTEGER PAISE; `null` = no floor. */
  floorPrice: number | null;
  isActive: boolean;
}

/* ================================================================== */
/* Inventory                                                           */
/* ================================================================== */

/** `InventoryRow`. There is no `categoryName`, `unit` or `unitValue` here. */
export interface InventoryRow {
  productId: string;
  vendorId: string;
  name: string;
  sku: string;
  brand: string | null;
  categoryId: string | null;
  aisleKey: AisleKey | null;
  /** INTEGER PAISE. */
  price: number;
  isActive: boolean;
  stock: number;
  reserved: number;
  /** stock − reserved: what a new checkout may actually take. */
  available: number;
  lowStockThreshold: number;
  isLowStock: boolean;
  isOutOfStock: boolean;
  updatedAt: string | null;
}

/**
 * The reasons a VENDOR may cite. `order_reserve`, `order_release` and
 * `order_commit` are written by checkout and delivery and are rejected here —
 * a hand-typed `order_commit` would make the stock trail un-auditable.
 */
export type VendorInventoryReason = 'restock' | 'manual';

/** The body of `PATCH /vendor/inventory/:productId`. A DELTA, never a total. */
export interface InventoryAdjust {
  delta: number;
  reason: VendorInventoryReason;
  note?: string;
  lowStockThreshold?: number;
}

/** The body of `POST /vendor/inventory/bulk` — one transaction for the lot. */
export interface InventoryBulkAdjust {
  adjustments: Array<{
    productId: string;
    delta: number;
    reason?: VendorInventoryReason;
  }>;
  reason?: VendorInventoryReason;
  note?: string;
}

/** `BulkAdjustResult`. */
export interface InventoryBulkResult {
  adjusted: number;
  items: InventoryRow[];
}

/**
 * Every reason an `InventoryLog` row can carry — the vendor's own two
 * (`restock`, `manual`) plus the three the ORDER lifecycle writes
 * (`order_reserve` at checkout, `order_release` on a cancellation or a
 * partial-fulfilment drop, `order_commit` on delivery). `InventoryAdjust`
 * only accepts the first two from a vendor; the log shows all five because
 * the trail is written by every one of them.
 */
export type InventoryLogReason =
  | 'restock'
  | 'manual'
  | 'order_reserve'
  | 'order_release'
  | 'order_commit';

/**
 * `InventoryLogRow` — `GET /vendor/inventory/:productId/logs`, verified
 * against the live response. There is no `note` and no `balanceAfter` — the
 * log is the delta and the reason only; `refId` is the order id for the
 * three order-driven reasons and null for `restock` / `manual`.
 */
export interface InventoryLogRow {
  id: string;
  productId: string;
  vendorId: string;
  /** SIGNED — the change this row made, not a running total. */
  delta: number;
  reason: InventoryLogReason;
  refId: string | null;
  byUserId: string | null;
  at: string;
}

/* ================================================================== */
/* Delivery partners                                                   */
/* ================================================================== */

export type VehicleType = 'bicycle' | 'scooter' | 'motorcycle' | 'ev_scooter';

export type PartnerStatus = 'active' | 'pending' | 'suspended';

/** `PartnerRow`. `GET /vendor/delivery-partners` is PAGINATED. */
export interface VendorPartner {
  id: string;
  userId: string;
  vendorId: string;
  name: string | null;
  phone: string | null;
  email: string | null;
  vehicleType: VehicleType;
  status: PartnerStatus;
  statusReason: string | null;
  isOnline: boolean;
  isAvailable: boolean;
  /** The order id only — the API does not join the order number. */
  activeOrderId: string | null;
  completedCount: number;
  rating: number;
  location: VendorLocation | null;
  locationAt: string | null;
  createdAt: string | null;
}

/** `CreatePartnerDto`. The password is 12–128 characters and never read back. */
export interface PartnerDraft {
  name: string;
  /** Exactly 10 digits. */
  phone: string;
  email?: string;
  password: string;
  vehicleType: VehicleType;
}

/** `UpdatePartnerStatusDto` — administrative state, not the online toggle. */
export interface PartnerStatusUpdate {
  status: PartnerStatus;
  reason?: string;
}

/* ================================================================== */
/* Money out                                                           */
/* ================================================================== */

export type LedgerType = 'sale' | 'commission' | 'refund' | 'payout' | 'adjustment';

/** `LedgerRow`. There is no `orderNo` — only the id it points at. */
export interface LedgerEntryRow {
  id: string;
  orderId: string | null;
  type: LedgerType;
  /** SIGNED INTEGER PAISE, from the vendor's point of view. */
  amount: number;
  note: string | null;
  settlementId: string | null;
  at: string | null;
}

export type SettlementStatus = 'pending' | 'processing' | 'paid' | 'failed';

/** `SettlementRow`. */
export interface SettlementRow {
  id: string;
  periodStart: string | null;
  periodEnd: string | null;
  grossSales: number;
  totalCommission: number;
  refunds: number;
  netPayable: number;
  orderCount: number;
  status: SettlementStatus;
  paidAt: string | null;
  reference: string | null;
  failureReason: string | null;
}

/** One order inside a settlement — what it added and what was taken. */
export interface SettlementOrderLine {
  orderId: string;
  orderNo: string | null;
  deliveredAt: string | null;
  paymentMethod: PaymentMethod | null;
  /** INTEGER PAISE — the `sale` ledger row. */
  salePaise: number;
  /** INTEGER PAISE, POSITIVE — the commission taken. */
  commissionPaise: number;
  /** INTEGER PAISE, POSITIVE — refunds charged back on this order. */
  refundPaise: number;
  /** INTEGER PAISE — sale − commission − refund ± adjustments on this order. */
  netPaise: number;
}

/** A ledger row in the settlement that belongs to no order. */
export interface SettlementAdjustmentLine {
  id: string;
  type: LedgerType;
  /** SIGNED INTEGER PAISE, from the vendor's point of view. */
  amount: number;
  note: string | null;
  at: string | null;
}

/** `GET /vendor/settlements/:id` — the row's totals plus every order in them. */
export interface SettlementDetail extends SettlementRow {
  orders: SettlementOrderLine[];
  adjustments: SettlementAdjustmentLine[];
}

/**
 * `EarningsSummary` — `GET /vendor/earnings?from=&to=`.
 *
 * gross − commission − refunds = net. There is no `commissionPct`,
 * `averageOrderValue`, `paidOut`, `ledger`, `settlements` or `topProducts` on
 * this payload: the ledger, the settlements and the top products are three
 * separate endpoints, and the average order value is a division the page does.
 */
export interface EarningsSummary {
  range: ApiRange;
  /** INTEGER PAISE. Sum of `itemsSubtotal` over DELIVERED orders. */
  gross: number;
  /** Sum of `commissionAmount` — the SNAPSHOT rate. */
  commission: number;
  /** Refund ledger rows in the window, as a positive magnitude. */
  refunds: number;
  /** gross − commission − refunds. */
  net: number;
  orderCount: number;
  /** INTEGER PAISE across settlements that have not been paid yet. */
  payoutPending: number;
  lastSettlement: {
    id: string;
    periodStart: string | null;
    periodEnd: string | null;
    netPayable: number;
    status: SettlementStatus;
    paidAt: string | null;
  } | null;
}

/* ================================================================== */
/* Reports                                                             */
/* ================================================================== */

/** The server groups by this — there is no `range` parameter anywhere. */
export type SalesGroupBy = 'day' | 'week' | 'month';

export interface SalesBucket {
  /** `2026-09-25`, `2026-W39` or `2026-09`, per `groupBy`. */
  period: string;
  periodStart: string;
  orders: number;
  itemsSold: number;
  /** INTEGER PAISE. */
  gross: number;
  commission: number;
  net: number;
  /** Average order value, INTEGER PAISE. */
  aov: number;
}

/** `SalesReport` — `GET /vendor/reports/sales?from=&to=&groupBy=`. */
export interface SalesReport {
  range: ApiRange;
  groupBy: SalesGroupBy;
  buckets: SalesBucket[];
  totals: {
    orders: number;
    itemsSold: number;
    gross: number;
    commission: number;
    net: number;
    aov: number;
  };
}

export interface TopProductRow {
  productId: string;
  name: string;
  unitsSold: number;
  /** INTEGER PAISE. */
  revenue: number;
  orders: number;
}

/** `TopProductsReport` — `GET /vendor/reports/top-products?from=&to=&limit=`. */
export interface TopProductsReport {
  range: ApiRange;
  products: TopProductRow[];
}

/* ================================================================== */
/* Images                                                              */
/* ================================================================== */

/**
 * `PresignedUpload` — the reply to `POST /vendor/products/:id/images`, whose
 * body is `{ contentType, sizeBytes }`. The byte length is SIGNED into the URL
 * as `content-length`, which is what makes the 5 MB cap real rather than a
 * client-side suggestion.
 */
export interface PresignedUpload {
  uploadUrl: string;
  method: 'PUT';
  /** Must be sent VERBATIM — they are part of the signature. */
  headers: Record<string, string>;
  key: string;
  publicUrl: string;
  expiresAt: string;
  maxBytes: number;
}

/* ================================================================== */
/* Staff and permissions — `modules/vendor/staff` + permissions.ts      */
/* ================================================================== */

/** The closed catalogue in `common/constants/permissions.ts`. */
export type StorePermission =
  | 'orders.view'
  | 'orders.update'
  | 'products.view'
  | 'products.manage'
  | 'inventory.adjust'
  | 'billing.view'
  | 'billing.create'
  | 'billing.void'
  | 'staff.manage'
  | 'riders.manage'
  | 'earnings.view'
  | 'store.manage';

export type StaffRole = 'MANAGER' | 'BILLER' | 'ORDERS' | 'INVENTORY' | 'SUPERVISOR' | 'CUSTOM';

/** `StoreMe` — `GET /vendor/me`. */
export interface VendorMe {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  /** 'vendor' for the owner, 'staff' for an employee. */
  role: string;
  isOwner: boolean;
  staffRole: StaffRole | null;
  shiftLabel: string | null;
  permissions: StorePermission[];
  /**
   * The same permissions in the CRUD shape the store app gates its tabs on.
   * Derived and read-only — `permissions` is what the server enforces.
   */
  permissionMatrix: PermissionMatrix;
  store: {
    id: string;
    name: string;
    slug: string;
    isOpen: boolean;
    status: VendorStatus;
  };
}

export interface PermissionCrud {
  view: boolean;
  create: boolean;
  update: boolean;
  delete: boolean;
}

/** `PermissionMatrix` in `common/constants/permissions.ts`. */
export interface PermissionMatrix {
  orders: PermissionCrud;
  products: PermissionCrud;
  billing: PermissionCrud;
  staff: { manage: boolean };
  riders: { manage: boolean };
  earnings: { view: boolean };
  store: { manage: boolean };
}

/** `StaffRow` — `GET /vendor/staff` (paginated) and every staff write. */
export interface StaffMember {
  id: string;
  name: string;
  phone: string;
  email: string | null;
  staffRole: StaffRole;
  /** The EFFECTIVE set the guard enforces. */
  permissions: StorePermission[];
  shiftLabel: string | null;
  status: 'active' | 'suspended' | 'pending';
  lastLoginAt: string | null;
  createdAt: string | null;
  updatedAt: string | null;
}

/** `StaffCatalogue` — `GET /vendor/staff/roles`. */
export interface StaffCatalogue {
  permissions: StorePermission[];
  presets: Record<Exclude<StaffRole, 'CUSTOM'>, StorePermission[]>;
  /** What the signed-in person may grant — the checklist's ceiling. */
  grantable: StorePermission[];
}

/** `CreateStaffDto`. `permissions` only for CUSTOM. */
export interface StaffCreate {
  name: string;
  phone: string;
  email?: string;
  password: string;
  staffRole: StaffRole;
  permissions?: StorePermission[];
  shiftLabel?: string;
}

/** `UpdateStaffDto`. */
export interface StaffUpdate {
  name?: string;
  email?: string;
  staffRole?: StaffRole;
  permissions?: StorePermission[];
  shiftLabel?: string | null;
}

/** `UpdateStaffStatusDto`. */
export interface StaffStatusUpdate {
  status: 'active' | 'suspended';
  reason?: string;
}

/* ================================================================== */
/* Counter billing — `modules/vendor/pos`                               */
/* ================================================================== */

export type PosPaymentMode = 'cash' | 'upi' | 'card';
export type PosSaleStatus = 'completed' | 'voided';

/** `PosProduct`. Amounts INTEGER PAISE. */
export interface PosProduct {
  id: string;
  name: string;
  brand: string | null;
  sku: string;
  barcode: string | null;
  unit: ProductUnit;
  unitValue: number;
  unitLabel: string;
  price: number;
  mrp: number;
  /** Whole percent. */
  gstRate: number;
  available: number;
  image: string | null;
}

/** `PosProductSearch` — `GET /vendor/pos/products?q=`. */
export interface PosProductSearch {
  query: string;
  barcodeMatch: PosProduct | null;
  items: PosProduct[];
}

/** `CreatePosSaleDto`. No prices — the server reads them from the product. */
export interface PosSaleCreate {
  items: { productId: string; qty: number }[];
  paymentMode: PosPaymentMode;
  cashTenderedPaise?: number;
  customerPhone?: string;
  customerName?: string;
  discountPaise?: number;
}

export interface PosSaleLine {
  productId: string;
  name: string;
  sku: string;
  barcode: string | null;
  unitLabel: string;
  qty: number;
  unitPrice: number;
  mrp: number;
  gstRate: number;
  gst: number;
  lineTotal: number;
}

/** `PosSaleDetail` — the invoice. Every amount INTEGER PAISE. */
export interface PosSaleDetail {
  id: string;
  invoiceNo: string;
  financialYear: string;
  status: PosSaleStatus;
  createdAt: string | null;
  store: {
    id: string;
    name: string;
    address: {
      line1: string;
      line2: string | null;
      city: string;
      state: string;
      pincode: string;
    };
  };
  cashier: { id: string; name: string; role: string };
  items: PosSaleLine[];
  subtotal: number;
  discount: number;
  taxableValue: number;
  taxes: number;
  grandTotal: number;
  paymentMode: PosPaymentMode;
  cashTendered: number | null;
  change: number | null;
  customer: { phone: string | null; name: string | null };
  void: { reason: string; at: string | null; byName: string | null } | null;
}

/** `PosSaleRow`. */
export interface PosSaleRow {
  id: string;
  invoiceNo: string;
  status: PosSaleStatus;
  createdAt: string | null;
  itemCount: number;
  grandTotal: number;
  paymentMode: PosPaymentMode;
  customerPhone: string | null;
  customerName: string | null;
  cashierName: string;
}

export interface PosModeTotal {
  count: number;
  total: number;
}

/** `PosSalesPage` — the paged list plus today's completed totals (IST day). */
export interface PosSalesPage extends Paged<PosSaleRow> {
  today: {
    from: string;
    count: number;
    total: number;
    byMode: Record<PosPaymentMode, PosModeTotal>;
  };
}

/* ================================================================== */
/* Store floor — `modules/vendor/floor` (people, comms, access)         */
/* ================================================================== */

/** `TeamMember` — `GET /vendor/team/directory`, and inside the team rows. */
export interface TeamMember {
  id: string;
  name: string;
  phone: string | null;
  isOwner: boolean;
  /** The raw `StaffRole` string, or null for the owner. */
  staffRole: string | null;
  shiftLabel: string | null;
  /** Punched in right now. */
  onShift: boolean;
}

/** `ShiftView` — one punch-in / punch-out pair. */
export interface ShiftView {
  id: string;
  punchInAt: string;
  punchOutAt: string | null;
  /** null while the shift is still open. */
  minutes: number | null;
  report: string | null;
}

/** `MyAttendance` — `GET /vendor/attendance/me?month=YYYY-MM`. */
export interface MyAttendance {
  onShift: ShiftView | null;
  /** `YYYY-MM`, IST. */
  month: string;
  stats: {
    daysPresent: number;
    shifts: number;
    totalMinutes: number;
    averageMinutesPerDay: number;
    approvedLeaveDays: number;
  };
  /** Day by day, newest first. `date` is `YYYY-MM-DD`, IST. */
  days: { date: string; minutes: number; shifts: ShiftView[] }[];
}

/** `TeamAttendanceRow` — `GET /vendor/attendance?date=` (staff.manage). */
export interface TeamAttendanceRow {
  member: TeamMember;
  minutes: number;
  shifts: ShiftView[];
  onLeave: boolean;
}

/** `PunchOutDto`. */
export interface PunchOutBody {
  /** 1–1000 characters — the end-of-shift report. */
  report?: string;
}

export type LeaveCategory = 'casual' | 'sick' | 'earned' | 'unpaid' | 'other';
export type LeaveStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';

/** `LeaveView`. `from` / `to` are inclusive `YYYY-MM-DD` IST days. */
export interface LeaveView {
  id: string;
  staff: { id: string; name: string };
  /** A `LeaveCategory` value; the service types it as a plain string. */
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

/** `ApplyLeaveDto`. Staff only — the owner gets a 403. */
export interface LeaveApply {
  category: LeaveCategory;
  from: string;
  to: string;
  /** Only with `from === to`. */
  halfDay?: boolean;
  /** 3–500 characters. */
  reason: string;
}

/** `RejectDto` — a leave rejection must say why. */
export interface RejectBody {
  /** 3–300 characters, shown to the employee. */
  reason: string;
}

/** `DecideNoteDto` — approve a leave; approve or decline an access request. */
export interface DecideNote {
  /** 1–300 characters. */
  note?: string;
}

export interface ActivityCounts {
  orders: number;
  billing: number;
  restock: number;
  total: number;
}

/** `MyActivity` — `GET /vendor/activity/me?date=`. */
export interface MyActivity {
  date: string;
  counts: ActivityCounts;
  entries: {
    action: string;
    kind: 'orders' | 'billing' | 'restock' | 'other';
    entityId: string | null;
    at: string;
  }[];
}

/** `TeamAnalyticsRow` — `GET /vendor/team/analytics?date=` (staff.manage). */
export interface TeamAnalyticsRow {
  member: TeamMember;
  minutesWorked: number;
  counts: ActivityCounts;
}

export type StaffAlertKind = 'summon' | 'note';
export type StaffAlertResponse = 'on_my_way' | 'silenced' | 'dismissed';

/** `AlertView` — a summon (rings) or a floor note (does not). */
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

/** `SummonDto`. */
export interface SummonBody {
  /** 1–200 characters. */
  message?: string;
  /** 1–60 characters. */
  location?: string;
}

/** `FloorNoteDto`. Leave `staffIds` out to reach every active employee. */
export interface FloorNoteBody {
  /** 1–500 characters. */
  message: string;
  location?: string;
  staffIds?: string[];
}

export type StoreNoticeKind = 'notice' | 'sop';

/** `NoticeView`. */
export interface NoticeView {
  id: string;
  kind: StoreNoticeKind;
  title: string;
  body: string;
  pinned: boolean;
  author: { id: string; name: string } | null;
  likeCount: number;
  likedByMe: boolean;
  /** A built-in SOP, shown until the store writes its own. Read-only. */
  builtIn: boolean;
  createdAt: string | null;
  updatedAt: string | null;
}

/** `CreateNoticeDto`. */
export interface NoticeCreate {
  kind: StoreNoticeKind;
  /** 3–120 characters. */
  title: string;
  /** 1–4000 characters. */
  body: string;
  pinned?: boolean;
}

/** `UpdateNoticeDto`. */
export interface NoticeUpdate {
  title?: string;
  body?: string;
  pinned?: boolean;
}

/** `ChatMessageView`. */
export interface ChatMessageView {
  id: string;
  from: { id: string; name: string };
  mine: boolean;
  body: string;
  at: string;
}

/** `ChatThreadView` — `thread` is `store` or the other person's user id. */
export interface ChatThreadView {
  thread: string;
  kind: 'channel' | 'direct';
  title: string;
  lastMessage: ChatMessageView | null;
  unread: number;
}

export type AccessRequestStatus = 'pending' | 'approved' | 'rejected';

/** `AccessRequestView`. */
export interface AccessRequestView {
  id: string;
  staff: { id: string; name: string };
  permissions: StorePermission[];
  reason: string;
  status: AccessRequestStatus;
  decidedAt: string | null;
  decisionNote: string | null;
  createdAt: string | null;
}

/** `CreateAccessRequestDto`. Staff only — the owner gets a 403. */
export interface AccessRequestCreate {
  permissions: StorePermission[];
  /** 3–300 characters. */
  reason: string;
}

/* ================================================================== */
/* Help & support — `modules/support` (any signed-in user)              */
/* ================================================================== */

export type FaqCategory = 'orders' | 'payments' | 'delivery' | 'account' | 'stores' | 'other';

/** `FaqView` — `GET /support/faqs?audience=vendor` returns a bare array. */
export interface FaqView {
  id: string;
  category: FaqCategory;
  question: string;
  answer: string;
  audience: 'all' | 'customer' | 'delivery' | 'vendor';
}

export type IssueType =
  | 'delivery_failed'
  | 'missing_item'
  | 'damaged'
  | 'late'
  | 'payment'
  | 'refund_request'
  | 'other';

export type IssueStatus = 'open' | 'in_progress' | 'resolved' | 'closed';

/** `TicketRow` — `GET /support/tickets` (paginated). */
export interface TicketRow {
  id: string;
  code: string;
  type: IssueType;
  status: IssueStatus;
  subject: string;
  order: { id: string; orderNo: string } | null;
  messageCount: number;
  lastMessageAt: string | null;
  /** The newest message is from support. */
  awaitingYou: boolean;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface TicketMessage {
  /** `me` is the caller; `support` is the platform team. */
  from: 'me' | 'support';
  body: string;
  at: string;
}

/** `TicketDetail` — `GET /support/tickets/:id` and the reply to every ticket write. */
export interface TicketDetail extends TicketRow {
  messages: TicketMessage[];
  resolution: string | null;
  resolvedAt: string | null;
}

/** `CreateTicketDto`. */
export interface TicketCreate {
  type?: IssueType;
  /** 3–160 characters. */
  subject: string;
  /** 1–2000 characters — the first message. */
  message: string;
  orderId?: string;
}

/** `TicketMessageDto`. */
export interface TicketReply {
  /** 1–2000 characters. */
  body: string;
}
