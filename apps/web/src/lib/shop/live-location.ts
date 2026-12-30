'use client';

/**
 * The customer sharing where they are with their rider.
 *
 * Opt-in, per order: nothing leaves the phone until the customer taps
 * "Share my live location". Then the browser's own position watch feeds a
 * queue, and the newest fix is posted every 10 seconds to
 * `POST /orders/:id/live-location` — the same cadence as the rider's pings,
 * and inside the API's 30-a-minute budget.
 *
 * It stops by itself when the order leaves the rider window (the API answers
 * 409 `LIVE_LOCATION_NOT_ACTIVE`), when the caller passes `active: false`,
 * or when the customer taps "Stop", which also clears the stored position
 * (`DELETE`) so the rider's map drops the pin at once.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError } from '@/lib/api-client';
import type { LatLng } from './types';

const FLUSH_MS = 10_000;

export type SharePermission = 'unknown' | 'granted' | 'denied' | 'unsupported';

export interface ShareLocationState {
  sharing: boolean;
  /** The last fix the phone reported, shown as "you" on the map. */
  position: LatLng | null;
  lastSentAt: string | null;
  permission: SharePermission;
  error: string | null;
}

export interface UseShareLocation extends ShareLocationState {
  start: () => void;
  stop: () => void;
}

const path = (orderId: string) => `/orders/${encodeURIComponent(orderId)}/live-location`;

export function useShareLocation(
  orderId: string,
  options: {
    /** A rider is on the way. Sharing ends when this turns false. */
    active: boolean;
    /** The server says this order is already being shared (page reload). */
    resume: boolean;
  },
): UseShareLocation {
  const { active, resume } = options;
  const [state, setState] = useState<ShareLocationState>({
    sharing: false,
    position: null,
    lastSentAt: null,
    permission: 'unknown',
    error: null,
  });

  const watchId = useRef<number | null>(null);
  const timer = useRef<number | null>(null);
  const latest = useRef<GeolocationPosition | null>(null);
  const sent = useRef<number>(0);
  const resumed = useRef(false);

  const halt = useCallback(() => {
    if (watchId.current !== null) navigator.geolocation.clearWatch(watchId.current);
    if (timer.current !== null) window.clearInterval(timer.current);
    watchId.current = null;
    timer.current = null;
    latest.current = null;
  }, []);

  const flush = useCallback(async () => {
    const fix = latest.current;
    if (fix === null || fix.timestamp === sent.current) return;
    sent.current = fix.timestamp;
    try {
      await api.post(path(orderId), {
        lat: fix.coords.latitude,
        lng: fix.coords.longitude,
        accuracy: Math.min(10_000, Math.round(fix.coords.accuracy)),
      });
      setState((s) => ({ ...s, lastSentAt: new Date().toISOString(), error: null }));
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        // The rider window closed (delivered, cancelled): stop quietly.
        halt();
        setState((s) => ({ ...s, sharing: false, error: null }));
        return;
      }
      setState((s) => ({
        ...s,
        error: err instanceof ApiError ? err.friendlyMessage : 'Could not send your location',
      }));
    }
  }, [orderId, halt]);

  const start = useCallback(() => {
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      setState((s) => ({ ...s, permission: 'unsupported', error: 'This browser cannot share a location.' }));
      return;
    }
    if (watchId.current !== null) return;

    setState((s) => ({ ...s, sharing: true, error: null }));
    watchId.current = navigator.geolocation.watchPosition(
      (fix) => {
        const first = latest.current === null && sent.current === 0;
        latest.current = fix;
        setState((s) => ({
          ...s,
          permission: 'granted',
          position: { lat: fix.coords.latitude, lng: fix.coords.longitude },
        }));
        // Send the very first fix at once, so the rider sees the pin now
        // rather than ten seconds from now.
        if (first) void flush();
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          halt();
          setState((s) => ({
            ...s,
            sharing: false,
            permission: 'denied',
            error: 'Location permission is off. Allow it in your browser settings to share.',
          }));
          return;
        }
        setState((s) => ({ ...s, error: 'Waiting for a GPS fix…' }));
      },
      { enableHighAccuracy: true, maximumAge: 8_000, timeout: 20_000 },
    );
    timer.current = window.setInterval(() => {
      void flush();
    }, FLUSH_MS);
  }, [flush, halt]);

  const stop = useCallback(() => {
    halt();
    sent.current = 0;
    setState((s) => ({ ...s, sharing: false, position: null, error: null }));
    void api.delete(path(orderId)).catch(() => undefined);
  }, [orderId, halt]);

  /* The rider window closed while sharing: stop, and clear on the server. */
  useEffect(() => {
    if (!active && watchId.current !== null) stop();
  }, [active, stop]);

  /* A reload while sharing: carry on without asking again. */
  useEffect(() => {
    if (active && resume && !resumed.current) {
      resumed.current = true;
      start();
    }
  }, [active, resume, start]);

  useEffect(() => halt, [halt]);

  return { ...state, start, stop };
}
