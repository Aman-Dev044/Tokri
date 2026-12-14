import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

/**
 * ════════════════════════════════════════════════════════════════════════
 *  THE STORE FLOOR — attendance, leave, pager, notice board, floor chat
 *  and access requests for one store's owner and staff.
 * ════════════════════════════════════════════════════════════════════════
 *
 * Every document carries `vendorId`, and every query in
 * `modules/vendor/floor` filters on the caller's own store from the
 * verified token. Nothing here is ever addressed across stores.
 */

// ── Attendance ──────────────────────────────────────────────────────────

export type StaffShiftDocument = HydratedDocument<StaffShift>;

/** One punch-in → punch-out. `punchOutAt: null` is the shift in progress. */
@Schema({ timestamps: true, collection: 'staff_shifts' })
export class StaffShift {
  @Prop({ type: Types.ObjectId, ref: 'Vendor', required: true })
  vendorId: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  userId: Types.ObjectId;

  @Prop({ type: Date, required: true })
  punchInAt: Date;

  @Prop({ type: Date, default: null })
  punchOutAt?: Date | null;

  /** True until punch-out. Exists for the one-open-shift index below. */
  @Prop({ type: Boolean, default: true })
  open: boolean;

  /** Whole minutes, written at punch-out. */
  @Prop({ type: Number, default: null })
  minutes?: number | null;

  /** The employee's end-of-shift activity note. */
  @Prop({ type: String, default: null, trim: true })
  report?: string | null;
}
export const StaffShiftSchema = SchemaFactory.createForClass(StaffShift);
StaffShiftSchema.index({ vendorId: 1, punchInAt: -1 });
StaffShiftSchema.index({ userId: 1, punchInAt: -1 });
// One open shift per person: a double-tapped Punch In cannot start two.
StaffShiftSchema.index(
  { userId: 1 },
  { unique: true, partialFilterExpression: { open: true } },
);

// ── Leave ───────────────────────────────────────────────────────────────

export enum LeaveCategory {
  CASUAL = 'casual',
  SICK = 'sick',
  EARNED = 'earned',
  UNPAID = 'unpaid',
  OTHER = 'other',
}

export enum LeaveStatus {
  PENDING = 'pending',
  APPROVED = 'approved',
  REJECTED = 'rejected',
  CANCELLED = 'cancelled',
}

export type StaffLeaveDocument = HydratedDocument<StaffLeave>;

@Schema({ timestamps: true, collection: 'staff_leaves' })
export class StaffLeave {
  @Prop({ type: Types.ObjectId, ref: 'Vendor', required: true })
  vendorId: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  userId: Types.ObjectId;

  @Prop({ type: String, enum: LeaveCategory, required: true })
  category: LeaveCategory;

  /** `YYYY-MM-DD`, inclusive. A calendar date, not an instant. */
  @Prop({ required: true })
  from: string;

  @Prop({ required: true })
  to: string;

  @Prop({ type: Boolean, default: false })
  halfDay: boolean;

  @Prop({ required: true, trim: true })
  reason: string;

  @Prop({ type: String, enum: LeaveStatus, default: LeaveStatus.PENDING })
  status: LeaveStatus;

  @Prop({ type: Types.ObjectId, ref: 'User', default: null })
  decidedBy?: Types.ObjectId | null;

  @Prop({ type: Date, default: null })
  decidedAt?: Date | null;

  /** Required on a rejection. */
  @Prop({ type: String, default: null, trim: true })
  decisionNote?: string | null;
}
export const StaffLeaveSchema = SchemaFactory.createForClass(StaffLeave);
StaffLeaveSchema.index({ vendorId: 1, status: 1, from: -1 });
StaffLeaveSchema.index({ userId: 1, from: -1 });

// ── Floor pager ─────────────────────────────────────────────────────────

export enum StaffAlertKind {
  /** "Please come to the cabin" — the 20-second ring. */
  SUMMON = 'summon',
  /** A quick cabin notification / floor note. No ring. */
  NOTE = 'note',
}

export enum StaffAlertResponse {
  ON_MY_WAY = 'on_my_way',
  SILENCED = 'silenced',
  DISMISSED = 'dismissed',
}

export type StaffAlertDocument = HydratedDocument<StaffAlert>;

@Schema({ timestamps: { createdAt: true, updatedAt: false }, collection: 'staff_alerts' })
export class StaffAlert {
  @Prop({ type: Types.ObjectId, ref: 'Vendor', required: true })
  vendorId: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  fromUserId: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  toUserId: Types.ObjectId;

  @Prop({ type: String, enum: StaffAlertKind, required: true })
  kind: StaffAlertKind;

  @Prop({ required: true, trim: true })
  message: string;

  /** e.g. "Cabin", "Billing counter". */
  @Prop({ type: String, default: null, trim: true })
  location?: string | null;

  @Prop({ type: String, enum: StaffAlertResponse, default: null })
  response?: StaffAlertResponse | null;

  @Prop({ type: Date, default: null })
  respondedAt?: Date | null;

  @Prop({ type: Date, default: () => new Date() })
  createdAt: Date;
}
export const StaffAlertSchema = SchemaFactory.createForClass(StaffAlert);
StaffAlertSchema.index({ toUserId: 1, createdAt: -1 });
StaffAlertSchema.index({ vendorId: 1, createdAt: -1 });
// A pager log older than a month answers nobody's question.
StaffAlertSchema.index({ createdAt: 1 }, { expireAfterSeconds: 30 * 24 * 60 * 60 });

// ── Notice board & SOPs ─────────────────────────────────────────────────

export enum StoreNoticeKind {
  NOTICE = 'notice',
  SOP = 'sop',
}

export type StoreNoticeDocument = HydratedDocument<StoreNotice>;

@Schema({ timestamps: true, collection: 'store_notices' })
export class StoreNotice {
  @Prop({ type: Types.ObjectId, ref: 'Vendor', required: true })
  vendorId: Types.ObjectId;

  @Prop({ type: String, enum: StoreNoticeKind, required: true })
  kind: StoreNoticeKind;

  @Prop({ required: true, trim: true })
  title: string;

  @Prop({ required: true, trim: true })
  body: string;

  @Prop({ type: Boolean, default: false })
  pinned: boolean;

  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  authorId: Types.ObjectId;

  @Prop({ type: [Types.ObjectId], ref: 'User', default: [] })
  likedBy: Types.ObjectId[];
}
export const StoreNoticeSchema = SchemaFactory.createForClass(StoreNotice);
StoreNoticeSchema.index({ vendorId: 1, kind: 1, pinned: -1, createdAt: -1 });

// ── Floor chat ──────────────────────────────────────────────────────────

export type TeamMessageDocument = HydratedDocument<TeamMessage>;

/**
 * `thread` is `store` for the whole-store channel, or `dm:<idA>:<idB>`
 * with the two user ids sorted, so both people address the same thread.
 */
@Schema({ timestamps: { createdAt: true, updatedAt: false }, collection: 'team_messages' })
export class TeamMessage {
  @Prop({ type: Types.ObjectId, ref: 'Vendor', required: true })
  vendorId: Types.ObjectId;

  @Prop({ required: true })
  thread: string;

  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  fromUserId: Types.ObjectId;

  @Prop({ required: true, trim: true })
  body: string;

  @Prop({ type: Date, default: () => new Date() })
  createdAt: Date;
}
export const TeamMessageSchema = SchemaFactory.createForClass(TeamMessage);
TeamMessageSchema.index({ vendorId: 1, thread: 1, createdAt: -1 });
TeamMessageSchema.index({ createdAt: 1 }, { expireAfterSeconds: 90 * 24 * 60 * 60 });

export type TeamThreadReadDocument = HydratedDocument<TeamThreadRead>;

/** How far one person has read one thread — drives the unread badges. */
@Schema({ collection: 'team_thread_reads' })
export class TeamThreadRead {
  @Prop({ type: Types.ObjectId, ref: 'Vendor', required: true })
  vendorId: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  userId: Types.ObjectId;

  @Prop({ required: true })
  thread: string;

  @Prop({ type: Date, required: true })
  lastReadAt: Date;
}
export const TeamThreadReadSchema = SchemaFactory.createForClass(TeamThreadRead);
TeamThreadReadSchema.index({ userId: 1, thread: 1 }, { unique: true });

// ── Access elevation ────────────────────────────────────────────────────

export enum AccessRequestStatus {
  PENDING = 'pending',
  APPROVED = 'approved',
  REJECTED = 'rejected',
}

export type AccessRequestDocument = HydratedDocument<AccessRequest>;

@Schema({ timestamps: true, collection: 'staff_access_requests' })
export class AccessRequest {
  @Prop({ type: Types.ObjectId, ref: 'Vendor', required: true })
  vendorId: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  userId: Types.ObjectId;

  /** Store permission names (see `common/constants/permissions.ts`). */
  @Prop({ type: [String], required: true })
  permissions: string[];

  @Prop({ required: true, trim: true })
  reason: string;

  @Prop({ type: String, enum: AccessRequestStatus, default: AccessRequestStatus.PENDING })
  status: AccessRequestStatus;

  @Prop({ type: Types.ObjectId, ref: 'User', default: null })
  decidedBy?: Types.ObjectId | null;

  @Prop({ type: Date, default: null })
  decidedAt?: Date | null;

  @Prop({ type: String, default: null, trim: true })
  decisionNote?: string | null;
}
export const AccessRequestSchema = SchemaFactory.createForClass(AccessRequest);
AccessRequestSchema.index({ vendorId: 1, status: 1, createdAt: -1 });
AccessRequestSchema.index({ userId: 1, createdAt: -1 });
