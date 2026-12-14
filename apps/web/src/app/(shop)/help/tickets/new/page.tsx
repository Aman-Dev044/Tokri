import type { Metadata } from 'next';
import { NewTicketView } from '@/components/help/NewTicketView';

export const metadata: Metadata = {
  title: 'Ask support',
  robots: { index: false, follow: false },
};

interface PageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/** A Mongo id or nothing — anything else would only come back as a 400. */
const OBJECT_ID = /^[a-f\d]{24}$/i;

export default async function NewTicketPage({ searchParams }: PageProps) {
  const { orderId } = await searchParams;
  return (
    <NewTicketView
      orderId={typeof orderId === 'string' && OBJECT_ID.test(orderId) ? orderId : null}
    />
  );
}
