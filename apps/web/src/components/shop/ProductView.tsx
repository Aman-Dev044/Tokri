'use client';

/**
 * One product, given room — laid out as the client app's "Item Details".
 *
 * Top to bottom: the photo carousel on white with its angle label and dots;
 * the name with a round favourite button beside it; the price, the struck
 * MRP, an "x% OFF" chip and a rating pill; the description with Read More;
 * the "Shop" card for the store that sells it; reviews; similar products,
 * two across; and a bar pinned to the bottom of a phone with an outlined
 * "Add to Cart" and a filled "Buy Now". On a desktop the bar sits in the
 * column under the price instead of floating. The aisle the product belongs
 * to still tints the page while you are on it.
 *
 * ── THE GALLERY ─────────────────────────────────────────────────────────────
 * `images` is an ARRAY on every product response, so `ProductGallery` below
 * is a real gallery: a main stage plus a row of dots, arrow-key navigable,
 * with the frame stated on the stage ("Photo 2 of 4") so you can tell "one
 * photo" from "the others have not loaded".
 *
 * The stage carries an EXPLICIT aspect ratio, so the page reserves its space
 * before a single byte of image arrives. Without that, a product page reflows
 * under the reader's thumb exactly as they reach for Add — the specific layout
 * shift that makes people tap the wrong control.
 *
 * ── AND WHEN THERE ARE NO IMAGES AT ALL ─────────────────────────────────────
 * The gallery draws `ProductMedia`'s aisle-tinted plate and says so in one
 * line. A stock photo of someone else's mango would be a fabrication, and a
 * grey box with a broken-image glyph reads as a bug.
 *
 * ── SIMILAR PRODUCTS ────────────────────────────────────────────────────────
 * The same market-wide `GET /products` the shop home reads, narrowed to this
 * product's aisle and the customer's location — the endpoint and its reader
 * are shared, nothing new is asked of the API. Hidden, not apologised for,
 * when the aisle has nothing else in it.
 */

import Image from 'next/image';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { formatPaise, getAisle, useAisle } from '@mandi/design-system';
import { useGeolocation, marketLocationQuery } from '@/hooks/useGeolocation';
import { useShopQuery } from '@/hooks/useShopQuery';
import { formatPackSize } from '@/lib/shop/format';
import {
  readMarketProduct,
  readPaged,
  readProductDetail,
  type MarketProduct,
  type Paged,
  type ProductDetail,
} from '@/lib/shop/types';
import { MAX_QTY_PER_LINE, useBasket, type BasketStore } from './BasketProvider';
import { ShopIcon } from './icons';
import { ErrorNotice, FixtureBanner } from './notices';
import { ProductCard, ProductMedia } from './ProductCard';
import { ProductReviews } from './ProductReviews';
import { QuantityStepper } from './QuantityStepper';
import { WishlistHeart } from './WishlistProvider';
import { formatRating } from '@/lib/shop/engagement';

/** How many similar products the two-across grid shows. */
const SIMILAR_COUNT = 4;

/** A description longer than this opens folded, with Read More. */
const DESC_FOLD = 180;

export function ProductView({ productId }: { productId: string }) {
  const router = useRouter();
  const geo = useGeolocation();
  const { setAisle } = useAisle();
  const { add, qtyOf, setQty } = useBasket();
  const [draftQty, setDraftQty] = useState(1);
  const [descOpen, setDescOpen] = useState(false);
  const addRef = useRef<HTMLButtonElement | null>(null);
  const buyRef = useRef<HTMLButtonElement | null>(null);

  /* `GET /products/:id` → ProductDetail: the ONLY product response that
     carries its store. That store is what the basket is keyed on. */
  const query = useShopQuery<ProductDetail | null>(
    `/products/${encodeURIComponent(productId)}`,
    undefined,
    {
      anonymous: true,
      read: useCallback((raw: unknown) => readProductDetail(raw), []),
    },
  );

  const product = query.data;
  const aisleKey = product?.aisleKey ?? null;

  useEffect(() => {
    setAisle(aisleKey);
    return () => {
      setAisle(null);
    };
  }, [aisleKey, setAisle]);

  /* A different product (client-side navigation from "Similar products")
     starts folded and at one again. */
  useEffect(() => {
    setDescOpen(false);
    setDraftQty(1);
  }, [productId]);

  /* Similar products — see the header. One extra row is asked for, because
     the product itself is usually among them and is filtered out. */
  const similarParams = useMemo(
    () => ({
      aisleKey: aisleKey ?? undefined,
      ...marketLocationQuery(geo.location),
      limit: SIMILAR_COUNT + 1,
    }),
    [aisleKey, geo.location],
  );
  const similar = useShopQuery<Paged<MarketProduct>>('/products', similarParams, {
    anonymous: true,
    enabled: geo.ready && aisleKey !== null,
    read: useCallback((raw: unknown) => readPaged(raw, readMarketProduct), []),
  });
  const similarRows = useMemo(
    () =>
      (similar.data?.data ?? []).filter((row) => row.id !== productId).slice(0, SIMILAR_COUNT),
    [similar.data, productId],
  );

  if (query.loading && !query.hasLoadedOnce) {
    return (
      <div className="shell shop-page shop-pdp">
        <div className="shop-product">
          <span className="shop-skel shop-skel--block shop-product__media" />
          <div className="shop-product__body">
            <span className="shop-skel shop-skel--line" style={{ width: '70%', height: '1.6rem' }} />
            <span className="shop-skel shop-skel--line shop-skel--small" style={{ width: '35%' }} />
            <span className="shop-skel shop-skel--line" style={{ width: '45%', height: '1.6rem' }} />
          </div>
        </div>
      </div>
    );
  }

  if (query.error !== null) {
    return (
      <div className="shell shop-page">
        <ErrorNotice error={query.error} onRetry={query.refetch} what="this product" />
        <p className="shop-empty">
          <Link href="/shop">Back to the shop</Link>
        </p>
      </div>
    );
  }

  if (product === null) {
    return (
      <div className="shell shop-page">
        <h1 className="shop-page__title">Product not found</h1>
        <p className="lede">
          That item is no longer listed. <Link href="/shop">Browse the market</Link>.
        </p>
      </div>
    );
  }

  const inBasket = qtyOf(product.id);
  const aisle = aisleKey === null ? null : getAisle(aisleKey);
  const discount = product.mrp > product.price ? product.discountPct : null;
  const ceiling = Math.min(product.availableQty, MAX_QTY_PER_LINE);
  const packSize = formatPackSize(product.unit, product.unitValue);
  const basketStore: BasketStore = {
    vendorId: product.store.id,
    storeName: product.store.storeName,
    storeSlug: product.store.slug,
  };
  const description = product.description;
  const folds = description !== null && description.length > DESC_FOLD;

  return (
    <div className="shell shop-page shop-pdp" data-buyable={product.inStock ? 'true' : 'false'}>
      {query.isFixture ? <FixtureBanner endpoint={`GET /products/${productId}`} /> : null}

      <nav className="eyebrow shop-product__crumbs" aria-label="Breadcrumb">
        {/* `/shop` first: that is the customer home now, and the crumb has
            to lead back to where they came from. The aisle crumb links into
            the same grid with the category applied, not to a second screen
            that shows the same products in a different shape. */}
        <Link href="/shop">Shop</Link>
        {aisle !== null ? (
          <>
            {' · '}
            <Link href={`/shop?aisleKey=${aisle.key}`}>{aisle.name}</Link>
          </>
        ) : null}
      </nav>

      <div className="shop-product">
        <ProductGallery product={product} />

        <div className="shop-product__body">
          <div className="shop-product__titlerow">
            <h1 className="shop-product__name">{product.name}</h1>
            <WishlistHeart productId={product.id} name={product.name} className="shop-heart--lg" />
          </div>

          <p className="shop-product__meta">
            {/* The PACK SIZE, not the bare unit. "kg" does not say whether
                you are buying one kilo or five — which is the number that
                decides whether this price is good. */}
            {packSize}
            {product.brand !== null ? <> · {product.brand}</> : null}
          </p>

          <div className="shop-product__pricerow">
            <p className="shop-product__price">
              <span className="price">{formatPaise(product.price)}</span>
              {product.mrp > product.price ? (
                <s className="shop-product__mrp">
                  <span className="mnd-visually-hidden">MRP </span>
                  {formatPaise(product.mrp)}
                </s>
              ) : null}
              {discount !== null ? <span className="shop-product__off">{discount}% OFF</span> : null}
            </p>

            {/* Only once somebody has reviewed it: "0.0" reads as a bad
                product, when it means nobody has said anything yet. */}
            {product.ratingCount > 0 ? (
              <a href="#reviews" className="shop-pill-rating">
                <ShopIcon name="star" size={15} />
                <span aria-hidden="true">{formatRating(product.ratingAvg)} Rating</span>
                <span className="mnd-visually-hidden">
                  Rated {formatRating(product.ratingAvg)} out of 5 from {product.ratingCount}{' '}
                  {product.ratingCount === 1 ? 'review' : 'reviews'} — read them
                </span>
              </a>
            ) : null}
          </div>

          {discount !== null ? (
            <p className="shop-product__saving" role="status">
              You save <strong>{formatPaise(product.mrp - product.price)}</strong> on the MRP, per{' '}
              {packSize}.
            </p>
          ) : null}

          <p className="shop-product__stock" data-in={product.inStock ? 'true' : 'false'}>
            <span className="shop-store__dot" aria-hidden="true" />
            {product.inStock
              ? product.availableQty > 0 && product.availableQty <= 5
                ? `Only ${product.availableQty} left at this store`
                : 'In stock at this store'
              : 'Out of stock right now'}
          </p>

          {description !== null ? (
            <div className="shop-product__desc">
              <p id="shop-product-desc" data-open={!folds || descOpen ? 'true' : 'false'}>
                {description}
              </p>
              {folds ? (
                <button
                  type="button"
                  className="shop-product__more"
                  aria-expanded={descOpen}
                  aria-controls="shop-product-desc"
                  onClick={() => {
                    setDescOpen((open) => !open);
                  }}
                >
                  {descOpen ? 'Read Less' : 'Read More'}
                </button>
              ) : null}
            </div>
          ) : null}

          {product.inStock ? (
            <>
              <div className="shop-product__qty">
                <span className="shop-product__qty-label" id="shop-product-qty">
                  Quantity
                </span>
                <QuantityStepper
                  value={draftQty}
                  min={1}
                  max={ceiling}
                  label={product.name}
                  onChange={setDraftQty}
                />
              </div>

              {/* The app's bottom bar. Pinned above the tab bar on a phone,
                  in the column on a desktop (shop.css). */}
              <div className="shop-buybar" role="group" aria-label="Buy">
                <button
                  ref={addRef}
                  type="button"
                  className="shop-buybar__add"
                  onClick={() => {
                    add(product, basketStore, draftQty, addRef.current);
                  }}
                >
                  <ShopIcon name="bag" size={18} />
                  Add to Cart
                  {draftQty > 1 ? <span className="shop-buybar__qty">×{draftQty}</span> : null}
                </button>
                <button
                  ref={buyRef}
                  type="button"
                  className="shop-buybar__buy"
                  onClick={() => {
                    // Already in the basket: Buy Now is "take me there", not
                    // "add another lot".
                    if (inBasket === 0) add(product, basketStore, draftQty, buyRef.current);
                    router.push('/cart');
                  }}
                >
                  Buy Now
                </button>
              </div>
            </>
          ) : (
            <p className="shop-notice shop-notice--warn" role="status">
              This one is out of stock. The store updates its count as it packs, so it may
              come back today.
            </p>
          )}

          {inBasket > 0 ? (
            <p className="shop-product__inbasket" role="status">
              {inBasket} already in your basket.{' '}
              <button
                type="button"
                className="shop-linkish"
                onClick={() => {
                  setQty(product.id, 0);
                }}
              >
                Remove
              </button>{' '}
              · <Link href="/cart">Go to basket</Link>
            </p>
          ) : null}

          {/* ── the shop ─────────────────────────────────────────────────── */}
          <section className="shop-product__section" aria-labelledby="shop-product-store">
            <h2 className="shop-product__section-title" id="shop-product-store">
              Shop
            </h2>
            <Link
              href={`/stores/${encodeURIComponent(product.store.slug)}`}
              className="shop-sellercard"
            >
              <span className="shop-sellercard__icon" aria-hidden="true">
                <ShopIcon name="bag" size={20} />
              </span>
              <span className="shop-sellercard__info">
                <span className="shop-sellercard__name">{product.store.storeName}</span>
                <span className="shop-sellercard__sub">
                  {product.store.isOpen ? 'Open now' : 'Closed right now'}
                  {product.category !== null ? <> • {product.category.name}</> : null}
                </span>
              </span>
              {product.store.rating > 0 ? (
                <span className="shop-pill-rating">
                  <ShopIcon name="star" size={15} />
                  <span aria-hidden="true">{formatRating(product.store.rating)} Rating</span>
                  <span className="mnd-visually-hidden">
                    Store rated {formatRating(product.store.rating)} out of 5
                  </span>
                </span>
              ) : null}
            </Link>
          </section>

          <dl className="shop-product__spec tkr-reveal">
            <div>
              <dt>Pack size</dt>
              <dd>{packSize}</dd>
            </div>
            {product.category !== null ? (
              <div>
                <dt>Category</dt>
                <dd>
                  <Link href={`/shop?aisleKey=${product.category.aisleKey}`}>
                    {product.category.name}
                  </Link>
                </dd>
              </div>
            ) : null}
            <div>
              <dt>Sold by</dt>
              <dd>
                <Link href={`/stores/${encodeURIComponent(product.store.slug)}`}>
                  {product.store.storeName}
                </Link>
              </dd>
            </div>
            {product.sku !== '' ? (
              <div>
                <dt>SKU</dt>
                <dd className="mono">{product.sku}</dd>
              </div>
            ) : null}
          </dl>
        </div>
      </div>

      <ProductReviews productId={product.id} />

      {similarRows.length > 0 ? (
        <section className="shop-similar" aria-labelledby="shop-similar-title">
          <div className="shop-rowhead">
            <h2 className="shop-rowhead__title" id="shop-similar-title">
              Similar Products
            </h2>
            {aisle !== null ? (
              <Link href={`/shop?aisleKey=${aisle.key}`} className="shop-rowhead__more">
                See All
                <span className="mnd-visually-hidden"> in {aisle.name}</span>
              </Link>
            ) : null}
          </div>
          <div className="shop-similar__grid">
            {similarRows.map((row) => (
              <ProductCard
                key={row.id}
                product={row}
                store={{
                  vendorId: row.store.id,
                  storeName: row.store.storeName,
                  storeSlug: row.store.slug,
                }}
              />
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}

/* ═══════════════════════════════ the gallery ════════════════════════════ */

/** Local images go through `next/image`; a remote host is not in `remotePatterns` yet. */
function isLocal(src: string): boolean {
  return src.startsWith('/') && !src.startsWith('//');
}

/**
 * The app's carousel: one photo on white, contained, with a small label on
 * the stage saying which frame this is, and a row of dots under it — the
 * current one stretched into a dash.
 *
 * ── THE DOTS ARE BUTTONS, NOT A CAROUSEL ────────────────────────────────────
 * No auto-advance, no swipe-only affordance. Each dot is a real button with a
 * real label, arrow keys move between them, and `aria-current` says which one
 * is showing — so this works on a keyboard and reads correctly to a screen
 * reader, which an image carousel almost never does.
 */
function ProductGallery({ product }: { product: ProductDetail }) {
  const [index, setIndex] = useState(0);
  const dots = useRef<HTMLDivElement | null>(null);

  // A different product (client-side navigation between two detail pages)
  // must not keep the previous one's selected frame.
  useEffect(() => {
    setIndex(0);
  }, [product.id]);

  const images = product.images;
  const count = images.length;
  const current = Math.min(index, Math.max(count - 1, 0));
  const src = images[current];

  const move = (delta: number) => {
    if (count === 0) return;
    const next = (current + delta + count) % count;
    setIndex(next);
    // Follow the selection with focus, so arrow-keying does not leave the
    // ring behind on a dot that is no longer the one being shown.
    const buttons = dots.current?.querySelectorAll('button');
    buttons?.[next]?.focus();
  };

  return (
    <div className="shop-product__gallery">
      <figure className="shop-product__media">
        {src !== undefined && isLocal(src) ? (
          <Image
            src={src}
            alt={`${product.name} — photo ${current + 1} of ${count}`}
            fill
            sizes="(min-width: 900px) 46vw, 92vw"
            priority
            className="shop-media__img"
          />
        ) : src !== undefined ? (
          // eslint-disable-next-line @next/next/no-img-element -- remote host not in next.config remotePatterns; see ProductCard
          <img
            src={src}
            alt={`${product.name} — photo ${current + 1} of ${count}`}
            width={1200}
            height={1200}
            decoding="async"
            className="shop-media__img"
          />
        ) : (
          // No photography at all. The drawn plate, in the aisle hue — see
          // `ProductMedia`. Honest, and different for every product.
          <ProductMedia product={product} sizes="(min-width: 900px) 46vw, 92vw" priority />
        )}

        {/* The app's angle label. Ours says what we actually know: which of
            the store's own photos this is. */}
        <figcaption className="shop-gallery__label">
          {count === 0 ? 'No photo yet' : count === 1 ? 'Store photo' : `Photo ${current + 1} of ${count}`}
        </figcaption>
      </figure>

      {count > 1 ? (
        <div
          className="shop-gallery__dots"
          ref={dots}
          role="group"
          aria-label={`${product.name}, ${count} photos`}
          onKeyDown={(event) => {
            if (event.key === 'ArrowRight') {
              event.preventDefault();
              move(1);
            } else if (event.key === 'ArrowLeft') {
              event.preventDefault();
              move(-1);
            }
          }}
        >
          {images.map((image, i) => (
            <button
              key={image}
              type="button"
              className="shop-gallery__dot"
              data-active={i === current ? 'true' : 'false'}
              aria-current={i === current ? 'true' : undefined}
              aria-label={`Show photo ${i + 1} of ${count}`}
              onClick={() => {
                setIndex(i);
              }}
            />
          ))}
        </div>
      ) : null}

      {count === 0 ? (
        <p className="shop-gallery__note">
          This store has not photographed this item yet — the mark above is drawn, not a stock
          photo of something else.
        </p>
      ) : null}
    </div>
  );
}
