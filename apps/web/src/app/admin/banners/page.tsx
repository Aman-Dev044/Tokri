import type { Metadata } from 'next';

import { BannersView } from '@/components/admin/banners/BannersView';

export const metadata: Metadata = {
  title: 'Banners',
  robots: { index: false, follow: false },
};

export default function AdminBannersPage() {
  return <BannersView />;
}
