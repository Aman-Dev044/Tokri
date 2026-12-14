import type { Metadata } from 'next';
import { NoticesView } from '@/components/vendor';

export const metadata: Metadata = {
  title: 'Notice board',
  robots: { index: false, follow: false },
};

export default function VendorNoticesPage() {
  return <NoticesView />;
}
