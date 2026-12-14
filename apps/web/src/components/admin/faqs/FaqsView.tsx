'use client';

/**
 * THE HELP CENTRE — the questions and answers every app shows.
 *
 *   GET /admin/support/faqs  → FaqView[]  every question, for every app
 *   PUT /admin/support/faqs  { faqs: [{ category, question, answer, audience }] }
 *                            → FaqView[]  a FULL replacement, in display order
 *
 * The customer app reads `GET /support/faqs?audience=customer`, the rider and
 * store apps their own audience, and each also gets the `all` rows. Until the
 * first save here, the API serves its built-in set — which is what this page
 * shows on a fresh install, so the first save is an edit of real text, not a
 * blank page.
 *
 * ── ONE LIST, SAVED WHOLE ──────────────────────────────────────────────────
 * The endpoint replaces the list, so this page edits a local copy and sends
 * it in one PUT. Move, delete and add are free until then; Discard puts the
 * server's list back. `id` is positional (`faq-1`…) and is never sent — the
 * DTO does not take one.
 *
 * ── NO FIXTURE ─────────────────────────────────────────────────────────────
 * There is deliberately no sample list behind this page. Sample answers on an
 * editor would be one Save away from overwriting the real help centre.
 */

import { useEffect, useMemo, useState } from 'react';

import { AdminPage, AdminSection, EmptyState } from '@/components/admin';
import { useAdminMutation, useAdminQuery } from '@/hooks';

import shared from '../_shared-pages/pages.module.css';
import styles from './faqs.module.css';

const ENDPOINT = '/admin/support/faqs';

const CATEGORIES = ['orders', 'payments', 'delivery', 'account', 'stores', 'other'] as const;
type FaqCategory = (typeof CATEGORIES)[number];

const AUDIENCES = ['all', 'customer', 'delivery', 'vendor'] as const;
type FaqAudience = (typeof AUDIENCES)[number];

const CATEGORY_LABEL: Record<FaqCategory, string> = {
  orders: 'Orders',
  payments: 'Payments',
  delivery: 'Delivery',
  account: 'Account',
  stores: 'Stores',
  other: 'Other',
};

const AUDIENCE_LABEL: Record<FaqAudience, string> = {
  all: 'Every app',
  customer: 'Customer app',
  delivery: 'Rider app',
  vendor: 'Store app',
};

/** `ReplaceFaqsDto` / `FaqDto` limits. The API re-checks every one. */
const MAX_FAQS = 100;
const QUESTION = { min: 5, max: 200 };
const ANSWER = { min: 5, max: 2000 };

/** Exactly what the endpoint returns. */
interface FaqView {
  id: string;
  category: FaqCategory;
  question: string;
  answer: string;
  audience: FaqAudience;
}

/** One row being edited. `key` is local and never sent. */
interface Row {
  key: string;
  category: FaqCategory;
  question: string;
  answer: string;
  audience: FaqAudience;
}

interface ReplaceBody {
  faqs: { category: FaqCategory; question: string; answer: string; audience: FaqAudience }[];
}

function toRows(faqs: readonly FaqView[] | null): Row[] {
  return (faqs ?? []).map((faq) => ({
    key: faq.id,
    category: faq.category,
    question: faq.question,
    answer: faq.answer,
    audience: faq.audience,
  }));
}

function toBody(rows: readonly Row[]): ReplaceBody {
  return {
    faqs: rows.map((row) => ({
      category: row.category,
      question: row.question.trim(),
      answer: row.answer.trim(),
      audience: row.audience,
    })),
  };
}

interface RowErrors {
  question?: string;
  answer?: string;
}

function validate(row: Row): RowErrors {
  const errors: RowErrors = {};
  const question = row.question.trim().length;
  const answer = row.answer.trim().length;
  if (question < QUESTION.min) errors.question = `At least ${QUESTION.min} characters.`;
  else if (question > QUESTION.max) errors.question = `At most ${QUESTION.max} characters.`;
  if (answer < ANSWER.min) errors.answer = `At least ${ANSWER.min} characters.`;
  else if (answer > ANSWER.max) errors.answer = `At most ${ANSWER.max} characters.`;
  return errors;
}

const isValid = (errors: RowErrors) => errors.question === undefined && errors.answer === undefined;

let nextKey = 0;

export function FaqsView() {
  const query = useAdminQuery<FaqView[]>(ENDPOINT);
  const save = useAdminMutation<ReplaceBody, FaqView[]>(ENDPOINT, 'PUT');

  /* The server's list as last seen — from the GET, or from the PUT's own
     answer, so a save does not flash the old list while the refetch lands. */
  const [base, setBase] = useState<FaqView[] | null>(null);
  useEffect(() => {
    if (Array.isArray(query.data)) setBase(query.data);
  }, [query.data]);

  const [draft, setDraft] = useState<Row[] | null>(null);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<string | null>(null);

  const baseRows = useMemo(() => toRows(base), [base]);
  const rows = draft ?? baseRows;
  const errors = useMemo(() => rows.map(validate), [rows]);
  const invalidCount = errors.filter((error) => !isValid(error)).length;
  const dirty =
    draft !== null && JSON.stringify(toBody(draft)) !== JSON.stringify(toBody(baseRows));

  function edit(change: (current: Row[]) => Row[]) {
    setDraft((previous) => change(previous ?? baseRows));
    setSavedAt(null);
  }

  function patch(key: string, next: Partial<Row>) {
    edit((current) => current.map((row) => (row.key === key ? { ...row, ...next } : row)));
  }

  function move(index: number, by: -1 | 1) {
    edit((current) => {
      const target = index + by;
      if (target < 0 || target >= current.length) return current;
      const copy = [...current];
      const [row] = copy.splice(index, 1);
      if (row !== undefined) copy.splice(target, 0, row);
      return copy;
    });
  }

  function remove(key: string) {
    edit((current) => current.filter((row) => row.key !== key));
    if (openKey === key) setOpenKey(null);
  }

  function add() {
    nextKey += 1;
    const key = `new-${nextKey}`;
    edit((current) => [
      ...current,
      { key, category: 'orders', audience: 'all', question: '', answer: '' },
    ]);
    setOpenKey(key);
  }

  async function submit() {
    if (draft === null || invalidCount > 0) return;
    const result = await save.mutate(toBody(draft));
    if (result === null) return;
    setBase(result);
    setDraft(null);
    setOpenKey(null);
    setSavedAt(new Date().toISOString());
  }

  const counts = useMemo(() => {
    const by: Record<FaqAudience, number> = { all: 0, customer: 0, delivery: 0, vendor: 0 };
    for (const row of rows) by[row.audience] += 1;
    return by;
  }, [rows]);

  const ready = base !== null;

  return (
    <AdminPage
      title="Help centre"
      description="The questions and answers the customer, rider and store apps show, in this order. Saved as one list — nothing reaches the apps until you save."
      breadcrumbs={[
        { label: 'Admin', href: '/admin' },
        { label: 'Help centre', href: '/admin/help-centre' },
      ]}
      actions={
        <button
          type="button"
          className={`${shared.btn} ${shared.btnPrimary}`}
          onClick={add}
          disabled={!ready || rows.length >= MAX_FAQS}
        >
          Add question
        </button>
      }
    >
      {query.error !== null && !ready ? (
        <EmptyState
          title="The help centre could not be loaded"
          body={`${query.error.friendlyMessage} Nothing is shown here rather than sample answers, because saving those would replace the real ones.`}
          action={
            <button type="button" className={shared.btn} onClick={query.refetch}>
              Try again
            </button>
          }
        />
      ) : !ready ? (
        <div className={shared.panel}>
          <div className={shared.panelBody} aria-busy="true">
            {[0, 1, 2, 3].map((line) => (
              <div key={line} className={`${shared.skel} ${shared.skelLine}`} />
            ))}
            <span className="adm-sr">Loading the help centre</span>
          </div>
        </div>
      ) : (
        <AdminSection title={`Questions (${rows.length})`}>
          <p className={styles.summary}>
            {AUDIENCES.map((audience) => (
              <span key={audience} className={shared.tag}>
                {AUDIENCE_LABEL[audience]} · {counts[audience]}
              </span>
            ))}
          </p>

          <div className={shared.panel}>
            {rows.length === 0 ? (
              <EmptyState
                title="No questions"
                body="Every app's help page will be empty after you save. Add a question, or discard to bring the saved list back."
              />
            ) : (
              <ol className={styles.list}>
                {rows.map((row, index) => {
                  const rowErrors = errors[index] ?? {};
                  const open = openKey === row.key;
                  const label = row.question.trim() === '' ? 'New question' : row.question;
                  return (
                    <li key={row.key} className={`${styles.item} ${open ? styles.itemOpen : ''}`}>
                      <div className={styles.itemHead}>
                        <span className={styles.position}>{String(index + 1).padStart(2, '0')}</span>
                        <span
                          className={`${styles.question} ${
                            row.question.trim() === '' ? styles.questionEmpty : ''
                          }`}
                        >
                          {label}
                        </span>
                        <span className={shared.tag}>{CATEGORY_LABEL[row.category]}</span>
                        <span className={shared.tag}>{AUDIENCE_LABEL[row.audience]}</span>
                        {isValid(rowErrors) ? null : (
                          <span className={`${shared.tag} ${styles.invalid}`}>Needs fixing</span>
                        )}
                        <span className={styles.controls}>
                          <button
                            type="button"
                            className={`${shared.btn} ${shared.btnSmall} ${shared.btnGhost}`}
                            onClick={() => move(index, -1)}
                            disabled={index === 0}
                            aria-label={`Move “${label}” up`}
                            title="Move up"
                          >
                            ↑
                          </button>
                          <button
                            type="button"
                            className={`${shared.btn} ${shared.btnSmall} ${shared.btnGhost}`}
                            onClick={() => move(index, 1)}
                            disabled={index === rows.length - 1}
                            aria-label={`Move “${label}” down`}
                            title="Move down"
                          >
                            ↓
                          </button>
                          <button
                            type="button"
                            className={`${shared.btn} ${shared.btnSmall}`}
                            onClick={() => setOpenKey(open ? null : row.key)}
                            aria-expanded={open}
                          >
                            {open ? 'Done' : 'Edit'}
                          </button>
                          <button
                            type="button"
                            className={`${shared.btn} ${shared.btnSmall} ${shared.btnDanger}`}
                            onClick={() => remove(row.key)}
                            aria-label={`Delete “${label}”`}
                          >
                            Delete
                          </button>
                        </span>
                      </div>

                      {open ? (
                        <div className={styles.editor}>
                          <div className={`${shared.formGrid} ${shared.formGrid2}`}>
                            <div className={shared.field}>
                              <label className={shared.label} htmlFor={`faq-${row.key}-category`}>
                                Topic
                              </label>
                              <select
                                id={`faq-${row.key}-category`}
                                className={shared.select}
                                value={row.category}
                                onChange={(event) =>
                                  patch(row.key, { category: event.target.value as FaqCategory })
                                }
                              >
                                {CATEGORIES.map((category) => (
                                  <option key={category} value={category}>
                                    {CATEGORY_LABEL[category]}
                                  </option>
                                ))}
                              </select>
                            </div>
                            <div className={shared.field}>
                              <label className={shared.label} htmlFor={`faq-${row.key}-audience`}>
                                Shown in
                              </label>
                              <select
                                id={`faq-${row.key}-audience`}
                                className={shared.select}
                                value={row.audience}
                                onChange={(event) =>
                                  patch(row.key, { audience: event.target.value as FaqAudience })
                                }
                              >
                                {AUDIENCES.map((audience) => (
                                  <option key={audience} value={audience}>
                                    {AUDIENCE_LABEL[audience]}
                                  </option>
                                ))}
                              </select>
                            </div>
                            <div className={`${shared.field} ${shared.fieldWide}`}>
                              <label className={shared.label} htmlFor={`faq-${row.key}-question`}>
                                Question
                              </label>
                              <input
                                id={`faq-${row.key}-question`}
                                className={`${shared.input} ${
                                  rowErrors.question === undefined ? '' : shared.inputInvalid
                                }`}
                                value={row.question}
                                maxLength={QUESTION.max}
                                aria-invalid={rowErrors.question !== undefined}
                                placeholder="Written the way a customer would ask it"
                                onChange={(event) => patch(row.key, { question: event.target.value })}
                              />
                              {rowErrors.question === undefined ? null : (
                                <span className={shared.fieldError}>{rowErrors.question}</span>
                              )}
                            </div>
                            <div className={`${shared.field} ${shared.fieldWide}`}>
                              <label className={shared.label} htmlFor={`faq-${row.key}-answer`}>
                                Answer
                                <span className={shared.labelHint}>
                                  {' '}
                                  — plain text; line breaks are kept
                                </span>
                              </label>
                              <textarea
                                id={`faq-${row.key}-answer`}
                                className={`${shared.textarea} ${
                                  rowErrors.answer === undefined ? '' : shared.inputInvalid
                                }`}
                                rows={5}
                                value={row.answer}
                                maxLength={ANSWER.max}
                                aria-invalid={rowErrors.answer !== undefined}
                                onChange={(event) => patch(row.key, { answer: event.target.value })}
                              />
                              {rowErrors.answer === undefined ? (
                                <span className={shared.fieldHint}>
                                  {row.answer.trim().length} / {ANSWER.max}
                                </span>
                              ) : (
                                <span className={shared.fieldError}>{rowErrors.answer}</span>
                              )}
                            </div>
                          </div>
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ol>
            )}
          </div>

          {rows.length >= MAX_FAQS ? (
            <p className={shared.fieldHint}>
              {MAX_FAQS} is the most the help centre holds. Delete one to add another.
            </p>
          ) : null}
          {savedAt !== null && !dirty ? (
            <p className={shared.fieldHint} role="status">
              Saved. The apps show this list from now on.
            </p>
          ) : null}
        </AdminSection>
      )}

      {dirty ? (
        <div className={shared.saveBar} role="region" aria-label="Unsaved changes">
          <span className={shared.saveBarText}>
            {invalidCount > 0
              ? `${invalidCount} question${invalidCount === 1 ? ' needs' : 's need'} fixing before saving`
              : `Unsaved changes to ${rows.length} question${rows.length === 1 ? '' : 's'}`}
          </span>
          <span className={shared.pushRight} />
          <button
            type="button"
            className={shared.btn}
            onClick={() => {
              setDraft(null);
              setOpenKey(null);
              save.reset();
            }}
            disabled={save.loading}
          >
            Discard
          </button>
          <button
            type="button"
            className={`${shared.btn} ${shared.btnPrimary}`}
            onClick={() => {
              void submit();
            }}
            disabled={invalidCount > 0 || save.loading}
          >
            {save.loading ? 'Saving…' : 'Save all'}
          </button>
        </div>
      ) : null}

      {save.error === null ? null : (
        <p className={shared.fieldError} role="alert">
          {save.error.problem.detail ?? save.error.friendlyMessage} Nothing was saved — your edits
          are still here.
        </p>
      )}
    </AdminPage>
  );
}
