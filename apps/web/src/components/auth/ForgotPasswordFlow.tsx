'use client';

/**
 * Forgot password — two steps.
 *
 *   1. identifier            POST /auth/forgot-password/request-otp { identifier }
 *   2. code + new password   POST /auth/forgot-password/reset       { requestId, otp, newPassword }
 *
 * The code goes to the account's PHONE whichever identifier was typed, and
 * the server answers the same way whether or not an account exists — so
 * this screen never says "we sent it to +91 98…" or "no such account". It
 * says "if an account matches, a code is on its way", which is true either
 * way.
 *
 * A successful reset signs every device out (the server revokes the
 * refresh family), so the last step sends the user to /login rather than
 * pretending they are signed in.
 *
 * devOtp: present only outside production, and only for a real account.
 * Shown in the same dashed "DEV ONLY" box as signup.
 */

import Link from 'next/link';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { AuthField, AuthButton } from '@/components/auth/fields';
import { api, ApiError } from '@/lib/api-client';

const OTP_LENGTH = 6;
const MAX_ATTEMPTS = 3;
const RESEND_COOLDOWN_SEC = 60;

type Step = 'identifier' | 'reset' | 'done';

interface RequestOtpResponse {
  requestId: string;
  expiresInSec: number;
  devOtp?: string;
}

function normaliseIdentifier(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.includes('@')) return trimmed.toLowerCase();
  return trimmed.replace(/[\s-]/g, '').replace(/^\+91/, '');
}

function isValidIdentifier(raw: string): boolean {
  const value = normaliseIdentifier(raw);
  return value.includes('@')
    ? /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value)
    : /^\d{10}$/.test(value);
}

function mmss(totalSeconds: number): string {
  const s = Math.max(0, Math.ceil(totalSeconds));
  return `${Math.floor(s / 60)}:${(s % 60).toString().padStart(2, '0')}`;
}

export function ForgotPasswordFlow() {
  const [step, setStep] = useState<Step>('identifier');
  const [identifier, setIdentifier] = useState('');
  const [identifierError, setIdentifierError] = useState<string | undefined>(undefined);
  const [requesting, setRequesting] = useState(false);

  const [requestId, setRequestId] = useState<string | null>(null);
  const [devOtp, setDevOtp] = useState<string | null>(null);
  const [otp, setOtp] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<{ otp?: string; password?: string }>({});
  const [attemptsLeft, setAttemptsLeft] = useState(MAX_ATTEMPTS);
  const [submitting, setSubmitting] = useState(false);

  const [expiresAt, setExpiresAt] = useState<number | null>(null);
  const [resendAt, setResendAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (step !== 'reset') return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [step]);

  const requestCode = useCallback(
    async (isResend: boolean) => {
      if (!isValidIdentifier(identifier)) {
        setIdentifierError('Enter the email or 10-digit mobile number you sign in with.');
        return;
      }
      setIdentifierError(undefined);
      setRequesting(true);
      setFormError(null);
      try {
        const res = await api.post<RequestOtpResponse>(
          '/auth/forgot-password/request-otp',
          { identifier: normaliseIdentifier(identifier) },
          { anonymous: true },
        );
        setRequestId(res.requestId);
        setDevOtp(res.devOtp ?? null);
        setOtp('');
        setFieldErrors({});
        setAttemptsLeft(MAX_ATTEMPTS);
        setExpiresAt(Date.now() + res.expiresInSec * 1000);
        setResendAt(Date.now() + RESEND_COOLDOWN_SEC * 1000);
        setNow(Date.now());
        if (!isResend) setStep('reset');
      } catch (cause) {
        setFormError(cause instanceof ApiError ? cause.friendlyMessage : 'Something went wrong.');
      } finally {
        setRequesting(false);
      }
    },
    [identifier],
  );

  const onIdentifierSubmit = useCallback(
    (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      void requestCode(false);
    },
    [requestCode],
  );

  const onResetSubmit = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (requestId === null) return;
      const errors: typeof fieldErrors = {};
      if (otp.length !== OTP_LENGTH) errors.otp = `Enter the ${OTP_LENGTH}-digit code.`;
      if (password.length < 10) errors.password = 'Use at least 10 characters — length beats symbols.';
      setFieldErrors(errors);
      if (Object.keys(errors).length > 0) return;

      setSubmitting(true);
      setFormError(null);
      try {
        await api.post(
          '/auth/forgot-password/reset',
          { requestId, otp, newPassword: password },
          { anonymous: true },
        );
        setStep('done');
      } catch (cause) {
        setOtp('');
        if (cause instanceof ApiError && cause.status === 400) {
          const remaining = Math.max(0, attemptsLeft - 1);
          setAttemptsLeft(remaining);
          setFieldErrors({
            otp:
              remaining > 0
                ? `${cause.friendlyMessage} ${remaining} attempt${remaining === 1 ? '' : 's'} left.`
                : 'No attempts left on this code. Request a new one.',
          });
        } else {
          setFormError(cause instanceof ApiError ? cause.friendlyMessage : 'Something went wrong.');
        }
      } finally {
        setSubmitting(false);
      }
    },
    [requestId, otp, password, attemptsLeft],
  );

  const alert =
    formError !== null ? (
      <div className="authform__alert" role="alert">
        <span className="authform__alert-mark" aria-hidden="true">
          !
        </span>
        <span>{formError}</span>
      </div>
    ) : null;

  if (step === 'identifier') {
    return (
      <form className="authform" onSubmit={onIdentifierSubmit} noValidate>
        <header className="authform__head">
          <p className="auth-eyebrow">Password reset</p>
          <h1 className="authform__title">
            Locked out?
            <br />
            <span className="authform__title-accent">Let&rsquo;s fix that.</span>
          </h1>
          <p className="authform__sub">
            Enter the email or mobile number you sign in with. We&rsquo;ll text a code to the
            phone on the account.
          </p>
        </header>

        {alert}

        <AuthField
          label="Email or mobile number"
          name="identifier"
          autoComplete="username"
          autoCapitalize="off"
          spellCheck={false}
          placeholder="you@example.com or 98765 43210"
          value={identifier}
          onChange={(e) => setIdentifier(e.target.value)}
          error={identifierError}
          disabled={requesting}
          required
        />

        <AuthButton loading={requesting} loadingLabel="Sending your code">
          Send code
        </AuthButton>

        <p className="authform__foot">
          Remembered it? <Link href="/login">Sign in</Link>
        </p>
      </form>
    );
  }

  if (step === 'done') {
    return (
      <div className="authform">
        <header className="authform__head">
          <p className="auth-eyebrow">Password reset</p>
          <h1 className="authform__title">
            All set.
            <br />
            <span className="authform__title-accent">Sign in again.</span>
          </h1>
          <p className="authform__sub">
            Your password has changed and every device that was signed in has been signed out.
          </p>
        </header>
        <Link href="/login" className="authbtn">
          Sign in
        </Link>
      </div>
    );
  }

  const secondsToExpiry = expiresAt === null ? 0 : (expiresAt - now) / 1000;
  const expired = secondsToExpiry <= 0;
  const secondsToResend = resendAt === null ? 0 : Math.max(0, (resendAt - now) / 1000);
  const canResend = secondsToResend <= 0;

  return (
    <form className="authform" onSubmit={(e) => void onResetSubmit(e)} noValidate>
      <header className="authform__head">
        <p className="auth-eyebrow">Password reset</p>
        <h1 className="authform__title">
          Enter the code
          <br />
          <span className="authform__title-accent">and a new password.</span>
        </h1>
        <p className="authform__sub">
          If an account matches <strong className="mono">{normaliseIdentifier(identifier)}</strong>,
          a code is on its way to its phone.{' '}
          <button
            type="button"
            className="authform__resend"
            onClick={() => setStep('identifier')}
            style={{ fontSize: 'inherit', fontWeight: 600 }}
          >
            Change
          </button>
        </p>
      </header>

      {devOtp !== null ? (
        <p className="authform__devhint">
          <span className="authform__devhint-tag">Dev only</span>
          This never appears in production. Code: <code>{devOtp}</code>
        </p>
      ) : null}

      {alert}

      <AuthField
        label={`${OTP_LENGTH}-digit code`}
        name="otp"
        type="text"
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={OTP_LENGTH}
        mono
        placeholder="000000"
        value={otp}
        onChange={(e) => setOtp(e.target.value.replace(/[^0-9]/g, '').slice(0, OTP_LENGTH))}
        error={fieldErrors.otp}
        disabled={submitting || expired}
        required
      />

      <p className="authform__meta">
        <span>
          {expired ? (
            <>Code expired.</>
          ) : (
            <>
              Expires in <strong>{mmss(secondsToExpiry)}</strong>
            </>
          )}
        </span>
        <button
          type="button"
          className="authform__resend"
          disabled={!canResend || requesting}
          onClick={() => void requestCode(true)}
        >
          {canResend ? (requesting ? 'Sending…' : 'Resend code') : `Resend in ${mmss(secondsToResend)}`}
        </button>
      </p>

      <AuthField
        label="New password"
        name="password"
        type={showPassword ? 'text' : 'password'}
        autoComplete="new-password"
        placeholder="At least 10 characters"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        error={fieldErrors.password}
        disabled={submitting}
        required
        adornment={
          <button
            type="button"
            className="authform__peek"
            onClick={() => setShowPassword((s) => !s)}
            aria-pressed={showPassword}
            aria-label={showPassword ? 'Hide password' : 'Show password'}
          >
            {showPassword ? 'Hide' : 'Show'}
          </button>
        }
      />

      <AuthButton
        loading={submitting}
        loadingLabel="Saving your new password"
        disabled={expired || attemptsLeft <= 0}
      >
        Reset password
      </AuthButton>
    </form>
  );
}
