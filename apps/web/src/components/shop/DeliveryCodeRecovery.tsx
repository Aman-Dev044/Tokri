'use client';

/**
 * "Lost your delivery code? Get a new one."
 *
 * `POST /orders/:id/delivery-otp` → `{ deliveryOtp, sentBySms, sentTo }`.
 * Only a HASH of the checkout code is stored, so the old one cannot be shown
 * again — this issues a NEW 4-digit code (the old one stops working), shows
 * it here and texts it to the delivery phone when SMS is configured.
 *
 *   409 ORDER_CLOSED                the order was delivered or cancelled meanwhile
 *   429 DELIVERY_OTP_RESEND_LIMIT   five new codes on one order is the cap
 *   429 (throttle)                  three a ten minutes
 */

import Link from 'next/link';
import { useState } from 'react';
import { api, ApiError } from '@/lib/api-client';
import { isDict, readProblemCode } from '@/lib/shop/types';

interface NewCode {
  deliveryOtp: string;
  sentBySms: boolean;
  sentTo: string | null;
}

function readNewCode(value: unknown): NewCode | null {
  if (!isDict(value) || typeof value['deliveryOtp'] !== 'string') return null;
  return {
    deliveryOtp: value['deliveryOtp'],
    sentBySms: value['sentBySms'] === true,
    sentTo: typeof value['sentTo'] === 'string' && value['sentTo'] !== '' ? value['sentTo'] : null,
  };
}

function refusalCopy(error: ApiError): string {
  const code = readProblemCode(error.problem);
  const detail = typeof error.problem.detail === 'string' ? error.problem.detail : null;
  if (code === 'ORDER_CLOSED') {
    return 'This order is already closed, so it no longer needs a delivery code.';
  }
  if (code === 'DELIVERY_OTP_RESEND_LIMIT') {
    return detail ?? 'A new code has already been sent 5 times for this order. Contact support.';
  }
  if (error.status === 429) {
    return 'You asked for a new code a moment ago. Wait a few minutes and try again.';
  }
  return error.friendlyMessage;
}

export function DeliveryCodeRecovery({ orderId }: { orderId: string }) {
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState<NewCode | null>(null);
  const [refusal, setRefusal] = useState<{ message: string; support: boolean } | null>(null);

  const issue = async () => {
    setBusy(true);
    setRefusal(null);
    try {
      const next = readNewCode(
        await api.post<unknown>(`/orders/${encodeURIComponent(orderId)}/delivery-otp`),
      );
      if (next === null) throw new Error('Unexpected reply');
      setCode(next);
    } catch (cause) {
      setRefusal(
        cause instanceof ApiError
          ? {
              message: refusalCopy(cause),
              support: readProblemCode(cause.problem) === 'DELIVERY_OTP_RESEND_LIMIT',
            }
          : { message: 'We could not get a new code. Try again.', support: false },
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="shop-dcode">
      {code !== null ? (
        <div className="shop-dcode__card" role="status">
          <p className="shop-dcode__label">Your new delivery code</p>
          <p className="shop-dcode__value mono" aria-label={`Delivery code ${code.deliveryOtp.split('').join(' ')}`}>
            {code.deliveryOtp}
          </p>
          <p className="shop-dcode__note">
            Read it to the rider at your door. Your earlier code no longer works.
            {code.sentBySms ? (
              <>
                {' '}
                Also sent by SMS to <span className="mono">{code.sentTo ?? 'your delivery phone'}</span>.
              </>
            ) : null}
          </p>
        </div>
      ) : (
        <p className="shop-summary__note">
          The rider will ask for the 4-digit code from your order confirmation.
        </p>
      )}

      <button
        type="button"
        className="shop-linkish shop-dcode__action"
        disabled={busy}
        onClick={() => {
          void issue();
        }}
      >
        {busy
          ? 'Getting a new code…'
          : code === null
            ? 'Lost your delivery code? Get a new one'
            : 'Get another code'}
      </button>

      {refusal !== null ? (
        <p className="shop-cancel__refusal" role="alert">
          {refusal.message}
          {refusal.support ? (
            <>
              {' '}
              <Link href={`/help/tickets/new?orderId=${encodeURIComponent(orderId)}`}>
                Contact support
              </Link>
            </>
          ) : null}
        </p>
      ) : null}
    </div>
  );
}
