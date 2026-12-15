import L from 'leaflet';
import { map } from './setup.ts';
import { showToast } from '../toast.ts';
import { inColombia } from '../mapBounds.ts';
import { startUserLocationDisplay, getSmoothedLatLng, onUserLocationUpdate } from './geolocation.ts';
import { encodeZone, ZONE_LABEL, type Zone, type ZoneType } from './gridSystems.ts';

// Herramienta «Zona»: dibuja la huella de la celda Plus Code / Geohash /
// Maidenhead donde está el usuario (o de un código buscado) para nombrar zonas.
// No toca reportes ni celdas H3 y no guarda nada.

let enabled = false;
let type: ZoneType = 'olc';
let current: Zone | null = null;
const layer = L.layerGroup();

export function isZoneEnabled(): boolean {
  return enabled;
}
export function getZoneType(): ZoneType {
  return type;
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

function render(): void {
  layer.clearLayers();
  const out = $<HTMLElement>('zone-readout');
  $<HTMLButtonElement>('btn-zone-copy').hidden = !current;
  if (!current) {
    out.textContent = '—';
    return;
  }
  const b = current.bounds;
  L.rectangle([[b.south, b.west], [b.north, b.east]], {
    pane: 'zone', color: '#f5a524', weight: 2, fillColor: '#f5a524', fillOpacity: 0.12, interactive: false,
  }).bindTooltip(current.code, { permanent: true, direction: 'center', className: 'zone-label' }).addTo(layer);
  out.textContent = `${ZONE_LABEL[current.type]}: ${current.code}`;
}

// Huella de la posición viva con el tipo elegido; solo redibuja si cambia la celda.
function refreshFromUser(): void {
  const p = getSmoothedLatLng();
  if (!enabled || !p) return;
  if (!inColombia(p.lat, p.lng)) {
    current = null;
    render();
    return;
  }
  const z = encodeZone(type, p.lat, p.lng);
  if (current && current.type === z.type && current.code === z.code) return;
  current = z;
  render();
}

// Huella de un código/coordenada buscada (solo con la herramienta encendida).
export function showZone(z: Zone): void {
  if (!enabled) return;
  type = z.type; // el selector refleja el tipo de la huella mostrada
  $<HTMLSelectElement>('zone-type').value = z.type;
  current = z;
  render();
}

function setEnabled(on: boolean): void {
  enabled = on;
  $<HTMLButtonElement>('btn-zone').textContent = on ? 'Zona: ON' : 'Zona: OFF';
  $<HTMLButtonElement>('btn-zone').setAttribute('aria-pressed', String(on));
  $<HTMLElement>('zone-controls').hidden = !on;
  if (!on) {
    current = null;
    layer.clearLayers();
    return;
  }
  layer.addTo(map);
  // El permiso se pide aquí (acción del usuario), nunca al cargar la página.
  if (!navigator.geolocation) showToast('Tu navegador no soporta geolocalización', 'error');
  else startUserLocationDisplay(false);
  refreshFromUser();
  render();
}

export function initZoneTool(): void {
  map.createPane('zone').style.zIndex = '450';
  onUserLocationUpdate(refreshFromUser);
  $<HTMLButtonElement>('btn-zone').addEventListener('click', () => setEnabled(!enabled));
  const sel = $<HTMLSelectElement>('zone-type');
  sel.addEventListener('change', () => {
    type = sel.value as ZoneType;
    current = null;
    refreshFromUser();
    render();
  });
  $<HTMLButtonElement>('btn-zone-copy').addEventListener('click', async () => {
    if (!current) return;
    try {
      await navigator.clipboard.writeText(current.code);
      showToast(`Copiado: ${current.code}`, 'success');
    } catch {
      showToast('No se pudo copiar', 'error');
    }
  });
}
