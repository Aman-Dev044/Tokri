import type { Metadata } from 'next';
import { HelpView } from '@/components/vendor';

export const metadata: Metadata = {
  title: 'Help',
  robots: { index: false, follow: false },
};

export default function VendorHelpPage() {
  return <HelpView />;
}
