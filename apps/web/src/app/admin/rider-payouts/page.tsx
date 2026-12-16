import type { Metadata } from 'next';

import { RiderPayoutsView } from '@/components/admin/rider-payouts/RiderPayoutsView';

export const metadata: Metadata = {
  title: 'Rider payouts',
  robots: { index: false, follow: false },
};

export default function AdminRiderPayoutsPage() {
  return <RiderPayoutsView />;
}
