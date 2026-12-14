import type { Metadata } from 'next';
import { LeaveView } from '@/components/vendor';

export const metadata: Metadata = {
  title: 'Leave',
  robots: { index: false, follow: false },
};

export default function VendorLeavePage() {
  return <LeaveView />;
}
