import L from 'leaflet';
import { showToast } from '../toast.ts';
import { parseLatLon } from '../coords.ts';
import { map } from './setup.ts';
import { setTempPoint } from './tempPoint.ts';

// Zoom fijo al navegar, igual al que usa geolocalización en vivo
// (testCells.ts) para consistencia visual entre "ir a mi ubicación" e
// "ir a estas coordenadas".
const TARGET_ZOOM = 16;

// Incrementado en cada búsqueda válida — el callback de moveend de una
// búsqueda vieja se descarta si para cuando corre ya hay una más nueva
// en vuelo (flyTo interrumpido por un segundo pegado rápido).
let searchToken = 0;

function goToCoords(rawText: string) {
  const r = parseLatLon(rawText);
  if (!r.ok) {
    showToast(r.error, 'error');
    return;
  }
  const { lat, lon } = r;

  const token = ++searchToken;
  map.flyTo([lat, lon], TARGET_ZOOM);
  map.once('moveend', () => {
    if (token !== searchToken) return; // una búsqueda más nueva ya interrumpió esta animación
    setTempPoint(L.latLng(lat, lon)); // se ajusta a una repetidora cercana
  });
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
