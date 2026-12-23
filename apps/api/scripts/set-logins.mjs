#!/usr/bin/env node
/**
 * Set the email and password of the platform's main login accounts, in
 * place, on a running database.
 *
 *   node apps/api/scripts/set-logins.mjs --file=/tmp/logins.json           # preview
 *   node apps/api/scripts/set-logins.mjs --file=/tmp/logins.json --apply   # write
 *
 * The file is a JSON array, one entry per account:
 *
 *   [{ "role": "super_admin", "email": "superadmin@example.com", "password": "..." }, ...]
 *
 * `role` is one of super_admin, admin, vendor, customer, delivery, staff.
 * The credentials live only in that file, never in this script or the repo.
 * Delete the file once it has run.
 *
 * ── WHICH ACCOUNT EACH ENTRY CHANGES ─────────────────────────────────────
 * One account per role, the one the seeds made: the account whose email or
 * phone is that role's SEED_*_EMAIL / SEED_*_PHONE in apps/api/.env, the
 * system account for the two platform roles, or the account that already
 * has the new email (so a second run changes nothing). When none of those
 * match and the role has exactly one account, that one. Anything else is
 * reported and skipped rather than guessed: changing the wrong person's
 * login is worse than changing none.
 *
 * ── WHAT IT CHANGES ───────────────────────────────────────────────────────
 * Only `email`, `passwordHash` (argon2id with ARGON2_PEPPER, exactly as the
 * API hashes) and the refresh-token fields, so every old session is signed
 * out. Role, store link, status and everything else stay as they are,
 * which is why this exists instead of `seed --force`: that one rewrites the
 * account wholesale and unlinks a vendor from its store.
 */
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const API = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(API, 'package.json'));
const { MongoClient } = require('mongoose').mongo;
const argon2 = require('argon2');

const args = process.argv.slice(2);
const APPLY = args.includes('--apply');
const FILE = args.find((a) => a.startsWith('--file='))?.slice('--file='.length);

const die = (message) => {
  console.error(`\n✖ ${message}\n`);
  process.exit(1);
};

const env = Object.fromEntries(
  readFileSync(process.env.ENV_FILE || join(API, '.env'), 'utf8')
    .split(/\r?\n/)
    .filter((l) => /^[A-Z0-9_]+=/.test(l))
    .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim().replace(/^["']|["']$/g, '')]),
);
if (!env.MONGO_URI) die('MONGO_URI is missing from apps/api/.env');
if (!env.MONGO_DB_NAME) die('MONGO_DB_NAME is missing from apps/api/.env');
if (env.MONGO_DB_NAME === 'wolf') die('Refusing to write into "wolf" — it belongs to another project.');
if (!env.ARGON2_PEPPER) die('ARGON2_PEPPER is missing from apps/api/.env');
if (!FILE) die('Pass the accounts file: --file=/path/to/logins.json');

const SEED_KEY = { super_admin: 'SUPERADMIN', admin: 'ADMIN', vendor: 'VENDOR', customer: 'CUSTOMER', delivery: 'DELIVERY' };
const ROLES = [...Object.keys(SEED_KEY), 'staff'];

let entries;
try {
  entries = JSON.parse(readFileSync(FILE, 'utf8'));
} catch (err) {
  die(`Could not read ${FILE}: ${err.message}`);
}
if (!Array.isArray(entries) || entries.length === 0) die('The file must hold a non-empty JSON array.');
for (const [i, e] of entries.entries()) {
  if (!ROLES.includes(e?.role)) die(`Entry ${i + 1}: role must be one of ${ROLES.join(', ')}`);
  if (typeof e.email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e.email.trim())) die(`Entry ${i + 1}: not an email`);
  if (typeof e.password !== 'string' || e.password.length < 8) die(`Entry ${i + 1}: password needs at least 8 characters`);
}

const client = new MongoClient(env.MONGO_URI);
await client.connect();
const users = client.db(env.MONGO_DB_NAME).collection('users');

console.log(`\nDatabase: ${env.MONGO_DB_NAME}   mode: ${APPLY ? 'APPLY' : 'preview (add --apply to write)'}\n`);

let changed = 0;
let skipped = 0;
for (const entry of entries) {
  const email = entry.email.trim().toLowerCase();
  const key = SEED_KEY[entry.role];
  const seedEmail = key ? env[`SEED_${key}_EMAIL`]?.toLowerCase() : undefined;
  const seedPhone = key ? env[`SEED_${key}_PHONE`] : undefined;

  const ors = [{ email }];
  if (seedEmail) ors.push({ email: seedEmail });
  if (seedPhone) ors.push({ phone: seedPhone });
  if (entry.role === 'super_admin' || entry.role === 'admin') ors.push({ isSystemAccount: true });

  let found = await users
    .find({ role: entry.role, $or: ors }, { projection: { email: 1, phone: 1, name: 1 } })
    .limit(3)
    .toArray();
  if (found.length === 0) {
    const all = await users.find({ role: entry.role }, { projection: { email: 1, phone: 1, name: 1 } }).limit(2).toArray();
    if (all.length === 1) found = all;
  }
  // Several matches: the one already on the new email wins, so a re-run is stable.
  if (found.length > 1) found = found.filter((u) => u.email === email);

  const label = entry.role.padEnd(12);
  if (found.length !== 1) {
    skipped += 1;
    console.log(`  ${label} SKIPPED — ${found.length === 0 ? 'no matching account' : 'more than one candidate; not guessing'}`);
    continue;
  }
  const user = found[0];

  const clash = await users.findOne({ email, _id: { $ne: user._id } }, { projection: { _id: 1, role: 1 } });
  if (clash) {
    skipped += 1;
    console.log(`  ${label} SKIPPED — ${email} already belongs to another ${clash.role} account`);
    continue;
  }

  console.log(`  ${label} ${user.name ?? ''} (${user.email ?? 'no email'} / ${user.phone ?? 'no phone'})  →  ${email}`);
  if (APPLY) {
    const passwordHash = await argon2.hash(entry.password, {
      type: argon2.argon2id,
      memoryCost: 19_456,
      timeCost: 2,
      parallelism: 1,
      secret: Buffer.from(env.ARGON2_PEPPER),
    });
    await users.updateOne(
      { _id: user._id },
      { $set: { email, passwordHash, refreshTokenFamily: null, refreshTokenHash: null, updatedAt: new Date() } },
    );
  }
  changed += 1;
}

await client.close();
console.log(
  `\n${APPLY ? 'Updated' : 'Would update'} ${changed} account(s), skipped ${skipped}.` +
    (APPLY ? ' Old sessions are signed out. Delete the accounts file now.' : ''),
);
