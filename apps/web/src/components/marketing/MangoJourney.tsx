import { APP_NAME } from '@/config/brand';
import { MagneticLink } from './MagneticLink';
import { ScrollScene } from './ScrollScene';

/**
 * ════════════════════════════════════════════════════════════════════════
 *  THE MANGO JOURNEY — one fruit, five stages, played by the scroll bar
 * ════════════════════════════════════════════════════════════════════════
 *
 * A raw green mango ripens on its branch, drops onto a board and sheds its
 * peel, goes into a blender jar and becomes juice, is poured into a bottle
 * and a carton, and rides away in a delivery box.
 *
 * ── How it moves ─────────────────────────────────────────────────────────
 * This file is a Server Component: the whole illustration is static SVG.
 * `ScrollScene` (a few dozen lines of client code) writes `--p` and
 * `--s1 … --s5` on the section as the visitor scrolls, and marketing.css
 * derives every motion from those numbers — `--drop`, `--peel`, `--fill`
 * and the rest are clamped slices of a stage, declared once on `.mj`.
 *
 * ── How the SVG is built so CSS can move it ──────────────────────────────
 * A CSS transform on an SVG element pivots on that element's LOCAL origin.
 * So every moving part is drawn around its own pivot at (0, 0) and placed
 * by a parent `<g transform="translate(…)">`: the mango round its centre,
 * each peel strip round the foot of its strip, the jar round its spout, a
 * bottle round the middle of its base. The parent positions; the child
 * moves. They never fight over the same property.
 *
 * ── Without motion ───────────────────────────────────────────────────────
 * Server-rendered, and under `prefers-reduced-motion`, the section is a
 * single finished composition — the ripe mango still on its branch, the
 * bottle and carton already in the delivery box — beside all five captions
 * as an ordinary list. No sticky stage, no tall scroll, nothing to scrub.
 *
 * ── Honesty ──────────────────────────────────────────────────────────────
 * The carton is a generic carton wearing this product's own name; it is
 * not modelled on any real juice brand. "About 22 minutes" and "5 km" are
 * the same figures the rest of the page quotes.
 */

/* The mango, centred on (0, 0): 108 wide, 130 tall, stem end at the top. */
const MANGO = 'M4 -64C40 -64 56 -30 54 8C52 46 26 66 -2 66C-30 66 -52 46 -52 12C-52 -22 -34 -64 4 -64Z';

/* A leaf, its base at (0, 0), pointing along +x. */
const LEAF = 'M0 0C16 -15 48 -17 72 0C48 17 16 15 0 0Z';

/* Four vertical strips of peel. Each overlaps its neighbour by a pixel so no
   seam of flesh shows through the anti-aliasing while the skin is whole. */
const PETALS = [
  { x: -60, w: 34, pivot: -40, a: '-104deg', dx: '-30px' },
  { x: -27, w: 30, pivot: -12, a: '-52deg', dx: '-12px' },
  { x: 2, w: 29, pivot: 16, a: '52deg', dx: '12px' },
  { x: 30, w: 32, pivot: 44, a: '104deg', dx: '30px' },
] as const;

/* Leaves along the branch: position and angle. */
const LEAVES: ReadonlyArray<readonly [number, number, number]> = [
  [70, 52, 150],
  [120, 52, -28],
  [190, 70, 32],
  [250, 84, -34],
  [300, 92, 46],
  [430, 84, -22],
  [500, 76, 38],
  [580, 64, -36],
  [650, 62, 28],
  [730, 70, -24],
];

const BOTTLE =
  'M-30 -10Q-30 0 -20 0L20 0Q30 0 30 -10L30 -112C30 -136 11 -140 11 -158L11 -180L-11 -180L-11 -158C-11 -140 -30 -136 -30 -112Z';

/* The blender jar, in blender coordinates (the base sits on (0, 0)). The
   spout is its top-left tip at (-88, -262) — the point it pours from. */
const JAR = 'M-50 -62L-72 -250Q-78 -258 -88 -262L74 -262L72 -250L50 -62Z';
const JAR_INSIDE = 'M-46 -66L-67 -250L67 -250L46 -66Z';

/** A liquid surface, flat at y = 0, rippled, and deep enough to fill a jar at any tilt. */
function waveBody(depth: number): string {
  let d = 'M-260 0';
  for (let x = -260; x < 260; x += 40) d += `q10 -5 20 0t20 0`;
  return `${d}L260 ${depth}L-260 ${depth}Z`;
}
const WAVE = waveBody(280);
const FOAM = waveBody(7);

const SPARKS: ReadonlyArray<readonly [number, number]> = [
  [432, 138],
  [290, 168],
  [434, 252],
];
const STAR = 'M0 -9L2.2 -2.2L9 0L2.2 2.2L0 9L-2.2 2.2L-9 0L-2.2 -2.2Z';

const BUBBLES: ReadonlyArray<readonly [number, number, number]> = [
  [-30, 0, 3],
  [-8, 0.5, 4],
  [14, 0.25, 2.5],
  [32, 0.8, 3.5],
  [-20, 1.1, 2.5],
];

const STAGES = [
  {
    key: 'ripen',
    label: 'Ripen',
    title: 'Green on the branch',
    body: 'Every mango starts out hard, sour and leaf-green. A few more days of sun and it blushes gold from the cheek outward.',
  },
  {
    key: 'peel',
    label: 'Peel',
    title: 'Ripe, dropped, peeled',
    body: 'When it is ready it lets go. The skin comes away in strips, and the flesh underneath is the colour of late afternoon.',
  },
  {
    key: 'blend',
    label: 'Blend',
    title: 'Into the jar',
    body: 'A whirl in the blender, a few bubbles, and the fruit you could hold is now something you can pour.',
  },
  {
    key: 'pour',
    label: 'Pour',
    title: 'Bottle or carton',
    body: 'Capped bottle or a carton with its straw — whichever you reach for, the shops near you keep it on the shelf.',
  },
  {
    key: 'deliver',
    label: 'Deliver',
    title: 'From the orchard to your door in about 22 minutes',
    body: 'A rider collects it from a shop within 5 km and hands it over against a four-digit code at your door.',
  },
] as const;

/** The mango's skin: body, sun-blushed cheek and a glint. */
function Skin() {
  return (
    <>
      <path className="mj-skin" d={MANGO} />
      <ellipse className="mj-cheek" cx="22" cy="-6" rx="32" ry="40" fill="url(#mj-cheek)" />
      <ellipse className="mj-glint" cx="-24" cy="-26" rx="8" ry="17" transform="rotate(18 -24 -26)" />
    </>
  );
}

/** The little mango printed on the bottle label and the carton. */
function MangoMark({ x, y, s }: { x: number; y: number; s: number }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`}>
      <path className="mj-mark-leaf" d={LEAF} transform="translate(6 -60) rotate(-40)" />
      <path className="mj-mark-fruit" d={MANGO} />
      <ellipse cx="22" cy="-6" rx="32" ry="40" fill="url(#mj-cheek)" />
    </g>
  );
}

function Scene() {
  const longName = APP_NAME.length > 9;

  return (
    <svg
      className="mj-svg"
      viewBox="0 0 800 560"
      preserveAspectRatio="xMidYMid meet"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <radialGradient id="mj-glow">
          <stop offset="0" className="mj-stop-glow" />
          <stop offset="1" className="mj-stop-glow mj-stop--clear" />
        </radialGradient>
        <radialGradient id="mj-cheek">
          <stop offset="0" className="mj-stop-blush" />
          <stop offset="1" className="mj-stop-blush mj-stop--clear" />
        </radialGradient>
        {PETALS.map((petal, i) => (
          <clipPath id={`mj-band-${i}`} key={petal.x}>
            <rect x={petal.x} y="-72" width={petal.w} height="144" />
          </clipPath>
        ))}
        <clipPath id="mj-jar-in">
          <path d={JAR_INSIDE} />
        </clipPath>
        <clipPath id="mj-bottle-in">
          <path d={BOTTLE} />
        </clipPath>
        <clipPath id="mj-carton-in">
          <rect x="-42" y="-170" width="84" height="170" />
        </clipPath>
      </defs>

      {/* ── backdrop: a warm pool of light that ripens with the fruit ── */}
      <circle className="mj-glow" cx="400" cy="250" r="250" fill="url(#mj-glow)" />
      <rect className="mj-counter" x="20" y="500" width="760" height="10" rx="5" />

      {/* ── 1 · the branch ───────────────────────────────────────────── */}
      <g className="mj-branch-out">
        <path
          className="mj-bark"
          d="M-20 60C100 38 240 100 360 92S640 52 820 78"
          fill="none"
          strokeWidth="13"
          strokeLinecap="round"
        />
        {LEAVES.map(([x, y, a], i) => (
          <g transform={`translate(${x} ${y}) rotate(${a})`} key={`${x}-${y}`}>
            <g className="mj-leafsway" style={{ ['--k' as string]: i }}>
              <path className={i % 3 === 1 ? 'mj-leaf mj-leaf--dark' : 'mj-leaf'} d={LEAF} />
              <path className="mj-rib" d="M4 0L64 0" fill="none" />
            </g>
          </g>
        ))}
      </g>

      {/* sparkles once it is ripe */}
      {SPARKS.map(([x, y], i) => (
        <g transform={`translate(${x} ${y})`} key={`${x}-${y}`}>
          <path className="mj-spark" d={STAR} style={{ ['--k' as string]: i }} />
        </g>
      ))}

      {/* ── 2 · the chopping board ───────────────────────────────────── */}
      <g transform="translate(360 481)">
        <g className="mj-board">
          <rect className="mj-wood" x="-130" y="-11" width="260" height="22" rx="9" />
          <rect className="mj-wood" x="120" y="-7" width="58" height="14" rx="7" />
          <circle className="mj-wood-dark" cx="166" cy="0" r="3.5" />
          <path className="mj-grain" d="M-110 -3H40M-60 4H90" fill="none" />
        </g>
      </g>

      {/* ── the mango: sways, drops, is peeled, slides, flies ────────── */}
      <g transform="translate(360 92)">
        <g className="mj-sway">
          <g className="mj-branch-out">
            <path className="mj-stalk" d="M0 0C2 14 -2 28 2 44" fill="none" strokeWidth="4" strokeLinecap="round" />
            <g transform="translate(0 6) rotate(150)">
              <path className="mj-leaf" d={LEAF} />
            </g>
            <g transform="translate(2 10) rotate(24)">
              <path className="mj-leaf mj-leaf--dark" d={LEAF} />
            </g>
          </g>
          <g transform="translate(0 108)">
            <g className="mj-drop">
              <g className="mj-slide">
                <g className="mj-fly">
                  <rect className="mj-nub" x="1" y="-72" width="5" height="10" rx="2" />
                  {/* the flesh and its pit, under the skin */}
                  <path className="mj-flesh" d={MANGO} transform="scale(0.9)" />
                  <ellipse className="mj-pit" cx="3" cy="4" rx="21" ry="38" />
                  <ellipse className="mj-juicy" cx="-20" cy="-18" rx="7" ry="15" transform="rotate(18 -20 -18)" />

                  {/* the skin in four strips, each pivoting on its foot */}
                  {PETALS.map((petal, i) => (
                    <g transform={`translate(${petal.pivot} 58)`} key={petal.x}>
                      <g
                        className="mj-petal"
                        style={{
                          ['--k' as string]: i,
                          ['--a' as string]: petal.a,
                          ['--dx' as string]: petal.dx,
                        }}
                      >
                        <g transform={`translate(${-petal.pivot} -58)`}>
                          <g clipPath={`url(#mj-band-${i})`}>
                            <Skin />
                          </g>
                        </g>
                      </g>
                    </g>
                  ))}
                  {/* the whole skin, until the first cut */}
                  <g className="mj-skin-whole">
                    <Skin />
                  </g>
                </g>
              </g>
            </g>
          </g>
        </g>
      </g>

      {/* the door it is all for — behind the ride, so the scooter passes in front */}
      <g transform="translate(690 500)">
        <g className="mj-home">
          <path className="mj-home-roof" d="M-58 -78L0 -124L58 -78Z" />
          <rect className="mj-home-wall" x="-46" y="-80" width="92" height="80" rx="3" />
          <rect className="mj-home-door" x="-13" y="-46" width="26" height="46" rx="3" />
          <circle className="mj-home-knob" cx="7" cy="-22" r="2.2" />
          <rect className="mj-home-window" x="-36" y="-66" width="16" height="16" rx="2" />
          <rect className="mj-home-window" x="20" y="-66" width="16" height="16" rx="2" />
        </g>
      </g>
      {/* ── 4 + 5 · bottle, carton and the ride that takes them away ─── */}
      <g className="mj-ride">
        <g className="mj-speedlines">
          <path className="mj-speed" d="M300 440H392M318 462H400M290 484H384" fill="none" />
        </g>

        {/* the box's back wall and the scooter, arriving from the right */}
        <g className="mj-scoot-in">
          <g transform="translate(520 500)">
            <rect className="mj-box-back" x="-110" y="-214" width="140" height="118" rx="10" />
            <rect className="mj-rack" x="-100" y="-96" width="120" height="6" rx="3" />
            <path
              className="mj-scoot"
              d="M-40 -34C-44 -72 -12 -92 30 -92L78 -92C90 -92 92 -78 82 -66L64 -44L-40 -34Z"
            />
            <rect className="mj-scoot" x="58" y="-46" width="68" height="12" rx="6" />
            <path className="mj-scoot" d="M118 -36L136 -134L152 -134L146 -36Z" />
            <path className="mj-bar" d="M144 -134L154 -152L178 -152" fill="none" strokeWidth="5" strokeLinecap="round" />
            <circle className="mj-lamp" cx="157" cy="-118" r="6" />
            <rect className="mj-seat" x="28" y="-102" width="56" height="12" rx="6" />
            {/* the rider */}
            <path className="mj-legs" d="M52 -100L96 -96L114 -50" fill="none" strokeWidth="11" strokeLinecap="round" strokeLinejoin="round" />
            <path className="mj-jacket" d="M42 -98C38 -130 46 -150 64 -160L82 -156C92 -140 90 -120 86 -98Z" />
            <path className="mj-arm" d="M78 -148L112 -132L146 -146" fill="none" strokeWidth="9" strokeLinecap="round" strokeLinejoin="round" />
            <circle className="mj-helmet" cx="72" cy="-176" r="15" />
            <rect className="mj-visor" x="74" y="-182" width="14" height="9" rx="4" />
            {[0, 150].map((x) => (
              <g transform={`translate(${x} -24)`} key={x}>
                <circle className="mj-tyre" r="22" />
                <g className="mj-wheel">
                  <circle className="mj-hub" r="9" />
                  <path className="mj-spoke" d="M-15 0H15M0 -15V15" fill="none" />
                </g>
              </g>
            ))}
          </g>
        </g>

        {/* the bottle */}
        <g transform="translate(200 500)">
          <g className="mj-hop mj-hop--bottle">
            <g className="mj-in">
              <path className="mj-glass" d={BOTTLE} />
              <g clipPath="url(#mj-bottle-in)">
                <rect className="mj-juice mj-fill-bottle" x="-34" y="-184" width="68" height="184" />
              </g>
              <path className="mj-outline" d={BOTTLE} />
              <path className="mj-shine" d="M-20 -108V-26" fill="none" />
              <g className="mj-label">
                <rect className="mj-label-card" x="-30" y="-98" width="60" height="44" rx="3" />
                <MangoMark x={-12} y={-76} s={0.15} />
                <text className="mj-label-text" x="10" y="-70" textAnchor="middle">
                  Mango
                </text>
              </g>
              <g transform="translate(0 -180)">
                <g className="mj-lidcap">
                  <rect className="mj-lidcap-body" x="-13" y="-14" width="26" height="15" rx="3" />
                  <path className="mj-lidcap-ridge" d="M-7 -11V-2M0 -11V-2M7 -11V-2" fill="none" />
                </g>
              </g>
            </g>
          </g>
        </g>

        {/* the carton — generic, wearing this product's own name */}
        <g transform="translate(340 500)">
          <g className="mj-hop mj-hop--carton">
            <g className="mj-in">
              <g transform="translate(26 -182)">
                <g className="mj-straw">
                  <path className="mj-straw-body" d="M-3 4L-3 -48L10 -62L14 -58L3 -46L3 4Z" />
                </g>
              </g>
              <rect className="mj-carton-inner" x="-42" y="-170" width="84" height="170" />
              <g clipPath="url(#mj-carton-in)">
                <rect className="mj-juice mj-fill-carton" x="-46" y="-172" width="92" height="172" />
              </g>
              <path className="mj-carton-side" d="M42 0L60 -12L60 -182L42 -170Z" />
              <path className="mj-carton-top" d="M-42 -170L-24 -182L60 -182L42 -170Z" />
              <rect className="mj-carton-face" x="-42" y="-170" width="84" height="170" />
              <g className="mj-print">
                <path className="mj-print-wave" d="M-42 -46C-22 -60 8 -30 42 -52L42 0L-42 0Z" />
                <path className="mj-print-wave2" d="M-42 -30C-14 -44 14 -18 42 -34L42 0L-42 0Z" />
                <MangoMark x={0} y={-100} s={0.34} />
                <text
                  className="mj-carton-brand"
                  x="0"
                  y="-144"
                  textAnchor="middle"
                  {...(longName ? { textLength: 74, lengthAdjust: 'spacingAndGlyphs' } : {})}
                >
                  {APP_NAME}
                </text>
                <text className="mj-carton-name" x="0" y="-60" textAnchor="middle">
                  Mango
                </text>
              </g>
            </g>
          </g>
        </g>

        {/* the box's front wall, over the bottle and carton */}
        <g className="mj-scoot-in">
          <g transform="translate(520 500)">
            <rect className="mj-box-front" x="-110" y="-206" width="140" height="110" rx="10" />
            <text
              className="mj-box-brand"
              x="-40"
              y="-146"
              textAnchor="middle"
              {...(longName ? { textLength: 112, lengthAdjust: 'spacingAndGlyphs' } : {})}
            >
              {APP_NAME}
            </text>
            <path className="mj-box-smile" d="M-70 -128Q-40 -112 -10 -128" fill="none" strokeWidth="4" strokeLinecap="round" />
          </g>
        </g>
      </g>

      {/* ── the pour streams ─────────────────────────────────────────── */}
      <g transform="translate(200 250)">
        <rect className="mj-juice mj-stream mj-stream--1" x="-3.5" y="0" width="7" height="70" rx="3.5" />
      </g>
      <g transform="translate(340 250)">
        <rect className="mj-juice mj-stream mj-stream--2" x="-3.5" y="0" width="7" height="70" rx="3.5" />
      </g>

      {/* ── 3 + 4 · the blender ──────────────────────────────────────── */}
      <g className="mj-blender">
        <g transform="translate(580 500)">
          <g className="mj-shake">
            <path className="mj-base" d="M-62 0L-54 -56L54 -56L62 0Z" />
            <rect className="mj-plate" x="-58" y="-62" width="116" height="8" rx="3" />
            <g transform="translate(0 -28)">
              <circle className="mj-plate" r="10" />
              <path className="mj-dial" d="M0 0V-7" fill="none" strokeWidth="3" strokeLinecap="round" />
            </g>
            <circle className="mj-power" cx="34" cy="-28" r="4" />

            {/* the jar: moves, then tips on its spout */}
            <g className="mj-jar-move">
              <g transform="translate(-88 -262)">
                <g className="mj-jar-tilt">
                  <g transform="translate(88 262)">
                    <path className="mj-glass" d={JAR} />
                    <g clipPath="url(#mj-jar-in)">
                      <g transform="translate(0 -158)">
                        <g className="mj-level-counter">
                          <g className="mj-level">
                            <path className="mj-juice mj-wave" d={WAVE} />
                            <path className="mj-foam mj-wave mj-wave--b" d={FOAM} />
                            <g transform="translate(0 60) scale(1 0.34)">
                              <path
                                className="mj-vortex"
                                d="M-34 0a34 34 0 1 0 68 0a26 26 0 1 0 -52 0a18 18 0 1 0 36 0a10 10 0 1 0 -20 0"
                                fill="none"
                              />
                            </g>
                            {BUBBLES.map(([x, d, r]) => (
                              <circle
                                className="mj-bubble"
                                cx={x}
                                cy="120"
                                r={r}
                                key={`${x}-${d}`}
                                style={{ ['--d' as string]: `${d}s` }}
                              />
                            ))}
                          </g>
                        </g>
                      </g>
                    </g>
                    <g transform="translate(0 -72)">
                      <path className="mj-blade" d="M-22 -3L0 0L22 -3L0 3Z" />
                    </g>
                    <path className="mj-outline" d={JAR} />
                    <path className="mj-shine" d="M-50 -228L-36 -96" fill="none" />
                    <path className="mj-handle" d="M68 -232C106 -226 106 -112 56 -100" fill="none" strokeWidth="9" strokeLinecap="round" />
                    <g transform="translate(0 -262)">
                      <g className="mj-lid">
                        <rect className="mj-lid-body" x="-80" y="-12" width="158" height="12" rx="4" />
                        <rect className="mj-lid-body" x="-12" y="-22" width="24" height="11" rx="3" />
                      </g>
                    </g>
                  </g>
                </g>
              </g>
            </g>
          </g>
        </g>
      </g>

      {/* ── 5 · delivered ────────────────────────────────────────────── */}
      <g transform="translate(690 368)">
        <g className="mj-pin">
          <path className="mj-pin-body" d="M0 0C-6 -14 -22 -26 -22 -44A22 22 0 0 1 22 -44C22 -26 6 -14 0 0Z" />
          <path className="mj-pin-tick" d="M-9 -44L-3 -38L9 -51" fill="none" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
        </g>
      </g>
    </svg>
  );
}

export function MangoJourney() {
  return (
    <ScrollScene className="mj" id="mango-journey" labelledBy="mj-title" stages={STAGES.length}>
      <div className="mj-sticky" data-scene-sticky="">
        <div className="mk-shell mj-layout">
          <header className="mj-head">
            <p className="mk-eyebrow">The mango journey</p>
            <h2 className="mk-title mj-title" id="mj-title">
              One green mango, <em>all the way to your door.</em>
            </h2>
          </header>

          <div className="mj-stage">
            <Scene />
          </div>

          <div className="mj-panel">
            {/* Real text, all five always in the document. In the scroll
                version only the current one is shown; a screen reader reads
                the whole story as a list either way. */}
            <ol className="mj-caps">
              {STAGES.map((stage, i) => (
                <li className="mj-cap" key={stage.key} style={{ ['--i' as string]: i }}>
                  <span className="mj-cap__n mono">
                    {String(i + 1).padStart(2, '0')} · {stage.label}
                  </span>
                  <h3 className="mj-cap__title">{stage.title}</h3>
                  <p className="mj-cap__body">{stage.body}</p>
                </li>
              ))}
            </ol>

            <div className="mj-rail" aria-hidden="true">
              <span className="mj-rail__fill" />
              {STAGES.map((stage) => (
                <span className="mj-rail__tick" key={stage.key} />
              ))}
            </div>

            <div className="mj-cta">
              <MagneticLink href="/shop" variant="solid">
                Start shopping
              </MagneticLink>
            </div>
          </div>
        </div>
      </div>
    </ScrollScene>
  );
}
