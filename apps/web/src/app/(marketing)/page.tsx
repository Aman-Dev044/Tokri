import type { Metadata } from 'next';
import Link from 'next/link';
import { AISLES } from '@mandi/design-system';

import { Hero } from '@/components/marketing/Hero';
import { ProduceTicker } from '@/components/marketing/ProduceTicker';
import { AisleShowcase } from '@/components/marketing/AisleShowcase';
import { FeaturedShelf } from '@/components/marketing/FeaturedShelf';
import { DeliveryCheck } from '@/components/marketing/DeliveryCheck';
import { Faq } from '@/components/marketing/Faq';
import { MagneticLink } from '@/components/marketing/MagneticLink';
import { MangoJourney } from '@/components/marketing/MangoJourney';
import { InViewKit } from '@/components/marketing/InViewKit';
import { CountUp } from '@/components/marketing/CountUp';
import { APP_NAME, APP_TITLE } from '@/config/brand';

export const metadata: Metadata = {
  // `absolute` opts out of the root layout's `%s · <brand>` template. Without
  // it the home page reads "SmartMartKart — fill your basket · SmartMartKart", because the
  // template appends the brand to a title that already carries it.
  title: { absolute: APP_TITLE },
  description:
    'Groceries from the kirana, dairy and bakery already near you. Nine aisles, each with its own colour, and an app that re-tints as you walk through them. Delivery in about 22 minutes across a 5 km radius.',
  alternates: { canonical: '/' },
  openGraph: {
    title: APP_TITLE,
    description:
      'Nine aisles, nine colours, one market. Multi-vendor grocery delivery built for India.',
    url: '/',
    type: 'website',
  },
};

/* SSG + ISR. The landing page must be instant and crawlable (plan section 3.3).
   One hour is long enough to stay cheap and short enough that a copy change
   does not need a deploy. */
export const revalidate = 3600;

/* A line icon per step, drawn on a 24-unit grid. Each pops in as its card
   arrives and gives a small wiggle on hover. */
const STEP_ICONS: ReadonlyArray<React.ReactNode> = [
  // a shop front
  <>
    <path d="M4 9l1.5-5h13L20 9" />
    <path d="M4 9a2.7 2.7 0 0 0 5.3 0 2.7 2.7 0 0 0 5.4 0 2.7 2.7 0 0 0 5.3 0" />
    <path d="M5.5 11v9h13v-9M10 20v-5h4v5" />
  </>,
  // aisles: three shelves
  <>
    <rect x="3.5" y="4" width="17" height="16" rx="2" />
    <path d="M3.5 9.5h17M3.5 14.5h17" />
    <circle cx="8" cy="7" r="1" />
    <circle cx="14" cy="12" r="1" />
    <circle cx="10" cy="17.3" r="1" />
  </>,
  // a packed bag with a tick
  <>
    <path d="M5 8h14l-1.2 12H6.2Z" />
    <path d="M9 8V6.5a3 3 0 0 1 6 0V8" />
    <path d="M9.3 14l2 2 3.6-4" />
  </>,
  // the four-digit code
  <>
    <rect x="3" y="6" width="18" height="12" rx="3" />
    <circle cx="7.5" cy="12" r="1.1" />
    <circle cx="10.5" cy="12" r="1.1" />
    <circle cx="13.5" cy="12" r="1.1" />
    <circle cx="16.5" cy="12" r="1.1" />
  </>,
];

const STEPS = [
  {
    n: '01',
    title: 'Pick a shop, not a warehouse',
    body: `${APP_NAME} shows the stores within 5 km that are actually open right now. One vendor per cart, so one order is one pickup and one rider — which is the only way grocery delivery is ever genuinely fast.`,
  },
  {
    n: '02',
    title: 'Walk the aisles',
    body: 'Choose Fruits and the whole app turns tomato. Choose Frozen and it turns frost. You are never three taps deep wondering which category you are in — the interface has already told you.',
  },
  {
    n: '03',
    title: 'The shop packs it while you watch',
    body: 'Accepted, packing, ready. Every state change is stamped by the person who made it, with a timestamp, and it reaches you the moment it happens rather than on the next refresh.',
  },
  {
    n: '04',
    title: 'A four-digit code closes it',
    body: 'Your rider asks for a four-digit code at the door. It works for cash and for prepaid, it proves the handover, and it is the same ritual every single time.',
  },
];

const WHY = [
  {
    head: 'One vendor per order',
    body: 'Splitting a basket across three shops means three pickups, three riders and three things to go wrong. Switching shops parks your old basket instead of destroying it — it is still there when you come back.',
  },
  {
    head: 'The price you saw is the price you pay',
    body: 'Every line is stored in integer paise and re-checked at checkout against live stock. If the shop is out of one ₹40 item, they part-fulfil and that line refunds itself. Your ₹900 order does not die over a missing lemon.',
  },
  {
    head: 'Cash is a first-class citizen',
    body: 'Cash on delivery, up to ₹2,000, toggled per shop. Not a grudging fallback buried under a payment sheet — the default half of Indian grocery.',
  },
  {
    head: 'Free until the shop says yes',
    body: 'Cancel with no charge and no argument right up to the moment a vendor accepts. After that it needs their nod, and every step of that conversation is on the record.',
  },
] as const;

const WHY_TONES = ['mint', 'coral', 'violet', 'gold'] as const;

export default function LandingPage() {
  return (
    <>
      <InViewKit />
      <Hero />
      <ProduceTicker />

      {/* ── ONE MANGO, TREE TO DOOR — the scroll-played story ──────────── */}
      <MangoJourney />

      {/* ── WHAT IS ACTUALLY ON THE SHELF ──────────────────────────────── */}
      <FeaturedShelf />

      {/* ── HOW IT WORKS ───────────────────────────────────────────────── */}
      <section className="mk-sec" id="how-it-works">
        <div className="mk-shell">
          <header className="mk-sec__head mk-sec__head--wide tkr-reveal" data-inview="">
            <p className="mk-eyebrow">How it works</p>
            <h2 className="mk-title">
              Four steps. No countdown
              <br />
              screaming at you.
            </h2>
            <p className="mk-lede">
              Everyone else puts a ticking clock on the screen and calls it urgency. We
              would rather tell you exactly what is happening and let you get on with
              your evening.
            </p>
          </header>

          <ul className="mk-grid tkr-reveal-kids" data-inview="">
            {STEPS.map((step, i) => (
              <li className="mk-cell mk-cell--3" key={step.n}>
                <div className="mk-step tkr-card" style={{ ['--i' as string]: i }}>
                  <span className="mk-step__top">
                    <span className="mk-step__n">{step.n}</span>
                    <span className="mk-step__icon" aria-hidden="true">
                      <svg
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.7"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        focusable="false"
                      >
                        {STEP_ICONS[i]}
                      </svg>
                    </span>
                  </span>
                  <h3 className="mk-step__title">{step.title}</h3>
                  <p className="mk-step__body">{step.body}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* ── CAN THEY EVEN USE IT? ──────────────────────────────────────── */}
      <DeliveryCheck />

      {/* ── PILLAR 1: THE CHROMATIC AISLES ─────────────────────────────── */}
      <AisleShowcase />

      {/* ── WHY THIS APP ───────────────────────────────────────────────── */}
      <section className="mk-sec" id="why">
        <div className="mk-shell">
          <header className="mk-sec__head mk-sec__head--wide tkr-reveal" data-inview="">
            <p className="mk-eyebrow">Why {APP_NAME}</p>
            <h2 className="mk-title">
              Built like a market.
              <br />
              <em>Not like a warehouse.</em>
            </h2>
            <p className="mk-lede">
              Open the four biggest grocery apps side by side and they are the same app:
              three-across grids of cramped tiles, one brand colour forever, a timer
              shouting at you. Efficient, forgettable, interchangeable. We went the other
              way on purpose — and it is designed for whichever theme you already use,
              light or dark.
            </p>
          </header>

          <ul className="mk-grid tkr-reveal-kids" data-inview="">
            {WHY.map((item, i) => (
              <li
                className={`mk-cell mk-cell--3 mk-cell--tone-${WHY_TONES[i % WHY_TONES.length]}`}
                key={item.head}
              >
                <div className="mk-claim tkr-card" style={{ ['--i' as string]: i }}>
                  <span className="mk-claim__mark mono">{String(i + 1).padStart(2, '0')}</span>
                  <h3 className="mk-claim__head">{item.head}</h3>
                  <p className="mk-claim__body">{item.body}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* ── VENDOR CTA ─────────────────────────────────────────────────── */}
      <section className="mk-sec" id="vendors">
        <div className="mk-shell">
          <ul className="mk-grid">
            <li className="mk-cell mk-cell--8 tkr-reveal tkr-reveal--left">
              <div className="mk-band tkr-card tkr-card--raised" style={{ ['--i' as string]: 0 }}>
                <p className="mk-eyebrow">For vendors</p>
                <h2 className="mk-title">
                  Your shop. Your prices.
                  <br />
                  Your customers.
                </h2>
                <p className="mk-lede">
                  {APP_NAME} is a marketplace, not a middleman that quietly becomes your
                  competitor. You set your catalogue, your stock and your opening hours.
                  The commission is a flat percentage you agree once — and it is copied
                  onto each order at the moment it is placed, so changing the rate later
                  never rewrites what you have already earned.
                </p>
                <ul className="mk-facts tkr-reveal-kids">
                  <li>
                    <b>Weekly</b> settlement, every Monday
                  </li>
                  <li>
                    <b>Live</b> order board with sound alerts
                  </li>
                  <li>
                    <b>Per-shop</b> cash-on-delivery toggle and cap
                  </li>
                </ul>
                <div className="mk-band__cta">
                  <MagneticLink href="/signup" variant="solid">
                    List your shop
                  </MagneticLink>
                </div>
              </div>
            </li>

            <li className="mk-cell mk-cell--4 mk-cell--tone-gold tkr-reveal tkr-reveal--right">
              <div className="mk-ledger-card tkr-card" style={{ ['--i' as string]: 1 }} data-inview="">
                <p className="mk-eyebrow">Settlement · week 38</p>
                <dl className="mk-ledger tkr-reveal-kids">
                  <div className="mk-ledger__row">
                    <dt>Gross sales</dt>
                    <dd>
                      <CountUp to={184250} prefix="₹" />
                    </dd>
                  </div>
                  <div className="mk-ledger__row">
                    <dt>Commission (8%)</dt>
                    <dd className="mk-ledger__neg">
                      <CountUp to={14740} prefix="−₹" />
                    </dd>
                  </div>
                  <div className="mk-ledger__row">
                    <dt>Refunds</dt>
                    <dd className="mk-ledger__neg">
                      <CountUp to={2110} prefix="−₹" />
                    </dd>
                  </div>
                  <div className="mk-ledger__total">
                    <span>Net payable</span>
                    <CountUp to={167400} prefix="₹" className="mk-ledger__big" durationMs={1600} />
                  </div>
                </dl>
                <p className="mk-note">
                  Illustrative figures. Every amount in {APP_NAME} is stored as integer
                  paise — floating-point rupees produce reports that are off by a few
                  paise and take a week to debug.
                </p>
              </div>
            </li>
          </ul>
        </div>
      </section>

      {/* ── RIDER CTA ──────────────────────────────────────────────────── */}
      <section className="mk-sec" id="riders">
        <div className="mk-shell">
          <ul className="mk-grid">
            <li className="mk-cell mk-cell--4 mk-cell--tone-mint tkr-reveal tkr-reveal--left">
              <div className="mk-offer-card tkr-card" style={{ ['--i' as string]: 0 }} data-inview="">
                <p className="mk-offer__head">
                  <span>Offer</span>
                  <span className="mono">expires in 00:24</span>
                </p>

                <div className="mk-offer__leg">
                  <span className="mk-offer__pin" aria-hidden="true">
                    <span />
                  </span>
                  <span className="mk-offer__where">Sharma Kirana, 2nd Block</span>
                </div>
                <div className="mk-offer__leg mk-offer__leg--drop">
                  <span className="mk-offer__pin" aria-hidden="true">
                    <span />
                  </span>
                  <span className="mk-offer__where">Drop · HSR Layout, Sector 6</span>
                </div>

                <dl className="mk-offer__meta">
                  <div>
                    <dt>Distance</dt>
                    <dd>
                      <CountUp to={3.4} decimals={1} suffix=" km" />
                    </dd>
                  </div>
                  <div>
                    <dt>Payout</dt>
                    <dd>
                      <CountUp to={72} prefix="₹" />
                    </dd>
                  </div>
                  <div>
                    <dt>Items</dt>
                    <dd>
                      <CountUp to={14} />
                    </dd>
                  </div>
                </dl>

                <p className="mk-otp">
                  <span className="mk-eyebrow">Handover code</span>
                  <span aria-hidden="true">
                    {[4, 8, 1, 3].map((d, i) => (
                      <b key={i} style={{ ['--d' as string]: i }}>
                        {d}
                      </b>
                    ))}
                  </span>
                </p>
              </div>
            </li>

            <li className="mk-cell mk-cell--8 tkr-reveal tkr-reveal--right">
              <div className="mk-band tkr-card tkr-card--raised" style={{ ['--i' as string]: 1 }}>
                <p className="mk-eyebrow">For riders</p>
                <h2 className="mk-title">
                  One job on screen.
                  <br />
                  Buttons you can hit
                  <br />
                  wearing gloves.
                </h2>
                <p className="mk-lede">
                  The rider panel is a different piece of design from the shopping app, on
                  purpose. One action per screen, 64-pixel targets, maximum contrast, a big
                  mono ETA you can read at arm&apos;s length in the rain. No decoration,
                  nothing to hunt for.
                </p>
                <ul className="mk-facts tkr-reveal-kids">
                  <li>
                    <b>Offers</b> you accept or decline — never assigned silently
                  </li>
                  <li>
                    <b>Payout</b> shown before you accept, not after
                  </li>
                  <li>
                    <b>Works</b> one-handed, on a bad connection
                  </li>
                </ul>
                <div className="mk-band__cta">
                  <MagneticLink href="/signup" variant="quiet">
                    Ride with {APP_NAME}
                  </MagneticLink>
                </div>
              </div>
            </li>
          </ul>
        </div>
      </section>

      {/* ── FAQ ────────────────────────────────────────────────────────── */}
      <Faq />

      {/* ── CLOSING ────────────────────────────────────────────────────── */}
      <section className="mk-sec mk-sec--tight">
        <div className="mk-shell">
          <ul className="mk-grid">
            <li className="mk-cell mk-cell--12 tkr-reveal tkr-reveal--zoom">
              <div className="mk-closer tkr-card tkr-card--raised" style={{ ['--i' as string]: 0 }} data-inview="">
                {/* The hero's orbit, echoed, with three bits of produce
                    drifting round it. Decorative only. */}
                <span className="mk-closer__orbit tkr-orbit" aria-hidden="true" />
                <span className="mk-closer__bit mk-closer__bit--a" aria-hidden="true">
                  🥭
                </span>
                <span className="mk-closer__bit mk-closer__bit--b" aria-hidden="true">
                  🥕
                </span>
                <span className="mk-closer__bit mk-closer__bit--c" aria-hidden="true">
                  🥛
                </span>
                {/* A basket that fruit keeps tumbling into. Decorative. */}
                <span className="mk-basket" aria-hidden="true">
                  <svg viewBox="0 0 120 100" focusable="false">
                    <ellipse className="mk-basket__shadow" cx="60" cy="94" rx="40" ry="5" />
                    <g className="mk-basket__drop mk-basket__drop--a">
                      <path className="mk-basket__mango" d="M52 26C62 26 66 34 66 42C66 52 58 57 50 57C41 57 37 51 37 43C37 33 43 26 52 26Z" />
                      <path className="mk-basket__leaf" d="M52 27C54 21 60 19 65 20C62 25 57 27 52 27Z" />
                    </g>
                    <g className="mk-basket__drop mk-basket__drop--b">
                      <rect className="mk-basket__carton" x="66" y="22" width="20" height="34" rx="2" />
                      <path className="mk-basket__wave" d="M66 46C72 42 78 50 86 45V56H66Z" />
                      <path className="mk-basket__straw" d="M80 22V12L84 8" fill="none" strokeWidth="2.5" strokeLinecap="round" />
                    </g>
                    <g className="mk-basket__drop mk-basket__drop--c">
                      <path className="mk-basket__leaf" d="M30 46C30 34 38 26 50 26C50 38 42 46 30 46Z" />
                    </g>
                    <path className="mk-basket__handle" d="M22 52C22 18 98 18 98 52" fill="none" strokeWidth="5" strokeLinecap="round" />
                    <path className="mk-basket__body" d="M12 50H108L98 90H22Z" />
                    <path className="mk-basket__weave" d="M18 62H102M21 74H99M42 50L45 90M60 50V90M78 50L75 90" fill="none" />
                  </svg>
                </span>
                <p className="mk-eyebrow">Ready when you are</p>
                {/* The hue underlines each word rather than colouring it. Several of
                    the eight aisle hues cannot clear 4.5:1 as text on either ground
                    (saffron is 2.3:1), and a decorative rule carries the identity
                    without putting an unreadable word on the page. */}
                <h2 className="mk-closer__title">
                  {AISLES.map((a, i) => (
                    <span
                      className="mk-closer__word"
                      key={a.key}
                      style={{ ['--sw' as string]: `var(--aisle-${a.key})`, ['--i' as string]: i }}
                    >
                      {a.name}
                    </span>
                  ))}
                </h2>
                <p className="mk-lede">
                  Nine aisles waiting. Create an account and the market opens in the
                  colour of whatever you reach for first.
                </p>
                <div className="mk-closer__cta">
                  <MagneticLink href="/signup" variant="solid">
                    Create an account
                  </MagneticLink>
                  <Link href="/login" className="mk-btn mk-btn--ghost mk-btn--lg">
                    I already have one
                  </Link>
                </div>
              </div>
            </li>
          </ul>
        </div>
      </section>
    </>
  );
}
