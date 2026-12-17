/**
 * The customer's own account — profile, photo, password, and the
 * "Become a Delivery Partner" application. Shapes mirrored from the RUNNING
 * API with narrowing readers, like everything else in `lib/shop`:
 *
 *   Me                 GET  /auth/me                          (and PUT /auth/me/avatar)
 *   OnboardingView     GET  /auth/me/rider-onboarding         (and every PUT / verify)
 *   OtpSent            POST /auth/me/rider-onboarding/otp
 *
 * ── IDENTITY NUMBERS ───────────────────────────────────────────────────────
 * Aadhaar, PAN and the driving licence are typed into React state, sent once,
 * and cleared. They are never written to localStorage / sessionStorage and
 * never logged; what comes BACK from the API is already masked, and that
 * masked copy is the only one this app ever keeps.
 */

import type { ApiError } from '@/lib/api-client';
import { isDict, readProblemCode } from './types';

type Dict = Record<string, unknown>;

function str(source: Dict, key: string): string | null {
  const value = source[key];
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

function bool(source: Dict, key: string): boolean {
  return source[key] === true;
}

function num(source: Dict, key: string): number | null {
  const value = source[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/* ═══════════════════════════════ problems ══════════════════════════════ */

/**
 * The API nests its machine-readable half under `errors` (see the API's
 * `problem()` helper): `{ code, field?, attemptsRemaining?, retryAfterSec? }`.
 * `ApiError.fieldErrors` assumes class-validator's `string[]` shape, so these
 * read the coded shape directly.
 */
export function problemCode(error: ApiError): string | null {
  return readProblemCode(error.problem);
}

function problemErrors(error: ApiError): Dict | null {
  const errors: unknown = error.problem.errors;
  return isDict(errors) ? errors : null;
}

export function problemString(error: ApiError, key: string): string | null {
  const errors = problemErrors(error);
  return errors === null ? null : str(errors, key);
}

/** Which input a coded refusal is about (`errors.field`). */
export function problemField(error: ApiError): string | null {
  return problemString(error, 'field');
}

export function problemNumber(error: ApiError, key: string): number | null {
  const errors = problemErrors(error);
  return errors === null ? null : num(errors, key);
}

/** The authored sentence, or null. `detail` is an ARRAY on a validation 400. */
export function problemDetail(error: ApiError): string | null {
  const detail: unknown = error.problem.detail;
  if (typeof detail === 'string' && detail.trim() !== '') return detail;
  return null;
}

/**
 * class-validator's 400 puts every message in `detail` as an array, each
 * starting with the property name ("panNumber must be an individual PAN…").
 * This maps them back onto the form's fields.
 */
export function validationMessages(error: ApiError): Record<string, string> {
  const detail: unknown = error.problem.detail;
  const list = Array.isArray(detail) ? detail : [];
  const out: Record<string, string> = {};
  for (const message of list) {
    if (typeof message !== 'string') continue;
    const field = message.split(' ', 1)[0] ?? '';
    if (field !== '' && out[field] === undefined) out[field] = message;
  }
  return out;
}

/* ═══════════════════════════════ GET /auth/me ══════════════════════════ */

export type PartnerStatus = 'pending' | 'active' | 'suspended';
export type KycStatus = 'not_started' | 'submitted' | 'verified' | 'rejected';

export interface RiderApplication {
  partnerId: string;
  status: PartnerStatus | string;
  statusReason: string | null;
  kycStatus: KycStatus | string;
  kycRejectedReason: string | null;
  canGoOnline: boolean;
}

export interface Me {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  role: string;
  avatarUrl: string | null;
  /** every role this account may act as — `['customer', 'delivery']` after applying */
  roles: string[];
  riderApplication: RiderApplication | null;
}

export function readMe(value: unknown): Me | null {
  if (!isDict(value)) return null;
  const id = str(value, 'id');
  if (id === null) return null;
  const role = str(value, 'role') ?? 'customer';
  const rolesRaw = value['roles'];
  const roles = Array.isArray(rolesRaw)
    ? rolesRaw.filter((entry): entry is string => typeof entry === 'string')
    : [role];
  const app = value['riderApplication'];
  return {
    id,
    name: str(value, 'name') ?? '',
    email: str(value, 'email'),
    phone: str(value, 'phone'),
    role,
    avatarUrl: str(value, 'avatarUrl'),
    roles,
    riderApplication: isDict(app)
      ? {
          partnerId: str(app, 'partnerId') ?? '',
          status: str(app, 'status') ?? 'pending',
          statusReason: str(app, 'statusReason'),
          kycStatus: str(app, 'kycStatus') ?? 'not_started',
          kycRejectedReason: str(app, 'kycRejectedReason'),
          canGoOnline: bool(app, 'canGoOnline'),
        }
      : null,
  };
}

/* ═══════════════════════ GET /auth/me/rider-onboarding ════════════════ */

export const VEHICLE_TYPES = ['bicycle', 'scooter', 'motorcycle', 'ev_scooter'] as const;
export type OnboardingVehicle = (typeof VEHICLE_TYPES)[number];

export const VEHICLE_NAME: Record<OnboardingVehicle, string> = {
  bicycle: 'Bicycle',
  scooter: 'Scooter',
  motorcycle: 'Motorcycle',
  ev_scooter: 'Electric scooter',
};

function isVehicle(value: unknown): value is OnboardingVehicle {
  return typeof value === 'string' && (VEHICLE_TYPES as readonly string[]).includes(value);
}

export type OnboardingStep = 'vehicle' | 'details' | 'otp' | 'submitted' | 'active';

function isStep(value: unknown): value is OnboardingStep {
  return (
    value === 'vehicle' ||
    value === 'details' ||
    value === 'otp' ||
    value === 'submitted' ||
    value === 'active'
  );
}

export type OtpChannel = 'sms' | 'email';

export interface OnboardingApplication {
  partnerId: string;
  status: string;
  kycStatus: string;
  kycRejectedReason: string | null;
  submittedAt: string | null;
  /** submission + 24 h — the promise */
  activeBy: string | null;
  activatedAt: string | null;
  canSwitchToDelivery: boolean;
}

export interface OnboardingView {
  step: OnboardingStep;
  vehicle: { type: OnboardingVehicle | null; number: string | null; verified: boolean };
  details: {
    name: string | null;
    phone: string | null;
    email: string | null;
    aadhaarMasked: string | null;
    panMasked: string | null;
    drivingLicenceMasked: string | null;
    verified: boolean;
  };
  otp: { channel: OtpChannel; sentTo: string } | null;
  application: OnboardingApplication | null;
}

export function readOnboarding(value: unknown): OnboardingView | null {
  if (!isDict(value)) return null;
  const vehicle = isDict(value['vehicle']) ? value['vehicle'] : {};
  const details = isDict(value['details']) ? value['details'] : {};
  const otp = isDict(value['otp']) ? value['otp'] : null;
  const app = isDict(value['application']) ? value['application'] : null;
  const channel = otp === null ? null : otp['channel'];

  return {
    step: isStep(value['step']) ? value['step'] : 'vehicle',
    vehicle: {
      type: isVehicle(vehicle['type']) ? vehicle['type'] : null,
      number: str(vehicle, 'number'),
      verified: bool(vehicle, 'verified'),
    },
    details: {
      name: str(details, 'name'),
      phone: str(details, 'phone'),
      email: str(details, 'email'),
      aadhaarMasked: str(details, 'aadhaarMasked'),
      panMasked: str(details, 'panMasked'),
      drivingLicenceMasked: str(details, 'drivingLicenceMasked'),
      verified: bool(details, 'verified'),
    },
    otp:
      otp !== null && (channel === 'sms' || channel === 'email')
        ? { channel, sentTo: str(otp, 'sentTo') ?? '' }
        : null,
    application:
      app === null
        ? null
        : {
            partnerId: str(app, 'partnerId') ?? '',
            status: str(app, 'status') ?? 'pending',
            kycStatus: str(app, 'kycStatus') ?? 'submitted',
            kycRejectedReason: str(app, 'kycRejectedReason'),
            submittedAt: str(app, 'submittedAt'),
            activeBy: str(app, 'activeBy'),
            activatedAt: str(app, 'activatedAt'),
            canSwitchToDelivery: bool(app, 'canSwitchToDelivery'),
          },
  };
}

export interface OtpSent {
  channel: OtpChannel;
  sentTo: string;
  expiresInSec: number;
  resendInSec: number;
  devOtp: string | null;
}

export function readOtpSent(value: unknown): OtpSent | null {
  if (!isDict(value)) return null;
  const channel = value['channel'];
  if (channel !== 'sms' && channel !== 'email') return null;
  return {
    channel,
    sentTo: str(value, 'sentTo') ?? '',
    expiresInSec: num(value, 'expiresInSec') ?? 300,
    resendInSec: num(value, 'resendInSec') ?? 60,
    devOtp: str(value, 'devOtp'),
  };
}

/* ═══════════════════════════════ formatting ════════════════════════════ */

/** "98••••••10" — the same mask the API uses, so the two always agree. */
export function maskPhone(phone: string): string {
  if (phone.length < 5) return phone;
  return `${phone.slice(0, 2)}${'•'.repeat(Math.max(1, phone.length - 4))}${phone.slice(-2)}`;
}

/** "ra•••@gmail.com". */
export function maskEmail(email: string): string {
  const [local = '', domain = ''] = email.split('@');
  return `${local.slice(0, 2)}${'•'.repeat(Math.max(1, local.length - 2))}@${domain}`;
}

/** "AB12" for an empty name, never "" — the avatar always has something. */
export function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'ME';
  const first = parts[0]?.[0] ?? '';
  const last = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? '') : '';
  return (first + last).toUpperCase() || 'ME';
}

/** Typed as 4-4-4 while the digits arrive: "2345 6789 0124". */
export function formatAadhaarInput(raw: string): string {
  const digits = raw.replace(/\D/g, '').slice(0, 12);
  return digits.replace(/(\d{4})(?=\d)/g, '$1 ');
}

export function normalisePhone(raw: string): string {
  return raw.replace(/[\s-]/g, '').replace(/^\+91/, '');
}

/** What the API stores: no spaces or dashes, upper case. */
export function normalisePlate(raw: string): string {
  return raw.replace(/[\s-]+/g, '').toUpperCase();
}

/* ═══════════════════════════════ validation ════════════════════════════ */
/* Mirrors `OnboardingDetailsDto` so most mistakes are caught before a round
   trip. The API checks every one of these again — this is UX, not a gate. */

const VERHOEFF_D = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 2, 3, 4, 0, 6, 7, 8, 9, 5],
  [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
  [3, 4, 0, 1, 2, 8, 9, 5, 6, 7],
  [4, 0, 1, 2, 3, 9, 5, 6, 7, 8],
  [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
  [6, 5, 9, 8, 7, 1, 0, 4, 3, 2],
  [7, 6, 5, 9, 8, 2, 1, 0, 4, 3],
  [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
  [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
] as const;

const VERHOEFF_P = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 5, 7, 6, 2, 8, 3, 0, 9, 4],
  [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
  [8, 9, 1, 6, 0, 4, 3, 5, 2, 7],
  [9, 4, 5, 3, 1, 2, 6, 8, 7, 0],
  [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
  [2, 7, 9, 3, 8, 0, 6, 4, 1, 5],
  [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
] as const;

/** The Aadhaar checksum. Catches a single mistyped or swapped digit. */
function verhoeffValid(digits: string): boolean {
  let c = 0;
  const reversed = digits.split('').reverse();
  for (let i = 0; i < reversed.length; i += 1) {
    const d = Number(reversed[i]);
    const p = VERHOEFF_P[i % 8]?.[d] ?? 0;
    c = VERHOEFF_D[c]?.[p] ?? 0;
  }
  return c === 0;
}

export interface DetailsDraft {
  name: string;
  phone: string;
  email: string;
  aadhaar: string;
  pan: string;
  licence: string;
}

export type DetailsErrors = Partial<Record<keyof DetailsDraft, string>>;

export function validateDetails(draft: DetailsDraft): DetailsErrors {
  const errors: DetailsErrors = {};
  const name = draft.name.trim();
  if (name.length < 2 || name.length > 80) {
    errors.name = 'Your full name, as on your Aadhaar card.';
  } else if (!/^[\p{L} .'-]+$/u.test(name)) {
    errors.name = 'Letters, spaces, dots and hyphens only.';
  }

  if (!/^[6-9]\d{9}$/.test(normalisePhone(draft.phone))) {
    errors.phone = 'Enter a 10-digit Indian mobile number.';
  }

  const email = draft.email.trim();
  if (email !== '' && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
    errors.email = 'That email address does not look right — or leave it blank.';
  }

  const aadhaar = draft.aadhaar.replace(/\s/g, '');
  if (!/^\d{12}$/.test(aadhaar)) {
    errors.aadhaar = 'Aadhaar is 12 digits.';
  } else if (!/^[2-9]/.test(aadhaar) || !verhoeffValid(aadhaar)) {
    errors.aadhaar = 'That is not a valid Aadhaar number. Check the 12 digits on your card.';
  }

  const pan = normalisePlate(draft.pan);
  if (!/^[A-Z]{3}P[A-Z][0-9]{4}[A-Z]$/.test(pan)) {
    errors.pan = 'An individual PAN looks like ABCPE1234F — the 4th letter is P.';
  }

  const licence = normalisePlate(draft.licence);
  if (!/^[A-Z]{2}[0-9A-Z]{6,18}$/.test(licence)) {
    errors.licence = 'Starts with your state code, like MH1220190012345.';
  }
  return errors;
}

/** The API's property names, mapped onto the form's. */
export const DETAILS_FIELD: Record<string, keyof DetailsDraft> = {
  name: 'name',
  phone: 'phone',
  email: 'email',
  aadhaarNumber: 'aadhaar',
  panNumber: 'pan',
  drivingLicenceNumber: 'licence',
};
