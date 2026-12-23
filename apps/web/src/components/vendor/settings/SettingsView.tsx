'use client';

/**
 * Store settings — the screen a vendor touches twice a year, which is exactly
 * why it has to be forgiving.
 *
 * ── ★ THREE ENDPOINTS, NOT ONE ──────────────────────────────────────────────
 * The profile, the opening hours and the holiday pause are separate writes,
 * because the API keeps them separate:
 *
 *     PUT /vendor/profile        → UpdateStoreProfileDto
 *     PUT /vendor/store/hours    → UpdateStoreHoursDto  ({ hours, closingBufferMins? })
 *     PUT /vendor/store/vacation → UpdateStoreVacationDto ({ active, until?, note? })
 *
 * `UpdateStoreProfileDto` does NOT accept `openingHours`, `closingBufferMins`
 * or `vacation`, and with `forbidNonWhitelisted: true` sending one is a 400
 * that rejects the WHOLE save. The profile reply carries all three read-only.
 *
 * Hours are a full REPLACEMENT, not a merge: partial hour updates are how a
 * store ends up advertising two overlapping Tuesday windows. The closing
 * buffer rides along on the same call only when it changed.
 *
 * ── ★ ONLY WHAT CHANGED IS SENT ─────────────────────────────────────────────
 * The profile body is built from the diff, field by field. Two shapes on the
 * wire matter here:
 *
 *   · `address` is a REPLACEMENT on the server — every line, the extras
 *     (unit, building, landmark) included, is rewritten from the body. So when
 *     any address field changes the whole address goes, and a blank extra is
 *     sent as `null`.
 *   · `contact` is a MERGE — a key left out keeps its value, `null` clears it.
 *     So only the changed keys go.
 *
 * Nullable text (tagline, category, GSTIN, FSSAI, contact) is sent as `null`
 * when emptied: the validators take 1+ characters or null, and an empty string
 * is a 400.
 *
 * ── ★ DIRTY-STATE TRACKING ──────────────────────────────────────────────────
 * Nothing saves as you type. The form holds a draft, compares it field by field
 * with what the server returned, and a save/discard dock appears only once
 * something genuinely differs — naming the fields, so "3 changes" can be
 * checked before it is committed.
 *
 * Two reasons this is not auto-save:
 *   1. A half-typed pincode is a valid string and an invalid pincode. Saving on
 *      every keystroke means the shop is briefly unreachable at "16002".
 *   2. Opening hours and a delivery radius are the sort of thing a person
 *      fiddles with to see what it looks like. There has to be a way back, and
 *      "Discard" is it.
 *
 * `beforeunload` is wired to the same dirty flag, so closing the tab mid-edit
 * asks first.
 *
 * The holiday pause is NOT part of the draft. It is an action — it closes the
 * shop the moment it is set — and it is locked while the draft is dirty,
 * because its reply re-seeds the form and would throw the unsaved edits away.
 *
 * ── WHAT IS READ-ONLY, AND WHY IT IS SHOWN ANYWAY ───────────────────────────
 * Commission and approval status are set by the platform, not the shop. They
 * are on screen because a vendor who cannot see their commission rate cannot
 * check their own payouts — but they are plainly marked as not editable here
 * rather than being omitted and quietly wondered about.
 *
 * The store's rating is shown as a number and nothing else. The API sends
 * `rating`; it does not send a vote count, and printing one would be inventing
 * it.
 *
 * ── DELIVERY AND HANDOVER ───────────────────────────────────────────────────
 * Three profile fields that shape what happens after the bag is packed:
 *
 *   · `freeDeliveryThresholdPaise` — this store's own free-delivery line. An
 *     empty box is `null`, which means "use the platform's", not ₹0: a ₹0
 *     threshold would make every order ship free.
 *   · `dispatchMode` — who gets offered the order. `own_riders_only` with no
 *     active store rider means the order waits, so the screen says so.
 *   · `requirePickupOtp` — the rider cannot mark an order picked up until the
 *     counter has typed the rider's 4-digit code on the order screen.
 *
 * ── LOGO AND COVER PHOTO ────────────────────────────────────────────────────
 * Uploaded the moment a file is picked (`StoreMediaPicker`), but only the
 * resulting URL goes into the draft — so the pictures save, discard and show
 * up in the dirty bar exactly like every other field. `null` removes one.
 */

import { useEffect, useMemo, useState } from 'react';
import { APP_NAME } from '@/config/brand';
import { useVendorMutation, useVendorQuery } from '@/hooks';
import { istDay } from '@/lib/vendor/floor';
import type {
  DispatchMode,
  OpeningHour,
  VendorContact,
  VendorHoursUpdate,
  VendorProfile,
  VendorProfileUpdate,
  VendorVacationUpdate,
} from '@/lib/vendor/types';
import { formatDate } from '../format';
import { ConfirmDialog } from '../overlay';
import { VenPage, VenSection } from '../Page';
import {
  Btn,
  EndpointError,
  Field,
  Money,
  OptionalRupeeInput,
  Pill,
  RupeeInput,
  SkelChart,
  WriteFailure,
} from '../primitives';
import { StoreMediaPicker } from './StoreMediaPicker';
import { phoneDigits } from '@/lib/phone';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const TAGLINE_MAX = 150;

/** Suggestions only — the field is free text (2–60 characters). */
const CATEGORY_SUGGESTIONS = [
  'Grocery',
  'Fruits & vegetables',
  'Dairy & bakery',
  'Meat & fish',
  'Pharmacy',
  'General store',
  'Sweets & snacks',
];

/** `UpdateStoreProfileDto.freeDeliveryThresholdPaise` caps at ₹1,00,000. */
const THRESHOLD_MAX_PAISE = 10_000_000;

const DISPATCH_OPTIONS: ReadonlyArray<{ value: DispatchMode; label: string; hint: string }> = [
  {
    value: 'mixed',
    label: 'Own riders + platform pool',
    hint: 'Your riders are offered the order first; the platform pool picks up what they cannot.',
  },
  {
    value: 'own_riders_only',
    label: 'Only my riders',
    hint: 'Orders go to your own riders and nobody else.',
  },
  {
    value: 'platform_only',
    label: 'Only platform riders',
    hint: 'Your own riders are never offered an order from this store.',
  },
];

/** The same pattern `UpdateStoreProfileDto` checks, after upper-casing. */
const GSTIN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const TEN_DIGITS = /^\d{10}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type ContactKey = keyof VendorContact;

/** Exactly the editable slice of the profile, with hours alongside it. */
interface Draft {
  storeName: string;
  tagline: string;
  description: string;
  primaryCategory: string;
  gstin: string;
  fssaiLicense: string;
  /** https URL from the media presign, or `null` for none. */
  logoUrl: string | null;
  bannerUrl: string | null;
  contact: Record<ContactKey, string>;
  address: {
    line1: string;
    line2: string;
    unit: string;
    building: string;
    landmark: string;
    city: string;
    state: string;
    pincode: string;
  };
  location: { lat: number; lng: number };
  serviceRadiusKm: number;
  codEnabled: boolean;
  codMaxAmount: number;
  autoAcceptOrders: boolean;
  /** INTEGER PAISE; `null` = the platform default applies. */
  freeDeliveryThresholdPaise: number | null;
  dispatchMode: DispatchMode;
  requirePickupOtp: boolean;
  /** Written through `PUT /vendor/store/hours`, never through the profile. */
  openingHours: OpeningHour[];
  /** Same endpoint as the hours. */
  closingBufferMins: number;
}

function toDraft(profile: VendorProfile): Draft {
  return {
    storeName: profile.storeName,
    // Nullable on the wire, strings in a controlled input — React logs a
    // warning and drops the caret the moment a value goes from null to text.
    tagline: profile.tagline ?? '',
    description: profile.description ?? '',
    primaryCategory: profile.primaryCategory ?? '',
    gstin: profile.gstin ?? '',
    fssaiLicense: profile.fssaiLicense ?? '',
    logoUrl: profile.logoUrl ?? null,
    bannerUrl: profile.bannerUrl ?? null,
    contact: {
      ownerName: profile.contact.ownerName ?? '',
      phone: profile.contact.phone ?? '',
      email: profile.contact.email ?? '',
      whatsapp: profile.contact.whatsapp ?? '',
    },
    address: {
      line1: profile.address.line1,
      line2: profile.address.line2 ?? '',
      unit: profile.address.unit ?? '',
      building: profile.address.building ?? '',
      landmark: profile.address.landmark ?? '',
      city: profile.address.city,
      state: profile.address.state,
      pincode: profile.address.pincode,
    },
    location: { lat: profile.location.lat, lng: profile.location.lng },
    serviceRadiusKm: profile.serviceRadiusKm,
    codEnabled: profile.codEnabled,
    codMaxAmount: profile.codMaxAmount,
    autoAcceptOrders: profile.autoAcceptOrders,
    freeDeliveryThresholdPaise: profile.freeDeliveryThresholdPaise ?? null,
    dispatchMode: profile.dispatchMode ?? 'mixed',
    requirePickupOtp: profile.requirePickupOtp ?? false,
    openingHours: profile.openingHours.map((hour) => ({ ...hour })),
    closingBufferMins: profile.closingBufferMins,
  };
}

const CONTACT_LABEL: Record<ContactKey, string> = {
  ownerName: 'owner name',
  phone: 'business phone',
  email: 'business email',
  whatsapp: 'WhatsApp number',
};

const CONTACT_KEYS: readonly ContactKey[] = ['ownerName', 'phone', 'email', 'whatsapp'];

/** The list of what actually differs — so the dock can name it, not just count it. */
function diffOf(draft: Draft, original: Draft): string[] {
  const changed: string[] = [];
  if (draft.storeName !== original.storeName) changed.push('store name');
  if (draft.tagline !== original.tagline) changed.push('tagline');
  if (draft.description !== original.description) changed.push('description');
  if (draft.primaryCategory !== original.primaryCategory) changed.push('category');
  if (draft.gstin !== original.gstin) changed.push('GSTIN');
  if (draft.fssaiLicense !== original.fssaiLicense) changed.push('FSSAI licence');
  if (draft.logoUrl !== original.logoUrl) changed.push('store logo');
  if (draft.bannerUrl !== original.bannerUrl) changed.push('cover photo');
  for (const key of CONTACT_KEYS) {
    if (draft.contact[key] !== original.contact[key]) changed.push(CONTACT_LABEL[key]);
  }
  if (JSON.stringify(draft.address) !== JSON.stringify(original.address)) changed.push('address');
  if (
    draft.location.lat !== original.location.lat ||
    draft.location.lng !== original.location.lng
  ) {
    changed.push('map position');
  }
  if (draft.serviceRadiusKm !== original.serviceRadiusKm) changed.push('delivery radius');
  if (draft.codEnabled !== original.codEnabled) changed.push('cash on delivery');
  if (draft.codMaxAmount !== original.codMaxAmount) changed.push('COD cap');
  if (draft.autoAcceptOrders !== original.autoAcceptOrders) changed.push('auto-accept');
  if (draft.freeDeliveryThresholdPaise !== original.freeDeliveryThresholdPaise) {
    changed.push('free-delivery threshold');
  }
  if (draft.dispatchMode !== original.dispatchMode) changed.push('rider dispatch');
  if (draft.requirePickupOtp !== original.requirePickupOtp) changed.push('pickup code');
  if (JSON.stringify(draft.openingHours) !== JSON.stringify(original.openingHours)) {
    changed.push('opening hours');
  }
  if (draft.closingBufferMins !== original.closingBufferMins) changed.push('closing buffer');
  return changed;
}

const HOURS_CHANGES = new Set(['opening hours', 'closing buffer']);

/** Trimmed text, or `null` for a blank — the validators refuse `''`. */
const orNull = (value: string): string | null => {
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
};

/** Only the profile fields that changed. Hours and the pause go elsewhere. */
function toProfileBody(draft: Draft, original: Draft): VendorProfileUpdate {
  const body: VendorProfileUpdate = {};
  if (draft.storeName !== original.storeName) body.storeName = draft.storeName.trim();
  if (draft.tagline !== original.tagline) body.tagline = orNull(draft.tagline);
  // `description` is `/^.{0,1000}$/s` and NOT nullable — an empty string is
  // the legal way to clear it.
  if (draft.description !== original.description) body.description = draft.description;
  if (draft.primaryCategory !== original.primaryCategory) {
    body.primaryCategory = orNull(draft.primaryCategory);
  }
  if (draft.gstin !== original.gstin) {
    const gstin = orNull(draft.gstin);
    body.gstin = gstin === null ? null : gstin.toUpperCase();
  }
  if (draft.fssaiLicense !== original.fssaiLicense) body.fssaiLicense = orNull(draft.fssaiLicense);
  // `null` takes the picture off the shop.
  if (draft.logoUrl !== original.logoUrl) body.logoUrl = draft.logoUrl;
  if (draft.bannerUrl !== original.bannerUrl) body.bannerUrl = draft.bannerUrl;

  // A merge on the server: send only the keys that moved.
  const contact: Partial<VendorContact> = {};
  for (const key of CONTACT_KEYS) {
    if (draft.contact[key] !== original.contact[key]) contact[key] = orNull(draft.contact[key]);
  }
  if (Object.keys(contact).length > 0) body.contact = contact;

  // A replacement on the server: send every line or lose the ones left out.
  if (JSON.stringify(draft.address) !== JSON.stringify(original.address)) {
    body.address = {
      line1: draft.address.line1.trim(),
      // `line2` is optional and not nullable; omitted rather than sent blank.
      ...(draft.address.line2.trim() === '' ? {} : { line2: draft.address.line2.trim() }),
      city: draft.address.city.trim(),
      state: draft.address.state.trim(),
      pincode: draft.address.pincode.trim(),
      unit: orNull(draft.address.unit),
      building: orNull(draft.address.building),
      landmark: orNull(draft.address.landmark),
    };
  }

  if (
    draft.location.lat !== original.location.lat ||
    draft.location.lng !== original.location.lng
  ) {
    body.location = draft.location;
  }
  // `serviceRadiusKm` is @IsInt() with min 1 and max 25. A 4.5 km radius is
  // a 400, so the control below steps in whole kilometres.
  if (draft.serviceRadiusKm !== original.serviceRadiusKm) {
    body.serviceRadiusKm = Math.min(25, Math.max(1, Math.round(draft.serviceRadiusKm)));
  }
  if (draft.codEnabled !== original.codEnabled) body.codEnabled = draft.codEnabled;
  if (draft.codMaxAmount !== original.codMaxAmount) body.codMaxAmount = draft.codMaxAmount;
  if (draft.autoAcceptOrders !== original.autoAcceptOrders) {
    body.autoAcceptOrders = draft.autoAcceptOrders;
  }
  // `null` is the legal way back to the platform default.
  if (draft.freeDeliveryThresholdPaise !== original.freeDeliveryThresholdPaise) {
    body.freeDeliveryThresholdPaise = draft.freeDeliveryThresholdPaise;
  }
  if (draft.dispatchMode !== original.dispatchMode) body.dispatchMode = draft.dispatchMode;
  if (draft.requirePickupOtp !== original.requirePickupOtp) {
    body.requirePickupOtp = draft.requirePickupOtp;
  }
  return body;
}

export function SettingsView() {
  const profile = useVendorQuery<VendorProfile>('/vendor/profile');
  const saveProfile = useVendorMutation<VendorProfileUpdate, VendorProfile>(
    '/vendor/profile',
    'PUT',
  );
  const saveHours = useVendorMutation<VendorHoursUpdate, VendorProfile>(
    '/vendor/store/hours',
    'PUT',
  );
  const saveVacation = useVendorMutation<VendorVacationUpdate, VendorProfile>(
    '/vendor/store/vacation',
    'PUT',
  );

  const [draft, setDraft] = useState<Draft | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [pause, setPause] = useState<{ until: string; note: string } | null>(null);
  const [confirmResume, setConfirmResume] = useState(false);

  const original = useMemo(() => (profile.data ? toDraft(profile.data) : null), [profile.data]);

  // Seed once per server payload. Re-seeding on every render would throw away
  // whatever the vendor is in the middle of typing on each refetch.
  useEffect(() => {
    if (original) setDraft(original);
  }, [original]);

  const changes = draft && original ? diffOf(draft, original) : [];
  const dirty = changes.length > 0;

  /* ---- the browser's own guard ---- */
  useEffect(() => {
    if (!dirty) return;
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      // Chrome ignores custom strings, but assigning returnValue is still what
      // triggers the native prompt.
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [dirty]);

  if (profile.error && !profile.data) {
    return (
      <VenPage title="Store settings" description="Your shop's profile could not be loaded.">
        <EndpointError
          path="/vendor/profile"
          message={profile.error.friendlyMessage}
          status={profile.error.status}
          onRetry={profile.refetch}
        />
      </VenPage>
    );
  }

  if (!draft || !profile.data || !original) {
    return (
      <VenPage title="Store settings" description="Loading your shop's profile…">
        <div aria-busy="true">
          <SkelChart />
        </div>
      </VenPage>
    );
  }

  const server = profile.data;
  const saving = saveProfile.loading || saveHours.loading;

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft({ ...draft, [key]: value });

  const setAddress = (patch: Partial<Draft['address']>) =>
    setDraft({ ...draft, address: { ...draft.address, ...patch } });

  const setContact = (key: ContactKey, value: string) =>
    setDraft({ ...draft, contact: { ...draft.contact, [key]: value } });

  const setHour = (index: number, patch: Partial<OpeningHour>) => {
    setDraft({
      ...draft,
      openingHours: draft.openingHours.map((hour, i) =>
        i === index ? { ...hour, ...patch } : hour,
      ),
    });
  };

  /** A day with no row is a day the shop does not open. There is no flag. */
  const removeDay = (index: number) => {
    setDraft({
      ...draft,
      openingHours: draft.openingHours.filter((_, i) => i !== index),
    });
  };

  const addDay = (day: number) => {
    setDraft({
      ...draft,
      openingHours: [...draft.openingHours, { day, open: '09:00', close: '21:00' }].sort(
        (a, b) => a.day - b.day,
      ),
    });
  };

  const missingDays = DAYS.map((_, day) => day).filter(
    (day) => !draft.openingHours.some((hour) => hour.day === day),
  );

  /**
   * Save the two halves independently, hours last.
   *
   * Only what actually changed is sent. If the hours failed and the profile
   * succeeded the screen says so rather than claiming a clean save — a
   * settings page that reports success over a half-applied write is how a shop
   * ends up open at hours it never set.
   */
  const onSave = async () => {
    setFailure(null);
    const profileChanged = changes.some((change) => !HOURS_CHANGES.has(change));
    const hoursChanged = changes.some((change) => HOURS_CHANGES.has(change));

    if (profileChanged) {
      const result = await saveProfile.mutate(toProfileBody(draft, original), {
        invalidate: ['/vendor/profile', '/vendor/dashboard'],
        onError: (error) => setFailure(error.friendlyMessage),
      });
      if (result === null) return;
    }

    if (hoursChanged) {
      await saveHours.mutate(
        {
          hours: draft.openingHours,
          ...(draft.closingBufferMins !== original.closingBufferMins
            ? { closingBufferMins: draft.closingBufferMins }
            : {}),
        },
        {
          invalidate: ['/vendor/profile', '/vendor/dashboard'],
          onError: (error) =>
            setFailure(
              profileChanged
                ? `The profile saved, but the opening hours did not: ${error.friendlyMessage}`
                : error.friendlyMessage,
            ),
        },
      );
    }
  };

  const startPause = () => {
    if (!pause) return;
    setFailure(null);
    void saveVacation.mutate(
      {
        active: true,
        ...(pause.until ? { until: pause.until } : {}),
        ...(pause.note.trim() ? { note: pause.note.trim() } : {}),
      },
      {
        invalidate: ['/vendor/profile', '/vendor/dashboard'],
        onSuccess: () => setPause(null),
        onError: (error) => setFailure(error.friendlyMessage),
      },
    );
  };

  const endPause = () => {
    setFailure(null);
    void saveVacation.mutate(
      { active: false },
      {
        invalidate: ['/vendor/profile', '/vendor/dashboard'],
        onSuccess: () => setConfirmResume(false),
        onError: (error) => {
          setConfirmResume(false);
          setFailure(error.friendlyMessage);
        },
      },
    );
  };

  /* ---- client-side checks, mirroring the DTO ---- */
  const trimmed = (value: string) => value.trim();
  const pincodeValid = /^\d{6}$/.test(draft.address.pincode);
  const latValid = draft.location.lat >= -90 && draft.location.lat <= 90;
  const lngValid = draft.location.lng >= -180 && draft.location.lng <= 180;
  const categoryValid =
    trimmed(draft.primaryCategory) === '' || trimmed(draft.primaryCategory).length >= 2;
  const gstinValid =
    trimmed(draft.gstin) === '' || GSTIN.test(trimmed(draft.gstin).toUpperCase());
  const fssaiValid = trimmed(draft.fssaiLicense) === '' || /^\d{14}$/.test(trimmed(draft.fssaiLicense));
  const ownerValid =
    trimmed(draft.contact.ownerName) === '' || trimmed(draft.contact.ownerName).length >= 2;
  const phoneValid = trimmed(draft.contact.phone) === '' || TEN_DIGITS.test(trimmed(draft.contact.phone));
  const whatsappValid =
    trimmed(draft.contact.whatsapp) === '' || TEN_DIGITS.test(trimmed(draft.contact.whatsapp));
  const emailValid = trimmed(draft.contact.email) === '' || EMAIL.test(trimmed(draft.contact.email));
  const thresholdValid =
    draft.freeDeliveryThresholdPaise === null ||
    (draft.freeDeliveryThresholdPaise >= 0 &&
      draft.freeDeliveryThresholdPaise <= THRESHOLD_MAX_PAISE);
  const bufferValid =
    Number.isInteger(draft.closingBufferMins) &&
    draft.closingBufferMins >= 0 &&
    draft.closingBufferMins <= 120;

  const canSave =
    pincodeValid &&
    latValid &&
    lngValid &&
    draft.storeName.trim().length >= 2 &&
    draft.tagline.length <= TAGLINE_MAX &&
    categoryValid &&
    gstinValid &&
    fssaiValid &&
    ownerValid &&
    phoneValid &&
    whatsappValid &&
    emailValid &&
    thresholdValid &&
    bufferValid;

  const vacation = server.vacation;

  return (
    <VenPage
      title="Store settings"
      description="Profile, where you are, when you open, and how you take money."
      isFixture={profile.isFixture}
      fixturePaths={profile.isFixture ? ['/vendor/profile'] : undefined}
    >
      {failure ? <WriteFailure message={failure} /> : null}

      <div className="ven-cols-2">
        <div className="ven-stack">
          {/* ------------------------------------------ profile ---- */}
          <VenSection title="Profile" description="What customers see at the top of your shop.">
            <div className="ven-form">
              <div className="ven-media-row">
                <StoreMediaPicker
                  kind="logo"
                  value={draft.logoUrl}
                  saved={original.logoUrl}
                  onChange={(url) => set('logoUrl', url)}
                />
                <StoreMediaPicker
                  kind="banner"
                  value={draft.bannerUrl}
                  saved={original.bannerUrl}
                  onChange={(url) => set('bannerUrl', url)}
                />
              </div>

              <Field
                label="Store name"
                error={draft.storeName.trim().length < 2 ? 'At least two characters.' : undefined}
              >
                {(id) => (
                  <input
                    id={id}
                    className="ven-input"
                    value={draft.storeName}
                    onChange={(event) => set('storeName', event.target.value)}
                    maxLength={120}
                  />
                )}
              </Field>

              <Field
                label="Tagline"
                hint={`One line under your name. ${draft.tagline.length}/${TAGLINE_MAX}`}
              >
                {(id) => (
                  <input
                    id={id}
                    className="ven-input"
                    value={draft.tagline}
                    placeholder="Fresh from the mandi every morning"
                    onChange={(event) => set('tagline', event.target.value)}
                    maxLength={TAGLINE_MAX}
                  />
                )}
              </Field>

              <Field
                label="Description"
                hint="One or two lines. This is the first thing a new customer reads about you."
              >
                {(id) => (
                  <textarea
                    id={id}
                    className="ven-textarea"
                    value={draft.description}
                    onChange={(event) => set('description', event.target.value)}
                    maxLength={1000}
                  />
                )}
              </Field>

              <Field
                label="Primary category"
                hint="What you mostly sell. Pick a suggestion or type your own."
                error={categoryValid ? undefined : 'At least two characters, or leave it empty.'}
              >
                {(id) => (
                  <>
                    <input
                      id={id}
                      className="ven-input"
                      list={`${id}-options`}
                      value={draft.primaryCategory}
                      onChange={(event) => set('primaryCategory', event.target.value)}
                      maxLength={60}
                    />
                    <datalist id={`${id}-options`}>
                      {CATEGORY_SUGGESTIONS.map((option) => (
                        <option key={option} value={option} />
                      ))}
                    </datalist>
                  </>
                )}
              </Field>
            </div>
          </VenSection>

          {/* ------------------------------------------ contact ---- */}
          <VenSection
            title="Contact"
            description="How customers, riders and support reach the shop. Your sign-in phone is separate and is not changed here."
          >
            <div className="ven-form">
              <Field
                label="Owner name"
                error={ownerValid ? undefined : 'At least two characters, or leave it empty.'}
              >
                {(id) => (
                  <input
                    id={id}
                    className="ven-input"
                    value={draft.contact.ownerName}
                    onChange={(event) => setContact('ownerName', event.target.value)}
                    maxLength={80}
                  />
                )}
              </Field>
              <div className="ven-form__row">
                <Field
                  label="Business phone"
                  error={phoneValid ? undefined : 'Ten digits, no spaces and no country code.'}
                >
                  {(id) => (
                    <input
                      id={id}
                      className="ven-input"
                      data-num="true"
                      type="tel"
                      inputMode="numeric"
                      value={draft.contact.phone}
                      onChange={(event) => setContact('phone', phoneDigits(event.target.value))}
                      maxLength={10}
                    />
                  )}
                </Field>
                <Field
                  label="WhatsApp number"
                  hint="Optional — for order updates."
                  error={whatsappValid ? undefined : 'Ten digits, no spaces and no country code.'}
                >
                  {(id) => (
                    <input
                      id={id}
                      className="ven-input"
                      data-num="true"
                      type="tel"
                      inputMode="numeric"
                      value={draft.contact.whatsapp}
                      onChange={(event) => setContact('whatsapp', phoneDigits(event.target.value))}
                      maxLength={10}
                    />
                  )}
                </Field>
              </div>
              <Field
                label="Business email"
                error={emailValid ? undefined : 'That does not look like an email address.'}
              >
                {(id) => (
                  <input
                    id={id}
                    className="ven-input"
                    type="email"
                    value={draft.contact.email}
                    onChange={(event) => setContact('email', event.target.value)}
                    maxLength={160}
                  />
                )}
              </Field>
            </div>
          </VenSection>

          {/* ------------------------------------------ address ---- */}
          <VenSection
            title="Address and map position"
            description="The address is for the rider to read. The coordinates are what the app actually searches on."
          >
            <div className="ven-form">
              <div className="ven-form__row">
                <Field label="Shop / unit" hint="Optional, e.g. “Shop 4, Ground floor”.">
                  {(id) => (
                    <input
                      id={id}
                      className="ven-input"
                      value={draft.address.unit}
                      onChange={(event) => setAddress({ unit: event.target.value })}
                      maxLength={120}
                    />
                  )}
                </Field>
                <Field label="Building / market" hint="Optional.">
                  {(id) => (
                    <input
                      id={id}
                      className="ven-input"
                      value={draft.address.building}
                      onChange={(event) => setAddress({ building: event.target.value })}
                      maxLength={120}
                    />
                  )}
                </Field>
              </div>

              <Field label="Address line 1">
                {(id) => (
                  <input
                    id={id}
                    className="ven-input"
                    value={draft.address.line1}
                    onChange={(event) => setAddress({ line1: event.target.value })}
                    maxLength={160}
                  />
                )}
              </Field>

              <Field label="Address line 2" hint="Optional.">
                {(id) => (
                  <input
                    id={id}
                    className="ven-input"
                    value={draft.address.line2}
                    onChange={(event) => setAddress({ line2: event.target.value })}
                    maxLength={160}
                  />
                )}
              </Field>

              <Field label="Landmark" hint="Optional — what a rider looks for, e.g. “Opposite the bus depot”.">
                {(id) => (
                  <input
                    id={id}
                    className="ven-input"
                    value={draft.address.landmark}
                    onChange={(event) => setAddress({ landmark: event.target.value })}
                    maxLength={120}
                  />
                )}
              </Field>

              <div className="ven-form__row">
                <Field label="City">
                  {(id) => (
                    <input
                      id={id}
                      className="ven-input"
                      value={draft.address.city}
                      onChange={(event) => setAddress({ city: event.target.value })}
                      maxLength={80}
                    />
                  )}
                </Field>
                <Field label="State">
                  {(id) => (
                    <input
                      id={id}
                      className="ven-input"
                      value={draft.address.state}
                      onChange={(event) => setAddress({ state: event.target.value })}
                      maxLength={80}
                    />
                  )}
                </Field>
                <Field label="Pincode" error={pincodeValid ? undefined : 'Six digits, no spaces.'}>
                  {(id) => (
                    <input
                      id={id}
                      className="ven-input"
                      data-num="true"
                      inputMode="numeric"
                      value={draft.address.pincode}
                      onChange={(event) => setAddress({ pincode: event.target.value })}
                      maxLength={6}
                    />
                  )}
                </Field>
              </div>

              <div className="ven-form__row">
                <Field label="Latitude" hint="−90 to 90" error={latValid ? undefined : 'Out of range.'}>
                  {(id) => (
                    <input
                      id={id}
                      className="ven-input"
                      data-num="true"
                      type="number"
                      step="0.000001"
                      value={draft.location.lat}
                      onChange={(event) =>
                        set('location', {
                          ...draft.location,
                          lat: Number(event.target.value),
                        })
                      }
                    />
                  )}
                </Field>
                <Field
                  label="Longitude"
                  hint="−180 to 180"
                  error={lngValid ? undefined : 'Out of range.'}
                >
                  {(id) => (
                    <input
                      id={id}
                      className="ven-input"
                      data-num="true"
                      type="number"
                      step="0.000001"
                      value={draft.location.lng}
                      onChange={(event) =>
                        set('location', {
                          ...draft.location,
                          lng: Number(event.target.value),
                        })
                      }
                    />
                  )}
                </Field>
                <Field
                  label="Delivery radius (km)"
                  hint="Whole kilometres, 1 to 25. Customers beyond this never see your shop."
                >
                  {(id) => (
                    <input
                      id={id}
                      className="ven-input"
                      data-num="true"
                      type="number"
                      min={1}
                      max={25}
                      step="1"
                      value={draft.serviceRadiusKm}
                      onChange={(event) =>
                        set(
                          'serviceRadiusKm',
                          Math.min(25, Math.max(1, Math.round(Number(event.target.value) || 1))),
                        )
                      }
                    />
                  )}
                </Field>
              </div>

              <p className="ven-note">
                The API takes and returns plain <code>{'{ lat, lng }'}</code> and converts to
                GeoJSON at its own boundary. The two boxes above are labelled the human way round
                and travel that way too — there is no coordinate swap to get wrong here.
              </p>
            </div>
          </VenSection>

          {/* -------------------------------------------- hours ---- */}
          <VenSection
            title="Opening hours"
            description="Orders are only accepted inside these windows, on top of the open/closed switch in the top bar. A day with no row is a day you do not open."
          >
            <div className="ven-hours">
              {draft.openingHours.map((hour, index) => (
                <div className="ven-hours__row" key={`${hour.day}-${index}`} data-closed="false">
                  <span className="ven-hours__day">{DAYS[hour.day] ?? `Day ${hour.day}`}</span>
                  <input
                    className="ven-hourtime"
                    type="time"
                    value={hour.open}
                    onChange={(event) => setHour(index, { open: event.target.value })}
                    aria-label={`${DAYS[hour.day] ?? ''} opening time`}
                  />
                  <input
                    className="ven-hourtime"
                    type="time"
                    value={hour.close}
                    onChange={(event) => setHour(index, { close: event.target.value })}
                    aria-label={`${DAYS[hour.day] ?? ''} closing time`}
                  />
                  <Btn size="sm" variant="ghost" onClick={() => removeDay(index)}>
                    Closed all day
                  </Btn>
                </div>
              ))}

              {draft.openingHours.length === 0 ? (
                <p className="ven-note">
                  No opening hours set — your shop is treated as closed every day.
                </p>
              ) : null}

              {missingDays.length > 0 ? (
                <div className="ven-row">
                  {missingDays.map((day) => (
                    <Btn key={day} size="sm" onClick={() => addDay(day)}>
                      Open on {DAYS[day]}
                    </Btn>
                  ))}
                </div>
              ) : null}

              <Field
                label="Stop new orders before closing (minutes)"
                hint="0 to 120. With 30, a shop that closes at 21:00 takes its last order at 20:30 — time to pack it."
                error={bufferValid ? undefined : 'A whole number from 0 to 120.'}
              >
                {(id) => (
                  <input
                    id={id}
                    className="ven-input"
                    data-num="true"
                    type="number"
                    min={0}
                    max={120}
                    step="5"
                    value={draft.closingBufferMins}
                    onChange={(event) =>
                      set('closingBufferMins', Math.round(Number(event.target.value) || 0))
                    }
                  />
                )}
              </Field>
            </div>
          </VenSection>
        </div>

        {/* ---------------------------------------------- side ---- */}
        <div className="ven-stack">
          {/* ------------------------------------- holiday pause ---- */}
          <VenSection
            title="Holiday pause"
            description="Going away? A pause closes the shop at once and keeps it closed — the open switch stays locked until you end it here."
            panel
          >
            <div className="ven-panel--pad ven-form">
              {vacation.active ? (
                <>
                  <p className="ven-row">
                    <Pill tone="warn">Paused</Pill>
                    <span>
                      {vacation.until
                        ? `Back on ${formatDate(vacation.until, 'day')}`
                        : 'No return date set'}
                    </span>
                  </p>
                  {vacation.note ? <p className="ven-dim">“{vacation.note}”</p> : null}
                  <div className="ven-row">
                    <Btn
                      variant="primary"
                      disabled={dirty || saveVacation.loading}
                      title={dirty ? 'Save or discard your changes first.' : undefined}
                      onClick={() => setConfirmResume(true)}
                    >
                      End the pause
                    </Btn>
                  </div>
                </>
              ) : pause ? (
                <>
                  <Field
                    label="Back on (optional)"
                    hint="Shown to customers. The pause does not end by itself."
                  >
                    {(id) => (
                      <input
                        id={id}
                        className="ven-input"
                        type="date"
                        min={istDay()}
                        value={pause.until}
                        onChange={(event) => setPause({ ...pause, until: event.target.value })}
                      />
                    )}
                  </Field>
                  <Field label="Note (optional)" hint={`${pause.note.length}/200`}>
                    {(id) => (
                      <input
                        id={id}
                        className="ven-input"
                        value={pause.note}
                        placeholder="Closed for Diwali"
                        maxLength={200}
                        onChange={(event) => setPause({ ...pause, note: event.target.value })}
                      />
                    )}
                  </Field>
                  <div className="ven-row">
                    <Btn onClick={() => setPause(null)} disabled={saveVacation.loading}>
                      Cancel
                    </Btn>
                    <Btn variant="danger" onClick={startPause} disabled={saveVacation.loading}>
                      {saveVacation.loading ? 'Pausing…' : 'Pause and close now'}
                    </Btn>
                  </div>
                </>
              ) : (
                <>
                  <p className="ven-row">
                    <Pill tone="good">Not paused</Pill>
                    <span className="ven-dim">Taking orders as your hours allow.</span>
                  </p>
                  <div className="ven-row">
                    <Btn
                      disabled={dirty}
                      title={dirty ? 'Save or discard your changes first.' : undefined}
                      onClick={() => setPause({ until: '', note: '' })}
                    >
                      Start a holiday pause
                    </Btn>
                  </div>
                </>
              )}
            </div>
          </VenSection>

          <VenSection title="Taking orders" description="What happens the moment an order lands.">
            <div className="ven-form">
              <label className="ven-switch">
                <input
                  type="checkbox"
                  checked={draft.autoAcceptOrders}
                  onChange={(event) => set('autoAcceptOrders', event.target.checked)}
                />
                <span>
                  <strong>Auto-accept orders</strong>
                  <span className="ven-field__hint">
                    Each order is accepted for you once it is placed (cash) or paid (online). You
                    still pack it — this only skips the Accept tap.
                  </span>
                </span>
              </label>
            </div>
          </VenSection>

          <VenSection
            title="Delivery and handover"
            description="What a customer pays for delivery, who carries your orders, and how a bag leaves the counter."
          >
            <div className="ven-form">
              <Field
                label="Free delivery above (₹)"
                hint="Baskets at or above this ship free from your store. Leave it empty to use the platform's threshold."
                error={thresholdValid ? undefined : 'At most ₹1,00,000.'}
              >
                {(id) => (
                  <OptionalRupeeInput
                    id={id}
                    value={draft.freeDeliveryThresholdPaise}
                    onChange={(paise) => set('freeDeliveryThresholdPaise', paise)}
                    placeholder="Platform default"
                  />
                )}
              </Field>

              <Field
                label="Dispatch riders"
                hint={DISPATCH_OPTIONS.find((option) => option.value === draft.dispatchMode)?.hint}
              >
                {(id) => (
                  <select
                    id={id}
                    className="ven-select"
                    value={draft.dispatchMode}
                    onChange={(event) => set('dispatchMode', event.target.value as DispatchMode)}
                  >
                    {DISPATCH_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                )}
              </Field>

              {draft.dispatchMode === 'own_riders_only' ? (
                <p className="ven-note" role="status">
                  <strong>Only your riders will see these orders.</strong> If none of them is active
                  and online when an order is ready, it waits at the counter — no platform rider
                  is sent in their place.
                </p>
              ) : null}

              <label className="ven-switch">
                <input
                  type="checkbox"
                  checked={draft.requirePickupOtp}
                  onChange={(event) => set('requirePickupOtp', event.target.checked)}
                />
                <span>
                  <strong>Require pickup code at handover</strong>
                  <span className="ven-field__hint">
                    The rider shows a 4-digit code; you type it on the order screen before the bag
                    leaves. Until you do, the rider cannot mark the order picked up.
                  </span>
                </span>
              </label>
            </div>
          </VenSection>

          <VenSection title="Cash on delivery" description="Who carries the risk, and up to what.">
            <div className="ven-form">
              <label className="ven-switch">
                <input
                  type="checkbox"
                  checked={draft.codEnabled}
                  onChange={(event) => set('codEnabled', event.target.checked)}
                />
                <span>
                  <strong>Accept cash on delivery</strong>
                </span>
              </label>

              <Field
                label="Maximum COD order (₹)"
                hint="Above this, the customer has to pay online. The platform ceiling is ₹2,000. A cash order that is refused at the door costs you the delivery and the stock."
                error={draft.codMaxAmount > 200000 ? 'The platform caps this at ₹2,000.' : undefined}
              >
                {(id) => (
                  <RupeeInput
                    id={id}
                    value={draft.codMaxAmount}
                    onChange={(paise) => set('codMaxAmount', Math.min(200000, Math.max(0, paise)))}
                    disabled={!draft.codEnabled}
                  />
                )}
              </Field>
            </div>
          </VenSection>

          <VenSection
            title="Registration"
            description="Printed on your invoices. Leave a box empty if you do not have that registration."
          >
            <div className="ven-form">
              <Field
                label="GSTIN"
                hint="15 characters, e.g. 27AAPFU0939F1ZV."
                error={gstinValid ? undefined : 'That is not a valid 15-character GSTIN.'}
              >
                {(id) => (
                  <input
                    id={id}
                    className="ven-input ven-mono"
                    value={draft.gstin}
                    autoCapitalize="characters"
                    spellCheck={false}
                    onChange={(event) => set('gstin', event.target.value.toUpperCase())}
                    maxLength={15}
                  />
                )}
              </Field>
              <Field
                label="FSSAI licence"
                hint="14 digits."
                error={fssaiValid ? undefined : 'Exactly 14 digits.'}
              >
                {(id) => (
                  <input
                    id={id}
                    className="ven-input ven-mono"
                    inputMode="numeric"
                    value={draft.fssaiLicense}
                    onChange={(event) => set('fssaiLicense', event.target.value)}
                    maxLength={14}
                  />
                )}
              </Field>
            </div>
          </VenSection>

          <VenSection
            title={`Set by ${APP_NAME}`}
            description="Platform settings. Visible here so you can check your own payouts — changed only by an admin."
            panel
          >
            <div className="ven-panel--pad">
              <dl className="ven-dl">
                <dt>Commission</dt>
                <dd className="ven-num">{server.commissionPct}%</dd>
                <dt>Approval</dt>
                <dd>{server.status}</dd>
                <dt>Rating</dt>
                {/*
                  `rating` and nothing else. There is no vote count on this
                  payload — reading one is what used to crash the dashboard.
                */}
                <dd className="ven-num">
                  {server.rating > 0 ? `${server.rating.toFixed(1)} ★` : 'not rated yet'}
                </dd>
                <dt>Shop URL</dt>
                <dd>
                  <code>/store/{server.slug}</code>
                </dd>
                <dt>COD cap</dt>
                <dd>
                  <Money value={draft.codMaxAmount} />
                </dd>
              </dl>
            </div>
          </VenSection>
        </div>
      </div>

      {/* ------------------------------------------- dirty bar ---- */}
      {dirty ? (
        <div className="ven-dirty" role="status">
          <span className="ven-dirty__text">
            Unsaved changes
            <span className="ven-dirty__count"> · {changes.join(', ')}</span>
          </span>
          <span className="ven-dirty__actions">
            <Btn onClick={() => setConfirmDiscard(true)}>Discard</Btn>
            <Btn
              variant="primary"
              disabled={saving || !canSave}
              title={canSave ? undefined : 'Fix the highlighted fields first.'}
              onClick={() => {
                void onSave();
              }}
            >
              {saving
                ? 'Saving…'
                : `Save ${changes.length} ${changes.length === 1 ? 'change' : 'changes'}`}
            </Btn>
          </span>
        </div>
      ) : null}

      <ConfirmDialog
        open={confirmDiscard}
        destructive
        title="Discard your changes?"
        confirmLabel="Discard"
        onCancel={() => setConfirmDiscard(false)}
        onConfirm={() => {
          setDraft(original);
          setFailure(null);
          setConfirmDiscard(false);
        }}
        body={<p>{changes.join(', ')} will go back to what the server has.</p>}
      />

      <ConfirmDialog
        open={confirmResume}
        title="End the holiday pause?"
        confirmLabel="End the pause"
        loading={saveVacation.loading}
        onCancel={() => setConfirmResume(false)}
        onConfirm={endPause}
        body={
          <p>
            The shop stays <strong>closed</strong> — switch it to Open in the top bar when you are
            ready to take orders, so nothing queues up before you are back behind the counter.
          </p>
        }
      />
    </VenPage>
  );
}
