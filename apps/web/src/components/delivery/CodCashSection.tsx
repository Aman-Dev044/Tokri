'use client';

/**
 * COD cash — what the rider is holding, how to hand it back, and what
 * happened to every deposit they reported.
 *
 * ── THE FIGURE IS THE SERVER'S RUNNING TOTAL ────────────────────────────────
 * `GET /delivery/cod` keeps `cashInHandPaise` itself: it rises on every COD
 * delivery and falls only when an admin verifies a deposit or nets it
 * against the wallet. It is NOT the window statement's `codCollectedPaise`
 * (cash taken over the last 30 days), which says nothing about what has
 * already been handed back. Both are shown, and they are labelled apart.
 *
 * ── REPORTING IS NOT PAYING ─────────────────────────────────────────────────
 * Submitting the form creates a `submitted` remittance. Nothing moves until
 * an admin checks it against the deposit, so the screen says "waiting to be
 * checked" rather than "paid", and the amount is shown as pending — not
 * subtracted from the cash in hand.
 *
 * ── STORE HANDOVER ONLY WHERE THERE IS A STORE TO NAME ──────────────────────
 * `store_handover` needs the store's id. A rider attached to one store has
 * exactly one answer (`profile.vendorId`), so the option appears for them
 * and is filled in. A platform-pool rider has no store picker on this
 * surface, and a free-text id box would invite a typo that strands the
 * deposit — so for them the option is simply not offered.
 */

import { useCallback, useEffect, useState, type FormEvent } from 'react';

import styles from './delivery.module.css';
import { Notice } from './Banners';
import { CardSkeleton } from './Skeletons';
import { useRider } from './RiderProvider';
import { IconWallet } from './icons';
import {
  fetchCodSummary,
  fetchRemittances,
  payoutProblem,
  rupeesToPaise,
  submitRemittance,
} from '@/lib/delivery/payouts-api';
import { dateTime, money } from '@/lib/delivery/format';
import { APP_NAME } from '@/config/brand';
import type {
  CodSummary,
  Remittance,
  RemittanceMode,
  RemittanceStatus,
} from '@/lib/delivery/types';

type Tone = 'good' | 'warn' | 'crit' | 'neutral';

const MODE_LABEL: Record<RemittanceMode, string> = {
  cash_deposit: 'Cash deposit',
  upi: 'UPI transfer',
  bank_transfer: 'Bank transfer',
  store_handover: 'Handed to my store',
};

const STATUS: Record<RemittanceStatus, { label: string; tone: Tone }> = {
  submitted: { label: 'Being checked', tone: 'warn' },
  verified: { label: 'Accepted', tone: 'good' },
  settled: { label: 'Settled', tone: 'good' },
  rejected: { label: 'Rejected', tone: 'crit' },
};

/** The modes that need a reference — `SubmitRemittanceDto`. */
function needsReference(mode: RemittanceMode): boolean {
  return mode === 'upi' || mode === 'bank_transfer';
}

export function CodCashSection({
  windowCollectedPaise,
  windowLabel,
}: {
  /** The earnings window's COD figure, shown beside the running total. */
  windowCollectedPaise: number;
  windowLabel: string;
}) {
  const { profile, wallet } = useRider();
  const storeId = profile?.vendorId ?? null;

  const [summary, setSummary] = useState<CodSummary | null>(null);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [rows, setRows] = useState<Remittance[] | null>(null);
  const [nonce, setNonce] = useState(0);
  const reload = useCallback(() => setNonce((n) => n + 1), []);

  // A COD delivery moves the balance too, so the balance is the doorbell.
  const balanceKey = wallet?.balancePaise;

  useEffect(() => {
    const controller = new AbortController();
    let live = true;

    void (async () => {
      const [summaryResult, rowsResult] = await Promise.allSettled([
        fetchCodSummary(controller.signal),
        fetchRemittances(controller.signal),
      ]);
      if (!live) return;

      if (summaryResult.status === 'fulfilled') {
        setSummary(summaryResult.value);
        setSummaryError(null);
      } else {
        setSummaryError(payoutProblem(summaryResult.reason, 'Could not load your COD cash.'));
      }
      setRows(rowsResult.status === 'fulfilled' ? rowsResult.value : []);
    })();

    return () => {
      live = false;
      controller.abort();
    };
  }, [balanceKey, nonce]);

  return (
    <>
      <section className={styles.panel} id="cod" aria-label="COD cash">
        <span className={styles.stepTag}>COD cash you are holding</span>

        {summary === null ? (
          summaryError === null ? (
            <CardSkeleton />
          ) : (
            <Notice tone="crit" title="Could not load your COD cash">
              {summaryError}
              <div>
                <button type="button" className={styles.ghost} onClick={reload}>
                  Try again
                </button>
              </div>
            </Notice>
          )
        ) : (
          <>
            <div className={styles.holdValue}>{money(summary.cashInHandPaise)}</div>
            <p className={styles.lede} style={{ fontSize: '0.9rem' }}>
              Cash on delivery you collected and have not handed back yet. It is owed to{' '}
              {APP_NAME} — it is not part of what you earned, and it cannot be withdrawn.
            </p>

            <div>
              <div className={styles.feeRow}>
                <span className={styles.feeRowLabel}>Reported, being checked</span>
                <span className={styles.feeRowValue}>
                  {money(summary.pendingRemittancePaise)}
                </span>
              </div>
              <div className={styles.feeRow}>
                <span className={styles.feeRowLabel}>Still to report</span>
                <span className={styles.feeRowValue}>{money(summary.remittablePaise)}</span>
              </div>
              <div className={styles.feeRow}>
                <span className={styles.feeRowLabel}>Collected over {windowLabel}</span>
                <span className={styles.feeRowValue}>{money(windowCollectedPaise)}</span>
              </div>
              <div className={styles.feeRow}>
                <span className={styles.feeRowLabel}>Handed back, all time</span>
                <span className={styles.feeRowValue}>
                  {money(summary.lifetimeRemittedPaise)}
                </span>
              </div>
            </div>
          </>
        )}
      </section>

      {summary === null ? null : (
        <DepositForm summary={summary} storeId={storeId} onSubmitted={reload} />
      )}

      <h2 className={styles.h2}>Deposits you reported</h2>
      {rows === null ? (
        <CardSkeleton />
      ) : rows.length === 0 ? (
        <section className={styles.panelFlat}>
          <p className={styles.lede}>
            None yet. Each deposit you report appears here until our team has checked it.
          </p>
        </section>
      ) : (
        <ul className={`${styles.rows} tkr-reveal`}>
          {rows.map((row) => {
            const status = STATUS[row.status];
            return (
              <li
                key={row.id}
                className={`${styles.row} ${row.status === 'rejected' ? styles.rowFailed : ''}`}
              >
                <div className={styles.rowMain}>
                  <div className={styles.rowTitle}>{MODE_LABEL[row.mode]}</div>
                  <div className={styles.rowMeta}>{remittanceMeta(row)}</div>
                </div>
                <div className={styles.rowSide}>
                  <div className={styles.rowValue}>{money(row.amountPaise)}</div>
                  <span className={styles.statusChip} data-tone={status.tone}>
                    {status.label}
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

function remittanceMeta(row: Remittance): string {
  const parts: string[] = [`Reported ${dateTime(row.submittedAt)}`];
  if (row.reference !== null) parts.push(`Ref ${row.reference}`);
  if (row.status === 'rejected') {
    parts.push(
      `Rejected — ${row.rejectionReason ?? 'no reason recorded'}. The cash still counts as in hand.`,
    );
  } else if (row.status === 'verified' || row.status === 'settled') {
    parts.push(`Accepted ${dateTime(row.processedAt)}`);
  }
  return parts.join(' · ');
}

/* ------------------------------------------------------------------ */
/* Report a deposit                                                    */
/* ------------------------------------------------------------------ */

function DepositForm({
  summary,
  storeId,
  onSubmitted,
}: {
  summary: CodSummary;
  storeId: string | null;
  onSubmitted: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState('');
  const [mode, setMode] = useState<RemittanceMode>('cash_deposit');
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const modes: readonly RemittanceMode[] =
    storeId === null
      ? ['cash_deposit', 'upi', 'bank_transfer']
      : ['cash_deposit', 'upi', 'bank_transfer', 'store_handover'];

  const reset = useCallback(() => {
    setAmount('');
    setMode('cash_deposit');
    setReference('');
    setNote('');
    setProblem(null);
  }, []);

  const onSubmit = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (busy) return;

      const paise = rupeesToPaise(amount);
      if (paise === null || paise < 100) {
        setProblem('Type the amount you deposited in rupees — at least ₹1.');
        return;
      }
      if (paise > summary.remittablePaise) {
        setProblem(
          summary.remittablePaise === 0
            ? 'All the COD cash you hold has already been reported.'
            : `You can report at most ${money(summary.remittablePaise)}.`,
        );
        return;
      }
      const ref = reference.trim();
      if (needsReference(mode) && (ref.length < 4 || ref.length > 64)) {
        setProblem(
          mode === 'upi'
            ? 'Add the UPI reference number from your payment app (4 to 64 characters).'
            : 'Add the bank transfer reference (UTR), 4 to 64 characters.',
        );
        return;
      }
      if (!needsReference(mode) && ref !== '' && (ref.length < 4 || ref.length > 64)) {
        setProblem('A reference is 4 to 64 characters, or leave it empty.');
        return;
      }
      if (mode === 'store_handover' && storeId === null) {
        setProblem('There is no store on your profile to hand cash to.');
        return;
      }
      const trimmedNote = note.trim();
      if (trimmedNote.length > 300) {
        setProblem('Keep the note under 300 characters.');
        return;
      }

      setBusy(true);
      setProblem(null);
      setDone(null);
      try {
        await submitRemittance({
          amountPaise: paise,
          mode,
          ...(ref === '' ? {} : { reference: ref }),
          ...(mode === 'store_handover' && storeId !== null ? { vendorId: storeId } : {}),
          ...(trimmedNote === '' ? {} : { note: trimmedNote }),
        });
        setDone(
          `${money(paise)} reported. Our team checks it against the deposit; your cash in hand drops once it is accepted.`,
        );
        reset();
        setOpen(false);
        onSubmitted();
      } catch (cause) {
        setProblem(payoutProblem(cause, 'Could not report the deposit. Try again.'));
        onSubmitted();
      } finally {
        setBusy(false);
      }
    },
    [amount, busy, mode, note, onSubmitted, reference, reset, storeId, summary.remittablePaise],
  );

  return (
    <section className={styles.panel} aria-label="Report a deposit">
      <div className={styles.feeHead}>
        <IconWallet size={20} />
        <h2 className={styles.h2}>Hand back COD cash</h2>
      </div>

      {done === null ? null : (
        <Notice tone="neutral" title="Deposit reported">
          {done}
        </Notice>
      )}

      {summary.remittablePaise <= 0 ? (
        <p className={styles.lede}>
          {summary.cashInHandPaise > 0
            ? 'Everything you hold has been reported. It drops off once our team accepts it.'
            : 'You are not holding any COD cash. Nothing to hand back.'}
        </p>
      ) : !open ? (
        <>
          <p className={styles.lede}>
            Deposited cash, paid by UPI or transferred it? Report it here so it can be
            checked and taken off what you hold.
          </p>
          <button
            type="button"
            className={styles.primary}
            onClick={() => {
              setDone(null);
              setOpen(true);
            }}
          >
            Report a deposit
          </button>
        </>
      ) : (
        <form onSubmit={(event) => void onSubmit(event)}>
          <label className={styles.fieldLabel} htmlFor="cod-amount" style={{ marginTop: 0 }}>
            Amount in rupees · up to {money(summary.remittablePaise)}
          </label>
          <input
            id="cod-amount"
            className={styles.field}
            value={amount}
            onChange={(event) => {
              setAmount(event.target.value);
              setProblem(null);
            }}
            inputMode="decimal"
            autoComplete="off"
            placeholder="₹"
            disabled={busy}
          />
          <div className={styles.topupRow}>
            <button
              type="button"
              className={styles.topupChip}
              disabled={busy}
              onClick={() => setAmount(String(summary.remittablePaise / 100))}
            >
              All {money(summary.remittablePaise)}
            </button>
          </div>

          <label className={styles.fieldLabel} htmlFor="cod-mode">
            How you handed it back
          </label>
          <select
            id="cod-mode"
            className={styles.field}
            value={mode}
            onChange={(event) => {
              const next = modes.find((value) => value === event.target.value);
              if (next !== undefined) setMode(next);
              setProblem(null);
            }}
            disabled={busy}
          >
            {modes.map((value) => (
              <option key={value} value={value}>
                {MODE_LABEL[value]}
              </option>
            ))}
          </select>

          <label className={styles.fieldLabel} htmlFor="cod-reference">
            {mode === 'upi'
              ? 'UPI reference number'
              : mode === 'bank_transfer'
                ? 'Bank reference (UTR)'
                : 'Receipt or slip number (optional)'}
          </label>
          <input
            id="cod-reference"
            className={styles.field}
            value={reference}
            onChange={(event) => setReference(event.target.value)}
            autoComplete="off"
            spellCheck={false}
            maxLength={64}
            placeholder={needsReference(mode) ? '4 to 64 characters' : 'Leave empty if none'}
            disabled={busy}
          />

          <label className={styles.fieldLabel} htmlFor="cod-note">
            Note (optional)
          </label>
          <input
            id="cod-note"
            className={styles.field}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            autoComplete="off"
            maxLength={300}
            placeholder={mode === 'store_handover' ? 'Who at the store took it' : 'Where you deposited it'}
            disabled={busy}
          />

          {problem === null ? null : (
            <div style={{ marginTop: '0.75rem' }}>
              <Notice tone="crit" title="Not reported">
                {problem}
              </Notice>
            </div>
          )}

          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', marginTop: '1rem' }}>
            <button type="submit" className={styles.primary} disabled={busy || amount === ''}>
              {busy ? 'Sending…' : 'Report deposit'}
            </button>
            <button
              type="button"
              className={styles.ghost}
              onClick={() => {
                reset();
                setOpen(false);
              }}
              disabled={busy}
            >
              Never mind
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
