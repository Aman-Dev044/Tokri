'use client';

/**
 * Help — answers first, then a line to a human.
 *
 *   GET  /support/faqs?audience=vendor      the store questions plus shared ones
 *   GET  /support/tickets?state=open|closed your own tickets, nobody else's
 *   POST /support/tickets                   { type?, subject, message }
 *   GET  /support/tickets/:id               the thread
 *   POST /support/tickets/:id/messages      { body }
 *
 * A ticket is an ordinary ops `Issue`: it lands in the same queue the platform
 * team already works, and their replies come back here as `support` messages.
 * The routes are open to any signed-in user, staff included, and each person
 * sees only the tickets they opened.
 *
 * Rules the API holds that the screen explains rather than hides:
 *   · a cap on open tickets per person (a 409 with the count);
 *   · replying on a RESOLVED ticket reopens it — "that did not fix it" must
 *     reach a human; a CLOSED one is final and the reply box says so.
 *
 * FAQs are searched here, in the browser — it is a short list, and a search
 * that waits on a round trip per keystroke is slower than reading.
 */

import { useMemo, useState } from 'react';
import { useVendorMutation, useVendorQuery } from '@/hooks';
import { FAQ_CATEGORY_LABEL, TICKET_STATUS_TONE, TICKET_TYPES } from '@/lib/vendor/floor';
import type {
  FaqCategory,
  FaqView,
  IssueType,
  Paged,
  TicketCreate,
  TicketDetail,
  TicketReply,
  TicketRow,
} from '@/lib/vendor/types';
import { formatDate, humanise } from '../format';
import { IconHelp, IconPlus, IconSend } from '../icons';
import { Drawer } from '../overlay';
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
import { SearchBox, VenTable, type Column } from '../table';

type TicketState = 'open' | 'closed';

export function HelpView() {
  const [opening, setOpening] = useState(false);
  const [viewing, setViewing] = useState<string | null>(null);

  return (
    <VenPage
      title="Help"
      description="Most answers are a search away. If yours is not, open a ticket — the platform team replies here."
      actions={
        <Btn variant="primary" onClick={() => setOpening(true)}>
          <IconPlus />
          Contact support
        </Btn>
      }
    >
      <div className="ven-cols-2">
        <Faqs />
        <Tickets onOpen={setViewing} onNew={() => setOpening(true)} />
      </div>

      <NewTicket
        open={opening}
        onClose={() => setOpening(false)}
        onCreated={(ticket) => {
          setOpening(false);
          setViewing(ticket.id);
        }}
      />
      <TicketThread id={viewing} onClose={() => setViewing(null)} />
    </VenPage>
  );
}

/* ================================================================== */
/* FAQs                                                                */
/* ================================================================== */

function Faqs() {
  const faqs = useVendorQuery<FaqView[]>('/support/faqs', { audience: 'vendor' });
  const [q, setQ] = useState('');

  const groups = useMemo(() => {
    const term = q.trim().toLowerCase();
    const rows = (faqs.data ?? []).filter(
      (faq) =>
        term === '' ||
        faq.question.toLowerCase().includes(term) ||
        faq.answer.toLowerCase().includes(term),
    );
    const byCategory = new Map<FaqCategory, FaqView[]>();
    for (const faq of rows) {
      byCategory.set(faq.category, [...(byCategory.get(faq.category) ?? []), faq]);
    }
    return [...byCategory.entries()];
  }, [faqs.data, q]);

  return (
    <VenSection
      title="Common questions"
      actions={<SearchBox label="Search the answers" value={q} onChange={setQ} placeholder="Search…" />}
    >
      {faqs.error && faqs.data === null ? (
        <EndpointError
          path="/support/faqs"
          message={faqs.error.friendlyMessage}
          status={faqs.error.status}
          onRetry={faqs.refetch}
        />
      ) : faqs.loading && !faqs.hasLoadedOnce ? (
        <p className="ven-dim">Loading answers…</p>
      ) : groups.length === 0 ? (
        <EmptyState
          tight
          title={q ? 'Nothing matches that' : 'No answers yet'}
          body="Ask support directly — the button is at the top of the page."
          icon={<IconHelp />}
        />
      ) : (
        <div className="ven-stack">
          {groups.map(([category, rows]) => (
            <div key={category} className="ven-faqgroup">
              <h3 className="ven-label">{FAQ_CATEGORY_LABEL[category] ?? humanise(category)}</h3>
              {rows.map((faq) => (
                <details key={faq.id} className="ven-faq">
                  <summary className="ven-faq__q">{faq.question}</summary>
                  <p className="ven-faq__a">{faq.answer}</p>
                </details>
              ))}
            </div>
          ))}
        </div>
      )}
    </VenSection>
  );
}

/* ================================================================== */
/* My tickets                                                          */
/* ================================================================== */

function Tickets({ onOpen, onNew }: { onOpen: (id: string) => void; onNew: () => void }) {
  const [state, setState] = useState<TicketState>('open');
  const [page, setPage] = useState(1);
  const tickets = useVendorQuery<Paged<TicketRow>>('/support/tickets', {
    state,
    page,
    limit: 10,
  });

  const columns: Column<TicketRow>[] = [
    {
      key: 'subject',
      header: 'Ticket',
      render: (row) => (
        <span>
          <strong>{row.subject}</strong>
          <br />
          <span className="ven-dim ven-mono">{row.code}</span>
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (row) => (
        <span className="ven-row">
          <Pill tone={TICKET_STATUS_TONE[row.status]}>{humanise(row.status)}</Pill>
          {row.awaitingYou ? <Pill tone="info">Reply waiting</Pill> : null}
        </span>
      ),
    },
    {
      key: 'last',
      header: 'Last message',
      render: (row) =>
        row.lastMessageAt ? <RelativeTime value={row.lastMessageAt} /> : <span className="ven-dim">—</span>,
    },
  ];

  return (
    <VenSection
      title="Your tickets"
      actions={
        <Segmented<TicketState>
          label="Which tickets"
          value={state}
          options={[
            { value: 'open', label: 'Open' },
            { value: 'closed', label: 'Closed' },
          ]}
          onChange={(value) => {
            setState(value);
            setPage(1);
          }}
        />
      }
    >
      {tickets.error && tickets.data === null ? (
        <EndpointError
          path="/support/tickets"
          message={tickets.error.friendlyMessage}
          status={tickets.error.status}
          onRetry={tickets.refetch}
        />
      ) : (
        <VenTable
          columns={columns}
          rows={tickets.data?.data ?? []}
          rowKey={(row) => row.id}
          loading={tickets.loading && !tickets.hasLoadedOnce}
          skeletonRows={3}
          onRowClick={(row) => onOpen(row.id)}
          page={page}
          pageCount={tickets.data?.meta.pages ?? 1}
          total={tickets.data?.meta.total ?? 0}
          onPageChange={setPage}
          empty={
            <EmptyState
              tight
              title={state === 'open' ? 'No open tickets' : 'Nothing closed yet'}
              body="A ticket you open shows up here, and so does every reply from support."
              action={
                state === 'open' ? (
                  <Btn size="sm" onClick={onNew}>
                    Contact support
                  </Btn>
                ) : undefined
              }
            />
          }
        />
      )}
    </VenSection>
  );
}

/* ================================================================== */
/* Open a ticket                                                       */
/* ================================================================== */

function NewTicket({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (ticket: TicketDetail) => void;
}) {
  const create = useVendorMutation<TicketCreate, TicketDetail>('/support/tickets', 'POST');
  const [type, setType] = useState<IssueType>('other');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');

  const valid = subject.trim().length >= 3 && message.trim().length >= 1;

  const submit = () => {
    void create.mutate(
      { type, subject: subject.trim(), message: message.trim() },
      {
        invalidate: ['/support/tickets'],
        onSuccess: (ticket) => {
          setSubject('');
          setMessage('');
          setType('other');
          onCreated(ticket);
        },
      },
    );
  };

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title="Contact support"
      subtitle="The platform team reads every ticket. Replies appear here and as a notification."
      width="min(560px, 96vw)"
      actions={
        <>
          <span style={{ flex: '1 1 auto' }} />
          <Btn onClick={onClose}>Cancel</Btn>
          <Btn variant="primary" disabled={!valid || create.loading} onClick={submit}>
            {create.loading ? 'Sending…' : 'Open ticket'}
          </Btn>
        </>
      }
    >
      <div className="ven-form">
        {create.error ? <WriteFailure message={create.error.friendlyMessage} /> : null}
        <Field label="It is about">
          {(id) => (
            <select
              id={id}
              className="ven-select"
              value={type}
              onChange={(event) => setType(event.target.value as IssueType)}
            >
              {TICKET_TYPES.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Subject" hint={`${subject.length}/160`}>
          {(id) => (
            <input
              id={id}
              className="ven-input"
              value={subject}
              maxLength={160}
              placeholder="Last week's payout has not arrived"
              onChange={(event) => setSubject(event.target.value)}
            />
          )}
        </Field>
        <Field label="What happened?" hint={`${message.length}/2000`}>
          {(id) => (
            <textarea
              id={id}
              className="ven-textarea"
              rows={6}
              value={message}
              maxLength={2000}
              onChange={(event) => setMessage(event.target.value)}
            />
          )}
        </Field>
      </div>
    </Drawer>
  );
}

/* ================================================================== */
/* A ticket's thread                                                   */
/* ================================================================== */

function TicketThread({ id, onClose }: { id: string | null; onClose: () => void }) {
  const ticket = useVendorQuery<TicketDetail>(`/support/tickets/${id ?? ''}`, undefined, {
    enabled: id !== null,
    refreshMs: 20_000,
  });
  const reply = useVendorMutation<TicketReply, TicketDetail>(
    '/support/tickets/:id/messages',
    'POST',
  );
  const [text, setText] = useState('');

  const data = id !== null && ticket.data?.id === id ? ticket.data : null;
  const closed = data?.status === 'closed';

  const send = () => {
    if (!id || text.trim() === '') return;
    void reply.mutate(
      { body: text.trim() },
      {
        params: { id },
        invalidate: ['/support/tickets'],
        onSuccess: () => setText(''),
      },
    );
  };

  return (
    <Drawer
      open={id !== null}
      onClose={() => {
        reply.reset();
        onClose();
      }}
      title={data?.subject ?? 'Ticket'}
      subtitle={
        data ? (
          <span className="ven-row">
            <span className="ven-mono">{data.code}</span>
            <Pill tone={TICKET_STATUS_TONE[data.status]}>{humanise(data.status)}</Pill>
            <span>opened {formatDate(data.createdAt, 'long')}</span>
          </span>
        ) : undefined
      }
      width="min(620px, 96vw)"
      actions={
        closed ? (
          <p className="ven-dim">
            This ticket is closed. Open a new one if you still need help.
          </p>
        ) : (
          <div className="ven-chat__composerow" style={{ flex: '1 1 auto' }}>
            <label className="ven-sr" htmlFor="ticket-reply">
              Reply
            </label>
            <textarea
              id="ticket-reply"
              className="ven-textarea ven-chat__input"
              rows={2}
              maxLength={2000}
              value={text}
              placeholder={
                data?.status === 'resolved'
                  ? 'Not fixed? Reply and the ticket reopens.'
                  : 'Write a reply'
              }
              onChange={(event) => setText(event.target.value)}
            />
            <Btn variant="primary" disabled={text.trim() === '' || reply.loading} onClick={send}>
              <IconSend />
              {reply.loading ? 'Sending…' : 'Send'}
            </Btn>
          </div>
        )
      }
    >
      {ticket.error && data === null ? (
        <EndpointError
          path={`/support/tickets/${id ?? ''}`}
          message={ticket.error.friendlyMessage}
          status={ticket.error.status}
          onRetry={ticket.refetch}
        />
      ) : data === null ? (
        <p className="ven-dim">Loading the conversation…</p>
      ) : (
        <div className="ven-stack">
          {reply.error ? <WriteFailure message={reply.error.friendlyMessage} /> : null}
          {data.resolution ? (
            <div className="ven-handover" role="status">
              <p className="ven-handover__title">
                Resolved{data.resolvedAt ? ` on ${formatDate(data.resolvedAt, 'day')}` : ''}
              </p>
              <p>{data.resolution}</p>
            </div>
          ) : null}
          <div className="ven-chat__messages ven-chat__messages--flat">
            {data.messages.map((message, index) => (
              <div
                key={`${message.at}-${index}`}
                className="ven-msg"
                data-mine={message.from === 'me' ? 'true' : undefined}
              >
                <span className="ven-msg__meta">
                  {message.from === 'me' ? 'You' : 'Support'} ·{' '}
                  <time dateTime={message.at}>{formatDate(message.at, 'short')}</time>
                </span>
                <p className="ven-msg__body">{message.body}</p>
              </div>
            ))}
          </div>
        </div>
      )}
    </Drawer>
  );
}
