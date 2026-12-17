import type { Metadata } from 'next';
import { BecomePartnerWizard } from '@/components/account/BecomePartnerWizard';

/**
 * "Become a Delivery Partner" — the customer's step-by-step application.
 * Resumes wherever `GET /auth/me/rider-onboarding` says they are.
 */

export const metadata: Metadata = {
  title: 'Become a Delivery Partner',
  robots: { index: false, follow: false },
};

export default function BecomePartnerPage() {
  return <BecomePartnerWizard />;
}
