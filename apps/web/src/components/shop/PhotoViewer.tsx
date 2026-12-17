'use client';

/**
 * A simple fullscreen viewer for review photos.
 *
 * A modal on purpose (unlike the notices): it holds nothing the reader must
 * act on, and it closes on Escape, on the ✕, or on a tap outside the photo.
 * Arrow keys and the side buttons step through the review's photos. Focus
 * moves to the close button on open and back to the thumbnail on close.
 */

import { useEffect, useRef } from 'react';

export function PhotoViewer({
  photos,
  index,
  onIndex,
  onClose,
  label = 'Review photo',
}: {
  photos: readonly string[];
  index: number;
  onIndex: (index: number) => void;
  onClose: () => void;
  label?: string;
}) {
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const count = photos.length;
  const src = photos[index];

  useEffect(() => {
    const returnTo = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeRef.current?.focus();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previousOverflow;
      returnTo?.focus();
    };
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
      else if (event.key === 'ArrowRight' && count > 1) onIndex((index + 1) % count);
      else if (event.key === 'ArrowLeft' && count > 1) onIndex((index - 1 + count) % count);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [index, count, onClose, onIndex]);

  if (src === undefined) return null;

  return (
    <div
      className="shop-viewer"
      role="dialog"
      aria-modal="true"
      aria-label={`${label} ${index + 1} of ${count}`}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <button
        ref={closeRef}
        type="button"
        className="shop-viewer__close"
        aria-label="Close photo"
        onClick={onClose}
      >
        <svg viewBox="0 0 16 16" width="18" height="18" aria-hidden="true">
          <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      </button>

      {/* eslint-disable-next-line @next/next/no-img-element -- S3/CDN host is not in remotePatterns */}
      <img src={src} alt={`${label} ${index + 1} of ${count}`} className="shop-viewer__img" />

      {count > 1 ? (
        <>
          <button
            type="button"
            className="shop-viewer__nav shop-viewer__nav--prev"
            aria-label="Previous photo"
            onClick={() => onIndex((index - 1 + count) % count)}
          >
            <svg viewBox="0 0 16 16" width="20" height="20" aria-hidden="true">
              <path d="M10 3 5 8l5 5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
          <button
            type="button"
            className="shop-viewer__nav shop-viewer__nav--next"
            aria-label="Next photo"
            onClick={() => onIndex((index + 1) % count)}
          >
            <svg viewBox="0 0 16 16" width="20" height="20" aria-hidden="true">
              <path d="m6 3 5 5-5 5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
          <p className="shop-viewer__count mono" aria-hidden="true">
            {index + 1} / {count}
          </p>
        </>
      ) : null}
    </div>
  );
}
