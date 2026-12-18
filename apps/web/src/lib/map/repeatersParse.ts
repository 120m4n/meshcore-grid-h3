// Parseo y validación de data/MeshAzimuth-repetidores.json — sin Leaflet,
// para poder chequearlo con node (ver repeatersCheck.mjs).
import { inColombia } from '../mapBounds.ts';

export interface RepeaterProps { name: string; hashPrefix: string }
export interface RepeaterFeature {
  type: 'Feature';
  geometry: { type: 'Point'; coordinates: [number, number] }; // [lon, lat]
  properties: RepeaterProps;
}
export interface RepeaterCollection { type: 'FeatureCollection'; features: RepeaterFeature[] }

// 0,0 = repetidora registrada pero sin coordenadas aún: no va en el mapa (caería en el Golfo de Guinea),
// se muestra flotante en pantalla (ver floatingDock.ts) hasta que tenga coordenadas reales.
export const isUnplaced = (lat: number, lon: number) => lat === 0 && lon === 0;

// Devuelve null si la raíz no es un array; descarta ítems inválidos y
// cuenta cuántos para que el llamador los reporte.
export function parseRepeaters(raw: unknown): { fc: RepeaterCollection; skipped: number; unplaced: RepeaterProps[] } | null {
  if (!Array.isArray(raw)) return null;
  const features: RepeaterFeature[] = [];
  const unplaced: RepeaterProps[] = [];
  let skipped = 0;
  for (const r of raw) {
    const { latitude: lat, longitude: lon, name, hashPrefix } = (r ?? {}) as Record<string, unknown>;
    if (
      typeof lat !== 'number' || typeof lon !== 'number' ||
      !Number.isFinite(lat) || !Number.isFinite(lon) ||
      (!isUnplaced(lat, lon) && !inColombia(lat, lon)) || // invertidas o fuera de Colombia: se descartan
      typeof name !== 'string' || !name.trim() ||
      typeof hashPrefix !== 'string'
    ) { skipped++; continue; }
    const props = { name: name.trim(), hashPrefix: hashPrefix.trim().toUpperCase() };
    if (isUnplaced(lat, lon)) { unplaced.push(props); continue; }
    features.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [lon, lat] },
      properties: props,
    });
  }
  return { fc: { type: 'FeatureCollection', features }, skipped, unplaced };
}
