import type { Metadata } from 'next';
import Link from 'next/link';

import { APP_NAME } from '@/config/brand';
import { ContactCard } from '@/components/help/ContactCard';
import { FaqBrowser } from '@/components/help/FaqBrowser';
import { InfoPage, InfoSection, type TocEntry } from '@/components/help/InfoPage';
import { MyTickets } from '@/components/help/MyTickets';
import { fetchPublicSettings } from '@/lib/public-settings';
import { fetchCustomerFaqs } from '@/lib/shop/support';

/**
 * /help — the questions, your tickets, and the support contact.
 *
 * ── WHERE EACH PART COMES FROM ──────────────────────────────────────────────
 *   questions    `GET /support/faqs?audience=customer` — the list an admin
 *                edits at /admin/help-centre. Until the first save there the
 *                API serves its own built-in set, written against the real
 *                rules (free cancel until the store accepts, refunds to
 *                source, the delivery OTP). Nothing is typed into this page.
 *   tickets      `GET /support/tickets` — the signed-in customer's own, with
 *                a sign-in prompt for everyone else. See `MyTickets`.
 *   contact      `GET /settings/public` — the email and phone an admin sets.
 *
 * Both server reads are cached for five minutes and return null rather than
 * throw, so the page renders while the API is down; the questions then get
 * one more try from the browser.
 */

export const revalidate = 300;

export const metadata: Metadata = {
  title: 'Help & FAQ',
  description: `Answers about ${APP_NAME} orders, payments, refunds and delivery — and a direct line to support.`,
  alternates: { canonical: '/help' },
};

const TOC: readonly TocEntry[] = [
  { id: 'questions', label: 'Common questions' },
  { id: 'tickets', label: 'Your tickets' },
  { id: 'partners', label: 'Selling and delivering' },
  { id: 'contact', label: 'Contact support' },
];

export default async function HelpPage() {
  const [s, faqs] = await Promise.all([fetchPublicSettings(), fetchCustomerFaqs()]);
  const name = s?.platformName ?? APP_NAME;

  return (
    <InfoPage
      current="help"
      eyebrow="Help"
      title="Help & FAQ"
      lede={`How ${name} works, and how to reach a person when it doesn’t.`}
      toc={TOC}
    >
      <InfoSection id="questions" title="Common questions">
        <FaqBrowser initial={faqs} />
      </InfoSection>

      <InfoSection id="tickets" title="Your tickets">
        <p>
          Something wrong with an order, a payment or a refund? Open a ticket and chat with
          support. You get a notification when they reply.
        </p>
        <MyTickets />
      </InfoSection>

      <InfoSection id="partners" title="Selling and delivering">
        <p>
          Want to sell on {name}, or deliver for it? Open <Link href="/signup">Sign up</Link> and
          choose <strong>Sell</strong> or <strong>Deliver</strong>. An admin reviews every store
          and rider application by hand, and you can sign in once it is approved.
        </p>
      </InfoSection>

      <InfoSection id="contact" title="Contact support">
        <p>
          Prefer email or a call? Include your order number if it&rsquo;s about an order.
        </p>
        <ContactCard settings={s} />
      </InfoSection>
    </InfoPage>
  );
}
