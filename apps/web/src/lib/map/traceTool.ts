import L from 'leaflet';
import { map, repeatersLayer } from './setup.ts';
import { ANTENA, setDock, dockItem } from './floatingDock.ts';
import { getSmoothedLatLng } from './geolocation.ts';
import { showToast } from '../toast.ts';
import {
  parseRed, resolveHash, searchByName, rankOptions, composeChain, NIVEL_TEXTO,
  type Red, type NivelTramo, type Rep,
} from '../trace/redData.ts';

// Herramienta «Trace»: el usuario hace clic en repetidoras (o las busca) y arma un
// trace de varios tramos para pegar en MeshCore One. Lee /data/red.json (contrato
// en meshcore_telegram/docs/RED_JSON.md); no calcula rutas, solo las ordena y une.
// Los nombres los anuncia cada equipo: SIEMPRE textContent, nunca innerHTML.

const URL_RED = '/data/red.json'; // prod: infra/web-data/red.json · dev: apps/web/public/data/
const COLOR: Record<NivelTramo, string> = { A: '#34d7c0', B: '#b388ff', C: '#8ea3b8', S: '#ff8a65' };
const LINE: Record<NivelTramo, L.PolylineOptions> = {
  A: { weight: 5 },
  B: { weight: 4, dashArray: '10 8' },
  C: { weight: 3, dashArray: '2 8', lineCap: 'round' },
  S: { weight: 3, dashArray: '6 6' },
};

let red: Red | null = null;
let chain: string[] = [];
let showC = false;
let mirror: boolean | null = null; // null = automático: vuelta en espejo salvo en anillos
let open = false;
let loading = false;
let hadAntennas = false; // la capa «Repetidoras» (otra lista, otras posiciones) se oculta mientras Trace está abierto

const baseLayer = L.layerGroup();
const routeLayer = L.layerGroup();
const previewLayer = L.layerGroup();

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
const nombre = (id: string) => red?.reps.get(id)?.nombre ?? id;
const pos = (r: Rep | undefined): L.LatLngTuple | null => (r && r.lat !== null && r.lon !== null ? [r.lat, r.lon] : null);
// Distancia desde tu ubicación (📍) a una repetidora con posición; '' si el 📍 está apagado.
function dist(r: Rep | undefined): number | null {
  const me = getSmoothedLatLng();
  const p = pos(r);
  return me && p ? me.distanceTo(p) : null;
}
const distTxt = (r: Rep | undefined): string => {
  const d = dist(r);
  return d === null ? '' : ` · a ${d < 1000 ? `${Math.round(d)} m` : `${(d / 1000).toFixed(1).replace('.', ',')} km`}`;
};
const saltosTxt = (n: number) => `${n} ${n === 1 ? 'salto' : 'saltos'}`;
const last = () => chain[chain.length - 1];

function badge(n: NivelTramo): HTMLElement {
  return el('span', `trace-badge trace-badge--${n}`, `${n} · ${NIVEL_TEXTO[n]}`);
}
function tip(text: string): HTMLElement {
  return el('span', undefined, text); // elemento: Leaflet interpretaría un string como HTML
}

// ---- Mapa ----
function drawRoute(layer: L.LayerGroup, saltos: string[], n: NivelTramo, opacity = 0.95): void {
  for (let i = 0; i < saltos.length - 1; i++) {
    const a = pos(red!.reps.get(saltos[i]));
    const b = pos(red!.reps.get(saltos[i + 1]));
    if (a && b) L.polyline([a, b], { pane: 'trace', color: COLOR[n], opacity, interactive: false, ...LINE[n] }).addTo(layer);
  }
}

function renderMap(): void {
  baseLayer.clearLayers();
  routeLayer.clearLayers();
  previewLayer.clearLayers();
  if (!red) return;
  const cand = new Map(last() ? rankOptions(red, last(), showC).map((o) => [o.dest, o.ruta.nivel] as const) : []);
  const res = chain.length >= 2 ? composeChain(red, chain) : null;
  if (res?.ok) res.tramos.forEach((t) => drawRoute(routeLayer, t.saltos, t.nivel));
  const onRoute = new Set(res?.ok ? res.saltos : []);

  // Sin posición (null / 0,0): no caben en el mapa → flotan en el dock de pantalla, elegibles con clic.
  setDock('trace', [...red.reps.values()].filter((r) => !pos(r)).map((r) => {
    const idx = chain.indexOf(r.id);
    const lvl = cand.get(r.id);
    return dockItem(r.id, `${r.nombre} (${r.id}) — sin posición`, () => pick(r.id),
      `${idx >= 0 ? 'chain' : onRoute.has(r.id) ? 'route' : ''}${lvl ? ' cand' : ''}`.trim(), lvl ? COLOR[lvl] : undefined, idx >= 0 ? idx + 1 : undefined);
  }));

  for (const r of red.reps.values()) {
    const p = pos(r);
    if (!p) continue;
    const idx = chain.indexOf(r.id);
    const lvl = cand.get(r.id);
    L.marker(p, {
      pane: 'trace', bubblingMouseEvents: false, riseOnHover: true,
      zIndexOffset: idx >= 0 ? 1000 : lvl ? 500 : onRoute.has(r.id) ? 200 : 0,
      icon: antennaIcon(r.id, idx, onRoute.has(r.id), lvl),
    }).bindTooltip(() => tip(`${r.nombre} (${r.id})${distTxt(r)}`), { direction: 'top', offset: [0, -30] })
      .on('click', () => pick(r.id)).addTo(baseLayer);
  }
}

// Antena pequeña con su hash SIEMPRE visible (es lo que se pega en el trace). Área de toque de 44 px.
// ANTENA es una constante; el id va con textContent (los datos vienen de terceros).
function antennaIcon(id: string, idx: number, onRoute: boolean, lvl: NivelTramo | undefined): L.DivIcon {
  const d = el('div', `tr-rp${idx >= 0 ? ' chain' : onRoute ? ' route' : ''}${lvl ? ' cand' : ''}`);
  if (lvl) d.style.setProperty('--lvl', COLOR[lvl]);
  d.innerHTML = ANTENA;
  d.append(el('span', 'tr-id', id));
  if (idx >= 0) d.append(el('span', 'tr-num', String(idx + 1)));
  return L.divIcon({ html: d, className: 'tr-icon', iconSize: [44, 52], iconAnchor: [22, 33] });
}

// Encuadra todas las repetidoras con posición (hay muchas lejos entre sí y el panel tapa la derecha).
function fitAll(): void {
  if (!red) return;
  const pts = [...red.reps.values()].map(pos).filter((p): p is L.LatLngTuple => p !== null);
  if (!pts.length) return;
  const wide = window.innerWidth > 900;
  map.fitBounds(L.latLngBounds(pts), {
    paddingTopLeft: [20, 70], paddingBottomRight: [wide ? 340 : 20, wide ? 30 : 280], maxZoom: 12,
  });
}

// ---- Panel ----
function renderMeta(): void {
  const m = $('trace-meta');
  m.className = 'trace-meta';
  if (!red) return;
  const t = Date.parse(red.generado);
  if (Number.isNaN(t)) { m.textContent = `Ventana de ${red.ventanaDias} días`; return; }
  const h = Math.max(0, Math.round((Date.now() - t) / 3_600_000));
  const conPos = [...red.reps.values()].filter((r) => pos(r)).length;
  m.textContent = `Datos de hace ${h < 48 ? `${h} h` : `${Math.round(h / 24)} días`} · ventana de ${red.ventanaDias} días · ${conPos} de ${red.reps.size} repetidoras con posición`;
  if (h > 48) m.classList.add('trace-meta--old');
}

function renderChain(): void {
  const c = $('trace-chain');
  c.replaceChildren();
  chain.forEach((id, i) => {
    const chip = el('span', 'trace-chip');
    const known = red?.reps.has(id);
    chip.append(el('b', undefined, String(i + 1)), known ? ` ${nombre(id)} ` : ' ', el('code', undefined, id));
    if (!known) chip.append(el('em', undefined, ' fuera de red.json'));
    else if (!pos(red?.reps.get(id))) chip.append(el('em', undefined, ' sin posición'));
    c.append(chip);
  });
  $<HTMLButtonElement>('trace-undo').disabled = chain.length === 0;
  $<HTMLButtonElement>('trace-clear').disabled = chain.length === 0;
}

function renderOptions(): void {
  const box = $('trace-options');
  box.replaceChildren();
  if (!red) return;
  if (!last()) {
    box.append(el('p', 'trace-hint', 'Elegí el origen: tocá una repetidora en el mapa o buscala por nombre o hash.'));
    return;
  }
  const opts = rankOptions(red, last(), showC);
  box.append(el('div', 'trace-sub', `Sugerencias desde ${nombre(last())}`));
  if (!opts.length) {
    box.append(el('p', 'trace-hint', `${showC ? 'Sin rutas conocidas desde esta repetidora.' : 'Sin rutas A/B desde aquí (activá «Mostrar solo ida (C)» para ver el resto).'} Igual podés elegir cualquier repetidora del mapa o buscarla.`));
    return;
  }
  for (const { dest, ruta } of opts) {
    const b = el('button', 'trace-opt');
    b.type = 'button';
    const head = el('div', 'trace-opt-head');
    head.append(badge(ruta.nivel));
    const info = el('div', 'trace-opt-name');
    info.append(el('span', undefined, nombre(dest)), ' ', el('code', undefined, dest));
    const sin = pos(red.reps.get(dest)) ? '' : ' · sin posición';
    const snr = ruta.snrMin === null ? 'sin SNR medido' : `SNR mín ${ruta.snrMin.toFixed(2).replace('.', ',')} dB`;
    b.append(head, info, el('div', 'trace-opt-meta', `${saltosTxt(ruta.saltos.length - 1)} · ${snr}${sin}`));
    b.addEventListener('click', () => pick(dest));
    b.addEventListener('mouseenter', () => { previewLayer.clearLayers(); drawRoute(previewLayer, ruta.saltos, ruta.nivel, 0.55); });
    b.addEventListener('mouseleave', () => previewLayer.clearLayers());
    box.append(b);
  }
  box.append(el('p', 'trace-hint', 'Son solo sugerencias: podés elegir cualquier repetidora, tenga o no ruta conocida.'));
}

function renderResult(): void {
  const box = $('trace-result');
  box.replaceChildren();
  if (!red || chain.length < 2) return;
  const auto = composeChain(red, chain);
  if (!auto.ok) return;
  const conVuelta = mirror ?? !auto.anillo;
  const res = composeChain(red, chain, conVuelta);
  if (!res.ok) return;
  box.append(badge(res.nivel));
  const sin = res.saltos.filter((x) => !pos(red!.reps.get(x))).length;
  const snr = res.snrMin === null ? 'sin SNR medido' : `SNR mín ${res.snrMin.toFixed(2).replace('.', ',')} dB`;
  box.append(el('div', 'trace-opt-meta', `${saltosTxt(res.saltos.length - 1)} · ${snr}${sin ? ` · ${sin} sin posición (no dibujados)` : ''}${res.anillo ? ' · anillo' : ''}`));
  // La cadena de arriba ya lista las repetidoras elegidas: la ruta completa solo se muestra si pasa
  // por saltos intermedios que el usuario no eligió (si no, sería repetir la misma lista).
  if (res.saltos.join(',') !== chain.join(',')) {
    box.append(el('div', 'trace-sub', 'Ruta completa'));
    const path = el('ol', 'trace-path');
    res.saltos.forEach((x) => {
      const li = el('li');
      li.append(nombre(x), ' ', el('code', undefined, x));
      if (!chain.includes(x)) li.append(el('em', undefined, ' · intermedio'));
      path.append(li);
    });
    box.append(path);
  }
  // red.json solo sugiere: los tramos sin comprobar se avisan, nunca se bloquean.
  const dudosos = res.tramos.filter((t) => t.nivel === 'C' || t.nivel === 'S');
  if (dudosos.length) {
    const warn = el('div', 'trace-warn');
    warn.append(el('b', undefined, 'Sin comprobar: '));
    warn.append(dudosos.map((t) => `${nombre(t.de)} → ${nombre(t.a)} (${NIVEL_TEXTO[t.nivel]})`).join('; '));
    warn.append(' · No hay garantía de respuesta; probalo con el trace.');
    box.append(warn);
  }
  const lbl = el('label', 'trace-check');
  const cb = el('input');
  cb.type = 'checkbox';
  cb.checked = conVuelta;
  cb.addEventListener('change', () => { mirror = cb.checked; render(); });
  lbl.append(cb, ' Añadir vuelta (espejo)');
  box.append(lbl);
  const code = el('code', 'trace-code', res.trace);
  const copy = el('button', 'btn-sm btn-secondary', 'Copiar trace');
  copy.type = 'button';
  copy.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(res.trace); showToast('Trace copiado', 'success'); } catch { showToast('No se pudo copiar', 'error'); }
  });
  box.append(code, copy);
}

function render(): void {
  renderMeta();
  renderChain();
  renderOptions();
  renderResult();
  renderMap();
}

// ---- Acciones ----
function pick(id: string): void {
  if (!red || !open) return;
  if (last() === id) { showToast('Es la misma repetidora', 'error'); return; }
  chain.push(id);
  const p = pos(red.reps.get(id));
  if (p && !map.getBounds().contains(p)) map.panTo(p);
  render();
}

// Hash que red.json no conoce: se puede usar igual (sin posición ni datos).
function showFree(hash: string): void {
  showSuggestions([], 'No está en red.json');
  const li = el('li');
  const b = el('button', 'trace-opt trace-sug');
  b.type = 'button';
  b.append('Usar ', el('code', undefined, hash), ' sin datos');
  b.addEventListener('click', () => { $<HTMLInputElement>('trace-input').value = ''; showSuggestions([]); pick(hash); });
  li.append(b);
  $('trace-suggest').append(li);
}

function showSuggestions(items: Rep[], msg = ''): void {
  const ul = $('trace-suggest');
  ul.replaceChildren();
  $('trace-msg').textContent = msg;
  // Con el 📍 encendido, las más cercanas primero (las sin posición al final).
  items = [...items].sort((a, b) => (dist(a) ?? Infinity) - (dist(b) ?? Infinity));
  for (const r of items) {
    const li = el('li');
    const b = el('button', 'trace-opt trace-sug');
    b.type = 'button';
    b.append(el('span', undefined, r.nombre), ' ', el('code', undefined, r.id), distTxt(r));
    b.addEventListener('click', () => { $<HTMLInputElement>('trace-input').value = ''; showSuggestions([]); pick(r.id); });
    li.append(b);
    ul.append(li);
  }
}

// Reglas del contrato: hash hex de 2–64 → candidatas por prefijo de clave; si no, nombre.
function search(text: string): Rep[] {
  if (!red || !text.trim()) { showSuggestions([]); return []; }
  const h = resolveHash(red, text);
  if (h.kind === 'ok') { const r = [red.reps.get(h.id)!]; showSuggestions(r); return r; }
  if (h.kind === 'many') { const r = h.ids.map((i) => red!.reps.get(i)!); showSuggestions(r, 'Varias repetidoras coinciden: elegí una'); return r; }
  const byName = searchByName(red, text);
  if (byName.length) { showSuggestions(byName); return byName; }
  if (h.kind === 'none') showFree(text.toLowerCase().replace(/\s+/g, ''));
  else showSuggestions([], 'Sin coincidencias');
  return [];
}

async function load(): Promise<void> {
  if (red || loading) return;
  loading = true;
  const msg = $('trace-msg');
  msg.textContent = 'Cargando datos de la red…';
  try {
    const res = await fetch(URL_RED, { cache: 'no-cache' });
    if (!res.ok) throw new Error(String(res.status));
    const p = parseRed(await res.json());
    if (!p.ok) { msg.textContent = p.error; return; }
    if (p.skipped) console.warn(`Trace: ${p.skipped} ítem(s) inválido(s) descartado(s)`);
    red = p.red;
    msg.textContent = '';
    render();
    if (open && !chain.length) fitAll();
  } catch {
    msg.textContent = 'No hay datos de red disponibles (falta red.json).';
  } finally {
    loading = false;
  }
}

function setOpen(on: boolean): void {
  open = on;
  $('trace-panel').hidden = !on;
  document.body.classList.toggle('trace-open', on);
  $<HTMLButtonElement>('btn-trace').setAttribute('aria-pressed', String(on));
  $<HTMLButtonElement>('btn-trace').textContent = on ? 'Trace: ON' : 'Trace';
  if (on) {
    hadAntennas = map.hasLayer(repeatersLayer);
    if (hadAntennas) map.removeLayer(repeatersLayer);
    [baseLayer, routeLayer, previewLayer].forEach((l) => l.addTo(map));
    void load();
    render();
    if (!chain.length) fitAll();
  } else {
    [baseLayer, routeLayer, previewLayer].forEach((l) => l.remove());
    setDock('trace', null);
    if (hadAntennas) repeatersLayer.addTo(map);
    chain = [];
    showSuggestions([]);
  }
}

export function initTraceTool(): void {
  map.createPane('trace').style.zIndex = '640'; // sobre markerPane (600): los clusters de celdas no tapan las repetidoras
  // El panel vive dentro de #map: sus clics/scroll no deben llegar al mapa (modo prueba, zoom).
  L.DomEvent.disableClickPropagation($('trace-panel'));
  L.DomEvent.disableScrollPropagation($('trace-panel'));
  $('btn-trace').addEventListener('click', () => setOpen(!open));
  $('trace-close').addEventListener('click', () => setOpen(false));
  $('trace-undo').addEventListener('click', () => { chain.pop(); render(); });
  $('trace-clear').addEventListener('click', () => { chain = []; mirror = null; render(); });
  $<HTMLInputElement>('trace-show-c').addEventListener('change', (e) => { showC = (e.target as HTMLInputElement).checked; render(); });
  const input = $<HTMLInputElement>('trace-input');
  input.addEventListener('input', () => search(input.value));
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { input.value = ''; showSuggestions([]); }
    if (e.key !== 'Enter') return;
    const r = search(input.value);
    if (r.length === 1) { input.value = ''; showSuggestions([]); pick(r[0].id); }
    else if (!r.length && red && resolveHash(red, input.value).kind === 'none') {
      const h = input.value.toLowerCase().replace(/\s+/g, '');
      input.value = ''; showSuggestions([]); pick(h);
    }
  });
}
