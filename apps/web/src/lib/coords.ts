import { COLOMBIA_BOUNDS, inColombia } from './mapBounds.ts';

// Única puerta de entrada para coordenadas escritas o PEGADAS por el usuario
// (buscador del mapa y formulario /reportar). El backend vuelve a validar
// (h3util.ResolveLatLon): esto solo da un error claro antes de enviar.

export type LatLon = { lat: number; lon: number };
export type ParseResult = ({ ok: true } & LatLon) | { ok: false; error: string };

const [[MIN_LAT, MIN_LON], [MAX_LAT, MAX_LON]] = COLOMBIA_BOUNDS;
const NUM = /^[+-]?\d+(?:\.\d+)?$/;

// "7.12,-73.13" · "7.12, -73.13" · "7.12 -73.13" · "7,12; -73,13" · "(7.12, -73.13)" · "7.12°, -73.13°"
export function parseLatLon(raw: string): ParseResult {
  const text = raw.replace(/[()[\]°]/g, ' ').trim();
  if (!text) return { ok: false, error: 'Escribí o pegá lat,lon (ej: 7.12,-73.13)' };
  let parts: string[];
  if (text.includes(';')) parts = text.split(';').map((s) => s.replace(/\s+/g, '').replace(',', '.'));
  else if ((text.match(/,/g) ?? []).length === 1 && /,\s*[+-]?\d/.test(text) && !/\d,\d+\s+[+-]?\d/.test(text)) {
    parts = text.split(',').map((s) => s.trim());
  } else parts = text.split(/\s+/).map((s) => s.replace(',', '.')); // "7,12 -73,13" (coma decimal)
  if (parts.length !== 2 || !parts.every((p) => NUM.test(p))) {
    return { ok: false, error: 'Formato inválido — usá lat,lon (ej: 7.12,-73.13)' };
  }
  return checkLatLon(Number(parts[0]), Number(parts[1]));
}

// Valida números ya separados (campos lat/lon del formulario).
export function checkLatLon(lat: number, lon: number): ParseResult {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return { ok: false, error: 'Coordenadas inválidas' };
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    return { ok: false, error: `Valor imposible (${lat}, ${lon}): ¿falta el punto decimal? Ej: -73.28, no -7328` };
  }
  if (inColombia(lat, lon)) return { ok: true, lat, lon };
  if (inColombia(lon, lat)) return { ok: false, error: 'Parece que invertiste latitud y longitud (en Colombia: lat ≈ 7, lon ≈ -73)' };
  return { ok: false, error: `Fuera de Colombia (lat ${MIN_LAT} a ${MAX_LAT}, lon ${MIN_LON} a ${MAX_LON})` };
}

// Mensaje de un campo suelto, para setCustomValidity ('' = válido).
export function fieldError(kind: 'lat' | 'lon', value: string): string {
  if (value.trim() === '') return '';
  const v = Number(value);
  if (!Number.isFinite(v)) return 'Número inválido';
  const [min, max] = kind === 'lat' ? [MIN_LAT, MAX_LAT] : [MIN_LON, MAX_LON];
  if (Math.abs(v) > (kind === 'lat' ? 90 : 180)) return '¿Falta el punto decimal? Ej: -73.28';
  return v < min || v > max ? `Fuera de Colombia (${min} a ${max})` : '';
}
