import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { FilterQuery, Model, Types } from 'mongoose';

import {
  Permission,
  StaffRole,
  normalisePermissions,
  permissionsForProfile,
} from '../../../common/constants/permissions';
import { Role } from '../../../common/constants/roles.enum';
import { JwtUser } from '../../../common/decorators/current-user.decorator';
import { Paginated, paginate } from '../../../common/dto/paginated';
import { storeTeamWith } from '../../../common/utils/store-team';
import {
  AccessRequest,
  AccessRequestDocument,
  AccessRequestStatus,
} from '../../../database/schemas/store-floor.schema';
import { User, UserDocument } from '../../../database/schemas/user.schema';
import { Vendor, VendorDocument } from '../../../database/schemas/vendor.schema';
import { NotificationsService } from '../../notifications/notifications.service';
import { NotificationTemplates } from '../../notifications/templates';
import { iso } from '../common/dto';
import { scopeId } from '../common/vendor-scope.decorator';
import { VendorStaffService } from '../staff/staff.service';
import {
  CreateAccessRequestDto,
  DecideNoteDto,
  ListAccessRequestsQueryDto,
} from './dto';

export interface AccessRequestView {
  id: string;
  staff: { id: string; name: string };
  permissions: Permission[];
  reason: string;
  status: AccessRequestStatus;
  decidedAt: string | null;
  decisionNote: string | null;
  createdAt: string | null;
}

type RequestLean = AccessRequest & { _id: Types.ObjectId; createdAt?: Date };

/**
 * "Request Access Elevation". An employee asks; someone with
 * `staff.manage` decides. Approving goes through `VendorStaffService.update`
 * — the same path as editing the employee by hand — so every escalation
 * rule still holds: a manager cannot grant a permission they do not hold
 * themselves, and nobody edits their own access.
 */
@Injectable()
export class FloorAccessService {
  constructor(
    @InjectModel(AccessRequest.name) private readonly requests: Model<AccessRequestDocument>,
    @InjectModel(User.name) private readonly users: Model<UserDocument>,
    @InjectModel(Vendor.name) private readonly vendors: Model<VendorDocument>,
    private readonly staff: VendorStaffService,
    private readonly notifications: NotificationsService,
  ) {}

  async create(vendorScope: string, actor: JwtUser, dto: CreateAccessRequestDto): Promise<AccessRequestView> {
    if (actor.role !== Role.STAFF) {
      throw new ForbiddenException('The store owner already holds every permission.');
    }
    const held = new Set(actor.permissions ?? []);
    const wanted = normalisePermissions(dto.permissions).filter((permission) => !held.has(permission));
    if (wanted.length === 0) {
      throw new ConflictException('You already hold every permission you asked for.');
    }

    const vendorId = scopeId(vendorScope);
    const me = new Types.ObjectId(actor.sub);
    const pending = await this.requests
      .countDocuments({ vendorId, userId: me, status: AccessRequestStatus.PENDING })
      .exec();
    if (pending >= 3) throw new ConflictException('You already have 3 requests waiting for a decision.');

    const request = await this.requests.create({
      vendorId,
      userId: me,
      permissions: wanted,
      reason: dto.reason.trim(),
    });

    const managers = (
      await storeTeamWith(this.users, this.vendors, vendorId, Permission.STAFF_MANAGE)
    ).filter((id) => id !== actor.sub);
    await this.notifications.notifyMany(managers, {
      ...NotificationTemplates.accessRequested(actor.name ?? 'An employee'),
      data: { requestId: request._id.toString() },
    });

    return this.view(request.toObject() as RequestLean);
  }

  async list(
    vendorScope: string,
    actor: JwtUser,
    query: ListAccessRequestsQueryDto,
  ): Promise<Paginated<AccessRequestView>> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const filter: FilterQuery<AccessRequestDocument> = { vendorId: scopeId(vendorScope) };
    if ((query.scope ?? 'mine') === 'all') {
      if (!(actor.permissions ?? []).includes(Permission.STAFF_MANAGE)) {
        throw new ForbiddenException('Needs the staff.manage permission.');
      }
    } else {
      filter.userId = new Types.ObjectId(actor.sub);
    }
    if (query.status) filter.status = query.status;

    const [rows, total] = await Promise.all([
      this.requests
        .find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean<RequestLean[]>()
        .exec(),
      this.requests.countDocuments(filter).exec(),
    ]);
    const names = await this.names(rows.map((row) => row.userId));
    return paginate(rows.map((row) => toView(row, names)), total, page, limit);
  }

  async decide(
    vendorScope: string,
    actor: JwtUser,
    id: string,
    approve: boolean,
    dto: DecideNoteDto,
  ): Promise<AccessRequestView> {
    if (!Types.ObjectId.isValid(id)) throw new NotFoundException('Request not found');
    const request = await this.requests
      .findOne({ _id: new Types.ObjectId(id), vendorId: scopeId(vendorScope) })
      .exec();
    if (!request) throw new NotFoundException('Request not found');
    if (request.status !== AccessRequestStatus.PENDING) {
      throw new ConflictException(`This request is already ${request.status}.`);
    }

    if (approve) {
      const target = await this.users
        .findOne({ _id: request.userId, vendorId: scopeId(vendorScope), role: Role.STAFF })
        .select('staffProfile')
        .lean<{ staffProfile?: Parameters<typeof permissionsForProfile>[0] } | null>()
        .exec();
      if (!target) throw new NotFoundException('Staff member not found');
      const current = permissionsForProfile(target.staffProfile);
      const next = normalisePermissions([...current, ...request.permissions]);
      // Throws 403 on any escalation the manager is not allowed to make.
      await this.staff.update(
        vendorScope,
        request.userId.toString(),
        { staffRole: StaffRole.CUSTOM, permissions: next },
        actor,
      );
    }

    request.status = approve ? AccessRequestStatus.APPROVED : AccessRequestStatus.REJECTED;
    request.decidedBy = new Types.ObjectId(actor.sub);
    request.decidedAt = new Date();
    request.decisionNote = dto.note?.trim() ?? null;
    await request.save();

    await this.notifications.notify(request.userId.toString(), {
      ...NotificationTemplates.accessDecided(approve, request.decisionNote ?? null),
      data: { requestId: id },
    });
    return this.view(request.toObject() as RequestLean);
  }

  private async view(row: RequestLean): Promise<AccessRequestView> {
    return toView(row, await this.names([row.userId]));
  }

  private async names(ids: Types.ObjectId[]): Promise<Map<string, string>> {
    const rows = await this.users
      .find({ _id: { $in: ids } })
      .select('name')
      .lean<{ _id: Types.ObjectId; name: string }[]>()
      .exec();
    return new Map(rows.map((row) => [row._id.toString(), row.name]));
  }
}

function toView(row: RequestLean, names: Map<string, string>): AccessRequestView {
  const id = row.userId.toString();
  return {
    id: row._id.toString(),
    staff: { id, name: names.get(id) ?? '' },
    permissions: normalisePermissions(row.permissions),
    reason: row.reason,
    status: row.status,
    decidedAt: iso(row.decidedAt),
    decisionNote: row.decisionNote ?? null,
    createdAt: iso(row.createdAt),
  };
}
