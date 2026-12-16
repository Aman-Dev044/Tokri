import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type BannerDocument = HydratedDocument<Banner>;

/** Where in the customer apps a banner is shown. */
export enum BannerPlacement {
  HOME = 'home',
  CART = 'cart',
  STORE = 'store',
}

/** What tapping the banner opens. */
export enum BannerLinkType {
  NONE = 'none',
  STORE = 'store',
  CATEGORY = 'category',
  PRODUCT = 'product',
  COUPON = 'coupon',
  URL = 'url',
}

@Schema({ _id: false })
export class BannerLink {
  @Prop({ type: String, enum: BannerLinkType, required: true, default: BannerLinkType.NONE })
  type: BannerLinkType;

  /**
   * The target: a store/category/product id, a coupon code, or an https
   * URL. Null for NONE.
   */
  @Prop({ type: String, default: null, trim: true })
  value?: string | null;
}
export const BannerLinkSchema = SchemaFactory.createForClass(BannerLink);

/**
 * ════════════════════════════════════════════════════════════════════════
 *  BANNER — a promotional card the admin team manages
 * ════════════════════════════════════════════════════════════════════════
 *
 * Marketing content that is NOT a coupon: a seasonal store highlight, a
 * new-category launch. Coupons stay on `GET /coupons`; a banner may link
 * to one (`link.type = coupon`) but never carries a discount itself, so
 * the checkout never has to trust anything stored here.
 *
 * `vendorId` set = a banner about one store: it is listed for that store
 * (and on the home feed). Null = platform-wide.
 */
@Schema({ timestamps: true, collection: 'banners' })
export class Banner {
  @Prop({ required: true, trim: true })
  title: string;

  @Prop({ type: String, default: null, trim: true })
  subtitle?: string | null;

  @Prop({ required: true, trim: true })
  imageUrl: string;

  @Prop({ type: String, default: null, trim: true })
  ctaLabel?: string | null;

  @Prop({ type: BannerLinkSchema, default: () => ({ type: BannerLinkType.NONE }) })
  link: BannerLink;

  @Prop({ type: String, enum: BannerPlacement, required: true, default: BannerPlacement.HOME })
  placement: BannerPlacement;

  @Prop({ type: Types.ObjectId, ref: 'Vendor', default: null })
  vendorId?: Types.ObjectId | null;

  /** Higher first. */
  @Prop({ type: Number, default: 0 })
  priority: number;

  @Prop({ type: Date, default: null })
  validFrom?: Date | null;

  @Prop({ type: Date, default: null })
  validTo?: Date | null;

  @Prop({ type: Boolean, default: true })
  isActive: boolean;

  @Prop({ type: Types.ObjectId, ref: 'User', default: null })
  createdBy?: Types.ObjectId | null;

  createdAt?: Date;
  updatedAt?: Date;
}

export const BannerSchema = SchemaFactory.createForClass(Banner);

// The public feed: active, by placement, highest priority first.
BannerSchema.index({ isActive: 1, placement: 1, priority: -1 });
BannerSchema.index({ vendorId: 1 });
