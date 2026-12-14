'use client';

/**
 * One support ticket, as a chat — `GET /support/tickets/:id`.
 *
 * Messages are `me` or `support`; nothing else about the admin side is in the
 * payload, so nothing else is drawn. A reply is `POST …/messages { body }`
 * and the API answers with the whole ticket again.
 *
 * ── THE STATES THE REPLY BOX KNOWS ABOUT ───────────────────────────────────
 *   open / in progress   reply as normal
 *   resolved             replying REOPENS it — said before you type, not after
 *   closed               final; the API answers 409, so the box is replaced by
 *                        a link to start a new ticket
 *
 * Support's replies arrive by a slow poll here, and as a notification that
 * links back to this page.
 */

import Link from 'next/link';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useAuth } from '@/components/auth/AuthProvider';
import { ErrorNotice } from '@/components/shop/notices';
import { invalidateShop, useShopQuery } from '@/hooks/useShopQuery';
import { api, ApiError } from '@/lib/api-client';
import { formatDateTime } from '@/lib/shop/format';
import {
  MESSAGE_MAX,
  TICKET_TYPE_LABEL,
  readTicketDetail,
  type TicketDetail,
} from '@/lib/shop/support';
import { TicketStatusBadge } from './MyTickets';

import '@/styles/help.css';

export function TicketView({ ticketId }: { ticketId: string }) {
  const { isAuthenticated } = useAuth();
  const formId = useId();
  const [reply, setReply] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const threadRef = useRef<HTMLOListElement | null>(null);

  const ticket = useShopQuery<TicketDetail | null>(
    `/support/tickets/${encodeURIComponent(ticketId)}`,
    undefined,
    {
      enabled: isAuthenticated,
      read: useCallback((raw: unknown) => readTicketDetail(raw), []),
      refreshMs: 30_000,
    },
  );

  const value = ticket.data;
  const count = value?.messages.length ?? 0;

  // Land on the newest message, and follow the thread as it grows.
  useEffect(() => {
    const thread = threadRef.current;
    if (thread !== null) thread.scrollTop = thread.scrollHeight;
  }, [count]);

  const send = async () => {
    const body = reply.trim();
    if (body === '' || body.length > MESSAGE_MAX) return;
    setBusy(true);
    setProblem(null);
    try {
      await api.post<unknown>(`/support/tickets/${encodeURIComponent(ticketId)}/messages`, {
        body,
      });
      setReply('');
      invalidateShop('/support/tickets');
    } catch (cause) {
      setProblem(
        cause instanceof ApiError
          ? `${cause.friendlyMessage} Your message is still in the box.`
          : 'We could not send that. Your message is still in the box.',
      );
      // A 409 means it was closed while this page sat open — re-read it so
      // the box turns into the "start a new ticket" link.
      if (cause instanceof ApiError && cause.status === 409) ticket.refetch();
    } finally {
      setBusy(false);
    }
  };

  if (!isAuthenticated) {
    return (
      <div className="shell hlp">
        <header className="hlp__head">
          <p className="eyebrow">
            <Link href="/help">Help</Link>
          </p>
          <h1 className="shop-page__title">Your ticket</h1>
        </header>
        <div className="hlp-signin">
          <p>Tickets belong to your account, so this needs a sign-in.</p>
          <Link
            href={`/login?next=${encodeURIComponent(`/help/tickets/${ticketId}`)}`}
            className="mnd-btn mnd-btn--solid mnd-btn--sm"
          >
            Sign in
          </Link>
        </div>
      </div>
    );
  }

  if (ticket.error !== null) {
    return (
      <div className="shell hlp">
        <ErrorNotice error={ticket.error} onRetry={ticket.refetch} what="this ticket" />
        <p>
          <Link href="/help#tickets">Back to your tickets</Link>
        </p>
      </div>
    );
  }

  if (value === null) {
    return (
      <div className="shell hlp">
        <p className="hlp-faqs__empty">
          {ticket.loading || !ticket.hasLoadedOnce ? 'Loading your ticket…' : 'Ticket not found.'}
        </p>
      </div>
    );
  }

  const closed = value.status === 'closed';
  const resolved = value.status === 'resolved';

  return (
    <div className="shell hlp">
      <header className="hlp__head">
        <p className="eyebrow">
          <Link href="/help#tickets">Help · your tickets</Link>
        </p>
        <h1 className="shop-page__title">{value.subject}</h1>
        <p className="hlp-ticket__top">
          <span className="mono">{value.code}</span>
          <TicketStatusBadge status={value.status} />
          <span>{TICKET_TYPE_LABEL[value.type]}</span>
          {value.order !== null ? (
            <Link href={`/orders/${encodeURIComponent(value.order.id)}/track`}>
              Order {value.order.orderNo === '' ? value.order.id : value.order.orderNo}
            </Link>
          ) : null}
        </p>
      </header>

      <section className="hlp-chat" aria-label="Conversation">
        <ol className="hlp-chat__thread" ref={threadRef}>
          {value.messages.map((message, index) => (
            <li key={`${message.at}-${index}`} className="hlp-chat__msg" data-from={message.from}>
              <span className="hlp-chat__who">{message.from === 'me' ? 'You' : 'Support'}</span>
              <p className="hlp-chat__body">{message.body}</p>
              <time className="hlp-chat__time mono" dateTime={message.at}>
                {formatDateTime(message.at)}
              </time>
            </li>
          ))}
        </ol>

        {value.resolution !== null ? (
          <div className="hlp-chat__resolution" role="note">
            <strong>{closed ? 'Closed' : 'Resolved'}</strong>
            {value.resolvedAt !== null ? (
              <span className="mono"> · {formatDateTime(value.resolvedAt)}</span>
            ) : null}
            <p>{value.resolution}</p>
          </div>
        ) : null}

        {closed ? (
          <p className="hlp-chat__closed">
            This ticket is closed, so it cannot take new messages.{' '}
            <Link
              href={
                value.order === null
                  ? '/help/tickets/new'
                  : `/help/tickets/new?orderId=${encodeURIComponent(value.order.id)}`
              }
            >
              Start a new ticket
            </Link>{' '}
            if you still need help.
          </p>
        ) : (
          <form
            className="hlp-chat__reply"
            onSubmit={(event) => {
              event.preventDefault();
              void send();
            }}
          >
            <label className="hlp-form__label" htmlFor={`${formId}-reply`}>
              Reply
            </label>
            {resolved ? (
              <p className="hlp-chat__hint">
                Support marked this resolved. Replying reopens it for a person to look at again.
              </p>
            ) : null}
            <textarea
              id={`${formId}-reply`}
              className="mnd-field__input hlp-form__message"
              rows={3}
              value={reply}
              maxLength={MESSAGE_MAX}
              placeholder="Write to support…"
              aria-describedby={`${formId}-count`}
              onChange={(event) => {
                setReply(event.target.value);
              }}
            />
            <div className="hlp-form__actions">
              <span id={`${formId}-count`} className="hlp-form__count mono">
                {reply.length} / {MESSAGE_MAX}
              </span>
              <button
                type="submit"
                className="mnd-btn mnd-btn--solid mnd-btn--sm"
                disabled={reply.trim() === '' || busy}
                aria-busy={busy}
              >
                {busy ? 'Sending…' : resolved ? 'Reopen and send' : 'Send'}
              </button>
            </div>
            {problem !== null ? (
              <p className="hlp-form__problem" role="alert">
                {problem}
              </p>
            ) : null}
          </form>
        )}
      </section>
    </div>
  );
}
