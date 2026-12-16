/**
 * Typed rupees in, integer paise out — and the API's machine code out of a
 * refusal.
 *
 * Money crosses the wire as INTEGER PAISE. An admin types rupees. The
 * conversion is done on the STRING, digit by digit, never as `rupees * 100`
 * on a float: `0.29 * 100` is `28.999999999999996`, and a payout that is a
 * paisa short is a reconciliation ticket.
 */

import type { ApiError } from '@/lib/api-client';

/**
 * `"1,250.5"` -> `125050`. Null when the text is not a rupee amount with at
 * most two decimals. Range checks are the caller's — they differ per form.
 */
export function rupeesToPaise(input: string): number | null {
  const text = input.replace(/[,\s₹]/g, '');
  const match = /^(\d{1,7})(?:\.(\d{1,2}))?$/.exec(text);
  if (match === null) return null;
  const rupees = Number(match[1]);
  const paise = Number((match[2] ?? '').padEnd(2, '0'));
  return rupees * 100 + paise;
}

/**
 * `125050` -> `"1250.50"`, `10000` -> `"100"`. The value to seed a rupee
 * `<input>` with — plain digits, no symbol, no grouping, so it round-trips
 * through `rupeesToPaise` unchanged. String arithmetic, for the reason above.
 */
export function paiseToRupeesInput(paise: number): string {
  if (!Number.isInteger(paise) || paise < 0) return '';
  const digits = String(paise).padStart(3, '0');
  const whole = digits.slice(0, -2).replace(/^0+(?=\d)/, '');
  const fraction = digits.slice(-2);
  return fraction === '00' ? whole : `${whole}.${fraction}`;
}

/**
 * The machine-readable `errors.code` the API puts on a business refusal
 * (`WITHDRAWAL_NOT_OPEN`, `INSUFFICIENT_WALLET_BALANCE`, …). `ProblemDetails`
 * types `errors` as field messages, so the code is read defensively.
 */
export function problemCode(error: ApiError | null | undefined): string | null {
  if (error === null || error === undefined) return null;
  const bag: unknown = error.problem.errors;
  if (typeof bag !== 'object' || bag === null) return null;
  const code = (bag as Record<string, unknown>)['code'];
  return typeof code === 'string' ? code : null;
}

/**
 * The sentence to show for a failed write. A 403 on a SUPER_ADMIN route gets
 * its own wording — "you do not have access" reads like a bug, when the truth
 * is that the action belongs to someone else.
 */
export function writeErrorMessage(
  error: ApiError,
  forbidden = 'Only a super-admin can do this. Ask one to complete it — nothing was changed.',
): string {
  if (error.status === 403) return forbidden;
  return error.problem.detail ?? error.friendlyMessage;
}
