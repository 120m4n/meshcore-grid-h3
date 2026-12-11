import L from 'leaflet';
import { cellToBoundary } from 'h3-js';
import type { InfoCell } from './aggregate.ts';
import type { ImportCell } from '../api.ts';
import { CENTER, INITIAL_ZOOM, MIN_ZOOM } from '../mapBounds.ts';

const GOOD = '#34d7c0', UNIQUE = '#f0b429';

export const fromApi = (c: ImportCell): InfoCell => ({
  h3: c.h3_index, registros: c.registros, saltos: c.saltos, saltosUnico: c.saltos_unico, clase: c.clase,
});

// Mapa de celdas compartido por /informacion y la revisión en /admin.
// Vista inicial: Colombia; al dibujar, encuadra las celdas. Sin maxBounds a propósito.
export function createCellMap(el: HTMLElement) {
  const map = L.map(el, { minZoom: MIN_ZOOM }).setView(CENTER, INITIAL_ZOOM);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution: '&copy; OpenStreetMap contributors' }).addTo(map);
  const layer = L.layerGroup().addTo(map);
  return {
    // pending=true: celdas aún no aprobadas por un admin → contorno punteado y relleno tenue.
    draw(cells: InfoCell[], pending = false) {
      layer.clearLayers();
      for (const c of cells) {
        const color = c.clase === 'buena' ? GOOD : UNIQUE;
        L.polygon(cellToBoundary(c.h3) as L.LatLngTuple[], pending
          ? { color, weight: 2, dashArray: '4 4', fillColor: color, fillOpacity: 0.12 }
          : { color, weight: 1, fillOpacity: 0.45 },
        ).bindTooltip(`${pending ? 'Pendiente de revisión · ' : ''}${c.registros} registro(s) · ${c.saltos} salto(s)`).addTo(layer);
      }
      if (cells.length) map.fitBounds(L.featureGroup(layer.getLayers()).getBounds(), { padding: [30, 30] });
    },
  };
}
