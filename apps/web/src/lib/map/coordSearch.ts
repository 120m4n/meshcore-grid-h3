import L from 'leaflet';
import { showToast } from '../toast.ts';
import { parseLatLon } from '../coords.ts';
import { map } from './setup.ts';
import { setTempPoint } from './tempPoint.ts';
import { parseZone, encodeZone, zoneCenter } from './gridSystems.ts';
import { getZoneType, showZone } from './zoneTool.ts';

// Zoom fijo al navegar, igual al que usa geolocalización en vivo
// (testCells.ts) para consistencia visual entre "ir a mi ubicación" e
// "ir a estas coordenadas".
const TARGET_ZOOM = 16;

// Incrementado en cada búsqueda válida — el callback de moveend de una
// búsqueda vieja se descarta si para cuando corre ya hay una más nueva
// en vuelo (flyTo interrumpido por un segundo pegado rápido).
let searchToken = 0;

function flyThenPoint(lat: number, lon: number, zoom = TARGET_ZOOM) {
  const token = ++searchToken;
  map.flyTo([lat, lon], zoom);
  map.once('moveend', () => {
    if (token !== searchToken) return; // una búsqueda más nueva ya interrumpió esta animación
    setTempPoint(L.latLng(lat, lon)); // se ajusta a una repetidora cercana
  });
}

// Acepta lat,lon, Plus Code, Geohash o Maidenhead. Con la herramienta «Zona»
// encendida además dibuja la huella (lat,lon usa el tipo elegido; un código
// dibuja la suya, con su propio tamaño).
function goToCoords(rawText: string) {
  const r = parseLatLon(rawText);
  if (r.ok) {
    showZone(encodeZone(getZoneType(), r.lat, r.lon));
    flyThenPoint(r.lat, r.lon);
    return;
  }
  const z = parseZone(rawText);
  if (!z) {
    const looksNumeric = /^[\d\s.,;()°+-]+$/.test(rawText);
    showToast(looksNumeric ? r.error : 'Formato no reconocido — usá lat,lon, Plus Code, Geohash o Maidenhead', 'error');
    return;
  }
  showZone(z);
  const [lat, lon] = zoneCenter(z.bounds);
  flyThenPoint(lat, lon);
}

export function initCoordSearch() {
  const input = document.getElementById('coord-input') as HTMLInputElement;
  const btnGo = document.getElementById('btn-coord-go') as HTMLButtonElement;

  input.addEventListener('paste', (e) => {
    const text = e.clipboardData?.getData('text')?.trim();
    if (!text) return;
    e.preventDefault(); // siempre: nunca dejar texto crudo sin validar en el campo
    input.value = text;
    goToCoords(text); // muestra el error claro si el pegado es inválido
  });

  input.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    goToCoords(input.value);
  });

  btnGo.addEventListener('click', () => {
    goToCoords(input.value);
  });
}
