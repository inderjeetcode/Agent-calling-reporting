import dotenv from 'dotenv';
dotenv.config({ path: '.env.local' });
dotenv.config();
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import multer from 'multer';
import * as XLSX from 'xlsx';
import { z } from 'zod';
import {
  APPROVED_AGENTS,
  FOLLOW_UP_STATUSES,
  type CallbackCategory,
  type DrilldownKind,
  type FilterParams,
  type ImportBatch,
  type OverviewDrilldownScope,
} from './shared/constants.ts';
import {
  checkDatabaseHealth,
  clearAllData,
  getAllDataSnapshot,
  insertCallRecordsIdempotent,
  saveAgentMapping,
  saveLeadOverrideWithAudit,
  updateSettings,
} from './server/db.ts';
import {
  buildRecordsFromParsedRows,
  parseUploadedBuffer,
  type ImportFileType,
} from './server/importParser.ts';
import {
  buildAllMissedCallCases,
  buildDashboardPayload,
  buildDrilldownPayload,
  buildOverviewDrilldownPayload,
  buildOverviewReportPayload,
  filterCases,
  filterRecords,
  toIstParts,
} from './server/recoveryEngine.ts';
import { generateSampleDataset } from './server/sampleData.ts';

const PORT = Number(process.env.PORT ?? 3000);
const isProd = process.env.NODE_ENV === 'production';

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
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  }
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  next();
});

app.use(express.json({ limit: '2mb' }));

const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 240,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests. Please wait a moment and try again.' },
});

const writeLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 45,
  standardHeaders: true,
  legacyHeaders: false,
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
      Number.isFinite(pageSizeRaw) && pageSizeRaw >= 10 && pageSizeRaw <= 200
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

    // Auto column widths + auto filter + frozen header row metadata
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

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', timezone: 'Asia/Kolkata' });
});

app.get('/api/health/db', async (_req, res) => {
  const health = await checkDatabaseHealth();
  res.json(health);
});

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

    sendTabularExport(res, rows, `pulseline_overview_${parsed.scope}`, format, payload.title.slice(0, 31));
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
    const report = buildOverviewReportPayload(
      snap.callRecords,
      snap.leadOverrides,
      snap.agentMappings,
      snap.settings,
      filters
    );

    if (table === 'overall-day') {
      const rows = [
        ...report.overallDay.map((d) => ({
          Date: d.dateLabel,
          'Total Incoming Calls': d.totalIncomingCalls,
          'Total Missed Calls': d.totalMissedCalls,
          'Missed Percentage': d.missedPercentage === null ? 'N/A' : `${d.missedPercentage.toFixed(1)}%`,
          'Average Recovery Time': formatAvgDuration(d.avgRecoverySeconds),
        })),
        {
          Date: report.overallTotal.label,
          'Total Incoming Calls': report.overallTotal.totalIncomingCalls,
          'Total Missed Calls': report.overallTotal.totalMissedCalls,
          'Missed Percentage':
            report.overallTotal.missedPercentage === null
              ? 'N/A'
              : `${report.overallTotal.missedPercentage.toFixed(1)}%`,
          'Average Recovery Time': formatAvgDuration(report.overallTotal.avgRecoverySeconds),
        },
      ];
      sendTabularExport(res, rows, 'pulseline_overall_day_performance', format, 'Overall Day');
      return;
    }

    if (table === 'overall-hour') {
      const rows = [
        ...report.overallHour.map((h) => ({
          Hour: h.hourRangeLabel,
          'Total Incoming Calls': h.totalIncomingCalls,
          'Total Missed Calls': h.totalMissedCalls,
          'Missed Percentage': h.missedPercentage === null ? 'N/A' : `${h.missedPercentage.toFixed(1)}%`,
          'Average Recovery Time': formatAvgDuration(h.avgRecoverySeconds),
        })),
        {
          Hour: report.overallTotal.label,
          'Total Incoming Calls': report.overallTotal.totalIncomingCalls,
          'Total Missed Calls': report.overallTotal.totalMissedCalls,
          'Missed Percentage':
            report.overallTotal.missedPercentage === null
              ? 'N/A'
              : `${report.overallTotal.missedPercentage.toFixed(1)}%`,
          'Average Recovery Time': formatAvgDuration(report.overallTotal.avgRecoverySeconds),
        },
      ];
      sendTabularExport(res, rows, 'pulseline_overall_hour_performance', format, 'Overall Hour');
      return;
    }

    if (table === 'agents') {
      const rows = [...report.agentRows, report.teamTotal].map((a) => ({
        'Agent Name': a.agentName,
        'Total Calls': a.totalCalls,
        'Total Missed Calls': a.totalMissedCalls,
        'Recovered Within 5 Min': a.rec5,
        'Recovered Within 10 Min': a.rec10,
        'Recovered Within 15 Min': a.rec15,
        'Recovered Within 20 Min': a.rec20,
        'Recovered Within 25 Min': a.rec25,
        'Recovered Within 30 Min': a.rec30,
        'Recovered Within 60 Min': a.rec60,
      }));
      sendTabularExport(res, rows, 'pulseline_agent_wise_performance', format, 'Agent Performance');
      return;
    }

    res.status(404).json({ error: 'Unknown overview export table.' });
  } catch (err) {
    next(err);
  }
});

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

// Callback Management endpoint
app.get('/api/callbacks', async (req, res, next) => {
  try {
    const filters = parseFilters(req.query as Record<string, unknown>);
    const category = typeof req.query.category === 'string' ? (req.query.category as CallbackCategory | 'all') : 'awaiting_callback';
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

app.patch('/api/leads/:caseKey', writeLimiter, async (req, res, next) => {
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

app.get('/api/imports', async (_req, res, next) => {
  try {
    const snap = await getAllDataSnapshot();
    res.json({ items: snap.importBatches });
  } catch (err) {
    next(err);
  }
});

app.post('/api/imports/reprocess', writeLimiter, async (_req, res, next) => {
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
      previewRows: sheet.rows.slice(0, 12),
      suggestedMapping: sheet.suggestedMapping,
      validationPreview: {
        validRows: dryRun.records.length,
        duplicateRows: dryRun.duplicateInFileOrDb,
        invalidRows: dryRun.invalidRows,
        failedRows: dryRun.failedRows,
        unmappedAgents: dryRun.unmappedAgents,
        validationErrors: dryRun.validationErrors,
      },
    });
  } catch (err) {
    next(err);
  }
});

app.post('/api/imports/confirm', writeLimiter, upload.single('file'), async (req, res, next) => {
  try {
    if (!req.file) {
      res.status(400).json({ error: 'Uploaded file is required to confirm import.' });
      return;
    }
    const fileTypeRaw = typeof req.body.fileType === 'string' ? req.body.fileType : '';
    const mappingRaw = typeof req.body.mapping === 'string' ? req.body.mapping : '{}';

    let mapping: Record<string, string> = {};
    try {
      const parsed = JSON.parse(mappingRaw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        for (const [k, v] of Object.entries(parsed)) {
          if (typeof v === 'string') mapping[k] = v;
        }
      }
    } catch {
      res.status(400).json({ error: 'Invalid column mapping format.' });
      return;
    }

    const sheet = parseUploadedBuffer(req.file.buffer, req.file.originalname);
    const fileType: ImportFileType =
      fileTypeRaw === 'missed_call_details' || fileTypeRaw === 'call_records'
        ? fileTypeRaw
        : sheet.detectedType;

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
      importedRows: 0,
      duplicateRows: built.duplicateInFileOrDb,
      invalidRows: built.invalidRows,
      failedRows: built.failedRows,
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
        importedRows: result.imported,
        duplicateRows: built.duplicateInFileOrDb + result.duplicates,
        invalidRows: built.invalidRows,
        failedRows: built.failedRows,
        unmappedAgents: built.unmappedAgents,
        validationErrors: built.validationErrors,
      },
    });
  } catch (err) {
    next(err);
  }
});

const agentMappingSchema = z.object({
  rawName: z.string().min(1).max(120),
  canonicalAgent: z.enum(APPROVED_AGENTS),
});

app.post('/api/mappings', writeLimiter, async (req, res, next) => {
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

app.put('/api/settings', writeLimiter, async (req, res, next) => {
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

app.post('/api/sample-data', writeLimiter, async (_req, res, next) => {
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

app.delete('/api/data', writeLimiter, async (_req, res, next) => {
  try {
    await clearAllData();
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// Unified 10-report Export Engine (CSV & formatted Excel XLSX)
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
        const er = dashboard.dataQuality.eventReconciliation;
        const rr = dashboard.dataQuality.recoveryReconciliation;
        const cm = dashboard.coreMetrics;
        const rows = [
          { Section: 'Reporting', Metric: 'Reporting Period', Value: dashboard.activePeriodLabel },
          { Section: 'Core Separate Metrics', Metric: 'Total Incoming Missed Events', Value: cm.totalIncomingMissedEvents },
          { Section: 'Core Separate Metrics', Metric: 'Total Outgoing Failed Attempts', Value: cm.totalOutgoingFailedAttempts },
          { Section: 'Core Separate Metrics', Metric: 'Unique Missed Customers', Value: cm.uniqueMissedCustomers },
          { Section: 'Core Separate Metrics', Metric: 'Successfully Connected Unique Customers', Value: cm.successfullyConnectedUniqueCustomers },
          { Section: 'Core Separate Metrics', Metric: 'Lost Unique Customers', Value: cm.lostUniqueCustomers },
          { Section: 'Core Separate Metrics', Metric: 'Pending Verification Customers', Value: cm.pendingVerificationCustomers },
          { Section: 'Core Separate Metrics', Metric: 'Total Callback Attempts', Value: cm.totalCallbackAttempts },
          { Section: 'Core Separate Metrics', Metric: 'Total Missed Events Before Recovery', Value: cm.totalMissedEventsBeforeRecovery },
          { Section: 'Event Activity', Metric: 'Total Call Events (All Legs)', Value: er.totalCallEvents },
          { Section: 'Event Activity', Metric: 'Sum of Agent Call Events', Value: er.sumAgentCallEvents },
          { Section: 'Event Activity', Metric: 'Incoming Received Events', Value: er.incomingReceivedEvents },
          { Section: 'Event Activity', Metric: 'Outgoing Connected Events', Value: er.outgoingConnectedEvents },
          { Section: 'Event Activity', Metric: 'Outgoing Unsuccessful Events', Value: er.outgoingUnsuccessfulEvents },
          { Section: 'Event Reconciliation', Metric: 'Event Reconciliation Passed', Value: er.passed ? 'YES' : 'NO' },
          { Section: 'Recovery Cases', Metric: 'Unique Missed Cases', Value: rr.uniqueMissedCases },
          { Section: 'Recovery Cases', Metric: 'Unique Recovered Cases', Value: rr.uniqueRecoveredCases },
          { Section: 'Recovery Cases', Metric: 'Unique Lost Cases', Value: rr.uniqueLostCases },
          { Section: 'Recovery Cases', Metric: 'Pending Verification Cases', Value: rr.pendingVerificationCases },
          { Section: 'Recovery Cases', Metric: 'Customer Recovery Rate (%)', Value: cm.uniqueCustomerRecoveryRate },
          { Section: 'Recovery Cases', Metric: 'Customer Lost Rate (%)', Value: cm.uniqueCustomerLostRate },
          { Section: 'Recovery Cases', Metric: 'Average Recovery Time (min)', Value: dashboard.kpis.avgRecoveryTime.value },
          { Section: 'Recovery Cases', Metric: 'Median Recovery Time (min)', Value: dashboard.kpis.medianRecoveryTime.value },
          { Section: 'Recovery Cases', Metric: 'SLA Threshold (min)', Value: dashboard.settings.slaThresholdMinutes },
          { Section: 'Recovery Cases', Metric: 'SLA Achievement (%)', Value: dashboard.kpis.slaAchievement.rate ?? 0 },
          { Section: 'Recovery Reconciliation', Metric: 'Recovery Reconciliation Passed', Value: rr.passed ? 'YES' : 'NO' },
        ];
        sendTabularExport(res, rows, 'pulseline_overall_summary', format, 'Overall Summary');
        return;
      }

      case 'agent-performance': {
        const rows = [
          ...dashboard.agentPerformance,
          dashboard.teamTotal,
        ].map((r) => ({
          'Agent Name': r.agentName,
          Extension: r.extension || '',
          Roster: r.agentName === 'TEAM TOTAL' ? 'ALL ATTRIBUTED' : r.isApprovedRoster ? 'Approved 21' : 'Non-Roster',
          'Total Call Events': r.totalCalls,
          'Incoming Missed Events': r.incomingMissedEvents,
          'Incoming Received Events': r.incomingReceivedEvents,
          'Outgoing Connected Events': r.outgoingConnectedEvents,
          'Outgoing Unsuccessful Events': r.outgoingUnsuccessfulEvents,
          'Unique Missed Cases Assigned': r.totalMissedCalls,
          'Unique Missed Cases Recovered (Connecting Agent)': r.uniqueCasesRecovered,
          'Assigned Cases Recovered (Self or Peer)': r.assignedCasesRecovered,
          'Recovery Rate (%)': r.recoveryRate,
          'Lost Leads': r.lostLeads,
          'Pending Verification': r.pendingRecovery,
          'SLA Breached': r.slaBreachedCount,
          'Connected Within 5 Min (0-5m)': r.ex5,
          'Connected Within 10 Min (>5-10m)': r.ex10,
          'Connected Within 15 Min (>10-15m)': r.ex15,
          'Connected Within 20 Min (>15-20m)': r.ex20,
          'Connected Within 25 Min (>20-25m)': r.ex25,
          'Connected Within 30 Min (>25-30m)': r.ex30,
          'Connected Within 60 Min (>30-60m)': r.ex60,
          'Connected After 60 Min': r.exAfter60,
        }));
        sendTabularExport(res, rows, 'pulseline_agent_performance', format, 'Agent Performance');
        return;
      }

      case 'missed-calls':
      case 'lost-leads':
      case 'callback-management': {
        const subset =
          report === 'lost-leads'
            ? cases.filter((c) => c.classification === 'Lost')
            : cases;
        const rows = subset.map((c) => ({
          'Missed Call Date': c.missedCallDate,
          'Missed Call Time': c.missedCallTime,
          'Phone Number': c.phoneDisplay,
          'Lead Owner': c.leadOwner,
          'Missed By': c.missedBy,
          'First Callback Date': c.firstCallbackDate ?? '',
          'First Callback Time': c.firstCallbackTime ?? '',
          'Last Callback Date': c.lastCallbackDate ?? '',
          'Connected Status': c.connectedStatus,
          'Connected By': c.connectedBy ?? '',
          'Recovery Time (min)': c.recoveryMinutes ?? '',
          'Recovery Bucket': c.exclusiveBucket,
          'SLA Status': c.slaStatus,
          'Ageing Category': c.ageingCategory,
          'Callback Attempts': c.callbackAttempts,
          'Repeat Missed Calls': c.repeatMissedCalls,
          'Lead Classification': c.classification,
          'Follow-Up Status': c.followUpStatus,
          Notes: c.notes,
        }));
        sendTabularExport(res, rows, `pulseline_${report}`, format, report.replace(/-/g, ' '));
        return;
      }

      case 'recovery-analysis': {
        const rows = dashboard.exclusiveBuckets.map((b) => ({
          'Exclusive Bucket': b.bucket,
          Count: b.count,
          'Share (%)': b.percentage,
        }));
        sendTabularExport(res, rows, 'pulseline_recovery_analysis', format, 'Recovery Time');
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
          'Last Callback': b.lastCallbackDate ? `${b.lastCallbackDate} ${b.lastCallbackTime}` : '',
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

      case 'data-quality': {
        const q = dashboard.dataQuality;
        const er = q.eventReconciliation;
        const rr = q.recoveryReconciliation;
        const rows = [
          { Category: 'Event Reconciliation', Check: 'Total Call Events (Period)', Value: er.totalCallEvents },
          { Category: 'Event Reconciliation', Check: 'Sum of Agent Call Events', Value: er.sumAgentCallEvents },
          { Category: 'Event Reconciliation', Check: 'Total Missed Events (Period)', Value: er.totalMissedEvents },
          { Category: 'Event Reconciliation', Check: 'Sum of Agent Missed Events', Value: er.sumAgentMissedEvents },
          { Category: 'Event Reconciliation', Check: 'Incoming Received Events', Value: er.incomingReceivedEvents },
          { Category: 'Event Reconciliation', Check: 'Outgoing Connected Events', Value: er.outgoingConnectedEvents },
          { Category: 'Event Reconciliation', Check: 'Outgoing Unsuccessful Events', Value: er.outgoingUnsuccessfulEvents },
          { Category: 'Event Reconciliation', Check: 'Event Reconciliation Passed', Value: er.passed ? 'YES' : 'NO' },
          { Category: 'Recovery Reconciliation', Check: 'Unique Missed Cases (Period)', Value: rr.uniqueMissedCases },
          { Category: 'Recovery Reconciliation', Check: 'Unique Recovered Cases', Value: rr.uniqueRecoveredCases },
          { Category: 'Recovery Reconciliation', Check: 'Unique Lost Cases', Value: rr.uniqueLostCases },
          { Category: 'Recovery Reconciliation', Check: 'Pending Verification Cases', Value: rr.pendingVerificationCases },
          { Category: 'Recovery Reconciliation', Check: 'Sum of Assigned Cases Across Agents', Value: rr.sumAgentAssignedCases },
          { Category: 'Recovery Reconciliation', Check: 'Sum of Credited Recoveries Across Agents', Value: rr.sumAgentCreditedRecoveries },
          { Category: 'Recovery Reconciliation', Check: 'Recovery Reconciliation Passed', Value: rr.passed ? 'YES' : 'NO' },
          { Category: 'Data Integrity', Check: 'Total Raw Call Records (All Time)', Value: q.totalCallRecords },
          { Category: 'Data Integrity', Check: 'Unmatched Callbacks', Value: q.unmatchedCallbacks },
          { Category: 'Data Integrity', Check: 'Duplicate Records Prevented', Value: q.duplicatePreventedTotal },
          { Category: 'Data Integrity', Check: 'Non-Roster Agent Names (Attributed)', Value: q.unmappedAgents.length },
          { Category: 'Data Integrity', Check: 'Invalid Phone Numbers', Value: q.invalidPhoneCount },
          { Category: 'Data Integrity', Check: 'Missing Timestamps', Value: q.missingTimestampCount },
          { Category: 'Data Integrity', Check: 'Exclusive Bucket Sum Passed', Value: q.exclusiveSumPassed ? 'YES' : 'NO' },
        ];
        sendTabularExport(res, rows, 'pulseline_data_quality', format, 'Data Quality');
        return;
      }

      case 'daily-historical': {
        const rows = dashboard.historical.daily.map((d) => ({
          Date: d.label,
          'Total Calls': d.totalCalls,
          'Total Missed Calls': d.totalMissedCalls,
          'Successfully Connected': d.successfullyConnected,
          'Lost Leads': d.lostLeads,
          'Pending Verification': d.pendingVerification,
          'Recovery Rate (%)': d.recoveryRate,
          'Avg Recovery Time (min)': d.avgRecoveryMinutes ?? '',
          'SLA Compliance (%)': d.slaCompliancePct,
        }));
        sendTabularExport(res, rows, 'pulseline_daily_historical', format, 'Daily Report');
        return;
      }

      case 'call-records': {
        const records = filterRecords(snap.callRecords, filters).slice(0, 20000);
        const rows = records.map((r) => {
          const p = toIstParts(r.timestampIso);
          return {
            UID: r.uid,
            Event: r.event,
            Type: r.callType,
            Status: r.status,
            From: r.phoneRaw,
            Name: r.contactName,
            Country: r.country,
            State: r.state,
            'Duration (sec)': r.durationSeconds,
            'Billable (sec)': r.billableSeconds ?? r.durationSeconds,
            Pulse: r.pulseCount ?? (r.durationSeconds > 0 ? Math.ceil(r.durationSeconds / 60) : 0),
            Date: p.displayDate,
            Time: p.displayTime,
            'User Detail': r.userDetail,
            Agent: r.agentCanonical ?? r.agentRaw,
            Department: r.department,
            'Log Source': r.logSource,
            Note: r.note,
          };
        });
        sendTabularExport(res, rows, 'pulseline_call_records', format, 'Call Records');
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

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  console.error('API Error:', err);
  if (err instanceof multer.MulterError) {
    res.status(400).json({ error: `File upload error: ${err.message}` });
    return;
  }
  const message =
    err instanceof Error && err.message && err.message.length < 200
      ? err.message
      : 'An unexpected server error occurred.';
  res.status(500).json({ error: message });
});

async function bootstrap() {
  try {
    const snap = await getAllDataSnapshot();
    if (snap.callRecords.length === 0 && snap.importBatches.length === 0) {
      const { batch, records } = generateSampleDataset();
      await insertCallRecordsIdempotent(batch, records);
    }
  } catch (err) {
    console.error('Initial data check skipped:', err);
  }

  if (isProd) {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`PulseLine MIS server listening on http://localhost:${PORT}`);
  });
}

bootstrap();
