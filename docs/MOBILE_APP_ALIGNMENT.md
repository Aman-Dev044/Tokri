# Smart-Mart app ↔ Tokri backend

Answers to *Smart-Mart_Backend_Alignment_Handoff.pdf* (2026-12-14).

## Which backend is canonical

**Tokri** (`apps/api`, NestJS) is the backend for the Smart-Mart customer, delivery and vendor apps.

```
https://<host>/api/v1        today: http://49.13.70.253:9988/api/v1
```

`Smart-Mart/server` (the Express service) is not deployed and is not needed. Every route the handoff lists is served by Tokri.

## The FAQ 404

`GET /support/faqs?audience=customer` returned 404 because the server was running a build from before the support module existed. Deploying the current `main` fixes it. After the deploy, smoke-test these:

```
GET  /support/faqs?audience=customer   → 200, raw Faq[]
GET  /settings/public                  → 200
```

## Route status

| Area | Routes | Status |
|---|---|---|
| Auth | login, refresh, logout, me (GET/PATCH/DELETE), register OTP trio, `apply/rider` | Served. Rider applications stay `pending` until an admin approves them (`PATCH /admin/delivery-partners/:id/status`). A pending rider cannot sign in. |
| Role switch | none | Deliberately absent. A rider is a separate approved account. "Switch to delivery" in the app is navigation only. |
| Catalogue | `/stores`, `/products`, `/products/:id`, `/stores/:id/categories`, reviews | Served. Money is integer paise. |
| Wishlist | `GET /wishlist`, `POST/DELETE /wishlist/:productId` | Served. |
| Addresses | `GET/POST /addresses`, `GET/PATCH/DELETE /addresses/:id` | Served. `PATCH {isDefault:true}` sets the default. Delete returns `{deleted:true}`. |
| Pincode | `GET /pincodes/:pincode` | Served (public). |
| Orders | list, detail, track, cancel, reorder-preview, rating | Served. `riderRating` is accepted when a rider delivered the order; otherwise it gets a field-level 400. |
| Cart / checkout | `/cart`, `/cart/items`, `/cart/park`, `/checkout/validate`, `/checkout` | Served. The server sets totals. |
| Payments | `POST /payments/:orderId/verify`, **`POST /payments/:orderId/cancel`** | Both served. See "Changed for the app" below. |
| Delivery | every `/delivery/*` route in the handoff | Served. Rider-only, scoped to the signed-in rider. Offers are a raw array. Accept returns `{order, pickFeePaise, walletBalancePaise}`. |
| Notifications | list, unread-count, read, read-all, delete, preferences | Served. |
| Devices | `POST /devices/register {token, platform}`, `POST /devices/unregister {token}` | Served. Push is sent only once the FCM service account is configured on the server. |
| Support | `GET /support/faqs`, `GET /settings/public`, tickets list/create/detail/messages | Served. See "Changed for the app" below. |

## Changed for the app (this release)

**`POST /payments/:orderId/cancel`** is new. Call it when the customer closes the Razorpay sheet.
- The server asks the gateway first. A payment that already went through confirms the order.
- Otherwise the order is cancelled and its stock released.
- Response: `{ status: "failed" | "paid" | ... }`. It is safe to repeat.

**`GET /support/tickets?status=`** now accepts `open`, `closed`, `in_progress` or `resolved`. The older `?state=` still works.

**`POST /support/tickets`** now accepts `description` as the first message. The web sends `message`; either one works.

## Errors

Every error uses the RFC 7807 problem shape, sent as JSON:

```json
{ "type": "...", "title": "Conflict", "status": 409, "detail": "Human-readable reason",
  "instance": "/api/v1/...", "errors": { "code": "ORDER_CLOSED" }, "timestamp": "..." }
```

- `detail` is safe to show to the user.
- A machine-readable reason, when there is one, is in `errors.code`.
- A resource that belongs to another user returns 404, not 403.
- A wrong role returns 403.
