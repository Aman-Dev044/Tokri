import type { Metadata, Viewport } from 'next';
import { Poppins, Space_Mono } from 'next/font/google';
import { THEME_INIT_SCRIPT } from '@mandi/design-system';

import '@mandi/design-system/tokens.css';
import '@mandi/design-system/styles.css';
import '@mandi/design-system/forest.css';
import '@/styles/globals.css';

import { Providers } from '@/components/shared/Providers';
import { SITE_URL } from '@/config/env';
import {
  APP_NAME,
  APP_NAME_LOWER,
  APP_TITLE,
  APP_TITLE_TEMPLATE,
  APP_DESCRIPTION,
} from '@/config/brand';

/* ---------------------------------------------------------------------------
   Type — "Market Green"

     sans   Poppins      every heading and every line of running text, in
                         the four weights the client's mobile app ships:
                         Regular, Medium, SemiBold, Bold
     data   Space Mono   tabular figures in the consoles' tables

   One family for display AND body, because that is what the app does: its
   headings are Poppins Bold, its labels Poppins Medium. `--display` and
   `--body` in tokens.css both read `--font-sans`, so the consoles pick the
   face up without a line of their CSS changing.

   next/font self-hosts the subset at build time: no runtime request to a
   third party, and the CSP stays `font-src 'self'`. Every face declares a
   real fallback stack, so the page stays legible before the woff2 lands.
--------------------------------------------------------------------------- */

const sans = Poppins({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  display: 'swap',
  variable: '--font-sans',
  fallback: ['system-ui', '-apple-system', 'Segoe UI', 'sans-serif'],
});

const data = Space_Mono({
  subsets: ['latin'],
  weight: ['400', '700'],
  display: 'swap',
  variable: '--font-data',
  fallback: ['ui-monospace', 'SFMono-Regular', 'Consolas', 'monospace'],
});

/* ------------------------------------------------------------------------- */

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: APP_TITLE,
    template: APP_TITLE_TEMPLATE,
  },
  description: APP_DESCRIPTION,
  applicationName: APP_NAME,
  keywords: [
    'grocery delivery',
    'online kirana',
    'fresh vegetables delivery',
    'multi vendor grocery',
    APP_NAME_LOWER,
  ],
  authors: [{ name: APP_NAME }],
  formatDetection: { telephone: false, address: false, email: false },
  icons: {
    // TODO(design): add a raster apple-touch-icon.png and a maskable PWA icon
    // set when the delivery panel's manifest lands (plan section 3.2).
    icon: '/icons/favicon.svg',
  },
  openGraph: {
    type: 'website',
    siteName: APP_NAME,
    locale: 'en_IN',
    url: SITE_URL,
    title: APP_TITLE,
    description: APP_DESCRIPTION,
  },
  twitter: {
    card: 'summary_large_image',
    title: APP_TITLE,
    description: APP_DESCRIPTION,
  },
  robots: { index: true, follow: true },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  // Both grounds are fully designed, so the browser chrome follows the
  // ground. These are `--ground` from tokens.css, and they are the ONLY
  // place in the app allowed to restate it: a <meta> tag is evaluated
  // outside any CSS cascade, so it cannot read a custom property and has
  // to be kept in step by hand. If `--ground` changes, change these —
  // otherwise the phone's status bar sits in one colour directly above a
  // page in another.
  // These two must track `--ground` in tokens.css: the browser paints the
  // address bar and the area behind an overscroll with them, so a stale
  // value shows as a band of the PREVIOUS design system above the page.
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#ffffff' },
    { media: '(prefers-color-scheme: dark)', color: '#ffffff' },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // The theme script stamps `data-theme` on <html> before React hydrates;
    // that one attribute is expected to differ from the server render.
    <html
      lang="en-IN"
      className={`${sans.variable} ${data.variable}`}
      suppressHydrationWarning
    >
      <head>
        {/*
          Runs before first paint, on the user's own machine, reading the user's
          own clock and their stored theme. Without it a dark-mode user gets one
          light frame and the circadian ground snaps in after hydration.

          Safe: the string is a build-time constant from the design system.
          Nothing user-supplied can reach it.
        */}
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body>
        {/* Pillar 6 — ink & paper. A grain plate over everything, never
            interactive, opacity driven by the circadian tokens. */}
        <div className="mnd-grain" aria-hidden="true" />

        <a className="skip-link" href="#main">
          Skip to content
        </a>

        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
