'use client';

/**
 * "Switch to delivery" — one account, two modes.
 *
 * `POST /auth/switch-role { role: 'delivery' }` answers exactly what
 * `POST /auth/login` does (`{ user, accessToken }`, plus a rotated refresh
 * cookie). The new session is adopted the way login adopts one — memory
 * only, through AuthProvider — and the rider app takes it from there.
 *
 * Only ever rendered when `GET /auth/me` lists `delivery` in `roles`; the
 * API refuses anyone else, and that refusal is shown in its own words.
 */

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useAuth, type LoginResponse } from '@/components/auth/AuthProvider';
import { api, ApiError } from '@/lib/api-client';
import { isDict } from '@/lib/shop/types';

function isLoginResponse(value: unknown): value is LoginResponse {
  return (
    isDict(value) &&
    typeof value['accessToken'] === 'string' &&
    isDict(value['user']) &&
    typeof value['user']['role'] === 'string'
  );
}

export function SwitchToDelivery({ label = 'Switch to delivery' }: { label?: string }) {
  const router = useRouter();
  const { adoptSession } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await api.post<unknown>('/auth/switch-role', { role: 'delivery' });
      if (!isLoginResponse(res)) throw new Error('Unexpected reply');
      adoptSession(res);
      router.push('/delivery');
    } catch (cause) {
      setError(
        cause instanceof ApiError
          ? cause.friendlyMessage
          : 'We could not switch you to delivery mode. Try again.',
      );
      setBusy(false);
    }
  };

  return (
    <div className="acct-switch">
      <button
        type="button"
        className="mnd-btn mnd-btn--solid mnd-btn--md acct-switch__btn"
        disabled={busy}
        aria-busy={busy || undefined}
        onClick={() => {
          void go();
        }}
      >
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
          <circle cx="6" cy="17" r="2.6" fill="none" stroke="currentColor" strokeWidth="1.8" />
          <circle cx="18" cy="17" r="2.6" fill="none" stroke="currentColor" strokeWidth="1.8" />
          <path
            d="M8.6 17h6.8l2-6.5h-4M13.4 10.5 11 6.5H8.5M6 17l2.5-6.5h3"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
        {busy ? 'Switching…' : label}
      </button>
      {error !== null ? (
        <p className="shop-notice shop-notice--error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
