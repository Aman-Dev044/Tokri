import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createSign } from 'node:crypto';

import { DevicesService } from '../devices.service';
import { ProviderResult, PushMessage, PushProvider } from './provider.interfaces';

interface ServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
}

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const FCM_SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
const HTTP_TIMEOUT_MS = 10_000;

/** FCM error codes that mean the token will never work again. */
const DEAD_TOKEN_CODES = new Set(['UNREGISTERED', 'INVALID_ARGUMENT', 'SENDER_ID_MISMATCH']);

/**
 * FCM HTTP v1 push.
 *
 * Needs `FCM_SERVICE_ACCOUNT_JSON` (the Firebase service-account key file,
 * as one line of JSON) and at least one device registered through
 * `POST /devices/register`. Without either it logs why and returns
 * 'skipped' — never throws — exactly like the email and SMS providers
 * when they are unconfigured.
 *
 * No Firebase SDK: the v1 API is two HTTP calls. An OAuth2 access token is
 * minted from a JWT signed with the service account's private key (cached
 * until a minute before it expires), then one `messages:send` per device.
 *
 * Result rules, which the outbox sweeper's retry depends on:
 *   - any device accepted it               → 'sent'
 *   - every token was dead (and is deleted) → 'skipped'
 *   - a transient failure and nothing sent → THROW, so the row is retried
 */
@Injectable()
export class FcmPushProvider implements PushProvider {
  private readonly logger = new Logger(FcmPushProvider.name);
  private account: ServiceAccount | null | undefined;
  private accessToken: { value: string; expiresAt: number } | null = null;

  constructor(
    private readonly config: ConfigService,
    private readonly devices: DevicesService,
  ) {}

  async send(message: PushMessage): Promise<ProviderResult> {
    const account = this.serviceAccount();
    if (!account) {
      this.logger.warn('Push skipped: FCM_SERVICE_ACCOUNT_JSON not configured.');
      return 'skipped';
    }

    const tokens = await this.devices.tokensFor(message.userId);
    if (tokens.length === 0) return 'skipped';

    const bearer = await this.bearer(account);
    let sent = 0;
    let transient: string | null = null;

    for (const token of tokens) {
      const outcome = await this.sendOne(account, bearer, token, message);
      if (outcome === 'sent') sent += 1;
      else if (outcome === 'dead') await this.devices.forget(token);
      else transient = outcome.error;
    }

    if (sent > 0) return 'sent';
    if (transient) throw new Error(`FCM send failed: ${transient}`);
    return 'skipped';
  }

  private async sendOne(
    account: ServiceAccount,
    bearer: string,
    token: string,
    message: PushMessage,
  ): Promise<'sent' | 'dead' | { error: string }> {
    const url = `https://fcm.googleapis.com/v1/projects/${account.project_id}/messages:send`;

    let res: Response;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: {
            token,
            notification: { title: message.title, body: message.body },
            data: stringData(message.data),
            ...urgentDelivery(message.data),
          },
        }),
        signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
      });
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) };
    }

    if (res.ok) return 'sent';

    const body = (await res.json().catch(() => null)) as {
      error?: { status?: string; details?: { errorCode?: string }[] };
    } | null;
    const code =
      body?.error?.details?.find((d) => d.errorCode)?.errorCode ?? body?.error?.status ?? '';

    if (res.status === 404 || DEAD_TOKEN_CODES.has(code)) return 'dead';

    // A 401 means our cached access token went bad early; drop it so the
    // retry mints a fresh one.
    if (res.status === 401) this.accessToken = null;
    return { error: `${res.status} ${code}`.trim() };
  }

  /** Parsed once; a malformed value is reported once and treated as unset. */
  private serviceAccount(): ServiceAccount | null {
    if (this.account !== undefined) return this.account;

    const raw = this.config.get<string>('notifications.fcmServiceAccountJson');
    this.account = null;
    if (!raw) return null;

    try {
      const parsed = JSON.parse(raw) as Partial<ServiceAccount>;
      if (parsed.project_id && parsed.client_email && parsed.private_key) {
        this.account = {
          project_id: parsed.project_id,
          client_email: parsed.client_email,
          // Keys pasted into a one-line .env value keep their newlines as
          // the two characters `\n`; the PEM parser needs real ones.
          private_key: parsed.private_key.replace(/\\n/g, '\n'),
        };
      } else {
        this.logger.error('FCM_SERVICE_ACCOUNT_JSON is missing project_id, client_email or private_key.');
      }
    } catch {
      this.logger.error('FCM_SERVICE_ACCOUNT_JSON is not valid JSON.');
    }
    return this.account;
  }

  private async bearer(account: ServiceAccount): Promise<string> {
    if (this.accessToken && this.accessToken.expiresAt > Date.now() + 60_000) {
      return this.accessToken.value;
    }

    const now = Math.floor(Date.now() / 1000);
    const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
    const claims = base64url(
      JSON.stringify({
        iss: account.client_email,
        scope: FCM_SCOPE,
        aud: TOKEN_URL,
        iat: now,
        exp: now + 3600,
      }),
    );
    const signature = createSign('RSA-SHA256')
      .update(`${header}.${claims}`)
      .sign(account.private_key, 'base64url');

    const res = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: `${header}.${claims}.${signature}`,
      }),
      signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
    });

    if (!res.ok) throw new Error(`FCM auth failed: ${res.status}`);
    const json = (await res.json()) as { access_token: string; expires_in: number };
    this.accessToken = {
      value: json.access_token,
      expiresAt: Date.now() + json.expires_in * 1000,
    };
    return json.access_token;
  }
}

function base64url(text: string): string {
  return Buffer.from(text).toString('base64url');
}

/**
 * Types that must ring, not just appear: a manager's summon and a rider's
 * delivery offer (both expire in under a minute). They go out on their own
 * Android channel — the app creates `staff_summon` / `delivery_offer` with
 * high importance and its ringtone; until it does, Android uses its
 * fallback channel — and with the default sound on iOS.
 */
const URGENT_CHANNELS: Record<string, string> = {
  staff_summon: 'staff_summon',
  delivery_offer: 'delivery_offer',
};

export function urgentDelivery(data: Record<string, unknown> | null): Record<string, unknown> {
  const type = typeof data?.type === 'string' ? data.type : '';
  const channel = URGENT_CHANNELS[type];
  if (!channel) return { android: { priority: 'high' } };
  return {
    android: { priority: 'high', notification: { channel_id: channel, sound: 'default' } },
    apns: { headers: { 'apns-priority': '10' }, payload: { aps: { sound: 'default' } } },
  };
}

/** FCM `data` must be a flat map of strings. */
function stringData(data: Record<string, unknown> | null): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(data ?? {})) {
    if (value === null || value === undefined) continue;
    out[key] = typeof value === 'string' ? value : JSON.stringify(value);
  }
  return out;
}
