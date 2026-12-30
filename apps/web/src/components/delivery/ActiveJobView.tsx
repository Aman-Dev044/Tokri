'use client';

/**
 * The job in progress — one step, one screen, one action.
 *
 *   Go to store  →  Picked up  →  Out for delivery  →  Deliver
 *
 * Each step shows only what that step needs and exactly one bottom-anchored
 * primary action. "Can't deliver" exists, but it lives in the body as a quiet
 * outline button: it must never be reachable by the same thumb sweep that
 * confirms a delivery.
 *
 * ── THE FIVE THINGS THAT MUST NOT BE GOT WRONG ──────────────────────────────
 * 1. The COD amount is the largest thing on the delivery screen. A rider who
 *    collects the wrong cash has a problem no refund fixes cleanly. It comes
 *    from `payment.codAmountPaise`, and 0 means PREPAID.
 * 2. Location tracking runs ONLY while `OUT_FOR_DELIVERY`. It is started by
 *    the status, not by arriving on this screen.
 * 3. The OTP is typed, never displayed. This app does not know it. Attempt
 *    state is nested under `otp: { attemptsUsed, attemptsRemaining, locked }`
 *    on the active order, and the API is the authority on all three.
 * 4. Every transition is a request the API may reject with 409. The rider is
 *    told what happened rather than being left on a dead button.
 * 5. A wrong code is 400 with `errors: { attemptsRemaining, locked }`; the
 *    FIFTH wrong code is 423 LOCKED, not 429. Reading 429 as the lock (the
 *    previous build did) meant the rider hit the real lock with no warning.
 *
 * ── THE PICKUP CODE ─────────────────────────────────────────────────────────
 * While the order is ASSIGNED the API sends a 4-digit `pickupCode` for the
 * rider to SHOW at the counter — the opposite of the delivery OTP, which is
 * typed and never shown. A store with `pickupHandover.required` confirms the
 * handover by typing that code, and that confirmation is what moves the
 * order to PICKED_UP; the rider's own "Picked up" tap is refused there with
 * 409 `PICKUP_HANDOVER_REQUIRED`. So on such a store the button becomes a
 * waiting state, and the screen re-reads the job every few seconds (on top
 * of the `order.status_changed` socket event) until the store has confirmed.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';

import styles from './delivery.module.css';
import { CachedBanner, FixtureBanner, Notice } from './Banners';
import { Dock, PrimaryButton } from './Dock';
import { LocationBadge } from './LocationBadge';
import { OtpEntry } from './OtpEntry';
import { PhotoProof } from './PhotoProof';
import { PlaceCard } from './PlaceCard';
import { TrackingPanel } from './TrackingPanel';
import { CardSkeleton } from './Skeletons';
import { useHideNav } from './RiderShell';
import { useRider } from './RiderProvider';
import { IconBox, IconCheck, IconClock, IconStore, IconWallet } from './icons';
import { ApiError } from '@/lib/api-client';
import { APP_NAME } from '@/config/brand';
import {
  deliverOrder,
  failDelivery,
  fetchActiveOrder,
  markOutForDelivery,
  markPickedUp,
  problemCode,
  readOtpFailure,
} from '@/lib/delivery/api';
import { distanceKm, etaMinutes, money, rupeesOnly } from '@/lib/delivery/format';
import { useLocationTracking, useTicker, useWakeLock } from '@/lib/delivery/tracking';
import {
  STEP_LABEL,
  STEP_ORDER,
  stepForStatus,
  type ActiveOrder,
  type JobStep,
} from '@/lib/delivery/types';

const FAIL_REASONS = [
  'Customer not reachable',
  'Wrong or incomplete address',
  'Customer refused the order',
  'Cannot reach the location',
] as const;

/** The OTP the customer reads out is four digits — `randomInt(0, 10_000)`. */
const OTP_LENGTH = 4;

/**
 * How often the job is re-read while the store is confirming the handover.
 * The socket usually gets there first; this is the floor for when it does not.
 */
const HANDOVER_POLL_MS = 5_000;

export function ActiveJobView({ orderId }: { orderId: string }) {
  useHideNav();
  const router = useRouter();
  /*
    `?fee=…&balance=…` is set by the confirm screen when an accept succeeds.
    It is how the rider is told what the job cost AT THE MOMENT it cost it —
    the alternative is finding the charge later in a ledger, which is exactly
    the outcome the whole fee flow exists to prevent.

    Read as a display value only: nothing is decided from it, so a
    hand-edited URL changes a sentence and nothing else.
  */
  const searchParams = useSearchParams();
  const chargedFeePaise = readPaise(searchParams.get('fee'));
  const chargedBalancePaise = readPaise(searchParams.get('balance'));
  const {
    activeOrder,
    jobIsSample,
    jobFromCache,
    loading,
    refresh,
    sampleEndpoints,
    loadError,
    setActiveOrder,
  } = useRider();

  /**
   * "I'm at the store" is a LOCAL step. The API has no ASSIGNED→at-store
   * transition, so nothing is written until the pickup is confirmed — which is
   * the real transition. Keeping it local means a mis-tap costs a tap to undo,
   * not a 409.
   */
  const [arrived, setArrived] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const [otp, setOtp] = useState('');
  const [otpWrong, setOtpWrong] = useState(false);
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  /** Overrides the server figure between a rejection and the next refresh. */
  const [attemptsOverride, setAttemptsOverride] = useState<number | null>(null);
  const [lockedOverride, setLockedOverride] = useState(false);

  const [failOpen, setFailOpen] = useState(false);
  const [done, setDone] = useState(false);

  /**
   * Set when the API refused "Picked up" with PICKUP_HANDOVER_REQUIRED. The
   * active order says the same thing in `pickupHandover.required`, but a
   * store can switch the setting on mid-job — the refusal is the newer fact.
   * `handoverDetail` is the API's own sentence, shown as it was sent.
   */
  const [handoverRefused, setHandoverRefused] = useState(false);
  const [handoverDetail, setHandoverDetail] = useState<string | null>(null);

  const job: ActiveOrder | null = activeOrder;
  const status = job?.status;
  const step: JobStep = status === undefined ? 'GO_TO_STORE' : stepForStatus(status, arrived);

  /* Tracking runs on the STATUS, never on which screen is open — from the
     moment the job is accepted, so the customer watches the ride to the
     store as well as to their door. */
  const trackingActive =
    status === 'ASSIGNED' || status === 'PICKED_UP' || status === 'OUT_FOR_DELIVERY';
  const tracking = useLocationTracking(trackingActive);
  const wakeLock = useWakeLock(job !== null && !jobIsSample);
  const now = useTicker(trackingActive || step === 'DELIVER');

  // The nested OTP block. Guarded field by field, not just object by object:
  // `job && job.otp.locked` still throws when `otp` is missing.
  const otpState = job?.otp ?? null;
  const serverAttempts = otpState?.attemptsRemaining ?? null;
  const serverLocked = otpState?.locked ?? false;
  const attemptsRemaining = attemptsOverride ?? serverAttempts;
  const locked = lockedOverride || serverLocked || attemptsRemaining === 0;

  /* A fresh server figure supersedes anything this screen was holding. */
  useEffect(() => {
    setAttemptsOverride(null);
  }, [serverAttempts]);

  /* Moving forward clears the local "arrived" flag for the next job. */
  useEffect(() => {
    if (status !== 'ASSIGNED') {
      setArrived(false);
      setHandoverRefused(false);
      setHandoverDetail(null);
    }
  }, [status]);

  const pickupCode = status === 'ASSIGNED' ? (job?.pickupCode ?? null) : null;
  /** The store must type the code, and has not yet. */
  const awaitingHandover =
    status === 'ASSIGNED' &&
    job !== null &&
    job.pickupHandover.verifiedAt === null &&
    (job.pickupHandover.required || handoverRefused);

  /*
    While the store is confirming, re-read the job every few seconds so the
    screen moves on by itself the moment the code is accepted. Only on the
    collect step — the rider is at the counter — and only while the tab is
    visible. The socket's `order.status_changed` usually wins; this is the
    floor for when it is down.
  */
  const pollingHandover = awaitingHandover && step === 'AT_STORE' && !jobIsSample;
  const pollBusy = useRef(false);
  useEffect(() => {
    if (!pollingHandover) return;
    const id = window.setInterval(() => {
      if (document.visibilityState !== 'visible' || pollBusy.current) return;
      pollBusy.current = true;
      void fetchActiveOrder()
        .then((next) => {
          if (next === null) refresh();
          else setActiveOrder(next);
        })
        .catch(() => {
          // A missed poll is not news; the next tick, or the socket, tries again.
        })
        .finally(() => {
          pollBusy.current = false;
        });
    }, HANDOVER_POLL_MS);
    return () => window.clearInterval(id);
  }, [pollingHandover, refresh, setActiveOrder]);

  const advance = useCallback(
    async (action: () => Promise<ActiveOrder | null>) => {
      if (busy || job === null) return;
      setBusy(true);
      setProblem(null);
      try {
        // Every transition answers with the refreshed order, so the screen
        // moves to whatever the API says — not to what it hoped for.
        const next = await action();
        if (next !== null) setActiveOrder(next);
        refresh();
      } catch (cause) {
        if (
          cause instanceof ApiError &&
          cause.status === 409 &&
          problemCode(cause) === 'PICKUP_HANDOVER_REQUIRED'
        ) {
          // Not a failure: this store confirms the handover itself. Switch to
          // the waiting state and let the store's confirmation move the order.
          setHandoverRefused(true);
          setHandoverDetail(cause.problem.detail ?? null);
          refresh();
        } else if (cause instanceof ApiError && cause.status === 409) {
          setProblem(`This order has already moved on. Pulling the latest from ${APP_NAME}…`);
          refresh();
        } else {
          setProblem(
            cause instanceof ApiError
              ? cause.friendlyMessage
              : 'That did not go through. Try again.',
          );
        }
      } finally {
        setBusy(false);
      }
    },
    [busy, job, refresh, setActiveOrder],
  );

  const onDeliver = useCallback(async () => {
    if (busy || job === null || otp.length !== OTP_LENGTH) return;
    setBusy(true);
    setProblem(null);
    setOtpWrong(false);
    try {
      // The OTP goes straight out and is cleared straight after. It is never
      // held, logged or compared locally.
      await deliverOrder(job.orderId, otp, photoUrl);
      setOtp('');
      setPhotoUrl(null);
      setDone(true);
      setActiveOrder(null);
      refresh();
    } catch (cause) {
      setOtp('');
      const failure = readOtpFailure(cause);
      if (failure !== null) {
        setOtpWrong(!failure.locked);
        if (failure.attemptsRemaining !== null) {
          setAttemptsOverride(failure.attemptsRemaining);
        }
        if (failure.locked) {
          setLockedOverride(true);
          setProblem(null);
        } else {
          setProblem('That code did not match. Ask the customer to read it again.');
        }
      } else {
        setProblem(
          cause instanceof ApiError
            ? cause.friendlyMessage
            : 'Could not confirm the delivery. Try again.',
        );
      }
    } finally {
      setBusy(false);
    }
  }, [busy, job, otp, photoUrl, refresh, setActiveOrder]);

  const onFail = useCallback(
    async (reason: string) => {
      if (busy || job === null) return;
      setBusy(true);
      try {
        await failDelivery(job.orderId, reason);
        setActiveOrder(null);
        setPhotoUrl(null);
        setFailOpen(false);
        refresh();
        router.push('/delivery');
      } catch (cause) {
        setProblem(
          cause instanceof ApiError
            ? cause.friendlyMessage
            : 'Could not report that. Try again.',
        );
      } finally {
        setBusy(false);
      }
    },
    [busy, job, refresh, router, setActiveOrder],
  );

  // 0 IS prepaid: the API sends 0, not null, for an order already paid for.
  const codAmount = job?.payment.codAmountPaise ?? 0;

  const stepIndex = useMemo(() => STEP_ORDER.indexOf(step), [step]);

  /* ---------------- empty / wrong-job states ---------------- */

  if (done) {
    return (
      <>
        <div className={styles.resting}>
          {/* The check draws itself inside a green disc, with two rings
              pinging out from behind it. Once — this is a moment, not a
              loop. */}
          <span className={styles.successMark} aria-hidden="true">
            <IconCheck size={56} />
          </span>
          <h1 className={styles.h1}>Delivered</h1>
          <p className={styles.lede}>
            Nice work. Your payout for this job has been added to your wallet.
          </p>
        </div>
        <Dock>
          <PrimaryButton onClick={() => router.push('/delivery')}>
            Back to offers
          </PrimaryButton>
        </Dock>
      </>
    );
  }

  if (loading && job === null) {
    return <CardSkeleton />;
  }

  if (job === null) {
    return (
      <>
        {loadError === null ? null : (
          <Notice tone="crit" title={`${APP_NAME} did not answer properly`}>
            {loadError}
          </Notice>
        )}
        <div className={`${styles.resting} ${styles.restingOff}`}>
          <IconBox size={64} className={styles.restingMark} />
          <h1 className={styles.h1}>No active delivery</h1>
          <p className={styles.lede}>
            This job is finished or was reassigned. Go back and wait for the next offer.
          </p>
        </div>
        <Dock>
          <PrimaryButton onClick={() => router.push('/delivery')}>
            Back to offers
          </PrimaryButton>
        </Dock>
      </>
    );
  }

  if (job.orderId !== orderId) {
    // A stale URL — a bookmarked job, or a back button after a reassignment.
    return (
      <>
        <Notice tone="warn" title="That is not your current delivery">
          You are on a different job now.
        </Notice>
        <Dock>
          <PrimaryButton
            onClick={() =>
              router.replace(`/delivery/active/${encodeURIComponent(job.orderId)}`)
            }
          >
            Open my current job
          </PrimaryButton>
        </Dock>
      </>
    );
  }

  /* ---------------- the job ---------------- */

  return (
    <>
      {jobIsSample ? <FixtureBanner endpoints={sampleEndpoints} onRetry={refresh} /> : null}
      {jobFromCache && !jobIsSample ? <CachedBanner onRetry={refresh} /> : null}

      {/* The rail pulses once on mount and is keyed on the step, so it pulses
          exactly once per real transition, then holds — never an ambient
          blink on a screen a rider is not browsing. */}
      <div className={styles.stepRail} key={step}>
        <div className={styles.stepPips} aria-hidden="true">
          {STEP_ORDER.map((s, index) => (
            <span
              key={s}
              className={[
                styles.stepPip,
                index < stepIndex ? styles.stepPipDone : '',
                index === stepIndex ? styles.stepPipNow : '',
              ]
                .filter(Boolean)
                .join(' ')}
            />
          ))}
        </div>
        <div className={styles.stepRailText}>
          <span className={styles.stepRailNow}>{STEP_LABEL[step]}</span>
          <span className={styles.stepRailCount}>
            Step {stepIndex + 1} of {STEP_ORDER.length}
          </span>
        </div>
        {/* The gold line fills from the step just finished to this one. The
            rail is keyed on the step, so it plays once per transition. */}
        <span className={styles.stepBar} aria-hidden="true">
          <span
            className={styles.stepBarFill}
            style={{
              ['--p' as string]: (stepIndex + 1) / STEP_ORDER.length,
              ['--p0' as string]: Math.max(0, stepIndex) / STEP_ORDER.length,
            }}
          />
        </span>
      </div>

      {/*
        The charge, named in the same breath as the job it paid for. Shown
        only on the step where the rider has just arrived from accepting;
        after that it is history and belongs in the wallet ledger.
      */}
      {chargedFeePaise !== null && step === 'GO_TO_STORE' ? (
        <div className={styles.feeNote}>
          <IconWallet size={18} />
          <span>
            Pick fee of {money(chargedFeePaise)} charged.
            {chargedBalancePaise === null
              ? ''
              : ` Wallet balance ${money(chargedBalancePaise)}.`}
          </span>
        </div>
      ) : null}

      {problem === null ? null : (
        <Notice tone="crit" title="Something went wrong">
          {problem}
        </Notice>
      )}

      {/*
        Keyed on the step, so a real transition remounts the pane and slides it
        forward exactly once. The Dock is deliberately OUTSIDE this element: it
        is `position: fixed`, and a `transform` mid-animation on an ancestor
        would make it fixed to the ANIMATING box instead of the viewport for
        the length of the transition — a fixed dock that is not actually fixed
        for 280ms. Keeping the pane's motion scoped to the scrolling content
        above the dock avoids that entirely.
      */}
      <div className={styles.stepPane} key={step}>
        {step === 'GO_TO_STORE' ? (
          <>
            <div className={styles.etaRow}>
              <span className={styles.mega}>{etaMinutes(job.etaMinutes)}</span>
              <span className={styles.megaUnit}>min to the door</span>
            </div>
            <p className={styles.lede}>
              {distanceKm(job.distanceKm)} total · you earn {money(job.payoutPaise)}
            </p>

            {pickupCode === null ? null : (
              <PickupCodeCard
                code={pickupCode}
                hint={
                  job.pickupHandover.required
                    ? 'The store types this in to hand the order over.'
                    : 'Show this at the counter if the store asks for it.'
                }
              />
            )}

            {jobIsSample ? null : <TrackingPanel orderId={job.orderId} />}

            <PlaceCard kind="pickup" place={job.pickup} showMap />
          </>
        ) : null}

        {step === 'AT_STORE' ? (
          <>
            <h1 className={styles.h1}>
              Collect {job.itemCount} item{job.itemCount === 1 ? '' : 's'}
            </h1>

            {pickupCode === null ? null : (
              <PickupCodeCard
                code={pickupCode}
                hint={
                  awaitingHandover
                    ? 'Show this code at the counter. The store types it in to hand the order over.'
                    : 'Show this code at the counter if the store asks for it.'
                }
              />
            )}

            {awaitingHandover ? (
              <>
                <div className={styles.pickupWait} role="status" aria-live="polite">
                  <IconClock size={22} />
                  <span>Waiting for the store to confirm</span>
                </div>
                <p className={styles.lede}>
                  {handoverDetail ??
                    'This store confirms the handover itself. Once they enter your code the order moves to picked up on its own — you do not need to tap anything.'}
                </p>
              </>
            ) : null}

            <section className={styles.panel}>
              <ul className={styles.items}>
                {job.items.map((item, index) => (
                  // The API sends no item id — name, qty, unit and image only.
                  // The index is the right key for a list that never reorders.
                  <li key={`${item.name}-${index}`} className={styles.item}>
                    <span className={styles.itemQty}>
                      {item.qty}
                      {item.unit === '' ? '' : ` ${item.unit}`}
                    </span>
                    <span className={styles.itemName}>{item.name}</span>
                  </li>
                ))}
                {job.items.length === 0 ? (
                  <li className={styles.item}>
                    <span className={styles.itemName}>
                      The order list did not load. Check the packed bag against order{' '}
                      {job.orderNo === '' ? 'number' : job.orderNo} with the store.
                    </span>
                  </li>
                ) : null}
              </ul>
            </section>

            <button type="button" className={styles.ghost} onClick={() => setArrived(false)}>
              Not at the store yet
            </button>
          </>
        ) : null}

        {step === 'TO_CUSTOMER' ? (
          <>
            <h1 className={styles.h1}>Ready to go</h1>
            <p className={styles.lede}>
              Starting the delivery tells the customer you are on the way. Your
              location is already being shared with them.
            </p>

            {jobIsSample ? null : <TrackingPanel orderId={job.orderId} />}

            <PlaceCard
              kind="drop"
              place={job.drop}
              phone={job.customerPhone}
              phoneLabel={job.customerName === null ? 'Call' : 'Call customer'}
            />
          </>
        ) : null}

        {step === 'DELIVER' ? (
          <>
            <LocationBadge tracking={tracking} now={now} />

            {/*
              Both parties on one map, from `GET /delivery/orders/:id/tracking`
              plus the socket: the rider, and the customer when they share.
            */}
            {jobIsSample ? null : <TrackingPanel orderId={job.orderId} />}

            <PlaceCard
              kind="drop"
              place={job.drop}
              showMap
              phone={job.customerPhone}
              phoneLabel={job.customerName === null ? 'Call' : `Call ${job.customerName}`}
            />

            {codAmount <= 0 ? (
              <div className={styles.prepaid}>
                <IconCheck size={20} /> Prepaid — collect nothing.
              </div>
            ) : (
              <div className={styles.cod}>
                <div className={styles.codLabel}>Collect cash</div>
                <div className={styles.codValue}>
                  <span className={styles.codRupee}>&#8377;</span>
                  {rupeesOnly(codAmount)}
                </div>
              </div>
            )}

            {locked ? (
              <div className={styles.locked} role="alert">
                This order is locked after too many wrong codes. Call the store or support
                — you cannot complete it from here.
              </div>
            ) : (
              <section className={styles.panelFlat}>
                <OtpEntry
                  value={otp}
                  onChange={(next) => {
                    setOtp(next);
                    setOtpWrong(false);
                  }}
                  attemptsRemaining={attemptsRemaining}
                  invalid={otpWrong}
                  disabled={busy}
                />
              </section>
            )}

            <PhotoProof orderId={job.orderId} disabled={busy} onUploaded={setPhotoUrl} />

            {failOpen ? (
              <section className={styles.panelFlat}>
                <span className={styles.stepTag}>Why can you not deliver?</span>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', marginTop: '0.5rem' }}>
                  {FAIL_REASONS.map((reason) => (
                    <button
                      key={reason}
                      type="button"
                      className={styles.linkBtn}
                      onClick={() => void onFail(reason)}
                      disabled={busy}
                    >
                      {reason}
                    </button>
                  ))}
                  <button
                    type="button"
                    className={styles.ghost}
                    onClick={() => setFailOpen(false)}
                  >
                    Never mind
                  </button>
                </div>
              </section>
            ) : (
              <button
                type="button"
                className={styles.ghost}
                onClick={() => setFailOpen(true)}
                disabled={busy}
              >
                I can&rsquo;t deliver this
              </button>
            )}
          </>
        ) : null}
      </div>

      {step === 'GO_TO_STORE' ? (
        <Dock>
          <PrimaryButton onClick={() => setArrived(true)}>
            <IconStore size={24} /> I&rsquo;m at the store
          </PrimaryButton>
        </Dock>
      ) : null}

      {step === 'AT_STORE' ? (
        <Dock>
          {awaitingHandover ? (
            // Not a button that fails on tap: the store's confirmation is the
            // transition here, so the rider is told what is happening instead.
            <PrimaryButton disabled>
              <IconClock size={24} /> Waiting for the store
            </PrimaryButton>
          ) : (
            <PrimaryButton
              onClick={() => void advance(() => markPickedUp(job.orderId))}
              disabled={busy}
            >
              <IconCheck size={24} /> {busy ? 'Saving…' : 'Picked up'}
            </PrimaryButton>
          )}
        </Dock>
      ) : null}

      {step === 'TO_CUSTOMER' ? (
        <Dock>
          <PrimaryButton
            onClick={() => void advance(() => markOutForDelivery(job.orderId))}
            disabled={busy}
          >
            {busy ? 'Starting…' : 'Start delivery'}
          </PrimaryButton>
        </Dock>
      ) : null}

      {step === 'DELIVER' ? (
        <Dock>
          <PrimaryButton
            onClick={() => void onDeliver()}
            disabled={busy || locked || otp.length !== OTP_LENGTH}
          >
            <IconCheck size={24} />
            {busy ? 'Confirming…' : 'Confirm delivery'}
          </PrimaryButton>
        </Dock>
      ) : null}

      {/* Honest about the PWA, once, at the bottom of the live step. */}
      {trackingActive && !wakeLock.supported ? (
        <p className={styles.lede} style={{ fontSize: '0.85rem' }}>
          This browser cannot keep the screen awake. Your phone may lock, and location
          updates stop when it does.
        </p>
      ) : null}
    </>
  );
}

/**
 * The code the rider holds up at the counter. Big, mono, spaced like a PIN,
 * and announced to a screen reader as separate digits rather than as "four
 * thousand two hundred and seven".
 */
function PickupCodeCard({ code, hint }: { code: string; hint: string }) {
  return (
    <section className={styles.pickupCode} aria-label="Pickup code">
      <span className={styles.pickupCodeLabel}>Pickup code</span>
      <span className={styles.pickupCodeValue} aria-label={code.split('').join(' ')}>
        {code}
      </span>
      <p className={styles.lede}>{hint}</p>
    </section>
  );
}

/**
 * A query-string paise value, or null.
 *
 * Integers only, non-negative, and capped well above any plausible fee — a
 * hand-edited URL should change a sentence, never produce `₹NaN` or a
 * nonsense figure the rider might believe.
 */
function readPaise(raw: string | null): number | null {
  if (raw === null || !/^\d{1,9}$/.test(raw)) return null;
  const value = Number.parseInt(raw, 10);
  return Number.isSafeInteger(value) ? value : null;
}
