import { Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { problem } from '../shop/common/problem';
import {
  EMAIL_PROVIDER,
  EmailProvider,
  SMS_PROVIDER,
  SmsProvider,
} from './providers/provider.interfaces';

export type OtpChannel = 'sms' | 'email';

/** What a code is for — it goes into the message so nobody reads one as another. */
export type OtpUse =
  | 'registration'
  | 'password_reset'
  | 'login'
  | 'rider_onboarding';

const PURPOSE_TEXT: Record<OtpUse, string> = {
  registration: 'to verify your phone number',
  password_reset: 'to reset your password',
  login: 'to sign in',
  rider_onboarding: 'to confirm your delivery partner application',
};

export interface OtpDeliveryResult {
  channel: OtpChannel;
  /** True when a provider accepted the message. */
  delivered: boolean;
  /**
   * The code itself, ONLY when it may be shown in the response: outside
   * production, or with OTP_DEV_ECHO=true on a test server that has no SMS
   * or email provider yet. Absent otherwise.
   */
  devOtp?: string;
}

/**
 * ════════════════════════════════════════════════════════════════════════
 *  ONE PLACE THAT SENDS A ONE-TIME CODE
 * ════════════════════════════════════════════════════════════════════════
 *
 * Registration, password reset, OTP sign-in and the delivery-partner
 * application all ask for the same thing: get this code to that phone (or
 * email) and tell me whether it went.
 *
 *   SMS   — MSG91. With MSG91_OTP_TEMPLATE_ID set, the DLT-approved OTP
 *           API is used (what Indian carriers require for OTP traffic);
 *           without it, the plain flow API with a text body.
 *   Email — SendGrid.
 *
 * ── When nothing can deliver it ─────────────────────────────────────────
 * Outside production the code comes back as `devOtp`, as before. In
 * production a code nobody can receive is refused with 503
 * OTP_DELIVERY_UNAVAILABLE — telling the person "a code is on its way"
 * when none is would strand them on the OTP screen. OTP_DEV_ECHO=true
 * lifts that on a TEST server only; it must be off for a real launch,
 * because echoing the code proves nothing about who holds the phone.
 *
 * The code never appears in a log line.
 */
@Injectable()
export class OtpDeliveryService {
  private readonly logger = new Logger(OtpDeliveryService.name);

  constructor(
    private readonly config: ConfigService,
    @Inject(SMS_PROVIDER) private readonly sms: SmsProvider,
    @Inject(EMAIL_PROVIDER) private readonly email: EmailProvider,
  ) {}

  /** Whether the response may carry the code (non-production, or the test-server flag). */
  get mayEchoCode(): boolean {
    return (
      this.config.getOrThrow<string>('env') !== 'production' ||
      this.config.get<string>('notifications.otpDevEcho') === 'true'
    );
  }

  /**
   * Sends `otp` over `channel`. `to` is a 10-digit Indian mobile for SMS
   * and an address for email. Throws 503 only when the code could neither
   * be delivered nor shown.
   */
  async send(input: {
    channel: OtpChannel;
    to: string;
    otp: string;
    use: OtpUse;
    ttlMinutes: number;
    /**
     * Never throw, even when nothing could deliver it. For flows that must
     * answer identically whether or not an account exists (password reset,
     * OTP sign-in): a 503 for real accounts only would reveal which exist.
     */
    quiet?: boolean;
  }): Promise<OtpDeliveryResult> {
    const appName = this.config.getOrThrow<string>('brand.name');
    let delivered = false;

    try {
      if (input.channel === 'sms') {
        delivered = (await this.sendSms(input.to, input.otp, input.use, input.ttlMinutes, appName)) === 'sent';
      } else {
        delivered =
          (await this.email.send({
            to: input.to,
            subject: `${appName} verification code`,
            body:
              `Your ${appName} code ${PURPOSE_TEXT[input.use]} is ${input.otp}. ` +
              `It expires in ${input.ttlMinutes} minutes. Do not share it with anyone — ` +
              `${appName} staff will never ask for it.`,
          })) === 'sent';
      }
    } catch (error) {
      // The provider's message, never the code.
      this.logger.error(
        `OTP ${input.channel} delivery failed (${input.use}): ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      delivered = false;
    }

    const echo = this.mayEchoCode;
    if (!delivered && !echo && !input.quiet) {
      throw new ServiceUnavailableException(
        problem(
          'OTP_DELIVERY_UNAVAILABLE',
          input.channel === 'sms'
            ? 'We could not send an SMS right now. Try email, or try again in a few minutes.'
            : 'We could not send the email right now. Try SMS, or try again in a few minutes.',
          { channel: input.channel },
        ),
      );
    }

    return { channel: input.channel, delivered, ...(echo ? { devOtp: input.otp } : {}) };
  }

  /** Best-effort, non-OTP text (e.g. the delivery code for an order). Never throws. */
  async sendTextSms(to: string, body: string): Promise<boolean> {
    try {
      return (await this.sms.send({ to: toMsisdn(to), body })) === 'sent';
    } catch (error) {
      this.logger.error(
        `SMS failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      return false;
    }
  }

  private async sendSms(
    phone: string,
    otp: string,
    use: OtpUse,
    ttlMinutes: number,
    appName: string,
  ): Promise<'sent' | 'skipped'> {
    const authKey = this.config.get<string>('notifications.msg91AuthKey');
    const templateId = this.config.get<string>('notifications.msg91OtpTemplateId');

    // The DLT OTP route: MSG91 renders the approved template with `otp`.
    if (authKey && templateId) {
      const url = new URL('https://control.msg91.com/api/v5/otp');
      url.searchParams.set('template_id', templateId);
      url.searchParams.set('mobile', toMsisdn(phone));
      url.searchParams.set('otp', otp);
      url.searchParams.set('otp_expiry', String(ttlMinutes));
      const response = await fetch(url, {
        method: 'POST',
        headers: { authkey: authKey, 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) {
        const detail = await response.text().catch(() => '');
        throw new Error(`MSG91 OTP responded ${response.status}: ${detail.slice(0, 200)}`);
      }
      return 'sent';
    }

    return this.sms.send({
      to: toMsisdn(phone),
      body:
        `${otp} is your ${appName} code ${PURPOSE_TEXT[use]}. ` +
        `Valid for ${ttlMinutes} minutes. Do not share it.`,
    });
  }
}

/** `9876543210` → `919876543210`, the form MSG91 expects. */
function toMsisdn(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  return digits.length === 10 ? `91${digits}` : digits;
}

/** `ravi.kumar@gmail.com` → `ra•••••••@gmail.com`; `9876543210` → `98••••••10`. */
export function maskDestination(channel: OtpChannel, to: string): string {
  if (channel === 'email') {
    const [local = '', domain = ''] = to.split('@');
    return `${local.slice(0, 2)}${'•'.repeat(Math.max(1, local.length - 2))}@${domain}`;
  }
  return `${to.slice(0, 2)}${'•'.repeat(Math.max(1, to.length - 4))}${to.slice(-2)}`;
}
