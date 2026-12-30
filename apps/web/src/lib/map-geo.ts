// Geometría del mapa alrededor del meridiano 180 (la «división» del mapa).
//
// Leaflet une dos puntos con una recta en el plano: si un vuelo pasa de
// −179.8° a +179.8° de longitud, la línea cruza el mundo entero en vez de
// seguir 0.4° hacia el otro lado. La solución es «desenrollar» las
// longitudes: cada punto se mueve ±360° para quedar a menos de 180° del
// anterior. Leaflet dibuja longitudes fuera de [−180, 180] en la copia
// contigua del mapa, así que la línea sigue de corrido.

/** Longitud en [−180, 180). */
export function normalizeLongitude(lon: number): number {
  const x = (((lon + 180) % 360) + 360) % 360;
  return x - 180;
}

/** La misma longitud movida ±360° para quedar a 180° o menos de `ref`. */
export function nearLongitude(lon: number, ref: number): number {
  // Vueltas enteras: sin cruce, la longitud queda exactamente igual.
  return lon + 360 * Math.round((ref - lon) / 360);
}

/** Longitudes continuas: cada una a 180° o menos de la anterior. La primera se conserva. */
export function continuousLongitudes(lons: readonly number[]): number[] {
  const out: number[] = [];
  for (const lon of lons) out.push(out.length === 0 ? lon : nearLongitude(lon, out[out.length - 1]!));
  return out;
}

/**
 * Traza con longitudes continuas. `anchor` decide qué extremo queda en su
 * longitud original: 'start' (el resto se acomoda detrás) o 'end' (útil en
 * vivo, para que el final quede junto al avión, que se dibuja en [−180, 180]).
 * Si no cruza el meridiano 180 devuelve el mismo arreglo.
 */
export function unwrapTrack<P extends { latitude: number; longitude: number }>(points: readonly P[], anchor: 'start' | 'end' = 'start'): readonly P[] {
  if (points.length < 2) return points;
  const lons = continuousLongitudes(points.map((p) => p.longitude));
  const last = points.length - 1;
  const shift = anchor === 'end' ? normalizeLongitude(points[last]!.longitude) - lons[last]! : 0;
  if (shift === 0 && lons.every((lon, i) => lon === points[i]!.longitude)) return points;
  return points.map((p, i) => ({ ...p, longitude: lons[i]! + shift }));
}

/** Ruta [lat, lon] con longitudes continuas, empezando cerca de `startNear` si se da. */
export function unwrapPath(path: readonly (readonly [number, number])[], startNear?: number): [number, number][] {
  if (path.length === 0) return [];
  const first = startNear === undefined ? path[0]![1] : nearLongitude(path[0]![1], startNear);
  const lons = continuousLongitudes([first, ...path.slice(1).map((p) => p[1])]);
  return path.map((p, i) => [p[0], lons[i]!]);
}

/**
 * Parte una ruta en tramos que no cruzan el meridiano 180, cerrando cada tramo
 * en el borde (±180°) a la latitud interpolada. Para mapas con varios tramos
 * que comparten aeropuertos (tours), donde los marcadores se quedan en [−180, 180].
 */
export function splitAtAntimeridian(path: readonly (readonly [number, number])[]): [number, number][][] {
  const pieces: [number, number][][] = [];
  let current: [number, number][] = [];
  for (const [lat, rawLon] of path) {
    const lon = normalizeLongitude(rawLon) === -180 && rawLon > 0 ? 180 : normalizeLongitude(rawLon);
    const prev = current[current.length - 1];
    if (prev && Math.abs(lon - prev[1]) > 180) {
      // Cruce: distancia hasta el borde por el lado corto.
      const edge = prev[1] > 0 ? 180 : -180;
      const span = 360 - Math.abs(lon - prev[1]);
      const f = span === 0 ? 0 : Math.abs(edge - prev[1]) / span;
      const edgeLat = prev[0] + (lat - prev[0]) * f;
      current.push([edgeLat, edge]);
      pieces.push(current);
      current = [[edgeLat, -edge]];
    }
    current.push([lat, lon]);
  }
  if (current.length > 0) pieces.push(current);
  return pieces;
}
