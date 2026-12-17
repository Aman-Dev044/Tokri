import type { ReactNode } from 'react';

// The account forms reuse the auth surface's fields, buttons, alert and
// "DEV ONLY" box (AuthField / AuthButton) rather than growing a second set.
// Every selector in auth.css is class-scoped, so loading it here touches
// nothing else in the shop.
import '@/styles/auth.css';
import '@/styles/account.css';

/**
 * `/account` and `/account/become-partner`. Customer only — matched by
 * `middleware.ts` like `/checkout`. As everywhere, that is UX: the API's
 * guard chain is the real check on every request these screens make.
 */
export default function AccountLayout({ children }: { children: ReactNode }) {
  return children;
}
