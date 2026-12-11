import L from 'leaflet';
import 'leaflet.markercluster';
import 'leaflet.markercluster/dist/MarkerCluster.css';
import 'leaflet.markercluster/dist/MarkerCluster.Default.css';

// Una celda H3 res. 8 mide ~460 m: a zoom 6 (todo Colombia) mide menos de un
// píxel y no se ve. Cada celda se marca además con un punto (POI) en su centro,
// agrupado en clusters, visible mientras el hexágono aún no se distingue. Por
// encima de POI_MAX_ZOOM se ocultan los puntos y queda el hexágono.
export const POI_MAX_ZOOM = 12;

export interface CellPoi {
  lat: number;
  lon: number;
  color: string;
  pending?: boolean; // no aprobada: punto hueco con borde punteado
  label: string;
}

export function createCellPoiLayer(map: L.Map) {
  const group = L.markerClusterGroup({ maxClusterRadius: 40 });
  const sync = () => {
    const show = map.getZoom() <= POI_MAX_ZOOM;
    if (show && !map.hasLayer(group)) group.addTo(map);
    if (!show && map.hasLayer(group)) map.removeLayer(group);
  };
  map.on('zoomend', sync);
  sync();
  return {
    set(points: CellPoi[]) {
      group.clearLayers();
      for (const p of points) {
        L.circleMarker([p.lat, p.lon], p.pending
          ? { radius: 7, color: p.color, weight: 2, dashArray: '3 3', fillColor: p.color, fillOpacity: 0.15 }
          : { radius: 7, color: '#0a1420', weight: 1, fillColor: p.color, fillOpacity: 0.9 })
          .bindTooltip(p.label)
          // clic = acercar hasta ver el hexágono
          .on('click', () => map.flyTo([p.lat, p.lon], POI_MAX_ZOOM + 1))
          .addTo(group);
      }
    },
  };
}
