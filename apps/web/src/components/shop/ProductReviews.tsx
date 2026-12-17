'use client';

/**
 * Reviews on the product page — verified purchases only.
 *
 * ── WHAT EACH PART READS ────────────────────────────────────────────────────
 *   GET  /products/:id/reviews        public; the list, newest first, and
 *                                     `summary { average, count }`
 *   GET  /products/:id/reviews/mine   customer only; "may I review this?"
 *                                     and their own review, hidden or not
 *   POST /products/:id/reviews        write one
 *   PATCH /products/:id/reviews/mine  edit it
 *   POST /products/:id/reviews/photo-upload-url
 *                                     presign one review photo (up to 3,
 *                                     sent as `photos`; an edit sends the
 *                                     full new list)
 *
 * Photo upload needs S3. While the server answers 503 the picker simply is
 * not offered - a review without photos is still a whole review.
 *
 * The form is shown only when the API says `canReview` (a delivered order
 * containing the product, no review yet) or there is a review to edit. The
 * rule lives on the server; this screen does not second-guess it, it only
 * explains it when the answer is no.
 */

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useAuth } from '@/components/auth/AuthProvider';
import { api, ApiError } from '@/lib/api-client';
import { formatDateTime } from '@/lib/shop/format';
import {
  REVIEW_COMMENT_MAX,
  REVIEW_PHOTOS_MAX,
  formatRating,
  readMyReview,
  readMyReviewState,
  readReviewPage,
  type MyReview,
  type MyReviewState,
  type Review,
  type ReviewPage,
} from '@/lib/shop/engagement';
import { useShopQuery } from '@/hooks/useShopQuery';
import { PhotoUploadError, uploadPhoto } from '@/lib/shop/upload';
import { PhotoViewer } from './PhotoViewer';
import { StarInput, Stars } from './Stars';

const PAGE_SIZE = 5;

/**
 * Set once the presign answers 503 (storage not configured), so every review
 * form on this page load stops offering a picker that cannot work.
 */
let reviewPhotosUnavailable = false;

/** A review's photos as thumbnails; a tap opens the fullscreen viewer. */
function ReviewPhotos({ photos, who }: { photos: readonly string[]; who: string }) {
  const [open, setOpen] = useState<number | null>(null);
  if (photos.length === 0) return null;
  return (
    <>
      <ul className="shop-review__photos" aria-label={`Photos from ${who}`}>
        {photos.map((src, index) => (
          <li key={src}>
            <button
              type="button"
              className="shop-review__thumb"
              aria-label={`Open photo ${index + 1} of ${photos.length}`}
              onClick={() => setOpen(index)}
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- S3/CDN host is not in remotePatterns */}
              <img src={src} alt="" loading="lazy" decoding="async" />
            </button>
          </li>
        ))}
      </ul>
      {open !== null ? (
        <PhotoViewer
          photos={photos}
          index={open}
          onIndex={setOpen}
          onClose={() => setOpen(null)}
          label={`Photo from ${who}`}
        />
      ) : null}
    </>
  );
}

export function ProductReviews({ productId }: { productId: string }) {
  const { user, isAuthenticated } = useAuth();
  const isCustomer = isAuthenticated && user?.role === 'customer';
  const base = `/products/${encodeURIComponent(productId)}/reviews`;

  /* Pages accumulate: "Show more" appends rather than replacing the list
     the reader is half-way down. */
  const [page, setPage] = useState(1);
  const [older, setOlder] = useState<Review[]>([]);

  const list = useShopQuery<ReviewPage>(
    base,
    { page, limit: PAGE_SIZE },
    { anonymous: true, read: useCallback((raw: unknown) => readReviewPage(raw), []) },
  );

  const mine = useShopQuery<MyReviewState>(`${base}/mine`, undefined, {
    enabled: isCustomer,
    read: useCallback((raw: unknown) => readMyReviewState(raw), []),
  });

  // A different product — client-side navigation between two detail pages.
  useEffect(() => {
    setPage(1);
    setOlder([]);
  }, [productId]);

  const current = list.data;
  // De-duplicated by id: while page N+1 is loading the hook still holds
  // page N, which is already in `older`.
  const rows = [
    ...new Map(
      (page === 1 ? (current?.data ?? []) : [...older, ...(current?.data ?? [])]).map(
        (review) => [review.id, review] as const,
      ),
    ).values(),
  ];
  const summary = current?.summary ?? { average: 0, count: 0 };
  const hasMore = current !== null && current.meta.page < current.meta.pages;

  const refreshAll = () => {
    setPage(1);
    setOlder([]);
    list.refetch();
    mine.refetch();
  };

  return (
    <section className="shop-reviews" id="reviews" aria-labelledby="reviews-title">
      <header className="shop-reviews__head tkr-reveal">
        <h2 className="shop-reviews__title" id="reviews-title">
          Reviews
        </h2>
        {summary.count > 0 ? (
          <p className="shop-reviews__summary">
            <Stars value={summary.average} />
            <strong className="mono">{formatRating(summary.average)}</strong>
            <span>
              from {summary.count} verified {summary.count === 1 ? 'purchase' : 'purchases'}
            </span>
          </p>
        ) : null}
      </header>

      <YourReview
        base={base}
        isCustomer={isCustomer}
        signedIn={isAuthenticated}
        state={mine.data}
        onSaved={refreshAll}
      />

      {list.error !== null ? (
        <p className="shop-reviews__note" role="status">
          Reviews could not be loaded just now.{' '}
          <button type="button" className="shop-linkish" onClick={list.refetch}>
            Try again
          </button>
        </p>
      ) : list.loading && !list.hasLoadedOnce ? (
        <p className="shop-reviews__note">Loading reviews…</p>
      ) : rows.length === 0 ? (
        <p className="shop-reviews__note">
          No reviews yet. Reviews come only from customers who have received this product.
        </p>
      ) : (
        <>
          <ul className="shop-reviews__list">
            {rows.map((review) => (
              <li key={review.id} className="shop-review">
                <div className="shop-review__head">
                  <Stars value={review.rating} label={`${review.rating} out of 5`} />
                  <span className="shop-review__who">{review.authorName}</span>
                  <span className="shop-review__badge">Verified purchase</span>
                </div>
                {review.comment !== null ? <p className="shop-review__body">{review.comment}</p> : null}
                <ReviewPhotos photos={review.photos} who={review.authorName} />
                <p className="shop-review__when">
                  {formatDateTime(review.createdAt) ?? ''}
                  {review.editedAt !== null ? ' · edited' : ''}
                </p>
              </li>
            ))}
          </ul>
          {hasMore ? (
            <button
              type="button"
              className="mnd-btn mnd-btn--outline mnd-btn--sm"
              disabled={list.loading}
              onClick={() => {
                setOlder(rows);
                setPage((n) => n + 1);
              }}
            >
              {list.loading ? 'Loading…' : 'Show more reviews'}
            </button>
          ) : null}
        </>
      )}
    </section>
  );
}

/* ───────────────────────── the customer's own review ───────────────────── */

function YourReview({
  base,
  isCustomer,
  signedIn,
  state,
  onSaved,
}: {
  base: string;
  isCustomer: boolean;
  signedIn: boolean;
  state: MyReviewState | null;
  onSaved: () => void;
}) {
  const [editing, setEditing] = useState(false);

  if (!signedIn) {
    return (
      <p className="shop-reviews__note">
        Bought this before? <Link href="/login">Sign in</Link> to review it.
      </p>
    );
  }
  if (!isCustomer || state === null) return null;

  const existing = state.review;

  if (existing !== null && !editing) {
    return (
      <div className="shop-reviews__mine">
        <p className="shop-reviews__mine-title">Your review</p>
        <div className="shop-review__head">
          <Stars value={existing.rating} label={`You gave ${existing.rating} out of 5`} />
          {existing.isHidden ? (
            <span className="shop-review__badge" data-tone="warn">
              Hidden by a moderator
            </span>
          ) : null}
        </div>
        {existing.comment !== null ? <p className="shop-review__body">{existing.comment}</p> : null}
        <ReviewPhotos photos={existing.photos} who="you" />
        <button
          type="button"
          className="mnd-btn mnd-btn--ghost mnd-btn--sm"
          onClick={() => {
            setEditing(true);
          }}
        >
          Edit your review
        </button>
      </div>
    );
  }

  if (existing === null && !state.canReview) {
    return (
      <p className="shop-reviews__note">
        You can review this once an order containing it has been delivered to you.
      </p>
    );
  }

  return (
    <ReviewForm
      base={base}
      existing={existing}
      onCancel={existing !== null ? () => setEditing(false) : null}
      onSaved={() => {
        setEditing(false);
        onSaved();
      }}
    />
  );
}

function ReviewForm({
  base,
  existing,
  onCancel,
  onSaved,
}: {
  base: string;
  existing: MyReview | null;
  onCancel: (() => void) | null;
  onSaved: () => void;
}) {
  const [rating, setRating] = useState<number | null>(existing?.rating ?? null);
  const [comment, setComment] = useState(existing?.comment ?? '');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const [photos, setPhotos] = useState<string[]>(existing?.photos ?? []);
  const [uploading, setUploading] = useState(0);
  const [photoNote, setPhotoNote] = useState<string | null>(null);
  const [photosOff, setPhotosOff] = useState(reviewPhotosUnavailable);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const addPhotos = async (files: File[]) => {
    setPhotoNote(null);
    const room = Math.max(0, REVIEW_PHOTOS_MAX - photos.length - uploading);
    const picked = files.slice(0, room);
    if (files.length > picked.length) {
      setPhotoNote(`Up to ${REVIEW_PHOTOS_MAX} photos per review.`);
    }
    for (const file of picked) {
      setUploading((n) => n + 1);
      let stop = false;
      try {
        const url = await uploadPhoto(`${base}/photo-upload-url`, file);
        setPhotos((prev) => (prev.length < REVIEW_PHOTOS_MAX ? [...prev, url] : prev));
      } catch (cause) {
        if (cause instanceof PhotoUploadError && cause.notConfigured) {
          // Storage is not set up yet: stop offering the picker at all.
          reviewPhotosUnavailable = true;
          setPhotosOff(true);
          stop = true;
        } else {
          setPhotoNote(
            cause instanceof PhotoUploadError ? cause.message : 'That photo did not upload. Try again.',
          );
        }
      } finally {
        setUploading((n) => n - 1);
      }
      if (stop) break;
    }
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (rating === null) {
      setProblem('Choose a rating from one to five stars.');
      return;
    }
    if (uploading > 0) {
      setProblem('Wait for the photos to finish uploading.');
      return;
    }
    setBusy(true);
    setProblem(null);
    try {
      // An edit sends the full new list, so removing a photo is just leaving
      // it out.
      const body = {
        rating,
        comment: comment.trim() === '' ? null : comment.trim(),
        photos,
      };
      const raw =
        existing === null
          ? await api.post<unknown>(base, body)
          : await api.patch<unknown>(`${base}/mine`, body);
      if (readMyReview(raw) === null) throw new Error('Unexpected reply');
      onSaved();
    } catch (cause) {
      setProblem(
        cause instanceof ApiError ? cause.friendlyMessage : 'Could not save your review. Try again.',
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="shop-reviews__form" onSubmit={(event) => void submit(event)}>
      <p className="shop-reviews__mine-title">
        {existing === null ? 'Review this product' : 'Edit your review'}
      </p>
      <StarInput legend="Your rating" value={rating} onChange={setRating} disabled={busy} />
      <label className="shop-reviews__label" htmlFor="review-comment">
        Comment <span className="shop-reviews__optional">(optional)</span>
      </label>
      <textarea
        id="review-comment"
        className="mnd-field__input shop-reviews__text"
        rows={3}
        maxLength={REVIEW_COMMENT_MAX}
        value={comment}
        disabled={busy}
        onChange={(event) => {
          setComment(event.target.value);
        }}
        placeholder="How was it? Freshness, taste, packing…"
      />
      <p className="shop-reviews__count mono">
        {comment.length}/{REVIEW_COMMENT_MAX}
      </p>

      {!photosOff || photos.length > 0 ? (
        <div className="shop-reviews__photos">
          <p className="shop-reviews__label">
            Photos <span className="shop-reviews__optional">(optional, up to {REVIEW_PHOTOS_MAX})</span>
          </p>
          <ul className="shop-review__photos">
            {photos.map((src, index) => (
              <li key={src} className="shop-review__thumb shop-review__thumb--edit">
                {/* eslint-disable-next-line @next/next/no-img-element -- S3/CDN host is not in remotePatterns */}
                <img src={src} alt={`Your photo ${index + 1}`} />
                <button
                  type="button"
                  className="shop-review__unthumb"
                  aria-label={`Remove photo ${index + 1}`}
                  disabled={busy}
                  onClick={() => setPhotos((prev) => prev.filter((url) => url !== src))}
                >
                  <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
                    <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                  </svg>
                </button>
              </li>
            ))}
            {Array.from({ length: uploading }, (_, index) => (
              <li key={`up-${index}`} className="shop-review__thumb shop-review__thumb--loading">
                <span className="mnd-visually-hidden">Uploading a photo</span>
              </li>
            ))}
            {!photosOff && photos.length + uploading < REVIEW_PHOTOS_MAX ? (
              <li>
                <button
                  type="button"
                  className="shop-review__thumb shop-review__thumb--add"
                  disabled={busy}
                  onClick={() => fileRef.current?.click()}
                >
                  <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
                    <path d="M12 5v14M5 12h14" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                  </svg>
                  <span>Add photo</span>
                </button>
              </li>
            ) : null}
          </ul>
          <input
            ref={fileRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/avif"
            multiple
            className="mnd-visually-hidden"
            tabIndex={-1}
            aria-hidden="true"
            onChange={(event) => {
              const files = event.target.files ? Array.from(event.target.files) : [];
              event.target.value = '';
              if (files.length > 0) void addPhotos(files);
            }}
          />
          {photoNote !== null ? (
            <p className="shop-reviews__optional" role="status">
              {photoNote}
            </p>
          ) : null}
        </div>
      ) : null}
      {problem !== null ? (
        <p className="shop-notice shop-notice--error" role="alert">
          {problem}
        </p>
      ) : null}
      <div className="shop-reviews__actions">
        <button type="submit" className="mnd-btn mnd-btn--solid mnd-btn--sm" disabled={busy || uploading > 0}>
          {busy ? 'Saving…' : existing === null ? 'Post review' : 'Save changes'}
        </button>
        {onCancel !== null ? (
          <button
            type="button"
            className="mnd-btn mnd-btn--ghost mnd-btn--sm"
            disabled={busy}
            onClick={onCancel}
          >
            Cancel
          </button>
        ) : null}
      </div>
      <p className="shop-reviews__optional">
        Shown publicly with your first name and initial, marked as a verified purchase.
      </p>
    </form>
  );
}
