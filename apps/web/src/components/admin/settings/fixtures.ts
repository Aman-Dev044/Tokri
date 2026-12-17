/**
 * SAMPLE DATA — not real, never presented as real.
 *
 * `/admin/settings` is a `Setting` collection keyed by name (plan §5.1), which
 * the API flattens into one object — `SettingsResponse` in
 * `settings.service.ts`. The fixture carries every key that response does,
 * the ones this form does not edit included: a fixture shaped like the
 * screen rather than the endpoint is how a 400 once rendered a convincing
 * page of numbers nobody had computed. These are the defaults the console falls
 * back to when the endpoint cannot be reached — shown behind the amber banner,
 * and never saveable in that state.
 *
 * Money is INTEGER PAISE.
 */

import { APP_NAME } from '@/config/brand';

export interface PlatformSettings {
  platformName: string;
  supportEmail: string;
  supportPhone: string;
  deliveryFeePaise: number;
  freeDeliveryThresholdPaise: number;
  serviceRadiusKm: number;
  defaultCommissionPct: number;
  codMaxAmountPaise: number;
  /** The smallest withdrawal a rider may request. Edited in rupees. */
  riderMinWithdrawalPaise: number;
  maintenanceMode: boolean;
  /** Minutes an order is promised in — read by the ops board. Not edited here. */
  slaMinutes: number;
  /** Minimum order age before the ops board may call it stuck. Not edited here. */
  stuckOrderGraceMinutes: number;
  /**
   * Activate a customer's delivery-partner application at a random time
   * within 24 hours of submission. `false` = an admin approves each one.
   */
  riderAutoActivation: boolean;
}

/** `GET /admin/settings` — the settings plus who last touched them. */
export interface SettingsResponse extends PlatformSettings {
  updatedAt: string | null;
  updatedBy: string | null;
}

export type SettingKey = keyof PlatformSettings;

export const SETTINGS_FIXTURE: SettingsResponse = {
  platformName: APP_NAME,
  supportEmail: 'help@mandi.example.in',
  supportPhone: '8047182200',
  deliveryFeePaise: 3_500,
  freeDeliveryThresholdPaise: 59_900,
  serviceRadiusKm: 5,
  defaultCommissionPct: 12,
  codMaxAmountPaise: 2_50_000,
  riderMinWithdrawalPaise: 10_000,
  maintenanceMode: false,
  slaMinutes: 30,
  stuckOrderGraceMinutes: 10,
  riderAutoActivation: true,
  updatedAt: null,
  updatedBy: null,
};

/**
 * Changing one of these moves money — either what a customer pays or what a
 * vendor is owed. The save bar asks for an explicit confirmation listing them
 * by name rather than letting a stray keystroke reprice the platform.
 */
export const MONEY_KEYS: readonly SettingKey[] = [
  'deliveryFeePaise',
  'freeDeliveryThresholdPaise',
  'defaultCommissionPct',
  'codMaxAmountPaise',
  'riderMinWithdrawalPaise',
];

/**
 * Not money, but just as consequential: switching it decides whether a
 * stranger's application becomes a rider with nobody having looked at it.
 * It joins the money keys in the save confirmation.
 */
export const POLICY_KEYS: readonly SettingKey[] = ['riderAutoActivation'];

export const KEY_LABEL: Readonly<Record<SettingKey, string>> = {
  platformName: 'Platform name',
  supportEmail: 'Support email',
  supportPhone: 'Support phone',
  deliveryFeePaise: 'Delivery fee',
  freeDeliveryThresholdPaise: 'Free delivery threshold',
  serviceRadiusKm: 'Service radius',
  defaultCommissionPct: 'Default commission',
  codMaxAmountPaise: 'COD maximum',
  riderMinWithdrawalPaise: 'Minimum rider withdrawal',
  maintenanceMode: 'Maintenance mode',
  slaMinutes: 'Delivery promise',
  stuckOrderGraceMinutes: 'Stuck-order grace',
  riderAutoActivation: 'Automatic delivery-partner activation',
};

/** Every editable key, in a fixed order — never `updatedAt` / `updatedBy`. */
export const SETTING_KEYS = Object.keys(KEY_LABEL) as SettingKey[];
