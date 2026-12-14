import type { StorePermission } from './types';

/**
 * The vendor sidebar, in order of how often a shop owner touches it.
 *
 * Orders is first and Dashboard second on purpose — the dashboard is what you
 * read once in the morning, the board is what you live in. Settings sits below
 * the shop's own work because a shop's address changes twice a decade.
 *
 * The floor tools (attendance, leave, notices, chat) and Help come after every
 * permission-gated screen and need no permission of their own: everybody who
 * works here punches in and reads the notice board. Keeping them last also
 * keeps the "first screen you may open" redirect landing on real work — a
 * biller is sent to Billing, not to the notice board.
 */

export type VendorNavIcon =
  | 'dashboard'
  | 'orders'
  | 'products'
  | 'inventory'
  | 'partners'
  | 'earnings'
  | 'billing'
  | 'staff'
  | 'settings'
  | 'floor'
  | 'leave'
  | 'notices'
  | 'chat'
  | 'help';

export interface VendorNavItem {
  href: string;
  label: string;
  icon: VendorNavIcon;
  /** the single-letter accelerator, pressed with the panel focused */
  key: string;
  /** one line of what the screen is for — used by the ⌘K palette and titles */
  hint: string;
  /**
   * The permission the screen's main read needs. Items the signed-in person
   * lacks are not drawn. `null` = any member of the store, owner or staff.
   * UX only: the API guard is the real check.
   */
  permission: StorePermission | null;
}

export const VENDOR_NAV: readonly VendorNavItem[] = [
  {
    href: '/vendor',
    label: 'Dashboard',
    icon: 'dashboard',
    key: 'd',
    hint: 'Today at a glance — orders, revenue, what needs you now',
    permission: 'orders.view',
  },
  {
    href: '/vendor/orders',
    label: 'Orders',
    icon: 'orders',
    key: 'o',
    hint: 'The board: new, preparing, ready for pickup',
    permission: 'orders.view',
  },
  {
    href: '/vendor/pos',
    label: 'Billing',
    icon: 'billing',
    key: 'b',
    hint: 'The counter: scan, charge, print the invoice',
    permission: 'billing.view',
  },
  {
    href: '/vendor/products',
    label: 'Products',
    icon: 'products',
    key: 'p',
    hint: 'Your catalogue — prices, photos, what is listed',
    permission: 'products.view',
  },
  {
    href: '/vendor/inventory',
    label: 'Inventory',
    icon: 'inventory',
    key: 'i',
    hint: 'Stock on hand, adjustments and their history',
    permission: 'products.view',
  },
  {
    href: '/vendor/partners',
    label: 'Delivery partners',
    icon: 'partners',
    key: 'r',
    hint: 'Your own riders and who is free right now',
    permission: 'riders.manage',
  },
  {
    href: '/vendor/earnings',
    label: 'Earnings',
    icon: 'earnings',
    key: 'e',
    hint: 'Gross, commission, net — and when it lands',
    permission: 'earnings.view',
  },
  {
    href: '/vendor/staff',
    label: 'Staff',
    icon: 'staff',
    key: 't',
    hint: 'Who works here and what each of them can do',
    permission: 'staff.manage',
  },
  {
    href: '/vendor/settings',
    label: 'Store settings',
    icon: 'settings',
    key: 's',
    hint: 'Profile, address, hours, holiday pause, cash on delivery',
    permission: 'store.manage',
  },
  {
    href: '/vendor/floor',
    label: 'Attendance',
    icon: 'floor',
    key: 'a',
    hint: 'Punch in and out, your month, and who is on the floor',
    permission: null,
  },
  {
    href: '/vendor/leave',
    label: 'Leave',
    icon: 'leave',
    key: 'l',
    hint: "Ask for time off, and decide on the team's requests",
    permission: null,
  },
  {
    href: '/vendor/notices',
    label: 'Notice board',
    icon: 'notices',
    key: 'n',
    hint: "Notices for the team and the store's SOPs",
    permission: null,
  },
  {
    href: '/vendor/chat',
    label: 'Team chat',
    icon: 'chat',
    key: 'c',
    hint: 'The store channel and direct messages with colleagues',
    permission: null,
  },
  {
    href: '/vendor/help',
    label: 'Help',
    icon: 'help',
    key: 'h',
    hint: 'Answers for store teams, and your tickets with support',
    permission: null,
  },
];

/**
 * `/vendor` matches only itself; every other entry matches its subtree.
 *
 * Without the exact case, Dashboard would light up on every screen in the panel
 * because every path starts with `/vendor`.
 */
export function isActiveHref(pathname: string, href: string): boolean {
  if (href === '/vendor') return pathname === '/vendor' || pathname === '/vendor/';
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function navItemFor(pathname: string): VendorNavItem | null {
  // Longest match first, so `/vendor/orders/abc` resolves to Orders and not to
  // Dashboard.
  const sorted = [...VENDOR_NAV].sort((a, b) => b.href.length - a.href.length);
  return sorted.find((item) => isActiveHref(pathname, item.href)) ?? null;
}

/** Whether this person may open an item. An ungated item is open to every member. */
export function navAllows(
  item: VendorNavItem,
  can: (permission: StorePermission) => boolean,
): boolean {
  return item.permission === null || can(item.permission);
}

/** The items this person may see, in rail order. */
export function navFor(can: (permission: StorePermission) => boolean): VendorNavItem[] {
  return VENDOR_NAV.filter((item) => navAllows(item, can));
}
