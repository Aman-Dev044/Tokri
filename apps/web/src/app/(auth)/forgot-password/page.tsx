import type { Metadata } from 'next';
import { ForgotPasswordFlow } from '@/components/auth/ForgotPasswordFlow';

export const metadata: Metadata = {
  title: 'Reset your password',
  robots: { index: false, follow: false },
};

/**
 * Reset by a code sent to the account's phone — the same OTP machinery as
 * signup (5-minute code, 3 attempts, 60 s resend). See ForgotPasswordFlow.
 */
export default function ForgotPasswordPage() {
  return (
    <div className="authsplit authsplit--single">
      <section className="authsplit__form">
        <ForgotPasswordFlow />
      </section>
    </div>
  );
}
