'use client';

import { useEffect } from 'react';

/**
 * ════════════════════════════════════════════════════════════════════════
 *  ONE OBSERVER FOR THE PAGE'S ONE-SHOT ENTRANCES
 * ════════════════════════════════════════════════════════════════════════
 *
 * The scroll-LINKED reveals (`.tkr-reveal`, `.tkr-reveal-kids`) stay where
 * they are, on CSS view timelines. This is for the one-shot flourishes that
 * must play in every browser — a step icon popping, a ledger's leaders
 * drawing, a heading's highlight sweeping — so it uses a single
 * IntersectionObserver instead.
 *
 * ── The contract with the stylesheet ────────────────────────────────────
 *   markup     `data-inview` on any element whose children should enter
 *   this file  `data-armed` on each one it is watching (below the fold),
 *              then `data-seen` once it scrolls on screen
 *   CSS        hides the "before" state only under
 *              `[data-armed]:not([data-seen])`, and puts its TRANSITIONS
 *              on `[data-seen]`
 *
 * So the server render, a page without JavaScript, anyone who asked for
 * reduced motion and anything this file never got to watch all show the
 * finished state — nothing is hidden unless an observer is already
 * waiting to reveal it. Anything on screen when this mounts is simply
 * marked seen, so it never blinks out.
 *
 * Both attributes are ones React never renders, so a re-render of the
 * surrounding markup cannot wipe them.
 */
export function InViewKit() {
  useEffect(() => {
    const targets = Array.from(document.querySelectorAll<HTMLElement>('[data-inview]'));
    if (targets.length === 0) return;

    const mark = (el: Element) => el.setAttribute('data-seen', '');

    if (
      window.matchMedia('(prefers-reduced-motion: reduce)').matches ||
      typeof IntersectionObserver === 'undefined'
    ) {
      targets.forEach(mark);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          mark(entry.target);
          observer.unobserve(entry.target);
        }
      },
      { rootMargin: '0px 0px -12% 0px', threshold: 0.05 },
    );

    const viewH = window.innerHeight;
    for (const el of targets) {
      if (el.hasAttribute('data-seen')) continue;
      const box = el.getBoundingClientRect();
      if (box.top < viewH && box.bottom > 0) {
        mark(el);
      } else {
        el.setAttribute('data-armed', '');
        observer.observe(el);
      }
    }

    return () => {
      observer.disconnect();
      // Leave nothing half-hidden if this unmounts before everything showed.
      targets.forEach(mark);
    };
  }, []);

  return null;
}
