'use client';

/**
 * The help-centre questions, searchable and filterable by topic.
 *
 * The list is the one an admin edits in the console (`PUT /admin/support/faqs`)
 * and the API serves at `GET /support/faqs?audience=customer` — customer
 * questions plus the shared ones. Nothing on this page is typed into the page.
 *
 * The page fetches the list on the server so the answers are in the HTML. If
 * that read failed, `initial` is null and the browser asks once more; if that
 * fails too the error says so, and the contact card below still works.
 *
 * Search and the topic chips filter the list already in hand. The API takes
 * `?q=` as well, but a round trip per keystroke over a list this size buys
 * nothing, and filtering here keeps the chips and the search in step.
 */

import { useCallback, useMemo, useState } from 'react';
import { ErrorNotice } from '@/components/shop/notices';
import { useShopQuery } from '@/hooks/useShopQuery';
import {
  FAQ_CATEGORIES,
  FAQ_CATEGORY_LABEL,
  readFaqs,
  type FaqCategory,
  type FaqItem,
} from '@/lib/shop/support';

const CUSTOMER = { audience: 'customer' } as const;

export function FaqBrowser({ initial }: { initial: FaqItem[] | null }) {
  const [query, setQuery] = useState('');
  const [topic, setTopic] = useState<FaqCategory | null>(null);

  // Only when the server-side read came back empty-handed.
  const retry = useShopQuery<FaqItem[]>(initial === null ? '/support/faqs' : null, CUSTOMER, {
    anonymous: true,
    read: useCallback((raw: unknown) => readFaqs(raw), []),
  });

  const faqs = useMemo(() => initial ?? retry.data ?? [], [initial, retry.data]);

  /* Only the topics that actually have a question — a chip that leads to an
     empty list is a dead end. Kept in the API's category order. */
  const topics = useMemo(
    () => FAQ_CATEGORIES.filter((category) => faqs.some((faq) => faq.category === category)),
    [faqs],
  );

  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return faqs.filter(
      (faq) =>
        (topic === null || faq.category === topic) &&
        (needle === '' ||
          faq.question.toLowerCase().includes(needle) ||
          faq.answer.toLowerCase().includes(needle)),
    );
  }, [faqs, query, topic]);

  if (initial === null && retry.error !== null) {
    return <ErrorNotice error={retry.error} onRetry={retry.refetch} what="the help questions" />;
  }
  if (initial === null && retry.data === null) {
    return <p className="hlp-faqs__empty">Loading the questions…</p>;
  }
  if (faqs.length === 0) {
    return (
      <p className="hlp-faqs__empty">
        There are no questions here yet. Ask us directly — <a href="#tickets">open a ticket</a>.
      </p>
    );
  }

  return (
    <div className="hlp-faqs">
      <div className="hlp-faqs__tools">
        <label className="mnd-visually-hidden" htmlFor="hlp-faq-search">
          Search the questions
        </label>
        <input
          id="hlp-faq-search"
          type="search"
          className="mnd-field__input hlp-faqs__search"
          placeholder="Search: refund, OTP, cancel…"
          value={query}
          maxLength={80}
          onChange={(event) => {
            setQuery(event.target.value);
          }}
        />
        {topics.length > 1 ? (
          <div className="hlp-chips" role="group" aria-label="Topic">
            <button
              type="button"
              className="hlp-chip"
              aria-pressed={topic === null}
              onClick={() => {
                setTopic(null);
              }}
            >
              All
            </button>
            {topics.map((category) => (
              <button
                key={category}
                type="button"
                className="hlp-chip"
                aria-pressed={topic === category}
                onClick={() => {
                  setTopic(category);
                }}
              >
                {FAQ_CATEGORY_LABEL[category]}
              </button>
            ))}
          </div>
        ) : null}
      </div>

      {shown.length === 0 ? (
        <p className="hlp-faqs__empty" role="status">
          No question matches that. Try fewer words, or{' '}
          <a href="#tickets">ask us directly</a>.
        </p>
      ) : (
        <ul className="hlp-faq">
          {shown.map((faq) => (
            <li key={faq.id}>
              <details>
                <summary>{faq.question}</summary>
                <div className="hlp-faq__answer">
                  <p className="hlp-faq__text">{faq.answer}</p>
                </div>
              </details>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
