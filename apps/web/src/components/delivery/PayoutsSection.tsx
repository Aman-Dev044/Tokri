'use client';

/**
 * Getting paid — what can be withdrawn, where it goes, and what happened to
 * every request so far. Rendered inside the wallet screen.
 *
 * ── WITHDRAWABLE IS NOT THE BALANCE ─────────────────────────────────────────
 * COD cash is credited into the balance like any other delivery, but it is
 * the platform's money until it has been deposited. So the API reports
 * `withdrawablePaise = balance − COD cash in hand`, and this screen prints
 * that subtraction line by line instead of a single number a rider has to
 * take on trust. The arithmetic is the SERVER's; nothing is re-derived here.
 *
 * ── A DISABLED BUTTON ALWAYS SAYS WHY ───────────────────────────────────────
 * `GET /delivery/wallet/withdrawals/summary` answers `canWithdraw` and a
 * machine-readable `blockedReason`. Each reason becomes one plain sentence
 * that names the thing to do next — verification, a payout account, the
 * request already in flight, or the minimum — rather than a button that
 * silently does nothing, or one that fails after the tap.
 *
 * ── THE ACCOUNT NUMBER IS TYPED ONCE AND FORGOTTEN ──────────────────────────
 * It goes into the PUT body and is cleared from state the moment the save
 * lands. Everything shown afterwards is the masked copy the API returns. It
 * is typed twice, because a single transposed digit sends a real payout to
 * a stranger and there is no undo for that.
 */

import Link from 'next/link';
import { useCallback, useEffect, useState, type FormEvent } from 'react';

import styles from './delivery.module.css';
import { Notice } from './Banners';
import { CardSkeleton } from './Skeletons';
import { useRider } from './RiderProvider';
import { IconCheck, IconShield, IconWallet } from './icons';
import {
  ACCOUNT_NUMBER_RE,
  IFSC_RE,
  MAX_WITHDRAWAL_PAISE,
  UPI_ID_RE,
  cancelWithdrawal,
  fetchWithdrawalSummary,
  fetchWithdrawals,
  payoutProblem,
  requestWithdrawal,
  rupeesToPaise,
  savePayoutAccount,
} from '@/lib/delivery/payouts-api';
import { dateTime, money } from '@/lib/delivery/format';
import type {
  PayoutAccount,
  PayoutAccountInput,
  PayoutMethod,
  Withdrawal,
  WithdrawalBlock,
  WithdrawalDestination,
  WithdrawalStatus,
  WithdrawalSummary,
} from '@/lib/delivery/types';

type Tone = 'good' | 'warn' | 'crit' | 'neutral';

const WITHDRAWAL_STATUS: Record<WithdrawalStatus, { label: string; tone: Tone }> = {
  requested: { label: 'Requested', tone: 'warn' },
  paid: { label: 'Paid', tone: 'good' },
  rejected: { label: 'Rejected', tone: 'crit' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
};

/** One sentence per refusal, each naming the next thing to do. */
function blockedSentence(reason: WithdrawalBlock | null, summary: WithdrawalSummary): string {
  switch (reason) {
    case 'KYC_NOT_VERIFIED':
      return 'Withdrawals open once your documents are verified.';
    case 'RIDER_SUSPENDED':
      return 'Your delivery profile is suspended, so withdrawals are paused. Contact support.';
    case 'PAYOUT_ACCOUNT_REQUIRED':
      return 'Add the bank account or UPI id you want to be paid to — the form is just below.';
    case 'WITHDRAWAL_PENDING':
      return 'You already have a withdrawal on its way. You can ask for another once it is paid, or cancel it to change the amount.';
    case 'BELOW_MIN_WITHDRAWAL':
      return summary.codCashInHandPaise > 0
        ? `You can withdraw once at least ${money(summary.minWithdrawalPaise)} is withdrawable. COD cash you are holding counts only after it is deposited.`
        : `You can withdraw once at least ${money(summary.minWithdrawalPaise)} is withdrawable.`;
    default:
      return 'Withdrawals are not available right now.';
  }
}

/** "HDFC Bank ••6789" / "UPI ravi@okhdfcbank". Never a whole number. */
export function destinationLabel(destination: WithdrawalDestination): string {
  if (destination.method === 'upi') {
    return destination.upiId === null ? 'UPI' : `UPI ${destination.upiId}`;
  }
  const tail =
    destination.accountNumberMasked === null
      ? ''
      : ` ••${destination.accountNumberMasked.slice(-4)}`;
  return `${destination.bankName ?? 'Bank account'}${tail}`;
}

export function PayoutsSection() {
  const { wallet, refresh } = useRider();

  const [summary, setSummary] = useState<WithdrawalSummary | null>(null);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [history, setHistory] = useState<Withdrawal[] | null>(null);
  const [nonce, setNonce] = useState(0);
  const reload = useCallback(() => setNonce((n) => n + 1), []);

  // Re-read whenever the balance moves (a delivery, a charge, a payout
  // landing over the socket) as well as after this section's own writes.
  const balanceKey = wallet?.balancePaise;

  useEffect(() => {
    const controller = new AbortController();
    let live = true;

    void (async () => {
      const [summaryResult, historyResult] = await Promise.allSettled([
        fetchWithdrawalSummary(controller.signal),
        fetchWithdrawals(controller.signal),
      ]);
      if (!live) return;

      if (summaryResult.status === 'fulfilled') {
        setSummary(summaryResult.value);
        setSummaryError(null);
      } else {
        setSummaryError(
          payoutProblem(summaryResult.reason, 'Could not load what you can withdraw.'),
        );
      }
      // A failed history read is an empty list with no claim attached — the
      // figures above it are still true.
      setHistory(historyResult.status === 'fulfilled' ? historyResult.value : []);
    })();

    return () => {
      live = false;
      controller.abort();
    };
  }, [balanceKey, nonce]);

  /** After any write: this section, and the wallet + ledger above it. */
  const afterWrite = useCallback(() => {
    reload();
    refresh();
  }, [reload, refresh]);

  if (summary === null) {
    return summaryError === null ? (
      <CardSkeleton />
    ) : (
      <Notice tone="crit" title="Could not load withdrawals">
        {summaryError}
        <div>
          <button type="button" className={styles.ghost} onClick={reload}>
            Try again
          </button>
        </div>
      </Notice>
    );
  }

  return (
    <>
      <WithdrawPanel summary={summary} onChanged={afterWrite} />
      <PayoutAccountCard
        account={summary.payoutAccount}
        onSaved={(account) => {
          setSummary((prev) => (prev === null ? prev : { ...prev, payoutAccount: account }));
          reload();
        }}
      />
      <WithdrawalHistory rows={history} />
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Withdraw                                                            */
/* ------------------------------------------------------------------ */

function WithdrawPanel({
  summary,
  onChanged,
}: {
  summary: WithdrawalSummary;
  onChanged: () => void;
}) {
  const [amount, setAmount] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState<Withdrawal | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);

  const pending = summary.pendingWithdrawal;
  const ceiling = Math.min(summary.withdrawablePaise, MAX_WITHDRAWAL_PAISE);

  const onSubmit = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (busy) return;

      const paise = rupeesToPaise(amount);
      if (paise === null || paise <= 0) {
        setProblem('Type an amount in rupees, like 500 or 500.50.');
        return;
      }
      if (paise < summary.minWithdrawalPaise) {
        setProblem(`The smallest withdrawal is ${money(summary.minWithdrawalPaise)}.`);
        return;
      }
      if (paise > MAX_WITHDRAWAL_PAISE) {
        setProblem(`One request can be at most ${money(MAX_WITHDRAWAL_PAISE)}.`);
        return;
      }
      if (paise > summary.withdrawablePaise) {
        setProblem(`You can withdraw at most ${money(summary.withdrawablePaise)} right now.`);
        return;
      }

      setBusy(true);
      setProblem(null);
      setDone(null);
      try {
        const row = await requestWithdrawal(paise);
        setAmount('');
        setDone(row);
        onChanged();
      } catch (cause) {
        setProblem(payoutProblem(cause, 'Could not request the withdrawal. Try again.'));
        // The refusal may mean the summary is stale (a payout landed, the
        // minimum changed) — re-read so the screen matches the server.
        onChanged();
      } finally {
        setBusy(false);
      }
    },
    [amount, busy, summary.minWithdrawalPaise, summary.withdrawablePaise, onChanged],
  );

  const onCancel = useCallback(async () => {
    if (busy || pending === null) return;
    setBusy(true);
    setProblem(null);
    setDone(null);
    try {
      await cancelWithdrawal(pending.id);
      setConfirmCancel(false);
      onChanged();
    } catch (cause) {
      setConfirmCancel(false);
      setProblem(payoutProblem(cause, 'Could not cancel the withdrawal. Try again.'));
      onChanged();
    } finally {
      setBusy(false);
    }
  }, [busy, pending, onChanged]);

  return (
    <section className={styles.panel} aria-label="Withdraw">
      <div className={styles.feeHead}>
        <IconWallet size={20} />
        <h2 className={styles.h2}>Withdraw</h2>
      </div>

      <div>
        <span className={styles.stepTag}>You can withdraw</span>
        <div className={styles.feeAmount}>{money(summary.withdrawablePaise)}</div>
      </div>

      {/* The subtraction, printed. The server did it; the rider can check it. */}
      <div>
        <div className={styles.feeRow}>
          <span className={styles.feeRowLabel}>Wallet balance</span>
          <span className={styles.feeRowValue}>{money(summary.balancePaise)}</span>
        </div>
        <div className={styles.feeRow}>
          <span className={styles.feeRowLabel}>COD cash you are holding</span>
          <span className={`${styles.feeRowValue} ${styles.amountDebit}`}>
            {summary.codCashInHandPaise > 0
              ? `−${money(summary.codCashInHandPaise)}`
              : money(0)}
          </span>
        </div>
        <div className={styles.feeRow}>
          <span className={styles.feeRowLabel}>Withdrawable</span>
          <span className={styles.feeRowValue}>{money(summary.withdrawablePaise)}</span>
        </div>
        <div className={styles.feeRow}>
          <span className={styles.feeRowLabel}>Withdrawn so far</span>
          <span className={styles.feeRowValue}>{money(summary.lifetimeWithdrawnPaise)}</span>
        </div>
      </div>

      {summary.codCashInHandPaise > 0 ? (
        <p className={styles.lede}>
          COD cash belongs to the platform until you deposit it, so it cannot be
          withdrawn.{' '}
          <Link href="/delivery/earnings#cod" className={styles.inlineLink}>
            Report a deposit
          </Link>
        </p>
      ) : null}

      {done === null ? null : (
        <Notice tone="neutral" title="Withdrawal requested">
          {money(done.amountPaise)} is held from your wallet and will be sent to{' '}
          {destinationLabel(done.destination)}. You will see the bank reference here once
          it is paid.
        </Notice>
      )}

      {problem === null ? null : (
        <Notice tone="crit" title="Not withdrawn">
          {problem}
        </Notice>
      )}

      {/* ── The request already in flight ─────────────────────────────── */}
      {pending === null ? null : (
        <div className={styles.panelFlat}>
          <div className={styles.feeRow} style={{ borderTop: 'none', paddingTop: 0 }}>
            <span className={styles.feeRowLabel}>
              On its way to {destinationLabel(pending.destination)}
            </span>
            <span className={styles.feeRowValue}>{money(pending.amountPaise)}</span>
          </div>
          <p className={styles.lede}>
            Requested {dateTime(pending.requestedAt)}. Our team sends it to your account
            and records the bank reference.
          </p>
          {confirmCancel ? (
            <div className={styles.choiceRow}>
              <button
                type="button"
                className={styles.ghost}
                onClick={() => setConfirmCancel(false)}
                disabled={busy}
              >
                Keep it
              </button>
              <button
                type="button"
                className={styles.linkBtn}
                onClick={() => void onCancel()}
                disabled={busy}
              >
                {busy ? 'Cancelling…' : `Yes, cancel ${money(pending.amountPaise)}`}
              </button>
            </div>
          ) : (
            <button
              type="button"
              className={styles.ghost}
              onClick={() => setConfirmCancel(true)}
              disabled={busy}
            >
              Cancel this withdrawal
            </button>
          )}
        </div>
      )}

      {/* ── Ask, or be told why not ───────────────────────────────────── */}
      {summary.canWithdraw ? (
        <form onSubmit={(event) => void onSubmit(event)}>
          <label className={styles.fieldLabel} htmlFor="withdraw-amount" style={{ marginTop: 0 }}>
            Amount in rupees · minimum {money(summary.minWithdrawalPaise)}
          </label>
          <input
            id="withdraw-amount"
            className={styles.field}
            value={amount}
            onChange={(event) => {
              setAmount(event.target.value);
              setProblem(null);
            }}
            inputMode="decimal"
            autoComplete="off"
            placeholder={`₹${Math.floor(summary.minWithdrawalPaise / 100)}`}
            disabled={busy}
          />
          <div className={styles.topupRow}>
            <button
              type="button"
              className={styles.topupChip}
              disabled={busy}
              onClick={() => setAmount(String(ceiling / 100))}
            >
              All {money(ceiling)}
            </button>
          </div>
          <button type="submit" className={styles.primary} disabled={busy || amount === ''}>
            {busy ? 'Requesting…' : 'Withdraw'}
          </button>
          {summary.payoutAccount === null ? null : (
            <p className={styles.lede} style={{ marginTop: '0.75rem' }}>
              The amount is held from your wallet now and sent to{' '}
              {destinationLabel(summary.payoutAccount)}.
            </p>
          )}
        </form>
      ) : (
        <Notice tone="neutral" title="You cannot withdraw yet">
          {blockedSentence(summary.blockedReason, summary)}
          {summary.blockedReason === 'KYC_NOT_VERIFIED' ? (
            <>
              {' '}
              <Link href="/delivery/profile" className={styles.inlineLink}>
                Verification
              </Link>
            </>
          ) : null}
        </Notice>
      )}
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Payout account                                                      */
/* ------------------------------------------------------------------ */

interface AccountDraft {
  method: PayoutMethod;
  holder: string;
  accountNumber: string;
  accountNumberAgain: string;
  ifsc: string;
  bankName: string;
  upiId: string;
}

function draftFrom(account: PayoutAccount | null): AccountDraft {
  return {
    method: account?.method ?? 'bank',
    holder: account?.accountHolderName ?? '',
    // Never prefilled: the app only ever holds the masked copy.
    accountNumber: '',
    accountNumberAgain: '',
    ifsc: account?.ifsc ?? '',
    bankName: account?.bankName ?? '',
    upiId: account?.upiId ?? '',
  };
}

/** The DTO's rules, checked before anything is sent. */
function readAccountDraft(
  draft: AccountDraft,
): { ok: true; value: PayoutAccountInput } | { ok: false; problem: string } {
  const holder = draft.holder.trim();
  if (holder.length < 2 || holder.length > 80) {
    return { ok: false, problem: 'Type the account holder’s name as the bank or UPI app shows it.' };
  }

  if (draft.method === 'upi') {
    const upiId = draft.upiId.trim().toLowerCase();
    if (!UPI_ID_RE.test(upiId)) {
      return { ok: false, problem: 'A UPI id looks like name@bank — for example ravi@okhdfcbank.' };
    }
    return { ok: true, value: { method: 'upi', accountHolderName: holder, upiId } };
  }

  const accountNumber = draft.accountNumber.replace(/\s/g, '');
  if (!ACCOUNT_NUMBER_RE.test(accountNumber)) {
    return { ok: false, problem: 'A bank account number is 9 to 18 digits.' };
  }
  if (accountNumber !== draft.accountNumberAgain.replace(/\s/g, '')) {
    return { ok: false, problem: 'The two account numbers do not match. Type them again.' };
  }
  const ifsc = draft.ifsc.trim().toUpperCase();
  if (!IFSC_RE.test(ifsc)) {
    return {
      ok: false,
      problem: 'An IFSC is 11 characters: four letters, a zero, then six letters or digits — like HDFC0001234.',
    };
  }
  const bankName = draft.bankName.trim();
  if (bankName !== '' && (bankName.length < 2 || bankName.length > 80)) {
    return { ok: false, problem: 'The bank name is 2 to 80 characters, or leave it empty.' };
  }
  return {
    ok: true,
    value: {
      method: 'bank',
      accountHolderName: holder,
      accountNumber,
      ifsc,
      ...(bankName === '' ? {} : { bankName }),
    },
  };
}

function PayoutAccountCard({
  account,
  onSaved,
}: {
  account: PayoutAccount | null;
  onSaved: (account: PayoutAccount) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<AccountDraft>(() => draftFrom(account));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const set = useCallback(
    <K extends keyof AccountDraft>(key: K, value: AccountDraft[K]) =>
      setDraft((prev) => ({ ...prev, [key]: value })),
    [],
  );

  const open = useCallback(() => {
    setDraft(draftFrom(account));
    setProblem(null);
    setSaved(false);
    setEditing(true);
  }, [account]);

  const close = useCallback(() => {
    // The typed number goes with the form.
    setDraft(draftFrom(null));
    setProblem(null);
    setEditing(false);
  }, []);

  const onSubmit = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (busy) return;
      const parsed = readAccountDraft(draft);
      if (!parsed.ok) {
        setProblem(parsed.problem);
        return;
      }
      setBusy(true);
      setProblem(null);
      try {
        const next = await savePayoutAccount(parsed.value);
        // Cleared IMMEDIATELY. From here the only copy is the masked one.
        setDraft(draftFrom(null));
        setEditing(false);
        setSaved(true);
        onSaved(next);
      } catch (cause) {
        setProblem(payoutProblem(cause, 'Could not save the account. Try again.'));
      } finally {
        setBusy(false);
      }
    },
    [busy, draft, onSaved],
  );

  return (
    <section className={styles.panel} aria-label="Payout account">
      <div className={styles.feeHead}>
        <IconShield size={20} />
        <h2 className={styles.h2}>Payout account</h2>
      </div>

      {saved && !editing ? (
        <p className={styles.lede}>
          <IconCheck size={16} /> Saved. New withdrawals go here.
        </p>
      ) : null}

      {editing ? null : account === null ? (
        <>
          <p className={styles.lede}>
            Withdrawals are paid to one bank account or UPI id. Add yours to start
            withdrawing.
          </p>
          <button type="button" className={styles.primary} onClick={open}>
            Add payout account
          </button>
        </>
      ) : (
        <>
          <div>
            <div className={styles.feeRow}>
              <span className={styles.feeRowLabel}>Paid by</span>
              <span className={styles.feeRowValue}>
                {account.method === 'upi' ? 'UPI' : 'Bank transfer'}
              </span>
            </div>
            <div className={styles.feeRow}>
              <span className={styles.feeRowLabel}>Name</span>
              <span className={styles.feeRowValue}>{account.accountHolderName || '—'}</span>
            </div>
            {account.method === 'upi' ? (
              <div className={styles.feeRow}>
                <span className={styles.feeRowLabel}>UPI id</span>
                <span className={styles.feeRowValue}>{account.upiId ?? '—'}</span>
              </div>
            ) : (
              <>
                <div className={styles.feeRow}>
                  <span className={styles.feeRowLabel}>Account</span>
                  <span className={styles.feeRowValue}>
                    {account.accountNumberMasked ?? '—'}
                  </span>
                </div>
                <div className={styles.feeRow}>
                  <span className={styles.feeRowLabel}>IFSC</span>
                  <span className={styles.feeRowValue}>{account.ifsc ?? '—'}</span>
                </div>
                {account.bankName === null ? null : (
                  <div className={styles.feeRow}>
                    <span className={styles.feeRowLabel}>Bank</span>
                    <span className={styles.feeRowValue}>{account.bankName}</span>
                  </div>
                )}
              </>
            )}
          </div>
          <button type="button" className={styles.ghost} onClick={open}>
            Change payout account
          </button>
        </>
      )}

      {editing ? (
        <form onSubmit={(event) => void onSubmit(event)}>
          <div className={styles.topupRow} role="group" aria-label="Paid by">
            <button
              type="button"
              className={styles.topupChip}
              aria-pressed={draft.method === 'bank'}
              onClick={() => set('method', 'bank')}
              disabled={busy}
            >
              Bank account
            </button>
            <button
              type="button"
              className={styles.topupChip}
              aria-pressed={draft.method === 'upi'}
              onClick={() => set('method', 'upi')}
              disabled={busy}
            >
              UPI
            </button>
          </div>

          <label className={styles.fieldLabel} htmlFor="payout-holder">
            Account holder name
          </label>
          <input
            id="payout-holder"
            className={styles.field}
            value={draft.holder}
            onChange={(event) => set('holder', event.target.value)}
            autoComplete="name"
            maxLength={80}
            placeholder="As your bank shows it"
            disabled={busy}
          />

          {draft.method === 'upi' ? (
            <>
              <label className={styles.fieldLabel} htmlFor="payout-upi">
                UPI id
              </label>
              <input
                id="payout-upi"
                className={styles.field}
                value={draft.upiId}
                onChange={(event) => set('upiId', event.target.value.toLowerCase())}
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                inputMode="email"
                placeholder="name@bank"
                disabled={busy}
              />
            </>
          ) : (
            <>
              <label className={styles.fieldLabel} htmlFor="payout-account">
                Account number
              </label>
              <input
                id="payout-account"
                className={styles.field}
                value={draft.accountNumber}
                onChange={(event) => set('accountNumber', event.target.value)}
                inputMode="numeric"
                // Never offered to the browser's autofill store.
                autoComplete="off"
                spellCheck={false}
                maxLength={22}
                placeholder="9 to 18 digits"
                disabled={busy}
              />

              <label className={styles.fieldLabel} htmlFor="payout-account-again">
                Account number again
              </label>
              <input
                id="payout-account-again"
                className={styles.field}
                value={draft.accountNumberAgain}
                onChange={(event) => set('accountNumberAgain', event.target.value)}
                onPaste={(event) => event.preventDefault()}
                inputMode="numeric"
                autoComplete="off"
                spellCheck={false}
                maxLength={22}
                placeholder="Type it once more"
                disabled={busy}
              />

              <label className={styles.fieldLabel} htmlFor="payout-ifsc">
                IFSC
              </label>
              <input
                id="payout-ifsc"
                className={styles.field}
                value={draft.ifsc}
                onChange={(event) => set('ifsc', event.target.value.toUpperCase())}
                autoComplete="off"
                spellCheck={false}
                maxLength={11}
                placeholder="HDFC0001234"
                disabled={busy}
              />

              <label className={styles.fieldLabel} htmlFor="payout-bank">
                Bank name (optional)
              </label>
              <input
                id="payout-bank"
                className={styles.field}
                value={draft.bankName}
                onChange={(event) => set('bankName', event.target.value)}
                autoComplete="off"
                maxLength={80}
                placeholder="HDFC Bank"
                disabled={busy}
              />
            </>
          )}

          {problem === null ? null : (
            <div style={{ marginTop: '0.75rem' }}>
              <Notice tone="crit" title="Check what you typed">
                {problem}
              </Notice>
            </div>
          )}

          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', marginTop: '1rem' }}>
            <button type="submit" className={styles.primary} disabled={busy}>
              {busy ? 'Saving…' : 'Save payout account'}
            </button>
            <button type="button" className={styles.ghost} onClick={close} disabled={busy}>
              Never mind
            </button>
          </div>

          <p className={styles.lede} style={{ marginTop: '0.75rem' }}>
            Only the last four digits are ever shown back. Changing this does not
            redirect a withdrawal already requested — that one goes where it was sent.
          </p>
        </form>
      ) : null}
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* History                                                             */
/* ------------------------------------------------------------------ */

function withdrawalMeta(row: Withdrawal): string {
  switch (row.status) {
    case 'paid':
      return [
        `Paid ${dateTime(row.processedAt)}`,
        row.utr === null ? null : `UTR ${row.utr}`,
      ]
        .filter(Boolean)
        .join(' · ');
    case 'rejected':
      return `Rejected ${dateTime(row.processedAt)} — ${
        row.rejectionReason ?? 'no reason recorded'
      }. The amount is back in your wallet.`;
    case 'cancelled':
      return `Cancelled ${dateTime(row.processedAt)} · back in your wallet`;
    default:
      return `Requested ${dateTime(row.requestedAt)}`;
  }
}

function WithdrawalHistory({ rows }: { rows: Withdrawal[] | null }) {
  return (
    <>
      <h2 className={styles.h2}>Withdrawals</h2>
      {rows === null ? (
        <CardSkeleton />
      ) : rows.length === 0 ? (
        <section className={styles.panel}>
          <p className={styles.lede}>
            No withdrawals yet. Each request appears here with its status, and the bank
            reference once it is paid.
          </p>
        </section>
      ) : (
        <ul className={`${styles.rows} tkr-reveal`}>
          {rows.map((row) => {
            const status = WITHDRAWAL_STATUS[row.status];
            return (
              <li
                key={row.id}
                className={`${styles.row} ${row.status === 'rejected' ? styles.rowFailed : ''}`}
              >
                <div className={styles.rowMain}>
                  <div className={styles.rowTitle}>To {destinationLabel(row.destination)}</div>
                  <div className={styles.rowMeta}>{withdrawalMeta(row)}</div>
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
