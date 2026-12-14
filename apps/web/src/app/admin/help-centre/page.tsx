import type { Metadata } from 'next';

import { FaqsView } from '@/components/admin/faqs/FaqsView';

export const metadata: Metadata = {
  title: 'Help centre',
  robots: { index: false, follow: false },
};

export default function AdminHelpCentrePage() {
  return <FaqsView />;
}
