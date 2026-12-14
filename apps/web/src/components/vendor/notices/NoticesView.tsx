'use client';

/**
 * The notice board and the store's SOPs.
 *
 * Everyone reads and likes; `staff.manage` posts, edits, pins and deletes. A
 * new NOTICE notifies every employee (the API does that); an SOP does not.
 *
 * ── BUILT-IN SOPs ───────────────────────────────────────────────────────────
 * Until the store writes an SOP of its own, `GET /vendor/notices?kind=sop`
 * returns five platform-written ones with `builtIn: true` and ids like
 * `default-sop-1`. They are not documents in the store's collection — a like,
 * an edit or a delete on one is a 404 — so they are drawn read-only. Writing
 * the first real SOP replaces the whole built-in set.
 *
 * Likes are not optimistic. The reply is the authoritative `{ liked,
 * likeCount }`, and the list is refetched behind it.
 */

import { useState } from 'react';
import { useVendorMutation, useVendorQuery } from '@/hooks';
import { useVendorSession } from '@/lib/vendor/session';
import type { NoticeCreate, NoticeUpdate, NoticeView, StoreNoticeKind } from '@/lib/vendor/types';
import { formatDate } from '../format';
import { IconHeart, IconNotice, IconPin, IconPlus } from '../icons';
import { ConfirmDialog, Drawer } from '../overlay';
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

interface Draft {
  title: string;
  body: string;
  pinned: boolean;
}

const EMPTY: Draft = { title: '', body: '', pinned: false };

export function NoticesView() {
  const session = useVendorSession();
  const manage = session.can('staff.manage');
  const [kind, setKind] = useState<StoreNoticeKind>('notice');

  const notices = useVendorQuery<NoticeView[]>('/vendor/notices', { kind });
  const create = useVendorMutation<NoticeCreate, NoticeView>('/vendor/notices', 'POST');
  const update = useVendorMutation<NoticeUpdate, NoticeView>('/vendor/notices/:id', 'PATCH');
  const remove = useVendorMutation<never, { deleted: true }>('/vendor/notices/:id', 'DELETE');
  const like = useVendorMutation<Record<string, never>, { liked: boolean; likeCount: number }>(
    '/vendor/notices/:id/like',
    'POST',
  );

  const [editing, setEditing] = useState<NoticeView | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [deleting, setDeleting] = useState<NoticeView | null>(null);

  const rows = notices.data ?? [];
  const usingBuiltIns = kind === 'sop' && rows.some((row) => row.builtIn);
  const noun = kind === 'notice' ? 'notice' : 'SOP';

  const openCreate = () => {
    setEditing(null);
    setDraft(EMPTY);
    create.reset();
    setDrawerOpen(true);
  };

  const openEdit = (notice: NoticeView) => {
    setEditing(notice);
    setDraft({ title: notice.title, body: notice.body, pinned: notice.pinned });
    update.reset();
    setDrawerOpen(true);
  };

  const save = () => {
    if (editing) {
      // Only what changed.
      const body: NoticeUpdate = {};
      if (draft.title.trim() !== editing.title) body.title = draft.title.trim();
      if (draft.body.trim() !== editing.body) body.body = draft.body.trim();
      if (draft.pinned !== editing.pinned) body.pinned = draft.pinned;
      if (Object.keys(body).length === 0) {
        setDrawerOpen(false);
        return;
      }
      void update.mutate(body, {
        params: { id: editing.id },
        invalidate: ['/vendor/notices'],
        onSuccess: () => setDrawerOpen(false),
      });
      return;
    }
    void create.mutate(
      {
        kind,
        title: draft.title.trim(),
        body: draft.body.trim(),
        ...(draft.pinned ? { pinned: true } : {}),
      },
      { invalidate: ['/vendor/notices'], onSuccess: () => setDrawerOpen(false) },
    );
  };

  const togglePin = (notice: NoticeView) => {
    void update.mutate(
      { pinned: !notice.pinned },
      { params: { id: notice.id }, invalidate: ['/vendor/notices'] },
    );
  };

  const draftValid = draft.title.trim().length >= 3 && draft.body.trim().length >= 1;
  const writeError = (editing ? update.error : create.error)?.friendlyMessage ?? null;
  const rowError = like.error ?? (drawerOpen ? null : update.error) ?? remove.error;

  return (
    <VenPage
      title="Notice board"
      description="What the whole team should know, and how this store does things."
      actions={
        manage ? (
          <Btn variant="primary" onClick={openCreate}>
            <IconPlus />
            New {noun}
          </Btn>
        ) : undefined
      }
    >
      <Segmented<StoreNoticeKind>
        label="Notices or SOPs"
        value={kind}
        options={[
          { value: 'notice', label: 'Notice board' },
          { value: 'sop', label: 'SOPs' },
        ]}
        onChange={setKind}
      />

      {usingBuiltIns ? (
        <p className="ven-note">
          These are the standard procedures every store starts with.
          {manage
            ? ' Write your own SOP and these step aside — the board then shows only yours.'
            : ' Your manager can replace them with the store’s own.'}
        </p>
      ) : null}

      {rowError ? <WriteFailure message={rowError.friendlyMessage} /> : null}

      <VenSection>
        {notices.error && notices.data === null ? (
          <EndpointError
            path="/vendor/notices"
            message={notices.error.friendlyMessage}
            status={notices.error.status}
            onRetry={notices.refetch}
          />
        ) : notices.loading && !notices.hasLoadedOnce ? (
          <div className="ven-notices" aria-busy="true" />
        ) : rows.length === 0 ? (
          <EmptyState
            title={kind === 'notice' ? 'The board is empty' : 'No SOPs yet'}
            body={
              manage
                ? `Post a ${noun} and everyone on staff sees it${kind === 'notice' ? ' — and gets a notification' : ''}.`
                : `When a manager posts a ${noun}, it appears here.`
            }
            icon={<IconNotice />}
            action={
              manage ? (
                <Btn variant="primary" onClick={openCreate}>
                  New {noun}
                </Btn>
              ) : undefined
            }
          />
        ) : (
          <div className="ven-notices">
            {rows.map((notice, index) => (
              <article
                key={notice.id}
                className="ven-notice"
                data-pinned={notice.pinned ? 'true' : undefined}
                style={{ ['--i' as string]: index }}
              >
                <header className="ven-notice__head">
                  <h3 className="ven-notice__title">{notice.title}</h3>
                  {notice.pinned ? (
                    <Pill tone="info">
                      <IconPin />
                      Pinned
                    </Pill>
                  ) : null}
                  {notice.builtIn ? <Pill>Standard</Pill> : null}
                </header>
                <p className="ven-notice__body">{notice.body}</p>
                <footer className="ven-notice__foot">
                  <span className="ven-dim">
                    {notice.author ? `${notice.author.name} · ` : ''}
                    {notice.createdAt ? (
                      <RelativeTime value={notice.createdAt} />
                    ) : (
                      'Built in'
                    )}
                    {notice.updatedAt &&
                    notice.createdAt &&
                    notice.updatedAt !== notice.createdAt
                      ? ` · edited ${formatDate(notice.updatedAt, 'day')}`
                      : ''}
                  </span>
                  <span className="ven-row">
                    {notice.builtIn ? null : (
                      <button
                        type="button"
                        className="ven-like"
                        aria-pressed={notice.likedByMe}
                        disabled={like.loading}
                        onClick={() =>
                          void like.mutate(
                            {},
                            { params: { id: notice.id }, invalidate: ['/vendor/notices'] },
                          )
                        }
                      >
                        <IconHeart />
                        <span className="ven-num">{notice.likeCount}</span>
                        <span className="ven-sr">
                          {notice.likedByMe ? 'Unlike' : 'Like'} this {noun}
                        </span>
                      </button>
                    )}
                    {manage && !notice.builtIn ? (
                      <>
                        <Btn size="sm" variant="ghost" onClick={() => togglePin(notice)}>
                          {notice.pinned ? 'Unpin' : 'Pin'}
                        </Btn>
                        <Btn size="sm" onClick={() => openEdit(notice)}>
                          Edit
                        </Btn>
                        <Btn size="sm" variant="danger" onClick={() => setDeleting(notice)}>
                          Delete
                        </Btn>
                      </>
                    ) : null}
                  </span>
                </footer>
              </article>
            ))}
          </div>
        )}
      </VenSection>

      {/* -------------------------------------------- editor ---- */}
      <Drawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title={editing ? `Edit ${noun}` : `New ${noun}`}
        subtitle={
          editing
            ? undefined
            : kind === 'notice'
              ? 'Everyone on staff gets a notification when you post.'
              : 'A step-by-step for how this store does something.'
        }
        width="min(620px, 96vw)"
        actions={
          <>
            <span style={{ flex: '1 1 auto' }} />
            <Btn onClick={() => setDrawerOpen(false)}>Cancel</Btn>
            <Btn
              variant="primary"
              disabled={!draftValid || create.loading || update.loading}
              onClick={save}
            >
              {create.loading || update.loading ? 'Saving…' : editing ? 'Save' : 'Post'}
            </Btn>
          </>
        }
      >
        <div className="ven-form">
          {writeError ? <WriteFailure message={writeError} /> : null}
          <Field
            label="Title"
            error={
              draft.title !== '' && draft.title.trim().length < 3
                ? 'At least three characters.'
                : undefined
            }
          >
            {(id) => (
              <input
                id={id}
                className="ven-input"
                value={draft.title}
                maxLength={120}
                onChange={(event) => setDraft({ ...draft, title: event.target.value })}
              />
            )}
          </Field>
          <Field label="Text" hint={`${draft.body.length}/4000`}>
            {(id) => (
              <textarea
                id={id}
                className="ven-textarea"
                rows={8}
                value={draft.body}
                maxLength={4000}
                onChange={(event) => setDraft({ ...draft, body: event.target.value })}
              />
            )}
          </Field>
          <label className="ven-switch">
            <input
              type="checkbox"
              checked={draft.pinned}
              onChange={(event) => setDraft({ ...draft, pinned: event.target.checked })}
            />
            <span>
              <strong>Pin to the top</strong>
            </span>
          </label>
        </div>
      </Drawer>

      <ConfirmDialog
        open={deleting !== null}
        title={`Delete “${deleting?.title ?? ''}”?`}
        body={`It disappears for everyone. This cannot be undone.`}
        confirmLabel="Delete"
        destructive
        loading={remove.loading}
        onCancel={() => setDeleting(null)}
        onConfirm={() => {
          if (!deleting) return;
          void remove.mutate(undefined, {
            params: { id: deleting.id },
            invalidate: ['/vendor/notices'],
            onSuccess: () => setDeleting(null),
          });
        }}
      />
    </VenPage>
  );
}
