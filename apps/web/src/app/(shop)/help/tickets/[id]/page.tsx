import type { Metadata } from 'next';
import { TicketView } from '@/components/help/TicketView';

export const metadata: Metadata = {
  title: 'Support ticket',
  robots: { index: false, follow: false },
};

interface PageProps {
  params: Promise<{ id: string }>;
}

export default async function TicketPage({ params }: PageProps) {
  const { id } = await params;
  return <TicketView ticketId={id} />;
}
