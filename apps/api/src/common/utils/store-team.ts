import { Model, Types } from 'mongoose';

import { Permission, permissionsForProfile } from '../constants/permissions';
import { Role, UserStatus } from '../constants/roles.enum';
import { UserDocument } from '../../database/schemas/user.schema';
import { VendorDocument } from '../../database/schemas/vendor.schema';

/**
 * The user ids inside one store who hold `permission`: the owner always,
 * plus every ACTIVE staff member whose profile grants it.
 *
 * Resolved from the database on every call — the same source the
 * permission guard reads — so a revoked permission stops the alerts on
 * the very next event, not when a token expires.
 */
export async function storeTeamWith(
  users: Model<UserDocument>,
  vendors: Model<VendorDocument>,
  vendorId: Types.ObjectId | string,
  permission: Permission,
): Promise<string[]> {
  const id = typeof vendorId === 'string' ? new Types.ObjectId(vendorId) : vendorId;

  const [vendor, staff] = await Promise.all([
    vendors.findById(id).select('ownerId').lean<{ ownerId?: Types.ObjectId }>().exec(),
    users
      .find({ role: Role.STAFF, vendorId: id, status: UserStatus.ACTIVE })
      .select('_id staffProfile')
      .lean<{ _id: Types.ObjectId; staffProfile?: Parameters<typeof permissionsForProfile>[0] }[]>()
      .exec(),
  ]);

  const ids = staff
    .filter((member) => permissionsForProfile(member.staffProfile).includes(permission))
    .map((member) => member._id.toString());
  if (vendor?.ownerId) ids.unshift(vendor.ownerId.toString());
  return [...new Set(ids)];
}
