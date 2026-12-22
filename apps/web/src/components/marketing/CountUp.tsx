'use client';

import { useEffect, useRef, useState } from 'react';

/**
 * A figure that counts up once — when it first scrolls into view.
 *
 * ── WHY IT STARTS AT THE FINAL VALUE ────────────────────────────────────────
 * State is seeded with the target, not with zero. That is what the server
 * renders, what a crawler reads and what someone with JavaScript disabled
 * keeps — the page is correct and readable at rest, and the animation is an
 * enhancement layered on top of a finished number rather than the only way to
 * ever see it. When it comes on screen it drops to zero and climbs back.
 *
 * ── WHY THE FIGURE IS WRITTEN TWICE ─────────────────────────────────────────
 * The climbing digits are `aria-hidden`; the final figure sits beside them in
 * visually-hidden text. A screen reader that lands mid-count reads the real
 * number, not "₹41,302".
 *
 * ── FORMATTING FROM A SERVER COMPONENT ──────────────────────────────────────
 * A function cannot cross the server/client boundary, so the common cases are
 * plain props: `prefix`, `suffix`, `decimals`, and Indian digit grouping
 * (`1,84,250`) by default. `format` remains for client callers.
 *
 * Tabular figures come from the caller's `.mk-num` / mono class: without them
 * the digits change width as they climb and the whole tile jitters.
 */

export interface CountUpProps {
  /** the real figure — never a made-up one */
  to: number;
  /** turns the running value into what is shown (client callers only) */
  format?: (value: number) => string;
  /** text before the number, e.g. "₹" or "−₹" */
  prefix?: string;
  /** text after the number, e.g. " km" */
  suffix?: string;
  /** digits after the decimal point */
  decimals?: number;
  durationMs?: number;
  className?: string;
}

export function CountUp({
  to,
  format,
  prefix = '',
  suffix = '',
  decimals = 0,
  durationMs = 1200,
  className,
}: CountUpProps) {
  const [value, setValue] = useState(to);
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const node = ref.current;
    // Someone who asked for less motion gets the figure, instantly.
    if (!node || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setValue(to);
      return;
    }

    let frame = 0;
    const run = () => {
      const started = performance.now();
      const tick = (now: number) => {
        const t = Math.min(1, (now - started) / durationMs);
        // Cubic ease-out: fast off the mark, settles rather than stops dead.
        setValue(to * (1 - Math.pow(1 - t, 3)));
        if (t < 1) frame = window.requestAnimationFrame(tick);
      };
      setValue(0);
      frame = window.requestAnimationFrame(tick);
    };

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          observer.disconnect();
          run();
        }
      },
      { rootMargin: '0px 0px -10% 0px' },
    );
    observer.observe(node);

    return () => {
      observer.disconnect();
      window.cancelAnimationFrame(frame);
    };
  }, [to, durationMs]);

  const render =
    format ??
    ((n: number) =>
      `${prefix}${n.toLocaleString('en-IN', {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
      })}${suffix}`);

  return (
    <span className={className} ref={ref}>
      <span aria-hidden="true">{render(value)}</span>
      <span className="mk-sr">{render(to)}</span>
    </span>
  );
}
