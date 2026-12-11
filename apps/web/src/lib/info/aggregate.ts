import { latLngToCell } from 'h3-js';

export interface InfoCell {
  h3: string;
  registros: number;
  saltos: number;
  /** solo en celdas únicas: null = la fila no traía saltos */
  saltosUnico: number | null;
  clase: 'buena' | 'unica';
}
export interface Rejected { line: number; reason: string }
export interface AggregateResult {
  cells: InfoCell[];
  rejected: Rejected[];
  stats: { rows: number; valid: number; duplicates: number };
}

/** CSV RFC 4180 mínimo: comillas, "" escapada, comas/saltos dentro de comillas. Devuelve filas con su línea de origen. */
export function parseCsv(text: string): { line: number; cols: string[] }[] {
  const out: { line: number; cols: string[] }[] = [];
  let cols: string[] = [], cur = '', q = false, line = 1, start = 1;
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const endRow = () => {
    cols.push(cur); cur = '';
    if (!(cols.length === 1 && cols[0] === '')) out.push({ line: start, cols });
    cols = [];
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; }
      else { if (c === '\n') line++; cur += c; }
    } else if (c === '"') q = true;
    else if (c === ',') { cols.push(cur); cur = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      endRow(); line++; start = line;
    } else cur += c;
  }
  if (cur !== '' || cols.length) endRow();
  return out;
}

const REQUIRED = ['lat', 'lon', 'fecha_hora', 'remitente'];
const num = (s: string) => (s.trim() === '' ? NaN : Number(s));

export function aggregate(csv: string, resolution: number): AggregateResult {
  const rows = parseCsv(csv);
  if (!rows.length) throw new Error('archivo vacío');
  const head = rows[0].cols.map((h) => h.trim());
  const missing = REQUIRED.filter((c) => !head.includes(c));
  if (missing.length) throw new Error(`faltan columnas obligatorias: ${missing.join(', ')}`);
  const ix = (n: string) => head.indexOf(n);
  const [iLat, iLon, iRem, iSal] = [ix('lat'), ix('lon'), ix('remitente'), ix('saltos')];

  const rejected: Rejected[] = [];
  const seen = new Set<string>();
  const byCell = new Map<string, InfoCell>();
  let duplicates = 0, valid = 0;

  for (const { line, cols } of rows.slice(1)) {
    if (cols.length < head.length) { rejected.push({ line, reason: 'menos columnas que la cabecera' }); continue; }
    const lat = num(cols[iLat]), lon = num(cols[iLon]);
    if (!Number.isFinite(lat) || lat < -90 || lat > 90) { rejected.push({ line, reason: 'lat inválida' }); continue; }
    if (!Number.isFinite(lon) || lon < -180 || lon > 180) { rejected.push({ line, reason: 'lon inválida' }); continue; }
    let saltos: number | null = null;
    if (iSal >= 0 && cols[iSal].trim() !== '') {
      const s = Number(cols[iSal]);
      if (!Number.isInteger(s) || s < 0) { rejected.push({ line, reason: 'saltos inválido' }); continue; }
      saltos = s;
    }
    valid++;
    const key = JSON.stringify([cols[iRem], lat, lon]);
    if (seen.has(key)) { duplicates++; continue; }
    seen.add(key);

    const h3 = latLngToCell(lat, lon, resolution);
    const c = byCell.get(h3) ?? { h3, registros: 0, saltos: 0, saltosUnico: null, clase: 'unica' as const };
    c.registros++; c.saltos += saltos ?? 0; c.saltosUnico = saltos;
    c.clase = c.registros > 1 ? 'buena' : 'unica';
    byCell.set(h3, c);
  }
  const cells = [...byCell.values()].map((c) => (c.clase === 'buena' ? { ...c, saltosUnico: null } : c));
  return { cells, rejected, stats: { rows: rows.length - 1, valid, duplicates } };
}
