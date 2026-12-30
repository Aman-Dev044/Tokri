# Smart-Mart apps ↔ SmartMartKart backend

This document answers two documents from the mobile team:
- *Smart-Mart_Backend_Alignment_Handoff.pdf* (2026-12-14): the customer and rider app.
- *SmartMartKart_Backend_Frontend_Gap_Analysis.pdf* (2026-12-15): the vendor app, real time, and data.

## Which backend is canonical

**SmartMartKart** (`apps/api`, NestJS — formerly "SmartMartKart") is the backend for all three Smart-Mart apps: customer, delivery and vendor.

```
REST    https://<host>/api/v1          today: http://49.13.70.253:9988/api/v1
Socket  https://<host>  (Socket.IO, path /socket.io, default namespace)
```

`Smart-Mart/server` (the Express service) is not deployed and is not needed.

Every route below was exercised end to end against a local build: 96 of 96 checks passed. They cover sign-in, cart, COD checkout, rider offer, pickup, OTP delivery, rating, notifications and support.

---

## 1. Customer and rider app (the alignment handoff)

| Area | Routes | Notes |
|---|---|---|
| Auth | `POST /auth/login`, `/auth/refresh`, `/auth/logout`, `GET/PATCH/DELETE /auth/me`, the `register` OTP trio, `POST /auth/apply/rider` | The login `user` object has `id, name, email, phone, role, status, vendorId`. Refresh uses an HttpOnly cookie. A pending rider cannot sign in. Applying with a customer's phone number returns 409. |
| Role switch | none | Deliberately absent. A rider is a separate account that an admin approves. "Switch to delivery" in the app is navigation only. |
| Catalogue | `GET /stores`, `/products?q=&aisleKey=`, `/products/:id`, `/stores/:id/categories` | Money is integer paise. |
| Reviews | `GET /products/:id/reviews`, **`GET /stores/:id/reviews`** | Both return `{data, meta, summary:{average,count}}`. The author shows as "First L.", and rows carry no customer or order id. |
| Wishlist | `GET /wishlist`, `POST/DELETE /wishlist/:productId` | |
| Addresses | `GET/POST /addresses`, `GET/PATCH/DELETE /addresses/:id` | Rows carry **flat `lat`, `lng`** as well as `location{lat,lng}`. `PATCH {isDefault:true}` sets the default. Delete returns `{deleted:true}`. |
| Pincode | `GET /pincodes/:pincode` → `{pincode, city, lat, lng}` | Public. |
| Orders | `GET /orders?page=&limit=&status=`, `/orders/:id`, `/orders/:id/track`, `/orders/:id/reorder-preview`, `POST /orders/:id/cancel`, `POST /orders/:id/rating` | `status` is comma-separated and accepts any case, e.g. `status=placed,accepted`; an unknown status returns 400. Reorder-preview works only on a DELIVERED order; otherwise it returns 409 `ORDER_NOT_DELIVERED`. `riderRating` needs a rider who delivered the order. |
| Cart / checkout | `/cart`, `/cart/items`, `/cart/park`, `POST /checkout/validate`, `POST /checkout` (send an `Idempotency-Key` header) | The server sets the totals. `checkout` returns `{order, deliveryOtp, payment}`. |
| Payments | `POST /payments/:orderId/verify`, **`POST /payments/:orderId/cancel`** | See §4. |
| Delivery | every `/delivery/*` route in the handoff | Rider-only, scoped to the signed-in rider. Offers are a raw array. Accept returns `{order, pickFeePaise, walletBalancePaise}`. **`PATCH /delivery/availability` now takes `lat`, `lng`** (send both or neither). Send them when going online, or dispatch cannot place an idle rider. |
| Notifications | list (`?unreadOnly=`), `unread-count`, read, read-all, delete, preferences | |
| Devices | `POST /devices/register {token, platform}`, `POST /devices/unregister {token}` | |
| Support | `GET /support/faqs?audience=&q=`, `GET /settings/public`, `GET/POST /support/tickets`, `GET /support/tickets/:id`, `POST /support/tickets/:id/messages` | Tickets take `description` (or `message`) and `?status=` (or `?state=`). |

**Rider rules the app must explain to riders:**
- **KYC must be VERIFIED before a rider receives offers.** An unverified rider gets no offers at all; dispatch skips them. The rider app should show the KYC status from `GET /delivery/me` or `GET /delivery/profile/kyc`, and admins verify riders at `/admin/riders/kyc`.
- **Accepting an offer charges a pick fee from the wallet.** A low balance returns 402. Top up with `POST /delivery/wallet/topup` (this needs Razorpay).

---

## 2. Vendor app: what to call from each screen

Every `/vendor/*` route works for the owner (`VENDOR`) and for staff (`STAFF`) who hold the named permission. The store comes from the token, never from the URL. `GET /vendor/me` returns the signed-in member with `permissions` and a ready-made `permissionMatrix` (orders / products / billing as view-create-update-delete, plus staff, riders, earnings, store). Use it to show or hide buttons.

### 2.1 Order detail and in-store fulfilment (P0)

| Screen action | Call |
|---|---|
| Load order | `GET /vendor/orders/:id` |
| Accept | `PATCH /vendor/orders/:id/accept {etaMinutes?}` |
| Reject | `PATCH /vendor/orders/:id/reject {reason}` (3-300 characters) |
| **Start Pick** | `PATCH /vendor/orders/:id/status {status:"PACKING"}` |
| **Mark Packed** | `PATCH /vendor/orders/:id/status {status:"READY_FOR_PICKUP"}`. This puts the order up for rider dispatch. |
| Item missing on shelf | `PATCH /vendor/orders/:id/items {items:[{productId, fulfilled}], reason?}`. Send every line; refunds are automatic. |
| Give to own rider | `POST /vendor/orders/:id/assign {partnerId}`, with riders from `GET /vendor/delivery-partners` |
| **Rider Handover** | No vendor call. The rider confirms pickup with `PATCH /delivery/orders/:id/picked-up`, and the vendor screen sees status `PICKED_UP`. |
| Cancel | `PATCH /vendor/orders/:id/status {status:"CANCELLED", reason}` |

### 2.2 Products and stock (P0)

| Screen action | Call |
|---|---|
| List | `GET /vendor/products?q=&categoryId=&isActive=&lowStock=` and `GET /vendor/inventory` |
| Categories | `GET /vendor/categories`. Create, update and delete use `POST`, `PATCH` and `DELETE` on the same path. |
| Add SKU | `POST /vendor/products {name, categoryId, unit, unitValue, sku, barcode?, mrp, price, openingStock?, …}` (paise, `price ≤ mrp`) |
| Edit / change price | `PATCH /vendor/products/:id {price, mrp, …}` |
| Active / disabled toggle | `PATCH /vendor/products/:id {isActive}` |
| Delete | `DELETE /vendor/products/:id`. Returns 409 if the product is in an open order. |
| +/- stock, restock | `PATCH /vendor/inventory/:productId {delta, reason:"restock"\|"manual", note?}`, or `POST /vendor/inventory/bulk` |
| Photo | `POST /vendor/products/:id/images {contentType, sizeBytes}` → `PUT` the file to `uploadUrl` → `PATCH` the product's `images` with `publicUrl` |

### 2.3 Barcode and POS billing (P1)

| Screen action | Call |
|---|---|
| Scan a barcode | `GET /vendor/pos/products?q=<barcode>`. The exact hit comes back flagged `barcodeMatch`, with `available` stock and `gstRate`. Remove the local `BARCODE_DATABASE`. |
| Save the bill | `POST /vendor/pos/sales {items:[{productId, qty}], paymentMode:"cash"\|"upi"\|"card", cashTenderedPaise?, customerPhone?, customerName?, discountPaise?}`. The server prices it, deducts stock, records GST, and issues a gapless invoice number. |
| Past bills | `GET /vendor/pos/sales`, `GET /vendor/pos/sales/:id` |
| Void | `POST /vendor/pos/sales/:id/void {reason}`. Stock goes back. |

The PDF and WhatsApp invoice can stay on the device; build it from the sale the server returns.

### 2.4 Staff, attendance and leave (P2)

| Screen | Call |
|---|---|
| Team list / add / edit / remove | `GET/POST /vendor/staff`, `GET/PATCH/DELETE /vendor/staff/:id`, `PATCH /vendor/staff/:id/status {status, reason?}`, presets at `GET /vendor/staff/roles` |
| Role tier and switches | `staffRole`: MANAGER, BILLER, ORDERS, INVENTORY, SUPERVISOR or CUSTOM. With CUSTOM, `permissions[]` comes from the 12 server permissions. The app's 14 switches map onto these through `permissionMatrix`. |
| Directory | `GET /vendor/team/directory` |
| Punch in / out | `POST /vendor/attendance/punch-in`, `POST /vendor/attendance/punch-out {report?}`, `GET /vendor/attendance/me?month=` |
| Manager's attendance view | `GET /vendor/attendance?date=` |
| Leave | `POST /vendor/leaves {category, from, to, halfDay?, reason}`, `GET /vendor/leaves?scope=mine\|all`, `PATCH /vendor/leaves/:id/approve {note?}`, `PATCH /vendor/leaves/:id/reject {reason}`, `POST /vendor/leaves/:id/cancel` |
| Analytics | `GET /vendor/team/analytics?date=`, `GET /vendor/activity/me?date=` |

### 2.5 Floor pager, chat, notices and access requests (P2)

| Screen | Call |
|---|---|
| Summon an employee | `POST /vendor/staff/:id/summon {message?, location?}` |
| Note to the floor | `POST /vendor/team/notify {message, location?, staffIds?}` |
| Ringing summons for me | `GET /vendor/alerts/active`; answer with `POST /vendor/alerts/:id/respond {response:"on_my_way"\|"silenced"\|"dismissed"}` |
| Notices / SOPs | `GET /vendor/notices?kind=`, `POST/PATCH/DELETE /vendor/notices[/:id]`, `POST /vendor/notices/:id/like` |
| Chat | `GET /vendor/chat/threads`, `GET/POST /vendor/chat/store/messages`, `GET/POST /vendor/chat/dm/:userId/messages` |
| Access (elevation) requests | `POST /vendor/access-requests {permissions, reason}`, `GET /vendor/access-requests?scope=`, `PATCH /vendor/access-requests/:id/approve\|reject` |

**Reaching another phone:** see §3. A summon arrives instantly over the socket as `notification.created` with `type: "staff_summon"` and `data.ringSeconds: 20`. It also goes out as a push on the `staff_summon` Android channel. Show the 20-second ringing overlay from either one. Chat arrives as the socket event `team.message`.

### 2.6 Settings, hours and settlements (P1)

| Screen | Call |
|---|---|
| Profile, address, GPS, radius | `GET /vendor/profile`, `PUT /vendor/profile {address, location:{lat,lng}, serviceRadiusKm (1-25), codEnabled, autoAcceptOrders, tagline, contact, gstin, …}` |
| Working hours | `PUT /vendor/store/hours {hours:[{day:0-6, open:"HH:mm", close:"HH:mm"}], closingBufferMins?}`. Read them back from `GET /vendor/profile`. Remove the `AsyncStorage` copy. |
| Open / closed, holiday | `PATCH /vendor/store/status {isOpen}`, `PUT /vendor/store/vacation {active, until?, note?}` |
| Commission (read only) | `commissionPct` in `GET /vendor/profile` |
| Notification preferences | `GET/PATCH /notifications/preferences {push, email, sms, orderUpdates, offers}` |
| Settlements | `GET /vendor/settlements`, `GET /vendor/settlements/:id`. Each returns gross, commission, refunds, net payable, order count, status, `paidAt`, and `reference` (the UTR). |
| Earnings detail | `GET /vendor/earnings`, `GET /vendor/earnings/ledger?from=&to=` |

### 2.7 Help (P2)

`GET /support/faqs?audience=vendor` and the `/support/tickets` routes work for owners and staff, exactly as in the customer app. The vendor Help and Live Chat screens can share the customer code.

---

## 3. Real time: socket and push

**Socket**
```js
io('http://49.13.70.253:9988', { auth: { token: accessToken } })   // the ACCESS token
```
- A bad or expired token gets `auth_error` and a disconnect. Reconnect with a fresh token.
- Rooms are assigned by the server: every user joins `user:<id>`; the store owner, and any staff member holding `orders.view`, also join `vendor:<id>`.
- To follow one order, emit `order:subscribe {orderId}`. Only the order's own customer, store owner, store staff with `orders.view`, assigned rider or an admin may subscribe.
- After `POST /auth/switch-role`, disconnect and reconnect with the new access token: the socket's role is fixed when it connects.
- A rider app sends `rider:heartbeat` every 30 seconds while online.

| Event | Who gets it | Use it for |
|---|---|---|
| `order.status_changed {orderId, from, to, at, actorRole}` | order room | **Now covers every move**, including the store's accept, packing, ready, reject and assign, as well as the rider's and the system's. Use it for the tracking screen instead of polling `/orders/:id/track`. |
| `order.accepted {orderId, etaMinutes, acceptedAt}` | order room | The store's promised preparation time. |
| `delivery.location_updated {orderId, lat, lng, at, etaMinutes}` | order room | The rider marker on the map. Now sent **from the moment a rider accepts** (ASSIGNED, PICKED_UP, OUT_FOR_DELIVERY), not only out for delivery. Before pickup `etaMinutes` covers rider → store → door. |
| `customer.location_updated {orderId, sharing, lat, lng, accuracy, at}` | rider (user room only) | The customer's live pin, when they share it. `sharing: false` with null coordinates means they stopped: remove the pin. The vendor and admins never receive it. |
| `order.created` | store owner | New order alert. Staff get it as a notification instead. |
| `delivery.assigned {assignmentId, orderId, pickup, drop, payout, expiresAt}` | rider | A new offer. You can stop polling `/delivery/offers` every 10 seconds. |
| `notification.created {id, type, title, body, data}` | user | Every inbox item: summon, notice, leave, order update, offer and so on. |
| `team.message` | staff | Store and direct chat. |
| `wallet.updated`, `wallet.low_balance`, `kyc.status_changed`, `payment.updated` | rider / customer | |

**Live location, both ways**

The customer and the rider can see each other on the map while a rider is on the order (status ASSIGNED, PICKED_UP or OUT_FOR_DELIVERY).

- **Rider app → customer.** Keep posting `POST /delivery/location {lat, lng, accuracy?, heading?}` every ~10 s. It is now accepted from ASSIGNED onwards; a 400 still means "no delivery in progress, stop sending".
- **Customer app → rider (opt-in).** Show a "Share my live location" button on the tracking screen. While it is on, post `POST /orders/:id/live-location {lat, lng, accuracy?}` every ~10 s (30/min limit). `DELETE /orders/:id/live-location` stops and clears it. A 409 `LIVE_LOCATION_NOT_ACTIVE` means there is no rider on the way (yet, or any more): stop sending.
- **Reading it.** The customer's `GET /orders/:id/track` now has `myLiveLocation {lat, lng, at} | null` so the button survives an app restart. The rider's `GET /delivery/orders/:id/tracking` now has `customer {lat, lng, accuracy, at, ageSeconds} | null`; live updates arrive as `customer.location_updated`.
- **Privacy.** The customer's position goes only to that order's rider, is overwritten on every fix (no history), and is cleared on delivery.
- **Maps.** The web app now uses OpenStreetMap tiles (no API key, no billing). The mobile apps can do the same, e.g. `flutter_map` or `react-native-maps` with an OSM tile layer, crediting "© OpenStreetMap contributors".

**Push (FCM)**
- **Setup:** register the token with `POST /devices/register`. Push goes out once `FCM_SERVICE_ACCOUNT_JSON` is set on the server.
- **What every push carries:** `data.type` (the notification type) and `data.notificationId`, so the app can route the tap.
- **Ringing notifications:** `staff_summon` and `delivery_offer` arrive on Android channels with those same ids, plus sound. Create both channels in the app with high importance and a ringtone.
- **New this release:** rider offers now also go out as push, so a rider with the app in the background still hears them.

---

## 4. Changed for the apps in this release

- **`POST /payments/:orderId/cancel`** is new. Call it when the customer closes the Razorpay sheet.
  - The server asks the gateway first; a payment that already went through confirms the order.
  - Otherwise the order is cancelled and its stock released.
  - Returns `{status}`. It is safe to repeat.
- **`GET /stores/:id/reviews`** is new and public.
- **`GET /orders?status=`** now filters (comma-separated, any case).
- **Address rows** carry flat `lat` / `lng`.
- **The login `user`** carries `status`.
- **`PATCH /delivery/availability`** takes `lat` / `lng`.
- **Dispatch** offers orders only to KYC-verified riders.
- **The store's order moves** now emit `order.status_changed` and `order.accepted` on the socket.
- **Rider offers** now also go out as push.
- **Push payloads** now carry `type` and `notificationId`, and summons and offers ring on their own channels.
- **Support tickets** accept `description` and `?status=`.

### Added in the 2026-12-16 audit release

- **Forgot password:**
  1. `POST /auth/forgot-password/request-otp {identifier}` (email or phone) returns `{requestId, expiresInSec, devOtp?}`. The code goes to the account's phone. The answer is the same for an unknown identifier.
  2. `POST /auth/forgot-password/reset {requestId, otp, newPassword}` returns `{reset: true}` and signs out every device. Then sign in again.
  3. 3 wrong codes lock the request, and a resend is allowed after 60 s (429 before that).
- **Login status codes:** with the right password, a pending account gets 401 `errors.code: ACCOUNT_PENDING` and a suspended one gets `ACCOUNT_SUSPENDED`. Staff of a closed store get `STORE_NOT_ACTIVE`. Show an "awaiting approval" screen for `ACCOUNT_PENDING`.
- **Customer → delivery partner (one account):**
  1. `POST /auth/me/rider-application {vehicleType}` (as customer) creates a pending delivery profile.
  2. `GET /auth/me` now carries `roles` (e.g. `["customer","delivery"]`) and `riderApplication {status, kycStatus, canGoOnline, …}`.
  3. `POST /auth/switch-role {role: "delivery" | "customer"}` returns a fresh session, the same shape as login. Use its `accessToken` and reconnect the socket.
  4. In delivery mode, submit KYC numbers, vehicle RC/insurance and front/back photos with the existing `/delivery/profile/kyc*` routes.
  5. `PATCH /delivery/availability {isOnline:true}` returns 403 `RIDER_NOT_APPROVED` until an admin approves, then 403 `KYC_NOT_VERIFIED` until the KYC is verified. `GET /delivery/me` has `kycStatus` and `canGoOnline` so the app can show why.
  6. Switching back to customer is refused (409 `ACTIVE_DELIVERY`) while carrying an order.
  7. A suspended delivery profile sends the account back to customer mode; the customer account stays active.
  - **Profile screen:** show "Switch to delivery" only when `roles` includes `delivery`. Otherwise show "Apply to deliver". Never switch navigators on the client alone.
- **`PATCH /auth/me`:**
  - `email: null` or `""` removes the email (needs `currentPassword`).
  - Sending back the current email or phone unchanged needs no password and is not an error.
  - A different `phone` returns 400 `PHONE_CHANGE_NEEDS_OTP`; use `phoneToken`.
- **`GET /coupons?vendorId=`** (public) lists live offers: `{code, type, value, minOrder, maxDiscount, description, validTo, scope, vendorId}`. Use it in place of the hardcoded SAVE10 / FRESH15. `POST /checkout/validate` still decides whether a code applies to this customer.
- **Product filters** on `GET /products` and `GET /stores/:id/products`:
  - `minPrice` and `maxPrice` (paise).
  - `inStockOnly=true`.
  - `sort` = `price`, `-price`, `-discountPct`, `-ratingAvg`, `name`, `-createdAt`, or `relevance` with `q`.
  - Filter the whole catalogue with these instead of the first 50 rows.
- **Checkout:**
  - An address with no map pin is now reported as `ADDRESS_LOCATION_INVALID` (in `issues` on validate, 409 on place) instead of a 500. Ask the customer to re-pin it.
  - An auto-accepted COD order comes back with `acceptedAt` set.
  - An idempotent replay keeps the original status code.
- **Store app names** (read-only copies, so the existing types work):
  - `GET /vendor/me` adds `userId` and `vendorId`.
  - `GET /vendor/profile` adds `commissionRate`, `phone` and `email`.
  - Image presign adds `expiresInSeconds`.
  - Inventory bulk adds `updated`.
  - Top products add `qtySold`.
- **Socket:** store staff with `orders.view` now receive the store's order events (see §3).

---

### Added in the remaining-work release (rider payouts, COD, store options, banners)

Every amount is integer paise. Errors carry `errors.code`.

- **Rider earnings now reach the wallet.** Every delivery credits its payout as an `earning` row in `GET /delivery/wallet/transactions`.
  - `GET /delivery/wallet` adds `codCashInHandPaise`, `withdrawablePaise` (= balance − COD cash in hand) and `lifetimeWithdrawnPaise`.
  - New ledger types: `withdrawal` (−), `withdrawal_reversal` (+) and `cod_settlement` (−).
- **Payout account:**
  - `GET /delivery/payout-account` returns `null` or `{method, accountHolderName, accountNumberMasked, ifsc, bankName, upiId, updatedAt}`.
  - `PUT /delivery/payout-account` takes `{method:"bank", accountHolderName, accountNumber, ifsc, bankName?}` or `{method:"upi", accountHolderName, upiId}`.
- **Withdrawals:**
  1. `GET /delivery/wallet/withdrawals/summary` returns `{withdrawablePaise, minWithdrawalPaise, payoutAccount, pendingWithdrawal, canWithdraw, blockedReason}`. `blockedReason` is one of `KYC_NOT_VERIFIED`, `RIDER_SUSPENDED`, `PAYOUT_ACCOUNT_REQUIRED`, `WITHDRAWAL_PENDING` or `BELOW_MIN_WITHDRAWAL`. Use it to explain a disabled button.
  2. `POST /delivery/wallet/withdrawals {amountPaise}` holds the money at once and returns status `requested`. One open request at a time. Errors: 409 `INSUFFICIENT_WITHDRAWABLE_BALANCE`, 409 `WITHDRAWAL_PENDING`, 400 `BELOW_MIN_WITHDRAWAL`.
  3. `POST /delivery/wallet/withdrawals/:id/cancel` gives the money back.
  4. `GET /delivery/wallet/withdrawals` is the history. An admin pays it, recording a `utr`, or rejects it, with `rejectionReason` and the money back. The rider gets a `rider_payout` notification either way.
- **COD cash:**
  - `GET /delivery/cod` returns `{cashInHandPaise, pendingRemittancePaise, remittablePaise, lifetimeCollectedPaise, lifetimeRemittedPaise}`.
  - `POST /delivery/cod/remittances {amountPaise, mode, reference?, vendorId?, note?}` reports a deposit. `mode` is `cash_deposit`, `upi`, `bank_transfer` or `store_handover`; `reference` is required for upi and bank_transfer.
  - `GET /delivery/cod/remittances` lists them. An admin verifies or rejects each one, or nets cash against the wallet. The rider gets a `rider_cod` notification.
- **Pickup handover code:** the rider's active order adds `pickupCode` (4 digits, only while `ASSIGNED`) and `pickupHandover {required, verifiedAt}`.
  - The rider shows the code at the counter. The store enters it with `POST /vendor/orders/:id/handover {code}`, and that moves the order to `PICKED_UP`.
  - When the store requires it, the rider's `PATCH …/picked-up` returns 409 `PICKUP_HANDOVER_REQUIRED`. Wait for `order.status_changed` instead.
  - Store-side errors: 400 `PICKUP_CODE_INVALID` (`attemptsRemaining`) and 423 `PICKUP_CODE_LOCKED` (after 5 wrong codes, for 15 minutes).
- **Store settings** (`GET/PUT /vendor/profile`):
  - `freeDeliveryThresholdPaise` (`null` = platform default).
  - `dispatchMode`: `mixed`, `own_riders_only` or `platform_only`.
  - `requirePickupOtp`.
- **Floor price:** products carry `floorPrice` (`null` = none).
  - Setting it needs the `store.manage` permission; otherwise 403 `FLOOR_PRICE_FORBIDDEN`.
  - A price below it returns 400 `PRICE_BELOW_FLOOR`. A floor above the MRP returns 400 `FLOOR_ABOVE_MRP`.
- **Settlement detail:** `GET /vendor/settlements/:id` adds:
  - `orders[] {orderNo, deliveredAt, paymentMethod, salePaise, commissionPaise, refundPaise, netPaise}`
  - `adjustments[]`
- **Cart:** `GET /cart` `pricing.freeDeliveryThresholdPaise` is this store's threshold. Drive the "add ₹X for free delivery" bar from it, never a hardcoded 299. `GET /stores/:slug` `freeDeliveryThreshold` uses the store's own value too.
- **Banners:** `GET /banners?placement=home|cart|store&vendorId=` (public) returns `{id, title, subtitle, imageUrl, ctaLabel, link {type, value}, placement, vendorId, validTo}`.
  - `link.type` is `store`, `category`, `product`, `coupon` (value = the code from `GET /coupons`), `url` (https) or `none`.
  - Admins manage banners at `/admin/banners`. Keep `GET /coupons` for the offers list.

### Added in the 2026-12-17 release (gaps report + Become a Delivery Partner)

- **Become a Delivery Partner (customer app, Profile → "Earn with SmartMartKart").** Show it only while `GET /auth/me` `roles` lacks `delivery`. It is a 4-step wizard on `/auth/me/rider-onboarding` (CUSTOMER token):
  1. `GET /auth/me/rider-onboarding` returns `{step, vehicle, details, otp, application}`. `step` is `vehicle` → `details` → `otp` → `submitted` → `active`. Resume at `step`. `details` is prefilled with the account's name, phone and email.
  2. `PUT …/vehicle {vehicleType, vehicleNumber?}`. The number is required unless `bicycle`, and is checked for a real Indian format and for not being registered to another rider. Errors: `VEHICLE_NUMBER_INVALID`, `VEHICLE_ALREADY_REGISTERED`.
  3. `PUT …/details {name, phone, email?, aadhaarNumber, panNumber, drivingLicenceNumber}`. Email is optional. Aadhaar is checked with its checksum, the PAN must be an individual's, the licence must start with a state code, and nothing may belong to another account. Errors: `AADHAAR_INVALID`, `*_ALREADY_REGISTERED`, `PHONE_IN_USE`, `EMAIL_IN_USE`; `errors.field` names the input.
  4. `POST …/otp {channel: "sms" | "email"}` returns `{channel, sentTo, expiresInSec, resendInSec, devOtp?}`. Offer "Send by email instead" when an email was given. Errors: 429 `OTP_COOLDOWN` (`retryAfterSec`), 503 `OTP_DELIVERY_UNAVAILABLE` (offer the other channel).
  5. `POST …/verify {otp}` submits the application. Errors: `OTP_INCORRECT` (`attemptsRemaining`), `OTP_LOCKED`.
  6. The account now has `roles: ["customer","delivery"]`. The partner **activates automatically at a random time within 24 hours** (`application.activeBy`), unless an admin rejects first.
  7. When `application.canSwitchToDelivery` is true, show **Switch to delivery** → `POST /auth/switch-role {role:"delivery"}`.
- **OTP sign-in:**
  - `POST /auth/login/otp/request {identifier, channel?}` returns `{requestId, channel, sentTo, expiresInSec, devOtp?}`.
  - `POST /auth/login/otp/verify {requestId, otp}` returns the same response as password login.
- **Change password:** `POST /auth/me/password {currentPassword, newPassword}` returns `{changed, accessToken}`. Other devices are signed out.
- **Profile photo:** `POST /auth/me/avatar/upload-url {contentType, sizeBytes}`, then PUT the file to `uploadUrl`, then `PUT /auth/me/avatar {url: publicUrl | null}`. `avatarUrl` is now on `/auth/me` and in the login `user` block.
- **Store logo and cover:** `POST /vendor/profile/media/upload-url {kind: "logo" | "banner", contentType, sizeBytes}`, then PUT the file, then `PUT /vendor/profile {logoUrl | bannerUrl}`.
- **Review photos:** `POST /products/:id/reviews/photo-upload-url`, then PUT the file. Then send `photos: [publicUrl…]` (at most 3) on the review create or edit. Review rows now carry `photos`.
- **Delivery code:**
  - It is also sent by SMS at checkout when MSG91 is configured.
  - `POST /orders/:id/delivery-otp` returns `{deliveryOtp, sentBySms, sentTo}`, a new code. Use it for "Lost your code?". It is limited to 5 per order.
- **Checkout:** `paymentMethod` is case-insensitive (`"COD"` works). A 503 at checkout is `PAYMENT_PROVIDER_NOT_CONFIGURED` for online payment; show its `detail` and keep COD selected.
- **OTPs in production:** registration, reset, OTP sign-in and the partner application now really send SMS (MSG91) or email (SendGrid). Without a provider, production answers 503 `OTP_DELIVERY_UNAVAILABLE` rather than a code that never arrives.

---

## 5. Not in the backend (product decisions, not wiring)

| Asked for by a screen | Today |
|---|---|
| A "siren" notification preference | The ringtone comes from the app's `staff_summon` channel (§3); there is no server setting for it. |

Everything else that used to be listed here (floor price, store free-delivery threshold, rider network toggle, settlement order lines, pickup confirmation, rider withdrawals, COD settlement and banners) is now built. See the release notes above.

## 6. Data and environment (server, not code)

- **Razorpay keys:** until `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET` are set, `POST /checkout/validate` returns `payment.online.available: false` with a reason, and the app should offer COD only. That is the correct behaviour, not a bug.
- **Product photos:** a product with an empty `images` list shows the app's fallback image. Vendors add photos with the upload in §2.2, which needs S3 configured on the server.
- **FCM:** push needs `FCM_SERVICE_ACCOUNT_JSON`. Until it is set, only the socket and the in-app inbox work.
- **HTTPS:** the API is moving behind a domain with TLS (`docs/DEPLOY_HTTPS.md`). Make the base URL configurable and switch to `https://api.<domain>/api/v1` and the socket URL `https://api.<domain>` when the server team announces it. iOS release builds need it.
- **S3 uploads:** the bucket's CORS allows `PUT` from the web origin. The native apps send no Origin header and are unaffected.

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
