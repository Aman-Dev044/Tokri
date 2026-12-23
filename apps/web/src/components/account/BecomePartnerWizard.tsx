'use client';

/**
 * "Become a Delivery Partner" — `/account/become-partner`.
 *
 *   GET  /auth/me/rider-onboarding           where the customer is (resume here)
 *   PUT  /auth/me/rider-onboarding/vehicle   1. Vehicle
 *   PUT  /auth/me/rider-onboarding/details   2. Your details
 *   POST /auth/me/rider-onboarding/otp       3. Verify — send the code
 *   POST /auth/me/rider-onboarding/verify    3. Verify — check it → submitted
 *                                            4. Done
 *
 * The server owns the order of the steps (`step` in the view) and checks
 * every one again; this screen only lets the customer walk BACK to edit a
 * finished step before submission — a re-PUT is allowed and simply moves
 * `step` back.
 *
 * ── IDENTITY NUMBERS ───────────────────────────────────────────────────────
 * Aadhaar, PAN and the licence live in component state until the PUT
 * succeeds, and are cleared straight after. Nothing here touches
 * localStorage, sessionStorage or the console. What comes back is masked,
 * and the masked copy is all this screen shows afterwards.
 *
 * ── devOtp ─────────────────────────────────────────────────────────────────
 * Test servers return the code. It is shown in the same dashed "DEV ONLY"
 * box as signup, never as a normal part of the screen.
 */

import Link from 'next/link';
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { useAuth } from '@/components/auth/AuthProvider';
import { AuthButton, AuthField } from '@/components/auth/fields';
import { APP_NAME } from '@/config/brand';
import { useShopQuery } from '@/hooks/useShopQuery';
import { api, ApiError } from '@/lib/api-client';
import {
  DETAILS_FIELD,
  VEHICLE_NAME,
  VEHICLE_TYPES,
  formatAadhaarInput,
  maskEmail,
  maskPhone,
  normalisePhone,
  normalisePlate,
  problemCode,
  problemDetail,
  problemField,
  problemNumber,
  problemString,
  readOnboarding,
  readOtpSent,
  validateDetails,
  validationMessages,
  type DetailsDraft,
  type DetailsErrors,
  type OnboardingStep,
  type OnboardingVehicle,
  type OnboardingView,
  type OtpChannel,
} from '@/lib/shop/account';
import { formatDateTime } from '@/lib/shop/format';
import { ErrorNotice } from '@/components/shop/notices';
import { SwitchToDelivery } from './SwitchToDelivery';
import { phoneDigits } from '@/lib/phone';

const BASE = '/auth/me/rider-onboarding';
const OTP_LENGTH = 6;

type UiStep = 'vehicle' | 'details' | 'otp' | 'done';

const STEPS: readonly { key: UiStep; label: string }[] = [
  { key: 'vehicle', label: 'Vehicle' },
  { key: 'details', label: 'Your details' },
  { key: 'otp', label: 'Verify' },
  { key: 'done', label: 'Done' },
];

function uiStepFor(step: OnboardingStep): UiStep {
  return step === 'submitted' || step === 'active' ? 'done' : step;
}

function indexOf(step: UiStep): number {
  return STEPS.findIndex((entry) => entry.key === step);
}

function mmss(totalSeconds: number): string {
  const s = Math.max(0, Math.ceil(totalSeconds));
  return `${Math.floor(s / 60)}:${(s % 60).toString().padStart(2, '0')}`;
}

/* ════════════════════════════════ the page ═════════════════════════════ */

export function BecomePartnerWizard() {
  const { user, isAuthenticated } = useAuth();
  const inCustomerMode = user?.role === 'customer';

  const [view, setView] = useState<OnboardingView | null>(null);
  const [ui, setUi] = useState<UiStep | null>(null);

  const query = useShopQuery<OnboardingView | null>(BASE, undefined, {
    enabled: isAuthenticated && inCustomerMode,
    read: useCallback((raw: unknown) => readOnboarding(raw), []),
    // Waiting for activation: look again once a minute.
    refreshMs: ui === 'done' ? 60_000 : undefined,
  });

  // The server's answer wins whenever a fresh one arrives.
  useEffect(() => {
    if (query.data !== null) setView(query.data);
  }, [query.data]);

  // Resume at the server's step on first load; snap to Done once submitted.
  useEffect(() => {
    if (view === null) return;
    const serverUi = uiStepFor(view.step);
    setUi((current) => (current === null || serverUi === 'done' ? serverUi : current));
  }, [view]);

  const goTo = (step: UiStep) => {
    setUi(step);
    if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const head = (
    <header className="shop-page__head acct-wiz__head">
      <p className="eyebrow">
        <Link href="/account">Account</Link> · Earn with {APP_NAME}
      </p>
      <h1 className="shop-page__title">Become a Delivery Partner</h1>
      <p className="lede">Deliver orders near you on your own time.</p>
    </header>
  );

  if (isAuthenticated && !inCustomerMode) {
    return (
      <div className="shell shop-page acct acct-wiz">
        {head}
        <p className="shop-notice shop-notice--info" role="status">
          This session is in {user?.role ?? 'another'} mode. The application is made from your
          customer account — switch back to shopping first.{' '}
          {user?.role === 'delivery' ? <Link href="/delivery">Open the rider app</Link> : null}
        </p>
      </div>
    );
  }

  if (!isAuthenticated || (query.loading && view === null) || ui === null || view === null) {
    return (
      <div className="shell shop-page acct acct-wiz">
        {head}
        {query.error !== null ? (
          <ErrorNotice error={query.error} onRetry={query.refetch} what="your application" />
        ) : !isAuthenticated ? (
          <>
            <span className="shop-skel shop-skel--block" style={{ height: '18rem' }} />
            <p className="shop-page__scope">
              Checking your session… Not signed in?{' '}
              <Link href="/login?next=/account/become-partner">Sign in</Link>.
            </p>
          </>
        ) : (
          <>
            <span className="shop-skel shop-skel--line" style={{ width: '100%', height: '3rem' }} />
            <span className="shop-skel shop-skel--block" style={{ height: '18rem' }} />
          </>
        )}
      </div>
    );
  }

  const reached = indexOf(uiStepFor(view.step));
  const current = indexOf(ui);
  const submitted = ui === 'done';

  return (
    <div className="shell shop-page acct acct-wiz">
      {head}

      <ol className="acct-steps" aria-label="Application progress">
        {STEPS.map((step, index) => {
          const state = index < current ? 'done' : index === current ? 'current' : 'todo';
          const canJump = !submitted && index !== current && index <= reached && step.key !== 'done';
          const body = (
            <>
              <span className="acct-steps__dot" aria-hidden="true">
                {state === 'done' ? (
                  <svg viewBox="0 0 16 16" width="14" height="14">
                    <path
                      d="M3.5 8.5 6.6 11.6 12.5 4.8"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                ) : (
                  index + 1
                )}
              </span>
              <span className="acct-steps__label">{step.label}</span>
              {state === 'done' ? <span className="mnd-visually-hidden"> (complete)</span> : null}
            </>
          );
          return (
            <li
              key={step.key}
              className="acct-steps__item"
              data-state={state}
              aria-current={state === 'current' ? 'step' : undefined}
            >
              {canJump ? (
                <button type="button" className="acct-steps__jump" onClick={() => goTo(step.key)}>
                  {body}
                </button>
              ) : (
                <span className="acct-steps__jump">{body}</span>
              )}
            </li>
          );
        })}
      </ol>

      {ui === 'vehicle' ? (
        <VehicleStep
          view={view}
          onView={setView}
          onNext={() => goTo('details')}
          onConflict={query.refetch}
        />
      ) : ui === 'details' ? (
        <DetailsStep
          view={view}
          onView={setView}
          onBack={() => goTo('vehicle')}
          onNext={() => goTo('otp')}
        />
      ) : ui === 'otp' ? (
        <VerifyStep
          view={view}
          onView={setView}
          onEdit={goTo}
          onSubmitted={() => goTo('done')}
        />
      ) : (
        <DoneStep view={view} onRefresh={query.refetch} refreshing={query.loading} />
      )}
    </div>
  );
}

/* ═════════════════════════════ shared bits ════════════════════════════ */

function FormAlert({ children }: { children: ReactNode }) {
  return (
    <div className="authform__alert" role="alert">
      <span className="authform__alert-mark" aria-hidden="true">
        !
      </span>
      <span>{children}</span>
    </div>
  );
}

function Verified({ children }: { children: ReactNode }) {
  return (
    <p className="acct-verified" role="status">
      <span className="acct-verified__tick" aria-hidden="true">
        <svg viewBox="0 0 16 16" width="14" height="14">
          <path
            d="M3.5 8.5 6.6 11.6 12.5 4.8"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </span>
      {children}
    </p>
  );
}

function VehicleGlyph({ type }: { type: OnboardingVehicle }) {
  const common = {
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 2,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
  };
  return (
    <svg viewBox="0 0 48 32" width="56" height="38" aria-hidden="true" className="acct-vehicle__glyph">
      {type === 'bicycle' ? (
        <>
          <circle cx="11" cy="22" r="7" {...common} />
          <circle cx="37" cy="22" r="7" {...common} />
          <path d="M11 22 19 10h12l6 12M19 10l5 12h-13M29 6h5M24 22l7-12" {...common} />
        </>
      ) : type === 'motorcycle' ? (
        <>
          <circle cx="10" cy="23" r="6" {...common} />
          <circle cx="38" cy="23" r="6" {...common} />
          <path d="M10 23h8l6-8h9l5 8M18 15h8M31 9h5l2 6M14 15h-4" {...common} />
        </>
      ) : (
        <>
          <circle cx="11" cy="24" r="5" {...common} />
          <circle cx="37" cy="24" r="5" {...common} />
          <path d="M16 24h13l4-12h-6M33 12l-3-6h-4M11 24l4-9h9" {...common} />
          {type === 'ev_scooter' ? (
            <path d="M22 3 18 10h5l-3 6" {...common} />
          ) : null}
        </>
      )}
    </svg>
  );
}

const VEHICLE_NOTE: Record<OnboardingVehicle, string> = {
  bicycle: 'No registration needed',
  scooter: 'Petrol two-wheeler',
  motorcycle: 'Geared two-wheeler',
  ev_scooter: 'Battery two-wheeler',
};

/* ══════════════════════════════ 1 · vehicle ═══════════════════════════ */

function VehicleStep({
  view,
  onView,
  onNext,
  onConflict,
}: {
  view: OnboardingView;
  onView: (view: OnboardingView) => void;
  onNext: () => void;
  onConflict: () => void;
}) {
  const [type, setType] = useState<OnboardingVehicle | null>(view.vehicle.type);
  const [number, setNumber] = useState(view.vehicle.number ?? '');
  const [numberError, setNumberError] = useState<string | undefined>(undefined);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const needsNumber = type !== null && type !== 'bicycle';
  const verified =
    view.vehicle.verified &&
    type !== null &&
    view.vehicle.type === type &&
    (!needsNumber || normalisePlate(number) === (view.vehicle.number ?? ''));

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormError(null);
    if (type === null) {
      setFormError('Pick the vehicle you’ll deliver on.');
      return;
    }
    if (verified) {
      onNext();
      return;
    }
    if (needsNumber && !/^[A-Z0-9]{6,12}$/.test(normalisePlate(number))) {
      setNumberError('Enter the number on your plate, like MH 12 AB 1234 or 22 BH 1234 AA.');
      return;
    }
    setNumberError(undefined);
    setBusy(true);
    try {
      const next = readOnboarding(
        await api.put<unknown>(`${BASE}/vehicle`, {
          vehicleType: type,
          ...(needsNumber ? { vehicleNumber: number.trim() } : {}),
        }),
      );
      if (next === null) throw new Error('Unexpected reply');
      onView(next);
      if (next.vehicle.number !== null) setNumber(next.vehicle.number);
    } catch (cause) {
      if (cause instanceof ApiError) {
        const code = problemCode(cause);
        if (code === 'VEHICLE_NUMBER_INVALID' || code === 'VEHICLE_ALREADY_REGISTERED') {
          setNumberError(
            problemDetail(cause) ??
              (code === 'VEHICLE_ALREADY_REGISTERED'
                ? 'This vehicle is already registered to another delivery partner.'
                : 'That is not a valid registration number.'),
          );
        } else if (code === 'RIDER_APPLICATION_EXISTS') {
          setFormError(problemDetail(cause) ?? 'You have already applied.');
          onConflict();
        } else {
          const byField = validationMessages(cause);
          if (byField.vehicleNumber) setNumberError('That is not a valid registration number.');
          else setFormError(problemDetail(cause) ?? cause.friendlyMessage);
        }
      } else {
        setFormError('We could not check your vehicle. Try again.');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="shop-panel acct-card" onSubmit={(event) => void submit(event)} noValidate>
      <h2 className="shop-panel__title">
        <span className="shop-panel__step">1</span> What will you deliver on?
      </h2>

      {formError !== null ? <FormAlert>{formError}</FormAlert> : null}

      <fieldset className="acct-vehicles">
        <legend className="mnd-visually-hidden">Vehicle type</legend>
        {VEHICLE_TYPES.map((entry) => (
          <label key={entry} className="acct-vehicle" data-selected={type === entry ? 'true' : undefined}>
            <input
              type="radio"
              name="vehicleType"
              value={entry}
              className="mnd-visually-hidden"
              checked={type === entry}
              disabled={busy}
              onChange={() => {
                setType(entry);
                setFormError(null);
                setNumberError(undefined);
              }}
            />
            <VehicleGlyph type={entry} />
            <span className="acct-vehicle__name">{VEHICLE_NAME[entry]}</span>
            <span className="acct-vehicle__note">{VEHICLE_NOTE[entry]}</span>
          </label>
        ))}
      </fieldset>

      {needsNumber ? (
        <AuthField
          label="Vehicle registration number"
          name="vehicleNumber"
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          placeholder="MH 12 AB 1234"
          hint="As on the number plate. Spaces and dashes are fine."
          value={number}
          onChange={(e) => {
            setNumber(e.target.value.toUpperCase());
            setNumberError(undefined);
          }}
          error={numberError}
          disabled={busy}
          maxLength={16}
        />
      ) : null}

      {verified ? (
        <Verified>
          Vehicle verified
          {needsNumber && view.vehicle.number !== null ? (
            <>
              {' '}
              · <span className="mono">{view.vehicle.number}</span>
            </>
          ) : (
            <> · {VEHICLE_NAME[type]}</>
          )}
        </Verified>
      ) : null}

      <AuthButton loading={busy} loadingLabel="Checking your vehicle" disabled={type === null}>
        {verified ? 'Continue' : type === 'bicycle' ? 'Save and continue' : 'Verify vehicle'}
      </AuthButton>
    </form>
  );
}

/* ════════════════════════════ 2 · your details ═════════════════════════ */

function DetailsStep({
  view,
  onView,
  onBack,
  onNext,
}: {
  view: OnboardingView;
  onView: (view: OnboardingView) => void;
  onBack: () => void;
  onNext: () => void;
}) {
  const [editing, setEditing] = useState(!view.details.verified);
  const [draft, setDraft] = useState<DetailsDraft>(() => ({
    name: view.details.name ?? '',
    phone: view.details.phone ?? '',
    email: view.details.email ?? '',
    aadhaar: '',
    pan: '',
    licence: '',
  }));
  const [errors, setErrors] = useState<DetailsErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const set = (key: keyof DetailsDraft, value: string) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
    setErrors((prev) => ({ ...prev, [key]: undefined }));
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormError(null);
    const found = validateDetails(draft);
    setErrors(found);
    if (Object.keys(found).length > 0) return;

    setBusy(true);
    try {
      const next = readOnboarding(
        await api.put<unknown>(`${BASE}/details`, {
          name: draft.name.trim(),
          phone: normalisePhone(draft.phone),
          // "" tells the API "no email".
          email: draft.email.trim(),
          aadhaarNumber: draft.aadhaar.replace(/\s/g, ''),
          panNumber: normalisePlate(draft.pan),
          drivingLicenceNumber: normalisePlate(draft.licence),
        }),
      );
      if (next === null) throw new Error('Unexpected reply');
      // Sent — the raw numbers have no reason to stay in memory.
      setDraft((prev) => ({ ...prev, aadhaar: '', pan: '', licence: '' }));
      onView(next);
      setEditing(false);
    } catch (cause) {
      if (cause instanceof ApiError) {
        const code = problemCode(cause);
        const field = problemField(cause);
        const mapped = field !== null ? DETAILS_FIELD[field] : undefined;
        if (code === 'ONBOARDING_STEP_OUT_OF_ORDER') {
          onBack();
        } else if (mapped !== undefined) {
          setErrors({ [mapped]: problemDetail(cause) ?? 'Check this one.' });
        } else {
          const byField = validationMessages(cause);
          const next: DetailsErrors = {};
          for (const [apiField, message] of Object.entries(byField)) {
            const key = DETAILS_FIELD[apiField];
            if (key !== undefined) next[key] = message.replace(/^\S+\s/, 'This ');
          }
          if (Object.keys(next).length > 0) setErrors(next);
          else setFormError(problemDetail(cause) ?? cause.friendlyMessage);
        }
      } else {
        setFormError('We could not save your details. Try again.');
      }
    } finally {
      setBusy(false);
    }
  };

  if (!editing && view.details.verified) {
    return (
      <section className="shop-panel acct-card" aria-labelledby="acct-details-title">
        <h2 className="shop-panel__title" id="acct-details-title">
          <span className="shop-panel__step">2</span> Your details
        </h2>
        <Verified>Details checked</Verified>
        <MaskedDetails view={view} />
        <div className="acct-card__actions">
          <button type="button" className="mnd-btn mnd-btn--solid mnd-btn--md" onClick={onNext}>
            Continue to verify <span aria-hidden="true">→</span>
          </button>
          <button
            type="button"
            className="mnd-btn mnd-btn--ghost mnd-btn--sm"
            onClick={() => setEditing(true)}
          >
            Edit details
          </button>
        </div>
      </section>
    );
  }

  return (
    <form className="shop-panel acct-card" onSubmit={(event) => void submit(event)} noValidate>
      <h2 className="shop-panel__title">
        <span className="shop-panel__step">2</span> Your details
      </h2>
      <p className="shop-panel__note">
        As on your Aadhaar card. We check each number is valid and not already registered to
        someone else; they are stored securely and never shown in full again.
      </p>

      {formError !== null ? <FormAlert>{formError}</FormAlert> : null}

      <div className="acct-fields">
        <AuthField
          label="Full name"
          name="name"
          autoComplete="name"
          placeholder="Ravi Kumar"
          value={draft.name}
          onChange={(e) => set('name', e.target.value)}
          error={errors.name}
          disabled={busy}
          maxLength={80}
        />
        <AuthField
          label="Mobile number"
          name="phone"
          type="tel"
          inputMode="numeric"
          autoComplete="tel-national"
          placeholder="9876543210"
          adornmentSide="start"
          adornment={<span className="mono authform__prefix">+91</span>}
          hint="Your verification code goes here."
          value={draft.phone}
          onChange={(e) => set('phone', phoneDigits(e.target.value))}
          error={errors.phone}
          disabled={busy}
          maxLength={14}
        />
        <AuthField
          label="Email (optional)"
          name="email"
          type="email"
          inputMode="email"
          autoComplete="email"
          autoCapitalize="off"
          spellCheck={false}
          placeholder="you@example.com"
          hint="Optional. Lets you get the code by email instead of SMS."
          value={draft.email}
          onChange={(e) => set('email', e.target.value)}
          error={errors.email}
          disabled={busy}
        />
        <AuthField
          label="Aadhaar number"
          name="aadhaar"
          inputMode="numeric"
          autoComplete="off"
          placeholder="1234 5678 9012"
          hint={view.details.aadhaarMasked ? `Saved: ${view.details.aadhaarMasked}. Enter it again to change anything.` : '12 digits.'}
          value={draft.aadhaar}
          onChange={(e) => set('aadhaar', formatAadhaarInput(e.target.value))}
          error={errors.aadhaar}
          disabled={busy}
          maxLength={14}
        />
        <AuthField
          label="PAN"
          name="pan"
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          placeholder="ABCPE1234F"
          hint="Your individual PAN — 10 characters."
          value={draft.pan}
          onChange={(e) => set('pan', e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
          error={errors.pan}
          disabled={busy}
          maxLength={10}
        />
        <AuthField
          label="Driving licence number"
          name="licence"
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          placeholder="MH12 20190012345"
          hint="Starts with your state code."
          value={draft.licence}
          onChange={(e) => set('licence', e.target.value.toUpperCase())}
          error={errors.licence}
          disabled={busy}
          maxLength={24}
        />
      </div>

      <AuthButton loading={busy} loadingLabel="Checking your details">
        Check details
      </AuthButton>
      <div className="acct-card__actions">
        <button type="button" className="mnd-btn mnd-btn--ghost mnd-btn--sm" onClick={onBack} disabled={busy}>
          <span aria-hidden="true">←</span> Back to vehicle
        </button>
        {view.details.verified ? (
          <button
            type="button"
            className="mnd-btn mnd-btn--ghost mnd-btn--sm"
            disabled={busy}
            onClick={() => {
              setDraft((prev) => ({ ...prev, aadhaar: '', pan: '', licence: '' }));
              setErrors({});
              setEditing(false);
            }}
          >
            Keep the saved details
          </button>
        ) : null}
      </div>
    </form>
  );
}

function MaskedDetails({ view, onEdit }: { view: OnboardingView; onEdit?: (step: UiStep) => void }) {
  const rows: { label: string; value: string | null; step: UiStep }[] = [
    {
      label: 'Vehicle',
      value:
        view.vehicle.type === null
          ? null
          : `${VEHICLE_NAME[view.vehicle.type]}${view.vehicle.number ? ` · ${view.vehicle.number}` : ''}`,
      step: 'vehicle',
    },
    { label: 'Name', value: view.details.name, step: 'details' },
    {
      label: 'Mobile',
      value: view.details.phone ? `+91 ${maskPhone(view.details.phone)}` : null,
      step: 'details',
    },
    {
      label: 'Email',
      value: view.details.email ? maskEmail(view.details.email) : 'Not given',
      step: 'details',
    },
    { label: 'Aadhaar', value: view.details.aadhaarMasked, step: 'details' },
    { label: 'PAN', value: view.details.panMasked, step: 'details' },
    { label: 'Driving licence', value: view.details.drivingLicenceMasked, step: 'details' },
  ];
  return (
    <dl className="acct-summary">
      {rows.map((row) => (
        <div key={row.label} className="acct-summary__row">
          <dt>{row.label}</dt>
          <dd className="mono">{row.value ?? '—'}</dd>
          {onEdit !== undefined && (row.label === 'Vehicle' || row.label === 'Name') ? (
            <button type="button" className="authform__resend" onClick={() => onEdit(row.step)}>
              Edit
            </button>
          ) : null}
        </div>
      ))}
    </dl>
  );
}

/* ═════════════════════════════ 3 · verify ═════════════════════════════ */

function VerifyStep({
  view,
  onView,
  onEdit,
  onSubmitted,
}: {
  view: OnboardingView;
  onView: (view: OnboardingView) => void;
  onEdit: (step: UiStep) => void;
  onSubmitted: () => void;
}) {
  const phone = view.details.phone ?? '';
  const email = view.details.email;
  const hasEmail = email !== null && email !== '';

  const [channel, setChannel] = useState<OtpChannel>(view.otp?.channel ?? 'sms');
  // A code requested on an earlier visit is still worth typing in.
  const [phase, setPhase] = useState<'choose' | 'enter'>(view.otp !== null ? 'enter' : 'choose');
  const [sentTo, setSentTo] = useState<string | null>(view.otp?.sentTo ?? null);
  const [sentBy, setSentBy] = useState<OtpChannel>(view.otp?.channel ?? 'sms');
  const [devOtp, setDevOtp] = useState<string | null>(null);
  const [otp, setOtp] = useState('');
  const [otpError, setOtpError] = useState<string | undefined>(undefined);
  const [formError, setFormError] = useState<string | null>(null);
  const [unavailable, setUnavailable] = useState<OtpChannel | null>(null);
  const [dead, setDead] = useState(false);
  const [sending, setSending] = useState(false);
  const [verifying, setVerifying] = useState(false);

  const [expiresAt, setExpiresAt] = useState<number | null>(null);
  const [resendAt, setResendAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (phase !== 'enter') return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [phase]);

  const destination = (ch: OtpChannel) =>
    ch === 'sms' ? `SMS to ${maskPhone(phone)}` : `Email to ${hasEmail ? maskEmail(email) : ''}`;

  const send = async (ch: OtpChannel) => {
    setSending(true);
    setFormError(null);
    setUnavailable(null);
    try {
      const res = readOtpSent(await api.post<unknown>(`${BASE}/otp`, { channel: ch }));
      if (res === null) throw new Error('Unexpected reply');
      setChannel(res.channel);
      setSentBy(res.channel);
      setSentTo(res.sentTo);
      setDevOtp(res.devOtp);
      setOtp('');
      setOtpError(undefined);
      setDead(false);
      setExpiresAt(Date.now() + res.expiresInSec * 1000);
      setResendAt(Date.now() + res.resendInSec * 1000);
      setNow(Date.now());
      setPhase('enter');
    } catch (cause) {
      if (cause instanceof ApiError) {
        const code = problemCode(cause);
        if (code === 'OTP_DELIVERY_UNAVAILABLE' || cause.status === 503) {
          setUnavailable(ch);
          // Offer the other way straight away.
          if (ch === 'sms' && hasEmail) setChannel('email');
          if (ch === 'email') setChannel('sms');
          setFormError(
            ch === 'sms'
              ? `We couldn’t send a text right now.${hasEmail ? ' Get the code by email instead.' : ' Try again in a few minutes.'}`
              : 'We couldn’t send an email right now. Get the code by SMS instead.',
          );
        } else if (code === 'OTP_COOLDOWN' || cause.status === 429) {
          const wait = problemNumber(cause, 'retryAfterSec') ?? 60;
          setResendAt(Date.now() + wait * 1000);
          setNow(Date.now());
          setFormError(problemDetail(cause) ?? `Please wait ${wait} seconds before asking again.`);
        } else if (code === 'ONBOARDING_STEP_OUT_OF_ORDER') {
          onEdit(problemString(cause, 'step') === 'vehicle' ? 'vehicle' : 'details');
        } else {
          setFormError(problemDetail(cause) ?? cause.friendlyMessage);
        }
      } else {
        setFormError('We could not send a code. Try again.');
      }
    } finally {
      setSending(false);
    }
  };

  const verify = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (otp.length !== OTP_LENGTH) {
      setOtpError(`Enter the ${OTP_LENGTH}-digit code.`);
      return;
    }
    setVerifying(true);
    setOtpError(undefined);
    setFormError(null);
    try {
      const next = readOnboarding(await api.post<unknown>(`${BASE}/verify`, { otp }));
      if (next === null) throw new Error('Unexpected reply');
      onView(next);
      onSubmitted();
    } catch (cause) {
      setOtp('');
      if (cause instanceof ApiError) {
        const code = problemCode(cause);
        if (code === 'OTP_INCORRECT') {
          const left = problemNumber(cause, 'attemptsRemaining');
          if (left === 0) {
            setDead(true);
            setOtpError('No attempts left on this code. Ask for a new one.');
          } else {
            setOtpError(
              left === null
                ? 'That code is not right.'
                : `That code is not right. ${left} attempt${left === 1 ? '' : 's'} left.`,
            );
          }
        } else if (code === 'OTP_LOCKED') {
          setDead(true);
          setOtpError('Too many wrong codes. Ask for a new one.');
        } else if (code === 'OTP_INVALID') {
          setDead(true);
          setOtpError('That code has expired. Ask for a new one.');
        } else if (code === 'ONBOARDING_STEP_OUT_OF_ORDER') {
          setPhase('choose');
          setFormError(problemDetail(cause) ?? 'Ask for a code first.');
        } else {
          setFormError(problemDetail(cause) ?? cause.friendlyMessage);
        }
      } else {
        setFormError('We could not check that code. Try again.');
      }
    } finally {
      setVerifying(false);
    }
  };

  const secondsToExpiry = expiresAt === null ? null : (expiresAt - now) / 1000;
  const expired = secondsToExpiry !== null && secondsToExpiry <= 0;
  const secondsToResend = resendAt === null ? 0 : Math.max(0, (resendAt - now) / 1000);
  const canResend = secondsToResend <= 0 && !sending;
  const other: OtpChannel = sentBy === 'sms' ? 'email' : 'sms';
  const canUseOther = other === 'sms' || hasEmail;

  const summary = (
    <details className="acct-review">
      <summary>Check what you’re submitting</summary>
      <MaskedDetails view={view} onEdit={onEdit} />
    </details>
  );

  if (phase === 'choose') {
    return (
      <form
        className="shop-panel acct-card"
        onSubmit={(event) => {
          event.preventDefault();
          void send(channel);
        }}
        noValidate
      >
        <h2 className="shop-panel__title">
          <span className="shop-panel__step">3</span> Verify it’s you
        </h2>
        <p className="shop-panel__note">
          We’ll send a 6-digit code. Entering it submits your application.
        </p>

        {formError !== null ? <FormAlert>{formError}</FormAlert> : null}

        <fieldset className="acct-channels">
          <legend className="eyebrow">Where should we send the code?</legend>
          <ul className="shop-choices">
            {(['sms', 'email'] as const)
              .filter((ch) => ch === 'sms' || hasEmail)
              .map((ch) => (
                <li key={ch}>
                  <label
                    className="shop-choice"
                    data-selected={channel === ch ? 'true' : undefined}
                    data-unavailable={unavailable === ch ? 'true' : undefined}
                  >
                    <input
                      type="radio"
                      name="channel"
                      value={ch}
                      checked={channel === ch}
                      disabled={sending}
                      onChange={() => setChannel(ch)}
                    />
                    <span className="shop-choice__text">
                      <strong className="shop-choice__label">{destination(ch)}</strong>
                      <span className="shop-choice__note">
                        {ch === 'sms' ? 'A text message to your mobile' : 'To the email you gave'}
                        {unavailable === ch ? ' · not available right now' : ''}
                      </span>
                    </span>
                  </label>
                </li>
              ))}
          </ul>
        </fieldset>

        <AuthButton loading={sending} loadingLabel="Sending your code">
          Send code
        </AuthButton>
        {summary}
        <div className="acct-card__actions">
          <button type="button" className="mnd-btn mnd-btn--ghost mnd-btn--sm" onClick={() => onEdit('details')}>
            <span aria-hidden="true">←</span> Back to your details
          </button>
        </div>
      </form>
    );
  }

  return (
    <form className="shop-panel acct-card" onSubmit={(event) => void verify(event)} noValidate>
      <h2 className="shop-panel__title">
        <span className="shop-panel__step">3</span> Enter the code
      </h2>
      <p className="shop-panel__note">
        {sentBy === 'sms' ? 'Texted' : 'Emailed'} to{' '}
        <strong className="mono">{sentTo !== null && sentTo !== '' ? sentTo : destination(sentBy)}</strong>.
      </p>

      {devOtp !== null ? (
        <p className="authform__devhint">
          <span className="authform__devhint-tag">Dev only</span>
          This never appears in production. Code: <code>{devOtp}</code>
        </p>
      ) : null}

      {formError !== null ? <FormAlert>{formError}</FormAlert> : null}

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
      />

      <p className="authform__meta">
        <span>
          {dead ? (
            <>Ask for a new code.</>
          ) : expired ? (
            <>Code expired.</>
          ) : secondsToExpiry !== null ? (
            <>
              Expires in <strong>{mmss(secondsToExpiry)}</strong>
            </>
          ) : (
            <>Codes last 5 minutes.</>
          )}
        </span>
        <button
          type="button"
          className="authform__resend"
          disabled={!canResend}
          onClick={() => void send(sentBy)}
        >
          {sending ? 'Sending…' : canResend ? 'Resend code' : `Resend in ${mmss(secondsToResend)}`}
        </button>
      </p>

      {canUseOther ? (
        <p className="acct-otp-switch">
          <button
            type="button"
            className="authform__resend"
            disabled={!canResend}
            onClick={() => void send(other)}
          >
            {other === 'email' ? 'Send by email instead' : 'Send by SMS instead'}
          </button>
          {!canResend && !sending ? (
            <span className="acct-otp-switch__wait"> · in {mmss(secondsToResend)}</span>
          ) : null}
        </p>
      ) : null}

      <AuthButton
        loading={verifying}
        loadingLabel="Checking your code"
        disabled={expired || dead || otp.length !== OTP_LENGTH}
      >
        Verify and submit
      </AuthButton>
      {summary}
    </form>
  );
}

/* ═════════════════════════════ 4 · done ═══════════════════════════════ */

function DoneStep({
  view,
  onRefresh,
  refreshing,
}: {
  view: OnboardingView;
  onRefresh: () => void;
  refreshing: boolean;
}) {
  const app = view.application;
  const live = view.step === 'active' || (app?.canSwitchToDelivery ?? false);

  if (app?.kycStatus === 'rejected') {
    return (
      <section className="shop-panel acct-card acct-done" data-tone="crit">
        <h2 className="acct-done__title">Your application was not approved</h2>
        {app.kycRejectedReason !== null ? (
          <p className="acct-partner__reason">
            <strong>Reason:</strong> {app.kycRejectedReason}
          </p>
        ) : null}
        <p className="acct-done__sub">
          If something was entered wrongly, <Link href="/help">contact support</Link> and we’ll
          help you put it right.
        </p>
      </section>
    );
  }

  if (live) {
    return (
      <section className="shop-panel acct-card acct-done" data-tone="active">
        <span className="acct-done__burst" aria-hidden="true">
          <svg viewBox="0 0 48 48" width="48" height="48">
            <path
              d="M14 25 21 32 35 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </span>
        <h2 className="acct-done__title">You’re a delivery partner!</h2>
        <p className="acct-done__sub">
          Switch to delivery to go online and start taking orders near you. Your shopping
          account stays exactly as it is — switch back any time.
        </p>
        <SwitchToDelivery />
      </section>
    );
  }

  const activeBy = formatDateTime(app?.activeBy ?? null);
  return (
    <section className="shop-panel acct-card acct-done" data-tone="pending">
      <span className="acct-done__burst" aria-hidden="true">
        <svg viewBox="0 0 48 48" width="48" height="48">
          <path
            d="M14 25 21 32 35 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </span>
      <h2 className="acct-done__title">Application submitted</h2>
      <p className="acct-done__sub">
        You’ll become a delivery partner within 24 hours
        {activeBy !== null ? (
          <>
            {' '}
            — by <strong>{activeBy}</strong> at the latest
          </>
        ) : null}
        .
      </p>

      {app?.status === 'suspended' ? (
        <p className="shop-notice shop-notice--warn" role="status">
          Your delivery account is paused. <Link href="/help">Contact support</Link> to find out
          why.
        </p>
      ) : null}

      <ol className="acct-next">
        <li>
          <strong>We check your details.</strong> Your vehicle, Aadhaar, PAN and licence are
          reviewed — nothing more is needed from you.
        </li>
        <li>
          <strong>We notify you.</strong> You’ll get a notification the moment you’re activated.
        </li>
        <li>
          <strong>Tap “Switch to delivery”.</strong> It appears here and on your account page —
          then go online and start earning.
        </li>
      </ol>

      <div className="acct-card__actions">
        <button
          type="button"
          className="mnd-btn mnd-btn--outline mnd-btn--sm"
          disabled={refreshing}
          onClick={onRefresh}
        >
          {refreshing ? 'Checking…' : 'Check status'}
        </button>
        <Link href="/shop" className="mnd-btn mnd-btn--ghost mnd-btn--sm">
          Keep shopping
        </Link>
      </div>
      <MaskedDetails view={view} />
    </section>
  );
}
