import type {
  AdminStatusResponse,
  AgentDrilldownMetric,
  AgentDrilldownResponse,
  AppSettings,
  CallRecord,
  CallbackCategory,
  CentralDashboardPayload,
  DashboardPayload,
  DrilldownKind,
  DrilldownResponse,
  FilterParams,
  FollowUpStatus,
  FrtAcdDrilldownResponse,
  ImportBatch,
  LeadAuditEntry,
  MissedCallCase,
  OverviewDrilldownResponse,
  OverviewDrilldownScope,
  OverviewReportPayload,
  PaginatedImportsResponse,
} from '../../shared/constants.ts';

// Admin token is intentionally kept in memory only (never localStorage/sessionStorage).
let inMemoryAdminToken = '';

export function setInMemoryAdminToken(token: string): void {
  inMemoryAdminToken = token.trim();
}

export function getInMemoryAdminToken(): string {
  return inMemoryAdminToken;
}

function adminHeaders(extra?: HeadersInit): Headers {
  const headers = new Headers(extra);
  if (inMemoryAdminToken) {
    headers.set('Authorization', `Bearer ${inMemoryAdminToken}`);
  }
  return headers;
}

export class ApiError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function getIstTodayIso(): string {
  const ist = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
  const y = ist.getUTCFullYear();
  const m = String(ist.getUTCMonth() + 1).padStart(2, '0');
  const d = String(ist.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function shiftIsoDate(isoDate: string, deltaDays: number): string {
  const ms = Date.parse(`${isoDate}T12:00:00Z`) + deltaDays * 86400_000;
  const d = new Date(ms);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function getPresetRange(preset: string): { startDate: string; endDate: string } {
  const today = getIstTodayIso();
  const [yStr, mStr] = today.split('-');
  const y = Number(yStr);
  const m = Number(mStr);

  switch (preset) {
    case 'today':
      return { startDate: today, endDate: today };
    case 'yesterday': {
      const yd = shiftIsoDate(today, -1);
      return { startDate: yd, endDate: yd };
    }
    case 'last7':
      return { startDate: shiftIsoDate(today, -6), endDate: today };
    case 'last30':
      return { startDate: shiftIsoDate(today, -29), endDate: today };
    case 'thisMonth':
      return { startDate: `${y}-${String(m).padStart(2, '0')}-01`, endDate: today };
    case 'prevMonth': {
      const firstThisMonth = new Date(Date.UTC(y, m - 1, 1));
      const lastPrevMonth = new Date(firstThisMonth.getTime() - 86400_000);
      const py = lastPrevMonth.getUTCFullYear();
      const pm = lastPrevMonth.getUTCMonth() + 1;
      const pd = lastPrevMonth.getUTCDate();
      return {
        startDate: `${py}-${String(pm).padStart(2, '0')}-01`,
        endDate: `${py}-${String(pm).padStart(2, '0')}-${String(pd).padStart(2, '0')}`,
      };
    }
    default:
      return { startDate: shiftIsoDate(today, -29), endDate: today };
  }
}

export function buildQueryString(filters: FilterParams): string {
  const params = new URLSearchParams();
  if (filters.startDate) params.set('startDate', filters.startDate);
  if (filters.endDate) params.set('endDate', filters.endDate);
  if (filters.startTime) params.set('startTime', filters.startTime);
  if (filters.endTime) params.set('endTime', filters.endTime);
  if (filters.agent && filters.agent !== 'ALL') params.set('agent', filters.agent);
  if (filters.status && filters.status !== 'ALL') params.set('status', filters.status);
  if (filters.classification && filters.classification !== 'ALL') {
    params.set('classification', filters.classification);
  }
  if (filters.bucket && filters.bucket !== 'ALL') params.set('bucket', filters.bucket);
  if (filters.department && filters.department !== 'ALL') {
    params.set('department', filters.department);
  }
  if (filters.phone && filters.phone.trim()) params.set('phone', filters.phone.trim());
  if (filters.sortBy) params.set('sortBy', filters.sortBy);
  if (filters.sortDir) params.set('sortDir', filters.sortDir);
  if (filters.page) params.set('page', String(filters.page));
  if (filters.pageSize) params.set('pageSize', String(filters.pageSize));
  return params.toString();
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    let code: string | undefined;
    try {
      const body = (await res.json()) as { error?: string; code?: string };
      if (body.error) msg = body.error;
      if (body.code) code = body.code;
    } catch {
      // ignore json parse error
    }
    throw new ApiError(msg, res.status, code);
  }
  return (await res.json()) as T;
}

// ---------------------------------------------------------------------------
// CENTRALIZED DUAL-COUNTING DASHBOARD API
// ---------------------------------------------------------------------------
export async function apiGetCentralDashboard(
  filters: FilterParams,
  recoveryWindowHours?: number
): Promise<CentralDashboardPayload> {
  const qs = buildOverviewDateQuery(filters);
  if (recoveryWindowHours !== undefined) {
    qs.set('recoveryWindowHours', String(recoveryWindowHours));
  }
  const s = qs.toString();
  return fetchJson<CentralDashboardPayload>(`/api/central-dashboard${s ? `?${s}` : ''}`);
}

export async function apiGetDashboard(filters: FilterParams): Promise<DashboardPayload> {
  const qs = buildQueryString(filters);
  return fetchJson<DashboardPayload>(`/api/dashboard${qs ? `?${qs}` : ''}`);
}

// ---------------------------------------------------------------------------
// ADMIN AUTH API
// ---------------------------------------------------------------------------
export async function apiGetAdminStatus(): Promise<AdminStatusResponse> {
  return fetchJson<AdminStatusResponse>('/api/admin/status');
}

export async function apiSetupAdmin(passcode: string): Promise<{ ok: boolean; source: 'db' }> {
  return fetchJson('/api/admin/setup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ passcode }),
  });
}

export async function apiVerifyAdmin(passcode: string): Promise<{ ok: boolean; source: 'env' | 'db' }> {
  return fetchJson('/api/admin/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ passcode }),
  });
}

export interface MissedCallsResponse {
  items: MissedCallCase[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  summary: {
    totalMissed: number;
    filteredTotal: number;
    recovered: number;
    lost: number;
    pending: number;
    repeatCases: number;
  };
}

export async function apiGetMissedCalls(filters: FilterParams): Promise<MissedCallsResponse> {
  const qs = buildQueryString(filters);
  return fetchJson<MissedCallsResponse>(`/api/missed-calls${qs ? `?${qs}` : ''}`);
}

export interface CallbacksResponse {
  items: MissedCallCase[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export async function apiGetCallbacks(
  filters: FilterParams,
  category: CallbackCategory,
  ageing: string
): Promise<CallbacksResponse> {
  const qs = new URLSearchParams(buildQueryString(filters));
  qs.set('category', category);
  if (ageing && ageing !== 'ALL') qs.set('ageing', ageing);
  return fetchJson<CallbacksResponse>(`/api/callbacks?${qs.toString()}`);
}

export interface CallRecordWithIst extends CallRecord {
  dateIst: string;
  timeIst: string;
}

export interface CallRecordsResponse {
  items: CallRecordWithIst[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export async function apiGetCallRecords(filters: FilterParams): Promise<CallRecordsResponse> {
  const qs = buildQueryString(filters);
  return fetchJson<CallRecordsResponse>(`/api/call-records${qs ? `?${qs}` : ''}`);
}

export async function apiGetLeadAudit(): Promise<{ items: LeadAuditEntry[] }> {
  return fetchJson<{ items: LeadAuditEntry[] }>('/api/leads/audit');
}

export async function apiUpdateLead(
  caseKey: string,
  payload: {
    followUpStatus: FollowUpStatus;
    notes: string;
    updatedBy?: string;
    phoneNormalized?: string;
  }
): Promise<void> {
  await fetchJson(`/api/leads/${encodeURIComponent(caseKey)}`, {
    method: 'PATCH',
    headers: adminHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
}

// ---------------------------------------------------------------------------
// IMPORTS (Paginated history, SHA-256 fingerprint preview, protected confirm/delete)
// ---------------------------------------------------------------------------
export async function apiGetImports(
  page: number = 1,
  pageSize: number = 25
): Promise<PaginatedImportsResponse> {
  return fetchJson<PaginatedImportsResponse>(
    `/api/imports?page=${encodeURIComponent(page)}&pageSize=${encodeURIComponent(pageSize)}`
  );
}

export async function apiDeleteImportBatch(
  batchId: string
): Promise<{ ok: boolean; batchId: string; fileName: string | null; deletedRecords: number }> {
  return fetchJson(`/api/imports/${encodeURIComponent(batchId)}`, {
    method: 'DELETE',
    headers: adminHeaders(),
  });
}

export async function apiReprocessImports(): Promise<{ reprocessedCases: number; totalRecords: number }> {
  return fetchJson('/api/imports/reprocess', {
    method: 'POST',
    headers: adminHeaders(),
  });
}

export interface ImportPreviewResponse {
  fileName: string;
  format: 'csv' | 'xlsx';
  detectedType: 'call_records' | 'missed_call_details';
  headers: string[];
  totalRows: number;
  fileFingerprint?: string;
  duplicateFileBatch?: {
    id: string;
    fileName: string;
    createdAt: string;
    importedRows: number;
  } | null;
  previewRows: Record<string, string>[];
  suggestedMapping: Record<string, string>;
  validationPreview: {
    validRows: number;
    duplicateRows: number;
    invalidRows: number;
    rejectedRows?: number;
    failedRows: number;
    unmappedAgents: string[];
    validationErrors: { rowNumber: number; reason: string }[];
  };
}

export async function apiPreviewImport(file: File): Promise<ImportPreviewResponse> {
  const fd = new FormData();
  fd.append('file', file);
  return fetchJson<ImportPreviewResponse>('/api/imports/preview', { method: 'POST', body: fd });
}

export interface ImportConfirmResponse {
  batch: ImportBatch;
  summary: {
    totalRows: number;
    validRows?: number;
    importedRows: number;
    duplicateRows: number;
    invalidRows: number;
    rejectedRows?: number;
    failedRows: number;
    unmappedAgents: string[];
    validationErrors: { rowNumber: number; reason: string }[];
  };
}

export async function apiConfirmImport(
  file: File,
  fileType: 'call_records' | 'missed_call_details',
  mapping: Record<string, string>
): Promise<ImportConfirmResponse> {
  const fd = new FormData();
  fd.append('file', file);
  fd.append('fileType', fileType);
  fd.append('mapping', JSON.stringify(mapping));
  return fetchJson<ImportConfirmResponse>('/api/imports/confirm', {
    method: 'POST',
    headers: adminHeaders(),
    body: fd,
  });
}

export async function apiMapAgent(rawName: string, canonicalAgent: string): Promise<void> {
  await fetchJson('/api/mappings', {
    method: 'POST',
    headers: adminHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ rawName, canonicalAgent }),
  });
}

export async function apiGetSettings(): Promise<AppSettings> {
  return fetchJson<AppSettings>('/api/settings');
}

export async function apiUpdateSettings(payload: {
  slaThresholdMinutes: number;
  observationWindowHours: number;
  minSampleForRanking: number;
  defaultDateRange?: string;
  retentionDays?: number;
  departments: string[];
  scoreWeights?: {
    recoveryRate: number;
    slaCompliance: number;
    fastRecovery: number;
    lowLostRate: number;
  };
}): Promise<AppSettings> {
  return fetchJson<AppSettings>('/api/settings', {
    method: 'PUT',
    headers: adminHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
}

export async function apiGetDbHealth(): Promise<{ mode: 'postgres' | 'local'; ok: boolean; latencyMs: number }> {
  return fetchJson('/api/health/db');
}

export async function apiLoadSampleData(): Promise<{ imported: number; duplicates: number; totalRows: number }> {
  return fetchJson('/api/sample-data', {
    method: 'POST',
    headers: adminHeaders(),
  });
}

export async function apiClearAllData(): Promise<void> {
  await fetchJson('/api/data', {
    method: 'DELETE',
    headers: adminHeaders(),
  });
}

export type ExportReportType =
  | 'overall-summary'
  | 'agent-performance'
  | 'missed-calls'
  | 'lost-leads'
  | 'callback-management'
  | 'recovery-analysis'
  | 'customer-attribution'
  | 'sla-performance'
  | 'repeat-callers'
  | 'data-quality'
  | 'daily-historical'
  | 'call-records';

export function triggerExport(
  report: ExportReportType,
  format: 'csv' | 'xlsx',
  filters: FilterParams
): void {
  const qs = buildQueryString(filters);
  const url = `/api/export/${report}?format=${format}${qs ? `&${qs}` : ''}`;
  const link = document.createElement('a');
  link.href = url;
  link.download = `pulseline_${report}.${format}`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export interface DrilldownQueryOptions {
  kind: DrilldownKind;
  maxMinutes?: number | null;
  above60?: boolean;
  hour?: number;
}

function buildDrilldownQuery(filters: FilterParams, opts: DrilldownQueryOptions): string {
  const qs = new URLSearchParams(buildQueryString(filters));
  qs.set('kind', opts.kind);
  if (opts.above60 || opts.maxMinutes === null) {
    qs.set('above60', 'true');
  } else if (opts.maxMinutes !== undefined) {
    qs.set('maxMinutes', String(opts.maxMinutes));
  }
  if (opts.hour !== undefined) {
    qs.set('hour', String(opts.hour));
  }
  return qs.toString();
}

export async function apiGetDrilldown(
  filters: FilterParams,
  opts: DrilldownQueryOptions
): Promise<DrilldownResponse> {
  const qs = buildDrilldownQuery(filters, opts);
  return fetchJson<DrilldownResponse>(`/api/drilldown?${qs}`);
}

export function triggerDrilldownExport(
  format: 'csv' | 'xlsx',
  filters: FilterParams,
  opts: DrilldownQueryOptions
): void {
  const qs = buildDrilldownQuery(filters, opts);
  const url = `/api/export/drilldown?format=${format}&${qs}`;
  const link = document.createElement('a');
  link.href = url;
  link.download = `pulseline_${opts.kind}.${format}`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export interface OverviewDrilldownParams {
  scope: OverviewDrilldownScope;
  dateKey?: string;
  hour?: number;
  agentName?: string;
  bucketMinutes?: number;
}

function buildOverviewDateQuery(filters: FilterParams): URLSearchParams {
  const qs = new URLSearchParams();
  if (filters.startDate) qs.set('startDate', filters.startDate);
  if (filters.endDate) qs.set('endDate', filters.endDate);
  if (filters.startTime) qs.set('startTime', filters.startTime);
  if (filters.endTime) qs.set('endTime', filters.endTime);
  return qs;
}

export async function apiGetOverviewReport(filters: FilterParams): Promise<OverviewReportPayload> {
  const qs = buildOverviewDateQuery(filters).toString();
  return fetchJson<OverviewReportPayload>(`/api/overview-report${qs ? `?${qs}` : ''}`);
}

export async function apiGetOverviewDrilldown(
  filters: FilterParams,
  params: OverviewDrilldownParams
): Promise<OverviewDrilldownResponse> {
  const qs = buildOverviewDateQuery(filters);
  qs.set('scope', params.scope);
  if (params.dateKey) qs.set('dateKey', params.dateKey);
  if (params.hour !== undefined) qs.set('hour', String(params.hour));
  if (params.agentName) qs.set('agentName', params.agentName);
  if (params.bucketMinutes !== undefined) qs.set('bucketMinutes', String(params.bucketMinutes));
  return fetchJson<OverviewDrilldownResponse>(`/api/overview-drilldown?${qs.toString()}`);
}

export function triggerOverviewTableExport(
  table: 'overall-day' | 'overall-hour' | 'agents' | 'comparison' | 'frt-acd-agents',
  format: 'csv' | 'xlsx',
  filters: FilterParams
): void {
  const qs = buildOverviewDateQuery(filters);
  qs.set('format', format);
  const url = `/api/export/overview-table/${table}?${qs.toString()}`;
  const link = document.createElement('a');
  link.href = url;
  link.download = `pulseline_${table}.${format}`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export function triggerOverviewDrilldownExport(
  format: 'csv' | 'xlsx',
  filters: FilterParams,
  params: OverviewDrilldownParams
): void {
  const qs = buildOverviewDateQuery(filters);
  qs.set('format', format);
  qs.set('scope', params.scope);
  if (params.dateKey) qs.set('dateKey', params.dateKey);
  if (params.hour !== undefined) qs.set('hour', String(params.hour));
  if (params.agentName) qs.set('agentName', params.agentName);
  if (params.bucketMinutes !== undefined) qs.set('bucketMinutes', String(params.bucketMinutes));
  const url = `/api/export/overview-drilldown?${qs.toString()}`;
  const link = document.createElement('a');
  link.href = url;
  link.download = `pulseline_overview_${params.scope}.${format}`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

// ---------------------------------------------------------------------------
// AGENT-WISE & OVERALL DRILL-DOWN API (Server-side filtering & pagination)
// ---------------------------------------------------------------------------
export interface AgentDrilldownQueryParams {
  metric: AgentDrilldownMetric;
  agent?: string;
  mode?: 'day' | 'hour';
  dateKey?: string;
  hour?: number;
  search?: string;
  filterDate?: string;
  filterAgent?: string;
  filterStatus?: string;
  sortBy?: string;
  sortDir?: 'asc' | 'desc';
  page?: number;
  pageSize?: number;
}

function buildAgentDrilldownQs(
  filters: FilterParams,
  params: AgentDrilldownQueryParams
): URLSearchParams {
  const qs = buildOverviewDateQuery(filters);
  qs.set('metric', params.metric);
  if (params.agent) qs.set('agent', params.agent);
  if (params.mode) qs.set('mode', params.mode);
  if (params.dateKey) qs.set('dateKey', params.dateKey);
  if (params.hour !== undefined) qs.set('hour', String(params.hour));
  if (params.search && params.search.trim()) qs.set('search', params.search.trim());
  if (params.filterDate) qs.set('filterDate', params.filterDate);
  if (params.filterAgent && params.filterAgent !== 'ALL') qs.set('filterAgent', params.filterAgent);
  if (params.filterStatus && params.filterStatus !== 'all') qs.set('filterStatus', params.filterStatus);
  if (params.sortBy) qs.set('sortBy', params.sortBy);
  if (params.sortDir) qs.set('sortDir', params.sortDir);
  if (params.page) qs.set('page', String(params.page));
  if (params.pageSize) qs.set('pageSize', String(params.pageSize));
  return qs;
}

export async function apiGetAgentDrilldown(
  filters: FilterParams,
  params: AgentDrilldownQueryParams
): Promise<AgentDrilldownResponse> {
  const qs = buildAgentDrilldownQs(filters, params);
  return fetchJson<AgentDrilldownResponse>(`/api/agent-drilldown?${qs.toString()}`);
}

export function triggerAgentDrilldownExport(
  format: 'csv' | 'xlsx',
  filters: FilterParams,
  params: AgentDrilldownQueryParams
): void {
  const qs = buildAgentDrilldownQs(filters, params);
  qs.set('format', format);
  const url = `/api/export/agent-drilldown?${qs.toString()}`;
  const link = document.createElement('a');
  link.href = url;
  const slug = `${params.agent || 'team'}_${params.metric}`
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_');
  link.download = `pulseline_drilldown_${slug}.${format}`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

// ---------------------------------------------------------------------------
// FRT & ACD DRILL-DOWN API
// ---------------------------------------------------------------------------
export interface FrtAcdDrilldownQueryParams {
  metric: 'frt' | 'acd';
  agent?: string;
  mode?: 'day' | 'hour';
  dateKey?: string;
  hour?: number;
  responseStatus?: 'all' | 'responded' | 'unanswered';
  callDirection?: 'all' | 'incoming' | 'outgoing';
  search?: string;
  sortBy?: string;
  sortDir?: 'asc' | 'desc';
  page?: number;
  pageSize?: number;
}

function buildFrtAcdDrilldownQs(
  filters: FilterParams,
  params: FrtAcdDrilldownQueryParams
): URLSearchParams {
  const qs = buildOverviewDateQuery(filters);
  qs.set('metric', params.metric);
  if (params.agent && params.agent !== 'ALL') qs.set('agent', params.agent);
  if (params.mode) qs.set('mode', params.mode);
  if (params.dateKey) qs.set('dateKey', params.dateKey);
  if (params.hour !== undefined) qs.set('hour', String(params.hour));
  if (params.responseStatus && params.responseStatus !== 'all') {
    qs.set('responseStatus', params.responseStatus);
  }
  if (params.callDirection && params.callDirection !== 'all') {
    qs.set('callDirection', params.callDirection);
  }
  if (params.search && params.search.trim()) qs.set('search', params.search.trim());
  if (params.sortBy) qs.set('sortBy', params.sortBy);
  if (params.sortDir) qs.set('sortDir', params.sortDir);
  if (params.page) qs.set('page', String(params.page));
  if (params.pageSize) qs.set('pageSize', String(params.pageSize));
  return qs;
}

export async function apiGetFrtAcdDrilldown(
  filters: FilterParams,
  params: FrtAcdDrilldownQueryParams
): Promise<FrtAcdDrilldownResponse> {
  const qs = buildFrtAcdDrilldownQs(filters, params);
  return fetchJson<FrtAcdDrilldownResponse>(`/api/frt-acd-drilldown?${qs.toString()}`);
}

export function triggerFrtAcdDrilldownExport(
  format: 'csv' | 'xlsx',
  filters: FilterParams,
  params: FrtAcdDrilldownQueryParams
): void {
  const qs = buildFrtAcdDrilldownQs(filters, params);
  qs.set('format', format);
  const url = `/api/export/frt-acd-drilldown?${qs.toString()}`;
  const link = document.createElement('a');
  link.href = url;
  const slug = `${params.metric}_${params.agent || 'all'}`
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_');
  link.download = `pulseline_${slug}.${format}`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

