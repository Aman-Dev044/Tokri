import type { Metadata } from 'next';
import { FloorView } from '@/components/vendor';

export const metadata: Metadata = {
  title: 'Attendance',
  robots: { index: false, follow: false },
};

export default function VendorFloorPage() {
  return <FloorView />;
}
