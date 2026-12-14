'use client';

/**
 * "Request access elevation" — both halves.
 *
 *   · <MyAccessRequests/>   an employee asks for permissions they do not hold
 *                           and watches the answer. Staff only: the owner
 *                           already holds everything and gets a 403.
 *   · <AccessRequestQueue/> someone with `staff.manage` grants or declines.
 *
 * Approving is NOT a shortcut around the staff rules. The API routes it
 * through the same service as editing the employee by hand, so a manager still
 * cannot grant a permission they do not hold, and nobody approves their own.
 * The queue greys out a request that asks for more than the approver holds —
 * the server would refuse it anyway, and a button that can only 403 is worse
 * than one that says why.
 */

import { useMemo, useState } from 'react';
import { useVendorMutation, useVendorQuery } from '@/hooks';
import { ACCESS_STATUS_TONE } from '@/lib/vendor/floor';
import { ALL_STORE_PERMISSIONS, useVendorSession } from '@/lib/vendor/session';
import { PERMISSION_LABEL } from '@/lib/vendor/staff';
import type {
  AccessRequestCreate,
  AccessRequestView,
  DecideNote,
  Paged,
  StorePermission,
} from '@/lib/vendor/types';
import { humanise } from '../format';
import { ConfirmDialog } from '../overlay';
import { VenSection } from '../Page';
import { Btn, EmptyState, EndpointError, Field, Pill, RelativeTime, WriteFailure } from '../primitives';
import { VenTable, type Column } from '../table';

const label = (permission: StorePermission) => PERMISSION_LABEL[permission]?.label ?? permission;

/* ================================================================== */
/* The employee's side                                                 */
/* ================================================================== */

export function MyAccessRequests() {
  const session = useVendorSession();
  const mine = useVendorQuery<Paged<AccessRequestView>>('/vendor/access-requests', {
    scope: 'mine',
    limit: 20,
  });
  const create = useVendorMutation<AccessRequestCreate, AccessRequestView>(
    '/vendor/access-requests',
    'POST',
  );

  const [picked, setPicked] = useState<StorePermission[]>([]);
  const [reason, setReason] = useState('');
  const [sent, setSent] = useState(false);

  const missing = useMemo(
    () => ALL_STORE_PERMISSIONS.filter((permission) => !session.can(permission)),
    [session],
  );

  const rows = mine.data?.data ?? [];
  const pendingCount = rows.filter((row) => row.status === 'pending').length;
  const valid = picked.length > 0 && reason.trim().length >= 3;

  const submit = () => {
    setSent(false);
    void create.mutate(
      { permissions: picked, reason: reason.trim() },
      {
        invalidate: ['/vendor/access-requests'],
        onSuccess: () => {
          setPicked([]);
          setReason('');
          setSent(true);
        },
      },
    );
  };

  return (
    <VenSection
      title="Your access"
      description="Need to do something your role does not allow? Ask for it here — a manager or the owner decides. At most three requests can wait at once."
    >
      <div className="ven-cols-2">
        <div className="ven-panel ven-panel--pad ven-form">
          {missing.length === 0 ? (
            <p className="ven-dim">You already hold every permission the store has.</p>
          ) : (
            <>
              <fieldset className="ven-fieldset">
                <legend className="ven-field__label">What do you need?</legend>
                <div className="ven-permgrid">
                  {missing.map((permission) => {
                    const checked = picked.includes(permission);
                    return (
                      <label key={permission} className="ven-permgrid__item">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setPicked(
                              checked
                                ? picked.filter((value) => value !== permission)
                                : [...picked, permission],
                            )
                          }
                        />
                        <span>
                          <strong>{label(permission)}</strong>
                          <span className="ven-field__hint">
                            {PERMISSION_LABEL[permission]?.hint}
                          </span>
                        </span>
                      </label>
                    );
                  })}
                </div>
              </fieldset>
              <Field label="Why?" hint={`Shown to whoever decides. ${reason.length}/300`}>
                {(id) => (
                  <textarea
                    id={id}
                    className="ven-textarea"
                    value={reason}
                    maxLength={300}
                    placeholder="I cover the counter on Sundays and need to void wrong bills."
                    onChange={(event) => setReason(event.target.value)}
                  />
                )}
              </Field>
              {create.error ? <WriteFailure message={create.error.friendlyMessage} /> : null}
              {sent ? (
                <p className="ven-dim" role="status">
                  Sent. You will get a notification when it is decided.
                </p>
              ) : null}
              <div className="ven-row">
                <Btn
                  variant="primary"
                  disabled={!valid || create.loading || pendingCount >= 3}
                  title={pendingCount >= 3 ? 'Three requests are already waiting.' : undefined}
                  onClick={submit}
                >
                  {create.loading ? 'Sending…' : 'Request access'}
                </Btn>
              </div>
            </>
          )}
        </div>

        <div className="ven-stack">
          {mine.error && mine.data === null ? (
            <EndpointError
              path="/vendor/access-requests"
              message={mine.error.friendlyMessage}
              status={mine.error.status}
              onRetry={mine.refetch}
            />
          ) : rows.length === 0 && mine.hasLoadedOnce ? (
            <EmptyState tight title="No requests yet" body="What you ask for appears here with the answer." />
          ) : (
            <ul className="ven-reqlist">
              {rows.map((row) => (
                <li key={row.id} className="ven-reqlist__item">
                  <div className="ven-row">
                    <Pill tone={ACCESS_STATUS_TONE[row.status]}>{humanise(row.status)}</Pill>
                    <span className="ven-dim">
                      {row.createdAt ? <RelativeTime value={row.createdAt} /> : null}
                    </span>
                  </div>
                  <span className="ven-permchips">
                    {row.permissions.map((permission) => (
                      <span key={permission} className="ven-permchip">
                        {label(permission)}
                      </span>
                    ))}
                  </span>
                  <p className="ven-reqlist__reason">{row.reason}</p>
                  {row.decisionNote ? (
                    <p className="ven-dim">Reply: “{row.decisionNote}”</p>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </VenSection>
  );
}

/* ================================================================== */
/* The manager's side                                                  */
/* ================================================================== */

export function AccessRequestQueue() {
  const session = useVendorSession();
  const queue = useVendorQuery<Paged<AccessRequestView>>('/vendor/access-requests', {
    scope: 'all',
    status: 'pending',
    limit: 50,
  });
  const approve = useVendorMutation<DecideNote, AccessRequestView>(
    '/vendor/access-requests/:id/approve',
    'PATCH',
  );
  const reject = useVendorMutation<DecideNote, AccessRequestView>(
    '/vendor/access-requests/:id/reject',
    'PATCH',
  );

  const [deciding, setDeciding] = useState<{ row: AccessRequestView; approve: boolean } | null>(
    null,
  );
  const [note, setNote] = useState('');

  const rows = queue.data?.data ?? [];

  /** A request for more than the approver holds — only someone above can grant it. */
  const beyondMe = (row: AccessRequestView) =>
    session.isOwner ? [] : row.permissions.filter((permission) => !session.can(permission));

  const columns: Column<AccessRequestView>[] = [
    {
      key: 'staff',
      header: 'Who',
      render: (row) => (
        <span>
          <strong>{row.staff.name}</strong>
          <br />
          <span className="ven-dim">
            {row.createdAt ? <RelativeTime value={row.createdAt} /> : null}
          </span>
        </span>
      ),
    },
    {
      key: 'permissions',
      header: 'Asks for',
      render: (row) => (
        <span className="ven-permchips">
          {row.permissions.map((permission) => (
            <span key={permission} className="ven-permchip">
              {label(permission)}
            </span>
          ))}
        </span>
      ),
    },
    { key: 'reason', header: 'Why', render: (row) => row.reason },
    {
      key: 'actions',
      header: 'Decide',
      align: 'right',
      render: (row) => {
        const beyond = beyondMe(row);
        const self = row.staff.id === session.userId;
        const locked = self
          ? 'Someone else has to decide your own request'
          : beyond.length > 0
            ? `Asks for access you do not hold (${beyond.join(', ')})`
            : null;
        return (
          <span className="ven-row" style={{ justifyContent: 'flex-end' }}>
            <Btn
              size="sm"
              variant="primary"
              disabled={locked !== null}
              title={locked ?? 'Grant these permissions'}
              onClick={() => {
                setNote('');
                setDeciding({ row, approve: true });
              }}
            >
              Approve
            </Btn>
            <Btn
              size="sm"
              variant="ghost"
              disabled={self}
              onClick={() => {
                setNote('');
                setDeciding({ row, approve: false });
              }}
            >
              Decline
            </Btn>
          </span>
        );
      },
    },
  ];

  const busy = approve.loading || reject.loading;
  const decideError = (deciding?.approve ? approve.error : reject.error)?.friendlyMessage ?? null;

  return (
    <VenSection
      title="Access requests"
      description={
        rows.length > 0
          ? `${rows.length} waiting. Approving moves the person to a Custom role with the extra permissions.`
          : 'When someone asks for more access, it waits here for you.'
      }
    >
      {queue.error && queue.data === null ? (
        <EndpointError
          path="/vendor/access-requests"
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
          skeletonRows={2}
          empty={<EmptyState tight title="Nothing waiting" body="No one has asked for more access." />}
        />
      )}

      <ConfirmDialog
        open={deciding !== null}
        title={
          deciding
            ? `${deciding.approve ? 'Approve' : 'Decline'} ${deciding.row.staff.name}'s request?`
            : ''
        }
        confirmLabel={deciding?.approve ? 'Approve' : 'Decline'}
        destructive={deciding?.approve === false}
        loading={busy}
        onCancel={() => setDeciding(null)}
        onConfirm={() => {
          if (!deciding) return;
          const mutation = deciding.approve ? approve : reject;
          void mutation.mutate(note.trim() ? { note: note.trim() } : {}, {
            params: { id: deciding.row.id },
            invalidate: ['/vendor/access-requests', '/vendor/staff'],
            onSuccess: () => setDeciding(null),
          });
        }}
        body={
          deciding ? (
            <div className="ven-form">
              <p>
                {deciding.approve
                  ? `${deciding.row.staff.name} will be able to: ${deciding.row.permissions.map(label).join(', ')}.`
                  : `${deciding.row.staff.name} keeps the access they have now.`}
              </p>
              <Field label="Note (optional)" hint="Shown to them with the answer.">
                {(id) => (
                  <input
                    id={id}
                    className="ven-input"
                    value={note}
                    maxLength={300}
                    onChange={(event) => setNote(event.target.value)}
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
