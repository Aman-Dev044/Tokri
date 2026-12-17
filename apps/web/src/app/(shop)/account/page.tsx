import type { Metadata } from 'next';
import { AccountView } from '@/components/account/AccountView';

/**
 * The customer's account: profile photo, password, and the way into
 * "Become a Delivery Partner". CSR — personal and never cached.
 */

export const metadata: Metadata = {
  title: 'Your account',
  robots: { index: false, follow: false },
};

export default function AccountPage() {
  return <AccountView />;
}
