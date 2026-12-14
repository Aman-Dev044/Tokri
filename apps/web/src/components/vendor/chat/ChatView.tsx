'use client';

/**
 * Team chat — the store channel and one-to-one threads with colleagues.
 *
 * ── LIVE-ISH, BY POLLING ────────────────────────────────────────────────────
 * The API pushes each message as `team.message` on the recipient's socket
 * room, but this panel holds no socket (see `FloorWatchProvider`). So the
 * open conversation polls every 10 seconds and the thread list every 15,
 * both paused while the tab is hidden; a message you send yourself appears at
 * once because the write refetches both.
 *
 * ── READ MARKS ──────────────────────────────────────────────────────────────
 * Reading the LATEST page of a thread is what marks it read on the server —
 * there is no separate "mark read" call. So the poll of the open thread keeps
 * it read, and paging back (`?before=`) deliberately does not touch it.
 *
 * ── PAGING BACK ─────────────────────────────────────────────────────────────
 * The poll always fetches the newest 50. "Earlier messages" fetches the 50
 * before the oldest one on screen and keeps them in local state; the two lists
 * are joined by id so a message never shows twice as the window moves.
 *
 * A DM is addressed by the other person's user id, which must be the owner or
 * an active employee of this store — a starter picks from the team directory
 * rather than taking an id from anywhere else.
 */

import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { invalidateVendor, useVendorMutation, useVendorQuery } from '@/hooks';
import { ApiError, api } from '@/lib/api-client';
import { STAFF_ROLE_LABEL, useVendorSession } from '@/lib/vendor/session';
import type { ChatMessageView, ChatThreadView, StaffRole, TeamMember } from '@/lib/vendor/types';
import { formatDate } from '../format';
import { IconChat, IconPlus, IconSend } from '../icons';
import { Drawer } from '../overlay';
import { VenPage } from '../Page';
import { Btn, EmptyState, EndpointError, Pill, WriteFailure } from '../primitives';

const STORE = 'store';
const THREAD_POLL_MS = 15_000;
const MESSAGE_POLL_MS = 10_000;
const PAGE = 50;

function messagesPath(thread: string): string {
  return thread === STORE
    ? '/vendor/chat/store/messages'
    : `/vendor/chat/dm/${encodeURIComponent(thread)}/messages`;
}

function memberRole(member: TeamMember): string {
  if (member.isOwner) return 'Owner';
  if (!member.staffRole) return 'Staff';
  return STAFF_ROLE_LABEL[member.staffRole as StaffRole] ?? member.staffRole;
}

export function ChatView() {
  const session = useVendorSession();
  const threads = useVendorQuery<ChatThreadView[]>('/vendor/chat/threads', undefined, {
    refreshMs: THREAD_POLL_MS,
  });

  const [selected, setSelected] = useState<string>(STORE);
  // A DM opened from the directory before its first message exists.
  const [draftThread, setDraftThread] = useState<{ thread: string; title: string } | null>(null);
  const [picking, setPicking] = useState(false);

  const list = useMemo(() => {
    const rows = threads.data ?? [];
    if (draftThread && !rows.some((row) => row.thread === draftThread.thread)) {
      const draft: ChatThreadView = {
        thread: draftThread.thread,
        kind: 'direct',
        title: draftThread.title,
        lastMessage: null,
        unread: 0,
      };
      return [draft, ...rows];
    }
    return rows;
  }, [threads.data, draftThread]);

  const current = list.find((row) => row.thread === selected) ?? null;

  return (
    <VenPage
      title="Team chat"
      description="Talk to everyone on the floor at once, or to one person. Messages stay inside this store."
      actions={
        <Btn variant="primary" onClick={() => setPicking(true)}>
          <IconPlus />
          New message
        </Btn>
      }
    >
      {threads.error && threads.data === null ? (
        <EndpointError
          path="/vendor/chat/threads"
          message={threads.error.friendlyMessage}
          status={threads.error.status}
          onRetry={threads.refetch}
        />
      ) : (
        <div className="ven-chat">
          <nav className="ven-chat__threads" aria-label="Conversations">
            {list.length === 0 && threads.loading ? (
              <p className="ven-dim ven-chat__pad">Loading conversations…</p>
            ) : null}
            {list.map((thread) => (
              <button
                key={thread.thread}
                type="button"
                className="ven-chat__thread"
                aria-current={thread.thread === selected ? 'true' : undefined}
                onClick={() => setSelected(thread.thread)}
              >
                <span className="ven-chat__threadhead">
                  <strong className="ven-chat__threadtitle">
                    {thread.kind === 'channel' ? `# ${thread.title}` : thread.title}
                  </strong>
                  {thread.unread > 0 ? (
                    <span className="ven-rail__count">
                      {thread.unread}
                      <span className="ven-sr"> unread</span>
                    </span>
                  ) : null}
                </span>
                <span className="ven-chat__preview">
                  {thread.lastMessage
                    ? `${thread.lastMessage.mine ? 'You' : thread.lastMessage.from.name}: ${thread.lastMessage.body}`
                    : thread.kind === 'channel'
                      ? 'Everyone in the store'
                      : 'No messages yet'}
                </span>
              </button>
            ))}
          </nav>

          {current ? (
            <Conversation
              key={current.thread}
              thread={current}
              me={session.userId}
            />
          ) : (
            <div className="ven-chat__pane">
              <EmptyState title="Pick a conversation" icon={<IconChat />} />
            </div>
          )}
        </div>
      )}

      <DirectoryPicker
        open={picking}
        me={session.userId}
        onClose={() => setPicking(false)}
        onPick={(member) => {
          setPicking(false);
          setDraftThread({ thread: member.id, title: member.name });
          setSelected(member.id);
        }}
      />
    </VenPage>
  );
}

/* ================================================================== */
/* One conversation                                                    */
/* ================================================================== */

function Conversation({ thread, me }: { thread: ChatThreadView; me: string | null }) {
  const path = messagesPath(thread.thread);
  const latest = useVendorQuery<ChatMessageView[]>(path, { limit: PAGE }, {
    refreshMs: MESSAGE_POLL_MS,
  });
  const send = useVendorMutation<{ body: string }, ChatMessageView>(path, 'POST');

  const [older, setOlder] = useState<ChatMessageView[]>([]);
  const [exhausted, setExhausted] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [olderError, setOlderError] = useState<string | null>(null);
  const [text, setText] = useState('');
  const scroller = useRef<HTMLDivElement | null>(null);

  const messages = useMemo(() => {
    const seen = new Set<string>();
    const out: ChatMessageView[] = [];
    for (const message of [...older, ...(latest.data ?? [])]) {
      if (seen.has(message.id)) continue;
      seen.add(message.id);
      out.push(message);
    }
    return out;
  }, [older, latest.data]);

  /* ---- the thread is read now: let the badge catch up ---- */
  const unread = thread.unread;
  useEffect(() => {
    if (latest.marker && unread > 0) invalidateVendor('/vendor/chat/threads');
  }, [latest.marker, unread]);

  /* ---- stick to the newest message ---- */
  const newestId = latest.data?.[latest.data.length - 1]?.id ?? null;
  useEffect(() => {
    const node = scroller.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [newestId]);

  const loadOlder = async () => {
    const oldest = messages[0];
    if (!oldest) return;
    setLoadingOlder(true);
    setOlderError(null);
    try {
      const page = await api.get<ChatMessageView[]>(path, {
        query: { before: new Date(oldest.at).toISOString(), limit: PAGE },
      });
      setOlder((previous) => [...page, ...previous]);
      if (page.length < PAGE) setExhausted(true);
    } catch (cause) {
      setOlderError(
        cause instanceof ApiError ? cause.friendlyMessage : 'Earlier messages could not load.',
      );
    } finally {
      setLoadingOlder(false);
    }
  };

  const submit = () => {
    const body = text.trim();
    if (body === '' || send.loading) return;
    void send.mutate(
      { body },
      { invalidate: ['/vendor/chat'], onSuccess: () => setText('') },
    );
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    // Enter sends; Shift+Enter is a new line — the convention every chat uses.
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      submit();
    }
  };

  const canPageBack = !exhausted && (latest.data?.length ?? 0) >= PAGE;

  return (
    <section className="ven-chat__pane" aria-label={thread.title}>
      <header className="ven-chat__panehead">
        <strong>{thread.kind === 'channel' ? `# ${thread.title}` : thread.title}</strong>
        <span className="ven-dim">
          {thread.kind === 'channel' ? 'Everyone in the store' : 'Direct message'}
        </span>
      </header>

      <div className="ven-chat__messages" ref={scroller}>
        {canPageBack ? (
          <div className="ven-chat__older">
            <Btn size="sm" variant="ghost" disabled={loadingOlder} onClick={() => void loadOlder()}>
              {loadingOlder ? 'Loading…' : 'Earlier messages'}
            </Btn>
            {olderError ? <span className="ven-field__error">{olderError}</span> : null}
          </div>
        ) : null}

        {latest.error && latest.data === null ? (
          <EndpointError
            path={path}
            message={latest.error.friendlyMessage}
            status={latest.error.status}
            onRetry={latest.refetch}
          />
        ) : messages.length === 0 && latest.hasLoadedOnce ? (
          <EmptyState
            tight
            title="No messages yet"
            body={thread.kind === 'channel' ? 'Say hello to the floor.' : `Start the conversation with ${thread.title}.`}
            icon={<IconChat />}
          />
        ) : (
          messages.map((message, index) => {
            const previous = messages[index - 1];
            const grouped =
              previous !== undefined &&
              previous.from.id === message.from.id &&
              new Date(message.at).getTime() - new Date(previous.at).getTime() < 5 * 60_000;
            const mine = message.mine || message.from.id === me;
            return (
              <div
                key={message.id}
                className="ven-msg"
                data-mine={mine ? 'true' : undefined}
                data-grouped={grouped ? 'true' : undefined}
              >
                {grouped ? null : (
                  <span className="ven-msg__meta">
                    {mine ? 'You' : message.from.name || 'Colleague'} ·{' '}
                    <time dateTime={message.at} title={formatDate(message.at, 'full')}>
                      {formatDate(message.at, 'short')}
                    </time>
                  </span>
                )}
                <p className="ven-msg__body">{message.body}</p>
              </div>
            );
          })
        )}
      </div>

      <div className="ven-chat__compose">
        {send.error ? <WriteFailure message={send.error.friendlyMessage} /> : null}
        <div className="ven-chat__composerow">
          <label className="ven-sr" htmlFor={`compose-${thread.thread}`}>
            Message
          </label>
          <textarea
            id={`compose-${thread.thread}`}
            className="ven-textarea ven-chat__input"
            rows={2}
            maxLength={1000}
            value={text}
            placeholder={`Message ${thread.kind === 'channel' ? 'the store' : thread.title}`}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={onKeyDown}
          />
          <Btn variant="primary" disabled={text.trim() === '' || send.loading} onClick={submit}>
            <IconSend />
            {send.loading ? 'Sending…' : 'Send'}
          </Btn>
        </div>
      </div>
    </section>
  );
}

/* ================================================================== */
/* Start a direct message                                              */
/* ================================================================== */

function DirectoryPicker({
  open,
  me,
  onClose,
  onPick,
}: {
  open: boolean;
  me: string | null;
  onClose: () => void;
  onPick: (member: TeamMember) => void;
}) {
  const directory = useVendorQuery<TeamMember[]>('/vendor/team/directory', undefined, {
    enabled: open,
  });
  const people = (directory.data ?? []).filter((member) => member.id !== me);

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title="New message"
      subtitle="Everyone who works in this store."
      width="min(460px, 96vw)"
    >
      {directory.error && directory.data === null ? (
        <EndpointError
          path="/vendor/team/directory"
          message={directory.error.friendlyMessage}
          status={directory.error.status}
          onRetry={directory.refetch}
        />
      ) : people.length === 0 && directory.hasLoadedOnce ? (
        <EmptyState tight title="Nobody else here yet" body="Add staff on the Staff screen." />
      ) : (
        <div className="ven-feed">
          {people.map((member) => (
            <button
              key={member.id}
              type="button"
              className="ven-feed__item ven-chat__person"
              onClick={() => onPick(member)}
            >
              <span>
                <strong>{member.name}</strong>
                <br />
                <span className="ven-feed__meta">
                  {memberRole(member)}
                  {member.shiftLabel ? ` · ${member.shiftLabel}` : ''}
                </span>
              </span>
              {member.onShift ? <Pill tone="good">On shift</Pill> : null}
            </button>
          ))}
        </div>
      )}
      {directory.loading && !directory.hasLoadedOnce ? (
        <p className="ven-dim">Loading the team…</p>
      ) : null}
    </Drawer>
  );
}
