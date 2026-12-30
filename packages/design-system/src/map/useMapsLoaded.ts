'use client';

/**
 * Loads Leaflet, the map library behind <MandiMap>.
 *
 * ── WHY LEAFLET + OPENSTREETMAP ─────────────────────────────────────────────
 * The map used to be Google Maps JS. The browser key existed but billing was
 * never enabled on its project, so every load answered REQUEST_DENIED and no
 * tile ever drew. Leaflet with OpenStreetMap tiles needs no key, no billing
 * account and no script tag: Leaflet is an npm dependency, bundled and loaded
 * on demand, and the tiles are plain images from tile.openstreetmap.org
 * (allowed in the web app's CSP `img-src`).
 *
 * ── LOADED ON DEMAND ────────────────────────────────────────────────────────
 * Leaflet touches `window` at import time, so it cannot be imported on the
 * server. It is pulled in with a dynamic `import()` the first time a map is
 * actually wanted, once per document however many maps are mounted.
 */

import { useEffect, useState } from 'react';
import type * as Leaflet from 'leaflet';
import type { MapsLoadState } from './types';

export type LeafletApi = typeof Leaflet;

let api: LeafletApi | null = null;
let failure: string | null = null;
let pending: Promise<LeafletApi> | null = null;

/** Resolves to the Leaflet namespace; the same promise for every caller. */
export function loadLeaflet(): Promise<LeafletApi> {
  if (api) return Promise.resolve(api);
  if (!pending) {
    pending = import('leaflet')
      .then((mod) => {
        // Leaflet ships as UMD: bundlers hand back either the namespace or a
        // `default` wrapping it.
        const resolved = ((mod as { default?: LeafletApi }).default ?? mod) as LeafletApi;
        api = resolved;
        return resolved;
      })
      .catch((err: unknown) => {
        failure = err instanceof Error ? err.message : 'Leaflet failed to load';
        pending = null;
        throw err;
      });
  }
  return pending;
}

/** The loaded namespace, or null before `loadLeaflet()` has resolved. */
export function getLeaflet(): LeafletApi | null {
  return api;
}

export interface UseMapsLoadedOptions {
  /**
   * Defer loading until the map is genuinely wanted. Defaults to true; pass
   * false to keep a collapsed map from pulling the library for nothing.
   */
  enabled?: boolean;
}

export function useMapsLoaded(options: UseMapsLoadedOptions = {}): MapsLoadState {
  const { enabled = true } = options;
  const [, force] = useState(0);

  useEffect(() => {
    if (!enabled || api) return;
    let alive = true;
    loadLeaflet()
      .catch(() => undefined)
      .finally(() => {
        if (alive) force((n) => n + 1);
      });
    return () => {
      alive = false;
    };
  }, [enabled]);

  // `available` is always true now: OpenStreetMap needs no key. It stays in
  // the shape so callers written for the keyed loader keep compiling.
  return { loaded: api !== null, available: true, error: api ? null : failure };
}
