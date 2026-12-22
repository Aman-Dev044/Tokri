import Image from 'next/image';
import Link from 'next/link';
import { Fragment } from 'react';
import { APP_NAME } from '@/config/brand';

/**
 * ════════════════════════════════════════════════════════════════════════
 *  THE FRONT DOOR · "FOREST GOLD"
 * ════════════════════════════════════════════════════════════════════════
 *
 * A poster, centred: a huge uppercase headline whose second line drops to a
 * softer green, one yellow pill, and — carrying the middle of the page — the
 * food on a round plate inside a glowing gold orbit, with six glass feature
 * pills standing either side of it and a few tilted cards bobbing around
 * it. A wide glass panel closes the hero with a dotted globe and the line
 * the whole service is built on.
 *
 * ── It is still a SERVER component ──────────────────────────────────────
 * Every moving part here is CSS: the headline's words rise in one after
 * another, leaves and slices of mango drift up behind the poster, the orbit
 * breathes and carries a dot round its ellipse, the seal turns, the cards
 * bob, the globe's dots drift, and a tiny mango beside the call to action
 * turns into a glass of juice on a loop. None of it needs state, so the
 * largest and first-painted section of the site ships no JavaScript — and
 * all of it stops under `prefers-reduced-motion`.
 *
 * ── The numbers are real ────────────────────────────────────────────────
 * "from ₹28" is Amul Taaza at its seeded price, "about 22 minutes" is the
 * figure quoted everywhere else on this page, ₹2,000 is the real cash
 * ceiling and the 4-digit code is the real handover. A hero that invents a
 * claim is the first thing a visitor catches you on.
 */

/** Six facts this service actually keeps — three either side of the plate. */
const FEATS: ReadonlyArray<{ label: string; sub: string; icon: React.ReactNode }> = [
  {
    label: 'Picked today',
    sub: 'By a real shop near you',
    icon: <path d="M12 3c0 4-3 5-3 8a3 3 0 0 0 6 0c0-3-3-4-3-8Z" />,
  },
  {
    label: 'About 22 minutes',
    sub: 'Shelf to your door',
    icon: (
      <>
        <circle cx="12" cy="12" r="8" />
        <path d="M12 8v4l3 2" strokeLinecap="round" />
      </>
    ),
  },
  {
    label: 'Nine aisles',
    sub: 'Fruit to frozen',
    icon: (
      <>
        <rect x="4" y="4" width="7" height="7" rx="1.5" />
        <rect x="13" y="4" width="7" height="7" rx="1.5" />
        <rect x="4" y="13" width="7" height="7" rx="1.5" />
        <rect x="13" y="13" width="7" height="7" rx="1.5" />
      </>
    ),
  },
  {
    label: 'Cash or online',
    sub: 'Cash on delivery to ₹2,000',
    icon: (
      <>
        <rect x="3" y="6" width="18" height="12" rx="2" />
        <path d="M3 10h18" />
      </>
    ),
  },
  {
    label: 'Code-locked handover',
    sub: 'A 4-digit code at the door',
    icon: (
      <>
        <rect x="5" y="11" width="14" height="9" rx="2" />
        <path d="M8 11V8a4 4 0 0 1 8 0v3" />
      </>
    ),
  },
  {
    label: 'Line-by-line refunds',
    sub: 'One missing lemon, one refund',
    icon: <path d="M4 12a8 8 0 1 0 2.4-5.7M4 4v4h4" strokeLinecap="round" strokeLinejoin="round" />,
  },
];

/** The photograph on the plate. */
/* The client app's first onboarding illustration: the grocer, the bag. */
const LEAD = {
  src: '/brand/onboarding-1.jpg',
  alt: 'A grocer in a green cap carrying a paper bag of bread, milk and greens',
};

/** The headline, a word at a time, so each word can rise on its own beat. */
const HEAD = ['Fresh', 'from', 'the', 'mandi,'] as const;
const HEAD_SOFT = ['to', 'your', 'door.'] as const;

function Words({ words, from }: { words: readonly string[]; from: number }) {
  return (
    <>
      {/* The space sits BETWEEN the inline-blocks: inside one, trailing
          white space is trimmed and the words would run together. */}
      {words.map((word, i) => (
        <Fragment key={word}>
          <span className="mk-w" style={{ ['--w' as string]: from + i }}>
            {word}
          </span>
          {i < words.length - 1 ? ' ' : null}
        </Fragment>
      ))}
    </>
  );
}

/* Things drifting up behind the poster: leaves, small mangoes, a slice and
   a drop of juice. Position, size, speed and phase per piece; every paint
   is a produce token. */
const DRIFT: ReadonlyArray<{ kind: 'leaf' | 'mango' | 'slice' | 'drop'; x: string; y: string; s: number; t: string; d: string }> = [
  { kind: 'leaf', x: '6%', y: '18%', s: 1, t: '13s', d: '-2s' },
  { kind: 'mango', x: '14%', y: '62%', s: 0.9, t: '16s', d: '-7s' },
  { kind: 'drop', x: '24%', y: '34%', s: 0.7, t: '11s', d: '-4s' },
  { kind: 'slice', x: '78%', y: '22%', s: 0.9, t: '15s', d: '-1s' },
  { kind: 'leaf', x: '88%', y: '56%', s: 1.2, t: '14s', d: '-9s' },
  { kind: 'drop', x: '70%', y: '70%', s: 0.6, t: '12s', d: '-5s' },
  { kind: 'mango', x: '92%', y: '12%', s: 0.7, t: '18s', d: '-11s' },
  { kind: 'leaf', x: '36%', y: '80%', s: 0.8, t: '17s', d: '-3s' },
  { kind: 'slice', x: '58%', y: '8%', s: 0.6, t: '19s', d: '-12s' },
  { kind: 'leaf', x: '48%', y: '46%', s: 0.7, t: '21s', d: '-15s' },
];

function DriftPiece({ kind }: { kind: (typeof DRIFT)[number]['kind'] }) {
  switch (kind) {
    case 'leaf':
      return <path className="mk-drift__leaf" d="M2 22C2 10 10 2 22 2C22 14 14 22 2 22Z" />;
    case 'mango':
      return (
        <>
          <path className="mk-drift__mango" d="M13 3C19 3 22 8 22 13C22 19 17 22 12 22C6 22 3 18 3 13C3 7 7 3 13 3Z" />
          <path className="mk-drift__leaf" d="M13 4C14 1 17 0 20 1C18 3 16 4 13 4Z" />
        </>
      );
    case 'slice':
      return (
        <>
          <path className="mk-drift__mango" d="M2 8A10 10 0 0 0 22 8Z" />
          <path className="mk-drift__flesh" d="M4.5 8.5A7.5 7.5 0 0 0 19.5 8.5Z" />
        </>
      );
    default:
      return <path className="mk-drift__drop" d="M12 2C12 2 5 11 5 15A7 7 0 0 0 19 15C19 11 12 2 12 2Z" />;
  }
}

/** A tiny mango that becomes a glass of juice, on a loop, beside the CTA. */
function JuiceLoop() {
  return (
    <svg viewBox="0 0 48 48" className="mk-juice" aria-hidden="true" focusable="false">
      <g className="mk-juice__mango">
        <path className="mk-juice__fruit" d="M25 9C33 9 37 16 37 23C37 32 31 39 23 39C15 39 11 33 11 26C11 17 17 9 25 9Z" />
        <path className="mk-juice__leaf" d="M25 10C26 5 31 3 35 4C33 8 29 10 25 10Z" />
      </g>
      <g className="mk-juice__glass">
        <path className="mk-juice__cup" d="M14 14H34L31 42H17Z" />
        <clipPath id="mk-juice-cup">
          <path d="M15.5 15.5H32.5L29.8 40.5H18.2Z" />
        </clipPath>
        <g clipPath="url(#mk-juice-cup)">
          <rect className="mk-juice__fill" x="12" y="15" width="24" height="27" />
        </g>
        <path className="mk-juice__straw" d="M27 18L31 4L35 5" fill="none" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
      </g>
    </svg>
  );
}

function Feat({ feat }: { feat: (typeof FEATS)[number] }) {
  return (
    <li className="mk-feat tkr-pill-row">
      <span className="mk-feat__badge tkr-badge-icon" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
          {feat.icon}
        </svg>
      </span>
      <span className="mk-feat__text">
        <span className="mk-feat__label">{feat.label}</span>
        <span className="mk-feat__sub">{feat.sub}</span>
      </span>
    </li>
  );
}

export function Hero() {
  return (
    <section className="mk-hero" id="top">
      {/* Forest light pooling behind the poster. Decorative only. */}
      <div className="mk-hero__wash" aria-hidden="true" />
      <div className="mk-hero__drift" aria-hidden="true">
        {DRIFT.map((piece, i) => (
          <span
            className="mk-drift"
            key={i}
            style={{
              ['--x' as string]: piece.x,
              ['--y' as string]: piece.y,
              ['--sz' as string]: piece.s,
              ['--t' as string]: piece.t,
              ['--d' as string]: piece.d,
            }}
          >
            <svg viewBox="0 0 24 24">
              <DriftPiece kind={piece.kind} />
            </svg>
          </span>
        ))}
      </div>

      <div className="mk-shell mk-hero__grid">
        <div className="mk-hero__copy">
          <p className="mk-hero__eyebrow">
            <span className="tkr-live" aria-hidden="true" />
            {APP_NAME} · fresh · local
          </p>

          <h1 className="mk-hero__title tkr-mega">
            <Words words={HEAD} from={0} />{' '}
            <span className="mk-hero__em tkr-mega__soft">
              <Words words={HEAD_SOFT} from={HEAD.length} />
              {/* A drawn swash, not a border: it has the wobble of a pen,
                  which a straight 2px rule cannot imitate. It draws itself
                  in once the headline has landed. */}
              <svg
                className="mk-hero__swash"
                viewBox="0 0 320 14"
                preserveAspectRatio="none"
                aria-hidden="true"
              >
                <path
                  d="M3 9.5C54 4.5 120 2.5 186 4.5c47 1.4 90 3.6 131 6"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="3"
                  strokeLinecap="round"
                  pathLength={1}
                />
              </svg>
            </span>
          </h1>

          <p className="mk-hero__lede">
            Not a warehouse with a catalogue stapled on. It is the kirana, the dairy
            and the bakery already on your street — picked by a real shop near you and
            handed over in about twenty minutes.
          </p>

          <div className="mk-hero__cta">
            <Link className="tkr-cta mk-hero__go" href="/shop">
              Start shopping
              <svg viewBox="0 0 24 24" aria-hidden="true" className="tkr-cta__arrow">
                <path
                  d="M5 12h13m0 0-5-5m5 5-5 5"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </Link>
            <Link className="mk-pill mk-pill--outline" href="/#how-it-works">
              See how it works
            </Link>
          </div>

          <Link className="mk-juicechip" href="/#mango-journey">
            <JuiceLoop />
            <span>Follow one mango from tree to door</span>
          </Link>
        </div>

        {/* ── the stage: pills · plate in an orbit · pills ─────────────── */}
        <div className="mk-stage">
          <ul className="mk-feats mk-feats--left">
            {FEATS.slice(0, 3).map((feat) => (
              <Feat feat={feat} key={feat.label} />
            ))}
          </ul>

          <div className="mk-art">
            <span className="mk-art__orbit tkr-orbit" aria-hidden="true">
              <span className="mk-art__moon" />
            </span>
            <span className="mk-art__orbit mk-art__orbit--b tkr-orbit" aria-hidden="true" />

            <figure className="mk-arch">
              <Image
                src={LEAD.src}
                alt={LEAD.alt}
                width={790}
                height={1031}
                className="mk-arch__img"
                priority
                sizes="(max-width: 900px) 70vw, 380px"
              />
            </figure>

            {/* The rotating seal. The text is drawn around a circular path, so
                it curves properly instead of being faked with per-letter
                rotations that break at any other font size. */}
            <span className="mk-seal" aria-hidden="true">
              <svg viewBox="0 0 120 120" className="mk-seal__type">
                <defs>
                  <path
                    id="mk-seal-path"
                    d="M60,60 m-44,0 a44,44 0 1,1 88,0 a44,44 0 1,1 -88,0"
                    fill="none"
                  />
                </defs>
                <text>
                  <textPath href="#mk-seal-path" startOffset="0">
                    · FROM THE MANDI · TO YOUR DOOR
                  </textPath>
                </text>
              </svg>
              <svg viewBox="0 0 24 24" className="mk-seal__leaf">
                <path d="M12 3c0 4-3 5-3 8a3 3 0 0 0 6 0c0-3-3-4-3-8Z" fill="currentColor" />
              </svg>
            </span>

            <span className="mk-float mk-float--eta">
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" strokeWidth="1.6" />
                <path d="M12 8v4l3 2" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
              </svg>
              At your door in 22 minutes
            </span>

            <span className="mk-float mk-float--price">
              <span className="mk-float__eyebrow">On the shelf today</span>
              <span className="mk-float__name">Amul Taaza Milk</span>
              <span className="mk-float__value">from ₹28</span>
            </span>

            <span className="mk-float mk-float--pick">
              <span className="mk-float__thumb">
                <Image src="/products/curd.jpg" alt="" width={96} height={96} />
              </span>
              <span>
                <span className="mk-float__eyebrow">Picked at dawn</span>
                <span className="mk-float__name">Nandini Fresh Curd</span>
              </span>
            </span>

            <span className="mk-tile mk-tile--a" aria-hidden="true">
              <Image src="/products/banana.jpg" alt="" width={120} height={120} />
            </span>
            <span className="mk-tile mk-tile--b" aria-hidden="true">
              <Image src="/products/carrot.jpg" alt="" width={120} height={120} />
            </span>

            <span className="mk-leaf mk-leaf--a" aria-hidden="true">
              <svg viewBox="0 0 24 24">
                <path d="M12 3c0 4-3 5-3 8a3 3 0 0 0 6 0c0-3-3-4-3-8Z" fill="currentColor" />
              </svg>
            </span>
            <span className="mk-leaf mk-leaf--b" aria-hidden="true">
              <svg viewBox="0 0 24 24">
                <path d="M12 3c0 4-3 5-3 8a3 3 0 0 0 6 0c0-3-3-4-3-8Z" fill="currentColor" />
              </svg>
            </span>
          </div>

          <ul className="mk-feats mk-feats--right">
            {FEATS.slice(3).map((feat) => (
              <Feat feat={feat} key={feat.label} />
            ))}
          </ul>
        </div>

        {/* ── the closing glass panel ───────────────────────────────────── */}
        <div className="mk-hero__panel">
          <span className="mk-globe" aria-hidden="true" />
          <p className="mk-hero__tag">
            The shop on your street,
            <span> one tap away.</span>
          </p>
          <p className="mk-scroll" aria-hidden="true">
            <span className="mk-scroll__mouse">
              <span className="mk-scroll__dot" />
            </span>
            scroll to explore
          </p>
        </div>
      </div>
    </section>
  );
}
