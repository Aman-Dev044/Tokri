import Link from 'next/link';
import type { CSSProperties } from 'react';
import { AISLES } from '@mandi/design-system';
import { APP_NAME } from '@/config/brand';

/**
 * Footer. A Server Component - nothing here is interactive, so nothing here
 * needs to ship JavaScript.
 */
export function Footer() {
  const year = new Date().getFullYear();

  return (
    <footer className="mk-foot">
      <div className="mk-shell">
        <div className="mk-foot__top">
          <div className="mk-foot__brand tkr-reveal">
            <p className="mk-foot__mark">
              {APP_NAME}
              {/* A small basket that a mango keeps hopping into. Decorative. */}
              <span className="mk-foot__basket" aria-hidden="true">
                <svg viewBox="0 0 40 32" focusable="false">
                  <g className="mk-foot__fruit">
                    <path className="mk-basket__mango" d="M21 2C26 2 28 6 28 10C28 15 24 17 20 17C15 17 13 14 13 10C13 5 16 2 21 2Z" />
                    <path className="mk-basket__leaf" d="M21 3C22 0 25 -1 28 0C26 2 24 3 21 3Z" />
                  </g>
                  <path className="mk-basket__body" d="M4 13H36L32 30H8Z" />
                  <path className="mk-basket__weave" d="M10 18H30M11 23H29M15 13L16 30M25 13L24 30" fill="none" />
                </svg>
              </span>
            </p>
            <p className="mk-foot__pitch">
              A market that changes colour as you walk through it — built for real
              Indian grocery, eight aisles at a time.
            </p>
          </div>

          <nav className="mk-foot__cols tkr-reveal-kids" aria-label="Footer">
            <div className="mk-foot__col">
              <h2>Shop</h2>
              <ul>
                {AISLES.slice(0, 4).map((a) => (
                  <li key={a.key}>
                    <Link href="/#aisles">{a.name}</Link>
                  </li>
                ))}
              </ul>
            </div>
            <div className="mk-foot__col">
              <h2>More aisles</h2>
              <ul>
                {AISLES.slice(4).map((a) => (
                  <li key={a.key}>
                    <Link href="/#aisles">{a.name}</Link>
                  </li>
                ))}
              </ul>
            </div>
            <div className="mk-foot__col">
              <h2>Partner</h2>
              <ul>
                <li>
                  <Link href="/#vendors">Sell on {APP_NAME}</Link>
                </li>
                <li>
                  <Link href="/#riders">Ride with {APP_NAME}</Link>
                </li>
                <li>
                  <Link href="/#how-it-works">How it works</Link>
                </li>
              </ul>
            </div>
            <div className="mk-foot__col">
              <h2>Account</h2>
              <ul>
                <li>
                  <Link href="/login">Log in</Link>
                </li>
                <li>
                  <Link href="/signup">Create an account</Link>
                </li>
                <li>
                  <Link href="/help">Help &amp; FAQ</Link>
                </li>
              </ul>
            </div>
          </nav>
        </div>

        {/* --chars lets the CSS size the word to the footer's width, so any
            brand name fits on one line instead of running off the edge. */}
        <p
          className="mk-foot__giant"
          aria-hidden="true"
          style={{ '--chars': APP_NAME.length } as CSSProperties}
        >
          <span>{APP_NAME}</span>
        </p>

        <hr className="mk-rule" />

        <div className="mk-foot__bottom">
          <p className="mk-foot__legal">
            © {year} {APP_NAME} · Built for Indian grocery · All prices in ₹ INR ·{' '}
            <Link href="/privacy">Privacy</Link> · <Link href="/terms">Terms</Link>
          </p>
          <p className="mk-foot__strip" aria-hidden="true">
            {AISLES.map((a) => (
              <span key={a.key} style={{ ['--sw' as string]: `var(--aisle-${a.key})` }} />
            ))}
          </p>
        </div>
      </div>
    </footer>
  );
}
