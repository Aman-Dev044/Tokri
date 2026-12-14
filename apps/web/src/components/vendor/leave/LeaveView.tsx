'use client';

/**
 * Leave — ask for it, and (with `staff.manage`) decide on it.
 *
 * ── WHO MAY DO WHAT, AS THE API HAS IT ──────────────────────────────────────
 *   · Only EMPLOYEES apply. The owner gets a 403 ("Only employees apply for
 *     leave"), so the owner is not shown the form at all.
 *   · Nobody decides their own request — the queue disables both buttons on
 *     your own row, and the server refuses it anyway.
 *   · A rejection must say why (3–300 characters): the employee sees it.
 *   · Only a pending request can be withdrawn, and only by its author.
 *
 * Dates are IST calendar days (`YYYY-MM-DD`), inclusive at both ends; a half
 * day is a single date. The API also refuses a start more than 30 days in the
 * past, a span over 60 days, and anything overlapping a pending or approved
 * request — those come back as 400 / 409 messages and are shown as sent.
 */

import { useState } from 'react';
import { useVendorMutation, useVendorQuery } from '@/hooks';
import {
  LEAVE_CATEGORIES,
  LEAVE_CATEGORY_LABEL,
  LEAVE_STATUS_TONE,
  istDay,
  leaveCategoryLabel,
} from '@/lib/vendor/floor';
import { useVendorSession } from '@/lib/vendor/session';
import type {
  DecideNote,
  LeaveApply,
  LeaveCategory,
  LeaveStatus,
  LeaveView as LeaveRow,
  Paged,
  RejectBody,
} from '@/lib/vendor/types';
import { formatCalendarDay, humanise } from '../format';
import { IconCalendar } from '../icons';
import { ConfirmDialog } from '../overlay';
import { VenPage, VenSection } from '../Page';
import {
  Btn,
  EmptyState,
  EndpointError,
  Field,
  Pill,
  RelativeTime,
  Segmented,
  WriteFailure,
} from '../primitives';
import { VenTable, type Column } from '../table';

function span(row: LeaveRow): string {
  if (row.from === row.to) return formatCalendarDay(row.from);
  return `${formatCalendarDay(row.from)} → ${formatCalendarDay(row.to)}`;
}

function length(row: LeaveRow): string {
  if (row.halfDay) return 'Half day';
  return `${row.days} ${row.days === 1 ? 'day' : 'days'}`;
}

export function LeaveView() {
  const session = useVendorSession();
  const manage = session.can('staff.manage');
  const employee = session.known && !session.isOwner;

  return (
    <VenPage
      title="Leave"
      description={
        employee
          ? 'Ask for time off ahead of time. Whoever runs the floor approves it, and you get a notification either way.'
          : 'Time-off requests from your team. Approve them, or turn them down with a reason they will read.'
      }
    >
      {manage ? <LeaveQueue /> : null}
      {employee ? <MyLeave /> : null}
      {!manage && !employee ? (
        <EmptyState
          title="Nothing to show here"
          body="Leave requests are made by staff and decided by someone who manages staff."
          icon={<IconCalendar />}
        />
      ) : null}
    </VenPage>
  );
}

/* ================================================================== */
/* Apply, and my requests                                              */
/* ================================================================== */

interface Draft {
  category: LeaveCategory;
  from: string;
  to: string;
  halfDay: boolean;
  reason: string;
}

function MyLeave() {
  const today = istDay();
  const mine = useVendorQuery<Paged<LeaveRow>>('/vendor/leaves', { scope: 'mine', limit: 50 });
  const apply = useVendorMutation<LeaveApply, LeaveRow>('/vendor/leaves', 'POST');
  const cancel = useVendorMutation<Record<string, never>, LeaveRow>(
    '/vendor/leaves/:id/cancel',
    'POST',
  );

  const [draft, setDraft] = useState<Draft>({
    category: 'casual',
    from: today,
    to: today,
    halfDay: false,
    reason: '',
  });
  const [sent, setSent] = useState(false);
  const [withdrawing, setWithdrawing] = useState<LeaveRow | null>(null);

  const orderValid = draft.to >= draft.from;
  const valid =
    /^\d{4}-\d{2}-\d{2}$/.test(draft.from) &&
    /^\d{4}-\d{2}-\d{2}$/.test(draft.to) &&
    orderValid &&
    draft.reason.trim().length >= 3;

  const submit = () => {
    setSent(false);
    void apply.mutate(
      {
        category: draft.category,
        from: draft.from,
        to: draft.halfDay ? draft.from : draft.to,
        ...(draft.halfDay ? { halfDay: true } : {}),
        reason: draft.reason.trim(),
      },
      {
        invalidate: ['/vendor/leaves'],
        onSuccess: () => {
          setSent(true);
          setDraft({ ...draft, reason: '', halfDay: false });
        },
      },
    );
  };

  const columns: Column<LeaveRow>[] = [
    { key: 'when', header: 'When', render: (row) => span(row) },
    { key: 'length', header: 'Length', render: (row) => length(row) },
    { key: 'category', header: 'Kind', render: (row) => leaveCategoryLabel(row.category) },
    {
      key: 'status',
      header: 'Status',
      render: (row) => (
        <span>
          <Pill tone={LEAVE_STATUS_TONE[row.status]}>{humanise(row.status)}</Pill>
          {row.decisionNote ? (
            <>
              <br />
              <span className="ven-dim">“{row.decisionNote}”</span>
            </>
          ) : null}
        </span>
      ),
    },
    { key: 'reason', header: 'Reason', render: (row) => <span className="ven-dim">{row.reason}</span> },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (row) =>
        row.status === 'pending' ? (
          <Btn size="sm" variant="ghost" onClick={() => setWithdrawing(row)}>
            Withdraw
          </Btn>
        ) : null,
    },
  ];

  return (
    <div className="ven-cols-2">
      <VenSection title="Ask for leave" panel>
        <div className="ven-panel--pad ven-form">
          <Field label="Kind of leave">
            {(id) => (
              <select
                id={id}
                className="ven-select"
                value={draft.category}
                onChange={(event) =>
                  setDraft({ ...draft, category: event.target.value as LeaveCategory })
                }
              >
                {LEAVE_CATEGORIES.map((category) => (
                  <option key={category} value={category}>
                    {LEAVE_CATEGORY_LABEL[category]}
                  </option>
                ))}
              </select>
            )}
          </Field>

          <label className="ven-switch">
            <input
              type="checkbox"
              checked={draft.halfDay}
              onChange={(event) =>
                setDraft({ ...draft, halfDay: event.target.checked, to: draft.from })
              }
            />
            <span>
              <strong>Half day</strong>
            </span>
          </label>

          <div className="ven-form__row">
            <Field label={draft.halfDay ? 'Date' : 'From'}>
              {(id) => (
                <input
                  id={id}
                  className="ven-input"
                  type="date"
                  value={draft.from}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      from: event.target.value,
                      // Keep the span non-negative as the start moves.
                      to:
                        draft.halfDay || draft.to < event.target.value
                          ? event.target.value
                          : draft.to,
                    })
                  }
                />
              )}
            </Field>
            {draft.halfDay ? null : (
              <Field
                label="To (inclusive)"
                error={orderValid ? undefined : 'The last day is before the first.'}
              >
                {(id) => (
                  <input
                    id={id}
                    className="ven-input"
                    type="date"
                    min={draft.from}
                    value={draft.to}
                    onChange={(event) => setDraft({ ...draft, to: event.target.value })}
                  />
                )}
              </Field>
            )}
          </div>

          <Field label="Reason" hint={`${draft.reason.length}/500`}>
            {(id) => (
              <textarea
                id={id}
                className="ven-textarea"
                value={draft.reason}
                maxLength={500}
                placeholder="Sister's wedding in Ludhiana."
                onChange={(event) => setDraft({ ...draft, reason: event.target.value })}
              />
            )}
          </Field>

          {apply.error ? <WriteFailure message={apply.error.friendlyMessage} /> : null}
          {sent ? (
            <p className="ven-dim" role="status">
              Sent — you will be notified when it is decided.
            </p>
          ) : null}

          <div className="ven-row">
            <Btn variant="primary" disabled={!valid || apply.loading} onClick={submit}>
              {apply.loading ? 'Sending…' : 'Send request'}
            </Btn>
          </div>
        </div>
      </VenSection>

      <VenSection title="Your requests">
        {cancel.error && withdrawing === null ? (
          <WriteFailure message={cancel.error.friendlyMessage} />
        ) : null}
        {mine.error && mine.data === null ? (
          <EndpointError
            path="/vendor/leaves"
            message={mine.error.friendlyMessage}
            status={mine.error.status}
            onRetry={mine.refetch}
          />
        ) : (
          <VenTable
            columns={columns}
            rows={mine.data?.data ?? []}
            rowKey={(row) => row.id}
            loading={mine.loading && !mine.hasLoadedOnce}
            skeletonRows={3}
            empty={
              <EmptyState
                tight
                title="No leave asked for yet"
                body="Requests you send show up here with their answer."
                icon={<IconCalendar />}
              />
            }
          />
        )}
      </VenSection>

      <ConfirmDialog
        open={withdrawing !== null}
        title="Withdraw this request?"
        body={withdrawing ? `${span(withdrawing)} — ${length(withdrawing)}.` : undefined}
        confirmLabel="Withdraw"
        destructive
        loading={cancel.loading}
        onCancel={() => setWithdrawing(null)}
        onConfirm={() => {
          if (!withdrawing) return;
          void cancel.mutate(
            {},
            {
              params: { id: withdrawing.id },
              invalidate: ['/vendor/leaves'],
              onSuccess: () => setWithdrawing(null),
            },
          );
        }}
      />
    </div>
  );
}

/* ================================================================== */
/* The queue (staff.manage)                                            */
/* ================================================================== */

type QueueFilter = 'pending' | 'all';

function LeaveQueue() {
  const session = useVendorSession();
  const [filter, setFilter] = useState<QueueFilter>('pending');
  const [page, setPage] = useState(1);

  const params: Record<string, string | number> = { scope: 'all', page, limit: 20 };
  if (filter === 'pending') params['status'] = 'pending' satisfies LeaveStatus;
  const queue = useVendorQuery<Paged<LeaveRow>>('/vendor/leaves', params);

  const approve = useVendorMutation<DecideNote, LeaveRow>('/vendor/leaves/:id/approve', 'PATCH');
  const reject = useVendorMutation<RejectBody, LeaveRow>('/vendor/leaves/:id/reject', 'PATCH');

  const [deciding, setDeciding] = useState<{ row: LeaveRow; approve: boolean } | null>(null);
  const [text, setText] = useState('');

  const columns: Column<LeaveRow>[] = [
    {
      key: 'who',
      header: 'Who',
      render: (row) => (
        <span>
          <strong>{row.staff.name}</strong>
          <br />
          <span className="ven-dim">
            asked {row.createdAt ? <RelativeTime value={row.createdAt} /> : null}
          </span>
        </span>
      ),
    },
    {
      key: 'when',
      header: 'When',
      render: (row) => (
        <span>
          {span(row)}
          <br />
          <span className="ven-dim">
            {length(row)} · {leaveCategoryLabel(row.category)}
          </span>
        </span>
      ),
    },
    { key: 'reason', header: 'Reason', render: (row) => row.reason },
    {
      key: 'status',
      header: 'Status',
      render: (row) => (
        <span>
          <Pill tone={LEAVE_STATUS_TONE[row.status]}>{humanise(row.status)}</Pill>
          {row.decisionNote ? (
            <>
              <br />
              <span className="ven-dim">“{row.decisionNote}”</span>
            </>
          ) : null}
        </span>
      ),
    },
    {
      key: 'actions',
      header: 'Decide',
      align: 'right',
      render: (row) => {
        if (row.status !== 'pending') return null;
        const self = row.staff.id === session.userId;
        const title = self ? 'Someone else has to decide your own leave' : undefined;
        return (
          <span className="ven-row" style={{ justifyContent: 'flex-end' }}>
            <Btn
              size="sm"
              variant="primary"
              disabled={self}
              title={title}
              onClick={() => {
                setText('');
                setDeciding({ row, approve: true });
              }}
            >
              Approve
            </Btn>
            <Btn
              size="sm"
              variant="ghost"
              disabled={self}
              title={title}
              onClick={() => {
                setText('');
                setDeciding({ row, approve: false });
              }}
            >
              Reject
            </Btn>
          </span>
        );
      },
    },
  ];

  const rows = queue.data?.data ?? [];
  const busy = approve.loading || reject.loading;
  const decideError = (deciding?.approve ? approve.error : reject.error)?.friendlyMessage ?? null;
  const rejectValid = text.trim().length >= 3;

  return (
    <VenSection
      title="Team requests"
      description={
        filter === 'pending'
          ? `${queue.data?.meta.total ?? 0} waiting for a decision.`
          : 'Every request, newest first.'
      }
      actions={
        <Segmented<QueueFilter>
          label="Which requests"
          value={filter}
          options={[
            { value: 'pending', label: 'Waiting' },
            { value: 'all', label: 'All' },
          ]}
          onChange={(value) => {
            setFilter(value);
            setPage(1);
          }}
        />
      }
    >
      {queue.error && queue.data === null ? (
        <EndpointError
          path="/vendor/leaves"
          message={queue.error.friendlyMessage}
          status={queue.error.status}
          onRetry={queue.refetch}
        />
      ) : (
        <VenTable
          columns={columns}
          rows={rows}
          rowKey={(row) => row.id}
          loading={queue.loading && !queue.hasLoadedOnce}
          skeletonRows={3}
          page={page}
          pageCount={queue.data?.meta.pages ?? 1}
          total={queue.data?.meta.total ?? 0}
          onPageChange={setPage}
          empty={
            <EmptyState
              tight
              title={filter === 'pending' ? 'Nothing waiting' : 'No leave requested yet'}
              body="When someone on staff asks for time off, it lands here and you get a notification."
              icon={<IconCalendar />}
            />
          }
        />
      )}

      <ConfirmDialog
        open={deciding !== null}
        title={
          deciding
            ? `${deciding.approve ? 'Approve' : 'Reject'} ${deciding.row.staff.name}'s leave?`
            : ''
        }
        confirmLabel={deciding?.approve ? 'Approve' : 'Reject'}
        destructive={deciding?.approve === false}
        loading={busy}
        confirmDisabled={deciding?.approve === false && !rejectValid}
        onCancel={() => setDeciding(null)}
        onConfirm={() => {
          if (!deciding) return;
          const options = {
            params: { id: deciding.row.id },
            invalidate: ['/vendor/leaves', '/vendor/attendance'],
            onSuccess: () => setDeciding(null),
          };
          if (deciding.approve) {
            void approve.mutate(text.trim() ? { note: text.trim() } : {}, options);
          } else {
            void reject.mutate({ reason: text.trim() }, options);
          }
        }}
        body={
          deciding ? (
            <div className="ven-form">
              <p>
                {span(deciding.row)} — {length(deciding.row)},{' '}
                {leaveCategoryLabel(deciding.row.category).toLowerCase()}.
              </p>
              <Field
                label={deciding.approve ? 'Note (optional)' : 'Reason'}
                hint={
                  deciding.approve
                    ? 'Shown to them with the approval.'
                    : 'Required — they will read this. At least 3 characters.'
                }
              >
                {(id) => (
                  <input
                    id={id}
                    className="ven-input"
                    value={text}
                    maxLength={300}
                    onChange={(event) => setText(event.target.value)}
                  />
                )}
              </Field>
              {decideError ? <p className="ven-field__error">{decideError}</p> : null}
            </div>
          ) : null
        }
      />
    </VenSection>
  );
}
