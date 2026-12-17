'use client';

/**
 * The customer's account — `/account`.
 *
 *   profile photo   POST /auth/me/avatar/upload-url → PUT to S3 → PUT /auth/me/avatar
 *   password        POST /auth/me/password  → { changed, accessToken }
 *   deliver         "Become a Delivery Partner", or — once applied — where
 *                   the application stands, and "Switch to delivery" when
 *                   the partner is live.
 *
 * ── WHICH FIELD DECIDES "SWITCH TO DELIVERY" ───────────────────────────────
 * The button is shown only when `GET /auth/me` lists `delivery` in `roles`
 * (switch-role refuses anyone else) AND the partner is live — either
 * `riderApplication.canGoOnline` from /auth/me or the onboarding view's
 * `application.canSwitchToDelivery`. Both come from the same partner record;
 * reading either avoids a stale "pending" when one of the two answered first.
 */

import Link from 'next/link';
import { useCallback, useRef, useState, type FormEvent } from 'react';
import { useAuth } from '@/components/auth/AuthProvider';
import { AuthButton, AuthField } from '@/components/auth/fields';
import { APP_NAME } from '@/config/brand';
import { useShopQuery } from '@/hooks/useShopQuery';
import { api, ApiError } from '@/lib/api-client';
import {
  initialsOf,
  problemCode,
  problemDetail,
  readMe,
  readOnboarding,
  validationMessages,
  type Me,
  type OnboardingView,
} from '@/lib/shop/account';
import { formatDateTime } from '@/lib/shop/format';
import { PhotoUploadError, uploadPhoto } from '@/lib/shop/upload';
import { ErrorNotice } from '@/components/shop/notices';
import { SwitchToDelivery } from './SwitchToDelivery';

export function AccountView() {
  const { user, isAuthenticated } = useAuth();
  const inCustomerMode = user?.role === 'customer';

  const me = useShopQuery<Me | null>('/auth/me', undefined, {
    enabled: isAuthenticated,
    read: useCallback((raw: unknown) => readMe(raw), []),
  });

  // CUSTOMER only on the API — a delivery-mode session would get a 403.
  const onboarding = useShopQuery<OnboardingView | null>('/auth/me/rider-onboarding', undefined, {
    enabled: isAuthenticated && inCustomerMode,
    read: useCallback((raw: unknown) => readOnboarding(raw), []),
  });

  if (!isAuthenticated || user === null) {
    return (
      <div className="shell shop-page acct">
        <header className="shop-page__head">
          <p className="eyebrow">Your account</p>
          <h1 className="shop-page__title">Account</h1>
        </header>
        <span className="shop-skel shop-skel--block" style={{ height: '9rem' }} />
        <p className="shop-page__scope">
          Checking your session… Not signed in? <Link href="/login?next=/account">Sign in</Link>.
        </p>
      </div>
    );
  }

  const profile = me.data;

  return (
    <div className="shell shop-page acct">
      <header className="shop-page__head">
        <p className="eyebrow">Your account</p>
        <h1 className="shop-page__title">Account</h1>
      </header>

      {me.error !== null ? (
        <ErrorNotice error={me.error} onRetry={me.refetch} what="your account" />
      ) : null}

      <div className="acct-grid">
        <div className="acct-col">
          <ProfileCard me={profile} fallbackName={user.name} onChanged={me.refetch} />
          <PartnerCard
            me={profile}
            onboarding={onboarding.data}
            inCustomerMode={inCustomerMode}
          />
        </div>
        <div className="acct-col">
          <PasswordCard />
          <nav className="shop-panel acct-links" aria-label="More of your account">
            <Link href="/orders" className="acct-links__item">
              Orders <span aria-hidden="true">→</span>
            </Link>
            <Link href="/addresses" className="acct-links__item">
              Addresses <span aria-hidden="true">→</span>
            </Link>
            <Link href="/wishlist" className="acct-links__item">
              Wishlist <span aria-hidden="true">→</span>
            </Link>
            <Link href="/help" className="acct-links__item">
              Help &amp; support <span aria-hidden="true">→</span>
            </Link>
          </nav>
        </div>
      </div>
    </div>
  );
}

/* ═══════════════════════════════ profile photo ═════════════════════════ */

function ProfileCard({
  me,
  fallbackName,
  onChanged,
}: {
  me: Me | null;
  fallbackName: string;
  onChanged: () => void;
}) {
  const { patchUser } = useAuth();
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [busy, setBusy] = useState<'upload' | 'remove' | null>(null);
  const [message, setMessage] = useState<{ tone: 'error' | 'info'; text: string } | null>(null);

  const name = me?.name || fallbackName;
  const avatarUrl = me?.avatarUrl ?? null;

  const attach = async (url: string | null) => {
    const res = readMe(await api.put<unknown>('/auth/me/avatar', { url }));
    patchUser({ avatarUrl: res?.avatarUrl ?? url });
    onChanged();
  };

  const onPick = async (file: File) => {
    setBusy('upload');
    setMessage(null);
    try {
      const publicUrl = await uploadPhoto('/auth/me/avatar/upload-url', file);
      await attach(publicUrl);
      setMessage({ tone: 'info', text: 'Photo updated.' });
    } catch (cause) {
      if (cause instanceof PhotoUploadError) {
        setMessage({
          tone: cause.notConfigured ? 'info' : 'error',
          text: cause.notConfigured
            ? 'Photo upload isn’t available yet. Your account works the same without one.'
            : cause.message,
        });
      } else {
        setMessage({
          tone: 'error',
          text:
            cause instanceof ApiError
              ? cause.friendlyMessage
              : 'We could not save that photo. Try again.',
        });
      }
    } finally {
      setBusy(null);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const onRemove = async () => {
    setBusy('remove');
    setMessage(null);
    try {
      await attach(null);
      setMessage({ tone: 'info', text: 'Photo removed.' });
    } catch (cause) {
      setMessage({
        tone: 'error',
        text: cause instanceof ApiError ? cause.friendlyMessage : 'We could not remove it. Try again.',
      });
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="shop-panel acct-profile" aria-labelledby="acct-profile-title">
      <div className="acct-profile__row">
        <span className="acct-avatar" data-busy={busy !== null ? 'true' : undefined}>
          {avatarUrl !== null ? (
            // eslint-disable-next-line @next/next/no-img-element -- S3/CDN host is not in remotePatterns
            <img src={avatarUrl} alt="" className="acct-avatar__img" />
          ) : (
            <span aria-hidden="true">{initialsOf(name)}</span>
          )}
        </span>
        <div className="acct-profile__who">
          <h2 className="acct-profile__name" id="acct-profile-title">
            {name}
          </h2>
          {me?.email ? <p className="acct-profile__contact">{me.email}</p> : null}
          {me?.phone ? <p className="acct-profile__contact mono">+91 {me.phone}</p> : null}
        </div>
      </div>

      <div className="acct-profile__actions">
        <input
          ref={fileRef}
          type="file"
          accept="image/jpeg,image/png,image/webp,image/avif"
          className="mnd-visually-hidden"
          tabIndex={-1}
          aria-hidden="true"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void onPick(file);
          }}
        />
        <button
          type="button"
          className="mnd-btn mnd-btn--outline mnd-btn--sm"
          disabled={busy !== null}
          onClick={() => fileRef.current?.click()}
        >
          {busy === 'upload' ? 'Uploading…' : avatarUrl !== null ? 'Change photo' : 'Add a photo'}
        </button>
        {avatarUrl !== null ? (
          <button
            type="button"
            className="mnd-btn mnd-btn--ghost mnd-btn--sm"
            disabled={busy !== null}
            onClick={() => {
              void onRemove();
            }}
          >
            {busy === 'remove' ? 'Removing…' : 'Remove photo'}
          </button>
        ) : null}
      </div>

      {message !== null ? (
        <p
          className={`shop-notice shop-notice--${message.tone === 'error' ? 'error' : 'info'}`}
          role={message.tone === 'error' ? 'alert' : 'status'}
        >
          {message.text}
        </p>
      ) : null}
    </section>
  );
}

/* ═══════════════════════════ become a delivery partner ═════════════════ */

function PartnerCard({
  me,
  onboarding,
  inCustomerMode,
}: {
  me: Me | null;
  onboarding: OnboardingView | null;
  inCustomerMode: boolean;
}) {
  if (me === null) return null;

  // This session is the rider side of the account already.
  if (!inCustomerMode && me.role === 'delivery') {
    return (
      <section className="shop-panel acct-partner" data-tone="active">
        <h2 className="acct-partner__title">You’re in delivery mode</h2>
        <p className="acct-partner__sub">Your orders and the shop are one switch away in the rider app.</p>
        <Link href="/delivery" className="mnd-btn mnd-btn--solid mnd-btn--md">
          Open the rider app
        </Link>
      </section>
    );
  }

  const hasDelivery = me.roles.includes('delivery');

  if (!hasDelivery) {
    const inProgress = onboarding !== null && (onboarding.step === 'details' || onboarding.step === 'otp');
    return (
      <section className="acct-earn" aria-labelledby="acct-earn-title">
        <span className="acct-earn__art" aria-hidden="true">
          <svg viewBox="0 0 64 64" width="64" height="64">
            <circle cx="16" cy="46" r="8" fill="none" stroke="currentColor" strokeWidth="3" />
            <circle cx="48" cy="46" r="8" fill="none" stroke="currentColor" strokeWidth="3" />
            <path
              d="M24 46h16l6-18H36M34 28l-7-11h-7M16 46l7-18h9"
              fill="none"
              stroke="currentColor"
              strokeWidth="3"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <rect x="38" y="12" width="16" height="12" rx="2" fill="currentColor" opacity="0.35" />
          </svg>
        </span>
        <p className="acct-earn__kicker">Earn with {APP_NAME}</p>
        <h2 className="acct-earn__title" id="acct-earn-title">
          Become a Delivery Partner
        </h2>
        <p className="acct-earn__sub">Deliver orders near you on your own time.</p>
        <ul className="acct-earn__perks">
          <li>Pick your hours — go online when it suits you</li>
          <li>Deliveries from the stores in your own neighbourhood</li>
          <li>Bicycle, scooter, motorcycle or electric — all welcome</li>
        </ul>
        <Link href="/account/become-partner" className="mnd-btn mnd-btn--solid mnd-btn--md acct-earn__cta">
          {inProgress ? 'Continue your application' : 'Get started'}
          <span aria-hidden="true"> →</span>
        </Link>
      </section>
    );
  }

  // Applied: where it stands. The onboarding view is the richer source;
  // /auth/me covers a session that cannot read it.
  const app = onboarding?.application ?? null;
  const live =
    (me.riderApplication?.canGoOnline ?? false) || (app?.canSwitchToDelivery ?? false);
  const kycStatus = app?.kycStatus ?? me.riderApplication?.kycStatus ?? null;
  const status = app?.status ?? me.riderApplication?.status ?? null;
  const rejectedReason = app?.kycRejectedReason ?? me.riderApplication?.kycRejectedReason ?? null;

  if (live) {
    return (
      <section className="shop-panel acct-partner" data-tone="active" aria-labelledby="acct-partner-title">
        <span className="acct-partner__badge">Delivery partner</span>
        <h2 className="acct-partner__title" id="acct-partner-title">
          You’re a delivery partner!
        </h2>
        <p className="acct-partner__sub">
          Switch to delivery to go online and start taking orders near you. You can switch back
          to shopping any time.
        </p>
        <SwitchToDelivery />
      </section>
    );
  }

  if (kycStatus === 'rejected') {
    return (
      <section className="shop-panel acct-partner" data-tone="crit" aria-labelledby="acct-partner-title">
        <h2 className="acct-partner__title" id="acct-partner-title">
          Your application was not approved
        </h2>
        {rejectedReason !== null ? (
          <p className="acct-partner__reason">
            <strong>Reason:</strong> {rejectedReason}
          </p>
        ) : null}
        <p className="acct-partner__sub">
          If something was entered wrongly, <Link href="/help">contact support</Link> and we’ll
          help you put it right.
        </p>
      </section>
    );
  }

  if (status === 'suspended') {
    return (
      <section className="shop-panel acct-partner" data-tone="warn" aria-labelledby="acct-partner-title">
        <h2 className="acct-partner__title" id="acct-partner-title">
          Your delivery account is paused
        </h2>
        {me.riderApplication?.statusReason ? (
          <p className="acct-partner__reason">{me.riderApplication.statusReason}</p>
        ) : null}
        <p className="acct-partner__sub">
          <Link href="/help">Contact support</Link> to find out what’s needed to resume.
        </p>
      </section>
    );
  }

  const activeBy = formatDateTime(app?.activeBy ?? null);
  return (
    <section className="shop-panel acct-partner" data-tone="pending" aria-labelledby="acct-partner-title">
      <span className="acct-partner__badge">Application submitted</span>
      <h2 className="acct-partner__title" id="acct-partner-title">
        You’ll become a delivery partner within 24 hours
      </h2>
      <p className="acct-partner__sub">
        {activeBy !== null ? (
          <>
            Expected by <strong>{activeBy}</strong>.{' '}
          </>
        ) : null}
        We’ll notify you the moment you’re activated — then come back here and tap{' '}
        <strong>Switch to delivery</strong>.
      </p>
      <Link href="/account/become-partner" className="mnd-btn mnd-btn--outline mnd-btn--sm">
        View your application
      </Link>
    </section>
  );
}

/* ═══════════════════════════════ password ══════════════════════════════ */

interface PasswordErrors {
  currentPassword?: string;
  newPassword?: string;
  confirm?: string;
}

function PasswordCard() {
  const { adoptAccessToken } = useAuth();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [show, setShow] = useState(false);
  const [errors, setErrors] = useState<PasswordErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormError(null);
    setDone(false);

    const found: PasswordErrors = {};
    if (current === '') found.currentPassword = 'Enter the password you use now.';
    if (next.length < 8) found.newPassword = 'Use at least 8 characters — length beats symbols.';
    else if (next === current) found.newPassword = 'Choose a password different from the current one.';
    if (confirm !== next) found.confirm = 'The two new passwords do not match.';
    setErrors(found);
    if (Object.keys(found).length > 0) return;

    setBusy(true);
    try {
      const res = await api.post<{ changed?: boolean; accessToken?: unknown }>('/auth/me/password', {
        currentPassword: current,
        newPassword: next,
      });
      // A new refresh family: this tab keeps going on the token it was handed.
      if (typeof res?.accessToken === 'string') adoptAccessToken(res.accessToken);
      setCurrent('');
      setNext('');
      setConfirm('');
      setDone(true);
    } catch (cause) {
      if (cause instanceof ApiError) {
        const code = problemCode(cause);
        if (code === 'CURRENT_PASSWORD_INCORRECT') {
          setErrors({ currentPassword: problemDetail(cause) ?? 'Your current password is not right.' });
        } else if (code === 'PASSWORD_UNCHANGED') {
          setErrors({ newPassword: problemDetail(cause) ?? 'Choose a different password.' });
        } else {
          const byField = validationMessages(cause);
          if (byField.newPassword || byField.currentPassword) {
            setErrors({
              newPassword: byField.newPassword,
              currentPassword: byField.currentPassword,
            });
          } else {
            setFormError(problemDetail(cause) ?? cause.friendlyMessage);
          }
        }
      } else {
        setFormError('We could not change your password. Try again.');
      }
    } finally {
      setBusy(false);
    }
  };

  const peek = (
    <button
      type="button"
      className="authform__peek"
      onClick={() => setShow((s) => !s)}
      aria-pressed={show}
      aria-label={show ? 'Hide passwords' : 'Show passwords'}
    >
      {show ? 'Hide' : 'Show'}
    </button>
  );

  return (
    <form
      className="shop-panel acct-password"
      onSubmit={(event) => void submit(event)}
      noValidate
      aria-labelledby="acct-password-title"
    >
      <h2 className="shop-panel__title" id="acct-password-title">
        Change password
      </h2>
      <p className="shop-panel__note">
        Changing it signs out every other phone and browser on your account. This one stays
        signed in.
      </p>

      {formError !== null ? (
        <div className="authform__alert" role="alert">
          <span className="authform__alert-mark" aria-hidden="true">
            !
          </span>
          <span>{formError}</span>
        </div>
      ) : null}
      {done ? (
        <p className="shop-notice shop-notice--info" role="status">
          Password changed. Other devices were signed out.
        </p>
      ) : null}

      <AuthField
        label="Current password"
        name="currentPassword"
        type={show ? 'text' : 'password'}
        autoComplete="current-password"
        value={current}
        onChange={(e) => setCurrent(e.target.value)}
        error={errors.currentPassword}
        disabled={busy}
        adornment={peek}
      />
      <AuthField
        label="New password"
        name="newPassword"
        type={show ? 'text' : 'password'}
        autoComplete="new-password"
        placeholder="At least 8 characters"
        value={next}
        onChange={(e) => setNext(e.target.value)}
        error={errors.newPassword}
        disabled={busy}
      />
      <AuthField
        label="Confirm new password"
        name="confirmPassword"
        type={show ? 'text' : 'password'}
        autoComplete="new-password"
        value={confirm}
        onChange={(e) => setConfirm(e.target.value)}
        error={errors.confirm}
        disabled={busy}
      />

      <AuthButton loading={busy} loadingLabel="Changing your password">
        Change password
      </AuthButton>
    </form>
  );
}
