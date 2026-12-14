import type { ReactNode } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { APP_NAME } from '@/config/brand';

import '@/styles/auth.css';

/**
 * The auth shell. Deliberately NOT the marketing top bar: someone signing in
 * has one job, and a nav full of other places to go is a distraction with a
 * measurable cost. Just the wordmark, and a way back.
 *
 * The ground is the client app's login screen: pale mint, two soft green
 * circles, and grocery packs drifting down behind the form at half opacity.
 * Those are the app's own product cut-outs — decoration, so empty alts.
 */

/** The drifting packs: the app's cut-outs, each with its own lane and pace. */
const FLOATS = [
  { src: '/brand/float-chips.png', width: 677, height: 369 },
  { src: '/brand/float-biscuits.png', width: 677, height: 369 },
  { src: '/brand/float-crisps.png', width: 677, height: 369 },
  { src: '/brand/float-trolley.png', width: 500, height: 500 },
  { src: '/brand/float-snacks.png', width: 402, height: 620 },
] as const;
export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="auth">
      {/* Two soft circles and the falling packs behind the card. Fixed to
          the viewport and purely decorative. */}
      <div className="auth__glow" aria-hidden="true">
        <span className="auth__circle auth__circle--a" />
        <span className="auth__circle auth__circle--b" />
        {FLOATS.map((item, index) => (
          <Image
            key={item.src}
            src={item.src}
            alt=""
            width={item.width}
            height={item.height}
            sizes="96px"
            className={`auth__float auth__float--${index + 1}`}
          />
        ))}
      </div>
      <header className="auth__bar auth__shell">
        <Link href="/" className="auth__brand" aria-label={`${APP_NAME}, home`}>
          <span className="auth__mark" aria-hidden="true">
            <svg viewBox="0 0 32 32" focusable="false">
              <path
                d="M5 12 L27 12 L24 26 Q23.4 28 21.5 28 L10.5 28 Q8.6 28 8 26 Z"
                fill="var(--accent)"
                opacity="0.28"
              />
              <path
                d="M5 12 L27 12 L24 26 Q23.4 28 21.5 28 L10.5 28 Q8.6 28 8 26 Z"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinejoin="round"
              />
              <path
                d="M11 12 Q16 2 21 12"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
              />
              <circle cx="16" cy="19" r="3.4" fill="var(--accent)" />
            </svg>
          </span>
          <span className="auth__wordmark">{APP_NAME}</span>
        </Link>

        <Link href="/" className="auth__back">
          <span className="auth__back-arrow" aria-hidden="true">
            ←
          </span>{' '}
          Back to the market
        </Link>
      </header>

      <main id="main" className="auth__main">
        {children}
      </main>
    </div>
  );
}
