import L from 'leaflet';
import { map } from './setup.ts';

// Dock flotante de repetidoras SIN posición (coordenadas 0,0 o `null`): se dibujan fijas en
// pantalla, a la izquierda y a media altura, y acompañan el paneo/zoom del mapa. Cuando el
// archivo de datos trae coordenadas reales en Colombia, dejan de estar aquí y se ubican en el
// mapa solas. Es DOM sobre #map (no una capa de Leaflet: no tiene lat/lon que seguir).
// Varios dueños comparten el dock; manda Trace si lo tiene abierto, si no la capa «Repetidoras».

export type DockOwner = 'repeaters' | 'trace';

// Antena pequeña (constante; los textos de terceros van siempre con textContent).
export const ANTENA = '<svg viewBox="0 0 40 52" width="26" height="34" aria-hidden="true"><path d="M20 50 L14 36 A17 17 0 1 1 26 36 Z" fill="currentColor" stroke="#0a1420" stroke-width="3" stroke-linejoin="round"/><circle cx="20" cy="20" r="6" fill="#fff"/></svg>';

const items: Record<DockOwner, HTMLElement[] | null> = { repeaters: null, trace: null };
let root: HTMLElement | null = null;
let grid: HTMLElement | null = null;

function ensure(): HTMLElement {
  if (root && grid) return root;
  root = document.createElement('div');
  root.className = 'float-dock';
  root.hidden = true;
  root.setAttribute('aria-label', 'Repetidoras sin posición');
  const cap = document.createElement('div');
  cap.className = 'float-dock-cap';
  cap.textContent = 'Sin posición';
  grid = document.createElement('div');
  grid.className = 'float-dock-grid';
  root.append(cap, grid);
  map.getContainer().append(root);
  L.DomEvent.disableClickPropagation(root);
  L.DomEvent.disableScrollPropagation(root);
  return root;
}

function draw(): void {
  const els = items.trace ?? items.repeaters;
  const r = ensure();
  grid!.replaceChildren(...(els ?? []));
  r.hidden = !els?.length;
}

// null/[] = sin elementos de ese dueño.
export function setDock(owner: DockOwner, els: HTMLElement[] | null): void {
  items[owner] = els && els.length ? els : null;
  draw();
}

// Elemento de un ítem del dock: antena gris con su hash. `title` = nombre (tooltip nativo).
export function dockItem(hash: string, title: string, onClick: () => void, extraClass = '', lvlColor?: string, num?: number): HTMLElement {
  const d = document.createElement('div');
  d.className = `tr-rp nopos${extraClass ? ` ${extraClass}` : ''}`;
  if (lvlColor) d.style.setProperty('--lvl', lvlColor);
  d.innerHTML = ANTENA;
  const id = document.createElement('span');
  id.className = 'tr-id';
  id.textContent = hash;
  d.append(id);
  if (num !== undefined) {
    const n = document.createElement('span');
    n.className = 'tr-num';
    n.textContent = String(num);
    d.append(n);
  }
  d.title = title;
  d.tabIndex = 0;
  d.setAttribute('role', 'button');
  d.setAttribute('aria-label', title);
  d.addEventListener('click', onClick);
  d.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick(); } });
  return d;
}
