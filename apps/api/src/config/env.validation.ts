import * as Joi from 'joi';

/**
 * THE CONFIGURATION GATE.
 *
 * Every secret below is `.required()` with NO `.default()`.
 * A missing value means the process REFUSES to boot — it never starts
 * in a degraded, half-configured state.
 *
 * The pattern this exists to make impossible:
 *
 *     const secret = process.env.JWT_SECRET || 'dev-secret';   // ❌ BANNED
 *
 * A fallback lets the app boot while misconfigured and sign real tokens
 * with a known string. Nobody notices until the breach.
 *
 * Defaults are permitted ONLY for non-secret operational values
 * (port, TTLs, throttle limits) — never for a credential, key or origin.
 */
export const envValidationSchema = Joi.object({
  // ── Runtime ─────────────────────────────────────────────────────
  NODE_ENV: Joi.string()
    .valid('development', 'test', 'production')
    .required(),
  PORT: Joi.number().port().default(4000),
  API_PREFIX: Joi.string().default('api/v1'),

  // ── Brand ───────────────────────────────────────────────────────
  // The product name lives in configuration, not in source, so renaming
  // the product is an env change rather than a find-and-replace.
  APP_NAME: Joi.string().required(),
  // Uppercase letters only: an order number is read aloud over the phone.
  ORDER_NO_PREFIX: Joi.string().pattern(/^[A-Z]{2,6}$/).required(),
  // The refresh cookie is namespaced by brand so two deployments on the
  // same parent domain cannot overwrite each other's session.
  REFRESH_COOKIE_NAME: Joi.string()
    .pattern(/^[A-Za-z0-9_-]+$/)
    .required()
    .messages({
      'string.pattern.base':
        'REFRESH_COOKIE_NAME must be a valid cookie name: letters, digits, _ or - only.',
    }),

  // ── CORS ────────────────────────────────────────────────────────
  // Required, and explicitly rejected if set to '*'. A wildcard origin
  // with credentials enabled is a cross-origin credential leak.
  CORS_ORIGINS: Joi.string()
    .required()
    .invalid('*')
    .messages({
      'any.invalid':
        'CORS_ORIGINS must be an explicit comma-separated allowlist, never "*".',
    }),
  CORS_CREDENTIALS: Joi.boolean().default(true),

  // ── Reverse proxy ───────────────────────────────────────────────
  // Unset = trust nothing: `req.ip` is the socket address, and an
  // `X-Forwarded-For` header from the internet is ignored. Behind the
  // HTTPS nginx on the same host set `TRUST_PROXY=loopback`, or every
  // request appears to come from 127.0.0.1 and one rate-limit bucket is
  // shared by every user. Never `true` on a host reachable directly: a
  // client could then forge its own IP and dodge the limits.
  TRUST_PROXY: Joi.string()
    .pattern(/^(loopback|linklocal|uniquelocal|\d{1,2}|[0-9a-fA-F.:/, ]+)$/)
    .optional()
    .messages({
      'string.pattern.base':
        'TRUST_PROXY must be loopback, a hop count, or a comma-separated list of proxy IPs/CIDRs.',
    })
    .allow(''),

  // ── Cookies ─────────────────────────────────────────────────────
  COOKIE_DOMAIN: Joi.string().required(),
  COOKIE_SECURE: Joi.boolean().default(true),

  // ── Database ────────────────────────────────────────────────────
  // A pattern, not Joi's .uri(): a replica-set URI lists several hosts
  // separated by commas, which .uri() rejects as a malformed authority.
  MONGO_URI: Joi.string()
    .pattern(/^mongodb(\+srv)?:\/\/\S+$/)
    .required()
    .messages({
      'string.pattern.base':
        'MONGO_URI must start with mongodb:// or mongodb+srv://',
    }),
  MONGO_DB_NAME: Joi.string().required(),

  // ── Redis ───────────────────────────────────────────────────────
  REDIS_URL: Joi.string().uri({ scheme: ['redis', 'rediss'] }).required(),

  // ── Auth secrets ────────────────────────────────────────────────
  JWT_ACCESS_SECRET: Joi.string().min(32).required(),
  JWT_REFRESH_SECRET: Joi.string()
    .min(32)
    .required()
    .invalid(Joi.ref('JWT_ACCESS_SECRET'))
    .messages({
      'any.invalid':
        'JWT_REFRESH_SECRET must differ from JWT_ACCESS_SECRET. Sharing one secret ' +
        'means an access token can be replayed as a refresh token.',
    }),
  JWT_ACCESS_TTL: Joi.string().default('15m'),
  JWT_REFRESH_TTL: Joi.string().default('7d'),
  ARGON2_PEPPER: Joi.string().min(32).required(),

  // ── Rate limiting ───────────────────────────────────────────────
  THROTTLE_TTL_MS: Joi.number().default(60_000),
  THROTTLE_LIMIT: Joi.number().default(100),
  THROTTLE_AUTH_LIMIT: Joi.number().default(5),

  // ── Rider wallet & KYC ──────────────────────────────────────────
  // Operational knobs, NOT secrets — so a `.default()` is permitted
  // here where it would be banned three lines up. Each one is still
  // read from `.env` and actually consumed (`config/configuration.ts`
  // → `rider.*`), so changing the pick fee is an env change, never a
  // code change.
  //
  // A rider pays a randomly drawn fee in
  // [RIDER_PICK_FEE_MIN_PAISE, RIDER_PICK_FEE_MAX_PAISE] to accept an
  // order. Both are integer PAISE: ₹25 is 2500, not 25 and not 25.00.
  RIDER_PICK_FEE_MIN_PAISE: Joi.number().integer().positive().default(2_500),
  // `Joi.ref` rather than a bare number: a max BELOW the min would make
  // `crypto.randomInt(min, max + 1)` throw on every accept — at the
  // moment a rider taps a job, which is the worst place to discover a
  // typo in an environment file. Refuse to boot instead.
  RIDER_PICK_FEE_MAX_PAISE: Joi.number()
    .integer()
    .positive()
    .min(Joi.ref('RIDER_PICK_FEE_MIN_PAISE'))
    .default(5_000)
    .messages({
      'number.min':
        'RIDER_PICK_FEE_MAX_PAISE must be greater than or equal to ' +
        'RIDER_PICK_FEE_MIN_PAISE.',
    }),
  // At or BELOW this balance the rider is warned, over the socket and
  // through a notification. Not a block — a warning.
  RIDER_LOW_BALANCE_WARN_PAISE: Joi.number()
    .integer()
    .positive()
    .default(10_000),
  // The promise made on the rider's KYC screen, in hours. It is stored
  // on the submission as an absolute deadline, so changing it never
  // moves a deadline a rider has already been given.
  RIDER_KYC_SLA_HOURS: Joi.number().integer().positive().default(24),

  // ── Seed accounts ───────────────────────────────────────────────
  // Seed credentials are configuration, not code. Changing the bootstrap
  // admin password must never require editing a source file.
  SEED_SUPERADMIN_NAME: Joi.string().required(),
  SEED_SUPERADMIN_EMAIL: Joi.string().email().required(),
  SEED_SUPERADMIN_PHONE: Joi.string().pattern(/^\d{10}$/).required(),
  SEED_SUPERADMIN_PASSWORD: Joi.string().min(12).required(),

  SEED_ADMIN_NAME: Joi.string().required(),
  SEED_ADMIN_EMAIL: Joi.string().email().required(),
  SEED_ADMIN_PHONE: Joi.string().pattern(/^\d{10}$/).required(),
  SEED_ADMIN_PASSWORD: Joi.string().min(12).required(),

  // ── Demo data (used ONLY by `pnpm seed:demo`) ───────────────────
  // Deliberately OPTIONAL, unlike the two bootstrap accounts above.
  //
  // The API has no use for it, so making it `.required()` would stop a
  // production deployment booting over a variable it will never read.
  // The demo seeder reads it with `config.getOrThrow()`, so the SEEDER
  // refuses to run without it while the application does not care —
  // fail-fast where it matters, and nowhere else.
  //
  // Still constrained when present: a 6-character demo password on a
  // shared staging database is a real account with a real session.
  SEED_DEMO_PASSWORD: Joi.string().min(12),

  // ── Role test accounts (used ONLY by `pnpm seed:roles`) ─────────
  // Optional for the same reason as SEED_DEMO_PASSWORD: the running API
  // never reads them, so `.required()` would refuse to boot a production
  // deployment over variables it will never touch. The seeder reads them
  // with getOrThrow() and so refuses to run without them.
  SEED_VENDOR_NAME: Joi.string(),
  SEED_VENDOR_EMAIL: Joi.string().email(),
  SEED_VENDOR_PHONE: Joi.string().pattern(/^\d{10}$/),
  SEED_VENDOR_PASSWORD: Joi.string().min(12),
  SEED_VENDOR_STORE_NAME: Joi.string(),

  SEED_CUSTOMER_NAME: Joi.string(),
  SEED_CUSTOMER_EMAIL: Joi.string().email(),
  SEED_CUSTOMER_PHONE: Joi.string().pattern(/^\d{10}$/),
  SEED_CUSTOMER_PASSWORD: Joi.string().min(12),

  SEED_DELIVERY_NAME: Joi.string(),
  SEED_DELIVERY_EMAIL: Joi.string().email(),
  SEED_DELIVERY_PHONE: Joi.string().pattern(/^\d{10}$/),
  SEED_DELIVERY_PASSWORD: Joi.string().min(12),

  // ── Maps (used ONLY when geocoding an address) ──────────────────
  // OPTIONAL, for the same reason as SEED_DEMO_PASSWORD above: the API
  // has no use for it on a deployment that does not geocode, so
  // `.required()` would refuse to boot over an unused feature.
  //
  // `GeoService` reads it with `get()` and throws a clear "maps not
  // configured" error on the one call that needs it. Distance, ETA and
  // rider payout come from the stored 2dsphere points and never touch
  // this key — nothing else degrades.
  //
  // This is the SERVER key: IP-restricted, never sent to a browser. The
  // referrer-restricted browser key is a different value and lives
  // behind the NEXT_PUBLIC_ boundary in the web app.
  GOOGLE_MAPS_SERVER_KEY: Joi.string().min(20),

  // ── Razorpay (used ONLY on the online-payment path) ──────────────
  // OPTIONAL, for the same reason as GOOGLE_MAPS_SERVER_KEY above: the
  // Razorpay merchant account is separate business setup (§1.1), so a
  // COD-only deployment must still boot without it. `.required()` here
  // would refuse to start the whole API over a gateway nobody has
  // signed up for yet.
  //
  // `RazorpayProvider` reads all three with `config.get()` behind an
  // `isConfigured()` / `isWebhookConfigured()` guard and throws a clean
  // 503 `PAYMENT_PROVIDER_NOT_CONFIGURED` on the one path that needs
  // them; `POST /webhooks/razorpay` refuses with 401 rather than trust
  // a signature it has no secret to check. Nothing else in the platform
  // touches these — COD checkout, catalogue, delivery and realtime are
  // all unaffected by their absence.
  RAZORPAY_KEY_ID: Joi.string().min(8),
  RAZORPAY_KEY_SECRET: Joi.string().min(8),
  // HMAC secrets are typically ~20-40 chars; a floor well below that
  // still catches a pasted placeholder like "changeme".
  RAZORPAY_WEBHOOK_SECRET: Joi.string().min(8),

  // ── Notification providers (used ONLY by the outbox sweeper) ────
  // OPTIONAL, for the same reason as SEED_DEMO_PASSWORD and
  // GOOGLE_MAPS_SERVER_KEY above: a COD-only deployment with no
  // transactional-email or SMS vendor contracted yet must still boot.
  // `.required()` here would mean the whole API refuses to start over
  // three features (email, SMS, push) that nothing else depends on.
  //
  // Each adapter (SendGridEmailProvider, Msg91SmsProvider,
  // FcmPushProvider) reads its own keys with `config.get()` — never
  // `getOrThrow()` — and logs a warning and returns a 'skipped' result
  // instead of sending when they are absent. In-app notifications
  // (the Notification row + the realtime `notification.created` event)
  // do not depend on any of this and work with none of it configured.
  SENDGRID_API_KEY: Joi.string(),
  MAIL_FROM: Joi.string().email(),
  MSG91_AUTH_KEY: Joi.string(),
  MSG91_SENDER_ID: Joi.string(),
  // The DLT template MSG91 renders OTPs with (Indian carriers require one
  // for OTP traffic). Without it, OTPs go out as a plain text SMS.
  MSG91_OTP_TEMPLATE_ID: Joi.string().allow(''),
  // TEST SERVERS ONLY: echo OTPs in API responses even in production, so a
  // server with no SMS/email provider yet can still be signed up on. It
  // defeats phone verification, so it must be unset for a real launch.
  OTP_DEV_ECHO: Joi.string().valid('true', 'false', '').optional(),
  // The FCM v1 API needs the full service-account JSON (project id,
  // client email, private key), not a single string key. It is
  // validated only as non-empty JSON text here; NotificationsModule
  // parses it lazily, at the one call site that needs it.
  FCM_SERVICE_ACCOUNT_JSON: Joi.string(),
}).unknown(true);
