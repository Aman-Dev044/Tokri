import { createHmac, timingSafeEqual } from 'node:crypto';

/** Wrong codes a store may enter before the handover locks. */
export const MAX_PICKUP_CODE_ATTEMPTS = 5;
/** How long a locked handover stays locked. */
export const PICKUP_CODE_LOCK_MS = 15 * 60_000;

/**
 * ════════════════════════════════════════════════════════════════════════
 *  THE PICKUP CODE — what the rider shows the store at the counter
 * ════════════════════════════════════════════════════════════════════════
 *
 * Four digits, DERIVED rather than stored: an HMAC of the order and the
 * rider it is assigned to, under a server secret. So:
 *
 *   • nothing new is written at accept time, and orders already in
 *     flight when this shipped have a code too;
 *   • a reassignment to another rider changes the code — the first
 *     rider's code stops working the moment the order is not theirs;
 *   • nobody without the server secret can compute it, which is the whole
 *     point: the store is checking that the person at the counter is the
 *     rider the platform assigned.
 *
 * Four digits are enough because guessing is capped: five wrong entries
 * lock the handover for fifteen minutes.
 */
export function pickupCodeFor(
  secret: string,
  orderId: string,
  partnerId: string,
): string {
  const mac = createHmac('sha256', secret)
    .update(`pickup-code:v1:${orderId}:${partnerId}`)
    .digest();
  return (mac.readUInt32BE(0) % 10_000).toString().padStart(4, '0');
}

/** Constant-time comparison, so response timing says nothing about the code. */
export function pickupCodeMatches(expected: string, given: string): boolean {
  const a = Buffer.from(expected);
  const b = Buffer.from(given);
  return a.length === b.length && timingSafeEqual(a, b);
}
