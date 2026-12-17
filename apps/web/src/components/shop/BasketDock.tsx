'use client';

/**
 * PILLAR 3 — the dock.
 *
 * Two shapes. On a phone it is the client app's bottom tab bar, and the
 * Cart tab carries the count. From a tablet up it is a floating basket,
 * bottom-right:
 * a basket you can see the contents of. The mass inside rises with what is in
 * it, so fullness is legible before the number is read; the rim flexes when it
 * catches something; the whole object is tinted by the aisle you are standing
 * in. Not a badge with a number.
 *
 * Also the honest home for two things that must never be silent:
 *   · the PARKED basket from a store switch, with a restore action;
 *   · "saved on this device only", when `/cart` is not answering.
 */

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef } from 'react';
import { formatPaise } from '@mandi/design-system';
import { useBasket } from './BasketProvider';
import { ShopIcon, type ShopIconName } from './icons';

/* ── the tab bar (phones only — the header carries this on wider screens) ──
   The client app's bottom bar: Home, Favorites, Cart, Profile, as bare line
   icons on white, the active one green with a soft green glow spilling down
   from the bar's top edge. The glow's position is one custom property,
   `--tab-i`, so it slides as a plain CSS transition across route changes:
   this dock lives in the shop layout and is never remounted by navigation.

   There is no profile page; "Profile" lands on Orders, which is where the
   account's history lives — addresses and help are matched too, so the tab
   stays lit across the account screens. */
interface DockTab {
  href: string;
  label: string;
  icon: ShopIconName;
  match: (path: string) => boolean;
}

const DOCK_TABS: readonly DockTab[] = [
  {
    href: '/shop',
    label: 'Home',
    icon: 'home',
    match: (path) =>
      path === '/shop' ||
      path.startsWith('/aisle/') ||
      path.startsWith('/product/') ||
      path.startsWith('/stores'),
  },
  {
    href: '/wishlist',
    label: 'Favorites',
    icon: 'heart',
    match: (path) => path.startsWith('/wishlist'),
  },
  {
    href: '/cart',
    label: 'Cart',
    icon: 'bag',
    match: (path) => path.startsWith('/cart') || path.startsWith('/checkout'),
  },
  {
    // The account page: photo, password, "Become a Delivery Partner", and
    // links on to orders, addresses and help.
    href: '/account',
    label: 'Profile',
    icon: 'user',
    match: (path) =>
      path.startsWith('/account') ||
      path.startsWith('/orders') ||
      path.startsWith('/addresses') ||
      path.startsWith('/help'),
  },
];

/** The tab bar is the dock below this width; the floating basket above it. */
const PHONE_QUERY = '(max-width: 719.98px)';

export function BasketDock() {
  const pathname = usePathname() ?? '';
  const activeTab = DOCK_TABS.findIndex((tab) => tab.match(pathname));
  const {
    lines,
    count,
    subtotalPaise,
    fullness,
    store,
    isLocalOnly,
    hydrated,
    parked,
    restoreParked,
    discardParked,
    pendingSwitch,
    confirmSwitch,
    cancelSwitch,
    registerDock,
  } = useBasket();

  /* The item that "flies" into the basket needs a target that is actually on
     screen. On a phone the floating basket is hidden and the Cart tab is the
     basket, so that is what gets registered; the choice follows the
     viewport if it is resized across the breakpoint. */
  const dockRef = useRef<HTMLDivElement | null>(null);
  const cartTabRef = useRef<HTMLAnchorElement | null>(null);
  useEffect(() => {
    const phone = window.matchMedia(PHONE_QUERY);
    const pick = () => {
      registerDock(phone.matches ? cartTabRef.current : dockRef.current);
    };
    pick();
    phone.addEventListener('change', pick);
    return () => {
      phone.removeEventListener('change', pick);
      registerDock(null);
    };
  }, [registerDock]);

  const dialogRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (pendingSwitch !== null) dialogRef.current?.focus();
  }, [pendingSwitch]);

  /* Rendered even when empty, so the object is a fixture of the shop rather
     than something that pops into existence. It stays visually quiet. */
  const empty = count === 0;

  return (
    <>
      <div className="shop-dock-region">
        {parked !== null && hydrated ? (
          <div className="shop-parked" role="status">
            <div>
              <p className="shop-parked__title">
                {parked.storeName} basket is parked
              </p>
              <p className="shop-parked__body">
                {parked.lines.length} {parked.lines.length === 1 ? 'item' : 'items'}, kept for
                you. One basket per store keeps an order to one pickup.
              </p>
            </div>
            <div className="shop-parked__actions">
              <button type="button" className="mnd-btn mnd-btn--outline mnd-btn--sm" onClick={restoreParked}>
                Restore it
              </button>
              <button type="button" className="mnd-btn mnd-btn--ghost mnd-btn--sm" onClick={discardParked}>
                Discard
              </button>
            </div>
          </div>
        ) : null}

        {/* Outside the basket, so it shows on a phone too, where the
            floating basket is replaced by the Cart tab. */}
        {isLocalOnly && !empty ? (
          <p className="shop-dock__warn" role="status">
            Saved on this device only — the cart service is not answering.
          </p>
        ) : null}

        <div className="shop-dock-row">
          <nav
            className="shop-tabbar"
            aria-label="Shop sections"
            data-active={activeTab >= 0 ? 'true' : 'false'}
            style={{ ['--tab-i' as string]: String(Math.max(activeTab, 0)) }}
          >
            <span className="shop-tabbar__glow" aria-hidden="true" />
            {DOCK_TABS.map((tab, index) => {
              const isCart = tab.href === '/cart';
              const badge = isCart && hydrated && !empty ? count : 0;
              return (
                <Link
                  key={tab.href}
                  ref={isCart ? cartTabRef : undefined}
                  href={tab.href}
                  className="shop-tabbar__tab"
                  aria-current={index === activeTab ? 'page' : undefined}
                  aria-label={
                    badge > 0 ? `${tab.label}, ${badge} ${badge === 1 ? 'item' : 'items'}` : undefined
                  }
                >
                  <span className="shop-tabbar__icon">
                    <ShopIcon name={tab.icon} size={24} />
                    {badge > 0 ? (
                      <span key={badge} className="shop-tabbar__badge" aria-hidden="true">
                        {badge > 99 ? '99+' : badge}
                      </span>
                    ) : null}
                  </span>
                  <span className="shop-tabbar__label">{tab.label}</span>
                </Link>
              );
            })}
          </nav>

          <div
            ref={dockRef}
            className="shop-dock"
            data-empty={empty ? 'true' : undefined}
            style={{ ['--dock-glow' as string]: fullness.toFixed(3) }}
            suppressHydrationWarning
          >
            <Link href="/cart" className="shop-dock__link" aria-label={
              empty ? 'Basket, empty' : `Basket, ${count} ${count === 1 ? 'item' : 'items'}, ${formatPaise(subtotalPaise)}`
            }>
              {/* The vessel is its own small 3D group: `perspective` lives on
                  `.shop-dock__vessel` (the ancestor), and the mass and the
                  basket rim sit at different `translateZ` inside it — real
                  depth, not a flat badge. The mass's HEIGHT is the only thing
                  that animates; the basket body is static so the contents are
                  what you read. */}
              <span className="shop-dock__vessel" aria-hidden="true">
                {/* Keyed on the count, so every change remounts it and the pop
                    replays — the bump is the animation's first frame. */}
                {!empty ? (
                  <span key={count} className="shop-dock__badge">
                    {count > 99 ? '99+' : count}
                  </span>
                ) : null}
                <span
                  className="shop-dock__mass"
                  style={{ ['--shop-fill-pct' as string]: `${(fullness * 100).toFixed(1)}%` }}
                />
                <svg viewBox="0 0 48 44" className="shop-dock__basket">
                  <path
                    className="shop-dock__rim"
                    d="M4 14 H44 L39.5 39 A3 3 0 0 1 36.6 41.5 H11.4 A3 3 0 0 1 8.5 39 Z"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.4"
                    strokeLinejoin="round"
                  />
                  <path
                    d="M16 14 C16 6.5 20 3 24 3 C28 3 32 6.5 32 14"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.4"
                    strokeLinecap="round"
                  />
                  <path
                    d="M18 20 L20 35 M28 20 L26 35"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    opacity="0.55"
                  />
                </svg>
              </span>

              <span className="shop-dock__text">
                <span className="shop-dock__count">
                  {empty ? 'Basket' : `${count} ${count === 1 ? 'item' : 'items'}`}
                </span>
                <span className="shop-dock__total">
                  {empty ? (store?.storeName ?? 'Nothing in it yet') : formatPaise(subtotalPaise)}
                </span>
              </span>
            </Link>
          </div>
        </div>
      </div>

      {/* ── the store switch ─────────────────────────────────────────────── */}
      {pendingSwitch !== null ? (
        <div className="shop-switch" role="presentation">
          <div className="shop-switch__scrim" onClick={cancelSwitch} aria-hidden="true" />
          <div
            ref={dialogRef}
            className="shop-switch__panel"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="shop-switch-title"
            aria-describedby="shop-switch-body"
            tabIndex={-1}
            onKeyDown={(event) => {
              if (event.key === 'Escape') cancelSwitch();
            }}
          >
            <p className="eyebrow">One store per basket</p>
            <h2 id="shop-switch-title" className="shop-switch__title">
              Start a basket at {pendingSwitch.to.storeName}?
            </h2>
            <p id="shop-switch-body" className="shop-switch__body">
              Your {pendingSwitch.from.storeName} basket ({lines.length}{' '}
              {lines.length === 1 ? 'item' : 'items'}) will be <strong>parked</strong>, not
              deleted. You can restore it from the basket whenever you like.
              <br />
              <span className="shop-switch__why">
                One vendor per order is what makes it one pickup and one rider — which is
                the only way the delivery estimate means anything.
              </span>
            </p>
            <div className="shop-switch__actions">
              <button type="button" className="mnd-btn mnd-btn--solid mnd-btn--md" onClick={confirmSwitch}>
                Park it and switch
              </button>
              <button type="button" className="mnd-btn mnd-btn--ghost mnd-btn--md" onClick={cancelSwitch}>
                Keep shopping here
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
