/**
 * SAMPLE DATA — not real, never presented as real.
 *
 * Backs `/admin/banners` when that endpoint cannot be reached, always behind
 * the amber banner. Written in the ENDPOINT's shape (`ApiBannerRow`) and read
 * through `fromApiBanner` like a live response, so the two cannot drift apart
 * unnoticed.
 *
 * ── DATES ───────────────────────────────────────────────────────────────────
 * The window is edited as two `YYYY-MM-DD` date inputs and sent as an IST
 * instant: the start of the first day and the end of the last. Turning a
 * stored instant back into a date input is done IN IST, not by slicing the
 * ISO string — `2026-10-20T00:00+05:30` is stored as `2026-10-19T18:30Z`, and
 * slicing that would quietly move the banner back a day on every save.
 */

export type BannerState = 'live' | 'scheduled' | 'expired' | 'inactive';
export type BannerPlacement = 'home' | 'cart' | 'store';
export type BannerLinkType = 'none' | 'store' | 'category' | 'product' | 'coupon' | 'url';

/** What `GET /admin/banners` returns per row (and `GET /admin/banners/:id`). */
export interface ApiBannerRow {
  id: string;
  title: string;
  subtitle: string | null;
  imageUrl: string;
  ctaLabel: string | null;
  link: { type: BannerLinkType; value: string | null };
  placement: BannerPlacement;
  vendorId: string | null;
  validTo: string | null;
  priority: number;
  validFrom: string | null;
  isActive: boolean;
  /** Derived by the API from `isActive` and the window, at read time. */
  state: BannerState;
  storeName: string | null;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface BannerRow {
  id: string;
  title: string;
  subtitle: string | null;
  imageUrl: string;
  ctaLabel: string | null;
  linkType: BannerLinkType;
  linkValue: string | null;
  placement: BannerPlacement;
  vendorId: string | null;
  storeName: string | null;
  priority: number;
  validFrom: string | null;
  validTo: string | null;
  isActive: boolean;
  state: BannerState;
  updatedAt: string | null;
}

export function fromApiBanner(row: ApiBannerRow): BannerRow {
  return {
    id: row.id,
    title: row.title,
    subtitle: row.subtitle ?? null,
    imageUrl: row.imageUrl,
    ctaLabel: row.ctaLabel ?? null,
    linkType: row.link?.type ?? 'none',
    linkValue: row.link?.value ?? null,
    placement: row.placement,
    vendorId: row.vendorId ?? null,
    storeName: row.storeName ?? null,
    priority: typeof row.priority === 'number' ? row.priority : 0,
    validFrom: row.validFrom ?? null,
    validTo: row.validTo ?? null,
    isActive: row.isActive,
    state: row.state,
    updatedAt: row.updatedAt ?? null,
  };
}

/** The editable slice — exactly what the drawer writes back. */
export interface BannerDraft {
  title: string;
  subtitle: string;
  imageUrl: string;
  ctaLabel: string;
  linkType: BannerLinkType;
  linkValue: string;
  placement: BannerPlacement;
  vendorId: string;
  /** Kept as typed text so a half-typed `-` is not snapped to 0. */
  priority: string;
  /** `YYYY-MM-DD`, or '' for an open end. */
  validFrom: string;
  validTo: string;
  isActive: boolean;
}

export const BLANK_BANNER: BannerDraft = {
  title: '',
  subtitle: '',
  imageUrl: '',
  ctaLabel: '',
  linkType: 'none',
  linkValue: '',
  placement: 'home',
  vendorId: '',
  priority: '0',
  validFrom: '',
  validTo: '',
  isActive: true,
};

const IST_DAY = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** A stored instant -> the IST calendar day for a date input. */
export function istDay(value: string | null): string {
  if (value === null) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : IST_DAY.format(date);
}

export function toDraft(row: BannerRow): BannerDraft {
  return {
    title: row.title,
    subtitle: row.subtitle ?? '',
    imageUrl: row.imageUrl,
    ctaLabel: row.ctaLabel ?? '',
    linkType: row.linkType,
    linkValue: row.linkValue ?? '',
    placement: row.placement,
    vendorId: row.vendorId ?? '',
    priority: String(row.priority),
    validFrom: istDay(row.validFrom),
    validTo: istDay(row.validTo),
    isActive: row.isActive,
  };
}

/**
 * The body for `POST /admin/banners` or `PATCH /admin/banners/:id`. Every
 * nullable field is sent explicitly — `null` is how the PATCH clears one, so
 * emptying the subtitle box actually removes the subtitle.
 */
export function toApiBannerBody(draft: BannerDraft): Record<string, unknown> {
  const text = (value: string) => (value.trim() === '' ? null : value.trim());
  const day = (value: string, end: boolean) =>
    value === '' ? null : `${value}T${end ? '23:59:59' : '00:00:00'}+05:30`;
  return {
    title: draft.title.trim(),
    subtitle: text(draft.subtitle),
    imageUrl: draft.imageUrl.trim(),
    ctaLabel: text(draft.ctaLabel),
    link:
      draft.linkType === 'none'
        ? { type: 'none' }
        : { type: draft.linkType, value: draft.linkValue.trim() },
    placement: draft.placement,
    vendorId: text(draft.vendorId),
    priority: Number.parseInt(draft.priority, 10) || 0,
    validFrom: day(draft.validFrom, false),
    validTo: day(draft.validTo, true),
    isActive: draft.isActive,
  };
}

export const BANNER_STATE_LABEL: Readonly<Record<BannerState, string>> = {
  live: 'Live',
  scheduled: 'Scheduled',
  expired: 'Expired',
  inactive: 'Inactive',
};

export const PLACEMENT_LABEL: Readonly<Record<BannerPlacement, string>> = {
  home: 'Home',
  cart: 'Cart',
  store: 'Store page',
};

export const LINK_TYPE_LABEL: Readonly<Record<BannerLinkType, string>> = {
  none: 'Nothing — display only',
  store: 'A store',
  category: 'A category',
  product: 'A product',
  coupon: 'A coupon code',
  url: 'A web page (https)',
};

/** `POST /admin/banners/image-upload` response. */
export interface PresignedBannerUpload {
  uploadUrl: string;
  method: 'PUT';
  headers: Record<string, string>;
  key: string;
  publicUrl: string;
  expiresAt: string;
  expiresInSeconds: number;
  maxBytes: number;
}

/** The samples, in the endpoint's own shape — see `ApiBannerRow`. */
export const BANNERS_FIXTURE: readonly ApiBannerRow[] = [
  {
    id: 'bnr_01',
    title: 'Winter greens are in',
    subtitle: 'Sarson, methi and bathua — picked this morning',
    imageUrl: 'https://cdn.example.com/banners/winter-greens.webp',
    ctaLabel: 'Shop greens',
    link: { type: 'category', value: '66f0c0ffee0000000000a001' },
    placement: 'home',
    vendorId: null,
    validTo: '2027-01-31T23:59:59+05:30',
    priority: 50,
    validFrom: '2026-12-01T00:00:00+05:30',
    isActive: true,
    state: 'live',
    storeName: null,
    createdAt: '2026-11-28T10:00:00+05:30',
    updatedAt: '2026-12-01T09:00:00+05:30',
  },
  {
    id: 'bnr_02',
    title: '₹100 off your first order',
    subtitle: 'Use WELCOME100 at checkout',
    imageUrl: 'https://cdn.example.com/banners/welcome.webp',
    ctaLabel: 'Copy code',
    link: { type: 'coupon', value: 'WELCOME100' },
    placement: 'cart',
    vendorId: null,
    validTo: null,
    priority: 10,
    validFrom: null,
    isActive: true,
    state: 'live',
    storeName: null,
    createdAt: '2026-10-02T12:00:00+05:30',
    updatedAt: '2026-10-02T12:00:00+05:30',
  },
  {
    id: 'bnr_03',
    title: 'New Year party packs',
    subtitle: null,
    imageUrl: 'https://cdn.example.com/banners/new-year.webp',
    ctaLabel: 'Explore',
    link: { type: 'store', value: '66f0c0ffee0000000000b002' },
    placement: 'home',
    vendorId: '66f0c0ffee0000000000b002',
    validTo: '2027-01-01T23:59:59+05:30',
    priority: 80,
    validFrom: '2026-12-26T00:00:00+05:30',
    isActive: true,
    state: 'scheduled',
    storeName: 'Nandini Fresh, HSR',
    createdAt: '2026-12-10T16:30:00+05:30',
    updatedAt: '2026-12-10T16:30:00+05:30',
  },
  {
    id: 'bnr_04',
    title: 'Diwali sweets are here',
    subtitle: 'Up to 20% off at Sharma Sweets',
    imageUrl: 'https://cdn.example.com/banners/diwali.webp',
    ctaLabel: 'Shop now',
    link: { type: 'url', value: 'https://example.com/diwali' },
    placement: 'home',
    vendorId: null,
    validTo: '2026-11-05T23:59:59+05:30',
    priority: 0,
    validFrom: '2026-10-20T00:00:00+05:30',
    isActive: true,
    state: 'expired',
    storeName: null,
    createdAt: '2026-10-15T11:00:00+05:30',
    updatedAt: '2026-10-15T11:00:00+05:30',
  },
  {
    id: 'bnr_05',
    title: 'Fresh bakes before 8am',
    subtitle: null,
    imageUrl: 'https://cdn.example.com/banners/bakery.webp',
    ctaLabel: null,
    link: { type: 'none', value: null },
    placement: 'store',
    vendorId: null,
    validTo: null,
    priority: -5,
    validFrom: null,
    isActive: false,
    state: 'inactive',
    storeName: null,
    createdAt: '2026-09-01T08:00:00+05:30',
    updatedAt: '2026-11-11T08:00:00+05:30',
  },
];
