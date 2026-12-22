'use client';

import { useEffect, useRef, type ReactNode } from 'react';

/**
 * ════════════════════════════════════════════════════════════════════════
 *  A SCROLL-DRIVEN SCENE, AS CSS VARIABLES
 * ════════════════════════════════════════════════════════════════════════
 *
 * The section is tall; one child (`[data-scene-sticky]`) sticks while the
 * visitor scrolls through it. This component turns "how far through" into
 * numbers the stylesheet can spend, and does nothing else:
 *
 *   --p          0 → 1 across the whole section
 *   --s1 … --sN  0 → 1 across each of the N equal stages (clamped)
 *   data-stage   1 … N, for the captions, which switch rather than blend
 *
 * Every visual — the mango ripening, the peel coming away, the juice rising
 * — is CSS reading those variables, so the artwork stays a server-rendered
 * SVG and this file stays small.
 *
 * ── Why not CSS scroll timelines alone ──────────────────────────────────
 * `animation-timeline: view()` is still missing from some browsers people
 * actually use. A passive scroll listener, throttled to one write per frame
 * and only attached while the section is on screen, costs almost nothing
 * and works everywhere.
 *
 * ── The resting state is the default ────────────────────────────────────
 * The server renders the section WITHOUT `data-mode="live"`, and the CSS
 * shows a single finished composition with every caption as a plain list.
 * That is what a crawler, someone without JavaScript and anyone who asked
 * for reduced motion gets. Only when motion is allowed does this switch the
 * section to its tall, sticky, scroll-played form.
 */

export interface ScrollSceneProps {
  children: ReactNode;
  /** how many equal stages the progress is split into */
  stages?: number;
  id?: string;
  className?: string;
  labelledBy?: string;
}

const clamp01 = (n: number) => (n < 0 ? 0 : n > 1 ? 1 : n);

export function ScrollScene({
  children,
  stages = 5,
  id,
  className,
  labelledBy,
}: ScrollSceneProps) {
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    const root = ref.current;
    if (!root) return;

    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
    let frame = 0;
    let listening = false;
    let observer: IntersectionObserver | null = null;

    // Measured on resize, not per frame: only the section's own rect is
    // read while scrolling.
    let stickyTop = 0;
    let stickyHeight = window.innerHeight;
    const measure = () => {
      const sticky = root.querySelector<HTMLElement>('[data-scene-sticky]');
      if (!sticky) return;
      stickyTop = parseFloat(getComputedStyle(sticky).top) || 0;
      stickyHeight = sticky.offsetHeight;
    };

    const write = () => {
      frame = 0;
      const rect = root.getBoundingClientRect();
      const span = rect.height - stickyHeight;
      const p = span > 0 ? clamp01((stickyTop - rect.top) / span) : rect.top < stickyTop ? 1 : 0;

      root.style.setProperty('--p', p.toFixed(4));
      for (let i = 0; i < stages; i += 1) {
        root.style.setProperty(`--s${i + 1}`, clamp01(p * stages - i).toFixed(4));
      }
      const stage = String(Math.min(stages, Math.floor(p * stages) + 1));
      if (root.dataset.stage !== stage) root.dataset.stage = stage;
    };

    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(write);
    };
    const onResize = () => {
      measure();
      schedule();
    };

    const listen = () => {
      if (listening) return;
      listening = true;
      window.addEventListener('scroll', schedule, { passive: true });
      window.addEventListener('resize', onResize, { passive: true });
      onResize();
    };
    const unlisten = () => {
      if (!listening) return;
      listening = false;
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', onResize);
      if (frame) window.cancelAnimationFrame(frame);
      frame = 0;
    };

    const enable = () => {
      root.dataset.mode = 'live';
      measure();
      write();
      observer = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (entry.isIntersecting) {
              listen();
            } else {
              // Leaving at speed can skip the last frames; settle the
              // scene at whichever end the visitor left by.
              unlisten();
              write();
            }
          }
        },
        { rootMargin: '10% 0px 10% 0px' },
      );
      observer.observe(root);
    };

    const disable = () => {
      observer?.disconnect();
      observer = null;
      unlisten();
      delete root.dataset.mode;
      delete root.dataset.stage;
      root.style.removeProperty('--p');
      for (let i = 0; i < stages; i += 1) root.style.removeProperty(`--s${i + 1}`);
    };

    const sync = () => {
      disable();
      if (!reduce.matches) enable();
    };

    sync();
    reduce.addEventListener('change', sync);
    return () => {
      reduce.removeEventListener('change', sync);
      disable();
    };
  }, [stages]);

  return (
    <section ref={ref} id={id} className={className} aria-labelledby={labelledBy}>
      {children}
    </section>
  );
}
