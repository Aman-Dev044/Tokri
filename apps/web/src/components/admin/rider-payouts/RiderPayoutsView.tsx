'use client';

import { useMemo, useState } from 'react';

import {
  AdminPage,
  DataTable,
  DetailDrawer,
  FilterBar,
  KpiTile,
  Money,
  RelativeTime,
  StatusPill,
} from '@/components/admin';
import { useAdminMutation, useAdminQuery } from '@/hooks';
import { formatDate, formatPaise } from '@/lib/admin/format';

import { problemCode, writeErrorMessage } from '../_shared-pages/money';
import { useAdminRole } from '../_shared-pages/role';
import { SampleBanner } from '../_shared-pages/SampleBanner';
import styles from '../_shared-pages/pages.module.css';
import {
  cleanParams,
  pageCount,
  paginate,
  useSourcedList,
} from '../_shared-pages/useSourced';
import {
  fromApiWithdrawal,
  REASON_MIN,
  TEXT_MAX,
  UTR_PATTERN,
  WITHDRAWAL_STATUS_LABEL,
  WITHDRAWALS_FIXTURE,
  type ApiWithdrawalRow,
  type PayWithdrawalBody,
  type RejectWithdrawalBody,
  type WithdrawalRow,
} from './fixtures';

const ENDPOINT = '/admin/rider-payouts';
const LIMIT = 20;

/** Built from the label map so a new status cannot be added and forgotten. */
const STATUS_OPTIONS = [
  { label: 'All statuses', value: '' },
  ...Object.entries(WITHDRAWAL_STATUS_LABEL).map(([value, label]) => ({ label, value })),
];

interface Filters {
  status: string;
}

/** The queue is what an admin opens this page for, so it is the default. */
const DEFAULT_FILTERS: Filters = { status: 'requested' };

type Mode = 'view' | 'pay' | 'reject';

/** Copy for the refusals an operator can actually hit here. */
function payoutError(code: string | null, fallback: string): string {
  switch (code) {
    case 'WITHDRAWAL_NOT_OPEN':
      return 'This request is no longer open — someone else has already paid, rejected or the rider cancelled it. Nothing was changed.';
    default:
      return fallback;
  }
}

export function RiderPayoutsView() {
  const { isSuperAdmin } = useAdminRole();

  const [filters, setFilters] = useState<Filters>(DEFAULT_FILTERS);
  const [page, setPage] = useState(1);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>('view');
  const [utr, setUtr] = useState('');
  const [payNote, setPayNote] = useState('');
  const [reason, setReason] = useState('');

  const params = useMemo(
    () => cleanParams({ status: filters.status, page, limit: LIMIT }),
    [filters.status, page],
  );

  const {
    rows: apiRows,
    meta,
    loading,
    isSample,
    refetch,
  } = useSourcedList<ApiWithdrawalRow>(ENDPOINT, params, WITHDRAWALS_FIXTURE);

  const rows = useMemo(() => apiRows.map(fromApiWithdrawal), [apiRows]);

  // Live: the API filtered and paged. Sample: the fixture is everything, so
  // the same filter and page are applied here to keep the screen honest about
  // what the controls do.
  const sampleRows = useMemo(
    () => rows.filter((row) => filters.status === '' || row.status === filters.status),
    [rows, filters.status],
  );
  const visible = isSample ? paginate(sampleRows, page, LIMIT) : rows;
  const pages = isSample ? pageCount(sampleRows.length, LIMIT) : Math.max(1, meta.pages);
  const total = isSample ? sampleRows.length : meta.total;

  const pageAmount = useMemo(
    () => visible.reduce((sum, row) => sum + row.amountPaise, 0),
    [visible],
  );

  /* ── Detail: the FULL account number, from the audited endpoint ───── */

  // Deliberately `useAdminQuery` and not `useSourcedOne`: there is no fixture
  // for this view. An admin about to make a bank transfer must never be shown
  // a sample account number — a failed read shows the failure instead.
  const detail = useAdminQuery<ApiWithdrawalRow>(
    `${ENDPOINT}/${selectedId ?? '_'}`,
    undefined,
    { enabled: selectedId !== null },
  );
  const selected: WithdrawalRow | null =
    selectedId !== null && detail.data !== null && detail.data.id === selectedId
      ? fromApiWithdrawal(detail.data)
      : null;
  const listRow = rows.find((row) => row.id === selectedId) ?? null;
  const header = selected ?? listRow;

  const pay = useAdminMutation<PayWithdrawalBody, ApiWithdrawalRow>(`${ENDPOINT}/:id/pay`, 'POST');
  const reject = useAdminMutation<RejectWithdrawalBody, ApiWithdrawalRow>(
    `${ENDPOINT}/:id/reject`,
    'POST',
  );

  const utrOk = UTR_PATTERN.test(utr.trim());
  const noteOk = payNote.trim().length <= TEXT_MAX;
  const reasonOk = reason.trim().length >= REASON_MIN && reason.trim().length <= TEXT_MAX;

  function open(row: WithdrawalRow) {
    setSelectedId(row.id);
    setMode('view');
    setUtr('');
    setPayNote('');
    setReason('');
    pay.reset();
    reject.reset();
  }

  function close() {
    setSelectedId(null);
    setMode('view');
    pay.reset();
    reject.reset();
  }

  async function submitPay() {
    if (selectedId === null || !utrOk || !noteOk) return;
    const note = payNote.trim();
    const result = await pay.mutate(
      { utr: utr.trim(), ...(note === '' ? {} : { note }) },
      // No prefix invalidation: it would also re-fire the open detail query,
      // and every read of that endpoint is an audited reveal of the account
      // number. The list is refetched by hand below instead.
      { params: { id: selectedId }, invalidate: [] },
    );
    // A refusal keeps the drawer open with the API's reason in it.
    if (result === null) return;
    close();
    refetch();
  }

  async function submitReject() {
    if (selectedId === null || !reasonOk) return;
    const result = await reject.mutate(
      { reason: reason.trim() },
      { params: { id: selectedId }, invalidate: [] },
    );
    if (result === null) return;
    close();
    refetch();
  }

  const isOpen = header?.status === 'requested';
  const busy = pay.loading || reject.loading;

  return (
    <AdminPage
      title="Rider payouts"
      description="Riders asking for their wallet balance in their bank. Send the transfer first, then record it here with its UTR."
      breadcrumbs={[
        { label: 'Admin', href: '/admin' },
        { label: 'Rider payouts', href: '/admin/rider-payouts' },
      ]}
    >
      {isSample ? <SampleBanner endpoint={ENDPOINT} onRetry={refetch} /> : null}

      <div className={styles.kpiRow}>
        <KpiTile
          index={0}
          isFixture={isSample}
          label={filters.status === 'requested' ? 'Waiting to be paid' : 'Matching requests'}
          value={total}
          tone={filters.status === 'requested' && total > 0 ? 'warn' : 'neutral'}
          loading={loading}
        />
        <KpiTile
          index={1}
          isFixture={isSample}
          label="Amount on this page"
          value={pageAmount}
          unit="paise"
          deltaLabel={`across the ${visible.length} row${visible.length === 1 ? '' : 's'} shown`}
          loading={loading}
        />
      </div>

      <FilterBar
        filters={[{ key: 'status', label: 'Status', type: 'select', options: STATUS_OPTIONS }]}
        values={filters}
        onChange={(next) => {
          setFilters({ status: next.status ?? '' });
          setPage(1);
        }}
        onReset={() => {
          setFilters(DEFAULT_FILTERS);
          setPage(1);
        }}
      />

      <DataTable
        rowKey={(row: WithdrawalRow) => row.id}
        rows={visible}
        loading={loading}
        empty={
          filters.status === 'requested'
            ? 'No rider is waiting on a payout.'
            : 'No withdrawal matches that filter.'
        }
        onRowClick={open}
        page={page}
        pageCount={pages}
        total={total}
        onPageChange={setPage}
        columns={[
          {
            key: 'rider',
            header: 'Rider',
            render: (row: WithdrawalRow) => (
              <span className={styles.twoLine}>
                <span className={styles.strong}>{row.riderName}</span>
                <span className={`${styles.subtle} ${styles.mono}`}>{row.riderPhone ?? '—'}</span>
              </span>
            ),
          },
          {
            key: 'amount',
            header: 'Amount',
            align: 'right',
            width: '9rem',
            render: (row: WithdrawalRow) => (
              <span className={styles.strong}>
                <Money value={row.amountPaise} />
              </span>
            ),
          },
          {
            key: 'destination',
            header: 'Destination',
            render: (row: WithdrawalRow) => (
              <span className={styles.twoLine}>
                <span className={styles.mono}>{row.destinationLabel}</span>
                <span className={styles.subtle}>
                  {row.method === 'upi' ? 'UPI' : 'Bank'} · {row.accountHolderName}
                </span>
              </span>
            ),
          },
          {
            key: 'requested',
            header: 'Requested',
            width: '10rem',
            render: (row: WithdrawalRow) => <RelativeTime value={row.requestedAt} live={false} />,
          },
          {
            key: 'status',
            header: 'Status',
            width: '8rem',
            render: (row: WithdrawalRow) => <StatusPill status={row.status} kind="withdrawal" />,
          },
        ]}
      />

      <DetailDrawer
        open={selectedId !== null}
        onClose={close}
        title={
          header === null
            ? 'Withdrawal'
            : `${formatPaise(header.amountPaise)} to ${header.riderName}`
        }
        subtitle={
          header === null ? undefined : `Requested ${formatDate(header.requestedAt, 'full')}`
        }
        actions={
          selected === null || !isOpen ? (
            <button type="button" className={styles.btn} onClick={close}>
              Close
            </button>
          ) : mode === 'view' ? (
            <>
              <button
                type="button"
                className={`${styles.btn} ${styles.btnDanger}`}
                onClick={() => {
                  reject.reset();
                  setMode('reject');
                }}
              >
                Reject
              </button>
              <button
                type="button"
                className={`${styles.btn} ${styles.btnPrimary}`}
                onClick={() => {
                  pay.reset();
                  setMode('pay');
                }}
              >
                Mark paid
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className={styles.btn}
                disabled={busy}
                onClick={() => setMode('view')}
              >
                Back
              </button>
              {mode === 'pay' ? (
                <button
                  type="button"
                  className={`${styles.btn} ${styles.btnPrimary}`}
                  disabled={!utrOk || !noteOk || busy}
                  onClick={() => {
                    void submitPay();
                  }}
                >
                  {pay.loading ? 'Recording…' : 'Record as paid'}
                </button>
              ) : (
                <button
                  type="button"
                  className={`${styles.btn} ${styles.btnDanger}`}
                  disabled={!reasonOk || busy}
                  onClick={() => {
                    void submitReject();
                  }}
                >
                  {reject.loading ? 'Rejecting…' : 'Reject request'}
                </button>
              )}
            </>
          )
        }
      >
        {selected === null && detail.error === null ? (
          <p className={styles.muted}>Loading the full payout details…</p>
        ) : selected === null ? (
          <p className={styles.fieldError} role="alert">
            {detail.error?.friendlyMessage ?? 'This withdrawal could not be loaded.'}{' '}
            The account details are only ever shown from the live record, never from sample data.
          </p>
        ) : (
          <div className={styles.stack}>
            <dl className={styles.defList}>
              <dt className={styles.dt}>Status</dt>
              <dd className={styles.dd}>
                <StatusPill status={selected.status} kind="withdrawal" />
              </dd>

              <dt className={styles.dt}>Rider</dt>
              <dd className={styles.dd}>
                {selected.riderName}
                {selected.riderPhone === null ? null : (
                  <span className={`${styles.subtle} ${styles.mono}`}> · {selected.riderPhone}</span>
                )}
              </dd>

              <dt className={styles.dt}>Amount</dt>
              <dd className={`${styles.dd} ${styles.strong}`}>
                <Money value={selected.amountPaise} />
              </dd>

              <dt className={styles.dt}>Method</dt>
              <dd className={styles.dd}>{selected.method === 'upi' ? 'UPI' : 'Bank transfer'}</dd>

              <dt className={styles.dt}>Account holder</dt>
              <dd className={styles.dd}>{selected.accountHolderName}</dd>

              {selected.method === 'upi' ? (
                <>
                  <dt className={styles.dt}>UPI id</dt>
                  <dd className={`${styles.dd} ${styles.mono} ${styles.strong}`}>
                    {selected.upiId ?? '—'}
                  </dd>
                </>
              ) : (
                <>
                  <dt className={styles.dt}>Account number</dt>
                  <dd className={`${styles.dd} ${styles.mono} ${styles.strong}`}>
                    {selected.accountNumber ?? '—'}
                  </dd>
                  <dt className={styles.dt}>IFSC</dt>
                  <dd className={`${styles.dd} ${styles.mono} ${styles.strong}`}>
                    {selected.ifsc ?? '—'}
                  </dd>
                  <dt className={styles.dt}>Bank</dt>
                  <dd className={styles.dd}>{selected.bankName ?? '—'}</dd>
                </>
              )}

              <dt className={styles.dt}>Requested</dt>
              <dd className={`${styles.dd} ${styles.mono}`}>
                {formatDate(selected.requestedAt, 'full')}
              </dd>

              {selected.processedAt === null ? null : (
                <>
                  <dt className={styles.dt}>Processed</dt>
                  <dd className={`${styles.dd} ${styles.mono}`}>
                    {formatDate(selected.processedAt, 'full')}
                  </dd>
                </>
              )}
              {selected.utr === null ? null : (
                <>
                  <dt className={styles.dt}>UTR</dt>
                  <dd className={`${styles.dd} ${styles.mono}`}>{selected.utr}</dd>
                </>
              )}
              {selected.note === null ? null : (
                <>
                  <dt className={styles.dt}>Note</dt>
                  <dd className={styles.dd}>{selected.note}</dd>
                </>
              )}
              {selected.rejectionReason === null ? null : (
                <>
                  <dt className={styles.dt}>Rejection reason</dt>
                  <dd className={`${styles.dd} ${styles.crit}`}>{selected.rejectionReason}</dd>
                </>
              )}
            </dl>

            {selected.method === 'bank' ? (
              <p className={styles.fieldHint}>
                Opening this record wrote an audit entry: the full account number is only shown to
                the person making the transfer.
              </p>
            ) : null}

            {mode === 'pay' ? (
              <div className={styles.formGrid}>
                <p className={styles.readOnlyNote}>
                  Send {formatPaise(selected.amountPaise)} first, then record it here. This does not
                  move any money — it tells the rider the transfer has been made.
                  {isSuperAdmin ? null : ' Recording a payout is restricted to super-admins.'}
                </p>
                <div className={styles.field}>
                  <label className={styles.label} htmlFor="wdr-utr">
                    UTR / transaction reference
                  </label>
                  <input
                    id="wdr-utr"
                    className={`${styles.input} ${styles.inputNum} ${
                      utr !== '' && !utrOk ? styles.inputInvalid : ''
                    }`}
                    value={utr}
                    maxLength={40}
                    autoComplete="off"
                    aria-invalid={utr !== '' && !utrOk}
                    onChange={(event) => setUtr(event.target.value)}
                  />
                  {utr !== '' && !utrOk ? (
                    <span className={styles.fieldError}>
                      6 to 40 characters — letters, digits and dashes only.
                    </span>
                  ) : (
                    <span className={styles.fieldHint}>
                      The reference your bank or UPI app shows for the transfer.
                    </span>
                  )}
                </div>
                <div className={styles.field}>
                  <label className={styles.label} htmlFor="wdr-note">
                    Note<span className={styles.labelHint}> — optional</span>
                  </label>
                  <textarea
                    id="wdr-note"
                    className={styles.textarea}
                    rows={2}
                    maxLength={TEXT_MAX}
                    value={payNote}
                    onChange={(event) => setPayNote(event.target.value)}
                  />
                </div>
                {pay.error === null ? null : (
                  <p className={styles.fieldError} role="alert">
                    {payoutError(
                      problemCode(pay.error),
                      writeErrorMessage(
                        pay.error,
                        'Only a super-admin can record a payout as paid. Ask one to complete it — nothing was changed, and the request is still open.',
                      ),
                    )}
                  </p>
                )}
              </div>
            ) : null}

            {mode === 'reject' ? (
              <div className={styles.formGrid}>
                <p className={styles.readOnlyNote}>
                  The held {formatPaise(selected.amountPaise)} goes back to the rider&rsquo;s wallet,
                  and they see your reason word for word.
                </p>
                <div className={styles.field}>
                  <label className={styles.label} htmlFor="wdr-reason">
                    Reason
                    <span className={styles.labelHint}>
                      {' '}
                      — required, {REASON_MIN}–{TEXT_MAX} characters
                    </span>
                  </label>
                  <textarea
                    id="wdr-reason"
                    className={styles.textarea}
                    rows={3}
                    maxLength={TEXT_MAX}
                    value={reason}
                    onChange={(event) => setReason(event.target.value)}
                  />
                </div>
                {reject.error === null ? null : (
                  <p className={styles.fieldError} role="alert">
                    {payoutError(problemCode(reject.error), writeErrorMessage(reject.error))}
                  </p>
                )}
              </div>
            ) : null}
          </div>
        )}
      </DetailDrawer>
    </AdminPage>
  );
}
