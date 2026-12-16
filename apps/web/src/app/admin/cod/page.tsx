import type { Metadata } from 'next';
import { Suspense } from 'react';

import { CodView } from '@/components/admin/cod/CodView';

export const metadata: Metadata = {
  title: 'COD cash',
  robots: { index: false, follow: false },
};

/**
 * `CodView` reads `?tab=` with `useSearchParams`, and Next refuses to
 * prerender a page that does so without a Suspense boundary above it.
 */
export default function AdminCodPage() {
  return (
    <Suspense fallback={null}>
      <CodView />
    </Suspense>
  );
}
