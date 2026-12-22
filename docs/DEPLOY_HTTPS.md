# SmartMartKart — server deployment runbook (HTTPS, keys, verification)

Server: `49.13.70.253`, repo at `~/Tokri/Tokri`, pm2 processes `tokri-api` (port 9988) and `tokri-web` (port 9989). The folder and pm2 names keep the old project name on purpose: renaming them on a running server would only add risk.

This runbook covers the server-side items from the mobile team's *Remaining Backend & Server Work* list. The code side is already done. Each step below is something only the server owner can do.

---

## 1. Deploy the latest code (P0)

```bash
cd ~/Tokri/Tokri
git pull
pnpm install
pm2 stop tokri-web
rm -rf apps/web/.next          # the web app bakes NEXT_PUBLIC_* in at build time
pnpm build
pm2 restart all
```

Run these checks. They must pass before the mobile apps can use the new endpoints:

```bash
API=http://49.13.70.253:9988/api/v1        # becomes https://<api-domain>/api/v1 after step 2
curl -s "$API/coupons?limit=1"   | head -c 300; echo   # 200 { data, meta }
curl -s "$API/banners?limit=1"   | head -c 300; echo   # 200 { data, meta }
curl -s -o /dev/null -w '%{http_code}\n' -X POST "$API/auth/me/rider-application"   # 401 (route exists), not 404
curl -s -o /dev/null -w '%{http_code}\n' -X POST "$API/auth/switch-role"            # 401, not 404
```

`GET /auth/me` with a customer token must now include `roles` and `riderApplication`.

## 2. HTTPS with a domain (P1)

iOS App Transport Security blocks plain `http://` on real devices, and both app stores flag it.

1. Buy or choose a domain and create two DNS **A** records that point to `49.13.70.253`:
   - `smartmartkart.<your-domain>` → for the website and consoles
   - `api.smartmartkart.<your-domain>` → for the REST API and Socket.IO
2. Open ports **80** and **443** in the firewall or Hetzner cloud firewall.
3. On the server, from the repo root:

   ```bash
   sudo bash deploy/setup-https.sh smartmartkart.<your-domain> api.smartmartkart.<your-domain> <your-email>
   ```

   The script installs nginx and certbot, issues Let's Encrypt certificates and installs `deploy/nginx/smartmartkart.conf.template`. It proxies 443 to 9988/9989 and supports WebSocket upgrades for `/socket.io/`. Certificates renew automatically.

## 3. Point the apps at HTTPS

`apps/api/.env`:

```ini
CORS_ORIGINS=https://smartmartkart.<your-domain>
COOKIE_DOMAIN=smartmartkart.<your-domain>
COOKIE_SECURE=true
TRUST_PROXY=loopback          # the API sits behind nginx on the same host
```

`TRUST_PROXY=loopback` matters. Without it, every request reaches the API from 127.0.0.1, so all users share one rate-limit bucket.

`apps/web/.env.local`:

```ini
NEXT_PUBLIC_API_URL=https://api.smartmartkart.<your-domain>/api/v1
NEXT_PUBLIC_SOCKET_URL=https://api.smartmartkart.<your-domain>
NEXT_PUBLIC_SITE_URL=https://smartmartkart.<your-domain>
```

Then rebuild the web app, because these values are baked in at build time:

```bash
pm2 stop tokri-web && rm -rf apps/web/.next && pnpm build && pm2 restart all
```

Once everything works on HTTPS, close 9988 and 9989 to the internet. nginx reaches them over loopback:

```bash
sudo ufw deny 9988 && sudo ufw deny 9989     # or remove them from the cloud firewall
```

Send the mobile team the new base URLs: `https://api.smartmartkart.<your-domain>/api/v1` and the socket URL `https://api.smartmartkart.<your-domain>`.

## 4. Payment, storage and push keys

All of these go in `apps/api/.env`. Run `pm2 restart tokri-api` after editing it.

| Service | Variables | Unlocks |
|---|---|---|
| Razorpay | `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` | Online checkout (`payment.online.available: true`) and rider wallet top-up |
| S3 / object storage | `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | Product photos, rider KYC documents, proof-of-delivery photos and banner images. Without them these return 503. |
| Firebase (FCM v1) | `FCM_SERVICE_ACCOUNT_JSON` (the whole service-account JSON on one line) | Background push: `staff_summon`, `delivery_offer`, order updates |

| SMS (MSG91) | `MSG91_AUTH_KEY`, `MSG91_SENDER_ID`, and `MSG91_OTP_TEMPLATE_ID` (the DLT-approved OTP template) | OTP SMS for signup, password reset, OTP sign-in and the delivery-partner application, plus the delivery code after checkout |
| Email (SendGrid) | `SENDGRID_API_KEY`, `MAIL_FROM` | OTP by email (partner application, OTP sign-in, password reset by email) |

**OTPs without SMS/email.** In production an OTP that cannot be delivered is refused with 503, so nobody waits for a code that never comes. For a **test** server with no SMS provider yet, `OTP_DEV_ECHO=true` returns the code in the API response, as development does. **Remove it before a real launch**, because it defeats phone verification.

Razorpay webhook URL to register in the dashboard: `https://api.smartmartkart.<your-domain>/api/v1/webhooks/razorpay`.

**S3 CORS.** The apps `PUT` straight to the presigned `uploadUrl`, so the bucket must allow it. Edit `deploy/s3-cors.json`: replace `__WEB_DOMAIN__`, and add any other web origins. The native apps send no Origin header and need no entry. Then:

```bash
aws s3api put-bucket-cors --bucket <bucket> --cors-configuration file://deploy/s3-cors.json
```

On MinIO or another S3-compatible store, apply the same rules with its own CLI.

**Web CSP for storage.** The website's Content-Security-Policy already allows AWS S3 (`*.s3.amazonaws.com`). If images live elsewhere, for example MinIO, Cloudflare R2 or a CDN in front of the bucket, add those https origins to `apps/web/.env.local` as `NEXT_PUBLIC_MEDIA_ORIGINS=https://media.example.com,https://<account>.r2.cloudflarestorage.com` and rebuild the web app. Without this the browser blocks the upload and the preview.

**FCM check.** Sign in on the rider app so it registers its token through `POST /devices/register`. Then make an order ready for pickup near that rider. A `delivery_offer` push should arrive with the app in the background.

## 5. New business settings (admin console → Settings)

- **Minimum rider withdrawal** (`riderMinWithdrawalPaise`, default ₹100).
- Free delivery threshold: the platform default still lives here. A store can now override it from its own settings.

## 6. Data note for the first deploy

Rider earnings are credited to the wallet **from this release onwards**. Deliveries completed before the deploy are not back-credited, because that would mint balance nobody reconciled. If riders are owed money for that period, credit it with **Riders → Credit wallet** in the admin console (SUPER_ADMIN, audited).
