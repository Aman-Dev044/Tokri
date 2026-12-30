'use client';

/**
 * MANDI — the shared map primitive, on Leaflet + OpenStreetMap.
 *
 * ── WHAT THIS IS FOR ────────────────────────────────────────────────────────
 * Every map in the product: the checkout pin picker, the address book, the
 * vendor application, the rider's job screen and live order tracking, where
 * the customer and the rider see each other move.
 *
 * ── WHY OPENSTREETMAP ───────────────────────────────────────────────────────
 * It was Google Maps JS, whose key had no billing behind it, so no tile ever
 * drew. OpenStreetMap tiles need no key and no account. Their usage policy
 * asks for the attribution (shown bottom-right, never hidden) and for
 * moderate traffic; a heavier deployment points TILE_URL at a paid or
 * self-hosted OSM tile server.
 *
 * ── THE RIDER (AND THE CUSTOMER) GLIDE, THEY DO NOT TELEPORT ────────────────
 * Live positions arrive every ~10 s. Setting a marker directly makes a
 * scooter jump 400 m every ten seconds, which reads as a broken feed, so the
 * two live kinds are tweened to each new fix over ~1.4 s on rAF. Under
 * `prefers-reduced-motion` they snap.
 *
 * ── STYLING ─────────────────────────────────────────────────────────────────
 * Leaflet's own stylesheet is imported here; the frame, pins and tile tint
 * ship as a hoisted <style href>, reading design tokens only.
 */

import 'leaflet/dist/leaflet.css';
import { useCallback, useEffect, useRef, useState } from 'react';
import type * as Leaflet from 'leaflet';
import { getLeaflet, useMapsLoaded } from './useMapsLoaded';
import type { LatLng, MandiMapHandle, MandiMapProps, MapMarker, MapMarkerKind } from './types';

/** The public OSM tile server. Swap for a paid/self-hosted one at scale. */
const TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const TILE_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors';

/* ───────────────────────────── marker art ───────────────────────────────── */

const MARKER_GLYPH: Record<MapMarkerKind, string> = {
  // A shop awning, a doorway, a scooter, a person. Shape carries the
  // meaning; colour is only ever a second signal.
  store: '<path d="M7 13h14v9H7z" fill="none" stroke="#fff" stroke-width="2"/><path d="M5 9h18l-2 4H7z" fill="#fff"/>',
  drop: '<path d="M9 22V11l5-4 5 4v11" fill="none" stroke="#fff" stroke-width="2" stroke-linejoin="round"/><path d="M12 22v-5h4v5" fill="#fff"/>',
  rider:
    '<circle cx="10" cy="19" r="3" fill="none" stroke="#fff" stroke-width="2"/><circle cx="20" cy="19" r="3" fill="none" stroke="#fff" stroke-width="2"/><path d="M10 19l4-8h4l2 8" fill="none" stroke="#fff" stroke-width="2" stroke-linejoin="round"/>',
  customer:
    '<circle cx="14" cy="10" r="3.5" fill="#fff"/><path d="M7.5 22c0-4 2.9-6.5 6.5-6.5s6.5 2.5 6.5 6.5" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round"/>',
};

/* The SVG pins are images, outside the CSS cascade, so they carry literal
   colours: the mobile app's greens, ink, and its info blue for the customer. */
const MARKER_FILL: Record<MapMarkerKind, string> = {
  store: '#1a632c',
  drop: '#1a1a1a',
  rider: '#258b3e',
  customer: '#2563eb',
};

const Z_INDEX: Record<MapMarkerKind, number> = { store: 100, drop: 200, customer: 300, rider: 400 };

/** The kinds that move, and are tweened between fixes. */
const LIVE_KINDS: ReadonlySet<MapMarkerKind> = new Set<MapMarkerKind>(['rider', 'customer']);

function markerSvg(kind: MapMarkerKind): string {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="28" height="36" viewBox="0 0 28 36" aria-hidden="true">` +
    `<path d="M14 35C14 35 26 21.5 26 13.5A12 12 0 1 0 2 13.5C2 21.5 14 35 14 35Z" fill="${MARKER_FILL[kind]}" stroke="rgba(0,0,0,.28)"/>` +
    `<g transform="translate(0,-2) scale(0.85) translate(2.5,2)">${MARKER_GLYPH[kind]}</g>` +
    `</svg>`
  );
}

/* ─────────────────────────────── helpers ────────────────────────────────── */

function toCssLength(value: number | string | undefined): string {
  if (value === undefined) return '280px';
  return typeof value === 'number' ? `${value}px` : value;
}

function samePoint(a: LatLng | null, b: LatLng | null): boolean {
  if (a === null || b === null) return a === b;
  return Math.abs(a.lat - b.lat) < 1e-7 && Math.abs(a.lng - b.lng) < 1e-7;
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/* ──────────────────────────── placeholder ───────────────────────────────── */

function MapPlaceholder({
  height,
  markers,
  className,
}: {
  height: string;
  markers: readonly MapMarker[];
  className?: string;
}) {
  return (
    <div
      className={['mnd-map', 'mnd-map--placeholder', className].filter(Boolean).join(' ')}
      style={{ height }}
      data-reason="error"
    >
      <MapStyles />
      {/* A drawn route, not a screenshot: obviously a diagram, which is the
          honest thing to show when there is no real map. */}
      <svg className="mnd-map__ghost" viewBox="0 0 400 200" aria-hidden="true">
        <defs>
          <pattern id="mnd-map-grid" width="40" height="40" patternUnits="userSpaceOnUse">
            <path d="M40 0H0v40" fill="none" stroke="currentColor" strokeWidth="1" />
          </pattern>
        </defs>
        <rect width="400" height="200" fill="url(#mnd-map-grid)" />
        <path
          d="M56 150 C 120 150, 130 70, 200 70 S 300 112, 344 58"
          fill="none"
          stroke="currentColor"
          strokeWidth="3"
          strokeDasharray="9 8"
          strokeLinecap="round"
        />
        <circle cx="56" cy="150" r="7" fill="currentColor" />
        <rect x="337" y="51" width="14" height="14" fill="currentColor" />
      </svg>

      <div className="mnd-map__note">
        <p className="mnd-map__note-title">Map unavailable</p>
        <p className="mnd-map__note-body">
          The map could not load. Everything on this screen still works without it.
        </p>

        {markers.length > 0 ? (
          <ul className="mnd-map__legend">
            {markers.map((m) => (
              <li key={m.id} data-kind={m.kind}>
                <span className="mnd-map__legend-dot" aria-hidden="true" />
                <span className="mnd-map__legend-label">{m.label ?? KIND_LABEL[m.kind]}</span>
                <span className="mnd-map__legend-coords">
                  {m.position.lat.toFixed(4)}, {m.position.lng.toFixed(4)}
                </span>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </div>
  );
}

const KIND_LABEL: Record<MapMarkerKind, string> = {
  store: 'Store',
  drop: 'Delivery address',
  rider: 'Rider',
  customer: 'Customer',
};

/* ──────────────────────────────── MandiMap ──────────────────────────────── */

export function MandiMap({
  center,
  zoom = 14,
  markers = [],
  polyline,
  fitBounds = false,
  height,
  interactive = true,
  onReady,
  onPick,
  className,
  ariaLabel = 'Map',
}: MandiMapProps) {
  const cssHeight = toCssLength(height);
  const { loaded, error } = useMapsLoaded();

  const hostRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<Leaflet.Map | null>(null);
  const markerRefs = useRef(new Map<string, Leaflet.Marker>());
  const livePos = useRef(new Map<string, LatLng>());
  const tweens = useRef(new Map<string, number>());
  const polylineRef = useRef<Leaflet.Polyline | null>(null);
  const [ready, setReady] = useState(false);

  /* Latest callbacks, without making the map re-create itself on every render. */
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;
  const onPickRef = useRef(onPick);
  onPickRef.current = onPick;

  const fitToContent = useCallback(() => {
    const L = getLeaflet();
    const map = mapRef.current;
    if (!L || !map) return;
    const points: [number, number][] = [
      ...markers.map((m): [number, number] => [m.position.lat, m.position.lng]),
      ...(polyline ?? []).map((p): [number, number] => [p.lat, p.lng]),
    ];
    const first = points[0];
    if (!first) return;
    if (points.length === 1) {
      map.setView(first, Math.max(map.getZoom(), 15));
      return;
    }
    map.fitBounds(L.latLngBounds(points), { padding: [48, 48], maxZoom: 17 });
  }, [markers, polyline]);

  /* ---- create the map once Leaflet is in ---- */
  useEffect(() => {
    const L = getLeaflet();
    const host = hostRef.current;
    if (!loaded || !L || host === null || mapRef.current !== null) return;

    const map = L.map(host, {
      center: [center.lat, center.lng],
      zoom,
      zoomControl: interactive,
      dragging: interactive,
      touchZoom: interactive,
      doubleClickZoom: interactive,
      boxZoom: interactive,
      keyboard: interactive,
      // A page scroll should scroll the page, not zoom a map under the cursor.
      scrollWheelZoom: false,
      attributionControl: true,
    });
    map.attributionControl.setPrefix(false);
    L.tileLayer(TILE_URL, { maxZoom: 19, attribution: TILE_ATTRIBUTION }).addTo(map);
    mapRef.current = map;
    setReady(true);

    // A map mounted inside a collapsed panel measures 0x0; re-measure when
    // the frame changes size so tiles fill it once it opens.
    const observer =
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver(() => {
            map.invalidateSize();
          });
    observer?.observe(host);

    const handle: MandiMapHandle = {
      panTo: (position) => {
        map.panTo([position.lat, position.lng]);
      },
      setZoom: (z) => {
        map.setZoom(z);
      },
      fit: fitToContent,
      raw: map,
    };
    onReadyRef.current?.(handle);

    return () => {
      observer?.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- create-once by design
  }, [loaded]);

  /* ---- interactivity can change after creation ---- */
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || map === null) return;
    const handlers = [map.dragging, map.touchZoom, map.doubleClickZoom, map.boxZoom, map.keyboard];
    for (const handler of handlers) {
      if (interactive) handler.enable();
      else handler.disable();
    }
  }, [ready, interactive]);

  /* ---- pin picking (checkout) ---- */
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || map === null || !onPick) return;
    const onClick = (event: Leaflet.LeafletMouseEvent) => {
      onPickRef.current?.({ lat: event.latlng.lat, lng: event.latlng.lng });
    };
    map.on('click', onClick);
    return () => {
      map.off('click', onClick);
    };
  }, [ready, onPick]);

  /* ---- centre / zoom ---- */
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || map === null) return;
    if (fitBounds) {
      fitToContent();
    } else {
      map.setView([center.lat, center.lng], zoom);
    }
  }, [ready, center.lat, center.lng, zoom, fitBounds, fitToContent]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---- markers, with the live kinds tweened ---- */
  useEffect(() => {
    const L = getLeaflet();
    const map = mapRef.current;
    if (!ready || !L || map === null) return;

    const live = new Set<string>();

    for (const marker of markers) {
      live.add(marker.id);
      const title = marker.label ?? KIND_LABEL[marker.kind];
      const existing = markerRefs.current.get(marker.id);

      if (!existing) {
        const created = L.marker([marker.position.lat, marker.position.lng], {
          icon: L.divIcon({
            html: markerSvg(marker.kind),
            className: `mnd-pin mnd-pin--${marker.kind}`,
            iconSize: [28, 36],
            iconAnchor: [14, 35],
          }),
          title,
          alt: title,
          keyboard: false,
          zIndexOffset: Z_INDEX[marker.kind],
        }).addTo(map);
        markerRefs.current.set(marker.id, created);
        livePos.current.set(marker.id, marker.position);
        continue;
      }

      existing.options.title = title;

      if (!LIVE_KINDS.has(marker.kind)) {
        existing.setLatLng([marker.position.lat, marker.position.lng]);
        continue;
      }

      /* the glide */
      const from = livePos.current.get(marker.id) ?? null;
      const to = marker.position;
      const running = tweens.current.get(marker.id);
      if (running !== undefined) cancelAnimationFrame(running);

      if (from === null || samePoint(from, to) || prefersReducedMotion()) {
        existing.setLatLng([to.lat, to.lng]);
        livePos.current.set(marker.id, to);
        tweens.current.delete(marker.id);
        continue;
      }

      const DURATION = 1400;
      const start = performance.now();
      const step = (now: number) => {
        const t = Math.min(1, (now - start) / DURATION);
        // ease-out: fast off the mark, settling — how a scooter actually moves
        const e = 1 - Math.pow(1 - t, 3);
        const next: LatLng = {
          lat: from.lat + (to.lat - from.lat) * e,
          lng: from.lng + (to.lng - from.lng) * e,
        };
        existing.setLatLng([next.lat, next.lng]);
        livePos.current.set(marker.id, next);
        if (t < 1) {
          tweens.current.set(marker.id, requestAnimationFrame(step));
        } else {
          tweens.current.delete(marker.id);
          livePos.current.set(marker.id, to);
        }
      };
      tweens.current.set(marker.id, requestAnimationFrame(step));
    }

    /* drop anything that disappeared */
    for (const [id, instance] of markerRefs.current) {
      if (live.has(id)) continue;
      const running = tweens.current.get(id);
      if (running !== undefined) cancelAnimationFrame(running);
      tweens.current.delete(id);
      instance.remove();
      markerRefs.current.delete(id);
      livePos.current.delete(id);
    }
  }, [ready, markers]);

  /* ---- polyline ---- */
  useEffect(() => {
    const L = getLeaflet();
    const map = mapRef.current;
    if (!ready || !L || map === null) return;

    const path = (polyline ?? []).map((p): [number, number] => [p.lat, p.lng]);
    if (path.length < 2) {
      polylineRef.current?.remove();
      polylineRef.current = null;
      return;
    }
    if (polylineRef.current === null) {
      polylineRef.current = L.polyline(path, {
        className: 'mnd-map__route',
        weight: 4,
        opacity: 0.85,
        dashArray: '8 8',
        interactive: false,
      }).addTo(map);
    } else {
      polylineRef.current.setLatLngs(path);
    }
  }, [ready, polyline]);

  /* ---- teardown ---- */
  useEffect(
    () => () => {
      tweens.current.forEach((frame) => {
        cancelAnimationFrame(frame);
      });
      tweens.current.clear();
      markerRefs.current.clear();
      polylineRef.current = null;
      mapRef.current?.remove();
      mapRef.current = null;
    },
    [],
  );

  if (error !== null) {
    return <MapPlaceholder height={cssHeight} markers={markers} className={className} />;
  }

  return (
    <div
      className={['mnd-map', className].filter(Boolean).join(' ')}
      style={{ height: cssHeight }}
      role="group"
      aria-label={ariaLabel}
    >
      <MapStyles />
      <div ref={hostRef} className="mnd-map__canvas" />
      {!loaded ? (
        <div className="mnd-map__loading" aria-live="polite">
          Loading map…
        </div>
      ) : null}
      {/* The map is a canvas of image tiles. This list is what a screen reader
          actually gets, and it is never empty when the map has content. */}
      <ul className="mnd-map__sr">
        {markers.map((m) => (
          <li key={m.id}>
            {m.label ?? KIND_LABEL[m.kind]}: {m.position.lat.toFixed(4)},{' '}
            {m.position.lng.toFixed(4)}
          </li>
        ))}
      </ul>
      {onPick ? <p className="mnd-map__hint">Tap the map to move the pin</p> : null}
    </div>
  );
}

/* ─────────────────────────────── styles ─────────────────────────────────── */

const MAP_CSS = `
.mnd-map {
  position: relative;
  width: 100%;
  overflow: hidden;
  border: 1px solid var(--hairline);
  border-radius: var(--r-panel);
  background: var(--sunken);
  color: var(--ink);
  isolation: isolate;
}
.mnd-map__canvas { position: absolute; inset: 0; z-index: 0; }
.mnd-map__canvas img { max-width: none; }
.mnd-map .leaflet-container { font: inherit; background: var(--sunken); }
/* Muted basemap: context, never louder than the pins. */
.mnd-map .leaflet-tile-pane { filter: saturate(0.45) contrast(0.95); }
:root[data-theme='dark'] .mnd-map .leaflet-tile-pane {
  filter: invert(1) hue-rotate(180deg) saturate(0.35) brightness(0.85);
}
.mnd-map .leaflet-control-attribution {
  font-size: 10px;
  background: var(--surface-2);
  color: var(--muted);
}
.mnd-map .leaflet-control-attribution a { color: inherit; }
.mnd-map .leaflet-control-zoom a {
  background: var(--surface-2);
  color: var(--ink);
  border-color: var(--hairline);
}
.mnd-pin { background: none; border: 0; }
.mnd-pin svg { display: block; filter: drop-shadow(0 2px 3px rgb(0 0 0 / 0.25)); }
.mnd-pin--rider svg,
.mnd-pin--customer svg { animation: mnd-pin-bob 2.4s ease-in-out infinite; }
@keyframes mnd-pin-bob {
  0%, 100% { transform: translateY(0); }
  50% { transform: translateY(-2px); }
}
@media (prefers-reduced-motion: reduce) {
  .mnd-pin--rider svg,
  .mnd-pin--customer svg { animation: none; }
}
.mnd-map__route { stroke: var(--ink-soft); }
.mnd-map__loading,
.mnd-map__hint {
  position: absolute;
  left: var(--s-3);
  bottom: var(--s-3);
  z-index: 500;
  padding: 0.3rem 0.6rem;
  border-radius: var(--r-pill);
  background: var(--surface-2);
  border: 1px solid var(--hairline);
  font-family: var(--data);
  font-size: var(--fs-micro);
  color: var(--muted);
}
.mnd-map__sr {
  position: absolute;
  width: 1px; height: 1px;
  margin: -1px; padding: 0;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}

/* ── placeholder: designed, not a grey box ─────────────────────────────── */
.mnd-map--placeholder {
  display: grid;
  grid-template-rows: 1fr auto;
  background:
    linear-gradient(var(--aisle-wash), var(--aisle-wash)),
    var(--surface);
  min-height: 200px;
}
.mnd-map__ghost {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  color: var(--hairline-strong);
  opacity: 0.85;
}
.mnd-map__note {
  position: relative;
  z-index: 1;
  align-self: end;
  margin: var(--s-3);
  padding: var(--s-3) var(--s-4);
  background: var(--surface-2);
  border: 1px solid var(--hairline);
  border-left: 3px solid var(--aisle);
  border-radius: var(--r-soft);
  box-shadow: var(--lift-1);
}
.mnd-map__note-title {
  font-family: var(--display);
  font-weight: 600;
  font-size: var(--fs-small);
  letter-spacing: -0.01em;
}
.mnd-map__note-body {
  margin-top: 0.15rem;
  font-size: var(--fs-micro);
  line-height: 1.5;
  color: var(--muted);
  max-width: 52ch;
}
.mnd-map__legend {
  list-style: none;
  margin: var(--s-2) 0 0;
  padding: var(--s-2) 0 0;
  border-top: 1px solid var(--hairline);
  display: grid;
  gap: 0.2rem;
  font-size: var(--fs-micro);
}
.mnd-map__legend li {
  display: grid;
  grid-template-columns: auto 1fr auto;
  align-items: center;
  gap: var(--s-2);
}
.mnd-map__legend-dot {
  width: 9px; height: 9px;
  border-radius: 50%;
  background: var(--muted);
}
.mnd-map__legend li[data-kind='rider'] .mnd-map__legend-dot { background: var(--aisle); }
.mnd-map__legend li[data-kind='customer'] .mnd-map__legend-dot { background: var(--info); }
.mnd-map__legend li[data-kind='drop'] .mnd-map__legend-dot {
  border-radius: var(--r-nub);
  background: var(--ink);
}
.mnd-map__legend-coords {
  font-family: var(--data);
  font-variant-numeric: tabular-nums;
  color: var(--muted);
}
`;

/**
 * React 19 hoists and de-duplicates a <style> carrying `href` + `precedence`,
 * so two maps on one page contribute one stylesheet. If a renderer ever stops
 * hoisting it, the tag still applies inline — duplicated identical rules are
 * harmless.
 */
function MapStyles() {
  return (
    <style href="mandi-map" precedence="default">
      {MAP_CSS}
    </style>
  );
}
