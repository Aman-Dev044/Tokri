'use client';

import { useMemo, useState } from 'react';

import { ConfirmDialog, DataTable, FilterBar, KpiTile, Money } from '@/components/admin';
import { useAdminMutation } from '@/hooks';
import { formatPaise } from '@/lib/admin/format';

import { problemCode, rupeesToPaise, writeErrorMessage } from '../_shared-pages/money';
import { useAdminRole } from '../_shared-pages/role';
import { SampleBanner } from '../_shared-pages/SampleBanner';
import styles from '../_shared-pages/pages.module.css';
import { cleanParams, pageCount, paginate, useSourcedList } from '../_shared-pages/useSourced';
import {
  COD_BALANCES_FIXTURE,
  fromApiCodBalance,
  REASON_MIN,
  SETTLE_MAX_PAISE,
  TEXT_MAX,
  type ApiCodBalanceRow,
  type CodBalanceRow,
  type SettleBody,
} from './fixtures';

const ENDPOINT = '/admin/cod/balances';
const LIMIT = 20;

const CASH_OPTIONS = [
  { label: 'Holding any cash', value: '1' },
  { label: '₹1,000 or more', value: '100000' },
  { label: '₹5,000 or more', value: '500000' },
  { label: 'Every rider', value: '' },
];

interface Filters {
  minCash: string;
}

const DEFAULT_FILTERS: Filters = { minCash: '1' };

function settleError(code: string | null, fallback: string): string {
  switch (code) {
    // One code for both sides: the wallet OR the cash in hand moved below
    // the amount since this page loaded.
    case 'INSUFFICIENT_WALLET_BALANCE':
      return 'The rider’s wallet balance or cash in hand is now lower than that amount. Refresh and try a smaller one — nothing was changed.';
    default:
      return fallback;
  }
}

export function CodBalancesTab() {
  const { isSuperAdmin } = useAdminRole();

  const [filters, setFilters] = useState<Filters>(DEFAULT_FILTERS);
  const [page, setPage] = useState(1);

  const [settling, setSettling] = useState<CodBalanceRow | null>(null);
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');

  const params = useMemo(
    () => cleanParams({ minCashPaise: filters.minCash, page, limit: LIMIT }),
    [filters.minCash, page],
  );

  const {
    rows: apiRows,
    meta,
    loading,
    isSample,
    refetch,
  } = useSourcedList<ApiCodBalanceRow>(ENDPOINT, params, COD_BALANCES_FIXTURE);

  const rows = useMemo(() => apiRows.map(fromApiCodBalance), [apiRows]);

  const sampleRows = useMemo(() => {
    const min = Number.parseInt(filters.minCash, 10) || 0;
    return rows.filter((row) => row.cashInHandPaise >= min);
  }, [rows, filters.minCash]);
  const visible = isSample ? paginate(sampleRows, page, LIMIT) : rows;
  const pages = isSample ? pageCount(sampleRows.length, LIMIT) : Math.max(1, meta.pages);
  const total = isSample ? sampleRows.length : meta.total;

  const totals = useMemo(() => {
    let cash = 0;
    let pending = 0;
    for (const row of visible) {
      cash += row.cashInHandPaise;
      pending += row.pendingPaise;
    }
    return { cash, pending };
  }, [visible]);

  // Settling touches the wallet ledger AND the COD ledger, so both the
  // balances and the deposits list (a `settled` row appears) are refreshed.
  const settle = useAdminMutation<SettleBody, unknown>('/admin/cod/riders/:partnerId/settle', 'POST');

  const amountPaise = rupeesToPaise(amount);
  const ceiling = settling === null ? 0 : Math.min(settling.settleablePaise, SETTLE_MAX_PAISE);
  const amountOk = amountPaise !== null && amountPaise >= 1 && amountPaise <= ceiling;
  const noteOk = note.trim().length >= REASON_MIN && note.trim().length <= TEXT_MAX;

  function openSettle(row: CodBalanceRow) {
    settle.reset();
    setAmount('');
    setNote('');
    setSettling(row);
  }

  function closeSettle() {
    settle.reset();
    setSettling(null);
  }

  async function runSettle() {
    if (settling === null || amountPaise === null || !amountOk || !noteOk) return;
    const result = await settle.mutate(
      { amountPaise, note: note.trim() },
      { params: { partnerId: settling.partnerId }, invalidate: ['/admin/cod'] },
    );
    if (result === null) return;
    setSettling(null);
    refetch();
  }

  return (
    <>
      {isSample ? <SampleBanner endpoint={ENDPOINT} onRetry={refetch} /> : null}

      <div className={styles.kpiRow}>
        <KpiTile
          index={0}
          isFixture={isSample}
          label="Riders listed"
          value={total}
          loading={loading}
        />
        <KpiTile
          index={1}
          isFixture={isSample}
          label="Cash in hand (this page)"
          value={totals.cash}
          unit="paise"
          tone={totals.cash > 0 ? 'warn' : 'good'}
          deltaLabel="owed to the platform"
          loading={loading}
        />
        <KpiTile
          index={2}
          isFixture={isSample}
          label="Reported, not yet verified"
          value={totals.pending}
          unit="paise"
          deltaLabel="see the Deposits tab"
          loading={loading}
        />
      </div>

      <FilterBar
        filters={[{ key: 'minCash', label: 'Cash in hand', type: 'select', options: CASH_OPTIONS }]}
        values={filters}
        onChange={(next) => {
          setFilters({ minCash: next.minCash ?? '' });
          setPage(1);
        }}
        onReset={() => {
          setFilters(DEFAULT_FILTERS);
          setPage(1);
        }}
      />

      <DataTable
        rowKey={(row: CodBalanceRow) => row.partnerId}
        rows={visible}
        loading={loading}
        empty="No rider is holding cash at that level."
        page={page}
        pageCount={pages}
        total={total}
        onPageChange={setPage}
        columns={[
          {
            key: 'rider',
            header: 'Rider',
            render: (row: CodBalanceRow) => (
              <span className={styles.twoLine}>
                <span className={styles.strong}>{row.riderName}</span>
                <span className={`${styles.subtle} ${styles.mono}`}>{row.riderPhone ?? '—'}</span>
              </span>
            ),
          },
          {
            key: 'cash',
            header: 'Cash in hand',
            align: 'right',
            width: '10rem',
            render: (row: CodBalanceRow) => (
              <span className={styles.twoLine}>
                <span className={styles.strong}>
                  <Money value={row.cashInHandPaise} />
                </span>
                {row.pendingPaise > 0 ? (
                  <span className={styles.subtle}>
                    <Money value={row.unaccountedPaise} /> not yet reported
                  </span>
                ) : null}
              </span>
            ),
          },
          {
            key: 'pending',
            header: 'Reported deposits',
            align: 'right',
            width: '10rem',
            render: (row: CodBalanceRow) =>
              row.pendingPaise === 0 ? (
                <span className={styles.muted}>—</span>
              ) : (
                <span className={styles.warn}>
                  <Money value={row.pendingPaise} />
                </span>
              ),
          },
          {
            key: 'wallet',
            header: 'Wallet',
            align: 'right',
            width: '9rem',
            render: (row: CodBalanceRow) => <Money value={row.walletPaise} />,
          },
          {
            key: 'lifetime',
            header: 'Lifetime collected / remitted',
            align: 'right',
            width: '13rem',
            render: (row: CodBalanceRow) => (
              <span className={styles.subtle}>
                <Money value={row.lifetimeCollectedPaise} /> /{' '}
                <Money value={row.lifetimeRemittedPaise} />
              </span>
            ),
          },
          {
            key: 'actions',
            header: '',
            align: 'right',
            width: '11rem',
            render: (row: CodBalanceRow) => (
              <button
                type="button"
                className={`${styles.btn} ${styles.btnSmall}`}
                disabled={row.settleablePaise <= 0 || isSample}
                title={
                  row.settleablePaise <= 0
                    ? 'Needs both cash in hand and a wallet balance to settle against'
                    : undefined
                }
                onClick={() => openSettle(row)}
              >
                Settle from wallet
              </button>
            ),
          },
        ]}
      />

      <ConfirmDialog
        open={settling !== null}
        title={settling === null ? '' : `Settle ${settling.riderName}'s cash from their wallet?`}
        confirmLabel="Settle"
        destructive
        loading={settle.loading}
        confirmDisabled={!amountOk || !noteOk}
        onCancel={closeSettle}
        onConfirm={() => {
          void runSettle();
        }}
        body={
          settling === null ? (
            ''
          ) : (
            <>
              <p>
                Takes the amount out of the rider&rsquo;s wallet and lowers the cash they owe by the
                same amount, in one step. Use it when the rider would rather net their COD cash
                against earnings than deposit it.
              </p>
              <p className="adm-dim">
                Holding {formatPaise(settling.cashInHandPaise)} · wallet{' '}
                {formatPaise(settling.walletPaise)} · at most {formatPaise(ceiling)} can be settled.
              </p>
              {isSuperAdmin ? null : (
                <p className="adm-dim">
                  Settling is restricted to super-admins — the API will refuse it for this account.
                </p>
              )}
              <label className="adm-field">
                <span className="adm-field__label">Amount (₹)</span>
                <input
                  className="adm-input"
                  inputMode="decimal"
                  value={amount}
                  onChange={(event) => setAmount(event.target.value)}
                  placeholder="1500"
                  required
                />
              </label>
              {amount !== '' && !amountOk ? (
                <p className="adm-dim">
                  Enter rupees with at most two decimals, between ₹0.01 and {formatPaise(ceiling)}.
                </p>
              ) : null}
              <label className="adm-field">
                <span className="adm-field__label">
                  Note (required, {REASON_MIN}–{TEXT_MAX} characters)
                </span>
                <textarea
                  className="adm-input"
                  rows={2}
                  maxLength={TEXT_MAX}
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                  placeholder="Rider asked to net this week's COD against payouts"
                  required
                />
              </label>
              {settle.error === null ? null : (
                <p className="adm-dialog__error">
                  {settleError(
                    problemCode(settle.error),
                    writeErrorMessage(
                      settle.error,
                      'Only a super-admin can settle COD cash from a wallet. Ask one to do it — nothing was changed.',
                    ),
                  )}
                </p>
              )}
            </>
          )
        }
      />
    </>
  );
}
