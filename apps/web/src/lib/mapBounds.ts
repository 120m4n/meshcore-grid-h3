// Encuadre compartido por todos los mapas Leaflet de la app (mapa público,
// selector del formulario de reporte y /informacion). La red cubre toda
// Colombia: la vista inicial es el país entero (zoom 6) y NO hay maxBounds,
// el usuario puede panear libremente; al cargar, el mapa público hace
// fitBounds sobre las celdas aceptadas (ver map/realCells.ts).
export const CENTER: [number, number] = [4.57, -74.3]; // centro aproximado de Colombia
export const INITIAL_ZOOM = 6;
export const MIN_ZOOM = 5;
export const MAX_ZOOM = 17;
// Rectángulo holgado sobre Colombia: SOLO para validar coordenadas escritas a
// mano (coordSearch.ts); nunca para limitar el paneo del mapa.
export const COLOMBIA_BOUNDS: [[number, number], [number, number]] = [
  [-5, -82], // suroeste
  [14, -66], // noreste
];
// ¿Cae (lat, lon) dentro del rectángulo de Colombia? Se usa para que una celda con
// coordenadas corruptas (p.ej. lon 732842049 → H3 la envuelve a 129°) no arrastre
// el fitBounds hasta otro océano; esas celdas se siguen dibujando, solo no encuadran.
export function inColombia(lat: number, lon: number): boolean {
  const [[minLat, minLon], [maxLat, maxLon]] = COLOMBIA_BOUNDS;
  return lat >= minLat && lat <= maxLat && lon >= minLon && lon <= maxLon;
}
export const H3_RESOLUTION = 8; // debe igualar H3_RESOLUTION del backend
