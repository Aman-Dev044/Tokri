'use client';

/**
 * Live tracking — the rider and the customer on one map.
 *
 * The Ola/Uber view, on OpenStreetMap: the store, the drop, the rider and —
 * when they choose to share it — the customer's live position, which arrives
 * on the rider's own socket room as `customer.location_updated`. The readout
 * still carries the job if the map fails:
 *
 *   distance left + ETA, large and mono   ← the two numbers that matter
 *   both addresses, in full                ← what the rider actually reads
 *   the rider's own last fix, with its AGE ← honest about staleness
 *   "Open in Google Maps"                  ← turn-by-turn in the phone's app
 *
 * ── THE RIDER MARKER IS ONLY AS LIVE AS THE LAST PING ───────────────────────
 * `rider.at` is when the fix left the handset. A browser PWA cannot guarantee
 * a background position, so a dot drawn as "now" over a fix from four minutes
 * ago is a lie the customer's ETA is then built on. The age is printed beside
 * it, always.
 *
 * ── WHY `remainingKm` IS NOT THE PAYOUT DISTANCE ────────────────────────────
 * The payout is derived from pickup → drop and must stay that way so the offer
 * and the statement agree. What this screen shows is what is LEFT: rider →
 * pickup → drop before collection, rider → drop after it. They are different
 * numbers, and showing the payout distance to a rider at the door would say
 * "2.4 km" to somebody standing on the step.
 */

import { useEffect, useState } from 'react';

import type { MapMarker } from '@mandi/design-system/map';

import styles from './delivery.module.css';
import { MapPanel } from './MapPanel';
import { IconNavigate, IconPin, IconStore } from './icons';
import { ApiError } from '@/lib/api-client';
import { fetchTracking, readCustomerFix } from '@/lib/delivery/wallet-api';
import { getRiderSocket } from '@/lib/delivery/socket';
import { ago, distanceKm, etaMinutes } from '@/lib/delivery/format';
import { navUrlFor } from '@/lib/delivery/maps';
import { pointOf, type CustomerFix, type DeliveryTracking } from '@/lib/delivery/types';
import { useTicker } from '@/lib/delivery/tracking';

/**
 * A slow refresh, and only a backstop.
 *
 * The rider's own position is already being posted by `useLocationTracking`
 * every few seconds, and `delivery.location_updated` moves the customer's
 * marker over the socket. This re-read exists for the case where the socket is
 * down; polling it fast would be a second, worse copy of a stream that already
 * exists.
 */
const REFRESH_MS = 30_000;

export function TrackingPanel({ orderId }: { orderId: string }) {
  const [tracking, setTracking] = useState<DeliveryTracking | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  /* Socket fixes, newer than the last poll. `undefined` = nothing heard yet;
     `null` = the customer stopped sharing. */
  const [liveCustomer, setLiveCustomer] = useState<CustomerFix | null | undefined>(undefined);
  const [liveRider, setLiveRider] = useState<{ lat: number; lng: number; at: string } | null>(null);
  const now = useTicker(true);

  /* The customer's pin arrives on the rider's own room the moment they share
     or stop; the rider's own position comes back through the order room. */
  useEffect(() => {
    const socket = getRiderSocket();
    const offCustomer = socket.on('customer.location_updated', (payload) => {
      const b = (payload ?? {}) as Record<string, unknown>;
      if (b['orderId'] !== orderId) return;
      setLiveCustomer(readCustomerFix(payload));
    });
    const offRider = socket.on('delivery.location_updated', (payload) => {
      const b = (payload ?? {}) as Record<string, unknown>;
      if (b['orderId'] !== orderId) return;
      const lat = b['lat'];
      const lng = b['lng'];
      const at = b['at'];
      if (typeof lat === 'number' && typeof lng === 'number' && typeof at === 'string') {
        setLiveRider({ lat, lng, at });
      }
    });
    return () => {
      offCustomer();
      offRider();
    };
  }, [orderId]);

  useEffect(() => {
    const controller = new AbortController();
    let live = true;

    const read = async (): Promise<void> => {
      try {
        const next = await fetchTracking(orderId, controller.signal);
        if (live && next !== null) {
          setTracking(next);
          setProblem(null);
          // A fresh read is authoritative again; drop older socket state.
          setLiveCustomer(undefined);
          setLiveRider(null);
        }
      } catch (cause) {
        if (!live) return;
        // A 404 here means the order is no longer this rider's — the job
        // screen above will already be moving on, so this panel simply goes
        // quiet rather than shouting over it.
        if (cause instanceof ApiError && cause.status === 404) return;
        setProblem('Live position is not updating right now.');
      }
    };

    void read();
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') void read();
    }, REFRESH_MS);

    return () => {
      live = false;
      controller.abort();
      window.clearInterval(id);
    };
  }, [orderId]);

  if (tracking === null) return null;

  const riderFix = liveRider ?? tracking.rider;
  const riderPoint = riderFix === null ? null : { lat: riderFix.lat, lng: riderFix.lng };
  const customer = liveCustomer === undefined ? tracking.customer : liveCustomer;
  const pickupPoint = pointOf(tracking.pickup);
  const dropPoint = pointOf(tracking.drop);

  /*
    Three markers, and only the ones that genuinely have coordinates. A
    half-pair is refused by `pointOf`, so a drop with a latitude and a null
    longitude is left off the map rather than pinned in the Gulf of Guinea.
  */
  const markers: MapMarker[] = [];
  if (pickupPoint !== null) {
    markers.push({
      id: 'pickup',
      position: pickupPoint,
      kind: 'store',
      label: tracking.pickup.label,
    });
  }
  if (dropPoint !== null) {
    markers.push({
      id: 'drop',
      position: dropPoint,
      kind: 'drop',
      label: tracking.drop.label,
    });
  }
  if (riderPoint !== null) {
    markers.push({
      id: 'rider',
      position: riderPoint,
      kind: 'rider',
      label: 'You',
    });
  }
  if (customer !== null) {
    markers.push({
      id: 'customer',
      position: { lat: customer.lat, lng: customer.lng },
      kind: 'customer',
      label: `${tracking.customerName ?? 'Customer'}, live`,
    });
  }

  // Centre on the rider when we know where they are; otherwise on wherever
  // they are heading. Centring on a null point renders the placeholder.
  const center = riderPoint ?? dropPoint ?? pickupPoint;

  const fixAgeMs = riderFix === null ? null : now - new Date(riderFix.at).getTime();

  return (
    <section className={styles.panel} aria-label="Live tracking">
      <div className={styles.feeHead}>
        <IconNavigate size={20} />
        <h2 className={styles.h2}>Live tracking</h2>
      </div>

      <div className={styles.facts}>
        <div className={styles.fact}>
          <div className={styles.factValue}>{distanceKm(tracking.remainingKm)}</div>
          <div className={styles.factLabel}>Left to ride</div>
        </div>
        <div className={styles.fact}>
          <div className={styles.factValue}>{etaMinutes(tracking.etaMinutes)}</div>
          <div className={styles.factLabel}>Minutes</div>
        </div>
        <div className={styles.fact}>
          <div className={styles.factValue}>{String(tracking.itemCount)}</div>
          <div className={styles.factLabel}>Items</div>
        </div>
      </div>

      <MapPanel
        center={center}
        markers={markers}
        height={240}
        placeholderText={
          'The map did not load — both addresses are below, and "Open in ' +
          'Google Maps" hands navigation to the app on your phone.'
        }
      />

      <p className={styles.rowMeta} role="status">
        {customer === null
          ? 'The customer is not sharing a live location. Use the address below.'
          : `${tracking.customerName ?? 'The customer'} is sharing a live location · ${
              ago(new Date(customer.at).getTime(), now)
            }${customer.accuracy === null ? '' : ` · ±${Math.round(customer.accuracy)} m`}`}
      </p>

      {/* The two ends, always readable whether or not a tile ever loads. */}
      <ul className={styles.trackLegend}>
        <li className={styles.trackLegendRow}>
          <IconStore size={16} />
          <div>
            <div className={styles.rowTitle}>{tracking.pickup.label}</div>
            <div className={styles.rowMeta}>
              {tracking.pickup.address === ''
                ? 'No address on this order'
                : tracking.pickup.address}
            </div>
          </div>
          <a
            className={styles.linkBtn}
            href={navUrlFor(tracking.pickup)}
            target="_blank"
            rel="noopener noreferrer"
          >
            <IconNavigate size={18} />
          </a>
        </li>
        <li className={styles.trackLegendRow}>
          <IconPin size={16} />
          <div>
            <div className={styles.rowTitle}>
              {tracking.customerName ?? tracking.drop.label}
            </div>
            <div className={styles.rowMeta}>
              {tracking.drop.address === ''
                ? 'No address on this order'
                : tracking.drop.address}
            </div>
          </div>
          <a
            className={styles.linkBtn}
            href={navUrlFor(tracking.drop)}
            target="_blank"
            rel="noopener noreferrer"
          >
            <IconNavigate size={18} />
          </a>
        </li>
      </ul>

      {/* Honest about the age of the fix the customer's map is built on. */}
      <p className={styles.lede}>
        {tracking.rider === null || fixAgeMs === null
          ? 'Your position has not been shared yet. It starts once the order is out for delivery.'
          : `Your position was last shared ${ago(now - fixAgeMs, now)}.`}
      </p>

      {problem === null ? null : <p className={styles.lede}>{problem}</p>}
    </section>
  );
}
