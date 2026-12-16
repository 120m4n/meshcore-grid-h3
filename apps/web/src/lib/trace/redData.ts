import { inColombia } from '../mapBounds.ts';

// Modelo puro de red.json v1 (contrato: meshcore_telegram/docs/RED_JSON.md).
// El frontend SOLO lee: no calcula rutas nuevas; solo ordena opciones y compone
// cadenas de tramos ya conocidos.

export type Nivel = 'A' | 'B' | 'C';
export type Rep = { id: string; clave: string; nombre: string; lat: number | null; lon: number | null };
export type Ruta = { saltos: string[]; nivel: Nivel; snrMin: number | null; trace: string | null };
export type Red = {
  generado: string;
  ventanaDias: number;
  reps: Map<string, Rep>;
  rutas: Map<string, Map<string, Ruta>>;
};

export const NIVEL_TEXTO: Record<Nivel, string> = {
  A: 'Comprobada con trace',
  B: 'Probable',
  C: 'Solo ida',
};

const HEX = /^[0-9a-f]+$/;
const ORDEN: Record<Nivel, number> = { A: 0, B: 1, C: 2 };
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const numOrNull = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export function parseRed(raw: unknown): { ok: true; red: Red; skipped: number } | { ok: false; error: string } {
  if (!isObj(raw)) return { ok: false, error: 'red.json: formato inválido' };
  if (raw.version !== 1) return { ok: false, error: 'red.json: versión no soportada (se esperaba 1)' };
  if (!isObj(raw.repetidoras) || !isObj(raw.rutas)) return { ok: false, error: 'red.json: faltan repetidoras o rutas' };

  let skipped = 0;
  const reps = new Map<string, Rep>();
  for (const [id, v] of Object.entries(raw.repetidoras)) {
    if (!isObj(v) || typeof v.clave !== 'string' || !HEX.test(v.clave) || typeof v.nombre !== 'string') { skipped++; continue; }
    let lat = numOrNull(v.lat);
    let lon = numOrNull(v.lon);
    if (lat === null || lon === null || !inColombia(lat, lon)) { lat = null; lon = null; } // sin posición válida: no se dibuja
    reps.set(id, { id, clave: v.clave.toLowerCase(), nombre: v.nombre, lat, lon });
  }

  const rutas = new Map<string, Map<string, Ruta>>();
  for (const [o, destinos] of Object.entries(raw.rutas)) {
    if (!reps.has(o) || !isObj(destinos)) { skipped++; continue; }
    const m = new Map<string, Ruta>();
    for (const [d, v] of Object.entries(destinos)) {
      const ok = reps.has(d) && isObj(v) && Array.isArray(v.saltos) && v.saltos.length >= 2
        && v.saltos.every((s) => typeof s === 'string' && reps.has(s))
        && (v.nivel === 'A' || v.nivel === 'B' || v.nivel === 'C')
        && (v.trace === null || typeof v.trace === 'string');
      if (!ok) { skipped++; continue; }
      const r = v as Record<string, unknown>;
      m.set(d, { saltos: r.saltos as string[], nivel: r.nivel as Nivel, snrMin: numOrNull(r.snr_min), trace: r.trace as string | null });
    }
    rutas.set(o, m);
  }
  return {
    ok: true,
    skipped,
    red: { generado: typeof raw.generado === 'string' ? raw.generado : '', ventanaDias: numOrNull(raw.ventana_dias) ?? 0, reps, rutas },
  };
}

export type Resolved = { kind: 'ok'; id: string } | { kind: 'many'; ids: string[] } | { kind: 'none' } | { kind: 'invalid' };

// Reglas del contrato: minúsculas, sin espacios, hex de 2 a 64; candidatas = `clave` EMPIEZA por el texto.
export function resolveHash(red: Red, text: string): Resolved {
  const t = text.toLowerCase().replace(/\s+/g, '');
  if (t.length < 2 || t.length > 64 || !HEX.test(t)) return { kind: 'invalid' };
  const ids = [...red.reps.values()].filter((r) => r.clave.startsWith(t)).map((r) => r.id);
  if (ids.length === 0) return { kind: 'none' };
  return ids.length === 1 ? { kind: 'ok', id: ids[0] } : { kind: 'many', ids };
}

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// Autocompletado por nombre (sin tildes ni mayúsculas), máx. 8.
export function searchByName(red: Red, text: string): Rep[] {
  const t = norm(text.trim());
  if (!t) return [];
  return [...red.reps.values()].filter((r) => norm(r.nombre).includes(t)).slice(0, 8);
}

export type Opcion = { dest: string; ruta: Ruta };

// Mejores destinos desde `origen`: nivel, luego menos saltos, luego mayor SNR mínimo (null al final).
// Las rutas C (solo ida, sin trace) solo entran si se piden.
export function rankOptions(red: Red, origen: string, incluirC: boolean): Opcion[] {
  const m = red.rutas.get(origen);
  if (!m) return [];
  return [...m.entries()]
    .filter(([, ruta]) => incluirC || ruta.nivel !== 'C')
    .map(([dest, ruta]) => ({ dest, ruta }))
    .sort((a, b) =>
      ORDEN[a.ruta.nivel] - ORDEN[b.ruta.nivel]
      || a.ruta.saltos.length - b.ruta.saltos.length
      || (b.ruta.snrMin ?? -Infinity) - (a.ruta.snrMin ?? -Infinity)
      || (red.reps.get(a.dest)?.nombre ?? '').localeCompare(red.reps.get(b.dest)?.nombre ?? ''));
}

export type Cadena =
  | { ok: true; saltos: string[]; nivel: Nivel; snrMin: number | null; trace: string | null; tramos: Ruta[] }
  | { ok: false; error: string; de?: string; a?: string };

// Une los mejores tramos entre repetidoras consecutivas de la cadena. Un solo tramo usa el `trace`
// del archivo tal cual; varios tramos se componen aquí: ida y vuelta sobre los saltos unidos (sin
// repetir el punto de unión). Nivel = el peor de los tramos; con algún tramo C no hay trace.
export function composeChain(red: Red, cadena: string[]): Cadena {
  if (cadena.length < 2) return { ok: false, error: 'Elegí al menos dos repetidoras' };
  const tramos: Ruta[] = [];
  for (let i = 0; i < cadena.length - 1; i++) {
    const r = red.rutas.get(cadena[i])?.get(cadena[i + 1]);
    if (!r) return { ok: false, error: 'Sin ruta conocida', de: cadena[i], a: cadena[i + 1] };
    tramos.push(r);
  }
  const saltos = tramos.flatMap((t, i) => (i === 0 ? t.saltos : t.saltos.slice(1)));
  const nivel = tramos.reduce<Nivel>((w, t) => (ORDEN[t.nivel] > ORDEN[w] ? t.nivel : w), 'A');
  const snrs = tramos.map((t) => t.snrMin).filter((s): s is number => s !== null);
  const snrMin = snrs.length ? Math.min(...snrs) : null;
  const trace = tramos.some((t) => t.trace === null)
    ? null
    : tramos.length === 1
      ? tramos[0].trace
      : saltos.concat(saltos.slice(0, -1).reverse()).join(',');
  return { ok: true, saltos, nivel, snrMin, trace, tramos };
}
