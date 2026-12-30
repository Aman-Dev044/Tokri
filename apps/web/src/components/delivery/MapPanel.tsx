'use client';

/**
 * The shared map, and the screen that ships without it.
 *
 * ── THIS IS AN ADAPTER, NOT A MAP ───────────────────────────────────────────
 * `<MandiMap>` and `useMapsLoaded` live in `@mandi/design-system/map` and are
 * imported by name; this surface never grows its own map loader.
 *
 * ── AND WHY THE FALLBACK STILL MATTERS ──────────────────────────────────────
 * The map is Leaflet over OpenStreetMap tiles — no key, no billing. It can
 * still fail (offline, tiles blocked), so every rider screen also works with
 * no map at all:
 *
 *   the address, set LARGE          ← the primary artefact
 *   "Open in Google Maps"           ← a plain URL for turn-by-turn
 *   a placeholder holding the slot  ← until the library has loaded
 */

import { MandiMap, useMapsLoaded, type MapMarker } from '@mandi/design-system/map';

import styles from './delivery.module.css';
import type { LatLng } from '@/lib/delivery/types';

export interface MapPanelProps {
  /** Where to look. Null ⇒ the address was never geocoded. */
  center: LatLng | null;
  markers?: readonly MapMarker[];
  height?: number;
  /** Shown inside the placeholder — tell the rider what they are missing. */
  placeholderText?: string;
}

const NO_KEY_TEXT =
  'The map is loading — use the address above, or open it in Google Maps.';
const NO_POINT_TEXT =
  'This address has no pin saved. Use the written address, or search it in Google Maps.';

function Placeholder({ text }: { text: string }) {
  return (
    <div className={styles.mapSlot} role="note">
      <p className={styles.mapSlotText}>{text}</p>
    </div>
  );
}

export function MapPanel({
  center,
  markers,
  height = 180,
  placeholderText,
}: MapPanelProps) {
  const { loaded, available, error } = useMapsLoaded();

  if (center === null) {
    return <Placeholder text={placeholderText ?? NO_POINT_TEXT} />;
  }
  // Not loaded yet, or the library failed: either way, read the address.
  if (!available || error !== null || !loaded) {
    return <Placeholder text={placeholderText ?? NO_KEY_TEXT} />;
  }

  return (
    <div className={styles.mapLive}>
      <MandiMap
        center={center}
        markers={markers ?? []}
        fitBounds={(markers?.length ?? 0) > 1}
        height={height}
        interactive={false}
      />
    </div>
  );
}
