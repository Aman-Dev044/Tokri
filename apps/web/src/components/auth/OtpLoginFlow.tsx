'use client';

/**
 * Sign in with a code instead of a password — two steps.
 *
 *   1. identifier (+ channel)   POST /auth/login/otp/request { identifier, channel? }
 *   2. 6-digit code              POST /auth/login/otp/verify  { requestId, otp }
 *
 * Step 2 answers EXACTLY what `POST /auth/login` does (and sets the refresh
 * cookie), so the session is adopted the same way — memory only, through
 * AuthProvider — and the caller redirects exactly as password sign-in does.
 *
 * ── NO ENUMERATION ─────────────────────────────────────────────────────────
 * The request answers the same for an unknown identifier, with `sentTo:
 * null`. This screen then says "if an account matches, a code is on its
 * way" — true either way — and never "no such account".
 *
 * devOtp: test servers only, in the same dashed "DEV ONLY" box as signup.
 */

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { AuthButton, AuthCheckbox, AuthField } from '@/components/auth/fields';
import { useAuth, type LoginResponse, type SessionUser } from '@/components/auth/AuthProvider';
import { api, ApiError } from '@/lib/api-client';
import { readProblemCode } from '@/lib/shop/types';

const OTP_LENGTH = 6;
const RESEND_COOLDOWN_SEC = 60;

interface RequestResponse {
  requestId: string;
  channel: 'sms' | 'email';
  sentTo: string | null;
  expiresInSec: number;
  devOtp?: string;
}

function normaliseIdentifier(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.includes('@')) return trimmed.toLowerCase();
  return trimmed.replace(/[\s-]/g, '').replace(/^\+91/, '');
}

function validateIdentifier(raw: string): string | undefined {
  const value = normaliseIdentifier(raw);
  if (!value) return 'Enter your email or mobile number.';
  if (value.includes('@')) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value)
      ? undefined
      : 'That email address does not look right.';
  }
  return /^[6-9]\d{9}$/.test(value)
    ? undefined
    : 'Enter a 10-digit mobile number, or use your email instead.';
}

function mmss(totalSeconds: number): string {
  const s = Math.max(0, Math.ceil(totalSeconds));
  return `${Math.floor(s / 60)}:${(s % 60).toString().padStart(2, '0')}`;
}

function attemptsRemaining(error: ApiError): number | null {
  const errors: unknown = error.problem.errors;
  if (typeof errors !== 'object' || errors === null) return null;
  const value = (errors as Record<string, unknown>)['attemptsRemaining'];
  return typeof value === 'number' ? value : null;
}

export function OtpLoginFlow({
  initialIdentifier,
  onSignedIn,
  onUsePassword,
}: {
  initialIdentifier: string;
  onSignedIn: (user: SessionUser) => void;
  onUsePassword: () => void;
}) {
  const { adoptSession } = useAuth();

  const [step, setStep] = useState<'request' | 'verify'>('request');
  const [identifier, setIdentifier] = useState(initialIdentifier);
  const [identifierError, setIdentifierError] = useState<string | undefined>(undefined);
  const [otherChannel, setOtherChannel] = useState(false);
  const [requesting, setRequesting] = useState(false);

  const [request, setRequest] = useState<RequestResponse | null>(null);
  const [otp, setOtp] = useState('');
  const [otpError, setOtpError] = useState<string | undefined>(undefined);
  const [dead, setDead] = useState(false);
  const [verifying, setVerifying] = useState(false);

  const [expiresAt, setExpiresAt] = useState<number | null>(null);
  const [resendAt, setResendAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [formError, setFormError] = useState<string | null>(null);

  const isEmail = normaliseIdentifier(identifier).includes('@');

  useEffect(() => {
    if (step !== 'verify') return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [step]);

  const requestCode = useCallback(async () => {
    const problem = validateIdentifier(identifier);
    setIdentifierError(problem);
    if (problem) return;

    setRequesting(true);
    setFormError(null);
    try {
      const value = normaliseIdentifier(identifier);
      const byEmail = value.includes('@');
      // Unticked: the API's own default (SMS for a mobile, email for an email).
      const channel = otherChannel ? (byEmail ? 'sms' : 'email') : undefined;
      const res = await api.post<RequestResponse>(
        '/auth/login/otp/request',
        { identifier: value, ...(channel ? { channel } : {}) },
        { anonymous: true },
      );
      setRequest(res);
      setOtp('');
      setOtpError(undefined);
      setDead(false);
      setExpiresAt(Date.now() + (res.expiresInSec ?? 300) * 1000);
      setResendAt(Date.now() + RESEND_COOLDOWN_SEC * 1000);
      setNow(Date.now());
      setStep('verify');
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 429) {
        setFormError('A code was sent a moment ago. Wait a minute before asking for another.');
      } else {
        setFormError(cause instanceof ApiError ? cause.friendlyMessage : 'Something went wrong.');
      }
    } finally {
      setRequesting(false);
    }
  }, [identifier, otherChannel]);

  const verify = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (request === null) return;
      if (otp.length !== OTP_LENGTH) {
        setOtpError(`Enter the ${OTP_LENGTH}-digit code.`);
        return;
      }
      setVerifying(true);
      setOtpError(undefined);
      setFormError(null);
      try {
        const res = await api.post<LoginResponse>(
          '/auth/login/otp/verify',
          { requestId: request.requestId, otp },
          { anonymous: true },
        );
        const user = adoptSession(res);
        onSignedIn(user);
      } catch (cause) {
        setOtp('');
        if (cause instanceof ApiError) {
          const code = readProblemCode(cause.problem);
          if (code === 'OTP_INCORRECT') {
            const left = attemptsRemaining(cause);
            if (left === 0) {
              setDead(true);
              setOtpError('No attempts left on this code. Request a new one.');
            } else {
              setOtpError(
                left === null
                  ? 'That code is not right.'
                  : `That code is not right. ${left} attempt${left === 1 ? '' : 's'} left.`,
              );
            }
          } else if (code === 'OTP_LOCKED') {
            setDead(true);
            setOtpError('Too many wrong codes. Request a new one.');
          } else if (cause.status === 401 || cause.status === 400) {
            setDead(true);
            setOtpError('That code has expired or is not valid. Request a new one.');
          } else {
            setFormError(cause.friendlyMessage);
          }
        } else {
          setFormError('Something went wrong. Try again in a moment.');
        }
      } finally {
        setVerifying(false);
      }
    },
    [request, otp, adoptSession, onSignedIn],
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

  if (step === 'request') {
    return (
      <form
        className="authform"
        onSubmit={(event) => {
          event.preventDefault();
          void requestCode();
        }}
        noValidate
      >
        <header className="authform__head">
          <h2 className="authform__title">Sign in with a code</h2>
          <p className="authform__sub">
            No password needed — we&rsquo;ll send a 6-digit code to the phone or email on your
            account.
          </p>
        </header>

        {alert}

        <AuthField
          label="Email or mobile number"
          name="identifier"
          type="text"
          inputMode="email"
          autoComplete="username"
          autoCapitalize="off"
          spellCheck={false}
          placeholder="you@example.com or 98765 43210"
          value={identifier}
          onChange={(e) => setIdentifier(e.target.value)}
          onBlur={() => {
            if (identifier.trim() !== '') setIdentifierError(validateIdentifier(identifier));
          }}
          error={identifierError}
          disabled={requesting}
          required
        />

        <AuthCheckbox
          label={
            isEmail
              ? 'Text the code to the phone on my account instead'
              : 'Send the code to the email on my account instead'
          }
          name="otherChannel"
          checked={otherChannel}
          onChange={(e) => setOtherChannel(e.target.checked)}
          disabled={requesting}
        />

        <AuthButton loading={requesting} loadingLabel="Sending your code">
          Send code
        </AuthButton>

        <p className="authform__foot">
          <button
            type="button"
            className="authform__resend"
            onClick={onUsePassword}
            style={{ fontSize: 'inherit' }}
          >
            Use your password instead
          </button>
        </p>
      </form>
    );
  }

  const secondsToExpiry = expiresAt === null ? 0 : (expiresAt - now) / 1000;
  const expired = secondsToExpiry <= 0;
  const secondsToResend = resendAt === null ? 0 : Math.max(0, (resendAt - now) / 1000);
  const canResend = secondsToResend <= 0 && !requesting;
  const sentBy = request?.channel === 'email' ? 'email' : 'SMS';

  return (
    <form className="authform" onSubmit={(e) => void verify(e)} noValidate>
      <header className="authform__head">
        <h2 className="authform__title">Enter the code</h2>
        <p className="authform__sub">
          {request?.sentTo ? (
            <>
              Sent by {sentBy} to <strong className="mono">{request.sentTo}</strong>.
            </>
          ) : (
            <>
              If an account matches <strong className="mono">{normaliseIdentifier(identifier)}</strong>,
              a code is on its way.
            </>
          )}{' '}
          <button
            type="button"
            className="authform__resend"
            onClick={() => {
              setStep('request');
              setFormError(null);
            }}
            style={{ fontSize: 'inherit', fontWeight: 600 }}
          >
            Change
          </button>
        </p>
      </header>

      {request?.devOtp ? (
        <p className="authform__devhint">
          <span className="authform__devhint-tag">Dev only</span>
          This never appears in production. Code: <code>{request.devOtp}</code>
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
        onChange={(e) => {
          setOtp(e.target.value.replace(/[^0-9]/g, '').slice(0, OTP_LENGTH));
          setOtpError(undefined);
        }}
        error={otpError}
        disabled={verifying || expired || dead}
        required
      />

      <p className="authform__meta">
        <span>
          {dead ? (
            <>Request a new code.</>
          ) : expired ? (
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
          disabled={!canResend}
          onClick={() => void requestCode()}
        >
          {requesting ? 'Sending…' : canResend ? 'Resend code' : `Resend in ${mmss(secondsToResend)}`}
        </button>
      </p>

      <AuthButton
        loading={verifying}
        loadingLabel="Signing you in"
        disabled={expired || dead || otp.length !== OTP_LENGTH}
      >
        Sign in
      </AuthButton>

      <p className="authform__foot">
        <button
          type="button"
          className="authform__resend"
          onClick={onUsePassword}
          style={{ fontSize: 'inherit' }}
        >
          Use your password instead
        </button>
      </p>
    </form>
  );
}
