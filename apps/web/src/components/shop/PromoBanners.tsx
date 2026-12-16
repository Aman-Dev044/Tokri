'use client';

/**
 * The promo strip on the shop home — `GET /banners?placement=home`.
 *
 * Banners are written in the admin console and read here anonymously: the
 * endpoint is public, and a stale Authorization header on a public route only
 * invites a 401 on a page that should have rendered. When the list is empty,
 * or the request fails, the strip is simply not drawn — the home page already
 * stands on its own, and a broken promo is worse than no promo.
 *
 * ── WHERE A BANNER GOES ─────────────────────────────────────────────────────
 * `link.value` is an ID for store / category / product, so two of the three
 * need resolving before they can be routes this app has:
 *
 *   store     → `/stores/<slug>`. The storefront is keyed by SLUG and there is
 *               no public by-id lookup, so the id is matched against
 *               `GET /stores`. Unmatched → `/stores`, the list.
 *   category  → `/aisle/<aisleKey>`. A category belongs to an aisle; for a
 *               store's banner that is read from `GET /stores/:id/categories`.
 *               Unmatched (or platform-wide) → the home's category grid.
 *   product   → `/product/<id>` — that route IS keyed by id.
 *   coupon    → `/cart`, with the code printed on the banner to type at
 *               checkout.
 *   url       → the external link, in a new tab, `rel="noopener noreferrer"`.
 *
 * Until a lookup lands the banner points at its fallback, so it is never a
 * dead link while the page is still settling.
 */

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useShopQuery } from '@/hooks/useShopQuery';
import { api } from '@/lib/api-client';
import { isAisleKey } from '@mandi/design-system';
import {
  readAisleGroups,
  readPaged,
  readPublicBanner,
  readStore,
  type Paged,
  type PublicBanner,
} from '@/lib/shop/types';

/** How many banners the strip carries at most. The API caps `limit` at 20. */
const BANNER_LIMIT = 8;

/** The route a banner opens before (or without) any lookup. */
function fallbackHref(banner: PublicBanner): string | null {
  const value = banner.link.value;
  switch (banner.link.type) {
    case 'store':
      return banner.link.storeSlug
        ? `/stores/${encodeURIComponent(banner.link.storeSlug)}`
        : '/stores';
    case 'category':
      return banner.link.aisleKey && isAisleKey(banner.link.aisleKey)
        ? `/aisle/${banner.link.aisleKey}`
        : '/shop#categories';
    case 'product':
      return value === null ? null : `/product/${encodeURIComponent(value)}`;
    case 'coupon':
      return '/cart';
    case 'url':
      return value !== null && value.startsWith('https://') ? value : null;
    default:
      return null;
  }
}

/**
 * Resolves store and category ids to routes this app has. One request for
 * the store list (only if a store banner needs it) and one per store whose
 * category banner needs its aisles — never one per banner.
 */
function useResolvedLinks(banners: readonly PublicBanner[]): Record<string, string> {
  const [resolved, setResolved] = useState<Record<string, string>>({});

  useEffect(() => {
    // The API resolves `storeSlug` / `aisleKey` itself; these lookups only
    // cover a banner served without them (an older API).
    const storeLinks = banners.filter(
      (banner) => banner.link.type === 'store' && !banner.link.storeSlug,
    );
    const categoryLinks = banners.filter(
      (banner) =>
        banner.link.type === 'category' && banner.vendorId !== null && !banner.link.aisleKey,
    );
    if (storeLinks.length === 0 && categoryLinks.length === 0) {
      setResolved({});
      return;
    }

    const controller = new AbortController();
    let live = true;

    void (async () => {
      const out: Record<string, string> = {};

      if (storeLinks.length > 0) {
        try {
          const raw = await api.get<unknown>('/stores', {
            query: { limit: 100 },
            anonymous: true,
            signal: controller.signal,
          });
          const stores = readPaged(raw, readStore).data;
          for (const banner of storeLinks) {
            const store = stores.find((candidate) => candidate.id === banner.link.value);
            if (store) out[banner.id] = `/stores/${encodeURIComponent(store.slug)}`;
          }
        } catch {
          // The fallback (`/stores`) stands.
        }
      }

      const vendorIds = [...new Set(categoryLinks.map((banner) => banner.vendorId as string))];
      await Promise.all(
        vendorIds.map(async (vendorId) => {
          try {
            const raw = await api.get<unknown>(
              `/stores/${encodeURIComponent(vendorId)}/categories`,
              { anonymous: true, signal: controller.signal },
            );
            const aisles = readAisleGroups(raw);
            for (const banner of categoryLinks) {
              if (banner.vendorId !== vendorId) continue;
              const aisle = aisles.find((group) =>
                group.categories.some((category) => category.id === banner.link.value),
              );
              if (aisle) out[banner.id] = `/aisle/${aisle.aisleKey}`;
            }
          } catch {
            // The fallback (the category grid) stands.
          }
        }),
      );

      if (live) setResolved(out);
    })();

    return () => {
      live = false;
      controller.abort();
    };
  }, [banners]);

  return resolved;
}

export function PromoBanners() {
  const banners = useShopQuery<Paged<PublicBanner>>(
    '/banners',
    useMemo(() => ({ placement: 'home', limit: BANNER_LIMIT }), []),
    {
      anonymous: true,
      read: useCallback((raw: unknown) => readPaged(raw, readPublicBanner), []),
    },
  );

  // Sample data never stands in for a promotion: a fixture banner would be an
  // offer nobody made.
  const rows = useMemo(
    () => (banners.isFixture ? [] : (banners.data?.data ?? [])),
    [banners.isFixture, banners.data],
  );
  const resolved = useResolvedLinks(rows);

  if (rows.length === 0) return null;

  return (
    <section className="shop-promo" aria-label="Offers">
      <div className="shop-promo__track">
        {rows.map((banner, index) => (
          <PromoCard
            key={banner.id}
            banner={banner}
            href={resolved[banner.id] ?? fallbackHref(banner)}
            priority={index === 0}
          />
        ))}
      </div>
    </section>
  );
}

function PromoCard({
  banner,
  href,
  priority,
}: {
  banner: PublicBanner;
  href: string | null;
  priority: boolean;
}) {
  const coupon = banner.link.type === 'coupon' ? banner.link.value : null;
  const cta = banner.ctaLabel ?? (coupon !== null ? 'Shop now' : null);

  const body = (
    <>
      <span className="shop-promo__media">
        {/* eslint-disable-next-line @next/next/no-img-element -- admin-uploaded CDN/S3 URL; the remote host is not in remotePatterns */}
        <img
          src={banner.imageUrl}
          alt=""
          loading={priority ? 'eager' : 'lazy'}
          decoding="async"
          className="shop-promo__img"
        />
      </span>
      <span className="shop-promo__body">
        <span className="shop-promo__title">{banner.title}</span>
        {banner.subtitle ? <span className="shop-promo__sub">{banner.subtitle}</span> : null}
        {coupon !== null || cta !== null ? (
          <span className="shop-promo__foot">
            {coupon !== null ? (
              <span className="shop-promo__code">
                Code <strong className="mono">{coupon}</strong>
              </span>
            ) : null}
            {cta !== null && href !== null ? <span className="shop-promo__cta">{cta}</span> : null}
          </span>
        ) : null}
      </span>
    </>
  );

  if (href === null) {
    return <div className="shop-promo__card">{body}</div>;
  }

  if (banner.link.type === 'url') {
    return (
      <a className="shop-promo__card" href={href} target="_blank" rel="noopener noreferrer">
        {body}
        <span className="mnd-visually-hidden"> (opens in a new tab)</span>
      </a>
    );
  }

  return (
    <Link className="shop-promo__card" href={href}>
      {body}
    </Link>
  );
}
