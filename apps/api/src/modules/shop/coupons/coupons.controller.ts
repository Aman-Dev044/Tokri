import { Controller, Get, Injectable, Query } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ApiOperation, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsMongoId, IsOptional } from 'class-validator';
import { FilterQuery, Model, Types } from 'mongoose';

import { Public } from '../../../common/decorators/public.decorator';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto';
import { Paginated, paginate } from '../../../common/dto/paginated';
import {
  Coupon,
  CouponDocument,
  CouponType,
} from '../../../database/schemas/coupon.schema';
import {
  Vendor,
  VendorDocument,
  VendorStatus,
} from '../../../database/schemas/vendor.schema';

/** `GET /coupons?vendorId=&page=&limit=` */
export class ListPublicCouponsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    description: "Also list this store's own coupons (platform-wide ones are always listed).",
  })
  @IsOptional()
  @IsMongoId()
  vendorId?: string;
}

export interface PublicCoupon {
  code: string;
  type: CouponType;
  /** PERCENT: whole percent. FLAT: integer paise. */
  value: number;
  /** Minimum items subtotal, integer paise. */
  minOrder: number;
  /** PERCENT only: the most it takes off, integer paise. */
  maxDiscount: number | null;
  description: string | null;
  validTo: string;
  /** `platform` works at every store; `store` only at `vendorId`. */
  scope: 'platform' | 'store';
  vendorId: string | null;
}

/**
 * The offers a customer can see before typing anything — what the app's
 * home strip and cart "available offers" list show instead of the
 * SAVE10 / FRESH15 constants they used to hardcode.
 *
 * Public, like the rest of the catalogue: a coupon that is listed is an
 * advertisement. Only live ones appear — active, inside their window, not
 * used up, and not marked private (`isPublic: false`). Listing a code
 * says nothing about whether THIS customer can still use it (per-user
 * limits, first-order rules); `POST /checkout/validate` is the answer to
 * that, with the reason when it cannot.
 */
@Injectable()
export class PublicCouponsService {
  constructor(
    @InjectModel(Coupon.name) private readonly coupons: Model<CouponDocument>,
    @InjectModel(Vendor.name) private readonly vendors: Model<VendorDocument>,
  ) {}

  async list(query: ListPublicCouponsQueryDto): Promise<Paginated<PublicCoupon>> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const now = new Date();

    // A store's own codes only for a store a customer can actually buy
    // from; an unknown or unapproved id quietly narrows to platform-wide.
    let storeId: Types.ObjectId | null = null;
    if (query.vendorId) {
      const store = await this.vendors
        .findOne({ _id: new Types.ObjectId(query.vendorId), status: VendorStatus.APPROVED })
        .select('_id')
        .lean()
        .exec();
      storeId = store?._id ?? null;
    }

    const filter: FilterQuery<CouponDocument> = {
      isActive: true,
      isPublic: { $ne: false },
      validFrom: { $lte: now },
      validTo: { $gte: now },
      vendorId: storeId ? { $in: [null, storeId] } : null,
      // Used up: a usage cap that has been reached. 0 means uncapped.
      $or: [{ usageLimit: { $lte: 0 } }, { $expr: { $lt: ['$usedCount', '$usageLimit'] } }],
    };

    const [rows, total] = await Promise.all([
      this.coupons
        .find(filter)
        // Ending soonest first — the offer most worth showing right now.
        .sort({ validTo: 1, code: 1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean()
        .exec(),
      this.coupons.countDocuments(filter).exec(),
    ]);

    return paginate(
      rows.map((row) => ({
        code: row.code,
        type: row.type,
        value: row.value,
        minOrder: row.minOrder ?? 0,
        maxDiscount: row.maxDiscount ?? null,
        description: row.description ?? null,
        validTo: row.validTo.toISOString(),
        scope: row.vendorId ? ('store' as const) : ('platform' as const),
        vendorId: row.vendorId ? row.vendorId.toString() : null,
      })),
      total,
      page,
      limit,
    );
  }
}

@ApiTags('shop/coupons')
@Controller('coupons')
export class PublicCouponsController {
  constructor(private readonly coupons: PublicCouponsService) {}

  @Public()
  @Get()
  @ApiOperation({
    summary: 'Live offers a customer can apply',
    description:
      'Platform-wide coupons, plus one store’s own with ?vendorId=. Active, in date, not used up, not private. ' +
      'Whether this customer can still use one is answered by POST /checkout/validate.',
  })
  list(@Query() query: ListPublicCouponsQueryDto): Promise<Paginated<PublicCoupon>> {
    return this.coupons.list(query);
  }
}
