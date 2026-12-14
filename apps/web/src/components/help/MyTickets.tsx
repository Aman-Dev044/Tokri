'use client';

/**
 * "My tickets" on /help — the signed-in customer's conversations with support.
 *
 * `GET /support/tickets?state=open|closed`: `open` is open or being looked at,
 * `closed` is resolved or closed. A ticket support answered last carries
 * `awaitingYou`, which is the one thing on this list worth making loud.
 *
 * Signed out, this is a sign-in prompt and nothing else. The questions above
 * it stay readable by anyone; a ticket belongs to an account.
 */

import Link from 'next/link';
import { useCallback, useMemo, useState } from 'react';
import { useAuth } from '@/components/auth/AuthProvider';
import { ErrorNotice } from '@/components/shop/notices';
import { useShopQuery } from '@/hooks/useShopQuery';
import { formatAgo } from '@/lib/shop/format';
import {
  TICKET_STATUS_LABEL,
  TICKET_TYPE_LABEL,
  readTicketPage,
  type TicketRow,
} from '@/lib/shop/support';
import type { Paged } from '@/lib/shop/types';

type State = 'open' | 'closed';

const LIMIT = 10;

export function MyTickets() {
  const { isAuthenticated } = useAuth();
  const [state, setState] = useState<State>('open');
  const [page, setPage] = useState(1);

  const tickets = useShopQuery<Paged<TicketRow>>(
    '/support/tickets',
    useMemo(() => ({ state, page, limit: LIMIT }), [state, page]),
    {
      enabled: isAuthenticated,
      read: useCallback((raw: unknown) => readTicketPage(raw), []),
      // Support's replies land here without a reload.
      refreshMs: 60_000,
    },
  );

  if (!isAuthenticated) {
    return (
      <div className="hlp-signin">
        <p>
          Sign in to message support about an order, a payment or your account, and to see
          the replies.
        </p>
        <Link href="/login?next=/help" className="mnd-btn mnd-btn--solid mnd-btn--sm">
          Sign in
        </Link>
      </div>
    );
  }

  const rows = tickets.data?.data ?? [];
  const meta = tickets.data?.meta ?? null;

  return (
    <div className="hlp-tickets">
      <div className="hlp-tickets__bar">
        <div className="hlp-chips" role="group" aria-label="Show tickets">
          {(['open', 'closed'] as const).map((key) => (
            <button
              key={key}
              type="button"
              className="hlp-chip"
              aria-pressed={state === key}
              onClick={() => {
                setState(key);
                setPage(1);
              }}
            >
              {key === 'open' ? 'Open' : 'Closed'}
            </button>
          ))}
        </div>
        <Link href="/help/tickets/new" className="mnd-btn mnd-btn--solid mnd-btn--sm">
          New ticket
        </Link>
      </div>

      {tickets.error !== null ? (
        <ErrorNotice error={tickets.error} onRetry={tickets.refetch} what="your tickets" />
      ) : tickets.loading && !tickets.hasLoadedOnce ? (
        <p className="hlp-faqs__empty">Loading your tickets…</p>
      ) : rows.length === 0 ? (
        <p className="hlp-faqs__empty">
          {state === 'open'
            ? 'No open tickets. If something is wrong, start one — a person reads every message.'
            : 'No closed tickets yet.'}
        </p>
      ) : (
        <ul className="hlp-ticket-list" aria-busy={tickets.loading}>
          {rows.map((row) => (
            <li key={row.id}>
              <Link href={`/help/tickets/${encodeURIComponent(row.id)}`} className="hlp-ticket">
                <span className="hlp-ticket__top">
                  <span className="mono">{row.code}</span>
                  <TicketStatusBadge status={row.status} />
                  {row.awaitingYou && state === 'open' ? (
                    <span className="hlp-ticket__flag">Support replied</span>
                  ) : null}
                </span>
                <strong className="hlp-ticket__subject">{row.subject}</strong>
                <span className="hlp-ticket__meta">
                  {[
                    TICKET_TYPE_LABEL[row.type],
                    row.order === null
                      ? null
                      : `Order ${row.order.orderNo === '' ? row.order.id : row.order.orderNo}`,
                    formatAgo(row.lastMessageAt ?? row.updatedAt),
                  ]
                    .filter((part): part is string => part !== null)
                    .join(' · ')}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}

      {meta !== null && meta.pages > 1 ? (
        <div className="hlp-tickets__pager">
          <button
            type="button"
            className="mnd-btn mnd-btn--ghost mnd-btn--sm"
            disabled={page <= 1 || tickets.loading}
            onClick={() => {
              setPage((value) => Math.max(1, value - 1));
            }}
          >
            Newer
          </button>
          <span className="mono">
            {meta.page} / {meta.pages}
          </span>
          <button
            type="button"
            className="mnd-btn mnd-btn--ghost mnd-btn--sm"
            disabled={page >= meta.pages || tickets.loading}
            onClick={() => {
              setPage((value) => value + 1);
            }}
          >
            Older
          </button>
        </div>
      ) : null}
    </div>
  );
}

/** A word and a tone, never a colour alone. */
export function TicketStatusBadge({ status }: { status: TicketRow['status'] }) {
  const tone =
    status === 'resolved' ? 'done' : status === 'closed' ? 'muted' : 'live';
  return (
    <span className="hlp-status" data-tone={tone}>
      {TICKET_STATUS_LABEL[status]}
    </span>
  );
}
