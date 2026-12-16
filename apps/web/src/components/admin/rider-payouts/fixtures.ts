/**
 * SAMPLE DATA — not real, never presented as real.
 *
 * Backs `/admin/rider-payouts` when that endpoint cannot be reached, always
 * behind the amber banner. The samples are written in the ENDPOINT's shape
 * (`ApiWithdrawalRow`) and pass through `fromApiWithdrawal` exactly like a
 * live response does, so a field the API renames breaks the live path and the
 * sample path together instead of the sample quietly papering over it.
 *
 * Every account number here is MASKED, as the list endpoint returns it. The
 * full number only ever comes from `GET /admin/rider-payouts/:id`, which is
 * audited, and that view has no fixture at all: nobody should be shown an
 * invented account number while they are about to send money to it.
 *
 * Money is INTEGER PAISE.
 */

export type WithdrawalStatus = 'requested' | 'paid' | 'rejected' | 'cancelled';
export type PayoutMethod = 'bank' | 'upi';

export interface ApiWithdrawalDestination {
  method: PayoutMethod;
  accountHolderName: string;
  /** `XXXXXXXXXX6789`; null for UPI. */
  accountNumberMasked: string | null;
  ifsc: string | null;
  bankName: string | null;
  upiId: string | null;
  /** The whole number — present ONLY on the audited detail endpoint. */
  accountNumber?: string | null;
}

export interface ApiRiderRef {
  partnerId: string;
  name: string | null;
  phone: string | null;
}

/** What `GET /admin/rider-payouts` and `GET /admin/rider-payouts/:id` return. */
export interface ApiWithdrawalRow {
  id: string;
  partnerId: string;
  amountPaise: number;
  status: WithdrawalStatus;
  destination: ApiWithdrawalDestination;
  requestedAt: string;
  processedAt: string | null;
  utr: string | null;
  note: string | null;
  rejectionReason: string | null;
  /** Admin lists only. */
  rider?: ApiRiderRef;
}

/** The row the screen renders. */
export interface WithdrawalRow {
  id: string;
  partnerId: string;
  riderName: string;
  riderPhone: string | null;
  amountPaise: number;
  status: WithdrawalStatus;
  method: PayoutMethod;
  accountHolderName: string;
  /** One line: `HDFC ···· 6789` or `ravi@okaxis`. Never the full number. */
  destinationLabel: string;
  ifsc: string | null;
  bankName: string | null;
  upiId: string | null;
  /** Detail view only — null on every list row. */
  accountNumber: string | null;
  requestedAt: string;
  processedAt: string | null;
  utr: string | null;
  note: string | null;
  rejectionReason: string | null;
}

function maskedTail(masked: string | null): string {
  if (masked === null || masked === '') return '····';
  return `···· ${masked.slice(-4)}`;
}

export function fromApiWithdrawal(row: ApiWithdrawalRow): WithdrawalRow {
  // `destination` and `rider` are read defensively: a list endpoint that
  // drops one of them should render an em dash, not take the page down.
  const destination: Partial<ApiWithdrawalDestination> = row.destination ?? {};
  const method: PayoutMethod = destination.method === 'upi' ? 'upi' : 'bank';
  const masked = destination.accountNumberMasked ?? null;
  const upiId = destination.upiId ?? null;

  return {
    id: row.id,
    partnerId: row.partnerId,
    riderName: row.rider?.name ?? 'Unnamed rider',
    riderPhone: row.rider?.phone ?? null,
    amountPaise: row.amountPaise,
    status: row.status,
    method,
    accountHolderName: destination.accountHolderName ?? '—',
    destinationLabel:
      method === 'upi'
        ? (upiId ?? 'UPI')
        : `${destination.bankName ?? destination.ifsc ?? 'Bank'} ${maskedTail(masked)}`,
    ifsc: destination.ifsc ?? null,
    bankName: destination.bankName ?? null,
    upiId,
    accountNumber: destination.accountNumber ?? null,
    requestedAt: row.requestedAt,
    processedAt: row.processedAt ?? null,
    utr: row.utr ?? null,
    note: row.note ?? null,
    rejectionReason: row.rejectionReason ?? null,
  };
}

export const WITHDRAWAL_STATUS_LABEL: Readonly<Record<WithdrawalStatus, string>> = {
  requested: 'Requested',
  paid: 'Paid',
  rejected: 'Rejected',
  cancelled: 'Cancelled',
};

/** `POST /admin/rider-payouts/:id/pay`. */
export interface PayWithdrawalBody {
  utr: string;
  note?: string;
}

/** `POST /admin/rider-payouts/:id/reject`. */
export interface RejectWithdrawalBody {
  reason: string;
}

/** The API's own rules, mirrored so the admin hears about them first. */
export const UTR_PATTERN = /^[A-Za-z0-9-]{6,40}$/;
export const REASON_MIN = 4;
export const TEXT_MAX = 300;

const bank = (
  holder: string,
  tail: string,
  bankName: string,
  ifsc: string,
): ApiWithdrawalDestination => ({
  method: 'bank',
  accountHolderName: holder,
  accountNumberMasked: `XXXXXXXX${tail}`,
  ifsc,
  bankName,
  upiId: null,
});

const upi = (holder: string, id: string): ApiWithdrawalDestination => ({
  method: 'upi',
  accountHolderName: holder,
  accountNumberMasked: null,
  ifsc: null,
  bankName: null,
  upiId: id,
});

/** The samples, in the endpoint's own shape — see `ApiWithdrawalRow`. */
export const WITHDRAWALS_FIXTURE: readonly ApiWithdrawalRow[] = [
  {
    id: 'wdr_01',
    partnerId: 'dp_01',
    amountPaise: 2_45_000,
    status: 'requested',
    destination: bank('Ravi Kumar', '6789', 'HDFC Bank', 'HDFC0001234'),
    requestedAt: '2026-12-16T08:12:00+05:30',
    processedAt: null,
    utr: null,
    note: null,
    rejectionReason: null,
    rider: { partnerId: 'dp_01', name: 'Ravi Kumar', phone: '9845012345' },
  },
  {
    id: 'wdr_02',
    partnerId: 'dp_02',
    amountPaise: 80_000,
    status: 'requested',
    destination: upi('Imran Shaikh', 'imran.s@okaxis'),
    requestedAt: '2026-12-15T21:40:00+05:30',
    processedAt: null,
    utr: null,
    note: null,
    rejectionReason: null,
    rider: { partnerId: 'dp_02', name: 'Imran Shaikh', phone: '9900112233' },
  },
  {
    id: 'wdr_03',
    partnerId: 'dp_03',
    amountPaise: 1_20_000,
    status: 'requested',
    destination: bank('Suresh Gowda', '0412', 'State Bank of India', 'SBIN0004567'),
    requestedAt: '2026-12-15T10:05:00+05:30',
    processedAt: null,
    utr: null,
    note: null,
    rejectionReason: null,
    rider: { partnerId: 'dp_03', name: 'Suresh Gowda', phone: '9731100221' },
  },
  {
    id: 'wdr_04',
    partnerId: 'dp_04',
    amountPaise: 3_10_000,
    status: 'paid',
    destination: bank('Anil Yadav', '3301', 'ICICI Bank', 'ICIC0000987'),
    requestedAt: '2026-12-12T09:30:00+05:30',
    processedAt: '2026-12-12T16:02:00+05:30',
    utr: 'ICIC1212A88310',
    note: 'Weekly cycle',
    rejectionReason: null,
    rider: { partnerId: 'dp_04', name: 'Anil Yadav', phone: '9886655443' },
  },
  {
    id: 'wdr_05',
    partnerId: 'dp_05',
    amountPaise: 50_000,
    status: 'rejected',
    destination: upi('Manoj P', 'manojp@ybl'),
    requestedAt: '2026-12-11T18:20:00+05:30',
    processedAt: '2026-12-12T11:00:00+05:30',
    utr: null,
    note: null,
    rejectionReason: 'UPI id does not match the KYC name.',
    rider: { partnerId: 'dp_05', name: 'Manoj P', phone: '9611234509' },
  },
  {
    id: 'wdr_06',
    partnerId: 'dp_01',
    amountPaise: 1_00_000,
    status: 'cancelled',
    destination: bank('Ravi Kumar', '6789', 'HDFC Bank', 'HDFC0001234'),
    requestedAt: '2026-12-09T07:45:00+05:30',
    processedAt: '2026-12-09T08:10:00+05:30',
    utr: null,
    note: null,
    rejectionReason: null,
    rider: { partnerId: 'dp_01', name: 'Ravi Kumar', phone: '9845012345' },
  },
];
