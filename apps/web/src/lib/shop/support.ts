/**
 * Help & Support — the shapes the customer app reads, mirrored from the
 * RUNNING API (`apps/api/src/modules/support`):
 *
 *   FaqItem       GET  /support/faqs?audience=customer   → FaqView[] (public)
 *   TicketRow     GET  /support/tickets?state=open|closed → Paginated<TicketRow>
 *   TicketDetail  GET  /support/tickets/:id              → TicketDetail
 *                 POST /support/tickets                  → TicketDetail
 *                 POST /support/tickets/:id/messages     → TicketDetail
 *
 * Same rule as `lib/shop/types`: the readers NARROW, they never translate. A
 * name that does not match is a bug to fix here, not a spelling to tolerate.
 *
 * A ticket is the caller's own and nothing about the admin side leaks into
 * it — no priority, no assignee. A message is `me` or `support`.
 */

import { API_URL } from '@/config/env';
import { isDict, readPaged, type Paged } from './types';

type Dict = Record<string, unknown>;

function str(source: Dict, key: string): string | null {
  const value = source[key];
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

function pick<T extends string>(value: unknown, allowed: readonly T[]): T | null {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : null;
}

/* ═══════════════════════════════ FAQs ═══════════════════════════════════ */

export const FAQ_CATEGORIES = ['orders', 'payments', 'delivery', 'account', 'stores', 'other'] as const;
export type FaqCategory = (typeof FAQ_CATEGORIES)[number];

export const FAQ_CATEGORY_LABEL: Record<FaqCategory, string> = {
  orders: 'Orders',
  payments: 'Payments',
  delivery: 'Delivery',
  account: 'Account',
  stores: 'Stores',
  other: 'Other',
};

export const FAQ_AUDIENCES = ['all', 'customer', 'delivery', 'vendor'] as const;
export type FaqAudience = (typeof FAQ_AUDIENCES)[number];

/** `FaqView`. `id` is positional (`faq-1`…) — stable for one response only. */
export interface FaqItem {
  id: string;
  category: FaqCategory;
  question: string;
  answer: string;
  audience: FaqAudience;
}

function readFaq(value: unknown): FaqItem | null {
  if (!isDict(value)) return null;
  const id = str(value, 'id');
  const category = pick(value['category'], FAQ_CATEGORIES);
  const question = str(value, 'question');
  const answer = str(value, 'answer');
  if (id === null || category === null || question === null || answer === null) return null;
  return {
    id,
    category,
    question,
    answer,
    audience: pick(value['audience'], FAQ_AUDIENCES) ?? 'all',
  };
}

/** A BARE ARRAY, not an envelope. */
export function readFaqs(value: unknown): FaqItem[] {
  if (!Array.isArray(value)) return [];
  const out: FaqItem[] = [];
  for (const row of value) {
    const faq = readFaq(row);
    if (faq !== null) out.push(faq);
  }
  return out;
}

/**
 * Server-side read for `/help`, cached for five minutes like the public
 * settings beside it. Null — never a throw — when the API cannot answer, so
 * the page still renders and the browser gets a second try.
 */
export async function fetchCustomerFaqs(): Promise<FaqItem[] | null> {
  try {
    const res = await fetch(`${API_URL}/support/faqs?audience=customer`, {
      next: { revalidate: 300 },
    });
    if (!res.ok) return null;
    return readFaqs(await res.json());
  } catch {
    return null;
  }
}

/* ══════════════════════════════ tickets ═════════════════════════════════ */

/** `IssueType` on the API. */
export const TICKET_TYPES = [
  'late',
  'missing_item',
  'damaged',
  'delivery_failed',
  'payment',
  'refund_request',
  'other',
] as const;
export type TicketType = (typeof TICKET_TYPES)[number];

/** Customer words, not the ops queue's. */
export const TICKET_TYPE_LABEL: Record<TicketType, string> = {
  late: 'Order is late',
  missing_item: 'Something is missing',
  damaged: 'Something arrived damaged',
  delivery_failed: 'Delivery did not happen',
  payment: 'Payment',
  refund_request: 'Refund',
  other: 'Something else',
};

export const TICKET_STATUSES = ['open', 'in_progress', 'resolved', 'closed'] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];

export const TICKET_STATUS_LABEL: Record<TicketStatus, string> = {
  open: 'Open',
  in_progress: 'Being looked at',
  resolved: 'Resolved',
  closed: 'Closed',
};

/**
 * The four quick replies, mapped exactly as `CreateTicketDto` documents:
 * "Change address" has no type of its own and goes in as `other`.
 */
export const QUICK_REPLIES: readonly { subject: string; type: TicketType }[] = [
  { subject: 'Where is my order?', type: 'late' },
  { subject: 'Payment issue', type: 'payment' },
  { subject: 'Refund status', type: 'refund_request' },
  { subject: 'Change address', type: 'other' },
];

/** `CreateTicketDto` / `TicketMessageDto` limits. */
export const SUBJECT_MIN = 3;
export const SUBJECT_MAX = 160;
export const MESSAGE_MAX = 2000;

export interface TicketOrderRef {
  id: string;
  /** Empty when the order could not be looked up; the id still links. */
  orderNo: string;
}

export interface TicketRow {
  id: string;
  code: string;
  type: TicketType;
  status: TicketStatus;
  subject: string;
  order: TicketOrderRef | null;
  messageCount: number;
  lastMessageAt: string | null;
  /** True when support wrote last — the ticket is waiting on the customer. */
  awaitingYou: boolean;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface TicketMessage {
  from: 'me' | 'support';
  body: string;
  at: string;
}

export interface TicketDetail extends TicketRow {
  messages: TicketMessage[];
  /** What support did, once resolved or closed. */
  resolution: string | null;
  resolvedAt: string | null;
}

export function readTicketRow(value: unknown): TicketRow | null {
  if (!isDict(value)) return null;
  const id = str(value, 'id');
  if (id === null) return null;
  const order = isDict(value['order']) ? (value['order'] as Dict) : null;
  const orderId = order === null ? null : str(order, 'id');
  const count = value['messageCount'];

  return {
    id,
    code: str(value, 'code') ?? '',
    type: pick(value['type'], TICKET_TYPES) ?? 'other',
    status: pick(value['status'], TICKET_STATUSES) ?? 'open',
    subject: str(value, 'subject') ?? 'Support ticket',
    order:
      order === null || orderId === null
        ? null
        : { id: orderId, orderNo: str(order, 'orderNo') ?? '' },
    messageCount: typeof count === 'number' && Number.isFinite(count) ? count : 0,
    lastMessageAt: str(value, 'lastMessageAt'),
    awaitingYou: value['awaitingYou'] === true,
    createdAt: str(value, 'createdAt'),
    updatedAt: str(value, 'updatedAt'),
  };
}

export function readTicketPage(value: unknown): Paged<TicketRow> {
  return readPaged(value, readTicketRow);
}

function readMessage(value: unknown): TicketMessage | null {
  if (!isDict(value)) return null;
  const from = pick(value['from'], ['me', 'support'] as const);
  const body = str(value, 'body');
  const at = str(value, 'at');
  return from === null || body === null || at === null ? null : { from, body, at };
}

export function readTicketDetail(value: unknown): TicketDetail | null {
  const row = readTicketRow(value);
  if (row === null || !isDict(value)) return null;
  const raw = value['messages'];
  const messages: TicketMessage[] = [];
  if (Array.isArray(raw)) {
    for (const item of raw) {
      const message = readMessage(item);
      if (message !== null) messages.push(message);
    }
  }
  return {
    ...row,
    messages,
    resolution: str(value, 'resolution'),
    resolvedAt: str(value, 'resolvedAt'),
  };
}

/** Open or in progress — still in support's hands. */
export function isOpenTicket(status: TicketStatus): boolean {
  return status === 'open' || status === 'in_progress';
}
