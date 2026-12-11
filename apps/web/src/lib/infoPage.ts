import { H3_RESOLUTION } from './mapBounds.ts';
import { getMyImports, getMyPendingImportCells, uploadImport, type ImportBatch } from './api.ts';
import { createCellMap, fromApi } from './info/cellMap.ts';
import { formatDateTimeBogota } from './datetime.ts';
import { showToast } from './toast.ts';
import type { AggregateResult, InfoCell } from './info/aggregate.ts';

// Solo usuarios logueados (mismo chequeo ad-hoc que reportar).
if (!localStorage.getItem('token')) window.location.href = '/login';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const cellMap = createCellMap($('info-map')) // id propio: global.css fija #map (flex:1, min-height:0) para el mapa principal;
const worker = new Worker(new URL('./info/csvWorker.ts', import.meta.url), { type: 'module' });
let pendingFile: File | null = null;

const STATUS: Record<ImportBatch['status'], string> = {
  pending: 'Pendiente de revisión', approved: 'Aprobado', rejected: 'Rechazado', revoked: 'Revocado',
};

worker.onmessage = (e: MessageEvent<AggregateResult | { error: string }>) => {
  if ('error' in e.data) return showError(e.data.error);
  const { cells, rejected, stats } = e.data;
  pendingFile = cells.length ? pendingFile : null;
  $('send').hidden = !cells.length;
  const buenas = cells.filter((c) => c.clase === 'buena').length;
  $('summary').textContent = `Vista previa (aún NO enviada): ${stats.rows} filas · ${stats.valid} válidas · ${stats.duplicates} duplicadas · ` +
    `${cells.length} celdas (${buenas} buena señal) · ${rejected.length} rechazadas`;
  $('summary').hidden = false;
  showCells(cells, 'Vista previa de tu archivo (no enviada)');
  const rej = $('rej');
  rej.hidden = !rejected.length;
  rej.querySelector('summary')!.textContent = `${rejected.length} fila(s) rechazada(s)`;
  rej.querySelector('ul')!.replaceChildren(...rejected.map((r) => li(`línea ${r.line}: ${r.reason}`)));
};
worker.onerror = () => showError('Error procesando el archivo');

function li(t: string) { const e = document.createElement('li'); e.textContent = t; return e; }

function showError(msg: string) {
  $('err').textContent = msg;
  $('err').hidden = false;
  $('send').hidden = true;
  for (const id of ['summary', 'rej']) $(id).hidden = true;
}

$<HTMLInputElement>('file').addEventListener('change', async (ev) => {
  const f = (ev.target as HTMLInputElement).files?.[0];
  if (!f) return;
  $('err').hidden = true;
  if (f.size > 5 * 1024 * 1024) return showError('Archivo mayor a 5 MB');
  pendingFile = f;
  worker.postMessage({ csv: await f.text(), resolution: H3_RESOLUTION });
});

$<HTMLButtonElement>('send').addEventListener('click', async () => {
  if (!pendingFile) return;
  const btn = $<HTMLButtonElement>('send');
  btn.disabled = true;
  try {
    const r = await uploadImport(pendingFile);
    showToast(r.message);
    pendingFile = null;
    $<HTMLInputElement>('file').value = '';
    for (const id of ['send', 'summary', 'rej']) $(id).hidden = true;
    await Promise.all([loadPending(), loadMine()]);
  } catch (err: any) {
    showError(err.message);
  } finally {
    btn.disabled = false;
  }
});

// Todo lo que se ve aquí aún no está aprobado → estilo punteado. Las celdas
// aprobadas ya forman parte del mapa principal (cell_agg).
function showCells(cells: InfoCell[], title: string) {
  $('tbl-title').textContent = title;
  const sorted = [...cells].sort((a, b) => b.registros - a.registros || a.h3.localeCompare(b.h3));
  $('tbl').querySelector('tbody')!.replaceChildren(...sorted.map(row));
  $('tbl-wrap').hidden = !cells.length;
  cellMap.draw(cells, true);
}

function row(c: InfoCell) {
  const tr = document.createElement('tr');
  const saltos = c.clase === 'unica' && c.saltosUnico === null ? 'sin dato' : String(c.saltos);
  for (const t of [c.h3, c.clase === 'buena' ? 'Buena señal' : 'Única', String(c.registros), saltos]) {
    const td = document.createElement('td'); td.textContent = t; tr.append(td);
  }
  return tr;
}

async function loadPending() {
  try {
    showCells((await getMyPendingImportCells()).map(fromApi), 'Tus envíos pendientes de revisión');
  } catch (err: any) { showError(err.message); }
}

async function loadMine() {
  try {
    const mine = await getMyImports();
    $('mine-wrap').hidden = !mine.length;
    $('mine').querySelector('tbody')!.replaceChildren(...mine.map((b) => {
      const tr = document.createElement('tr');
      const rev = b.reviewer ? `${b.reviewer} · ${formatDateTimeBogota(b.reviewed_at!)}${b.review_note ? ` — ${b.review_note}` : ''}` : '';
      for (const t of [b.filename, formatDateTimeBogota(b.created_at), String(b.rows), STATUS[b.status], rev]) {
        const td = document.createElement('td'); td.textContent = t; tr.append(td);
      }
      return tr;
    }));
  } catch { /* la lista es informativa */ }
}

loadPending();
loadMine();
