'use client';

import { useMemo, useState } from 'react';

import {
  ConfirmDialog,
  DataTable,
  FilterBar,
  KpiTile,
  Money,
  RelativeTime,
  StatusPill,
} from '@/components/admin';
import { useAdminMutation } from '@/hooks';
import { formatPaise } from '@/lib/admin/format';

import { problemCode, writeErrorMessage } from '../_shared-pages/money';
import { SampleBanner } from '../_shared-pages/SampleBanner';
import styles from '../_shared-pages/pages.module.css';
import { cleanParams, pageCount, paginate, useSourcedList } from '../_shared-pages/useSourced';
import {
  COD_REMITTANCES_FIXTURE,
  fromApiRemittance,
  REASON_MIN,
  REMITTANCE_MODE_LABEL,
  REMITTANCE_STATUS_LABEL,
  TEXT_MAX,
  type ApiRemittanceRow,
  type RejectRemittanceBody,
  type RemittanceRow,
} from './fixtures';

const ENDPOINT = '/admin/cod/remittances';
const LIMIT = 20;

const STATUS_OPTIONS = [
  { label: 'All statuses', value: '' },
  ...Object.entries(REMITTANCE_STATUS_LABEL).map(([value, label]) => ({ label, value })),
];

interface Filters {
  status: string;
}

/** The deposits waiting on a check are the reason to open this tab. */
const DEFAULT_FILTERS: Filters = { status: 'submitted' };

function remittanceError(code: string | null, fallback: string): string {
  switch (code) {
    case 'REMITTANCE_NOT_OPEN':
      return 'This deposit has already been decided. Nothing was changed.';
    case 'REMITTANCE_EXCEEDS_CASH_IN_HAND':
      return 'The deposit is larger than the cash this rider is now recorded as holding — check it against their balance before verifying. Nothing was changed.';
    default:
      return fallback;
  }
}

export function CodDepositsTab() {
  const [filters, setFilters] = useState<Filters>(DEFAULT_FILTERS);
  const [page, setPage] = useState(1);

  const [verifying, setVerifying] = useState<RemittanceRow | null>(null);
  const [rejecting, setRejecting] = useState<RemittanceRow | null>(null);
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
  } = useSourcedList<ApiRemittanceRow>(ENDPOINT, params, COD_REMITTANCES_FIXTURE);

  const rows = useMemo(() => apiRows.map(fromApiRemittance), [apiRows]);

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

  // Both writes move the rider's cash-in-hand, so the balances tab is
  // refreshed along with this list.
  const verify = useAdminMutation<undefined, ApiRemittanceRow>(`${ENDPOINT}/:id/verify`, 'POST');
  const reject = useAdminMutation<RejectRemittanceBody, ApiRemittanceRow>(
    `${ENDPOINT}/:id/reject`,
    'POST',
  );

  const reasonOk = reason.trim().length >= REASON_MIN && reason.trim().length <= TEXT_MAX;

  async function runVerify() {
    if (verifying === null) return;
    const result = await verify.mutate(undefined, {
      params: { id: verifying.id },
      invalidate: ['/admin/cod'],
    });
    if (result === null) return;
    setVerifying(null);
    refetch();
  }

  async function runReject() {
    if (rejecting === null || !reasonOk) return;
    const result = await reject.mutate(
      { reason: reason.trim() },
      { params: { id: rejecting.id }, invalidate: ['/admin/cod'] },
    );
    if (result === null) return;
    setRejecting(null);
    refetch();
  }

  return (
    <>
      {isSample ? <SampleBanner endpoint={ENDPOINT} onRetry={refetch} /> : null}

      <div className={styles.kpiRow}>
        <KpiTile
          index={0}
          isFixture={isSample}
          label={filters.status === 'submitted' ? 'Waiting to be checked' : 'Matching deposits'}
          value={total}
          tone={filters.status === 'submitted' && total > 0 ? 'warn' : 'neutral'}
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
        rowKey={(row: RemittanceRow) => row.id}
        rows={visible}
        loading={loading}
        empty={
          filters.status === 'submitted'
            ? 'No deposit is waiting to be checked.'
            : 'No deposit matches that filter.'
        }
        page={page}
        pageCount={pages}
        total={total}
        onPageChange={setPage}
        columns={[
          {
            key: 'rider',
            header: 'Rider',
            render: (row: RemittanceRow) => (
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
            render: (row: RemittanceRow) => (
              <span className={styles.strong}>
                <Money value={row.amountPaise} />
              </span>
            ),
          },
          {
            key: 'mode',
            header: 'How',
            render: (row: RemittanceRow) => (
              <span className={styles.twoLine}>
                <span>{REMITTANCE_MODE_LABEL[row.mode] ?? row.mode}</span>
                <span className={`${styles.subtle} ${styles.mono}`}>
                  {row.reference ?? row.note ?? (row.vendorId === null ? '—' : `store ${row.vendorId}`)}
                </span>
              </span>
            ),
          },
          {
            key: 'submitted',
            header: 'Reported',
            width: '9rem',
            render: (row: RemittanceRow) => <RelativeTime value={row.submittedAt} live={false} />,
          },
          {
            key: 'status',
            header: 'Status',
            width: '10rem',
            render: (row: RemittanceRow) => (
              <span className={styles.twoLine}>
                <StatusPill status={row.status} kind="remittance" />
                {row.rejectionReason === null ? null : (
                  <span className={`${styles.subtle} ${styles.truncate}`} title={row.rejectionReason}>
                    {row.rejectionReason}
                  </span>
                )}
              </span>
            ),
          },
          {
            key: 'actions',
            header: '',
            align: 'right',
            width: '11rem',
            render: (row: RemittanceRow) =>
              row.status === 'submitted' && !isSample ? (
                <span className={styles.rowWrap}>
                  <button
                    type="button"
                    className={`${styles.btn} ${styles.btnSmall}`}
                    onClick={() => {
                      reject.reset();
                      setReason('');
                      setRejecting(row);
                    }}
                  >
                    Reject
                  </button>
                  <button
                    type="button"
                    className={`${styles.btn} ${styles.btnSmall} ${styles.btnPrimary}`}
                    onClick={() => {
                      verify.reset();
                      setVerifying(row);
                    }}
                  >
                    Verify
                  </button>
                </span>
              ) : null,
          },
        ]}
      />

      <ConfirmDialog
        open={verifying !== null}
        title="Verify this deposit?"
        confirmLabel="Verify"
        loading={verify.loading}
        onCancel={() => {
          verify.reset();
          setVerifying(null);
        }}
        onConfirm={() => {
          void runVerify();
        }}
        body={
          verifying === null ? (
            ''
          ) : (
            <>
              <p>
                Confirms {formatPaise(verifying.amountPaise)} from {verifying.riderName} has reached
                the platform ({REMITTANCE_MODE_LABEL[verifying.mode] ?? verifying.mode}
                {verifying.reference === null ? '' : `, ref ${verifying.reference}`}). Their cash in
                hand drops by that amount. Check the collection account or the hub cash first.
              </p>
              {verify.error === null ? null : (
                <p className="adm-dialog__error">
                  {remittanceError(problemCode(verify.error), writeErrorMessage(verify.error))}
                </p>
              )}
            </>
          )
        }
      />

      <ConfirmDialog
        open={rejecting !== null}
        title="Reject this deposit?"
        confirmLabel="Reject"
        destructive
        loading={reject.loading}
        confirmDisabled={!reasonOk}
        onCancel={() => {
          reject.reset();
          setRejecting(null);
        }}
        onConfirm={() => {
          void runReject();
        }}
        body={
          rejecting === null ? (
            ''
          ) : (
            <>
              <p>
                {rejecting.riderName} reported depositing {formatPaise(rejecting.amountPaise)}.
                Rejecting leaves their cash in hand unchanged, and they see your reason.
              </p>
              <label className="adm-field">
                <span className="adm-field__label">
                  Reason (required, {REASON_MIN}–{TEXT_MAX} characters)
                </span>
                <textarea
                  className="adm-input"
                  rows={3}
                  maxLength={TEXT_MAX}
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  placeholder="No credit with that reference in the collection account"
                  required
                />
              </label>
              {reject.error === null ? null : (
                <p className="adm-dialog__error">
                  {remittanceError(problemCode(reject.error), writeErrorMessage(reject.error))}
                </p>
              )}
            </>
          )
        }
      />
    </>
  );
}
