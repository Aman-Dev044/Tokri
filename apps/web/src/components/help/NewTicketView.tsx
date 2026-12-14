'use client';

/**
 * Start a conversation with support — `POST /support/tickets`.
 *
 * The body is exactly `CreateTicketDto`: `{ type?, subject, message, orderId? }`.
 * `message` is the first chat message; the API keeps it as the ticket's
 * description too, so there is no separate description field to fill in.
 *
 * ── THE QUICK REPLIES ──────────────────────────────────────────────────────
 * One tap fills the subject and picks the type, mapped as the DTO documents:
 * "Where is my order?" → `late`, "Payment issue" → `payment`, "Refund status"
 * → `refund_request`, "Change address" → `other`. Both stay editable.
 *
 * ── THE ORDER ──────────────────────────────────────────────────────────────
 * Arriving from an order's tracking page (`?orderId=`) preselects it. The
 * picker otherwise lists the ten most recent orders from `GET /orders`. The
 * API checks the order is the caller's own — anyone else's is a 404 — so the
 * picker is a convenience, not the guard.
 *
 * The API caps a person at 10 open tickets (409) and throttles creation; both
 * come back as the API's own sentence, under the form, with the text kept.
 */

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useId, useState } from 'react';
import { useToast } from '@mandi/design-system';
import { useAuth } from '@/components/auth/AuthProvider';
import { invalidateShop, useShopQuery } from '@/hooks/useShopQuery';
import { api, ApiError } from '@/lib/api-client';
import { formatDateTime } from '@/lib/shop/format';
import {
  MESSAGE_MAX,
  QUICK_REPLIES,
  SUBJECT_MAX,
  SUBJECT_MIN,
  TICKET_TYPES,
  TICKET_TYPE_LABEL,
  readTicketDetail,
  type TicketType,
} from '@/lib/shop/support';
import { readOrderSummary, readPaged, type OrderSummary, type Paged } from '@/lib/shop/types';

import '@/styles/help.css';

const RECENT = { limit: 10 } as const;
const NO_ORDER = '';

export function NewTicketView({ orderId }: { orderId: string | null }) {
  const router = useRouter();
  const { toast } = useToast();
  const { isAuthenticated } = useAuth();
  const formId = useId();

  const [type, setType] = useState<TicketType>(orderId === null ? 'other' : 'late');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [order, setOrder] = useState<string>(orderId ?? NO_ORDER);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const orders = useShopQuery<Paged<OrderSummary>>('/orders', RECENT, {
    enabled: isAuthenticated,
    read: useCallback((raw: unknown) => readPaged(raw, readOrderSummary), []),
  });
  // Sample orders have ids no real API knows — offering them would turn a
  // ticket into a 404. With the fixture showing, only "not about an order".
  const recent = orders.isFixture ? [] : (orders.data?.data ?? []);
  const cameFromUnlisted = orderId !== null && !recent.some((row) => row.id === orderId);

  const trimmedSubject = subject.trim();
  const trimmedMessage = message.trim();
  const valid =
    trimmedSubject.length >= SUBJECT_MIN &&
    trimmedSubject.length <= SUBJECT_MAX &&
    trimmedMessage.length >= 1 &&
    trimmedMessage.length <= MESSAGE_MAX;

  const submit = async () => {
    if (!valid) return;
    setBusy(true);
    setProblem(null);
    try {
      const raw = await api.post<unknown>('/support/tickets', {
        type,
        subject: trimmedSubject,
        message: trimmedMessage,
        ...(order === NO_ORDER ? {} : { orderId: order }),
      });
      const created = readTicketDetail(raw);
      invalidateShop('/support/tickets');
      toast({
        tone: 'info',
        title: created === null ? 'Ticket sent' : `Ticket ${created.code} sent`,
        description: 'Support will reply here, and you will get a notification when they do.',
      });
      router.push(created === null ? '/help#tickets' : `/help/tickets/${encodeURIComponent(created.id)}`);
    } catch (cause) {
      setProblem(
        cause instanceof ApiError
          ? cause.status === 404 && order !== NO_ORDER
            ? 'We could not find that order on your account. Choose another, or send it without one.'
            : cause.friendlyMessage
          : 'We could not send that. Please try again.',
      );
    } finally {
      setBusy(false);
    }
  };

  const next = orderId === null ? '/help/tickets/new' : `/help/tickets/new?orderId=${orderId}`;

  return (
    <div className="shell hlp">
      <header className="hlp__head">
        <p className="eyebrow">
          <Link href="/help">Help</Link>
        </p>
        <h1 className="shop-page__title">Ask support</h1>
        <p className="hlp__lede">
          Tell us what happened. A person reads every ticket and replies right here.
        </p>
      </header>

      {!isAuthenticated ? (
        <div className="hlp-signin">
          <p>Tickets belong to your account, so this needs a sign-in.</p>
          <Link
            href={`/login?next=${encodeURIComponent(next)}`}
            className="mnd-btn mnd-btn--solid mnd-btn--sm"
          >
            Sign in
          </Link>
        </div>
      ) : (
        <form
          className="hlp-form"
          aria-labelledby={`${formId}-title`}
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <h2 id={`${formId}-title`} className="mnd-visually-hidden">
            New ticket
          </h2>

          <fieldset className="hlp-form__group">
            <legend className="hlp-form__label">Quick start</legend>
            <div className="hlp-chips">
              {QUICK_REPLIES.map((reply) => (
                <button
                  key={reply.subject}
                  type="button"
                  className="hlp-chip"
                  aria-pressed={subject === reply.subject && type === reply.type}
                  onClick={() => {
                    setSubject(reply.subject);
                    setType(reply.type);
                  }}
                >
                  {reply.subject}
                </button>
              ))}
            </div>
          </fieldset>

          <div className="hlp-form__row">
            <div className="hlp-form__group">
              <label className="hlp-form__label" htmlFor={`${formId}-type`}>
                What is it about?
              </label>
              <select
                id={`${formId}-type`}
                className="mnd-field__input"
                value={type}
                onChange={(event) => {
                  setType(event.target.value as TicketType);
                }}
              >
                {TICKET_TYPES.map((key) => (
                  <option key={key} value={key}>
                    {TICKET_TYPE_LABEL[key]}
                  </option>
                ))}
              </select>
            </div>

            <div className="hlp-form__group">
              <label className="hlp-form__label" htmlFor={`${formId}-order`}>
                Which order? <span className="hlp-form__optional">(optional)</span>
              </label>
              <select
                id={`${formId}-order`}
                className="mnd-field__input"
                value={order}
                onChange={(event) => {
                  setOrder(event.target.value);
                }}
              >
                <option value={NO_ORDER}>Not about an order</option>
                {cameFromUnlisted ? (
                  <option value={orderId}>The order you came from</option>
                ) : null}
                {recent.map((row) => (
                  <option key={row.id} value={row.id}>
                    {[row.orderNo, row.store?.storeName ?? null, formatDateTime(row.placedAt)]
                      .filter((part): part is string => part !== null && part !== '')
                      .join(' · ')}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="hlp-form__group">
            <label className="hlp-form__label" htmlFor={`${formId}-subject`}>
              Subject
            </label>
            <input
              id={`${formId}-subject`}
              className="mnd-field__input"
              value={subject}
              minLength={SUBJECT_MIN}
              maxLength={SUBJECT_MAX}
              required
              placeholder="In a few words"
              onChange={(event) => {
                setSubject(event.target.value);
              }}
            />
          </div>

          <div className="hlp-form__group">
            <label className="hlp-form__label" htmlFor={`${formId}-message`}>
              Message
            </label>
            <textarea
              id={`${formId}-message`}
              className="mnd-field__input hlp-form__message"
              rows={5}
              value={message}
              maxLength={MESSAGE_MAX}
              required
              placeholder="What happened, and what would put it right?"
              aria-describedby={`${formId}-count`}
              onChange={(event) => {
                setMessage(event.target.value);
              }}
            />
            <span id={`${formId}-count`} className="hlp-form__count mono">
              {message.length} / {MESSAGE_MAX}
            </span>
          </div>

          {problem !== null ? (
            <p className="hlp-form__problem" role="alert">
              {problem}
            </p>
          ) : null}

          <div className="hlp-form__actions">
            <button
              type="submit"
              className="mnd-btn mnd-btn--solid"
              disabled={!valid || busy}
              aria-busy={busy}
            >
              {busy ? 'Sending…' : 'Send to support'}
            </button>
            <Link href="/help#tickets" className="mnd-btn mnd-btn--ghost">
              Cancel
            </Link>
          </div>
        </form>
      )}
    </div>
  );
}
