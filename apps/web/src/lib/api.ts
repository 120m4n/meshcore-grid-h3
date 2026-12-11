// Cliente API centralizado. La URL del backend se inyecta en build/runtime
// vía variable de entorno pública PUBLIC_API_URL (docker-compose la define).
const API_URL = import.meta.env.PUBLIC_API_URL || 'http://localhost:8080';

function authHeaders(): Record<string, string> {
  const token = localStorage.getItem('token');
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export async function apiFetch(path: string, options: RequestInit = {}) {
  const res = await fetch(`${API_URL}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...authHeaders(),
      ...(options.headers || {}),
    },
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || `Error ${res.status}`);
  }
  if (res.status === 204) return null;
  return res.json();
}

export interface CellAggregate {
  h3_index: string;
  score_pct: number;
  report_count: number;
  last_report_at: string;
  plus_code: string;
  manual_override: boolean;
  // aporte de lotes CSV aprobados (registros únicos y suma de saltos); 0 si no hay
  import_records: number;
  import_saltos: number;
}

export function getCells(): Promise<CellAggregate[]> {
  return apiFetch('/api/v1/cells');
}

export interface CellPage {
  items: CellAggregate[];
  total: number;
  page: number;
  page_size: number;
}

// Paginado server-side (100/página por defecto) — lo usa la tabla
// "Celdas activas" del admin. Sin query param "page" (getCells arriba),
// el mismo endpoint devuelve el array plano completo que necesita el
// mapa público.
export type CellSortField = 'h3_index' | 'plus_code' | 'score_pct' | 'last_report_at';
export type SortOrder = 'asc' | 'desc';

export function getCellsPage(params: {
  page: number;
  pageSize?: number;
  q?: string;
  sortBy?: CellSortField;
  order?: SortOrder;
}): Promise<CellPage> {
  const search = new URLSearchParams({ page: String(params.page) });
  if (params.pageSize) search.set('page_size', String(params.pageSize));
  if (params.q) search.set('q', params.q);
  if (params.sortBy) search.set('sort_by', params.sortBy);
  if (params.order) search.set('order', params.order);
  return apiFetch(`/api/v1/cells?${search.toString()}`);
}

export function updateCellScore(h3Index: string, scorePct: number) {
  return apiFetch(`/api/v1/admin/cells/${h3Index}/score`, {
    method: 'PATCH',
    body: JSON.stringify({ score_pct: scorePct }),
  });
}

export function revertCellScore(h3Index: string) {
  return apiFetch(`/api/v1/admin/cells/${h3Index}/score`, { method: 'DELETE' });
}

export function login(email: string, password: string) {
  return apiFetch('/api/v1/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
}

export function register(
  email: string,
  password: string,
  display_name: string,
  invite_code: string,
  website: string = '' // honeypot: siempre vacío en un envío humano real
) {
  return apiFetch('/api/v1/auth/register', {
    method: 'POST',
    body: JSON.stringify({ email, password, display_name, invite_code, website }),
  });
}

export function validateInviteCode(code: string): Promise<{ valid: boolean }> {
  return apiFetch('/api/v1/auth/invite-codes/validate', {
    method: 'POST',
    body: JSON.stringify({ code }),
  });
}

export interface InviteCode {
  code: string;
  created_by: string;
  created_at: string;
  expires_at: string;
  used_by?: string;
  used_at?: string;
}

export function generateInviteCode(): Promise<InviteCode> {
  return apiFetch('/api/v1/admin/invite-codes', { method: 'POST' });
}

export function listInviteCodes(): Promise<InviteCode[]> {
  return apiFetch('/api/v1/admin/invite-codes');
}

export function createReport(input: {
  lat?: number;
  lon?: number;
  plus_code?: string;
  reporter_display_name?: string;
  signal_quality: string;
  message?: string;
}) {
  return apiFetch('/api/v1/reports', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function getPendingReports() {
  return apiFetch('/api/v1/admin/reports?status=pending');
}

export function reviewReport(id: string, status: 'approved' | 'rejected') {
  return apiFetch(`/api/v1/admin/reports/${id}`, {
    method: 'PATCH',
    body: JSON.stringify({ status }),
  });
}

export function deleteCell(h3Index: string) {
  return apiFetch(`/api/v1/admin/cells/${h3Index}`, { method: 'DELETE' });
}

export interface CellOrigin {
  plus_code: string;
  lat_lo: number;
  lat_hi: number;
  lng_lo: number;
  lng_hi: number;
}

export function getCellOrigins(h3Index: string): Promise<CellOrigin[]> {
  return apiFetch(`/api/v1/cells/${h3Index}/origins`);
}

export interface RadialSimulationRequest {
  origin_lat: number;
  origin_lon: number;
  origin_height_m: number;
  angle_step_deg: number;
  max_distance_m: number;
  sample_step_m: number;
  earth_curvature: boolean;
  refraction_k?: number;
  start_angle_deg: number;
  end_angle_deg: number;
}

export interface RadialSimulationRay {
  angle_deg: number;
  end_lat: number;
  end_lon: number;
  distance_m: number;
  link_status: 'clear' | 'degraded' | 'blocked';
  fresnel_clear_pct: number;
  // Legado: derivado en el backend de link_status != 'clear'. Ya no se
  // lee en el frontend (ver radialSimulation.ts), se mantiene en el
  // tipo por si algo más lo necesita.
  collided: boolean;
  collision_lat: number;
  collision_lon: number;
  collision_elev_m: number;
}

export interface RadialSimulationResponse {
  rays: RadialSimulationRay[];
  metadata: {
    dem_source: string;
    dem_resolution_m: number;
    compute_ms: number;
    fresnel_table: Array<{ distance_m: number; fresnel_radius_m: number; height_extra_m: number }>;
  };
}

// Endpoint admin-only (requiere JWT con role=admin) — ver
// middleware.RequireAdmin en el router.
export function simulateRadialLOS(
  input: RadialSimulationRequest,
  signal?: AbortSignal
): Promise<RadialSimulationResponse> {
  return apiFetch('/api/v1/admin/simulations/radial', {
    method: 'POST',
    body: JSON.stringify(input),
    signal,
  });
}

// --- Importación de CSV de saltos (lotes revisados por un admin) ---
export interface ImportBatch {
  id: string; filename: string; uploader: string;
  rows: number; duplicates: number; rejected: number; outside_area: number;
  min_lat: number; max_lat: number; min_lon: number; max_lon: number;
  status: 'pending' | 'approved' | 'rejected' | 'revoked';
  reviewer: string | null; reviewed_at: string | null; review_note: string | null; created_at: string;
  mine?: boolean; // lo subió el usuario actual (no puede aprobarlo)
}
export interface ImportCell {
  h3_index: string; registros: number; saltos: number; saltos_unico: number | null; clase: 'buena' | 'unica';
}

// multipart: apiFetch fuerza Content-Type JSON, así que aquí va fetch directo.
export async function uploadImport(file: File): Promise<{ id: string; rows: number; duplicates: number; outside_area: number; rejected_total: number; message: string }> {
  const body = new FormData();
  body.append('file', file);
  const res = await fetch(`${API_URL}/api/v1/imports`, { method: 'POST', headers: authHeaders(), body });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || `Error ${res.status}`);
  return json;
}
export const getMyImports = (): Promise<ImportBatch[]> => apiFetch('/api/v1/imports/mine');
export const getMyPendingImportCells = (): Promise<ImportCell[]> => apiFetch('/api/v1/imports/mine/cells');
export const adminListImports = (): Promise<ImportBatch[]> => apiFetch('/api/v1/admin/imports');
export const adminImportCells = (id: string): Promise<ImportCell[]> => apiFetch(`/api/v1/admin/imports/${id}/cells`);
export const reviewImport = (id: string, status: 'approved' | 'rejected' | 'revoked', note: string) =>
  apiFetch(`/api/v1/admin/imports/${id}`, { method: 'PATCH', body: JSON.stringify({ status, note }) });

export interface AdminUser {
  id: string; email: string; display_name: string; role: 'user' | 'admin';
  created_at: string; reports: number; mine: boolean;
}
export const listUsers = (): Promise<AdminUser[]> => apiFetch('/api/v1/admin/users');
export const setUserRole = (id: string, role: 'user' | 'admin') =>
  apiFetch(`/api/v1/admin/users/${id}/role`, { method: 'PATCH', body: JSON.stringify({ role }) });
export const resetUserPassword = (id: string): Promise<{ password: string }> =>
  apiFetch(`/api/v1/admin/users/${id}/password`, { method: 'POST' });

export interface ServiceToken {
  id: string; name: string; user_email: string; created_at: string;
  last_used_at: string | null; revoked_at: string | null; reports: number;
}
export const listServiceTokens = (): Promise<ServiceToken[]> => apiFetch('/api/v1/admin/service-tokens');
export const createServiceToken = (name: string): Promise<{ id: string; name: string; token: string }> =>
  apiFetch('/api/v1/admin/service-tokens', { method: 'POST', body: JSON.stringify({ name }) });
export const revokeServiceToken = (id: string) =>
  apiFetch(`/api/v1/admin/service-tokens/${id}`, { method: 'DELETE' });
