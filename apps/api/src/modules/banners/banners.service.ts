import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { FilterQuery, Model, Types } from 'mongoose';

import { JwtUser } from '../../common/decorators/current-user.decorator';
import { Paginated, paginate } from '../../common/dto/paginated';
import {
  Banner,
  BannerDocument,
  BannerLinkType,
  BannerPlacement,
} from '../../database/schemas/banner.schema';
import {
  Category,
  CategoryDocument,
} from '../../database/schemas/category.schema';
import {
  Vendor,
  VendorDocument,
  VendorStatus,
} from '../../database/schemas/vendor.schema';
import { AuditService } from '../admin/audit/audit.service';
import { problem } from '../shop/common/problem';
import {
  PresignedUpload,
  VendorImagesService,
} from '../vendor/catalog/images.service';
import {
  AdminListBannersQueryDto,
  BannerLinkDto,
  CreateBannerDto,
  ListPublicBannersQueryDto,
  UpdateBannerDto,
} from './banners.dto';

export type BannerState = 'live' | 'scheduled' | 'expired' | 'inactive';

/** What the customer apps render. No admin bookkeeping. */
export interface PublicBanner {
  id: string;
  title: string;
  subtitle: string | null;
  imageUrl: string;
  ctaLabel: string | null;
  link: {
    type: BannerLinkType;
    value: string | null;
    /**
     * Resolved for the apps' routes, which are keyed by slug / aisle:
     * `storeSlug` for a store link, `aisleKey` for a category link. Null
     * when the target no longer exists or is not public.
     */
    storeSlug?: string | null;
    aisleKey?: string | null;
  };
  placement: BannerPlacement;
  vendorId: string | null;
  validTo: string | null;
}

export interface AdminBannerRow extends PublicBanner {
  priority: number;
  validFrom: string | null;
  isActive: boolean;
  /** Derived from `isActive` and the window, at read time. */
  state: BannerState;
  storeName: string | null;
  createdAt: string | null;
  updatedAt: string | null;
}

type BannerLean = Banner & { _id: Types.ObjectId };

const COUPON_CODE = /^[A-Za-z0-9_-]{4,24}$/;

/**
 * ════════════════════════════════════════════════════════════════════════
 *  BANNERS — the promotional CMS
 * ════════════════════════════════════════════════════════════════════════
 *
 * Admins write; anyone may read the live set. A banner is display-only:
 * it can POINT at a coupon, a store or a product, but it never carries a
 * price or a discount, so nothing here is trusted by the checkout.
 *
 * A store banner (`vendorId`) is only served while that store is
 * APPROVED — a suspended store's promotion disappears with it, without
 * anyone having to remember to switch the banner off.
 */
@Injectable()
export class BannersService {
  constructor(
    @InjectModel(Banner.name) private readonly banners: Model<BannerDocument>,
    @InjectModel(Vendor.name) private readonly vendors: Model<VendorDocument>,
    @InjectModel(Category.name)
    private readonly categories: Model<CategoryDocument>,
    private readonly images: VendorImagesService,
    private readonly audit: AuditService,
  ) {}

  // ── Public ───────────────────────────────────────────────────────────

  async listPublic(query: ListPublicBannersQueryDto): Promise<Paginated<PublicBanner>> {
    const page = query.page ?? 1;
    const limit = Math.min(query.limit ?? 10, 20);
    const now = new Date();

    const filter: FilterQuery<BannerDocument> = {
      isActive: true,
      placement: query.placement ?? BannerPlacement.HOME,
      $and: [
        { $or: [{ validFrom: null }, { validFrom: { $lte: now } }] },
        { $or: [{ validTo: null }, { validTo: { $gte: now } }] },
      ],
    };

    if (query.vendorId) {
      filter.vendorId = { $in: [new Types.ObjectId(query.vendorId), null] };
    }

    // A store banner is only shown while its store is APPROVED — joined
    // per banner, so the cost follows the banners, not the store count.
    const [result] = await this.banners
      .aggregate<{ rows: BannerLean[]; total: { n: number }[] }>([
        { $match: filter },
        {
          $lookup: {
            from: 'vendors',
            localField: 'vendorId',
            foreignField: '_id',
            pipeline: [{ $project: { status: 1 } }],
            as: 'store',
          },
        },
        {
          $match: {
            $or: [{ vendorId: null }, { 'store.status': VendorStatus.APPROVED }],
          },
        },
        { $project: { store: 0 } },
        {
          $facet: {
            rows: [
              { $sort: { priority: -1, createdAt: -1 } },
              { $skip: (page - 1) * limit },
              { $limit: limit },
            ],
            total: [{ $count: 'n' }],
          },
        },
      ])
      .exec();

    return paginate(
      await this.resolveTargets((result?.rows ?? []).map(toPublic)),
      result?.total[0]?.n ?? 0,
      page,
      limit,
    );
  }

  /**
   * Store and category links carry an id; the apps route by store slug
   * and by aisle. Resolved here in two queries for the whole page, so a
   * client never has to list every store to find one.
   */
  private async resolveTargets(rows: PublicBanner[]): Promise<PublicBanner[]> {
    const ids = (type: BannerLinkType) =>
      rows
        .filter((row) => row.link.type === type && Types.ObjectId.isValid(row.link.value ?? ''))
        .map((row) => new Types.ObjectId(row.link.value as string));

    const storeIds = ids(BannerLinkType.STORE);
    const categoryIds = ids(BannerLinkType.CATEGORY);

    const [stores, categories] = await Promise.all([
      storeIds.length
        ? this.vendors
            .find({ _id: { $in: storeIds }, status: VendorStatus.APPROVED })
            .select('slug')
            .lean<{ _id: Types.ObjectId; slug: string }[]>()
            .exec()
        : [],
      categoryIds.length
        ? this.categories
            .find({ _id: { $in: categoryIds } })
            .select('aisleKey')
            .lean<{ _id: Types.ObjectId; aisleKey?: string | null }[]>()
            .exec()
        : [],
    ]);
    const slugBy = new Map(stores.map((row) => [row._id.toString(), row.slug]));
    const aisleBy = new Map(categories.map((row) => [row._id.toString(), row.aisleKey ?? null]));

    return rows.map((row) => {
      if (row.link.type === BannerLinkType.STORE) {
        return { ...row, link: { ...row.link, storeSlug: slugBy.get(row.link.value ?? '') ?? null } };
      }
      if (row.link.type === BannerLinkType.CATEGORY) {
        return { ...row, link: { ...row.link, aisleKey: aisleBy.get(row.link.value ?? '') ?? null } };
      }
      return row;
    });
  }

  // ── Admin ────────────────────────────────────────────────────────────

  async adminList(query: AdminListBannersQueryDto): Promise<Paginated<AdminBannerRow>> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const now = new Date();
    const filter: FilterQuery<BannerDocument> = {};

    if (query.placement) filter.placement = query.placement;
    if (query.isActive !== undefined) filter.isActive = query.isActive;
    switch (query.state) {
      case 'inactive':
        filter.isActive = false;
        break;
      case 'scheduled':
        filter.isActive = true;
        filter.validFrom = { $gt: now };
        break;
      case 'expired':
        filter.isActive = true;
        filter.validTo = { $lt: now };
        break;
      case 'live':
        filter.isActive = true;
        filter.$and = [
          { $or: [{ validFrom: null }, { validFrom: { $lte: now } }] },
          { $or: [{ validTo: null }, { validTo: { $gte: now } }] },
        ];
        break;
      default:
        break;
    }

    const [rows, total] = await Promise.all([
      this.banners
        .find(filter)
        .sort({ isActive: -1, priority: -1, createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean<BannerLean[]>()
        .exec(),
      this.banners.countDocuments(filter).exec(),
    ]);

    return paginate(await this.toAdminRows(rows, now), total, page, limit);
  }

  async findOne(id: string): Promise<AdminBannerRow> {
    const row = await this.mustFind(id);
    const [view] = await this.toAdminRows([row], new Date());
    return view;
  }

  async create(dto: CreateBannerDto, actor: JwtUser): Promise<AdminBannerRow> {
    const link = this.normaliseLink(dto.link);
    const window = resolveWindow(dto.validFrom ?? null, dto.validTo ?? null);
    const vendorId = await this.resolveVendor(dto.vendorId ?? null);

    const created = await this.banners.create({
      title: dto.title,
      subtitle: dto.subtitle ?? null,
      imageUrl: dto.imageUrl,
      ctaLabel: dto.ctaLabel ?? null,
      link,
      placement: dto.placement ?? BannerPlacement.HOME,
      vendorId,
      priority: dto.priority ?? 0,
      validFrom: window.from,
      validTo: window.to,
      isActive: dto.isActive ?? true,
      createdBy: Types.ObjectId.isValid(actor.sub) ? new Types.ObjectId(actor.sub) : null,
    });

    const view = await this.findOne(created._id.toString());
    await this.audit.record({
      action: 'admin.banners.create',
      entity: 'Banner',
      entityId: view.id,
      before: null,
      after: auditShape(view),
      actor,
    });
    return view;
  }

  async update(id: string, dto: UpdateBannerDto, actor: JwtUser): Promise<AdminBannerRow> {
    const banner = await this.mustFindDoc(id);
    const before = await this.findOne(id);

    if (dto.title !== undefined) banner.title = dto.title;
    if (dto.subtitle !== undefined) banner.subtitle = dto.subtitle;
    if (dto.imageUrl !== undefined) banner.imageUrl = dto.imageUrl;
    if (dto.ctaLabel !== undefined) banner.ctaLabel = dto.ctaLabel;
    if (dto.link !== undefined) banner.link = this.normaliseLink(dto.link);
    if (dto.placement !== undefined) banner.placement = dto.placement;
    if (dto.vendorId !== undefined) banner.vendorId = await this.resolveVendor(dto.vendorId);
    if (dto.priority !== undefined) banner.priority = dto.priority;
    if (dto.isActive !== undefined) banner.isActive = dto.isActive;

    const window = resolveWindow(
      dto.validFrom !== undefined ? dto.validFrom : iso(banner.validFrom),
      dto.validTo !== undefined ? dto.validTo : iso(banner.validTo),
    );
    banner.validFrom = window.from;
    banner.validTo = window.to;

    await banner.save();
    const after = await this.findOne(id);
    await this.audit.record({
      action: 'admin.banners.update',
      entity: 'Banner',
      entityId: id,
      before: auditShape(before),
      after: auditShape(after),
      actor,
    });
    return after;
  }

  /**
   * A hard delete. A banner is display content with no money attached
   * and nothing references it, so there is no history to keep beyond
   * the audit row this writes.
   */
  async remove(id: string, actor: JwtUser): Promise<void> {
    const before = await this.findOne(id);
    await this.banners.deleteOne({ _id: new Types.ObjectId(id) }).exec();
    await this.audit.record({
      action: 'admin.banners.delete',
      entity: 'Banner',
      entityId: id,
      before: auditShape(before),
      after: null,
      actor,
    });
  }

  presignImage(contentType: string, sizeBytes: number): PresignedUpload {
    return this.images.presignBannerImage(contentType, sizeBytes);
  }

  // ── Internals ────────────────────────────────────────────────────────

  private normaliseLink(link: BannerLinkDto | undefined): { type: BannerLinkType; value: string | null } {
    if (!link || link.type === BannerLinkType.NONE) {
      return { type: BannerLinkType.NONE, value: null };
    }
    const value = (link.value ?? '').trim();
    const bad = (message: string) =>
      new BadRequestException(problem('BANNER_LINK_INVALID', message, { type: link.type }));

    switch (link.type) {
      case BannerLinkType.STORE:
      case BannerLinkType.CATEGORY:
      case BannerLinkType.PRODUCT:
        if (!Types.ObjectId.isValid(value)) throw bad(`A ${link.type} link needs a valid id.`);
        return { type: link.type, value };
      case BannerLinkType.COUPON:
        if (!COUPON_CODE.test(value)) throw bad('A coupon link needs a coupon code.');
        return { type: link.type, value: value.toUpperCase() };
      case BannerLinkType.URL: {
        let url: URL | null = null;
        try {
          url = new URL(value);
        } catch {
          url = null;
        }
        if (!url || url.protocol !== 'https:') throw bad('A url link must be an https URL.');
        return { type: link.type, value: url.toString() };
      }
      default:
        throw bad('Unknown link type.');
    }
  }

  private async resolveVendor(id: string | null): Promise<Types.ObjectId | null> {
    if (id === null) return null;
    const vendorId = new Types.ObjectId(id);
    const exists = await this.vendors.exists({ _id: vendorId }).exec();
    if (!exists) {
      throw new BadRequestException(problem('STORE_NOT_FOUND', 'No store with that id.'));
    }
    return vendorId;
  }

  private async mustFind(id: string): Promise<BannerLean> {
    if (!Types.ObjectId.isValid(id)) throw new NotFoundException('Banner not found');
    const row = await this.banners.findById(new Types.ObjectId(id)).lean<BannerLean | null>().exec();
    if (!row) throw new NotFoundException('Banner not found');
    return row;
  }

  private async mustFindDoc(id: string): Promise<BannerDocument> {
    if (!Types.ObjectId.isValid(id)) throw new NotFoundException('Banner not found');
    const row = await this.banners.findById(new Types.ObjectId(id)).exec();
    if (!row) throw new NotFoundException('Banner not found');
    return row;
  }

  private async toAdminRows(rows: BannerLean[], now: Date): Promise<AdminBannerRow[]> {
    const vendorIds = rows
      .map((row) => row.vendorId)
      .filter((id): id is Types.ObjectId => !!id);
    const stores = vendorIds.length
      ? await this.vendors
          .find({ _id: { $in: vendorIds } })
          .select('storeName')
          .lean<{ _id: Types.ObjectId; storeName: string }[]>()
          .exec()
      : [];
    const nameBy = new Map(stores.map((row) => [row._id.toString(), row.storeName]));

    return rows.map((row) => ({
      ...toPublic(row),
      priority: row.priority ?? 0,
      validFrom: iso(row.validFrom),
      isActive: row.isActive,
      state: stateOf(row, now),
      storeName: row.vendorId ? (nameBy.get(row.vendorId.toString()) ?? null) : null,
      createdAt: iso(row.createdAt),
      updatedAt: iso(row.updatedAt),
    }));
  }
}

const iso = (value?: Date | null): string | null =>
  value ? new Date(value).toISOString() : null;

function toPublic(row: BannerLean): PublicBanner {
  return {
    id: row._id.toString(),
    title: row.title,
    subtitle: row.subtitle ?? null,
    imageUrl: row.imageUrl,
    ctaLabel: row.ctaLabel ?? null,
    link: { type: row.link?.type ?? BannerLinkType.NONE, value: row.link?.value ?? null },
    placement: row.placement,
    vendorId: row.vendorId ? row.vendorId.toString() : null,
    validTo: iso(row.validTo),
  };
}

function stateOf(row: BannerLean, now: Date): BannerState {
  if (!row.isActive) return 'inactive';
  if (row.validFrom && row.validFrom > now) return 'scheduled';
  if (row.validTo && row.validTo < now) return 'expired';
  return 'live';
}

function resolveWindow(
  from: string | null,
  to: string | null,
): { from: Date | null; to: Date | null } {
  const start = from ? new Date(from) : null;
  const end = to ? new Date(to) : null;
  if (start && end && start.getTime() > end.getTime()) {
    throw new BadRequestException(
      problem('BANNER_WINDOW_INVALID', 'validFrom must be before validTo.'),
    );
  }
  return { from: start, to: end };
}

const auditShape = (row: AdminBannerRow) => ({
  title: row.title,
  imageUrl: row.imageUrl,
  link: row.link,
  placement: row.placement,
  vendorId: row.vendorId,
  priority: row.priority,
  validFrom: row.validFrom,
  validTo: row.validTo,
  isActive: row.isActive,
});
