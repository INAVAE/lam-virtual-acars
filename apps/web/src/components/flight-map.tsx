import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import {
  formatWind,
  formatWindComponents,
  nearestIndexByPosition,
  nearestIndexByTime,
  pointColor,
  pointWind,
  segmentsBy,
  type AnalysisPoint,
  type ColorMode,
  type EventMarker,
} from '@/lib/flight-analysis';
import { formatNumber } from '@/lib/format';
import { mapTileConfig } from '@/lib/map-tiles';
import { useTimePrefs } from '@/lib/time-context';
import { phaseLabel } from '@/lib/phases';
import { isLabeledFix, type RouteFix } from '@/lib/map-layers';
import { nearLongitude, unwrapPath, unwrapTrack } from '@/lib/map-geo';

export interface MapAirport {
  icao: string;
  name: string;
  latitude: number;
  longitude: number;
  role: 'origin' | 'destination' | 'arrival';
}

export type MapFocus = { target: 'route' | 'origin' | 'destination' | 'arrival' | 'point'; index?: number; nonce: number };

interface FlightMapProps {
  points: readonly AnalysisPoint[];
  times: readonly number[];
  markers: readonly EventMarker[];
  airports: readonly MapAirport[];
  /** Puntos donde se dibuja una flecha de viento (vacío: sin flechas). */
  windIndices?: readonly number[];
  colorMode: ColorMode;
  activeIndex: number | null;
  onHover: (index: number | null) => void;
  onSelect: (index: number) => void;
  theme: 'dark' | 'light';
  focus: MapFocus;
  height: string;
  /** Ruta del plan de SimBrief (línea punteada con sus puntos). */
  route?: readonly RouteFix[];
}

// Teselas de OpenStreetMap (ver lib/map-tiles.ts: atribución y política de uso).
// En modo oscuro se invierten con CSS para un mapa nocturno.
const TILES = mapTileConfig();

export const PLANE_SVG =
  '<svg viewBox="0 0 24 24" width="28" height="28" aria-hidden="true"><path d="M12 2c.8 0 1.4.7 1.4 1.6v5.6l7.6 4.4v2l-7.6-2.3v4.6l2.2 1.7v1.6L12 20.1l-3.6 1.1v-1.6l2.2-1.7v-4.6L3 15.6v-2l7.6-4.4V3.6C10.6 2.7 11.2 2 12 2z" fill="currentColor" stroke="#0b1220" stroke-width="0.8"/></svg>';

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

type TimeFormat = (value: string | number) => string;

function pointSummary(p: AnalysisPoint, time: TimeFormat): string {
  const rows = [
    `<strong>${escapeHtml(phaseLabel(p.phase))}</strong> · ${escapeHtml(time(p.sampled_at))}`,
    `${formatNumber(p.altitude_ft)} ft · VS ${p.vs_fpm === null ? '—' : formatNumber(p.vs_fpm)} fpm`,
    `IAS ${p.ias_kt ?? '—'} kt · GS ${p.gs_kt ?? '—'} kt${p.heading_deg === null ? '' : ` · ${String(Math.round(p.heading_deg)).padStart(3, '0')}°`}`,
  ];
  if (p.wind_kt != null) rows.push(`Viento ${escapeHtml(formatWind(p.wind_dir_deg, p.wind_kt))}${pointWind(p) ? ` · ${escapeHtml(formatWindComponents(pointWind(p)))}` : ''}`);
  return rows.join('<br>');
}

/**
 * Mapa interactivo de la traza (Leaflet): tramos coloreados por fase o por
 * altitud, aeropuertos, eventos y el punto activo sincronizado con las gráficas.
 */
export function FlightMap({ points: rawPoints, times, markers, airports, windIndices = [], colorMode, activeIndex, onHover, onSelect, theme, focus, height, route }: FlightMapProps) {
  // Longitudes de corrido: al cruzar el meridiano 180 la línea sigue al otro
  // lado en vez de atravesar todo el mapa (ver lib/map-geo.ts).
  const points = useMemo(() => unwrapTrack(rawPoints), [rawPoints]);
  const startLon = points[0]?.longitude;
  const endLon = points[points.length - 1]?.longitude;
  // Aeropuertos en la copia del mapa donde empieza (salida) o termina (destino y llegada) la traza.
  const airportLon = useCallback(
    (a: MapAirport) => {
      const ref = a.role === 'origin' ? startLon : endLon;
      return ref === undefined ? a.longitude : nearLongitude(a.longitude, ref);
    },
    [startLon, endLon],
  );
  const { dual } = useTimePrefs();
  const timeText = useCallback<TimeFormat>(
    (value) => {
      const t = dual(value, { seconds: true });
      return t.secondary ? `${t.primary} · ${t.secondary}` : t.primary;
    },
    [dual],
  );
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tilesRef = useRef<L.TileLayer | null>(null);
  const trackRef = useRef<L.LayerGroup | null>(null);
  const routeRef = useRef<L.LayerGroup | null>(null);
  const markersRef = useRef<L.LayerGroup | null>(null);
  const windRef = useRef<L.LayerGroup | null>(null);
  const activeRef = useRef<L.Marker | null>(null);
  const fittedRef = useRef(false);
  const handlers = useRef({ onHover, onSelect });
  handlers.current = { onHover, onSelect };

  // Mapa (una sola vez)
  useEffect(() => {
    if (!containerRef.current) return;
    const map = L.map(containerRef.current, {
      zoomControl: true,
      worldCopyJump: true,
      minZoom: 2,
      maxZoom: 18,
      // Zoom fraccionario: el encuadre aprovecha todo el mapa y la rueda es más suave.
      zoomSnap: 0.25,
      zoomDelta: 0.5,
      wheelPxPerZoomLevel: 90,
    });
    map.setView([19.43, -99.07], 6);
    mapRef.current = map;
    routeRef.current = L.layerGroup().addTo(map);
    trackRef.current = L.layerGroup().addTo(map);
    windRef.current = L.layerGroup().addTo(map);
    markersRef.current = L.layerGroup().addTo(map);
    const observer = new ResizeObserver(() => map.invalidateSize());
    observer.observe(containerRef.current);
    return () => {
      observer.disconnect();
      map.remove();
      mapRef.current = null;
      tilesRef.current = null;
      activeRef.current = null;
      fittedRef.current = false;
    };
  }, []);

  // Teselas según el tema
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    tilesRef.current?.remove();
    const options: L.TileLayerOptions & { referrerPolicy?: ReferrerPolicy } = {
      attribution: TILES.attribution,
      maxZoom: TILES.maxZoom,
      // La política de OSM exige Referer; se fija aunque el sitio ya use esta política.
      referrerPolicy: 'strict-origin-when-cross-origin',
      className: theme === 'dark' ? 'lam-tiles-dark' : 'lam-tiles-light',
    };
    tilesRef.current = L.tileLayer(TILES.url, options).addTo(map);
  }, [theme]);

  // Ruta del plan de SimBrief, debajo de la traza
  useEffect(() => {
    const group = routeRef.current;
    if (!group) return;
    group.clearLayers();
    if (!route || route.length < 2) return;
    const from = airports.find((a) => a.role === 'origin');
    const to = airports.find((a) => a.role === 'destination');
    const fixes = unwrapPath(
      route.map((x) => [x.lat, x.lon] as [number, number]),
      from ? airportLon(from) : startLon,
    );
    const latlngs: L.LatLngTuple[] = [
      ...(from ? [[from.latitude, airportLon(from)] as L.LatLngTuple] : []),
      ...fixes,
      ...(to && fixes.length > 0 ? [[to.latitude, nearLongitude(to.longitude, fixes[fixes.length - 1]![1])] as L.LatLngTuple] : []),
    ];
    L.polyline(latlngs, { color: theme === 'dark' ? '#000' : '#fff', weight: 4, opacity: 0.35, interactive: false }).addTo(group);
    L.polyline(latlngs, { color: '#a78bfa', weight: 2, opacity: 0.95, dashArray: '7 6', interactive: false }).addTo(group);
    route.forEach((x, i) => {
      if (!isLabeledFix(x) || x.ident === from?.icao || x.ident === to?.icao) return;
      L.marker([x.lat, fixes[i]![1]], {
        icon: L.divIcon({ className: '', html: `<div class="lam-fix"><span></span>${escapeHtml(x.ident)}</div>`, iconSize: [0, 0] }),
        keyboard: false,
      })
        .bindTooltip(`<strong>${escapeHtml(x.ident)}</strong>${x.via && x.via !== 'DCT' ? ` · vía ${escapeHtml(x.via)}` : ''}<br>Ruta del plan`, {
          className: 'lam-tip',
          direction: 'top',
          offset: [0, -6],
        })
        .addTo(group);
    });
  }, [route, airports, theme, airportLon, startLon]);

  // Traza
  useEffect(() => {
    const map = mapRef.current;
    const group = trackRef.current;
    if (!map || !group) return;
    group.clearLayers();
    if (points.length < 2) return;
    const latlngs = points.map((p) => L.latLng(p.latitude, p.longitude));

    // Contorno oscuro para que la línea se lea sobre cualquier tesela.
    L.polyline(latlngs, { color: theme === 'dark' ? '#000' : '#fff', weight: 7, opacity: 0.55, interactive: false, lineJoin: 'round' }).addTo(group);
    for (const s of segmentsBy(points, colorMode)) {
      L.polyline(latlngs.slice(s.from, s.to + 1), { color: s.color, weight: 4, opacity: 1, interactive: false, lineJoin: 'round', lineCap: 'round' }).addTo(group);
    }
    // Línea invisible y ancha para detectar el puntero.
    const hit = L.polyline(latlngs, { color: '#000', weight: 22, opacity: 0, lineJoin: 'round' }).addTo(group);
    hit.on('mousemove', (e: L.LeafletMouseEvent) => handlers.current.onHover(nearestIndexByPosition(points, e.latlng.lat, e.latlng.lng)));
    hit.on('mouseout', () => handlers.current.onHover(null));
    hit.on('click', (e: L.LeafletMouseEvent) => handlers.current.onSelect(nearestIndexByPosition(points, e.latlng.lat, e.latlng.lng)));

    if (!fittedRef.current) {
      map.fitBounds(L.latLngBounds(latlngs), { padding: [36, 36] });
      fittedRef.current = true;
    }
  }, [points, colorMode, theme]);

  // Aeropuertos y eventos
  useEffect(() => {
    const group = markersRef.current;
    if (!group) return;
    group.clearLayers();

    for (const a of airports) {
      const tone = a.role === 'origin' ? 'lam-ap-origin' : a.role === 'arrival' ? 'lam-ap-arrival' : 'lam-ap-destination';
      L.marker([a.latitude, airportLon(a)], {
        icon: L.divIcon({ className: '', html: `<div class="lam-ap ${tone}"><span></span>${escapeHtml(a.icao)}</div>`, iconSize: [0, 0] }),
        keyboard: false,
      })
        .bindTooltip(`<strong>${escapeHtml(a.icao)}</strong> · ${escapeHtml(a.name)}<br>${a.role === 'origin' ? 'Salida' : a.role === 'arrival' ? 'Llegada real' : 'Destino'}`, {
          className: 'lam-tip',
          direction: 'top',
          offset: [0, -10],
        })
        .addTo(group);
    }

    for (const m of markers) {
      let lat = m.latitude;
      let lon = m.longitude;
      const near = nearestIndexByTime(times, m.time);
      if (lat === null || lon === null) {
        if (near < 0) continue;
        lat = points[near]!.latitude;
        lon = points[near]!.longitude;
      } else if (near >= 0) {
        // En la misma copia del mapa que la traza.
        lon = nearLongitude(lon, points[near]!.longitude);
      }
      L.marker([lat, lon], {
        icon: L.divIcon({
          className: '',
          html: `<div class="lam-ev" style="--ev:${m.color}">${escapeHtml(m.glyph)}</div>`,
          iconSize: [20, 20],
          iconAnchor: [10, 10],
        }),
        keyboard: false,
        zIndexOffset: m.kind === 'takeoff' || m.kind === 'touchdown' ? 500 : 0,
      })
        .bindTooltip(`<strong>${escapeHtml(m.label)}</strong><br>${escapeHtml(timeText(m.time))}${m.detail ? `<br>${escapeHtml(m.detail)}` : ''}`, {
          className: 'lam-tip',
          direction: 'top',
          offset: [0, -10],
        })
        .on('click', () => {
          const i = nearestIndexByTime(times, m.time);
          if (i >= 0) handlers.current.onSelect(i);
        })
        .addTo(group);
    }
  }, [airports, markers, points, times, timeText, airportLon]);

  // Flechas de viento a lo largo de la ruta (hacia donde sopla, con su velocidad)
  useEffect(() => {
    const group = windRef.current;
    if (!group) return;
    group.clearLayers();
    for (const i of windIndices) {
      const p = points[i];
      if (!p || p.wind_kt == null || p.wind_dir_deg == null) continue;
      const c = pointWind(p);
      const color = c && c.head < 0 ? '#f97316' : '#22c55e';
      L.marker([p.latitude, p.longitude], {
        icon: L.divIcon({
          className: '',
          html: `<div class="lam-wind" style="--w:${color}"><svg viewBox="-8 -8 16 16" width="18" height="18" style="transform:rotate(${Math.round((p.wind_dir_deg + 180) % 360)}deg)" aria-hidden="true"><path d="M0 7 L0 -6 M-3.5 -2 L0 -7 L3.5 -2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg><span>${Math.round(p.wind_kt)}</span></div>`,
          iconSize: [18, 18],
          iconAnchor: [9, 9],
        }),
        keyboard: false,
        interactive: true,
        zIndexOffset: -100,
      })
        .bindTooltip(`<strong>Viento ${escapeHtml(formatWind(p.wind_dir_deg, p.wind_kt))}</strong><br>${formatNumber(p.altitude_ft)} ft${c ? ` · ${escapeHtml(formatWindComponents(c))}` : ''}`, {
          className: 'lam-tip',
          direction: 'top',
          offset: [0, -8],
        })
        .addTo(group);
    }
  }, [windIndices, points]);

  // Punto activo (sincronizado con las gráficas)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const p = activeIndex !== null ? points[activeIndex] : undefined;
    if (!p) {
      activeRef.current?.remove();
      activeRef.current = null;
      return;
    }
    const icon = L.divIcon({
      className: '',
      html: `<div class="lam-plane" style="color:${pointColor(p, colorMode)};transform:rotate(${Math.round(p.heading_deg ?? 0)}deg)">${PLANE_SVG}</div>`,
      iconSize: [28, 28],
      iconAnchor: [14, 14],
    });
    if (!activeRef.current) {
      activeRef.current = L.marker([p.latitude, p.longitude], { icon, interactive: false, keyboard: false, zIndexOffset: 1000 })
        .bindTooltip('', { className: 'lam-tip', direction: 'right', offset: [16, 0], permanent: true })
        .addTo(map);
    } else {
      activeRef.current.setLatLng([p.latitude, p.longitude]).setIcon(icon);
    }
    activeRef.current.setTooltipContent(pointSummary(p, timeText));
  }, [activeIndex, points, colorMode, timeText]);

  // Encuadres pedidos por los botones
  useEffect(() => {
    const map = mapRef.current;
    if (!map || focus.nonce === 0) return;
    if (focus.target === 'route') {
      if (points.length > 1) map.fitBounds(L.latLngBounds(points.map((p) => [p.latitude, p.longitude] as [number, number])), { padding: [36, 36] });
      return;
    }
    if (focus.target === 'point') {
      const p = focus.index !== undefined ? points[focus.index] : undefined;
      if (p) map.setView([p.latitude, p.longitude], Math.max(map.getZoom(), 11));
      return;
    }
    const airport = airports.find((a) => a.role === focus.target);
    if (airport) map.setView([airport.latitude, airportLon(airport)], 14);
  }, [focus, airports, points, airportLon]);

  return <div ref={containerRef} className="lam-map w-full rounded-md border border-line" style={{ height }} role="region" aria-label="Mapa de la trayectoria" />;
}
