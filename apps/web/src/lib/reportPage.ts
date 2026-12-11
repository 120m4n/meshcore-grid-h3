import L from 'leaflet';
// ?url fuerza a Vite a devolver la URL cruda como string — sin el
// sufijo, el plugin de assets de Astro envuelve el import en un objeto
// {src, width, height, ...} y Leaflet termina pidiendo "[object Object]".
import markerIcon2x from 'leaflet/dist/images/marker-icon-2x.png?url';
import markerIcon from 'leaflet/dist/images/marker-icon.png?url';
import markerShadow from 'leaflet/dist/images/marker-shadow.png?url';
import { createReport } from './api.ts';
import { CENTER, INITIAL_ZOOM, MIN_ZOOM, MAX_ZOOM } from './mapBounds.ts';
import { showToast } from './toast.ts';
import { parseLatLon, checkLatLon, fieldError } from './coords.ts';
import { watchFilteredPosition } from './geoWatch.ts';

// Vite reescribe las rutas de assets al bundlear — el _getIconUrl por
// defecto de Leaflet asume rutas relativas al HTML servido y rompe en
// build (404 de marker-icon-2x.png/marker-shadow.png). Se reconfigura
// con las URLs ya resueltas por el bundler.
delete (L.Icon.Default.prototype as unknown as { _getIconUrl?: unknown })._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: markerIcon2x,
  iconUrl: markerIcon,
  shadowUrl: markerShadow,
});

if (!localStorage.getItem('token')) {
  window.location.href = '/login';
}

const MESSAGE_MAX = 120;

const latInput = document.getElementById('lat') as HTMLInputElement;
const lonInput = document.getElementById('lon') as HTMLInputElement;

// ============ ubicación en vivo (declarado antes de syncFieldVisibility, que lo usa) ============
const btnGeo = document.getElementById('btn-geo') as HTMLButtonElement;
const BTN_GEO_LABEL = btnGeo.textContent!;
let stopGeoWatch: (() => void) | null = null;

function stopLiveLocation() {
  stopGeoWatch?.();
  stopGeoWatch = null;
  btnGeo.textContent = BTN_GEO_LABEL;
}

// ============ toggle entre los 3 métodos de ubicación ============
const radios = document.querySelectorAll<HTMLInputElement>('input[name="input_method"]');
function currentMethod(): string {
  return document.querySelector<HTMLInputElement>('input[name="input_method"]:checked')!.value;
}
function syncFieldVisibility() {
  const method = currentMethod();
  document.getElementById('coords-fields')!.hidden = method !== 'coords';
  document.getElementById('pluscode-fields')!.hidden = method !== 'pluscode';
  document.getElementById('mapclick-fields')!.hidden = method !== 'mapclick';
  if (method === 'mapclick') ensurePickerMap();
  if (method !== 'coords') stopLiveLocation();
}
radios.forEach((r) => r.addEventListener('change', syncFieldVisibility));

btnGeo.addEventListener('click', () => {
  if (stopGeoWatch) return; // ya está en vivo, no arrancar un segundo watch
  btnGeo.textContent = 'Ubicación en vivo…';
  stopGeoWatch = watchFilteredPosition(
    (pos) => {
      latInput.value = String(pos.coords.latitude);
      lonInput.value = String(pos.coords.longitude);
      validateCoordFields();
    },
    (err) => {
      if (err.code === err.PERMISSION_DENIED) {
        showToast('No se pudo activar la ubicación en vivo: permiso denegado.', 'error');
        stopLiveLocation();
      }
    },
  );
});

// una edición manual de lat/lon corta el watch para no pisar la
// corrección del usuario con la próxima lectura del GPS. Asignar
// `.value` por script (como hace el watch arriba) no dispara 'input',
// así que este listener solo reacciona a ediciones reales del usuario.
latInput.addEventListener('input', stopLiveLocation);
lonInput.addEventListener('input', stopLiveLocation);

// pegar "lat,lon" en el campo de latitud separa ambos valores en sus
// respectivos campos, en vez de dejar el texto crudo en un input numérico.
// Validación en vivo de cada campo (también tras pegar o tipear): marca el campo
// inválido con un mensaje claro en lugar de dejar pasar p.ej. lon 732842049.
function validateCoordFields() {
  latInput.setCustomValidity(fieldError('lat', latInput.value));
  lonInput.setCustomValidity(fieldError('lon', lonInput.value));
}
latInput.addEventListener('input', validateCoordFields);
lonInput.addEventListener('input', validateCoordFields);

// Pegar en lat O lon: un par "lat,lon" se separa en ambos campos y se valida entera
// (formatos con coma decimal, paréntesis, °, lat/lon invertidos, fuera de Colombia);
// un valor suelto se deja pegar y lo valida validateCoordFields.
function onCoordPaste(e: ClipboardEvent) {
  const text = e.clipboardData?.getData('text')?.trim();
  if (!text) return;
  const r = parseLatLon(text);
  if (!r.ok) {
    if (/[,;\s]/.test(text) && /\d.*[,;\s].*\d/.test(text)) { // parece un par, pero malo: no lo pegues
      e.preventDefault();
      showToast(r.error, 'error');
    }
    return;
  }
  e.preventDefault();
  latInput.value = String(r.lat);
  lonInput.value = String(r.lon);
  validateCoordFields();
  stopLiveLocation();
}
latInput.addEventListener('paste', onCoordPaste);
lonInput.addEventListener('paste', onCoordPaste);

// ============ mini-mapa "clic en el mapa" (carga perezosa) ============
let pickerMap: L.Map | null = null;
let pickerMarker: L.Marker | null = null;

function ensurePickerMap() {
  if (pickerMap) return;
  pickerMap = L.map('map-picker', {
    center: CENTER,
    zoom: INITIAL_ZOOM,
    minZoom: MIN_ZOOM,
    maxZoom: MAX_ZOOM,
  });
  L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}', {
    attribution: 'Esri, HERE, Garmin, &copy; OpenStreetMap contributors',
  }).addTo(pickerMap);

  pickerMap.on('click', (e: L.LeafletMouseEvent) => {
    const { lat, lng } = e.latlng;
    latInput.value = String(lat);
    lonInput.value = String(lng);
    validateCoordFields();
    if (pickerMarker) {
      pickerMarker.setLatLng(e.latlng);
    } else {
      pickerMarker = L.marker(e.latlng).addTo(pickerMap!);
    }
    const confirm = document.getElementById('picker-confirm')!;
    confirm.textContent = `Ubicación seleccionada: ${lat.toFixed(5)}, ${lng.toFixed(5)}`;
  });

  // el contenedor estaba oculto (display:none) al crear el mapa —
  // Leaflet mide el tamaño mal en ese caso, hay que recalcular.
  setTimeout(() => pickerMap!.invalidateSize(), 0);
}

// ============ contador de caracteres de la observación ============
const messageInput = document.getElementById('message') as HTMLTextAreaElement;
const messageCount = document.getElementById('message-count')!;
function updateMessageCount() {
  messageCount.textContent = `${messageInput.value.length}/${MESSAGE_MAX}`;
}
messageInput.addEventListener('input', updateMessageCount);
updateMessageCount();

// ============ submit ============
const submitBtn = document.querySelector<HTMLButtonElement>('#report-form button[type="submit"]')!;
const submitLabel = submitBtn.textContent!;

document.getElementById('report-form')!.addEventListener('submit', async (e) => {
  e.preventDefault();
  const method = currentMethod();

  if (method === 'mapclick' && (!latInput.value || !lonInput.value)) {
    showToast('Hacé clic en el mini-mapa para elegir la ubicación.', 'error');
    return;
  }

  const displayName = (document.getElementById('reporter_display_name') as HTMLInputElement).value.trim();

  const payload: Parameters<typeof createReport>[0] = {
    signal_quality: (document.getElementById('signal_quality') as HTMLSelectElement).value,
    message: messageInput.value,
  };
  if (displayName) payload.reporter_display_name = displayName;

  if (method === 'pluscode') {
    payload.plus_code = (document.getElementById('plus_code') as HTMLInputElement).value.trim().toUpperCase();
  } else {
    const c = checkLatLon(parseFloat(latInput.value), parseFloat(lonInput.value));
    if (!c.ok) {
      showToast(c.error, 'error');
      return;
    }
    payload.lat = c.lat;
    payload.lon = c.lon;
  }

  submitBtn.disabled = true;
  submitBtn.setAttribute('aria-busy', 'true');
  submitBtn.textContent = 'Enviando…';
  try {
    await createReport(payload);
    showToast('Reporte enviado. Pendiente de aprobación.', 'success');
    (document.getElementById('report-form') as HTMLFormElement).reset();
    validateCoordFields();
    syncFieldVisibility();
    stopLiveLocation();
    updateMessageCount();
  } catch (err: any) {
    showToast(err.message || 'No se pudo enviar el reporte.', 'error');
  } finally {
    submitBtn.disabled = false;
    submitBtn.removeAttribute('aria-busy');
    submitBtn.textContent = submitLabel;
  }
});
