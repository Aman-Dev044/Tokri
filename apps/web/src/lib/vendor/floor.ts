/**
 * Labels and calendar helpers for the store-floor screens: attendance, leave,
 * notices, chat and help.
 *
 * ── THE FLOOR RUNS ON IST ───────────────────────────────────────────────────
 * The API's "today", "this month" and every leave date are IST calendar days
 * (`modules/vendor/floor/ist.ts`), whatever zone the server or this browser is
 * in. So "today" here is computed the same way — shift the instant by +05:30
 * and read the UTC date — rather than from the browser's local midnight, which
 * would disagree with the server for anyone whose laptop clock is not in India.
 */

import type {
  AccessRequestStatus,
  FaqCategory,
  IssueStatus,
  IssueType,
  LeaveCategory,
  LeaveStatus,
  StaffAlertResponse,
} from './types';

const IST_OFFSET_MS = 330 * 60_000;

/** `YYYY-MM-DD` of `at` in IST. */
export function istDay(at: Date = new Date()): string {
  return new Date(at.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** `YYYY-MM` of `at` in IST. */
export function istMonth(at: Date = new Date()): string {
  return istDay(at).slice(0, 7);
}

/** `2026-12` -> `December 2026`. */
export function monthLabel(month: string): string {
  const date = new Date(`${month}-01T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return month;
  return new Intl.DateTimeFormat('en-IN', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date);
}

/* ---- leave ---- */

export const LEAVE_CATEGORIES: readonly LeaveCategory[] = [
  'casual',
  'sick',
  'earned',
  'unpaid',
  'other',
];

export const LEAVE_CATEGORY_LABEL: Record<LeaveCategory, string> = {
  casual: 'Casual leave',
  sick: 'Sick leave',
  earned: 'Earned leave',
  unpaid: 'Unpaid leave',
  other: 'Other',
};

/** The service types `category` as a plain string; unknown values print as-is. */
export function leaveCategoryLabel(category: string): string {
  return (LEAVE_CATEGORY_LABEL as Record<string, string>)[category] ?? category;
}

export const LEAVE_STATUS_TONE: Record<LeaveStatus, 'warn' | 'good' | 'crit' | 'neutral'> = {
  pending: 'warn',
  approved: 'good',
  rejected: 'crit',
  cancelled: 'neutral',
};

/* ---- access requests ---- */

export const ACCESS_STATUS_TONE: Record<AccessRequestStatus, 'warn' | 'good' | 'crit'> = {
  pending: 'warn',
  approved: 'good',
  rejected: 'crit',
};

/* ---- summons ---- */

export const ALERT_RESPONSE_LABEL: Record<StaffAlertResponse, string> = {
  on_my_way: 'On the way',
  silenced: 'Silenced',
  dismissed: 'Dismissed',
};

/* ---- support ---- */

export const FAQ_CATEGORY_LABEL: Record<FaqCategory, string> = {
  orders: 'Orders',
  payments: 'Payments',
  delivery: 'Delivery',
  account: 'Account',
  stores: 'Running your store',
  other: 'Other',
};

/**
 * What a store would open a ticket about. The support queue's types are the
 * customer-order vocabulary; for a shop most tickets are `payment` (a payout)
 * or `other`.
 */
export const TICKET_TYPES: ReadonlyArray<{ value: IssueType; label: string }> = [
  { value: 'other', label: 'Something else' },
  { value: 'payment', label: 'Payments or payouts' },
  { value: 'refund_request', label: 'A refund' },
  { value: 'delivery_failed', label: 'A delivery that failed' },
  { value: 'missing_item', label: 'A missing item' },
  { value: 'damaged', label: 'Damaged goods' },
  { value: 'late', label: 'A late order' },
];

export const TICKET_STATUS_TONE: Record<IssueStatus, 'warn' | 'info' | 'good' | 'neutral'> = {
  open: 'warn',
  in_progress: 'info',
  resolved: 'good',
  closed: 'neutral',
};
