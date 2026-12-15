import { OpenLocationCode } from 'open-location-code';
import { inColombia } from '../mapBounds.ts';

// Plus Code, Geohash y Maidenhead: celdas rectangulares en lat/lon. Solo sirven
// para nombrar una zona (herramienta «Zona»); nada de esto se guarda ni toca
// las celdas H3 de calidad de señal.

export type ZoneType = 'olc' | 'geohash' | 'maidenhead';
export type Bounds = { south: number; west: number; north: number; east: number };
export type Zone = { type: ZoneType; code: string; bounds: Bounds };

export const ZONE_LABEL: Record<ZoneType, string> = {
  olc: 'Plus Code',
  geohash: 'Geohash',
  maidenhead: 'Maidenhead',
};

// Tamaño fijo para la posición del usuario (~275 m · ~1,2×0,6 km · ~925×463 m).
export const DEFAULT_PRECISION: Record<ZoneType, number> = { olc: 8, geohash: 6, maidenhead: 8 };

const olc = new OpenLocationCode();

// ---- Geohash: bisección alternada (lon primero), 5 bits por carácter ----
const B32 = '0123456789bcdefghjkmnpqrstuvwxyz';

function geohashEncode(lat: number, lon: number, len: number): string {
  let [s, n, w, e] = [-90, 90, -180, 180];
  let out = '';
  let bits = 0;
  let idx = 0;
  let evenBit = true; // true = lon
  while (out.length < len) {
    if (evenBit) {
      const mid = (w + e) / 2;
      if (lon >= mid) { idx = idx * 2 + 1; w = mid; } else { idx *= 2; e = mid; }
    } else {
      const mid = (s + n) / 2;
      if (lat >= mid) { idx = idx * 2 + 1; s = mid; } else { idx *= 2; n = mid; }
    }
    evenBit = !evenBit;
    if (++bits === 5) { out += B32[idx]; bits = 0; idx = 0; }
  }
  return out;
}

function geohashBounds(code: string): Bounds {
  let [s, n, w, e] = [-90, 90, -180, 180];
  let evenBit = true;
  for (const ch of code.toLowerCase()) {
    const v = B32.indexOf(ch);
    for (let b = 4; b >= 0; b--) {
      const bit = (v >> b) & 1;
      if (evenBit) { const mid = (w + e) / 2; if (bit) w = mid; else e = mid; }
      else { const mid = (s + n) / 2; if (bit) s = mid; else n = mid; }
      evenBit = !evenBit;
    }
  }
  return { south: s, west: w, north: n, east: e };
}

// ---- Maidenhead: campo 20°×10° (A–R), cuadro 2°×1°, subcuadro 5′×2,5′ (a–x), extendido 30″×15″ ----
// Divisores por par de caracteres: [lon, lat] en pasos sucesivos.
const MH_STEPS: [number, number][] = [[20, 10], [2, 1], [2 / 24, 1 / 24], [2 / 240, 1 / 240]];
const MH_RADIX = [18, 10, 24, 10];

function maidenheadEncode(lat: number, lon: number, len: number): string {
  let x = lon + 180;
  let y = lat + 90;
  let out = '';
  for (let i = 0; i < len / 2; i++) {
    const [dx, dy] = MH_STEPS[i];
    const ix = Math.min(MH_RADIX[i] - 1, Math.floor(x / dx));
    const iy = Math.min(MH_RADIX[i] - 1, Math.floor(y / dy));
    x -= ix * dx;
    y -= iy * dy;
    const base = i === 0 ? 'A' : 'a';
    out += i % 2 === 0
      ? String.fromCharCode(base.charCodeAt(0) + ix) + String.fromCharCode(base.charCodeAt(0) + iy)
      : `${ix}${iy}`;
  }
  return out;
}

function maidenheadBounds(code: string): Bounds {
  let west = -180;
  let south = -90;
  let dx = 0;
  let dy = 0;
  for (let i = 0; i < code.length / 2; i++) {
    const a = code[i * 2];
    const b = code[i * 2 + 1];
    const ix = i % 2 === 0 ? a.toLowerCase().charCodeAt(0) - 97 : Number(a);
    const iy = i % 2 === 0 ? b.toLowerCase().charCodeAt(0) - 97 : Number(b);
    [dx, dy] = MH_STEPS[i];
    west += ix * dx;
    south += iy * dy;
  }
  return { south, west, north: south + dy, east: west + dx };
}

// Mayúsculas en campo y subcuadro quedan en minúscula (convención): "FJ34ab12"
function normMaidenhead(code: string): string {
  return code.slice(0, 2).toUpperCase() + code.slice(2).toLowerCase();
}

// ---- API ----
export function encodeZone(type: ZoneType, lat: number, lon: number, precision = DEFAULT_PRECISION[type]): Zone {
  if (type === 'geohash') {
    const code = geohashEncode(lat, lon, precision);
    return { type, code, bounds: geohashBounds(code) };
  }
  if (type === 'maidenhead') {
    const code = maidenheadEncode(lat, lon, precision);
    return { type, code, bounds: maidenheadBounds(code) };
  }
  const code = olc.encode(lat, lon, precision);
  const a = olc.decode(code);
  return { type, code, bounds: { south: a.latitudeLo, west: a.longitudeLo, north: a.latitudeHi, east: a.longitudeHi } };
}

export function zoneCenter(b: Bounds): [number, number] {
  return [(b.south + b.north) / 2, (b.west + b.east) / 2];
}

const RE_MAIDENHEAD = /^[A-Ra-r]{2}(\d\d([A-Xa-x]{2}(\d\d)?)?)?$/;
const RE_GEOHASH = /^[0-9b-hjkmnp-zB-HJKMNP-Z]{3,12}$/; // sin a, i, l, o

// Reconoce Plus Code (lleva '+'), Maidenhead y geohash. Geohash y Maidenhead
// pueden coincidir en forma (p.ej. "jn58td"): gana el que cae en Colombia
// (geohash empieza por d/6, Maidenhead por E|F + I|J|K, así que no se pisan).
export function parseZone(raw: string): Zone | null {
  const text = raw.trim();
  if (!text) return null;
  const candidates: Zone[] = [];
  if (text.includes('+')) {
    const code = text.toUpperCase();
    if (olc.isValid(code) && olc.isFull(code)) {
      const a = olc.decode(code);
      candidates.push({ type: 'olc', code, bounds: { south: a.latitudeLo, west: a.longitudeLo, north: a.latitudeHi, east: a.longitudeHi } });
    }
  } else {
    if (RE_MAIDENHEAD.test(text)) {
      const code = normMaidenhead(text);
      candidates.push({ type: 'maidenhead', code, bounds: maidenheadBounds(code) });
    }
    if (RE_GEOHASH.test(text)) {
      const code = text.toLowerCase();
      candidates.push({ type: 'geohash', code, bounds: geohashBounds(code) });
    }
  }
  return candidates.find((z) => inColombia(...zoneCenter(z.bounds))) ?? null;
}
