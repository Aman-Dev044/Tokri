import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type DeviceTokenDocument = HydratedDocument<DeviceToken>;

export enum DevicePlatform {
  ANDROID = 'android',
  IOS = 'ios',
  WEB = 'web',
}

/**
 * One FCM registration token — one installed app or browser — and the
 * user currently signed in on it.
 *
 * `token` is unique across ALL users, not per user: a phone handed from
 * one person to another keeps the same token, and when the second person
 * signs in and registers it, the row moves to them. Per-user uniqueness
 * would leave the first owner still receiving the second owner's order
 * updates on a phone they no longer hold.
 *
 * Rows are deleted, not flagged, when FCM reports the token dead
 * (`UNREGISTERED`) — there is nothing to keep about a token that can never
 * receive anything again.
 */
@Schema({ timestamps: true, collection: 'device_tokens' })
export class DeviceToken {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true, index: true })
  userId: Types.ObjectId;

  @Prop({ required: true })
  token: string;

  @Prop({ type: String, enum: DevicePlatform, required: true })
  platform: DevicePlatform;

  /** Refreshed on every register call; the oldest are pruned first. */
  @Prop({ type: Date, default: () => new Date() })
  lastSeenAt: Date;
}

export const DeviceTokenSchema = SchemaFactory.createForClass(DeviceToken);

DeviceTokenSchema.index({ token: 1 }, { unique: true });
