// Convierte un tipo de SimBrief (inputs.airframes.json) a una fila de aircraft_type_library.

export interface SimbriefAirframe {
  airframe_options?: { cat?: string; maxcargo?: number | string; wgtunits?: string } | null;
}

export interface SimbriefAircraft {
  aircraft_id?: string;
  aircraft_icao?: string;
  aircraft_name?: string;
  aircraft_engines?: string;
  aircraft_passengers?: number | string;
  aircraft_mtow_kgs?: number | string;
  aircraft_speed?: string;
  aircraft_ceiling?: number | string;
  aircraft_thrust_shp?: number | string | false;
  aircraft_is_cargo?: boolean;
  stats_popularity?: number;
  stats_updated?: string;
  airframes?: SimbriefAirframe[];
}

export interface LibraryRow {
  id: string;
  icao_code: string;
  name: string;
  manufacturer: string;
  model: string;
  engines: string | null;
  wake_category: 'L' | 'M' | 'H' | 'J';
  engine_type: 'jet' | 'turboprop' | 'piston';
  max_passengers: number | null;
  max_cargo_kg: number | null;
  mtow_kg: number | null;
  cruise_speed_kts: number | null;
  speed_text: string | null;
  ceiling_ft: number | null;
  is_cargo: boolean;
  popularity: number;
  source_updated_at: string | null;
}

/** Fabricante por el inicio del nombre que usa SimBrief. Gana la primera regla que coincide. */
const MAKERS: [RegExp, string, boolean][] = [
  // [patrón del nombre, fabricante, quitar el patrón del modelo]
  [/^(A2\d\d|A3\d\d)/, 'Airbus', false],
  [/^B7\d\d/, 'Boeing', false],
  [/^C-17/, 'Boeing', false],
  [/^ATR-/, 'ATR', false],
  [/^(Antonov|Ilyushin|Fokker|Cessna|Piper|Pilatus|Diamond|Cirrus|Tecnam|Douglas|Curtiss|Saab|Short|Let|Avro|Vickers|NAMC|Dornier|Learjet|Eclipse|Hawker|Transall|Aerostar|Commander|Beechcraft)\b/, '', true],
  [/^(Beech )/, 'Beechcraft', true],
  [/^(King Air|Bonanza|Baron|Duke|Grand Duke|Turbine Duke|Starship|B1900)/, 'Beechcraft', false],
  [/^(Citation|C510|C404|Sovereign|Latitude|Longitude)/, 'Cessna', false],
  [/^(Challenger|Global|CRJ-)/, 'Bombardier', false],
  [/^(DHC8-|Beaver|Twin Otter|Dash 7)/, 'De Havilland Canada', false],
  [/^(ERJ-|EMB-|Legacy|Lineage|Phenom)/, 'Embraer', false],
  [/^GLF\./, 'Gulfstream', false],
  [/^Falcon/, 'Dassault', false],
  [/^(L-0|L-1|L1011|C-130)/, 'Lockheed', false],
  [/^(MD-|DC-)/, 'McDonnell Douglas', false],
  [/^BAe\b/, 'BAe', true],
  [/^BN-2/, 'Britten-Norman', false],
  [/^C-212/, 'CASA', false],
  [/^C919/, 'COMAC', false],
  [/^MU-2/, 'Mitsubishi', false],
  [/^P\.180/, 'Piaggio', false],
  [/^Superjet/, 'Sukhoi', false],
  [/^Tu-/, 'Tupolev', false],
  [/^Yak-/, 'Yakovlev', false],
  [/^(TBM|Kodiak)/, 'Daher', false],
  [/^Hondajet/, 'Honda', false],
  [/^Vision Jet/, 'Cirrus', false],
  [/^Metroliner/, 'Fairchild', false],
  [/^Eviation/, 'Eviation', true],
];

export function splitName(name: string): { manufacturer: string; model: string } {
  const text = name.trim().replace(/\s+/g, ' ');
  for (const [re, maker, strip] of MAKERS) {
    const m = text.match(re);
    if (!m) continue;
    const manufacturer = maker || m[1];
    let model = strip ? text.slice(m[0].length).trim() : text;
    // Boeing: «B737-800» → «737-800», como en el catálogo.
    if (manufacturer === 'Boeing' && /^B7\d\d/.test(model)) model = model.slice(1);
    return { manufacturer, model: model || text };
  }
  const [first, ...rest] = text.split(' ');
  return rest.length ? { manufacturer: first, model: rest.join(' ') } : { manufacturer: 'Otro', model: text };
}

// Motores de pistón: Lycoming/Continental (IO-360, TSIO-520, TSIOL-550, TEO-540…), radiales (R-2800),
// diésel (AE300, AE 330) y Rotax.
const PISTON = /(^|[\s&])(L?T?S?IOL?|GTSIO|TIO|TEO|O|R|CD)-?\s?\d|AE ?3\d\d|ROTAX/i;
// Tipos de hélice que SimBrief publica sin motor.
const ENGINE_OVERRIDES: Record<string, 'piston' | 'turboprop'> = { DHC2: 'piston', C404: 'piston', C30J: 'turboprop' };

/** Reactor salvo que SimBrief dé potencia al eje (shp) o la velocidad en KIAS: entonces hélice, de pistón o turbohélice. */
export function engineType(id: string, engines: string, shp: unknown, speed: string): 'jet' | 'turboprop' | 'piston' {
  if (ENGINE_OVERRIDES[id]) return ENGINE_OVERRIDES[id];
  if (!shp && !/KIAS/i.test(speed)) return 'jet';
  return PISTON.test(engines.trim()) ? 'piston' : 'turboprop';
}

function num(value: unknown): number | null {
  const n = typeof value === 'number' ? value : Number.parseFloat(String(value ?? ''));
  return Number.isFinite(n) ? n : null;
}

/** Velocidad de crucero aproximada (TAS) desde «Mach 0.78» o «240 KIAS». */
export function cruiseKts(speed: string, ceiling: number | null): number | null {
  const mach = speed.match(/Mach\s*([0-9.]+)/i);
  if (mach) return Math.round(Number(mach[1]) * 573.6);
  const kias = speed.match(/([0-9.]+)\s*KIAS/i);
  if (kias) {
    const altitude = Math.min(ceiling ?? 10000, 25000) * 0.75;
    return Math.round(Number(kias[1]) * (1 + 0.015 * (altitude / 1000)));
  }
  return null;
}

function mostCommon(values: string[]): string | null {
  const counts = new Map<string, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  let best: string | null = null;
  let max = 0;
  for (const [v, c] of counts) if (c > max) [best, max] = [v, c];
  return best;
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

const clamp = (n: number | null, min: number, max: number) => (n === null ? null : n < min || n > max ? null : Math.round(n));

export function toLibraryRow(key: string, a: SimbriefAircraft): LibraryRow | null {
  const id = String(a.aircraft_id ?? key).trim().toUpperCase();
  const icao = String(a.aircraft_icao ?? '').trim().toUpperCase();
  const name = String(a.aircraft_name ?? '').trim().replace(/\s+/g, ' ');
  if (!/^[A-Z0-9_-]{2,20}$/.test(id) || !/^[A-Z][A-Z0-9]{1,3}$/.test(icao) || icao === 'ZZZZ' || name.length < 2) return null;

  const { manufacturer, model } = splitName(name);
  const engines = a.aircraft_engines ? String(a.aircraft_engines).trim() : '';
  const ceiling = num(a.aircraft_ceiling);
  const mtow = num(a.aircraft_mtow_kgs);
  const frames = a.airframes ?? [];

  const cat = mostCommon(frames.map((f) => String(f.airframe_options?.cat ?? '').toUpperCase()).filter((c) => ['L', 'M', 'H', 'J'].includes(c)));
  const wake = (cat ?? (mtow === null ? 'M' : mtow <= 7000 ? 'L' : mtow < 136000 ? 'M' : 'H')) as LibraryRow['wake_category'];

  const cargoKg = median(
    frames
      .map((f) => {
        const value = num(f.airframe_options?.maxcargo);
        if (!value || value <= 0) return null;
        return String(f.airframe_options?.wgtunits ?? 'KGS').toUpperCase() === 'LBS' ? value * 0.45359237 : value;
      })
      .filter((v): v is number => v !== null),
  );

  const speedText = String(a.aircraft_speed ?? '').trim();
  return {
    id,
    icao_code: icao,
    name: name.slice(0, 80),
    manufacturer: manufacturer.slice(0, 60),
    model: model.slice(0, 80),
    engines: engines ? engines.slice(0, 80) : null,
    wake_category: wake,
    engine_type: engineType(id, engines === 'false' ? '' : engines, a.aircraft_thrust_shp, speedText),
    max_passengers: clamp(num(a.aircraft_passengers), 0, 900),
    max_cargo_kg: clamp(cargoKg, 0, 300000),
    mtow_kg: clamp(mtow, 0, 700000),
    cruise_speed_kts: clamp(cruiseKts(speedText, ceiling), 60, 700),
    speed_text: speedText ? speedText.slice(0, 40) : null,
    ceiling_ft: clamp(ceiling, 0, 70000),
    is_cargo: a.aircraft_is_cargo === true,
    popularity: num(a.stats_popularity) ?? 0,
    source_updated_at: a.stats_updated && !Number.isNaN(Date.parse(a.stats_updated)) ? a.stats_updated : null,
  };
}
