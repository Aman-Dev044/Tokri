import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';

import {
  DevicePlatform,
  DeviceToken,
  DeviceTokenDocument,
} from '../../database/schemas/device-token.schema';
import { RegisterDeviceDto } from './dto';

/**
 * How many devices one account may receive push on. Enough for a phone, a
 * tablet and a few browsers; small enough that a client stuck in a
 * re-register loop cannot grow one user's fan-out without bound.
 */
export const MAX_DEVICES_PER_USER = 10;

export interface DeviceView {
  platform: DevicePlatform;
  registeredAt: string;
}

/**
 * The FCM token registry `FcmPushProvider` sends to.
 *
 * Every call is scoped to the caller's own id from the verified token.
 * The token itself is never returned in a response: a client already has
 * its own, and echoing them would make a list endpoint into a way to read
 * somebody else's push address if scoping ever broke.
 */
@Injectable()
export class DevicesService {
  constructor(
    @InjectModel(DeviceToken.name)
    private readonly devices: Model<DeviceTokenDocument>,
  ) {}

  /**
   * Upsert by token. A token already registered to ANOTHER user moves to
   * the caller — that is a shared or handed-down phone, and the previous
   * owner must stop receiving pushes on it (see `DeviceToken`).
   */
  async register(userId: string, dto: RegisterDeviceDto): Promise<DeviceView> {
    const owner = new Types.ObjectId(userId);
    const now = new Date();

    const row = await this.devices
      .findOneAndUpdate(
        { token: dto.token },
        { $set: { userId: owner, platform: dto.platform, lastSeenAt: now } },
        { upsert: true, new: true, setDefaultsOnInsert: true },
      )
      .lean<{ platform: DevicePlatform; lastSeenAt: Date }>()
      .exec();

    await this.pruneOldest(owner);

    return { platform: row.platform, registeredAt: row.lastSeenAt.toISOString() };
  }

  /** Removes the token only if it is the caller's. Idempotent. */
  async unregister(userId: string, token: string): Promise<{ removed: boolean }> {
    const result = await this.devices
      .deleteOne({ token, userId: new Types.ObjectId(userId) })
      .exec();
    return { removed: result.deletedCount > 0 };
  }

  /** Every token for one user — the push provider's read. */
  async tokensFor(userId: string): Promise<string[]> {
    if (!Types.ObjectId.isValid(userId)) return [];
    const rows = await this.devices
      .find({ userId: new Types.ObjectId(userId) })
      .select('token')
      .lean<{ token: string }[]>()
      .exec();
    return rows.map((row) => row.token);
  }

  /** FCM said the token is dead; forget it. */
  async forget(token: string): Promise<void> {
    await this.devices.deleteOne({ token }).exec();
  }

  /** Used when an account is deleted. */
  async forgetUser(userId: string): Promise<void> {
    await this.devices.deleteMany({ userId: new Types.ObjectId(userId) }).exec();
  }

  private async pruneOldest(owner: Types.ObjectId): Promise<void> {
    const stale = await this.devices
      .find({ userId: owner })
      .sort({ lastSeenAt: -1 })
      .skip(MAX_DEVICES_PER_USER)
      .select('_id')
      .lean<{ _id: Types.ObjectId }[]>()
      .exec();

    if (stale.length > 0) {
      await this.devices.deleteMany({ _id: { $in: stale.map((row) => row._id) } }).exec();
    }
  }
}
