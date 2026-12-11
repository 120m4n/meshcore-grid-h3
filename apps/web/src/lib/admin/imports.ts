import { adminImportCells, adminListImports, reviewImport, type ImportBatch } from '../api.ts';
import { createCellMap, fromApi } from '../info/cellMap.ts';
import { formatDateTimeBogota } from '../datetime.ts';
import { showToast } from '../toast.ts';

const LABEL: Record<ImportBatch['status'], string> = {
  pending: 'Pendiente', approved: 'Aprobado', rejected: 'Rechazado', revoked: 'Revocado',
};

export function initImports() {
  const tbody = document.querySelector('#imports-table tbody')!;
  const status = document.getElementById('imports-status')!;
  const mapEl = document.getElementById('imports-map')!;
  let cellMap: ReturnType<typeof createCellMap> | null = null;

  const btn = (text: string, action: string, batch: ImportBatch, cls: string) => {
    const b = document.createElement('button');
    b.className = `${cls} btn-sm`; b.textContent = text; b.dataset.id = batch.id; b.dataset.action = action; b.dataset.status = batch.status;
    return b;
  };

  async function load() {
    tbody.replaceChildren();
    try {
      const batches = await adminListImports();
      status.textContent = batches.length ? '' : 'No hay importaciones.';
      for (const b of batches) {
        const tr = document.createElement('tr');
        const area = `${b.min_lat.toFixed(2)}…${b.max_lat.toFixed(2)} / ${b.min_lon.toFixed(2)}…${b.max_lon.toFixed(2)}`;
        const rev = b.reviewer ? `${b.reviewer} · ${formatDateTimeBogota(b.reviewed_at!)}${b.review_note ? ` — ${b.review_note}` : ''}` : '';
        // textContent siempre: filename y nombres vienen de usuarios.
        for (const t of [b.filename, b.uploader, formatDateTimeBogota(b.created_at), String(b.rows), String(b.outside_area), area, LABEL[b.status], rev]) {
          const td = document.createElement('td'); td.textContent = t; tr.append(td);
        }
        const td = document.createElement('td');
        const actions = document.createElement('div'); actions.className = 'table-actions';
        actions.append(btn('Ver', 'view', b, 'btn-secondary'));
        if (b.status === 'pending') {
          if (b.mine) { // quien sube no aprueba: otro admin debe hacerlo (trazabilidad)
            const hint = document.createElement('span'); hint.className = 'hint'; hint.textContent = 'Lo subiste tú: debe aprobarlo otro admin';
            actions.append(hint);
          } else actions.append(btn('Aprobar', 'approved', b, 'btn-secondary'));
          actions.append(btn('Rechazar', 'rejected', b, 'btn-danger'));
        } else if (b.status === 'approved') {
          actions.append(btn('Revocar', 'revoked', b, 'btn-danger'));
        }
        td.append(actions); tr.append(td); tbody.append(tr);
      }
    } catch (err: any) {
      status.textContent = `Error: ${err.message}`;
    }
  }

  tbody.addEventListener('click', async (e) => {
    const b = (e.target as HTMLElement).closest('button');
    if (!b) return;
    const id = b.dataset.id!, action = b.dataset.action!;
    try {
      if (action === 'view') {
        mapEl.hidden = false;
        cellMap ??= createCellMap(mapEl);
        cellMap.draw((await adminImportCells(id)).map(fromApi), b.dataset.status !== 'approved');
        mapEl.scrollIntoView({ block: 'nearest' });
        return;
      }
      const note = window.prompt('Nota (opcional):') ?? null;
      if (note === null) return; // cancelar
      await reviewImport(id, action as 'approved' | 'rejected' | 'revoked', note);
      // El service worker sirve GET /cells desde caché (stale-while-revalidate, hasta 10 min):
      // sin esto el mapa principal seguiría mostrando las celdas de antes de aprobar/revocar.
      if ('caches' in window) {
        for (const k of await caches.keys()) if (k.startsWith('meshcore-api-')) await caches.delete(k);
      }
      load();
    } catch (err: any) {
      status.textContent = `Error: ${err.message}`;
      showToast(err.message, 'error'); // el texto de estado queda bajo la tabla y no se ve
    }
  });

  load();
}
