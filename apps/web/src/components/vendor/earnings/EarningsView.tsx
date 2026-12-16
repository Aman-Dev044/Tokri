'use client';

/**
 * ★ EARNINGS — and the arithmetic, printed.
 *
 * A vendor opens this screen with one question: where did my money go. Three
 * tiles that happen to be related do not answer it. An equation does:
 *
 *     gross  −  commission  −  refunds  =  what you receive
 *
 * So that is literally what the top of the page is — the terms left to right,
 * the operators visible, every figure in the mono face so the digits line up
 * under each other and the subtraction can be checked by eye. If the numbers do
 * not add up on screen, the reader can see that they do not, which is the whole
 * point of showing the working. It sits inside a hero bento cell: this and the
 * dashboard are the two bento surfaces in the panel.
 *
 * ── FOUR ENDPOINTS, NOT ONE ─────────────────────────────────────────────────
 * This page used to expect a single fat `/vendor/earnings` payload carrying the
 * summary, the ledger, the settlements and the top products. It does not
 * exist. The API splits them, and rightly: the ledger and the settlements are
 * paginated lists that grow without bound, and welding them onto a summary
 * would make the one number a vendor opens this screen for wait on a thousand
 * ledger rows.
 *
 *     GET /vendor/earnings?from&to            → the summary
 *     GET /vendor/earnings/ledger?from&to     → paginated LedgerRow
 *     GET /vendor/settlements                 → paginated SettlementRow
 *     GET /vendor/settlements/:id             → one row + orders[] + adjustments[]
 *     GET /vendor/reports/sales?from&to&groupBy
 *     GET /vendor/reports/top-products?from&to&limit
 *
 * ── THE PERIOD SWITCHER IS CLIENT-SIDE ──────────────────────────────────────
 * There is no `?range=day`. Every windowed endpoint takes `from` and `to` as
 * ISO instants, so "Today / 7 days / 30 days" is arithmetic this page does —
 * see `lib/vendor/range.ts`.
 *
 * ── COMMISSION IS A SNAPSHOT ────────────────────────────────────────────────
 * The rate is copied onto each order when it is placed — an admin changing the
 * platform rate today does not retroactively re-price last week. The page says
 * so out loud, because "my commission changed and so did my old orders" is a
 * support ticket that writes itself otherwise. The API sends no single
 * `commissionPct` on this payload — there isn't one, because different orders
 * in the same window can carry different rates. The EFFECTIVE rate is derived
 * and labelled as such.
 *
 * ── A SETTLEMENT, OPENED ────────────────────────────────────────────────────
 * A settlement row is four totals. Clicking one opens a drawer with what made
 * them: every order in it (sale, commission, refund, net) and every ledger
 * row that belongs to no order — the adjustments. That is the answer to
 * "which orders is this payout for", which the totals alone cannot give.
 *
 * ── PAISE ───────────────────────────────────────────────────────────────────
 * Every figure here arrives as integer paise and is handed to `<Money/>`
 * untouched. Nothing on this page divides by 100.
 */

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { APP_NAME } from '@/config/brand';
import { useVendorQuery } from '@/hooks';
import {
  PERIOD_OPTIONS,
  PERIOD_WORD,
  groupByFor,
  windowFor,
  type PeriodKey,
} from '@/lib/vendor/range';
import type {
  EarningsSummary,
  LedgerEntryRow,
  Paged,
  SalesReport,
  SettlementAdjustmentLine,
  SettlementDetail,
  SettlementOrderLine,
  SettlementRow,
  TopProductsReport,
} from '@/lib/vendor/types';
import { AreaChart, RankedBars, type BarDatum } from '../charts';
import { formatCount, formatDate, formatPaise, formatPaiseCompact } from '../format';
import {
  IconAlert,
  IconBilling,
  IconEarnings,
  IconInbox,
  IconOrders,
  IconRefresh,
  IconStaff,
} from '../icons';
import { Drawer } from '../overlay';
import { VenPage, VenSection } from '../Page';
import {
  ChartPanel,
  EmptyState,
  EndpointError,
  KpiCell,
  Money,
  Pill,
  Segmented,
  SettlementStatusPill,
  SkelChart,
  SkelStat,
} from '../primitives';
import { type Column, VenTable } from '../table';

const LEDGER_LIMIT = 25;
const SETTLEMENT_LIMIT = 10;
const TOP_PRODUCTS_LIMIT = 8;

export function EarningsView() {
  const [period, setPeriod] = useState<PeriodKey>('week');

  // Recomputed only when the period changes, so a re-render does not move the
  // window by a few milliseconds and refire every query on the page.
  const range = useMemo(() => windowFor(period), [period]);
  const groupBy = groupByFor(period);

  const earnings = useVendorQuery<EarningsSummary>('/vendor/earnings', {
    from: range.from,
    to: range.to,
  });
  const sales = useVendorQuery<SalesReport>('/vendor/reports/sales', {
    from: range.from,
    to: range.to,
    groupBy,
  });
  const top = useVendorQuery<TopProductsReport>('/vendor/reports/top-products', {
    from: range.from,
    to: range.to,
    limit: TOP_PRODUCTS_LIMIT,
  });
  const ledger = useVendorQuery<Paged<LedgerEntryRow>>('/vendor/earnings/ledger', {
    from: range.from,
    to: range.to,
    limit: LEDGER_LIMIT,
  });
  // Settlements are NOT windowed by the period switcher: a payout for work done
  // last month is still the payout a vendor is waiting on today, and hiding it
  // behind a "7 days" filter is how "where is my money" becomes a phone call.
  const settlements = useVendorQuery<Paged<SettlementRow>>('/vendor/settlements', {
    limit: SETTLEMENT_LIMIT,
  });
  const [openSettlement, setOpenSettlement] = useState<SettlementRow | null>(null);

  const data = earnings.data;

  const salesRows: BarDatum[] = useMemo(
    () =>
      (sales.data?.buckets ?? []).map((bucket) => ({
        label: formatDate(bucket.periodStart, 'day'),
        value: bucket.gross,
        fullLabel: formatDate(bucket.periodStart, 'long'),
      })),
    [sales.data],
  );

  const topRows: BarDatum[] = useMemo(
    () =>
      (top.data?.products ?? []).map((product) => ({
        label: product.name,
        value: product.revenue,
      })),
    [top.data],
  );

  const fixturePaths = [
    earnings.isFixture ? '/vendor/earnings' : null,
    sales.isFixture ? '/vendor/reports/sales' : null,
    top.isFixture ? '/vendor/reports/top-products' : null,
    ledger.isFixture ? '/vendor/earnings/ledger' : null,
    settlements.isFixture ? '/vendor/settlements' : null,
  ].filter((value): value is string => value !== null);

  /**
   * The reconciliation check, run in the browser.
   *
   * If the API's own `net` does not equal gross − commission − refunds,
   * something is wrong on the server and the vendor deserves to be told rather
   * than shown a figure that quietly disagrees with the subtraction printed
   * above it.
   */
  const reconciles =
    data === null || data.net === data.gross - data.commission - data.refunds;

  /**
   * The EFFECTIVE commission rate, derived — not a field.
   *
   * There is no `commissionPct` on this payload and there should not be: each
   * order carries its own snapshot rate, so a window spanning a rate change has
   * no single percentage. This is the blended rate actually charged, and the
   * caption says so.
   */
  const effectivePct =
    data === null || data.gross === 0 ? null : (data.commission / data.gross) * 100;

  /** Average order value. A division the page does, because the API does not. */
  const averageOrderValue =
    data === null || data.orderCount === 0 ? 0 : Math.round(data.gross / data.orderCount);

  const loading = earnings.loading && !earnings.hasLoadedOnce;

  return (
    <VenPage
      title="Earnings"
      description={`What you sold, what ${APP_NAME} took, and what lands in your account.`}
      isFixture={fixturePaths.length > 0}
      fixturePaths={fixturePaths}
      actions={
        <Segmented label="Period" value={period} options={PERIOD_OPTIONS} onChange={setPeriod} />
      }
    >
      {/* ------------------------------------------- equation ---- */}
      <div className="ven-panel ven-panel--pad ven-panel--hero">
        {loading ? (
            <SkelStat />
          ) : earnings.error && data === null ? (
            <EndpointError
              path="/vendor/earnings"
              message={earnings.error.friendlyMessage}
              status={earnings.error.status}
              onRetry={earnings.refetch}
            />
          ) : data === null ? (
            <EmptyState
              title="No earnings data"
              body="Nothing has been recorded for this period."
              icon={<IconInbox />}
            />
          ) : (
            <>
              <div className="ven-eq">
                <div className="ven-eq__term">
                  <span className="ven-eq__label">Gross sales</span>
                  <span className="ven-eq__value">{formatPaise(data.gross)}</span>
                  <span className="ven-eq__note">
                    {data.orderCount} delivered {data.orderCount === 1 ? 'order' : 'orders'}{' '}
                    {PERIOD_WORD[period]}
                  </span>
                </div>

                <span className="ven-eq__op" aria-hidden="true">
                  −
                </span>

                <div className="ven-eq__term" data-role="minus">
                  <span className="ven-eq__label">{APP_NAME} commission</span>
                  <span className="ven-eq__value">{formatPaise(data.commission)}</span>
                  <span className="ven-eq__note">
                    {effectivePct === null
                      ? 'fixed on each order when it was placed'
                      : `${effectivePct.toFixed(1)}% effective — each order keeps the rate it was placed at`}
                  </span>
                </div>

                <span className="ven-eq__op" aria-hidden="true">
                  −
                </span>

                <div className="ven-eq__term" data-role="minus">
                  <span className="ven-eq__label">Refunds</span>
                  <span className="ven-eq__value">{formatPaise(data.refunds)}</span>
                  <span className="ven-eq__note">Cancellations and short orders</span>
                </div>

                <span className="ven-eq__op" aria-hidden="true">
                  =
                </span>

                <div className="ven-eq__term" data-role="net">
                  <span className="ven-eq__label">You receive</span>
                  <span className="ven-eq__value">{formatPaise(data.net)}</span>
                  <span className="ven-eq__note">
                    <Money value={data.payoutPending} /> still to be paid out
                    {data.lastSettlement === null
                      ? ' · nothing settled yet'
                      : ` · last settlement ${data.lastSettlement.status}`}
                  </span>
                </div>
              </div>

              {!reconciles ? (
                <p className="ven-field__error" role="alert" style={{ marginTop: 'var(--s-3)' }}>
                  These figures do not reconcile: gross − commission − refunds comes to{' '}
                  {formatPaise(data.gross - data.commission - data.refunds)}, but the server
                  reports {formatPaise(data.net)}. Do not act on this screen — report it.
                </p>
              ) : null}
            </>
          )}
      </div>

      {/* ----------------------------------------------- KPIs ---- */}
      <div className="ven-kpigrid">
        <KpiCell
          label="Gross sales"
          icon={<IconEarnings />}
          value={data?.gross ?? 0}
          format={formatPaiseCompact}
          tone="good"
          index={0}
          loading={loading}
        />
        <KpiCell
          label="Average order"
          icon={<IconBilling />}
          value={averageOrderValue}
          format={formatPaiseCompact}
          index={1}
          loading={loading}
        />
        <KpiCell
          label="Orders"
          icon={<IconOrders />}
          value={data?.orderCount ?? 0}
          format={formatCount}
          index={2}
          loading={loading}
        />
        <KpiCell
          label="Commission taken"
          icon={<IconStaff />}
          value={data?.commission ?? 0}
          format={formatPaiseCompact}
          tone="warn"
          index={3}
          loading={loading}
        />
        <KpiCell
          label="Awaiting payout"
          icon={<IconRefresh />}
          value={data?.payoutPending ?? 0}
          format={formatPaiseCompact}
          index={4}
          loading={loading}
        />
        <KpiCell
          label="Refunded"
          icon={<IconAlert />}
          value={data?.refunds ?? 0}
          format={formatPaiseCompact}
          tone="crit"
          index={5}
          loading={loading}
        />
      </div>

      {/* --------------------------------------------- charts ---- */}
      <div className="ven-chartgrid">
        <ChartPanel title="Sales" eyebrow={`Revenue ${PERIOD_WORD[period]}, by day`}>
          {sales.loading && !sales.hasLoadedOnce ? (
            <SkelChart />
          ) : sales.error && sales.data === null ? (
            <EndpointError
              path="/vendor/reports/sales"
              message={sales.error.friendlyMessage}
              status={sales.error.status}
              onRetry={sales.refetch}
            />
          ) : salesRows.length === 0 ? (
            <EmptyState
              title="Nothing delivered in this window"
              body="Revenue is counted on delivery, not on placement."
              icon={<IconInbox />}
              tight
            />
          ) : (
            <AreaChart
              data={salesRows}
              format={formatPaiseCompact}
              label={`Revenue ${PERIOD_WORD[period]}`}
            />
          )}
        </ChartPanel>

        <ChartPanel title="Top products" eyebrow="By revenue, not by units">
          {top.loading && !top.hasLoadedOnce ? (
            <SkelChart />
          ) : top.error && top.data === null ? (
            <EndpointError
              path="/vendor/reports/top-products"
              message={top.error.friendlyMessage}
              status={top.error.status}
              onRetry={top.refetch}
            />
          ) : topRows.length === 0 ? (
            <EmptyState title="Nothing sold yet" icon={<IconInbox />} tight />
          ) : (
            <RankedBars data={topRows} format={formatPaiseCompact} label="Top products by revenue" />
          )}
        </ChartPanel>
      </div>

      {/* --------------------------------------------- ledger ---- */}
      <VenSection
        title="Ledger"
        description="Every entry the server wrote. A commission is a negative amount against the sale it came from — the two lines belong to the same order."
      >
        {ledger.error && ledger.data === null ? (
          <EndpointError
            path="/vendor/earnings/ledger"
            message={ledger.error.friendlyMessage}
            status={ledger.error.status}
            onRetry={ledger.refetch}
          />
        ) : (
          <LedgerTable
            rows={ledger.data?.data ?? []}
            loading={ledger.loading && !ledger.hasLoadedOnce}
          />
        )}
      </VenSection>

      <VenSection
        title="Settlements"
        description={`A settlement is a window closed off and paid. Until it says paid, the money is still with ${APP_NAME}. Shown in full, whatever period is selected above.`}
      >
        {settlements.error && settlements.data === null ? (
          <EndpointError
            path="/vendor/settlements"
            message={settlements.error.friendlyMessage}
            status={settlements.error.status}
            onRetry={settlements.refetch}
          />
        ) : (
          <SettlementTable
            rows={settlements.data?.data ?? []}
            loading={settlements.loading && !settlements.hasLoadedOnce}
            onOpen={setOpenSettlement}
          />
        )}
      </VenSection>

      <SettlementDrawer row={openSettlement} onClose={() => setOpenSettlement(null)} />
    </VenPage>
  );
}

/* ================================================================== */
/* Tables                                                              */
/* ================================================================== */

function LedgerTable({ rows, loading }: { rows: LedgerEntryRow[]; loading: boolean }) {
  const columns: Column<LedgerEntryRow>[] = [
    {
      key: 'at',
      header: 'When',
      render: (row) => (row.at === null ? '—' : formatDate(row.at, 'short')),
    },
    {
      key: 'type',
      header: 'Type',
      render: (row) => <Pill tone={toneForLedger(row.type)}>{row.type}</Pill>,
    },
    {
      key: 'orderId',
      header: 'Order',
      numeric: true,
      // The ledger carries the order ID, not its number — linking by id is
      // truthful; printing a number the API never sent would not be.
      render: (row) =>
        row.orderId ? <Link href={`/vendor/orders/${row.orderId}`}>Open order</Link> : '—',
    },
    {
      key: 'amount',
      header: 'Amount',
      align: 'right',
      numeric: true,
      render: (row) => <Money value={row.amount} />,
    },
    {
      key: 'note',
      header: 'Note',
      render: (row) => row.note ?? '—',
    },
    {
      key: 'settlementId',
      header: 'Settled in',
      numeric: true,
      render: (row) => row.settlementId ?? 'not yet',
    },
  ];

  return (
    <VenTable
      columns={columns}
      rows={rows}
      loading={loading}
      rowKey={(row) => row.id}
      skeletonRows={6}
      empty={
        <EmptyState
          title="No ledger entries"
          body="Sales, commissions, refunds and payouts all land here."
          icon={<IconInbox />}
        />
      }
    />
  );
}

function toneForLedger(type: LedgerEntryRow['type']): 'good' | 'warn' | 'crit' | 'info' | 'neutral' {
  switch (type) {
    case 'sale':
      return 'good';
    case 'commission':
      return 'warn';
    case 'refund':
      return 'crit';
    case 'payout':
      return 'info';
    default:
      return 'neutral';
  }
}

function SettlementTable({
  rows,
  loading,
  onOpen,
}: {
  rows: SettlementRow[];
  loading: boolean;
  onOpen: (row: SettlementRow) => void;
}) {
  const columns: Column<SettlementRow>[] = [
    {
      key: 'period',
      header: 'Period',
      render: (row) => (
        <span className="ven-num">
          {row.periodStart === null ? '—' : formatDate(row.periodStart, 'day')} →{' '}
          {row.periodEnd === null ? '—' : formatDate(row.periodEnd, 'day')}
        </span>
      ),
    },
    {
      key: 'grossSales',
      header: 'Gross',
      align: 'right',
      numeric: true,
      render: (row) => <Money value={row.grossSales} />,
    },
    {
      key: 'totalCommission',
      header: 'Commission',
      align: 'right',
      numeric: true,
      render: (row) => <Money value={-row.totalCommission} />,
    },
    {
      key: 'refunds',
      header: 'Refunds',
      align: 'right',
      numeric: true,
      render: (row) => <Money value={-row.refunds} />,
    },
    {
      key: 'netPayable',
      header: 'Net payable',
      align: 'right',
      numeric: true,
      render: (row) => (
        <strong>
          <Money value={row.netPayable} />
        </strong>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (row) => (
        <span title={row.failureReason ?? undefined}>
          <SettlementStatusPill status={row.status} />
        </span>
      ),
    },
    {
      key: 'reference',
      header: 'Reference',
      numeric: true,
      render: (row) => row.reference ?? '—',
    },
  ];

  return (
    <VenTable
      columns={columns}
      rows={rows}
      loading={loading}
      rowKey={(row) => row.id}
      skeletonRows={4}
      onRowClick={onOpen}
      caption="Settlements — open one to see the orders in it"
      empty={
        <EmptyState
          title="No settlements yet"
          body="The first one closes at the end of the current cycle."
          icon={<IconInbox />}
        />
      }
    />
  );
}

/* ================================================================== */
/* One settlement, opened                                              */
/* ================================================================== */

const PAYMENT_WORD: Record<string, string> = {
  cod: 'Cash on delivery',
  online: 'Online',
};

/**
 * The drawer behind a settlement row: `GET /vendor/settlements/:id`.
 *
 * The header repeats the row's own totals — gross, commission, refunds, net
 * payable — so the breakdown underneath can be checked against them without
 * closing the drawer.
 */
function SettlementDrawer({ row, onClose }: { row: SettlementRow | null; onClose: () => void }) {
  const path = `/vendor/settlements/${row?.id ?? ''}`;
  const detail = useVendorQuery<SettlementDetail>(path, undefined, { enabled: row !== null });
  // A stale answer for the previously opened row is never shown under a new title.
  const data = detail.data !== null && detail.data.id === row?.id ? detail.data : null;
  const loading = row !== null && data === null && detail.error === null;

  const orderColumns: Column<SettlementOrderLine>[] = [
    {
      key: 'orderNo',
      header: 'Order',
      numeric: true,
      render: (line) => (
        <Link href={`/vendor/orders/${line.orderId}`}>{line.orderNo ?? 'Open order'}</Link>
      ),
    },
    {
      key: 'deliveredAt',
      header: 'Delivered',
      render: (line) => (line.deliveredAt === null ? '—' : formatDate(line.deliveredAt, 'short')),
    },
    {
      key: 'paymentMethod',
      header: 'Payment',
      render: (line) =>
        line.paymentMethod === null ? '—' : (PAYMENT_WORD[line.paymentMethod] ?? line.paymentMethod),
    },
    {
      key: 'salePaise',
      header: 'Sale',
      align: 'right',
      numeric: true,
      render: (line) => <Money value={line.salePaise} />,
    },
    {
      key: 'commissionPaise',
      header: 'Commission',
      align: 'right',
      numeric: true,
      render: (line) => <Money value={-line.commissionPaise} />,
    },
    {
      key: 'refundPaise',
      header: 'Refund',
      align: 'right',
      numeric: true,
      render: (line) => <Money value={-line.refundPaise} />,
    },
    {
      key: 'netPaise',
      header: 'Net',
      align: 'right',
      numeric: true,
      render: (line) => (
        <strong>
          <Money value={line.netPaise} />
        </strong>
      ),
    },
  ];

  const adjustmentColumns: Column<SettlementAdjustmentLine>[] = [
    {
      key: 'at',
      header: 'When',
      render: (line) => (line.at === null ? '—' : formatDate(line.at, 'short')),
    },
    {
      key: 'type',
      header: 'Type',
      render: (line) => <Pill tone={toneForLedger(line.type)}>{line.type}</Pill>,
    },
    {
      key: 'amount',
      header: 'Amount',
      align: 'right',
      numeric: true,
      render: (line) => <Money value={line.amount} />,
    },
    {
      key: 'note',
      header: 'Note',
      render: (line) => line.note ?? '—',
    },
  ];

  const header = data ?? row;

  return (
    <Drawer
      open={row !== null}
      onClose={onClose}
      title="Settlement"
      subtitle={
        header === null
          ? undefined
          : `${header.periodStart === null ? '—' : formatDate(header.periodStart, 'day')} → ${
              header.periodEnd === null ? '—' : formatDate(header.periodEnd, 'day')
            }`
      }
      width="min(860px, 96vw)"
    >
      {header === null ? null : (
        <div className="ven-stack">
          {detail.isFixture ? (
            <p className="ven-note">Sample data — the settlement service could not be reached.</p>
          ) : null}

          <div className="ven-panel ven-panel--pad">
            <dl className="ven-dl">
              <dt>Status</dt>
              <dd>
                <SettlementStatusPill status={header.status} />
                {header.failureReason ? (
                  <span className="ven-dim"> · {header.failureReason}</span>
                ) : null}
              </dd>
              <dt>Gross sales</dt>
              <dd>
                <Money value={header.grossSales} />
              </dd>
              <dt>Commission</dt>
              <dd>
                <Money value={-header.totalCommission} />
              </dd>
              <dt>Refunds</dt>
              <dd>
                <Money value={-header.refunds} />
              </dd>
              <dt>Net payable</dt>
              <dd>
                <strong>
                  <Money value={header.netPayable} />
                </strong>
              </dd>
              <dt>Orders</dt>
              <dd className="ven-num">{formatCount(header.orderCount)}</dd>
              {header.paidAt ? (
                <>
                  <dt>Paid</dt>
                  <dd>{formatDate(header.paidAt, 'long')}</dd>
                </>
              ) : null}
              {header.reference ? (
                <>
                  <dt>Reference</dt>
                  <dd className="ven-mono">{header.reference}</dd>
                </>
              ) : null}
            </dl>
          </div>

          {detail.error !== null && data === null ? (
            <EndpointError
              path={path}
              message={detail.error.friendlyMessage}
              status={detail.error.status}
              onRetry={detail.refetch}
            />
          ) : (
            <>
              <VenSection
                title="Orders in this settlement"
                description="What each order added and what was taken from it. Net is sale − commission − refund."
              >
                <VenTable
                  columns={orderColumns}
                  rows={data?.orders ?? []}
                  loading={loading}
                  rowKey={(line) => line.orderId}
                  skeletonRows={4}
                  empty={
                    <EmptyState
                      title="No orders in this settlement"
                      body="It is made up of adjustments only."
                      icon={<IconInbox />}
                      tight
                    />
                  }
                />
              </VenSection>

              {loading || (data !== null && data.adjustments.length > 0) ? (
                <VenSection
                  title="Adjustments"
                  description="Ledger entries in this settlement that belong to no single order."
                >
                  <VenTable
                    columns={adjustmentColumns}
                    rows={data?.adjustments ?? []}
                    loading={loading}
                    rowKey={(line) => line.id}
                    skeletonRows={2}
                  />
                </VenSection>
              ) : null}
            </>
          )}
        </div>
      )}
    </Drawer>
  );
}
