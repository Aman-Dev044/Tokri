import type { Metadata } from 'next';
import { ChatView } from '@/components/vendor';

export const metadata: Metadata = {
  title: 'Team chat',
  robots: { index: false, follow: false },
};

export default function VendorChatPage() {
  return <ChatView />;
}
