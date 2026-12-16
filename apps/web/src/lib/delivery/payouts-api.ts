/**
 * Payouts and COD cash — the money that leaves the wallet, and the cash that
 * was never the rider's to keep.
 *
 * A third file beside `api.ts` and `wallet-api.ts` for the same reason the
 * second one exists: one feature, one module, and still the ONE shared
 * `api-client` underneath, so the token, the refresh cookie and the typed
 * `ApiError` are identical. The paths live in `DELIVERY_PATHS`.
 *
 * ── NOTHING HERE HOLDS AN ACCOUNT NUMBER ────────────────────────────────────
 * `savePayoutAccount` passes the typed bank account number straight into a
 * request body and keeps nothing. Every response is already MASKED
 * (`XXXXXXXXXX6789`), so not even the success path puts the whole number
 * back on screen — the same discipline `submitKyc` applies to Aadhaar.
 *
 * ── DEFENSIVE DEFAULTS LEAN THE SAFE WAY ────────────────────────────────────
 * A missing `canWithdraw` reads as `false`, a missing withdrawable amount as
 * 0, an unknown status as the one that promises nothing (`requested`,
 * `submitted`). A malformed payload makes the screen say "not yet"; it never
 * tells a rider money is on its way when this build cannot know that.
 */

import { ApiError, api } from '@/lib/api-client';
import {
  DELIVERY_PATHS,
  HISTORY_PAGE_SIZE,
  bag,
  bool,
  nullableStr,
  num,
  problemCode,
  str,
  unwrapList,
} from './api';
import type {
  CodSummary,
  PayoutAccount,
  PayoutAccountInput,
  PayoutMethod,
  Remittance,
  RemittanceInput,
  RemittanceMode,
  RemittanceStatus,
  Withdrawal,
  WithdrawalBlock,
  WithdrawalStatus,
  WithdrawalSummary,
} from './types';

/* ------------------------------------------------------------------ */
/* Validation — a mirror of `payouts.dto.ts`, checked before sending   */
/* ------------------------------------------------------------------ */

/** Indian bank IFSC: 4 letters, a zero, 6 alphanumerics. */
export const IFSC_RE = /^[A-Z]{4}0[A-Z0-9]{6}$/;
/** 9–18 digits, spaces already stripped. */
export const ACCOUNT_NUMBER_RE = /^\d{9,18}$/;
/** A VPA, lower-cased: `name@handle`. Loose on the handle, like the API. */
export const UPI_ID_RE = /^[a-z0-9._-]{2,256}@[a-z][a-z0-9.-]{1,64}$/;

/** The most one withdrawal request may ask for — `RequestWithdrawalDto`. */
export const MAX_WITHDRAWAL_PAISE = 5_000_000;

/**
 * Typed rupees → integer paise, or null.
 *
 * "250", "250.5", "250.50" and "1,250" all parse; anything with more than two
 * decimals, a sign or a letter does not. The result is rounded from the
 * string rather than from a float multiply, so "0.29" is 29 paise and not
 * 28.999…
 */
export function rupeesToPaise(input: string): number | null {
  const text = input.replace(/[,\s₹]/g, '');
  const match = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(text);
  if (match === null) return null;
  const whole = Number.parseInt(match[1] ?? '0', 10);
  const fraction = Number.parseInt((match[2] ?? '').padEnd(2, '0') || '0', 10);
  const paise = whole * 100 + fraction;
  return Number.isSafeInteger(paise) ? paise : null;
}

/* ------------------------------------------------------------------ */
/* Readers                                                             */
/* ------------------------------------------------------------------ */

const PAYOUT_METHODS: readonly PayoutMethod[] = ['bank', 'upi'];

const WITHDRAWAL_STATUSES: readonly WithdrawalStatus[] = [
  'requested',
  'paid',
  'rejected',
  'cancelled',
];

const WITHDRAWAL_BLOCKS: readonly WithdrawalBlock[] = [
  'KYC_NOT_VERIFIED',
  'RIDER_SUSPENDED',
  'PAYOUT_ACCOUNT_REQUIRED',
  'WITHDRAWAL_PENDING',
  'BELOW_MIN_WITHDRAWAL',
];

const REMITTANCE_MODES: readonly RemittanceMode[] = [
  'cash_deposit',
  'upi',
  'bank_transfer',
  'store_handover',
];

const REMITTANCE_STATUSES: readonly RemittanceStatus[] = [
  'submitted',
  'verified',
  'rejected',
  'settled',
];

function normaliseAccount(raw: unknown): PayoutAccount | null {
  const b = bag(raw);
  const method = PAYOUT_METHODS.find((value) => value === str(b['method']));
  // Without a method there is no telling which half of the record is real.
  if (method === undefined) return null;
  return {
    method,
    accountHolderName: str(b['accountHolderName']),
    accountNumberMasked: nullableStr(b['accountNumberMasked']),
    ifsc: nullableStr(b['ifsc']),
    bankName: nullableStr(b['bankName']),
    upiId: nullableStr(b['upiId']),
    updatedAt: nullableStr(b['updatedAt']),
  };
}

function normaliseWithdrawal(raw: unknown): Withdrawal | null {
  const b = bag(raw);
  const id = str(b['id']);
  if (id === '') return null;
  const destination = normaliseAccount(b['destination']);

  return {
    id,
    amountPaise: num(b['amountPaise'], 0),
    // `requested` promises nothing: it is the state in which money has not
    // moved. Any other default would be a claim about a transfer.
    status:
      WITHDRAWAL_STATUSES.find((value) => value === str(b['status'])) ?? 'requested',
    destination: destination ?? {
      method: 'bank',
      accountHolderName: '',
      accountNumberMasked: null,
      ifsc: null,
      bankName: null,
      upiId: null,
    },
    requestedAt: str(b['requestedAt']),
    processedAt: nullableStr(b['processedAt']),
    utr: nullableStr(b['utr']),
    note: nullableStr(b['note']),
    rejectionReason: nullableStr(b['rejectionReason']),
  };
}

function normaliseSummary(raw: unknown): WithdrawalSummary {
  const b = bag(raw);
  const blocked = str(b['blockedReason']);
  return {
    balancePaise: num(b['balancePaise'], 0),
    codCashInHandPaise: num(b['codCashInHandPaise'], 0),
    withdrawablePaise: num(b['withdrawablePaise'], 0),
    minWithdrawalPaise: num(b['minWithdrawalPaise'], 0),
    lifetimeWithdrawnPaise: num(b['lifetimeWithdrawnPaise'], 0),
    payoutAccount: normaliseAccount(b['payoutAccount']),
    pendingWithdrawal: normaliseWithdrawal(b['pendingWithdrawal']),
    canWithdraw: bool(b['canWithdraw'], false),
    blockedReason: WITHDRAWAL_BLOCKS.find((value) => value === blocked) ?? null,
  };
}

function normaliseCod(raw: unknown): CodSummary {
  const b = bag(raw);
  return {
    cashInHandPaise: num(b['cashInHandPaise'], 0),
    pendingRemittancePaise: num(b['pendingRemittancePaise'], 0),
    remittablePaise: num(b['remittablePaise'], 0),
    lifetimeCollectedPaise: num(b['lifetimeCollectedPaise'], 0),
    lifetimeRemittedPaise: num(b['lifetimeRemittedPaise'], 0),
  };
}

function normaliseRemittance(raw: unknown): Remittance | null {
  const b = bag(raw);
  const id = str(b['id']);
  if (id === '') return null;
  return {
    id,
    amountPaise: num(b['amountPaise'], 0),
    mode: REMITTANCE_MODES.find((value) => value === str(b['mode'])) ?? 'cash_deposit',
    reference: nullableStr(b['reference']),
    vendorId: nullableStr(b['vendorId']),
    note: nullableStr(b['note']),
    // `submitted` is "waiting to be checked" — it claims nothing was accepted.
    status:
      REMITTANCE_STATUSES.find((value) => value === str(b['status'])) ?? 'submitted',
    submittedAt: str(b['submittedAt']),
    processedAt: nullableStr(b['processedAt']),
    rejectionReason: nullableStr(b['rejectionReason']),
  };
}

function rows<T>(raw: unknown, read: (row: unknown) => T | null): T[] {
  const out: T[] = [];
  for (const row of unwrapList(raw)) {
    const entry = read(row);
    if (entry !== null) out.push(entry);
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Payout account and withdrawals                                      */
/* ------------------------------------------------------------------ */

export async function fetchWithdrawalSummary(
  signal?: AbortSignal,
): Promise<WithdrawalSummary> {
  const raw = await api.get<unknown>(DELIVERY_PATHS.withdrawalSummary, { signal });
  return normaliseSummary(raw);
}

export async function fetchWithdrawals(signal?: AbortSignal): Promise<Withdrawal[]> {
  const raw = await api.get<unknown>(DELIVERY_PATHS.withdrawals, {
    query: { page: 1, limit: HISTORY_PAGE_SIZE },
    signal,
  });
  return rows(raw, normaliseWithdrawal);
}

/**
 * Replace the payout account.
 *
 * Exactly the fields the DTO whitelists for the chosen method — the API runs
 * `forbidNonWhitelisted`, and sending the other half would be refused. The
 * account number goes into the body and nowhere else.
 */
export async function savePayoutAccount(input: PayoutAccountInput): Promise<PayoutAccount> {
  const body =
    input.method === 'bank'
      ? {
          method: 'bank',
          accountHolderName: input.accountHolderName,
          accountNumber: input.accountNumber,
          ifsc: input.ifsc,
          ...(input.bankName === undefined ? {} : { bankName: input.bankName }),
        }
      : {
          method: 'upi',
          accountHolderName: input.accountHolderName,
          upiId: input.upiId,
        };
  const raw = await api.put<unknown>(DELIVERY_PATHS.payoutAccount, body);
  const account = normaliseAccount(raw);
  if (account === null) {
    throw new ApiError('Malformed payout account', 502, {
      detail: 'The server did not send the account back.',
    });
  }
  return account;
}

export async function requestWithdrawal(amountPaise: number): Promise<Withdrawal | null> {
  const raw = await api.post<unknown>(DELIVERY_PATHS.withdrawals, { amountPaise });
  return normaliseWithdrawal(raw);
}

export async function cancelWithdrawal(id: string): Promise<Withdrawal | null> {
  const raw = await api.post<unknown>(DELIVERY_PATHS.cancelWithdrawal(id));
  return normaliseWithdrawal(raw);
}

/* ------------------------------------------------------------------ */
/* COD cash                                                            */
/* ------------------------------------------------------------------ */

export async function fetchCodSummary(signal?: AbortSignal): Promise<CodSummary> {
  const raw = await api.get<unknown>(DELIVERY_PATHS.cod, { signal });
  return normaliseCod(raw);
}

export async function fetchRemittances(signal?: AbortSignal): Promise<Remittance[]> {
  const raw = await api.get<unknown>(DELIVERY_PATHS.codRemittances, {
    query: { page: 1, limit: HISTORY_PAGE_SIZE },
    signal,
  });
  return rows(raw, normaliseRemittance);
}

/** Only the fields the chosen mode takes — nothing empty is ever sent. */
export async function submitRemittance(input: RemittanceInput): Promise<Remittance | null> {
  const raw = await api.post<unknown>(DELIVERY_PATHS.codRemittances, {
    amountPaise: input.amountPaise,
    mode: input.mode,
    ...(input.reference === undefined || input.reference === ''
      ? {}
      : { reference: input.reference }),
    ...(input.vendorId === undefined ? {} : { vendorId: input.vendorId }),
    ...(input.note === undefined || input.note === '' ? {} : { note: input.note }),
  });
  return normaliseRemittance(raw);
}

/* ------------------------------------------------------------------ */
/* Refusals, as sentences                                              */
/* ------------------------------------------------------------------ */

/**
 * A rider-readable sentence for a refused payout or deposit.
 *
 * The API's own `detail` is used for every business refusal it names with a
 * code — those sentences are written for riders ("The smallest withdrawal is
 * ₹100.00."). This matters most for 403s: `friendlyMessage` turns every 403
 * into "You do not have access to this", which is wrong for a rider whose
 * only problem is unfinished verification.
 */
export function payoutProblem(cause: unknown, fallback: string): string {
  if (!(cause instanceof ApiError)) return fallback;
  if (cause.isNetworkError) {
    return 'Could not reach the server. Check your connection — nothing has moved.';
  }
  const code = problemCode(cause);
  if (code !== '' && cause.status < 500) {
    return cause.problem.detail ?? fallback;
  }
  const fields = Object.values(cause.fieldErrors);
  if (cause.status === 400 && fields.length > 0) return fields.join(' ');
  return cause.friendlyMessage;
}
