import L from 'leaflet';
import { map, repeatersLayer } from './setup.ts';
import { showToast } from '../toast.ts';
import {
  parseRed, resolveHash, searchByName, rankOptions, composeChain, NIVEL_TEXTO,
  type Red, type Nivel, type Rep,
} from '../trace/redData.ts';

// Herramienta «Trace»: el usuario hace clic en repetidoras (o las busca) y arma un
// trace de varios tramos para pegar en MeshCore One. Lee /data/red.json (contrato
// en meshcore_telegram/docs/RED_JSON.md); no calcula rutas, solo las ordena y une.
// Los nombres los anuncia cada equipo: SIEMPRE textContent, nunca innerHTML.

const URL_RED = '/data/red.json'; // prod: infra/web-data/red.json · dev: apps/web/public/data/
const COLOR: Record<Nivel, string> = { A: '#34d7c0', B: '#b388ff', C: '#8ea3b8' };
const LINE: Record<Nivel, L.PolylineOptions> = {
  A: { weight: 5 },
  B: { weight: 4, dashArray: '10 8' },
  C: { weight: 3, dashArray: '2 8', lineCap: 'round' },
};

let red: Red | null = null;
let chain: string[] = [];
let showC = false;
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
const saltosTxt = (n: number) => `${n} ${n === 1 ? 'salto' : 'saltos'}`;
const last = () => chain[chain.length - 1];

function badge(n: Nivel): HTMLElement {
  return el('span', `trace-badge trace-badge--${n}`, `${n} · ${NIVEL_TEXTO[n]}`);
}
function tip(text: string): HTMLElement {
  return el('span', undefined, text); // elemento: Leaflet interpretaría un string como HTML
}

// ---- Mapa ----
function drawRoute(layer: L.LayerGroup, saltos: string[], n: Nivel, opacity = 0.95): void {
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

  for (const r of red.reps.values()) {
    const p = pos(r);
    if (!p) continue; // sin posición: no se dibuja (sí aparece en listas y rutas)
    const inChain = chain.includes(r.id);
    const lvl = cand.get(r.id);
    L.circleMarker(p, {
      pane: 'trace', interactive: false, radius: inChain ? 9 : onRoute.has(r.id) ? 7 : 6,
      color: lvl ? COLOR[lvl] : '#0a1420', weight: lvl ? 3 : 1.5,
      fillColor: inChain ? '#34d7c0' : onRoute.has(r.id) ? '#e7edf2' : '#5b7189', fillOpacity: 1,
    }).addTo(baseLayer);
    // Área de toque grande e invisible (≥ 44 px) que recibe el clic sin propagarlo al mapa.
    L.circleMarker(p, {
      pane: 'trace', radius: 18, stroke: false, fillColor: '#000', fillOpacity: 0, bubblingMouseEvents: false,
    }).bindTooltip(tip(`${r.nombre} (${r.id})`), { direction: 'top' })
      .on('click', () => pick(r.id)).addTo(baseLayer);
    if (inChain) L.marker(p, { pane: 'trace', interactive: false, icon: L.divIcon({ className: 'trace-chip-pin', html: `<b>${chain.indexOf(r.id) + 1}</b>`, iconSize: [18, 18] }) }).addTo(baseLayer);
  }
}

// ---- Panel ----
function renderMeta(): void {
  const m = $('trace-meta');
  m.className = 'trace-meta';
  if (!red) return;
  const t = Date.parse(red.generado);
  if (Number.isNaN(t)) { m.textContent = `Ventana de ${red.ventanaDias} días`; return; }
  const h = Math.max(0, Math.round((Date.now() - t) / 3_600_000));
  m.textContent = `Datos de hace ${h < 48 ? `${h} h` : `${Math.round(h / 24)} días`} · ventana de ${red.ventanaDias} días`;
  if (h > 48) m.classList.add('trace-meta--old');
}

function renderChain(): void {
  const c = $('trace-chain');
  c.replaceChildren();
  chain.forEach((id, i) => {
    const chip = el('span', 'trace-chip');
    chip.append(el('b', undefined, String(i + 1)), ` ${nombre(id)} `, el('code', undefined, id));
    if (!pos(red?.reps.get(id))) chip.append(el('em', undefined, ' sin posición'));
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
  box.append(el('div', 'trace-sub', `Mejores opciones desde ${nombre(last())}`));
  if (!opts.length) {
    box.append(el('p', 'trace-hint', showC ? 'Sin rutas conocidas desde esta repetidora.' : 'Sin rutas A/B desde aquí. Activá «Mostrar solo ida (C)» para ver el resto.'));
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
}

function renderResult(): void {
  const box = $('trace-result');
  box.replaceChildren();
  const res = red && chain.length >= 2 ? composeChain(red, chain) : null;
  if (!res || !res.ok) return;
  box.append(badge(res.nivel));
  const sin = res.saltos.filter((s) => !pos(red!.reps.get(s))).length;
  const snr = res.snrMin === null ? 'sin SNR medido' : `SNR mín ${res.snrMin.toFixed(2).replace('.', ',')} dB`;
  box.append(el('div', 'trace-opt-meta', `${saltosTxt(res.saltos.length - 1)} · ${snr}${sin ? ` · ${sin} sin posición (no dibujados)` : ''}`));
  const path = el('ol', 'trace-path');
  res.saltos.forEach((s) => { const li = el('li'); li.append(nombre(s), ' ', el('code', undefined, s)); path.append(li); });
  box.append(path);
  if (res.trace === null) {
    box.append(el('p', 'trace-hint', 'Algún tramo es «Solo ida»: no sirve para trace ni garantiza respuesta.'));
    return;
  }
  const code = el('code', 'trace-code', res.trace);
  const copy = el('button', 'btn-sm btn-secondary', 'Copiar trace');
  copy.type = 'button';
  copy.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(res.trace!); showToast('Trace copiado', 'success'); } catch { showToast('No se pudo copiar', 'error'); }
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
  if (last() && !red.rutas.get(last())?.get(id)) {
    showToast(`Sin ruta conocida de ${nombre(last())} a ${nombre(id)} (faltan datos, no significa que no haya radioenlace)`, 'error');
    return;
  }
  chain.push(id);
  const p = pos(red.reps.get(id));
  if (p && !map.getBounds().contains(p)) map.panTo(p);
  render();
}

function showSuggestions(items: Rep[], msg = ''): void {
  const ul = $('trace-suggest');
  ul.replaceChildren();
  $('trace-msg').textContent = msg;
  for (const r of items) {
    const li = el('li');
    const b = el('button', 'trace-opt trace-sug');
    b.type = 'button';
    b.append(el('span', undefined, r.nombre), ' ', el('code', undefined, r.id));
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
  showSuggestions([], h.kind === 'none' ? 'No conozco ninguna repetidora con ese hash' : 'Sin coincidencias');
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
  } else {
    [baseLayer, routeLayer, previewLayer].forEach((l) => l.remove());
    if (hadAntennas) repeatersLayer.addTo(map);
    chain = [];
    showSuggestions([]);
  }
}

export function initTraceTool(): void {
  map.createPane('trace').style.zIndex = '460';
  // El panel vive dentro de #map: sus clics/scroll no deben llegar al mapa (modo prueba, zoom).
  L.DomEvent.disableClickPropagation($('trace-panel'));
  L.DomEvent.disableScrollPropagation($('trace-panel'));
  $('btn-trace').addEventListener('click', () => setOpen(!open));
  $('trace-close').addEventListener('click', () => setOpen(false));
  $('trace-undo').addEventListener('click', () => { chain.pop(); render(); });
  $('trace-clear').addEventListener('click', () => { chain = []; render(); });
  $<HTMLInputElement>('trace-show-c').addEventListener('change', (e) => { showC = (e.target as HTMLInputElement).checked; render(); });
  const input = $<HTMLInputElement>('trace-input');
  input.addEventListener('input', () => search(input.value));
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { input.value = ''; showSuggestions([]); }
    if (e.key !== 'Enter') return;
    const r = search(input.value);
    if (r.length === 1) { input.value = ''; showSuggestions([]); pick(r[0].id); }
  });
}
