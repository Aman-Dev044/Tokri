/**
 * SAMPLE DATA — not real, never presented as real.
 *
 * Backs `/admin/cod` (balances and deposits) when those endpoints cannot be
 * reached, always behind the amber banner. Written in each ENDPOINT's own
 * shape and passed through the same `fromApi…` adapters a live response goes
 * through — a fixture shaped like the screen is a second API nothing checks.
 *
 * Money is INTEGER PAISE.
 */

/* ------------------------------------------------------------------ */
/* Balances — GET /admin/cod/balances                                  */
/* ------------------------------------------------------------------ */

export interface ApiCodBalanceRow {
  partnerId: string;
  name: string | null;
  phone: string | null;
  /** COD cash the rider has collected and not handed back — owed to us. */
  cashInHandPaise: number;
  /** The rider's wallet balance. */
  balancePaise: number;
  /** Deposits the rider reported that nobody has verified yet. */
  pendingRemittancePaise: number;
  lifetimeCollectedPaise: number;
  lifetimeRemittedPaise: number;
}

export interface CodBalanceRow {
  partnerId: string;
  riderName: string;
  riderPhone: string | null;
  cashInHandPaise: number;
  walletPaise: number;
  pendingPaise: number;
  /** Cash in hand not already covered by a pending deposit. */
  unaccountedPaise: number;
  lifetimeCollectedPaise: number;
  lifetimeRemittedPaise: number;
  /**
   * The most a settle-from-wallet can take: it lowers both the wallet and
   * the cash in hand, and the API refuses one that either cannot cover.
   */
  settleablePaise: number;
}

const int = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : 0;

export function fromApiCodBalance(row: ApiCodBalanceRow): CodBalanceRow {
  const cash = int(row.cashInHandPaise);
  const wallet = int(row.balancePaise);
  const pending = int(row.pendingRemittancePaise);
  return {
    partnerId: row.partnerId,
    riderName: row.name ?? 'Unnamed rider',
    riderPhone: row.phone ?? null,
    cashInHandPaise: cash,
    walletPaise: wallet,
    pendingPaise: pending,
    unaccountedPaise: Math.max(0, cash - pending),
    lifetimeCollectedPaise: int(row.lifetimeCollectedPaise),
    lifetimeRemittedPaise: int(row.lifetimeRemittedPaise),
    settleablePaise: Math.max(0, Math.min(cash, wallet)),
  };
}

/** `POST /admin/cod/riders/:partnerId/settle`. */
export interface SettleBody {
  amountPaise: number;
  note: string;
}

export const SETTLE_MAX_PAISE = 10_000_000;

export const COD_BALANCES_FIXTURE: readonly ApiCodBalanceRow[] = [
  {
    partnerId: 'dp_01',
    name: 'Ravi Kumar',
    phone: '9845012345',
    cashInHandPaise: 8_42_000,
    balancePaise: 3_10_000,
    pendingRemittancePaise: 5_00_000,
    lifetimeCollectedPaise: 1_12_40_000,
    lifetimeRemittedPaise: 1_03_98_000,
  },
  {
    partnerId: 'dp_03',
    name: 'Suresh Gowda',
    phone: '9731100221',
    cashInHandPaise: 4_15_500,
    balancePaise: 6_20_000,
    pendingRemittancePaise: 0,
    lifetimeCollectedPaise: 64_80_000,
    lifetimeRemittedPaise: 60_64_500,
  },
  {
    partnerId: 'dp_02',
    name: 'Imran Shaikh',
    phone: '9900112233',
    cashInHandPaise: 1_98_000,
    balancePaise: 45_000,
    pendingRemittancePaise: 1_98_000,
    lifetimeCollectedPaise: 38_20_000,
    lifetimeRemittedPaise: 36_22_000,
  },
  {
    partnerId: 'dp_06',
    name: 'Kiran Naik',
    phone: '9448876655',
    cashInHandPaise: 62_000,
    balancePaise: 1_40_000,
    pendingRemittancePaise: 0,
    lifetimeCollectedPaise: 9_75_000,
    lifetimeRemittedPaise: 9_13_000,
  },
];

/* ------------------------------------------------------------------ */
/* Deposits — GET /admin/cod/remittances                               */
/* ------------------------------------------------------------------ */

export type RemittanceStatus = 'submitted' | 'verified' | 'rejected' | 'settled';
export type RemittanceMode = 'cash_deposit' | 'upi' | 'bank_transfer' | 'store_handover';

export interface ApiRemittanceRow {
  id: string;
  partnerId: string;
  amountPaise: number;
  mode: RemittanceMode;
  reference: string | null;
  vendorId: string | null;
  note: string | null;
  status: RemittanceStatus;
  submittedAt: string;
  processedAt: string | null;
  rejectionReason: string | null;
  rider?: { partnerId: string; name: string | null; phone: string | null };
}

export interface RemittanceRow {
  id: string;
  partnerId: string;
  riderName: string;
  riderPhone: string | null;
  amountPaise: number;
  mode: RemittanceMode;
  reference: string | null;
  vendorId: string | null;
  note: string | null;
  status: RemittanceStatus;
  submittedAt: string;
  processedAt: string | null;
  rejectionReason: string | null;
}

export function fromApiRemittance(row: ApiRemittanceRow): RemittanceRow {
  return {
    id: row.id,
    partnerId: row.partnerId,
    riderName: row.rider?.name ?? 'Unnamed rider',
    riderPhone: row.rider?.phone ?? null,
    amountPaise: int(row.amountPaise),
    mode: row.mode,
    reference: row.reference ?? null,
    vendorId: row.vendorId ?? null,
    note: row.note ?? null,
    status: row.status,
    submittedAt: row.submittedAt,
    processedAt: row.processedAt ?? null,
    rejectionReason: row.rejectionReason ?? null,
  };
}

export const REMITTANCE_STATUS_LABEL: Readonly<Record<RemittanceStatus, string>> = {
  submitted: 'Submitted',
  verified: 'Verified',
  rejected: 'Rejected',
  settled: 'Settled from wallet',
};

export const REMITTANCE_MODE_LABEL: Readonly<Record<RemittanceMode, string>> = {
  cash_deposit: 'Cash at the hub',
  upi: 'UPI',
  bank_transfer: 'Bank transfer',
  store_handover: 'Handed to a store',
};

/** `POST /admin/cod/remittances/:id/reject`. */
export interface RejectRemittanceBody {
  reason: string;
}

export const REASON_MIN = 4;
export const TEXT_MAX = 300;

export const COD_REMITTANCES_FIXTURE: readonly ApiRemittanceRow[] = [
  {
    id: 'rem_01',
    partnerId: 'dp_01',
    amountPaise: 5_00_000,
    mode: 'upi',
    reference: '434512998812',
    vendorId: null,
    note: null,
    status: 'submitted',
    submittedAt: '2026-12-16T09:05:00+05:30',
    processedAt: null,
    rejectionReason: null,
    rider: { partnerId: 'dp_01', name: 'Ravi Kumar', phone: '9845012345' },
  },
  {
    id: 'rem_02',
    partnerId: 'dp_02',
    amountPaise: 1_98_000,
    mode: 'cash_deposit',
    reference: null,
    vendorId: null,
    note: 'Dropped at the Koramangala hub',
    status: 'submitted',
    submittedAt: '2026-12-15T20:30:00+05:30',
    processedAt: null,
    rejectionReason: null,
    rider: { partnerId: 'dp_02', name: 'Imran Shaikh', phone: '9900112233' },
  },
  {
    id: 'rem_03',
    partnerId: 'dp_03',
    amountPaise: 3_20_000,
    mode: 'bank_transfer',
    reference: 'NEFT-SBIN-88120',
    vendorId: null,
    note: null,
    status: 'verified',
    submittedAt: '2026-12-14T11:10:00+05:30',
    processedAt: '2026-12-14T15:42:00+05:30',
    rejectionReason: null,
    rider: { partnerId: 'dp_03', name: 'Suresh Gowda', phone: '9731100221' },
  },
  {
    id: 'rem_04',
    partnerId: 'dp_06',
    amountPaise: 75_000,
    mode: 'upi',
    reference: '991204556',
    vendorId: null,
    note: null,
    status: 'rejected',
    submittedAt: '2026-12-13T19:00:00+05:30',
    processedAt: '2026-12-14T10:00:00+05:30',
    rejectionReason: 'No credit with that reference in the collection account.',
    rider: { partnerId: 'dp_06', name: 'Kiran Naik', phone: '9448876655' },
  },
];
