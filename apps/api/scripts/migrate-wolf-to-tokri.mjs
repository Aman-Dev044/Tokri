#!/usr/bin/env node
/**
 * ════════════════════════════════════════════════════════════════════════
 *  COPY TOKRI'S DATA OUT OF THE `wolf` DATABASE INTO `tokri`
 * ════════════════════════════════════════════════════════════════════════
 *
 * For a while the live server ran with MONGO_DB_NAME=wolf, so Tokri's
 * users, stores, products and orders were written into another project's
 * database. This copies them into Tokri's own database.
 *
 *   node apps/api/scripts/migrate-wolf-to-tokri.mjs            # DRY RUN — counts only
 *   node apps/api/scripts/migrate-wolf-to-tokri.mjs --apply    # copy
 *
 * Options: --from=<db> (default wolf), --to=<db> (default MONGO_DB_NAME
 * from apps/api/.env), --prefer-source-users (see below), and
 * --replace-target: EMPTY Tokri's collections in the TARGET first, so it
 * becomes exactly the old data (use when the target only holds seed data
 * that would otherwise clash on store slugs, emails and phone numbers).
 *
 * ── Safety ──────────────────────────────────────────────────────────────
 *  • The SOURCE is only ever READ. Nothing in `wolf` is updated, deleted
 *    or re-indexed — it belongs to another project.
 *  • Only documents with Tokri's SHAPE are copied. `wolf` holds the other
 *    project's records too (its own `orders`, `users`, …); each collection
 *    below has a signature of Tokri's required fields, and anything that
 *    does not match is counted and left where it is.
 *  • Documents keep their `_id`, so every reference (order → customer,
 *    product → store, …) still points at the right record.
 *  • A document whose `_id` is already in the target is skipped, never
 *    overwritten — running it twice copies nothing the second time.
 *  • A user whose email or phone is already taken in the target (e.g. an
 *    account seeded there) is skipped and listed. With
 *    --prefer-source-users the TARGET's conflicting user is replaced by the
 *    source one, so the old orders and addresses stay attached to it.
 *  • Transient data is not copied: OTP codes, idempotency keys and the
 *    notification send queue (copying that would re-send old messages).
 *  • The dry run prints counts and FIELD NAMES only — never values.
 */
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const API = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(API, 'package.json'));
const { MongoClient } = require('mongoose').mongo;

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const opt = (name) => args.find((a) => a.startsWith(`--${name}=`))?.split('=')[1];

const env = Object.fromEntries(
  readFileSync(process.env.ENV_FILE || join(API, '.env'), 'utf8')
    .split(/\r?\n/)
    .filter((l) => /^[A-Z0-9_]+=/.test(l))
    .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim().replace(/^["']|["']$/g, '')]),
);

const APPLY = flag('apply');
const PREFER_SOURCE_USERS = flag('prefer-source-users');
const REPLACE_TARGET = flag('replace-target');
const FROM = opt('from') ?? 'wolf';
const TO = opt('to') ?? env.MONGO_DB_NAME;

const die = (message) => {
  console.error(`\n✖ ${message}\n`);
  process.exit(1);
};
if (!env.MONGO_URI) die('MONGO_URI is missing from apps/api/.env');
if (!TO) die('No target database: set MONGO_DB_NAME=tokri in apps/api/.env (or pass --to=tokri)');
if (TO === FROM) die(`Target and source are both "${FROM}". Set MONGO_DB_NAME=tokri in apps/api/.env first.`);
if (TO === 'wolf') die('Refusing to write into "wolf" — it belongs to another project.');

const ex = (field) => ({ [field]: { $exists: true } });
const all = (...fields) => ({ $and: fields.map(ex) });
const TOKRI_ROLES = ['super_admin', 'admin', 'vendor', 'staff', 'customer', 'delivery'];
const SETTING_KEYS = [
  'deliveryFeePaise', 'freeDeliveryThresholdPaise', 'defaultCommissionPct', 'codMaxAmountPaise',
  'serviceRadiusKm', 'platformName', 'supportEmail', 'supportPhone', 'maintenanceMode',
  'slaMinutes', 'stuckOrderGraceMinutes', 'riderMinWithdrawalPaise', 'riderAutoActivation',
];

/**
 * Every Tokri collection and the signature a document must match to be
 * treated as Tokri's. Order matters only for readability: references are
 * by `_id`, so nothing depends on insertion order.
 */
const PLAN = [
  ['users', { $and: [ex('passwordHash'), ex('phone'), { role: { $in: TOKRI_ROLES } }] }],
  ['vendors', all('ownerId', 'storeName', 'slug', 'commissionPct')],
  ['categories', all('name', 'slug', 'aisleKey')],
  ['products', all('vendorId', 'categoryId', 'sku', 'unitValue', 'price', 'mrp')],
  ['inventory', all('vendorId', 'productId', 'stock', 'reserved')],
  ['inventory_logs', all('vendorId', 'productId', 'delta', 'reason')],
  ['addresses', all('customerId', 'line1', 'pincode', 'location', 'phone')],
  ['carts', all('customerId', 'vendorId', 'items')],
  ['wishlist_items', all('customerId', 'productId', 'vendorId')],
  ['coupons', { $and: [ex('code'), ex('value'), ex('validFrom'), ex('validTo'), { type: { $in: ['flat', 'percent'] } }] }],
  ['coupon_redemptions', all('couponId', 'orderId', 'customerId', 'discount')],
  ['orders', all('orderNo', 'customerId', 'vendorId', 'items', 'pricing', 'placedAt')],
  ['order_counters', { key: { $regex: '^\\d{8}$' }, seq: { $type: 'number' } }],
  ['product_reviews', all('productId', 'customerId', 'orderId', 'rating', 'authorName')],
  ['delivery_partners', all('userId', 'vehicleType', 'status')],
  ['delivery_assignments', all('orderId', 'partnerId', 'offeredAt', 'attemptNo')],
  ['location_pings', all('orderId', 'partnerId', 'location')],
  ['rider_wallets', all('partnerId', 'balancePaise')],
  ['wallet_transactions', all('partnerId', 'type', 'amountPaise', 'balanceAfterPaise')],
  ['wallet_topups', all('partnerId', 'userId', 'amountPaise')],
  ['rider_payout_accounts', all('partnerId', 'method', 'accountHolderName')],
  ['rider_withdrawals', all('partnerId', 'amountPaise', 'destination', 'requestedAt')],
  ['cod_remittances', all('partnerId', 'amountPaise', 'mode', 'submittedAt')],
  ['rider_onboardings', all('userId')],
  ['ledger_entries', all('vendorId', 'type', 'amount', 'at')],
  ['settlements', all('vendorId', 'periodStart', 'periodEnd', 'netPayable')],
  ['pos_sales', all('vendorId', 'invoiceNo', 'items', 'grandTotal', 'paymentMode')],
  ['invoice_counters', { key: { $regex: ':' }, seq: { $type: 'number' } }],
  ['notifications', all('userId', 'type', 'title', 'body')],
  ['device_tokens', all('userId', 'token', 'platform')],
  ['issues', all('code', 'subject', 'type')],
  ['audit_logs', all('action', 'entity', 'at')],
  ['banners', all('title', 'imageUrl', 'placement')],
  ['search_term_counts', all('term', 'day', 'count')],
  ['settings', { key: { $in: SETTING_KEYS } }],
  ['staff_shifts', all('vendorId', 'userId', 'punchInAt')],
  ['staff_leaves', all('vendorId', 'userId', 'from', 'to')],
  ['staff_alerts', all('vendorId', 'fromUserId', 'toUserId', 'kind')],
  ['store_notices', all('vendorId', 'title', 'body', 'authorId')],
  ['team_messages', all('vendorId', 'thread', 'fromUserId', 'body')],
  ['team_thread_reads', all('vendorId', 'userId', 'thread', 'lastReadAt')],
  ['staff_access_requests', all('vendorId', 'userId', 'permissions')],
];

/** Deliberately NOT copied — transient, and copying them does harm or nothing. */
const SKIPPED = ['registration_otps', 'idempotency_keys', 'notification_outbox'];

const pad = (s, n) => String(s).padEnd(n);
const BATCH = 500;

const client = new MongoClient(env.MONGO_URI);
await client.connect();
const src = client.db(FROM);
const dst = client.db(TO);

const srcCollections = new Set((await src.listCollections().toArray()).map((c) => c.name));
console.log(`\n${APPLY ? 'COPYING' : 'DRY RUN (nothing is written)'} — from "${FROM}" to "${TO}"\n`);

if (REPLACE_TARGET) {
  // Only the TARGET, only Tokri's own collections, documents only — the
  // indexes stay. The source is never touched.
  const dstCollections = new Set((await dst.listCollections().toArray()).map((c) => c.name));
  const names = [...PLAN.map(([name]) => name), ...SKIPPED].filter((name) => dstCollections.has(name));
  let removed = 0;
  for (const name of names) {
    const n = await dst.collection(name).countDocuments();
    if (APPLY && n) await dst.collection(name).deleteMany({});
    removed += n;
  }
  console.log(
    `--replace-target: ${APPLY ? 'emptied' : 'would empty'} ${names.length} Tokri collections in "${TO}" ` +
      `(${removed} documents) before copying.\n`,
  );
}
console.log(`${pad('collection', 24)}${pad('in source', 11)}${pad('Tokri-shaped', 14)}${pad('already in target', 19)}${APPLY ? 'copied' : 'would copy'}`);

let totalCopied = 0;
const userConflicts = [];
const unmatchedShapes = [];

for (const [name, signature] of PLAN) {
  if (!srcCollections.has(name)) continue;
  const source = src.collection(name);
  const target = dst.collection(name);

  const total = await source.countDocuments();
  const matching = await source.countDocuments(signature);
  if (total > matching) {
    // Field NAMES of the documents left behind — enough to judge, no values.
    const sample = await source.find({ $nor: [signature] }, { limit: 20 }).toArray();
    const names = [...new Set(sample.flatMap((d) => Object.keys(d)))].slice(0, 14);
    unmatchedShapes.push(`${name}: ${total - matching} not Tokri-shaped, fields like [${names.join(', ')}]`);
  }

  let already = 0;
  let copied = 0;
  let toCopy = 0;
  const cursor = source.find(signature).batchSize(BATCH);
  let batch = [];

  const flush = async () => {
    if (batch.length === 0) return;
    const ids = batch.map((d) => d._id);
    const present = new Set(
      (await target.find({ _id: { $in: ids } }, { projection: { _id: 1 } }).toArray()).map((d) => String(d._id)),
    );
    let fresh = batch.filter((d) => !present.has(String(d._id)));
    already += batch.length - fresh.length;

    if (name === 'users' && fresh.length) {
      const keep = [];
      for (const doc of fresh) {
        const or = [];
        if (doc.email) or.push({ email: doc.email });
        if (doc.phone) or.push({ phone: doc.phone });
        const clash = or.length ? await target.findOne({ $or: or }, { projection: { _id: 1, role: 1 } }) : null;
        if (!clash) {
          keep.push(doc);
        } else if (PREFER_SOURCE_USERS) {
          if (APPLY) await target.deleteOne({ _id: clash._id });
          keep.push(doc);
          userConflicts.push(`${doc.role} ${maskContact(doc)} — target account REPLACED by the source one`);
        } else {
          userConflicts.push(`${doc.role} ${maskContact(doc)} — skipped (email/phone already in "${TO}")`);
        }
      }
      fresh = keep;
    }

    if (name === 'order_counters' || name === 'invoice_counters') {
      // Counters merge by key, keeping the higher sequence, so a new order
      // or invoice can never re-use a number a copied one already has.
      toCopy += fresh.length;
      if (APPLY) {
        for (const doc of batch) {
          await target.updateOne({ key: doc.key }, { $max: { seq: doc.seq }, $setOnInsert: { key: doc.key } }, { upsert: true });
          copied += 1;
        }
      }
      batch = [];
      return;
    }

    toCopy += fresh.length;
    if (APPLY && fresh.length) {
      try {
        const res = await target.insertMany(fresh, { ordered: false });
        copied += res.insertedCount;
      } catch (error) {
        // Unique-index clashes (a slug, a SKU, an order number already in
        // the target) are reported, not fatal: the rest of the batch lands.
        copied += error?.result?.insertedCount ?? error?.insertedCount ?? 0;
        const dupes = (error?.writeErrors ?? []).filter((e) => e.code === 11000).length;
        if (dupes) console.log(`   ${name}: ${dupes} skipped on a unique field already present in "${TO}"`);
        else throw error;
      }
    }
    batch = [];
  };

  for await (const doc of cursor) {
    batch.push(doc);
    if (batch.length >= BATCH) await flush();
  }
  await flush();

  totalCopied += copied;
  console.log(`${pad(name, 24)}${pad(total, 11)}${pad(matching, 14)}${pad(already, 19)}${APPLY ? copied : toCopy}`);
}

// Order numbers: make each day's counter at least the highest copied suffix.
if (APPLY) {
  const orders = dst.collection('orders');
  const days = await orders
    .aggregate([
      { $match: { orderNo: { $regex: '-\\d{8}-\\d+$' } } },
      { $project: { parts: { $split: ['$orderNo', '-'] } } },
      {
        $group: {
          _id: { $arrayElemAt: ['$parts', 1] },
          max: { $max: { $toInt: { $arrayElemAt: ['$parts', 2] } } },
        },
      },
    ])
    .toArray();
  for (const day of days) {
    await dst.collection('order_counters').updateOne(
      { key: day._id },
      { $max: { seq: day.max }, $setOnInsert: { key: day._id } },
      { upsert: true },
    );
  }
}

console.log(`\nNot copied on purpose: ${SKIPPED.join(', ')}`);
if (unmatchedShapes.length) {
  console.log(`\nLeft in "${FROM}" because they are not Tokri's shape (the other project's data):`);
  for (const line of unmatchedShapes) console.log(`  · ${line}`);
}
if (userConflicts.length) {
  console.log(`\nUsers whose email/phone already exists in "${TO}":`);
  for (const line of userConflicts) console.log(`  · ${line}`);
  if (!PREFER_SOURCE_USERS) {
    console.log('  → re-run with --prefer-source-users to replace those target accounts with the old ones (keeps their orders and addresses).');
  }
}
console.log(
  APPLY
    ? `\n✔ Copied ${totalCopied} documents into "${TO}". "${FROM}" was not changed. Now: pm2 restart tokri-api\n`
    : `\nNothing was written. Run again with --apply to copy.\n`,
);
await client.close();

function maskContact(doc) {
  const email = doc.email ? `${String(doc.email).slice(0, 2)}•••@${String(doc.email).split('@')[1] ?? ''}` : '';
  const phone = doc.phone ? `${String(doc.phone).slice(0, 2)}••••••${String(doc.phone).slice(-2)}` : '';
  return [email, phone].filter(Boolean).join(' / ');
}
