import crypto from 'node:crypto';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import multer from 'multer';
import * as XLSX from 'xlsx';
import { z } from 'zod';
import {
  APPROVED_AGENTS,
  FOLLOW_UP_STATUSES,
  type AdminStatusResponse,
  type AgentDrilldownMetric,
  type CallbackCategory,
  type DrilldownKind,
  type FilterParams,
  type ImportBatch,
  type OverviewDrilldownScope,
} from '../shared/constants.ts';
import { buildCentralDashboardPayload } from './centralEngine.ts';
import {
  buildAgentDrilldownPayload,
  VALID_AGENT_DRILLDOWN_METRICS,
} from './drilldownEngine.ts';
import {
  buildFrtAcdDrilldownPayload,
  type FrtAcdDrilldownQuery,
} from './frtAcdEngine.ts';
import {
  DatabaseConfigError,
  checkDatabaseHealth,
  clearAllData,
  deleteImportBatch,
  findBatchByFingerprint,
  getAllDataSnapshot,
  getImportBatchesPaginated,
  getScopedDataSnapshot,
  insertCallRecordsIdempotent,
  saveAgentMapping,
  saveLeadOverrideWithAudit,
  updateSettings,
} from './db.ts';
import {
  buildRecordsFromParsedRows,
  parseUploadedBuffer,
  type ImportFileType,
} from './importParser.ts';
import {
  buildAllMissedCallCases,
  buildDashboardPayload,
  buildDrilldownPayload,
  buildOverviewDrilldownPayload,
  buildOverviewReportPayload,
  filterCases,
  filterRecords,
  toIstParts,
} from './recoveryEngine.ts';
import { generateSampleDataset } from './sampleData.ts';

const VALID_OVERVIEW_SCOPES = new Set<OverviewDrilldownScope>([
  'day_missed',
  'hour_calls',
  'hour_missed',
  'agent_missed',
  'agent_recovered_bucket',
  'day_recovered',
  'hour_recovered',
  'total_missed',
  'total_recovered',
]);

const VALID_DRILLDOWN_KINDS = new Set<DrilldownKind>([
  'missed_events',
  'outgoing_failed',
  'unique_customers',
  'connected_customers',
  'lost_customers',
  'pending_customers',
  'callback_attempts',
  'missed_before_recovery',
  'recovery_bucket',
  'never_connected',
  'hourly_missed',
  'total_unique_calls',
  'unique_connected_calls',
  'unassigned_support_missed',
]);

function safeEqualStrings(a: string, b: string): boolean {
  const digestA = crypto.createHash('sha256').update(a, 'utf-8').digest();
  const digestB = crypto.createHash('sha256').update(b, 'utf-8').digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

function extractAdminToken(req: Request): string {
  const auth = req.headers.authorization;
  if (typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  const header = req.headers['x-admin-secret'];
  if (typeof header === 'string' && header.trim()) {
    return header.trim();
  }
  return '';
}

function getAdminStatus(): AdminStatusResponse {
  const envSecret = process.env.ADMIN_API_SECRET?.trim();
  if (envSecret) return { configured: true, source: 'env' };
  return { configured: false, source: 'none' };
}

function verifyAdminToken(token: string): boolean {
  if (!token) return false;
  const envSecret = process.env.ADMIN_API_SECRET?.trim();
  if (!envSecret) return false;
  return safeEqualStrings(token, envSecret);
}

function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  const status = getAdminStatus();
  if (!status.configured) {
    res.status(401).json({
      error: 'ADMIN_API_SECRET is not configured on the server. Set ADMIN_API_SECRET in your environment variables to enable write actions.',
      code: 'ADMIN_NOT_CONFIGURED',
    });
    return;
  }
  const token = extractAdminToken(req);
  if (!verifyAdminToken(token)) {
    res.status(401).json({
      error: 'Unauthorized write operation. Provide a valid ADMIN_API_SECRET.',
      code: 'ADMIN_UNAUTHORIZED',
    });
    return;
  }
  next();
}

function computeFileFingerprint(buffer: Buffer): string {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function parseFilters(query: Record<string, unknown>): FilterParams {
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
  const pageRaw = Number(query.page);
  const pageSizeRaw = Number(query.pageSize);
  return {
    startDate: str(query.startDate),
    endDate: str(query.endDate),
    startTime: str(query.startTime),
    endTime: str(query.endTime),
    agent: str(query.agent),
    status: str(query.status),
    classification: str(query.classification),
    bucket: str(query.bucket),
    department: str(query.department),
    phone: str(query.phone),
    sortBy: str(query.sortBy),
    sortDir: query.sortDir === 'asc' ? 'asc' : 'desc',
    page: Number.isFinite(pageRaw) && pageRaw >= 1 ? Math.floor(pageRaw) : 1,
    pageSize:
      Number.isFinite(pageSizeRaw) && pageSizeRaw >= 1 && pageSizeRaw <= 200
        ? Math.floor(pageSizeRaw)
        : 25,
  };
}

function escapeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

function sendTabularExport(
  res: Response,
  rows: Record<string, unknown>[],
  baseFileName: string,
  format: 'csv' | 'xlsx',
  sheetName: string = 'Report'
): void {
  if (format === 'xlsx') {
    const safeRows = rows.map((row) => {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(row)) {
        if (typeof v === 'string' && /^[=+\-@\t\r]/.test(v)) {
          out[k] = `'${v}`;
        } else {
          out[k] = v ?? '';
        }
      }
      return out;
    });
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(safeRows);
    const keys = safeRows.length > 0 ? Object.keys(safeRows[0]) : [];
    ws['!cols'] = keys.map((k) => {
      const maxLen = Math.max(
        k.length,
        ...safeRows.slice(0, 100).map((r) => String(r[k] ?? '').length)
      );
      return { wch: Math.min(36, Math.max(12, maxLen + 3)) };
    });
    if (keys.length > 0 && safeRows.length > 0) {
      const lastCol = XLSX.utils.encode_col(keys.length - 1);
      ws['!autofilter'] = { ref: `A1:${lastCol}${safeRows.length + 1}` };
      ws['!freeze'] = { xSplit: 0, ySplit: 1 };
    }
    XLSX.utils.book_append_sheet(wb, ws, sheetName.slice(0, 31));
    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader('Content-Disposition', `attachment; filename="${baseFileName}.xlsx"`);
    res.send(buf);
    return;
  }

  const headers = rows.length > 0 ? Object.keys(rows[0]) : [];
  const lines = [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((r) => headers.map((h) => escapeCsvCell(r[h])).join(',')),
  ];
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${baseFileName}.csv"`);
  res.send(`\uFEFF${lines.join('\r\n')}`);
}

function formatAvgDuration(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds)) return 'N/A';
  const total = Math.max(0, Math.round(seconds));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}m ${String(s).padStart(2, '0')}s`;
}

function parseOverviewDrilldownQuery(query: Record<string, unknown>) {
  const scopeRaw = typeof query.scope === 'string' ? query.scope.trim() : '';
  if (!VALID_OVERVIEW_SCOPES.has(scopeRaw as OverviewDrilldownScope)) return null;
  const hourRaw = Number(query.hour);
  const bucketRaw = Number(query.bucketMinutes);
  return {
    scope: scopeRaw as OverviewDrilldownScope,
    dateKey: typeof query.dateKey === 'string' && query.dateKey.trim() ? query.dateKey.trim() : undefined,
    hour: Number.isFinite(hourRaw) ? Math.max(0, Math.min(23, Math.floor(hourRaw))) : undefined,
    agentName:
      typeof query.agentName === 'string' && query.agentName.trim() ? query.agentName.trim() : undefined,
    bucketMinutes:
      Number.isFinite(bucketRaw) && bucketRaw > 0 ? Math.floor(bucketRaw) : undefined,
  };
}

function parseDrilldownParams(query: Record<string, unknown>): {
  kind: DrilldownKind;
  maxMinutes?: number | null;
  above60?: boolean;
  hour?: number;
} | null {
  const kindRaw = typeof query.kind === 'string' ? query.kind.trim() : '';
  if (!VALID_DRILLDOWN_KINDS.has(kindRaw as DrilldownKind)) return null;
  const above60 = query.above60 === 'true' || query.maxMinutes === 'above60';
  const maxMinRaw = Number(query.maxMinutes);
  const hourRaw = Number(query.hour);
  return {
    kind: kindRaw as DrilldownKind,
    above60,
    maxMinutes: above60
      ? null
      : Number.isFinite(maxMinRaw) && maxMinRaw > 0
      ? Math.floor(maxMinRaw)
      : undefined,
    hour: Number.isFinite(hourRaw) ? Math.max(0, Math.min(23, Math.floor(hourRaw))) : undefined,
  };
}

export function createApiApp(): Express {
  const app = express();
  app.set('trust proxy', 1);

  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
      frameguard: false,
    })
  );

  app.use((req: Request, res: Response, next: NextFunction) => {
    const allowedOrigin = process.env.CORS_ORIGIN?.trim();
    if (allowedOrigin && req.headers.origin === allowedOrigin) {
      res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization,X-Admin-Secret');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.use(express.json({ limit: '2mb' }));

  const clientIpKey = (req: Request): string => {
    const nfIp = req.headers['x-nf-client-connection-ip'];
    if (typeof nfIp === 'string' && nfIp.trim()) return nfIp.trim();
    const fwd = req.headers['x-forwarded-for'];
    if (typeof fwd === 'string' && fwd.trim()) return fwd.split(',')[0].trim();
    return req.ip || 'serverless-client';
  };

  const apiLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 240,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: clientIpKey,
    validate: { ip: false, keyGeneratorIpFallback: false },
    message: { error: 'Too many requests. Please wait a moment and try again.' },
  });

  const writeLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 45,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: clientIpKey,
    validate: { ip: false, keyGeneratorIpFallback: false },
    message: { error: 'Too many update requests. Please slow down.' },
  });

  app.use('/api', apiLimiter);

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 15 * 1024 * 1024, files: 1 },
    fileFilter: (_req, file, cb) => {
      const lower = file.originalname.toLowerCase();
      if (lower.endsWith('.csv') || lower.endsWith('.xlsx') || lower.endsWith('.xls')) {
        cb(null, true);
      } else {
        cb(new Error('Only CSV, XLSX, and XLS files are supported.'));
      }
    },
  });

  // -------------------------------------------------------------------------
  // HEALTH & DB CHECK
  // -------------------------------------------------------------------------
  app.get('/api/health', async (_req, res) => {
    const health = await checkDatabaseHealth();
    if (!health.ok) {
      res.status(503).json({
        status: 'error',
        database: 'disconnected',
        mode: health.mode,
        timezone: 'Asia/Kolkata',
        latencyMs: health.latencyMs,
        error: health.error,
      });
      return;
    }
    res.json({
      status: 'ok',
      database: 'connected',
      mode: health.mode,
      timezone: 'Asia/Kolkata',
      latencyMs: health.latencyMs,
    });
  });

  app.get('/api/health/db', async (_req, res) => {
    const health = await checkDatabaseHealth();
    res.status(health.ok ? 200 : 503).json(health);
  });

  // -------------------------------------------------------------------------
  // ADMIN AUTH (Read-only dashboard stays public; mutations require ADMIN_API_SECRET)
  // -------------------------------------------------------------------------
  app.get('/api/admin/status', (_req, res) => {
    res.json(getAdminStatus());
  });

  app.post('/api/admin/setup', writeLimiter, (_req, res) => {
    const status = getAdminStatus();
    if (status.configured) {
      res.status(409).json({
        error: 'Admin authentication is managed by the server ADMIN_API_SECRET environment variable.',
      });
      return;
    }
    res.status(503).json({
      error: 'ADMIN_API_SECRET must be configured in your server or Netlify environment variables.',
      code: 'ADMIN_NOT_CONFIGURED',
    });
  });

  app.post('/api/admin/verify', writeLimiter, (req, res) => {
    const status = getAdminStatus();
    if (!status.configured) {
      res.status(409).json({
        error: 'ADMIN_API_SECRET is not configured on the server.',
        code: 'ADMIN_NOT_CONFIGURED',
      });
      return;
    }
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
    if (!verifyAdminToken(passcode)) {
      res.status(401).json({ error: 'Invalid ADMIN_API_SECRET.' });
      return;
    }
    res.json({ ok: true, source: status.source });
  });

  // -------------------------------------------------------------------------
  // CENTRALIZED DUAL-COUNTING DASHBOARD (Single Source of Truth)
  // -------------------------------------------------------------------------
  const handleCentralPayload = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const filters = parseFilters(req.query as Record<string, unknown>);
      const winRaw = Number(req.query.recoveryWindowHours);
      const overrideWindow =
        Number.isFinite(winRaw) && winRaw >= 1 && winRaw <= 720 ? Math.floor(winRaw) : undefined;
      const snap = await getAllDataSnapshot();
      const payload = buildCentralDashboardPayload(
        snap.callRecords,
        snap.importBatches,
        snap.agentMappings,
        snap.settings,
        filters,
        Date.now(),
        overrideWindow
      );
      res.json(payload);
    } catch (err) {
      next(err);
    }
  };

  app.get('/api/central-dashboard', handleCentralPayload);
  app.get('/api/analytics', handleCentralPayload);

  app.get('/api/agent-reconciliation', async (req, res, next) => {
    try {
      const filters = parseFilters(req.query as Record<string, unknown>);
      const winRaw = Number(req.query.recoveryWindowHours);
      const overrideWindow =
        Number.isFinite(winRaw) && winRaw >= 1 && winRaw <= 720 ? Math.floor(winRaw) : undefined;
      const snap = await getAllDataSnapshot();
      const payload = buildCentralDashboardPayload(
        snap.callRecords,
        snap.importBatches,
        snap.agentMappings,
        snap.settings,
        filters,
        Date.now(),
        overrideWindow
      );
      res.json({
        activePeriodLabel: payload.activePeriodLabel,
        timezone: payload.timezone,
        recoveryWindowHours: payload.recoveryWindowHours,
        totalStoredRecords: payload.totalStoredRecords,
        comparisonRows: payload.comparisonRows,
        agentReconciliationRows: payload.agentReconciliationRows,
        agentReconciliationTotal: payload.agentReconciliationTotal,
        nonRosterAgentNames: payload.nonRosterAgentNames,
        reconciliationChecks: payload.reconciliationChecks,
        reconciliationAllPassed: payload.reconciliationAllPassed,
        dataQualityDiagnostics: payload.dataQualityDiagnostics,
      });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/recovery', async (req, res, next) => {
    try {
      const filters = parseFilters(req.query as Record<string, unknown>);
      const winRaw = Number(req.query.recoveryWindowHours);
      const overrideWindow =
        Number.isFinite(winRaw) && winRaw >= 1 && winRaw <= 720 ? Math.floor(winRaw) : undefined;
      const snap = await getAllDataSnapshot();
      const payload = buildCentralDashboardPayload(
        snap.callRecords,
        snap.importBatches,
        snap.agentMappings,
        snap.settings,
        filters,
        Date.now(),
        overrideWindow
      );
      res.json({
        activePeriodLabel: payload.activePeriodLabel,
        timezone: payload.timezone,
        recoveryWindowHours: payload.recoveryWindowHours,
        totalStoredRecords: payload.totalStoredRecords,
        recoverySummary: payload.recoverySummary,
        recoveryAgentRows: payload.recoveryAgentRows,
        recoveryAgentTotal: payload.recoveryAgentTotal,
        crossAgentPairs: payload.crossAgentPairs,
        customerOutcomes: payload.customerOutcomes,
      });
    } catch (err) {
      next(err);
    }
  });

  // -------------------------------------------------------------------------
  // EXISTING DASHBOARD & DRILLDOWN ROUTES (Preserved for compatibility)
  // -------------------------------------------------------------------------
  app.get('/api/dashboard', async (req, res, next) => {
    try {
      const filters = parseFilters(req.query as Record<string, unknown>);
      const snap = await getAllDataSnapshot();
      const payload = buildDashboardPayload(
        snap.callRecords,
        snap.importBatches,
        snap.leadOverrides,
        snap.agentMappings,
        snap.settings,
        filters
      );
      res.json(payload);
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/overview-report', async (req, res, next) => {
    try {
      const filters = parseFilters(req.query as Record<string, unknown>);
      const snap = await getAllDataSnapshot();
      const payload = buildOverviewReportPayload(
        snap.callRecords,
        snap.leadOverrides,
        snap.agentMappings,
        snap.settings,
        filters
      );
      res.json(payload);
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/overview-drilldown', async (req, res, next) => {
    try {
      const parsed = parseOverviewDrilldownQuery(req.query as Record<string, unknown>);
      if (!parsed) {
        res.status(400).json({ error: 'Invalid overview drilldown scope.' });
        return;
      }
      const filters = parseFilters(req.query as Record<string, unknown>);
      const snap = await getAllDataSnapshot();
      const payload = buildOverviewDrilldownPayload(
        snap.callRecords,
        snap.leadOverrides,
        snap.agentMappings,
        snap.settings,
        filters,
        parsed.scope,
        {
          dateKey: parsed.dateKey,
          hour: parsed.hour,
          agentName: parsed.agentName,
          bucketMinutes: parsed.bucketMinutes,
        }
      );
      res.json(payload);
    } catch (err) {
      next(err);
    }
  });

  const parseAgentDrilldownQuery = (query: Record<string, unknown>) => {
    const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
    const metricRaw = str(query.metric) ?? '';
    if (!VALID_AGENT_DRILLDOWN_METRICS.has(metricRaw as AgentDrilldownMetric)) return null;
    const hourRaw = query.hour !== undefined && query.hour !== '' ? Number(query.hour) : undefined;
    const pageRaw = Number(query.page);
    const pageSizeRaw = Number(query.pageSize);
    return {
      metric: metricRaw as AgentDrilldownMetric,
      agent: str(query.agent),
      mode: (query.mode === 'hour' ? 'hour' : 'day') as 'day' | 'hour',
      dateKey: str(query.dateKey),
      hour:
        hourRaw !== undefined && Number.isFinite(hourRaw)
          ? Math.max(0, Math.min(23, Math.floor(hourRaw)))
          : undefined,
      search: str(query.search),
      filterDate: str(query.filterDate),
      filterAgent: str(query.filterAgent),
      filterStatus: str(query.filterStatus),
      sortBy: str(query.sortBy),
      sortDir: (query.sortDir === 'asc' ? 'asc' : 'desc') as 'asc' | 'desc',
      page: Number.isFinite(pageRaw) && pageRaw >= 1 ? Math.floor(pageRaw) : 1,
      pageSize:
        Number.isFinite(pageSizeRaw) && pageSizeRaw >= 1 && pageSizeRaw <= 200
          ? Math.floor(pageSizeRaw)
          : 25,
    };
  };

  const parseFrtAcdDrilldownQuery = (q: Record<string, unknown>): FrtAcdDrilldownQuery | null => {
    const metricRaw = typeof q.metric === 'string' ? q.metric.trim() : '';
    if (metricRaw !== 'frt' && metricRaw !== 'acd') return null;

    const agent = typeof q.agent === 'string' && q.agent.trim() ? q.agent.trim() : undefined;
    const mode: 'day' | 'hour' = q.mode === 'hour' ? 'hour' : 'day';
    const dateKey =
      typeof q.dateKey === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(q.dateKey.trim())
        ? q.dateKey.trim()
        : undefined;
    const hourRaw = q.hour !== undefined && q.hour !== '' ? Number(q.hour) : NaN;
    const hour = Number.isInteger(hourRaw) && hourRaw >= 0 && hourRaw <= 23 ? hourRaw : undefined;
    const responseStatus: 'all' | 'responded' | 'unanswered' =
      q.responseStatus === 'responded' || q.responseStatus === 'unanswered'
        ? q.responseStatus
        : 'all';
    const callDirection: 'all' | 'incoming' | 'outgoing' =
      q.callDirection === 'incoming' || q.callDirection === 'outgoing'
        ? q.callDirection
        : 'all';
    const search = typeof q.search === 'string' ? q.search.slice(0, 100) : undefined;
    const sortBy = typeof q.sortBy === 'string' ? q.sortBy.slice(0, 40) : undefined;
    const sortDir: 'asc' | 'desc' = q.sortDir === 'asc' ? 'asc' : 'desc';
    const pageRaw = Number(q.page);
    const pageSizeRaw = Number(q.pageSize);

    return {
      metric: metricRaw,
      agent,
      mode,
      dateKey,
      hour,
      responseStatus,
      callDirection,
      search,
      sortBy,
      sortDir,
      page: Number.isFinite(pageRaw) && pageRaw >= 1 ? Math.floor(pageRaw) : 1,
      pageSize:
        Number.isFinite(pageSizeRaw) && pageSizeRaw >= 10 && pageSizeRaw <= 200
          ? Math.floor(pageSizeRaw)
          : 25,
    };
  };

  app.get('/api/frt-acd-drilldown', async (req, res, next) => {
    try {
      const parsed = parseFrtAcdDrilldownQuery(req.query as Record<string, unknown>);
      if (!parsed) {
        res.status(400).json({ error: 'Invalid FRT/ACD metric requested (expected frt or acd).' });
        return;
      }
      const filters = parseFilters(req.query as Record<string, unknown>);
      const dateOnlyFilters: FilterParams = {
        startDate: filters.startDate,
        endDate: filters.endDate,
        startTime: filters.startTime,
        endTime: filters.endTime,
        department: filters.department,
        phone: filters.phone,
      };
      const snap = await getAllDataSnapshot();
      const periodRecords = filterRecords(snap.callRecords, dateOnlyFilters);
      const payload = buildFrtAcdDrilldownPayload(
        periodRecords,
        snap.callRecords,
        snap.agentMappings,
        dateOnlyFilters,
        parsed
      );
      res.json(payload);
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/export/frt-acd-drilldown', async (req, res, next) => {
    try {
      const parsed = parseFrtAcdDrilldownQuery(req.query as Record<string, unknown>);
      if (!parsed) {
        res.status(400).json({ error: 'Invalid FRT/ACD export metric requested.' });
        return;
      }
      const format = req.query.format === 'xlsx' ? 'xlsx' : 'csv';
      const filters = parseFilters(req.query as Record<string, unknown>);
      const dateOnlyFilters: FilterParams = {
        startDate: filters.startDate,
        endDate: filters.endDate,
        startTime: filters.startTime,
        endTime: filters.endTime,
        department: filters.department,
        phone: filters.phone,
      };
      const snap = await getAllDataSnapshot();
      const periodRecords = filterRecords(snap.callRecords, dateOnlyFilters);
      const payload = buildFrtAcdDrilldownPayload(
        periodRecords,
        snap.callRecords,
        snap.agentMappings,
        dateOnlyFilters,
        { ...parsed, skipPagination: true }
      );

      if (payload.metric === 'frt') {
        const rows = payload.frtRows.map((r) => ({
          'Customer Number': r.phoneDisplay,
          'Enquiry Received Date/Time (IST)': r.enquiryReceivedLabel,
          'Enquiry Received Agent': r.enquiryReceivedAgent,
          'First Response Date/Time (IST)': r.firstResponseLabel ?? '—',
          'First Response Agent': r.firstResponseAgent ?? '—',
          'FRT (Minutes)': r.frtMinutes ?? 'N/A',
          'FRT (Min & Sec)': formatAvgDuration(r.frtSeconds),
          'Response Status':
            r.responseStatus === 'Unanswered'
              ? 'Unanswered'
              : r.responseChannel === 'inbound_received'
              ? 'Responded (Inbound)'
              : 'Responded (Callback)',
        }));
        const slug = (parsed.agent || 'all').toLowerCase().replace(/[^a-z0-9_-]+/g, '_');
        sendTabularExport(res, rows, `pulseline_frt_details_${slug}`, format, 'FRT Details');
        return;
      }

      const rows = payload.acdRows.map((c) => ({
        'Customer Number': c.phoneDisplay,
        'Call Date/Time (IST)': c.callLabel,
        'Agent Name': c.agentName,
        'Call Status': c.callStatus,
        'Call Event': c.callEvent,
        'Actual Duration (Min & Sec)': formatAvgDuration(c.durationSeconds),
        'Actual Duration (Seconds)': c.durationSeconds,
        UID: c.uid,
      }));
      const slug = (parsed.agent || 'all').toLowerCase().replace(/[^a-z0-9_-]+/g, '_');
      sendTabularExport(res, rows, `pulseline_acd_details_${slug}`, format, 'ACD Details');
      return;
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/agent-drilldown', async (req, res, next) => {
    try {
      const parsed = parseAgentDrilldownQuery(req.query as Record<string, unknown>);
      if (!parsed) {
        res.status(400).json({ error: 'Invalid agent drilldown metric requested.' });
        return;
      }
      const filters = parseFilters(req.query as Record<string, unknown>);
      const scoped = await getScopedDataSnapshot({
        startDate: filters.startDate,
        endDate: filters.endDate,
      });
      const payload = buildAgentDrilldownPayload(
        scoped.periodRecords,
        scoped.followUpRecords,
        scoped.agentMappings,
        scoped.settings,
        filters,
        parsed
      );
      res.json(payload);
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/export/agent-drilldown', async (req, res, next) => {
    try {
      const parsed = parseAgentDrilldownQuery(req.query as Record<string, unknown>);
      if (!parsed) {
        res.status(400).json({ error: 'Invalid agent drilldown export metric.' });
        return;
      }
      const format = req.query.format === 'xlsx' ? 'xlsx' : 'csv';
      const filters = parseFilters(req.query as Record<string, unknown>);
      const scoped = await getScopedDataSnapshot({
        startDate: filters.startDate,
        endDate: filters.endDate,
      });
      const payload = buildAgentDrilldownPayload(
        scoped.periodRecords,
        scoped.followUpRecords,
        scoped.agentMappings,
        scoped.settings,
        filters,
        { ...parsed, skipPagination: true }
      );

      let rows: Record<string, unknown>[] = [];
      if (payload.rowType === 'agents') {
        rows = payload.agents.map((a) => ({
          'Agent Name': a.agentName,
          Extension: a.extension,
          'Total Call Events': a.totalCallEvents,
          'Total Unique Customers': a.totalUniqueCustomers,
          'Event-wise Missed Calls': a.eventWiseMissedCalls,
          'Actual Unique Missed Customers': a.actualUniqueMissedCustomers,
          'Recovered Unique Customers': a.recoveredUniqueCustomers,
          'Lost Unique Customers': a.lostUniqueCustomers,
          'Received Calls': a.receivedCalls,
          'Recovery %': a.recoveryPercentage === null ? 'N/A' : `${a.recoveryPercentage}%`,
          'Avg Recovery Time': formatAvgDuration(a.avgRecoverySeconds),
        }));
      } else if (payload.rowType === 'customers') {
        rows = payload.customers.map((c) => ({
          'Customer Phone Number': c.phoneDisplay,
          'Customer Name': c.contactName || '—',
          'Call Date': c.callDate,
          'Call Time': c.callTime,
          'Missed Call Events': c.missedEventsCount,
          'Missed Call Agent': c.missedCallAgent,
          'Receiving Agent': c.receivingAgent ?? '—',
          'Recovery Agent': c.recoveryAgent ?? '—',
          'Receiving Call Date/Time': c.receivingCallLabel ?? '—',
          'Recovery Date/Time': c.recoveryCallLabel ?? '—',
          'Recovery Status': c.recoveryStatus,
          'Recovery Time': formatAvgDuration(c.recoverySeconds),
        }));
      } else if (
        payload.metric === 'unassigned_records' ||
        payload.selectedAgent === 'Unassigned'
      ) {
        rows = payload.events.map((e) => ({
          'Customer Number': e.phoneDisplay,
          'Customer Name': e.contactName || '—',
          'Original Agent Name': e.originalAgentName,
          Reason: e.unassignedReason ?? '—',
          'Call Date': e.callDate,
          'Call Time': e.callTime,
          'Missed Call Agent': e.missedCallAgent,
          'Receiving Agent': e.receivingAgent ?? '—',
          'Recovery Agent': e.recoveryAgent ?? '—',
          'Call Status': e.callStatus,
          'Import Batch ID': e.importBatchId,
        }));
      } else {
        rows = payload.events.map((e) => ({
          'Customer Phone Number': e.phoneDisplay,
          'Customer Name': e.contactName || '—',
          'Call Date': e.callDate,
          'Call Time': e.callTime,
          Hour: e.hourRangeLabel,
          Direction: e.direction,
          'Call Event': e.callEvent,
          'Call Status': e.callStatus,
          Agent: e.agentName,
          'Missed Call Agent': e.missedCallAgent,
          'Receiving Agent': e.receivingAgent ?? '—',
          'Recovery Agent': e.recoveryAgent ?? '—',
          'Recovery Status': e.recoveryStatus,
          'Recovery Time': formatAvgDuration(e.recoverySeconds),
          Department: e.department,
          'Import Batch ID': e.importBatchId,
          Note: e.note,
        }));
      }

      const safeSlug = `${parsed.agent || 'team'}_${parsed.metric}`
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, '_');
      sendTabularExport(
        res,
        rows,
        `pulseline_drilldown_${safeSlug}`,
        format,
        payload.title.slice(0, 31)
      );
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/export/overview-drilldown', async (req, res, next) => {
    try {
      const parsed = parseOverviewDrilldownQuery(req.query as Record<string, unknown>);
      if (!parsed) {
        res.status(400).json({ error: 'Invalid overview drilldown export scope.' });
        return;
      }
      const format = req.query.format === 'xlsx' ? 'xlsx' : 'csv';
      const filters = parseFilters(req.query as Record<string, unknown>);
      const snap = await getAllDataSnapshot();
      const payload = buildOverviewDrilldownPayload(
        snap.callRecords,
        snap.leadOverrides,
        snap.agentMappings,
        snap.settings,
        filters,
        parsed.scope,
        {
          dateKey: parsed.dateKey,
          hour: parsed.hour,
          agentName: parsed.agentName,
          bucketMinutes: parsed.bucketMinutes,
        }
      );

      const rows =
        payload.rowType === 'call_legs'
          ? payload.callLegs.map((m) => ({
              Date: m.dateIst,
              Time: m.timeIst,
              Hour: m.hourRangeLabel,
              'Phone Number': m.phoneDisplay,
              'Contact Name': m.contactName,
              Agent: m.agentName,
              Extension: m.extension,
              Department: m.department,
              'Call Event': m.callEvent,
              Status: m.legStatus,
              'Row Status': m.rowStatus,
              Note: m.note,
            }))
          : payload.cases.map((c) => ({
              'Phone Number': c.phoneDisplay,
              'Contact Name': c.contactName,
              'First Missed Date': c.missedCallDate,
              'First Missed Time': c.missedCallTime,
              'Missed Events': 1 + c.repeatMissedCalls,
              'Connected Date': c.connectedDate ?? '',
              'Connected Time': c.connectedTime ?? '',
              'Recovery Duration': formatAvgDuration(c.recoverySeconds),
              'Recovery Bucket': c.exclusiveBucket,
              'Lead Owner': c.leadOwner,
              'Connected By': c.connectedBy ?? '',
              Status: c.classification,
            }));

      sendTabularExport(
        res,
        rows,
        `pulseline_overview_${parsed.scope}`,
        format,
        payload.title.slice(0, 31)
      );
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/export/overview-table/:table', async (req, res, next) => {
    try {
      const table = req.params.table;
      const format = req.query.format === 'xlsx' ? 'xlsx' : 'csv';
      const filters = parseFilters(req.query as Record<string, unknown>);
      const snap = await getAllDataSnapshot();
      const central = buildCentralDashboardPayload(
        snap.callRecords,
        snap.importBatches,
        snap.agentMappings,
        snap.settings,
        filters
      );

      if (table === 'overall-day') {
        const rows = [
          ...central.overallDay.map((d) => ({
            Date: d.dateLabel,
            'Total Incoming Calls': d.totalIncomingCalls,
            'Total Missed Calls': d.totalMissedCalls,
            'Missed Percentage': d.missedPercentage === null ? 'N/A' : `${d.missedPercentage.toFixed(1)}%`,
            'Average Recovery Time': formatAvgDuration(d.avgRecoverySeconds),
          })),
          {
            Date: central.overallTotal.label,
            'Total Incoming Calls': central.overallTotal.totalIncomingCalls,
            'Total Missed Calls': central.overallTotal.totalMissedCalls,
            'Missed Percentage':
              central.overallTotal.missedPercentage === null
                ? 'N/A'
                : `${central.overallTotal.missedPercentage.toFixed(1)}%`,
            'Average Recovery Time': formatAvgDuration(central.overallTotal.avgRecoverySeconds),
          },
        ];
        sendTabularExport(res, rows, 'pulseline_overall_day_performance', format, 'Overall Day');
        return;
      }

      if (table === 'overall-hour') {
        const rows = [
          ...central.overallHour.map((h) => ({
            Hour: h.hourRangeLabel,
            'Total Incoming Calls': h.totalIncomingCalls,
            'Total Missed Calls': h.totalMissedCalls,
            'Missed Percentage': h.missedPercentage === null ? 'N/A' : `${h.missedPercentage.toFixed(1)}%`,
            'Average Recovery Time': formatAvgDuration(h.avgRecoverySeconds),
          })),
          {
            Hour: central.overallTotal.label,
            'Total Incoming Calls': central.overallTotal.totalIncomingCalls,
            'Total Missed Calls': central.overallTotal.totalMissedCalls,
            'Missed Percentage':
              central.overallTotal.missedPercentage === null
                ? 'N/A'
                : `${central.overallTotal.missedPercentage.toFixed(1)}%`,
            'Average Recovery Time': formatAvgDuration(central.overallTotal.avgRecoverySeconds),
          },
        ];
        sendTabularExport(res, rows, 'pulseline_overall_hour_performance', format, 'Overall Hour');
        return;
      }

      if (table === 'agents') {
        const rows = [...central.agentReconciliationRows, central.agentReconciliationTotal].map((a) => ({
          'Agent Name': a.agentName,
          'Total Call Events': a.totalCallEvents,
          'Total Unique Customers': a.totalUniqueCustomers,
          'Event-wise Missed Calls': a.eventWiseMissedCalls,
          'Actual Unique Missed Customers': a.actualUniqueMissedCustomers,
          'Recovered Unique Customers': a.recoveredUniqueCustomers,
          'Lost Unique Customers': a.lostUniqueCustomers,
          'Recovery Time': formatAvgDuration(a.avgRecoverySeconds),
        }));
        sendTabularExport(res, rows, 'pulseline_agent_reconciliation', format, 'Agent Reconciliation');
        return;
      }

      if (table === 'comparison') {
        const rows = central.comparisonRows.map((c) => ({
          Metric: c.metric,
          'Event-wise': c.eventWise,
          'Actual Unique': c.actualUnique,
          Note: c.note,
        }));
        sendTabularExport(res, rows, 'pulseline_event_vs_unique', format, 'Comparison');
        return;
      }

      if (table === 'frt-acd-agents') {
        const rows = [...central.frtAcd.agentRows, central.frtAcd.teamTotal].map((a) => ({
          'Agent Name': a.agentName,
          'Enquiries Handled (Responded)': a.enquiriesHandled,
          'Unanswered Enquiries': a.unansweredEnquiries,
          'Average FRT': a.avgFrtSeconds === null ? 'Data Not Available' : formatAvgDuration(a.avgFrtSeconds),
          'Connected Calls': a.connectedCalls,
          'Incoming Connected': a.incomingConnectedCalls,
          'Outgoing Connected': a.outgoingConnectedCalls,
          'Total Connected Duration': formatAvgDuration(a.totalConnectedDurationSeconds),
          'Total Connected Duration (Seconds)': a.totalConnectedDurationSeconds,
          'Average ACD': a.avgAcdSeconds === null ? 'Data Not Available' : formatAvgDuration(a.avgAcdSeconds),
        }));
        sendTabularExport(res, rows, 'pulseline_frt_acd_agents', format, 'FRT & ACD Agents');
        return;
      }

      res.status(404).json({ error: 'Unknown overview export table.' });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/drilldown', async (req, res, next) => {
    try {
      const params = parseDrilldownParams(req.query as Record<string, unknown>);
      if (!params) {
        res.status(400).json({ error: 'Invalid drilldown type requested.' });
        return;
      }
      const filters = parseFilters(req.query as Record<string, unknown>);
      const snap = await getAllDataSnapshot();
      const payload = buildDrilldownPayload(
        snap.callRecords,
        snap.leadOverrides,
        snap.agentMappings,
        snap.settings,
        filters,
        params.kind,
        { maxMinutes: params.maxMinutes, above60: params.above60, hour: params.hour }
      );
      res.json(payload);
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/export/drilldown', async (req, res, next) => {
    try {
      const params = parseDrilldownParams(req.query as Record<string, unknown>);
      if (!params) {
        res.status(400).json({ error: 'Invalid drilldown export type requested.' });
        return;
      }
      const format = req.query.format === 'xlsx' ? 'xlsx' : 'csv';
      const filters = parseFilters(req.query as Record<string, unknown>);
      const snap = await getAllDataSnapshot();
      const payload = buildDrilldownPayload(
        snap.callRecords,
        snap.leadOverrides,
        snap.agentMappings,
        snap.settings,
        filters,
        params.kind,
        { maxMinutes: params.maxMinutes, above60: params.above60, hour: params.hour }
      );

      let rows: Record<string, unknown>[] = [];
      if (payload.rowType === 'missed_events') {
        rows = payload.missedEvents.map((m) => ({
          Date: m.dateIst,
          Time: m.timeIst,
          Hour: m.hourRangeLabel,
          'Phone Number': m.phoneDisplay,
          'Contact Name': m.contactName,
          Agent: m.agentName,
          Extension: m.extension,
          Department: m.department,
          'Call Event': m.callEvent,
          'Row Status': m.rowStatus,
          'Leg Status': m.legStatus,
          'Multi-Leg Rollover': m.isMultiLegRollover ? 'Yes' : 'No',
          Note: m.note,
        }));
      } else if (payload.rowType === 'customers') {
        rows = payload.customers.map((c) => ({
          'Phone Number': c.phoneDisplay,
          'Contact Name': c.contactName,
          'Total Missed Events': c.totalMissedEvents,
          'Total Connected Events': c.totalConnectedEvents ?? 0,
          'Missed Events Before Recovery': c.missedEventsBeforeRecovery,
          'Callback Attempts': c.callbackAttempts,
          'First Call Date': c.firstMissedLabel,
          'Last Call Date': c.lastMissedLabel,
          'Lead Owner': c.assignedAgent,
          'Connected By': c.connectedBy ?? '',
          'Recovery Status': c.status,
          'Recovery Time (min)': c.recoveryMinutes ?? '',
        }));
      } else if (payload.rowType === 'outgoing_attempts') {
        rows = payload.outgoingAttempts.map((o) => ({
          Date: o.dateIst,
          Time: o.timeIst,
          'Phone Number': o.phoneDisplay,
          'Contact Name': o.contactName,
          Agent: o.agentName,
          Extension: o.extension,
          Department: o.department,
          Event: o.event,
          Status: o.status,
          'Duration (sec)': o.durationSeconds,
          'Linked to Missed Case': o.matchedToMissedCase ? 'Yes' : 'No',
          Note: o.note,
        }));
      } else {
        rows = payload.cases.map((c) => ({
          'Phone Number': c.phoneDisplay,
          'Contact Name': c.contactName,
          'First Missed Date': c.missedCallDate,
          'First Missed Time': c.missedCallTime,
          'Associated Missed Events': 1 + c.repeatMissedCalls,
          'Lead Owner': c.leadOwner,
          'Callback Attempts': c.callbackAttempts,
          'Connected Status': c.connectedStatus,
          'Connected Date': c.connectedDate ?? '',
          'Connected Time': c.connectedTime ?? '',
          'Connected By': c.connectedBy ?? '',
          'Recovery Time (min)': c.recoveryMinutes ?? '',
          Bucket: c.exclusiveBucket,
          Classification: c.classification,
          'SLA Status': c.slaStatus,
          Notes: c.notes,
        }));
      }

      const slug =
        params.kind === 'hourly_missed'
          ? `pulseline_missed_hour_${String(params.hour ?? 0).padStart(2, '0')}`
          : params.kind === 'recovery_bucket'
          ? `pulseline_recovery_${params.above60 ? 'above_60m' : `within_${params.maxMinutes ?? 60}m`}`
          : `pulseline_${params.kind}`;
      sendTabularExport(res, rows, slug, format, payload.title.slice(0, 31));
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/missed-calls', async (req, res, next) => {
    try {
      const filters = parseFilters(req.query as Record<string, unknown>);
      const snap = await getAllDataSnapshot();
      const { cases: allCases } = buildAllMissedCallCases(
        snap.callRecords,
        snap.settings,
        snap.leadOverrides,
        Date.now(),
        snap.agentMappings
      );
      let filtered = filterCases(allCases, filters);
      const dir = filters.sortDir === 'asc' ? 1 : -1;
      filtered = [...filtered].sort((a, b) => {
        switch (filters.sortBy) {
          case 'recoveryMinutes':
            return ((a.recoveryMinutes ?? 999999) - (b.recoveryMinutes ?? 999999)) * dir;
          case 'callbackAttempts':
            return (a.callbackAttempts - b.callbackAttempts) * dir;
          case 'repeatMissedCalls':
            return (a.repeatMissedCalls - b.repeatMissedCalls) * dir;
          case 'leadOwner':
            return a.leadOwner.localeCompare(b.leadOwner) * dir;
          case 'classification':
            return a.classification.localeCompare(b.classification) * dir;
          case 'phoneDisplay':
            return a.phoneNormalized.localeCompare(b.phoneNormalized) * dir;
          case 'elapsedMinutes':
            return (a.elapsedMinutes - b.elapsedMinutes) * dir;
          default:
            return (Date.parse(a.missedCallIso) - Date.parse(b.missedCallIso)) * dir;
        }
      });

      const total = filtered.length;
      const page = filters.page ?? 1;
      const pageSize = filters.pageSize ?? 25;
      const offset = (page - 1) * pageSize;

      res.json({
        items: filtered.slice(offset, offset + pageSize),
        total,
        page,
        pageSize,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
        summary: {
          totalMissed: allCases.length,
          filteredTotal: total,
          recovered: filtered.filter((c) => c.classification === 'Recovered').length,
          lost: filtered.filter((c) => c.classification === 'Lost').length,
          pending: filtered.filter((c) => c.classification === 'Pending').length,
          repeatCases: filtered.filter((c) => c.repeatMissedCalls > 0).length,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/callbacks', async (req, res, next) => {
    try {
      const filters = parseFilters(req.query as Record<string, unknown>);
      const category =
        typeof req.query.category === 'string'
          ? (req.query.category as CallbackCategory | 'all')
          : 'awaiting_callback';
      const ageing = typeof req.query.ageing === 'string' ? req.query.ageing : 'ALL';

      const snap = await getAllDataSnapshot();
      const { cases: allCases } = buildAllMissedCallCases(
        snap.callRecords,
        snap.settings,
        snap.leadOverrides,
        Date.now(),
        snap.agentMappings
      );
      let filtered = filterCases(allCases, filters);

      if (category === 'awaiting_callback') {
        filtered = filtered.filter((c) => c.classification !== 'Recovered' && c.callbackAttempts === 0);
      } else if (category === 'attempted_not_connected') {
        filtered = filtered.filter((c) => c.classification !== 'Recovered' && c.callbackAttempts > 0);
      } else if (category === 'sla_breached') {
        filtered = filtered.filter((c) => c.slaBreached);
      } else if (category === 'recovered') {
        filtered = filtered.filter((c) => c.classification === 'Recovered');
      } else if (category === 'lost') {
        filtered = filtered.filter((c) => c.classification === 'Lost');
      } else if (category === 'repeat_customer') {
        filtered = filtered.filter((c) => c.repeatMissedCalls > 0);
      }

      if (ageing && ageing !== 'ALL') {
        filtered = filtered.filter((c) => c.ageingCategory === ageing);
      }
      filtered.sort((a, b) => b.elapsedMinutes - a.elapsedMinutes);

      const total = filtered.length;
      const page = filters.page ?? 1;
      const pageSize = filters.pageSize ?? 25;
      const offset = (page - 1) * pageSize;

      res.json({
        items: filtered.slice(offset, offset + pageSize),
        total,
        page,
        pageSize,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
      });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/leads/audit', async (_req, res, next) => {
    try {
      const snap = await getAllDataSnapshot();
      res.json({ items: snap.leadAuditLog });
    } catch (err) {
      next(err);
    }
  });

  const leadUpdateSchema = z.object({
    followUpStatus: z.enum(FOLLOW_UP_STATUSES),
    notes: z.string().max(2000),
    updatedBy: z.string().min(1).max(80).optional(),
    phoneNormalized: z.string().max(24).optional(),
  });

  app.patch('/api/leads/:caseKey', writeLimiter, requireAdmin, async (req, res, next) => {
    try {
      const caseKey = decodeURIComponent(req.params.caseKey);
      if (!caseKey || caseKey.length > 180) {
        res.status(400).json({ error: 'Invalid lead identifier.' });
        return;
      }
      const parsed = leadUpdateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid follow-up update payload.' });
        return;
      }

      const snap = await getAllDataSnapshot();
      const prev = snap.leadOverrides.find((o) => o.caseKey === caseKey);
      const now = new Date().toISOString();
      const updatedBy = parsed.data.updatedBy?.trim() || 'MIS Operator';

      const override = {
        caseKey,
        followUpStatus: parsed.data.followUpStatus,
        notes: parsed.data.notes.trim(),
        updatedBy,
        updatedAt: now,
      };

      const audit = {
        id: `AUD-${crypto.randomBytes(6).toString('hex')}`,
        caseKey,
        phoneNormalized: parsed.data.phoneNormalized ?? caseKey.split('::')[0] ?? '',
        action: prev ? 'Updated Follow-Up' : 'Created Follow-Up',
        previousStatus: prev?.followUpStatus ?? null,
        newStatus: override.followUpStatus,
        previousNotes: prev?.notes ?? null,
        newNotes: override.notes,
        updatedBy,
        createdAt: now,
      };

      const saved = await saveLeadOverrideWithAudit(override, audit);
      res.json(saved);
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/call-records', async (req, res, next) => {
    try {
      const filters = parseFilters(req.query as Record<string, unknown>);
      const snap = await getAllDataSnapshot();
      let filtered = filterRecords(snap.callRecords, filters);
      const dir = filters.sortDir === 'asc' ? 1 : -1;
      filtered = [...filtered].sort((a, b) => {
        switch (filters.sortBy) {
          case 'durationSeconds':
            return (a.durationSeconds - b.durationSeconds) * dir;
          case 'agent':
            return (a.agentCanonical ?? a.agentRaw).localeCompare(b.agentCanonical ?? b.agentRaw) * dir;
          case 'status':
            return a.status.localeCompare(b.status) * dir;
          case 'department':
            return a.department.localeCompare(b.department) * dir;
          case 'phone':
            return a.phoneNormalized.localeCompare(b.phoneNormalized) * dir;
          default:
            return (Date.parse(a.timestampIso) - Date.parse(b.timestampIso)) * dir;
        }
      });

      const total = filtered.length;
      const page = filters.page ?? 1;
      const pageSize = filters.pageSize ?? 25;
      const offset = (page - 1) * pageSize;

      res.json({
        items: filtered.slice(offset, offset + pageSize).map((r) => {
          const p = toIstParts(r.timestampIso);
          return {
            ...r,
            billableSeconds: r.billableSeconds ?? r.durationSeconds,
            pulseCount: r.pulseCount ?? (r.durationSeconds > 0 ? Math.ceil(r.durationSeconds / 60) : 0),
            dateIst: p.displayDate,
            timeIst: p.displayTime,
          };
        }),
        total,
        page,
        pageSize,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
      });
    } catch (err) {
      next(err);
    }
  });

  // -------------------------------------------------------------------------
  // IMPORT HISTORY (Paginated) & BATCH-SPECIFIC DELETION (Admin Protected)
  // -------------------------------------------------------------------------
  const handleListImports = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const pageRaw = Number(req.query.page);
      const pageSizeRaw = Number(req.query.pageSize);
      const page = Number.isFinite(pageRaw) && pageRaw >= 1 ? Math.floor(pageRaw) : 1;
      const pageSize =
        Number.isFinite(pageSizeRaw) && pageSizeRaw >= 1 && pageSizeRaw <= 100
          ? Math.floor(pageSizeRaw)
          : 25;
      const result = await getImportBatchesPaginated(page, pageSize);
      res.json(result);
    } catch (err) {
      next(err);
    }
  };

  const handleDeleteImportBatch = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const batchId = decodeURIComponent(req.params.batchId ?? '').trim();
      if (!batchId || batchId.length > 120) {
        res.status(400).json({ error: 'Invalid import batch ID.' });
        return;
      }
      const result = await deleteImportBatch(batchId);
      if (!result.deleted) {
        res.status(404).json({ error: `Import batch "${batchId}" was not found.` });
        return;
      }
      res.json({
        ok: true,
        batchId,
        fileName: result.fileName,
        deletedRecords: result.deletedRecords,
      });
    } catch (err) {
      next(err);
    }
  };

  app.get('/api/imports', handleListImports);
  app.get('/api/import-history', handleListImports);

  app.delete('/api/imports/:batchId', writeLimiter, requireAdmin, handleDeleteImportBatch);
  app.delete('/api/import-history/:batchId', writeLimiter, requireAdmin, handleDeleteImportBatch);

  app.post('/api/imports/reprocess', writeLimiter, requireAdmin, async (_req, res, next) => {
    try {
      const snap = await getAllDataSnapshot();
      const { cases } = buildAllMissedCallCases(
        snap.callRecords,
        snap.settings,
        snap.leadOverrides,
        Date.now(),
        snap.agentMappings
      );
      res.json({ ok: true, reprocessedCases: cases.length, totalRecords: snap.callRecords.length });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/imports/preview', writeLimiter, upload.single('file'), async (req, res, next) => {
    try {
      if (!req.file) {
        res.status(400).json({ error: 'Please select a CSV or Excel file to upload.' });
        return;
      }
      const fileFingerprint = computeFileFingerprint(req.file.buffer);
      const duplicateBatch = await findBatchByFingerprint(fileFingerprint);

      const sheet = parseUploadedBuffer(req.file.buffer, req.file.originalname);
      const snap = await getAllDataSnapshot();
      const existingUids = new Set(snap.callRecords.map((r) => r.uid));
      const dryRun = buildRecordsFromParsedRows(
        sheet.rows,
        sheet.detectedType,
        sheet.suggestedMapping,
        'preview',
        snap.agentMappings,
        existingUids
      );

      res.json({
        fileName: req.file.originalname,
        format: sheet.format,
        detectedType: sheet.detectedType,
        headers: sheet.headers,
        totalRows: sheet.rows.length,
        fileFingerprint,
        duplicateFileBatch: duplicateBatch
          ? {
              id: duplicateBatch.id,
              fileName: duplicateBatch.fileName,
              createdAt: duplicateBatch.createdAt,
              importedRows: duplicateBatch.importedRows,
            }
          : null,
        previewRows: sheet.rows.slice(0, 12),
        suggestedMapping: sheet.suggestedMapping,
        validationPreview: {
          validRows: dryRun.records.length,
          duplicateRows: dryRun.duplicateInFileOrDb,
          invalidRows: dryRun.invalidRows,
          rejectedRows: dryRun.invalidRows,
          failedRows: dryRun.failedRows,
          unmappedAgents: dryRun.unmappedAgents,
          validationErrors: dryRun.validationErrors,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  const handleImportUpload = async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (!req.file) {
        res.status(400).json({ error: 'Uploaded CSV or Excel file is required.' });
        return;
      }
      const fileFingerprint = computeFileFingerprint(req.file.buffer);
      const existingBatch = await findBatchByFingerprint(fileFingerprint);
      if (existingBatch) {
        res.status(409).json({
          error: `Duplicate file detected. This exact file was already uploaded as "${existingBatch.fileName}" (Batch ID: ${existingBatch.id}) on ${new Date(existingBatch.createdAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST.`,
          duplicateBatch: {
            id: existingBatch.id,
            fileName: existingBatch.fileName,
            createdAt: existingBatch.createdAt,
          },
        });
        return;
      }

      const fileTypeRaw = typeof req.body?.fileType === 'string' ? req.body.fileType : '';
      const mappingRaw = typeof req.body?.mapping === 'string' ? req.body.mapping : '';

      const sheet = parseUploadedBuffer(req.file.buffer, req.file.originalname);
      const fileType: ImportFileType =
        fileTypeRaw === 'missed_call_details' || fileTypeRaw === 'call_records'
          ? fileTypeRaw
          : sheet.detectedType;

      let mapping: Record<string, string> = sheet.suggestedMapping;
      if (mappingRaw.trim()) {
        try {
          const parsed = JSON.parse(mappingRaw);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            const custom: Record<string, string> = {};
            for (const [k, v] of Object.entries(parsed)) {
              if (typeof v === 'string') custom[k] = v;
            }
            if (Object.keys(custom).length > 0) mapping = custom;
          }
        } catch {
          res.status(400).json({ error: 'Invalid column mapping format.' });
          return;
        }
      }

      const snap = await getAllDataSnapshot();
      const existingUids = new Set(snap.callRecords.map((r) => r.uid));
      const batchId = `IMP-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;

      const built = buildRecordsFromParsedRows(
        sheet.rows,
        fileType,
        mapping,
        batchId,
        snap.agentMappings,
        existingUids
      );

      const batch: ImportBatch = {
        id: batchId,
        fileName: req.file.originalname.slice(0, 200),
        fileType,
        format: sheet.format,
        totalRows: sheet.rows.length,
        validRows: built.records.length,
        importedRows: 0,
        duplicateRows: built.duplicateInFileOrDb,
        invalidRows: built.invalidRows,
        rejectedRows: built.invalidRows,
        failedRows: built.failedRows,
        status: 'completed',
        fileFingerprint,
        unmappedAgents: built.unmappedAgents,
        columnMapping: mapping,
        notes: '',
        createdAt: new Date().toISOString(),
      };

      const result = await insertCallRecordsIdempotent(batch, built.records);

      res.status(201).json({
        batch: {
          ...batch,
          importedRows: result.imported,
          duplicateRows: built.duplicateInFileOrDb + result.duplicates,
        },
        summary: {
          totalRows: sheet.rows.length,
          validRows: built.records.length,
          importedRows: result.imported,
          duplicateRows: built.duplicateInFileOrDb + result.duplicates,
          invalidRows: built.invalidRows,
          rejectedRows: built.invalidRows,
          failedRows: built.failedRows,
          unmappedAgents: built.unmappedAgents,
          validationErrors: built.validationErrors,
        },
      });
    } catch (err) {
      next(err);
    }
  };

  app.post('/api/imports/confirm', writeLimiter, requireAdmin, upload.single('file'), handleImportUpload);
  app.post('/api/import', writeLimiter, requireAdmin, upload.single('file'), handleImportUpload);

  const agentMappingSchema = z.object({
    rawName: z.string().min(1).max(120),
    canonicalAgent: z.enum(APPROVED_AGENTS),
  });

  app.post('/api/mappings', writeLimiter, requireAdmin, async (req, res, next) => {
    try {
      const parsed = agentMappingSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Select one of the 21 approved agents to map.' });
        return;
      }
      await saveAgentMapping(parsed.data.rawName, parsed.data.canonicalAgent);
      res.json({ ok: true, rawName: parsed.data.rawName, canonicalAgent: parsed.data.canonicalAgent });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/settings', async (_req, res, next) => {
    try {
      const snap = await getAllDataSnapshot();
      res.json(snap.settings);
    } catch (err) {
      next(err);
    }
  });

  const settingsSchema = z.object({
    slaThresholdMinutes: z.number().int().min(1).max(1440),
    observationWindowHours: z.number().int().min(1).max(720),
    minSampleForRanking: z.number().int().min(1).max(500),
    defaultDateRange: z.string().min(1).max(32).optional(),
    retentionDays: z.number().int().min(30).max(3650).optional(),
    departments: z.array(z.string().min(1).max(40)).min(1).max(30),
    scoreWeights: z
      .object({
        recoveryRate: z.number().min(0).max(100),
        slaCompliance: z.number().min(0).max(100),
        fastRecovery: z.number().min(0).max(100),
        lowLostRate: z.number().min(0).max(100),
      })
      .optional(),
  });

  app.put('/api/settings', writeLimiter, requireAdmin, async (req, res, next) => {
    try {
      const parsed = settingsSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid settings values provided.' });
        return;
      }
      const updated = await updateSettings(parsed.data);
      res.json(updated);
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/sample-data', writeLimiter, requireAdmin, async (_req, res, next) => {
    try {
      const { batch, records } = generateSampleDataset();
      const result = await insertCallRecordsIdempotent(batch, records);
      res.status(201).json({
        imported: result.imported,
        duplicates: result.duplicates,
        totalRows: records.length,
      });
    } catch (err) {
      next(err);
    }
  });

  app.delete('/api/data', writeLimiter, requireAdmin, async (_req, res, next) => {
    try {
      await clearAllData();
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/export/:report', async (req, res, next) => {
    try {
      const report = req.params.report;
      const format = req.query.format === 'xlsx' ? 'xlsx' : 'csv';
      const filters = parseFilters(req.query as Record<string, unknown>);
      const snap = await getAllDataSnapshot();
      const dashboard = buildDashboardPayload(
        snap.callRecords,
        snap.importBatches,
        snap.leadOverrides,
        snap.agentMappings,
        snap.settings,
        filters
      );
      const central = buildCentralDashboardPayload(
        snap.callRecords,
        snap.importBatches,
        snap.agentMappings,
        snap.settings,
        filters
      );
      const { cases: allCases } = buildAllMissedCallCases(
        snap.callRecords,
        snap.settings,
        snap.leadOverrides,
        Date.now(),
        snap.agentMappings
      );
      const cases = filterCases(allCases, filters);

      switch (report) {
        case 'overall-summary': {
          const rows = [
            ...central.comparisonRows.map((c) => ({
              Section: 'Event-wise vs Actual Unique',
              Metric: `${c.metric} (Event-wise / Unique)`,
              Value: `${c.eventWise} / ${c.actualUnique}`,
            })),
            {
              Section: 'Recovery Analysis',
              Metric: 'Recovery %',
              Value: central.recoverySummary.recoveryPct ?? 'N/A',
            },
            {
              Section: 'Recovery Analysis',
              Metric: 'Lost %',
              Value: central.recoverySummary.lostPct ?? 'N/A',
            },
            {
              Section: 'Recovery Analysis',
              Metric: 'Average Recovery Time',
              Value: formatAvgDuration(central.recoverySummary.avgRecoverySeconds),
            },
            {
              Section: 'Reconciliation',
              Metric: 'All Reconciliation Checks Passed',
              Value: central.reconciliationAllPassed ? 'YES' : 'NO',
            },
          ];
          sendTabularExport(res, rows, 'pulseline_overall_summary', format, 'Overall Summary');
          return;
        }

        case 'recovery-analysis': {
          const rows = [
            ...central.recoveryAgentRows,
            central.recoveryAgentTotal,
          ].map((r) => ({
            'Agent Name': r.agentName,
            'Missed Calls Handled': r.missedCallsHandled,
            'Missed Customers Owned': r.missedCustomersOwned,
            'Customers Received (Inbound)': r.customersSubsequentlyReceived,
            'Customers Recovered (Callback)': r.customersRecoveredViaCallback,
            'Recovered (As Missed Owner)': r.recoveredAsMissedOwner,
            'Unique Recovered (First Connection)': r.recoveredAsRecoveryAgent,
            'Unique Still Lost': r.lostCustomersOwned,
            'Avg Recovery Time (Recovery Agent)': formatAvgDuration(
              r.avgRecoverySecondsAsRecoveryAgent
            ),
            'Within 5 Min': r.rec5,
            'Within 10 Min': r.rec10,
            'Within 15 Min': r.rec15,
            'Within 20 Min': r.rec20,
            'Within 25 Min': r.rec25,
            'Within 30 Min': r.rec30,
            'Within 60 Min': r.rec60,
            'Above 60 Min': r.recAbove60,
          }));
          sendTabularExport(res, rows, 'pulseline_recovery_analysis', format, 'Recovery Analysis');
          return;
        }

        case 'customer-attribution': {
          const rows = central.customerOutcomes.map((c) => ({
            'Customer Number': c.phoneDisplay,
            'First Missed Call Date/Time': c.firstMissedLabel,
            'Missed Call Agent': c.missedCallAgent,
            'Total Missed Events': c.missedEventsCount,
            'Receiving Agent': c.receivingAgent ?? '—',
            'Receiving Call Date/Time': c.receivingCallLabel ?? '—',
            'Recovery Agent': c.recoveryAgent ?? '—',
            'Recovery Date/Time': c.recoveryCallLabel ?? '—',
            'Recovery Status': c.status,
            'Recovery Time': formatAvgDuration(c.recoverySeconds),
          }));
          sendTabularExport(res, rows, 'pulseline_customer_attribution', format, 'Customer Attribution');
          return;
        }

        case 'data-quality': {
          const rows = [
            ...central.reconciliationChecks.map((c) => ({
              Category: 'Reconciliation',
              Check: c.label,
              Expected: c.expected,
              Actual: c.actual,
              Delta: c.delta,
              Status: c.passed ? 'PASS' : 'MISMATCH',
              Detail: c.detail,
            })),
            ...central.dataQualityDiagnostics.map((d) => ({
              Category: 'Data Quality',
              Check: d.label,
              Expected: 0,
              Actual: d.count,
              Delta: d.count,
              Status: d.severity.toUpperCase(),
              Detail: d.detail,
            })),
          ];
          sendTabularExport(res, rows, 'pulseline_data_quality', format, 'Data Quality');
          return;
        }

        case 'agent-performance': {
          const rows = [...central.agentReconciliationRows, central.agentReconciliationTotal].map((a) => ({
            'Agent Name': a.agentName,
            'Total Call Events': a.totalCallEvents,
            'Total Unique Customers': a.totalUniqueCustomers,
            'Event-wise Missed Calls': a.eventWiseMissedCalls,
            'Actual Unique Missed Customers': a.actualUniqueMissedCustomers,
            'Recovered Unique Customers': a.recoveredUniqueCustomers,
            'Lost Unique Customers': a.lostUniqueCustomers,
            'Recovery Time': formatAvgDuration(a.avgRecoverySeconds),
          }));
          sendTabularExport(res, rows, 'pulseline_agent_performance', format, 'Agent Performance');
          return;
        }

        case 'missed-calls':
        case 'lost-leads':
        case 'callback-management': {
          const subset =
            report === 'lost-leads' ? cases.filter((c) => c.classification === 'Lost') : cases;
          const rows = subset.map((c) => ({
            'Missed Call Date': c.missedCallDate,
            'Missed Call Time': c.missedCallTime,
            'Phone Number': c.phoneDisplay,
            'Lead Owner': c.leadOwner,
            'Missed By': c.missedBy,
            'Connected Status': c.connectedStatus,
            'Connected By': c.connectedBy ?? '',
            'Recovery Time (min)': c.recoveryMinutes ?? '',
            'Recovery Bucket': c.exclusiveBucket,
            'Lead Classification': c.classification,
            Notes: c.notes,
          }));
          sendTabularExport(res, rows, `pulseline_${report}`, format, report.replace(/-/g, ' '));
          return;
        }

        case 'sla-performance': {
          const rows = dashboard.sla.breaches.map((b) => ({
            'Phone Number': b.phoneDisplay,
            'Missed Date': b.missedCallDate,
            'Missed Time': b.missedCallTime,
            'Lead Owner': b.leadOwner,
            'Elapsed / Recovery (min)': b.recoveryMinutes ?? b.elapsedMinutes,
            'SLA Status': b.slaStatus,
            Classification: b.classification,
          }));
          sendTabularExport(res, rows, 'pulseline_sla_performance', format, 'SLA Report');
          return;
        }

        case 'repeat-callers': {
          const rows = dashboard.repeatCallers.map((r) => ({
            'Phone Number': r.phoneDisplay,
            'Total Missed Events': r.totalMissedCalls,
            Category: r.category,
            'First Missed': r.firstMissedLabel,
            'Latest Missed': r.lastMissedLabel,
            'Callback Attempts': r.totalCallbackAttempts,
            'Successful Connections': r.successfulConnections,
            'Assigned Agent': r.assignedAgent,
            'Current Status': r.currentStatus,
          }));
          sendTabularExport(res, rows, 'pulseline_repeat_callers', format, 'Repeat Callers');
          return;
        }

        case 'daily-historical': {
          const rows = central.overallDay.map((d) => ({
            Date: d.dateLabel,
            'Total Incoming Calls': d.totalIncomingCalls,
            'Total Missed Calls': d.totalMissedCalls,
            'Missed Percentage': d.missedPercentage === null ? 'N/A' : `${d.missedPercentage.toFixed(1)}%`,
            'Recovered Unique': d.recoveredCount,
            'Average Recovery Time': formatAvgDuration(d.avgRecoverySeconds),
          }));
          sendTabularExport(res, rows, 'pulseline_daily_historical', format, 'Daily Report');
          return;
        }

        case 'template': {
          const type = req.query.type === 'missed_call_details' ? 'missed_call_details' : 'call_records';
          if (type === 'missed_call_details') {
            sendTabularExport(
              res,
              [
                {
                  'Missed Call Date': '31/12/2026 10:15:00',
                  'Phone Number': '9876543210',
                  'Lead Owner': 'Alisha',
                  'Missed By': 'Alisha',
                  'Connected Date': '31/12/2026 10:19:00',
                  'Connected Status': 'Connected',
                  'Connected By': 'Alisha',
                },
              ],
              'myoperator_missed_call_details_template',
              'csv'
            );
            return;
          }
          sendTabularExport(
            res,
            [
              {
                UID: 'MO-SAMPLE-001',
                Event: 'Missed Call',
                Type: 'incoming',
                Status: 'missed',
                From: '+91 9876543210',
                Name: 'Rohan Sharma',
                Country: 'India',
                State: 'Delhi',
                'Duration (in seconds)': 0,
                Timestamp: '31/12/2026 10:15:00',
                'User detail': 'Alisha',
                Department: 'OPD',
                'Log source': 'MyOperator IVR',
                'Any note': '',
              },
            ],
            'myoperator_call_records_template',
            'csv'
          );
          return;
        }

        default:
          res.status(404).json({ error: 'Unknown export report requested.' });
      }
    } catch (err) {
      next(err);
    }
  });

  // Guarantee JSON 404 for unknown /api/* routes (never fall through to HTML SPA 404)
  app.use('/api', (req, res) => {
    res.status(404).json({
      error: `API endpoint not found: ${req.method} ${req.originalUrl}`,
      code: 'API_NOT_FOUND',
    });
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error('API Error:', err instanceof Error ? err.message : err);
    if (err instanceof DatabaseConfigError) {
      res.status(503).json({
        error: err.message,
        code: err.code,
      });
      return;
    }
    if (err instanceof multer.MulterError) {
      res.status(400).json({ error: `File upload error: ${err.message}` });
      return;
    }
    const errCode =
      err && typeof err === 'object' && 'code' in err ? String((err as { code?: unknown }).code ?? '') : '';
    if (errCode === '28P01') {
      res.status(503).json({
        error: 'Database authentication failed. Verify DATABASE_URL (and DATABASE_URL_UNPOOLED if set) credentials.',
        code: 'DATABASE_AUTH_FAILED',
      });
      return;
    }
    if (
      errCode === 'ECONNREFUSED' ||
      errCode === 'ENOTFOUND' ||
      errCode === 'ETIMEDOUT' ||
      errCode === '3D000' ||
      errCode === '57P03'
    ) {
      res.status(503).json({
        error: 'Unable to connect to Neon PostgreSQL database. Verify DATABASE_URL and network connectivity.',
        code: 'DATABASE_UNAVAILABLE',
      });
      return;
    }
    const message =
      err instanceof Error && err.message && err.message.length < 240
        ? err.message
        : 'An unexpected server error occurred.';
    res.status(500).json({ error: message });
  });

  return app;
}
