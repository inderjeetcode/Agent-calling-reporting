import { Pool, type PoolConfig } from 'pg';
import {
  APPROVED_AGENTS,
  DEFAULT_DEPARTMENTS,
  type AgentMapping,
  type AppSettings,
  type CallRecord,
  type ImportBatch,
  type LeadAuditEntry,
  type LeadOverride,
} from '../shared/constants.ts';

export interface StoreData {
  settings: AppSettings;
  callRecords: CallRecord[];
  importBatches: ImportBatch[];
  leadOverrides: LeadOverride[];
  leadAuditLog: LeadAuditEntry[];
  agentMappings: AgentMapping[];
}

export class DatabaseConfigError extends Error {
  statusCode = 503;
  code = 'DATABASE_NOT_CONFIGURED';
  constructor(message = 'Neon PostgreSQL DATABASE_URL environment variable is not configured.') {
    super(message);
    this.name = 'DatabaseConfigError';
  }
}

export const DEFAULT_SETTINGS: AppSettings = {
  slaThresholdMinutes: 5,
  observationWindowHours: 24,
  minSampleForRanking: 5,
  defaultDateRange: 'last30',
  timezone: 'Asia/Kolkata',
  retentionDays: 730,
  departments: [...DEFAULT_DEPARTMENTS],
  scoreWeights: {
    recoveryRate: 40,
    slaCompliance: 30,
    fastRecovery: 20,
    lowLostRate: 10,
  },
  updatedAt: new Date().toISOString(),
};

// Strictly idempotent DDL embedded in code so serverless runtimes (Netlify Functions)
// never depend on local filesystem paths or read/write directories.
const SCHEMA_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS settings (
     id INTEGER PRIMARY KEY CHECK (id = 1),
     sla_threshold_minutes INTEGER NOT NULL DEFAULT 5 CHECK (sla_threshold_minutes >= 1 AND sla_threshold_minutes <= 1440),
     observation_window_hours INTEGER NOT NULL DEFAULT 24 CHECK (observation_window_hours >= 1 AND observation_window_hours <= 720),
     min_sample_for_ranking INTEGER NOT NULL DEFAULT 5 CHECK (min_sample_for_ranking >= 1 AND min_sample_for_ranking <= 500),
     default_date_range TEXT NOT NULL DEFAULT 'last30',
     timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
     retention_days INTEGER NOT NULL DEFAULT 730,
     departments_json JSONB NOT NULL DEFAULT '["OPD","Emergency","IPD","Diagnostics","Reception","Hyderabad","Night Shift","General"]'::jsonb,
     score_weights_json JSONB NOT NULL DEFAULT '{"recoveryRate":40,"slaCompliance":30,"fastRecovery":20,"lowLostRate":10}'::jsonb,
     updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `INSERT INTO settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING`,
  `CREATE TABLE IF NOT EXISTS agents (
     id SERIAL PRIMARY KEY,
     agent_name TEXT UNIQUE NOT NULL,
     department TEXT NOT NULL DEFAULT 'General',
     is_active BOOLEAN NOT NULL DEFAULT TRUE,
     sort_order INTEGER NOT NULL DEFAULT 0,
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `CREATE TABLE IF NOT EXISTS agent_aliases (
     id SERIAL PRIMARY KEY,
     agent_id INTEGER NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
     raw_agent_name TEXT UNIQUE NOT NULL,
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `CREATE TABLE IF NOT EXISTS import_batches (
     id TEXT PRIMARY KEY,
     file_name TEXT NOT NULL,
     file_type TEXT NOT NULL CHECK (file_type IN ('call_records', 'missed_call_details', 'sample_seed')),
     format TEXT NOT NULL CHECK (format IN ('csv', 'xlsx', 'seed')),
     total_records INTEGER NOT NULL DEFAULT 0,
     successful_records INTEGER NOT NULL DEFAULT 0,
     duplicate_records INTEGER NOT NULL DEFAULT 0,
     invalid_records INTEGER NOT NULL DEFAULT 0,
     failed_records INTEGER NOT NULL DEFAULT 0,
     import_status TEXT NOT NULL DEFAULT 'completed' CHECK (import_status IN ('pending', 'processing', 'completed', 'failed')),
     unmapped_agents_json JSONB NOT NULL DEFAULT '[]'::jsonb,
     column_mapping_json JSONB NOT NULL DEFAULT '{}'::jsonb,
     notes TEXT,
     imported_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `CREATE TABLE IF NOT EXISTS call_records (
     id BIGSERIAL PRIMARY KEY,
     uid TEXT UNIQUE NOT NULL,
     event TEXT NOT NULL,
     call_type TEXT NOT NULL,
     status TEXT NOT NULL,
     phone_number TEXT NOT NULL,
     normalized_phone_number TEXT NOT NULL,
     contact_name TEXT DEFAULT '',
     country TEXT DEFAULT 'India',
     state TEXT DEFAULT '',
     agent_id INTEGER REFERENCES agents(id) ON DELETE SET NULL,
     agent_name_raw TEXT DEFAULT '',
     user_detail TEXT DEFAULT '',
     department TEXT DEFAULT 'General',
     duration_seconds INTEGER NOT NULL DEFAULT 0,
     billable_seconds INTEGER NOT NULL DEFAULT 0,
     pulse_count INTEGER NOT NULL DEFAULT 0,
     timestamp TIMESTAMPTZ NOT NULL,
     log_source TEXT DEFAULT 'MyOperator',
     any_note TEXT DEFAULT '',
     source_kind TEXT NOT NULL DEFAULT 'call_record' CHECK (source_kind IN ('call_record', 'missed_call_detail')),
     lead_owner_raw TEXT DEFAULT '',
     connected_date_iso TIMESTAMPTZ,
     connected_status_raw TEXT DEFAULT '',
     connected_by_raw TEXT DEFAULT '',
     import_batch_id TEXT REFERENCES import_batches(id) ON DELETE SET NULL,
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `CREATE INDEX IF NOT EXISTS idx_call_records_uid ON call_records (uid)`,
  `CREATE INDEX IF NOT EXISTS idx_call_records_phone ON call_records (phone_number)`,
  `CREATE INDEX IF NOT EXISTS idx_call_records_norm_phone ON call_records (normalized_phone_number, timestamp ASC)`,
  `CREATE INDEX IF NOT EXISTS idx_call_records_timestamp ON call_records (timestamp DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_call_records_agent_id ON call_records (agent_id, timestamp DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_call_records_status ON call_records (status)`,
  `CREATE INDEX IF NOT EXISTS idx_call_records_department ON call_records (department)`,
  `CREATE TABLE IF NOT EXISTS missed_call_cases (
     id BIGSERIAL PRIMARY KEY,
     case_key TEXT UNIQUE NOT NULL,
     phone_number_normalized TEXT NOT NULL,
     lead_owner_id INTEGER REFERENCES agents(id) ON DELETE SET NULL,
     first_missed_at TIMESTAMPTZ NOT NULL,
     latest_missed_at TIMESTAMPTZ NOT NULL,
     first_connected_at TIMESTAMPTZ,
     connected_by_id INTEGER REFERENCES agents(id) ON DELETE SET NULL,
     recovery_seconds INTEGER,
     recovery_bucket TEXT NOT NULL,
     classification TEXT NOT NULL CHECK (classification IN ('Recovered', 'Lost', 'Pending')),
     sla_status TEXT NOT NULL CHECK (sla_status IN ('Within SLA', 'SLA Breached', 'Lost Lead', 'Pending')),
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
     updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `CREATE INDEX IF NOT EXISTS idx_mcc_norm_phone ON missed_call_cases (phone_number_normalized)`,
  `CREATE INDEX IF NOT EXISTS idx_mcc_lead_owner ON missed_call_cases (lead_owner_id)`,
  `CREATE INDEX IF NOT EXISTS idx_mcc_first_missed ON missed_call_cases (first_missed_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_mcc_classification ON missed_call_cases (classification)`,
  `CREATE TABLE IF NOT EXISTS missed_call_events (
     id BIGSERIAL PRIMARY KEY,
     case_id BIGINT NOT NULL REFERENCES missed_call_cases(id) ON DELETE CASCADE,
     call_record_id BIGINT NOT NULL REFERENCES call_records(id) ON DELETE CASCADE,
     missed_at TIMESTAMPTZ NOT NULL,
     UNIQUE (case_id, call_record_id)
   )`,
  `CREATE TABLE IF NOT EXISTS callback_attempts (
     id BIGSERIAL PRIMARY KEY,
     case_id BIGINT NOT NULL REFERENCES missed_call_cases(id) ON DELETE CASCADE,
     call_record_id BIGINT NOT NULL REFERENCES call_records(id) ON DELETE CASCADE,
     callback_at TIMESTAMPTZ NOT NULL,
     callback_status TEXT NOT NULL,
     callback_agent_id INTEGER REFERENCES agents(id) ON DELETE SET NULL,
     duration_seconds INTEGER NOT NULL DEFAULT 0,
     UNIQUE (case_id, call_record_id)
   )`,
  `CREATE TABLE IF NOT EXISTS lead_notes (
     id TEXT PRIMARY KEY,
     case_key TEXT NOT NULL,
     follow_up_status TEXT NOT NULL DEFAULT 'Open' CHECK (follow_up_status IN ('Open', 'In Progress', 'Contacted', 'Resolved', 'Escalated', 'Closed')),
     note TEXT NOT NULL DEFAULT '',
     updated_by TEXT NOT NULL DEFAULT 'MIS Operator',
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `CREATE INDEX IF NOT EXISTS idx_lead_notes_case_key ON lead_notes (case_key, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS audit_logs (
     id TEXT PRIMARY KEY,
     action_type TEXT NOT NULL,
     record_id TEXT NOT NULL,
     phone_normalized TEXT DEFAULT '',
     previous_value TEXT,
     new_value TEXT,
     updated_by TEXT NOT NULL DEFAULT 'MIS Operator',
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs (created_at DESC)`,
  // Strictly additive migration 002 columns & indexes (preserves all existing rows)
  `ALTER TABLE import_batches
     ADD COLUMN IF NOT EXISTS file_fingerprint TEXT,
     ADD COLUMN IF NOT EXISTS valid_records INTEGER NOT NULL DEFAULT 0,
     ADD COLUMN IF NOT EXISTS rejected_records INTEGER NOT NULL DEFAULT 0,
     ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_import_batches_file_fingerprint
     ON import_batches (file_fingerprint)
     WHERE file_fingerprint IS NOT NULL`,
  `CREATE INDEX IF NOT EXISTS idx_import_batches_imported_at
     ON import_batches (imported_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_call_records_batch_id
     ON call_records (import_batch_id)`,
  `CREATE TABLE IF NOT EXISTS app_admin_config (
     id INTEGER PRIMARY KEY CHECK (id = 1),
     password_hash TEXT,
     updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
   )`,
  `INSERT INTO app_admin_config (id) VALUES (1) ON CONFLICT (id) DO NOTHING`,
  // Strictly additive migration 003: separate Missed Call Agent, Receiving Agent & Callback/Recovery Agent
  `ALTER TABLE missed_call_cases
     ADD COLUMN IF NOT EXISTS missed_call_agent TEXT,
     ADD COLUMN IF NOT EXISTS receiving_agent TEXT,
     ADD COLUMN IF NOT EXISTS receiving_call_at TIMESTAMPTZ,
     ADD COLUMN IF NOT EXISTS recovery_agent TEXT,
     ADD COLUMN IF NOT EXISTS recovery_call_at TIMESTAMPTZ,
     ADD COLUMN IF NOT EXISTS recovery_channel TEXT CHECK (recovery_channel IS NULL OR recovery_channel IN ('inbound_received', 'outbound_callback'))`,
];

let pgPool: Pool | null = null;
let pgPoolUrl: string | null = null;
let pgInitialized = false;
let pgInitPromise: Promise<void> | null = null;

export function isPostgresConfigured(): boolean {
  return Boolean(process.env.DATABASE_URL && process.env.DATABASE_URL.trim().length > 0);
}

function requireDatabaseUrl(): string {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) {
    throw new DatabaseConfigError(
      'Neon PostgreSQL DATABASE_URL is not configured. Set DATABASE_URL in your server or Netlify environment variables.'
    );
  }
  return url;
}

function buildPoolConfig(connectionString: string, max: number): PoolConfig {
  const lower = connectionString.toLowerCase();
  const isLocal =
    lower.includes('localhost') ||
    lower.includes('127.0.0.1') ||
    lower.includes('@db:') ||
    lower.includes('sslmode=disable');

  const config: PoolConfig = {
    connectionString,
    max,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000,
  };

  if (!isLocal && !lower.includes('sslmode=verify-full')) {
    config.ssl = { rejectUnauthorized: true };
  }

  return config;
}

function getPool(): Pool {
  const url = requireDatabaseUrl();
  if (!pgPool || pgPoolUrl !== url) {
    if (pgPool) {
      void pgPool.end().catch(() => {});
    }
    pgPool = new Pool(buildPoolConfig(url, 10));
    pgPoolUrl = url;
    pgInitialized = false;
    pgInitPromise = null;
  }
  return pgPool;
}

function mapBatchRow(b: Record<string, unknown>, includeLinkedCount = false): ImportBatch {
  const batch: ImportBatch = {
    id: String(b.id),
    fileName: String(b.file_name),
    fileType: b.file_type as ImportBatch['fileType'],
    format: b.format as ImportBatch['format'],
    totalRows: Number(b.total_records),
    validRows: Number(b.valid_records ?? b.successful_records ?? 0),
    importedRows: Number(b.successful_records),
    duplicateRows: Number(b.duplicate_records),
    invalidRows: Number(b.invalid_records ?? 0),
    rejectedRows: Number(b.rejected_records ?? b.invalid_records ?? 0),
    failedRows: Number(b.failed_records),
    status: (b.import_status as ImportBatch['status']) ?? 'completed',
    fileFingerprint: b.file_fingerprint ? String(b.file_fingerprint) : null,
    unmappedAgents: Array.isArray(b.unmapped_agents_json) ? (b.unmapped_agents_json as string[]) : [],
    columnMapping:
      b.column_mapping_json && typeof b.column_mapping_json === 'object'
        ? (b.column_mapping_json as Record<string, string>)
        : {},
    notes: String(b.notes ?? ''),
    createdAt: new Date(String(b.imported_at)).toISOString(),
  };
  if (includeLinkedCount) {
    batch.linkedRecordCount = Number(b.linked_record_count ?? 0);
  }
  return batch;
}

export async function checkDatabaseHealth(): Promise<{
  mode: 'postgres';
  ok: boolean;
  latencyMs: number;
  error?: string;
}> {
  const started = Date.now();
  if (!isPostgresConfigured()) {
    return {
      mode: 'postgres',
      ok: false,
      latencyMs: Date.now() - started,
      error: 'DATABASE_URL is not configured.',
    };
  }
  try {
    const pool = getPool();
    await pool.query('SELECT 1');
    return { mode: 'postgres', ok: true, latencyMs: Date.now() - started };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to connect to Neon PostgreSQL.';
    return {
      mode: 'postgres',
      ok: false,
      latencyMs: Date.now() - started,
      error: msg.slice(0, 180),
    };
  }
}

async function ensurePostgresSchema(): Promise<void> {
  if (pgInitialized) return;
  if (pgInitPromise) return pgInitPromise;

  const runtimeUrl = requireDatabaseUrl();

  pgInitPromise = (async () => {
    const runtimePool = getPool();
    const unpooledUrl = process.env.DATABASE_URL_UNPOOLED?.trim() || '';

    let canTrySeparate = false;
    if (unpooledUrl && unpooledUrl !== runtimeUrl) {
      try {
        const runtimeParsed = new URL(runtimeUrl);
        const unpooledParsed = new URL(unpooledUrl);
        canTrySeparate =
          runtimeParsed.username === unpooledParsed.username &&
          runtimeParsed.pathname === unpooledParsed.pathname;
      } catch {
        canTrySeparate = false;
      }
    }

    let unpooledPool: Pool | null = null;
    let schemaPool: Pool = runtimePool;

    try {
      if (canTrySeparate) {
        try {
          unpooledPool = new Pool(buildPoolConfig(unpooledUrl, 2));
          await unpooledPool.query('SELECT 1');
          schemaPool = unpooledPool;
        } catch {
          if (unpooledPool) {
            await unpooledPool.end().catch(() => {});
            unpooledPool = null;
          }
          schemaPool = runtimePool;
        }
      }

      for (const stmt of SCHEMA_STATEMENTS) {
        await schemaPool.query(stmt);
      }

      for (let i = 0; i < APPROVED_AGENTS.length; i++) {
        const name = APPROVED_AGENTS[i];
        await runtimePool.query(
          `INSERT INTO agents (agent_name, department, is_active, sort_order)
           VALUES ($1, $2, TRUE, $3)
           ON CONFLICT (agent_name) DO NOTHING`,
          [name, inferDefaultDepartment(name), i + 1]
        );
      }
      pgInitialized = true;
    } catch (err) {
      pgInitPromise = null;
      throw err;
    } finally {
      if (unpooledPool) {
        await unpooledPool.end().catch(() => {});
      }
    }
  })();

  return pgInitPromise;
}

export function inferDefaultDepartment(agentName: string): string {
  const lower = agentName.toLowerCase();
  if (lower.includes('night')) return 'Night Shift';
  if (lower.includes('emergency')) return 'Emergency';
  if (lower.includes('ipd')) return 'IPD';
  if (lower.includes('hyderabad')) return 'Hyderabad';
  if (lower.includes('gk landline') || lower.includes('patient care')) return 'Reception';
  return 'OPD';
}

export async function getAllDataSnapshot(): Promise<StoreData> {
  await ensurePostgresSchema();
  const pool = getPool();
  const [settingsRes, agentsRes, recordsRes, batchesRes, notesRes, auditRes, mappingsRes] =
    await Promise.all([
      pool.query('SELECT * FROM settings WHERE id = 1'),
      pool.query('SELECT id, agent_name FROM agents'),
      pool.query('SELECT * FROM call_records ORDER BY timestamp DESC'),
      pool.query('SELECT * FROM import_batches ORDER BY imported_at DESC'),
      pool.query(
        'SELECT DISTINCT ON (case_key) case_key, follow_up_status, note, updated_by, created_at FROM lead_notes ORDER BY case_key, created_at DESC'
      ),
      pool.query('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 500'),
      pool.query(
        'SELECT aa.raw_agent_name, a.agent_name, aa.created_at FROM agent_aliases aa JOIN agents a ON a.id = aa.agent_id ORDER BY aa.created_at DESC'
      ),
    ]);

  const agentById = new Map<number, string>();
  for (const a of agentsRes.rows) {
    agentById.set(Number(a.id), String(a.agent_name));
  }

  const s = settingsRes.rows[0];
  const settings: AppSettings = s
    ? {
        slaThresholdMinutes: Number(s.sla_threshold_minutes),
        observationWindowHours: Number(s.observation_window_hours),
        minSampleForRanking: Number(s.min_sample_for_ranking),
        defaultDateRange: String(s.default_date_range ?? 'last30'),
        timezone: String(s.timezone ?? 'Asia/Kolkata'),
        retentionDays: Number(s.retention_days ?? 730),
        departments: Array.isArray(s.departments_json) ? s.departments_json : [...DEFAULT_DEPARTMENTS],
        scoreWeights:
          s.score_weights_json && typeof s.score_weights_json === 'object'
            ? { ...DEFAULT_SETTINGS.scoreWeights, ...s.score_weights_json }
            : { ...DEFAULT_SETTINGS.scoreWeights },
        updatedAt: new Date(s.updated_at).toISOString(),
      }
    : { ...DEFAULT_SETTINGS };

  const callRecords: CallRecord[] = recordsRes.rows.map((r) => {
    const canonical = r.agent_id ? agentById.get(Number(r.agent_id)) ?? null : null;
    return {
      uid: String(r.uid),
      importBatchId: r.import_batch_id ? String(r.import_batch_id) : null,
      event: String(r.event),
      callType: String(r.call_type),
      status: String(r.status),
      phoneRaw: String(r.phone_number),
      phoneNormalized: String(r.normalized_phone_number),
      contactName: String(r.contact_name ?? ''),
      country: String(r.country ?? 'India'),
      state: String(r.state ?? ''),
      durationSeconds: Number(r.duration_seconds ?? 0),
      billableSeconds: Number(r.billable_seconds ?? 0),
      pulseCount: Number(r.pulse_count ?? 0),
      timestampIso: new Date(r.timestamp).toISOString(),
      userDetail: String(r.user_detail ?? ''),
      agentRaw: String(r.agent_name_raw ?? ''),
      agentCanonical: canonical,
      isUnmappedAgent: !canonical && Boolean(String(r.agent_name_raw ?? '').trim()),
      department: String(r.department ?? 'General'),
      logSource: String(r.log_source ?? 'MyOperator'),
      note: String(r.any_note ?? ''),
      sourceKind: r.source_kind === 'missed_call_detail' ? 'missed_call_detail' : 'call_record',
      leadOwnerRaw: String(r.lead_owner_raw ?? ''),
      connectedDateIso: r.connected_date_iso ? new Date(r.connected_date_iso).toISOString() : null,
      connectedStatusRaw: String(r.connected_status_raw ?? ''),
      connectedByRaw: String(r.connected_by_raw ?? ''),
      createdAt: new Date(r.created_at).toISOString(),
    };
  });

  const importBatches: ImportBatch[] = batchesRes.rows.map((b) => mapBatchRow(b));

  const leadOverrides: LeadOverride[] = notesRes.rows.map((o) => ({
    caseKey: String(o.case_key),
    followUpStatus: o.follow_up_status,
    notes: String(o.note ?? ''),
    updatedBy: String(o.updated_by ?? 'MIS Operator'),
    updatedAt: new Date(o.created_at).toISOString(),
  }));

  const leadAuditLog: LeadAuditEntry[] = auditRes.rows.map((a) => ({
    id: String(a.id),
    caseKey: String(a.record_id),
    phoneNormalized: String(a.phone_normalized ?? ''),
    action: String(a.action_type),
    previousStatus: a.previous_value ? String(a.previous_value) : null,
    newStatus: a.new_value ? String(a.new_value) : null,
    previousNotes: null,
    newNotes: null,
    updatedBy: String(a.updated_by ?? 'MIS Operator'),
    createdAt: new Date(a.created_at).toISOString(),
  }));

  const agentMappings: AgentMapping[] = mappingsRes.rows.map((m) => ({
    rawName: String(m.raw_agent_name),
    canonicalAgent: String(m.agent_name),
    createdAt: new Date(m.created_at).toISOString(),
  }));

  return { settings, callRecords, importBatches, leadOverrides, leadAuditLog, agentMappings };
}

function mapCallRecordRow(r: Record<string, unknown>, agentById: Map<number, string>): CallRecord {
  const canonical = r.agent_id ? agentById.get(Number(r.agent_id)) ?? null : null;
  return {
    uid: String(r.uid),
    importBatchId: r.import_batch_id ? String(r.import_batch_id) : null,
    event: String(r.event),
    callType: String(r.call_type),
    status: String(r.status),
    phoneRaw: String(r.phone_number),
    phoneNormalized: String(r.normalized_phone_number),
    contactName: String(r.contact_name ?? ''),
    country: String(r.country ?? 'India'),
    state: String(r.state ?? ''),
    durationSeconds: Number(r.duration_seconds ?? 0),
    billableSeconds: Number(r.billable_seconds ?? 0),
    pulseCount: Number(r.pulse_count ?? 0),
    timestampIso: new Date(String(r.timestamp)).toISOString(),
    userDetail: String(r.user_detail ?? ''),
    agentRaw: String(r.agent_name_raw ?? ''),
    agentCanonical: canonical,
    isUnmappedAgent: !canonical && Boolean(String(r.agent_name_raw ?? '').trim()),
    department: String(r.department ?? 'General'),
    logSource: String(r.log_source ?? 'MyOperator'),
    note: String(r.any_note ?? ''),
    sourceKind: r.source_kind === 'missed_call_detail' ? 'missed_call_detail' : 'call_record',
    leadOwnerRaw: String(r.lead_owner_raw ?? ''),
    connectedDateIso: r.connected_date_iso ? new Date(String(r.connected_date_iso)).toISOString() : null,
    connectedStatusRaw: String(r.connected_status_raw ?? ''),
    connectedByRaw: String(r.connected_by_raw ?? ''),
    createdAt: new Date(String(r.created_at)).toISOString(),
  };
}

/**
 * Server-side scoped PostgreSQL snapshot for drill-down APIs.
 * Fetches only records inside the selected IST date window plus subsequent
 * connected/received records for normalized phone numbers present in that window,
 * avoiding full-table transfers while keeping post-period recovery attribution exact.
 */
export async function getScopedDataSnapshot(options: {
  startDate?: string;
  endDate?: string;
}): Promise<{
  settings: AppSettings;
  periodRecords: CallRecord[];
  followUpRecords: CallRecord[];
  agentMappings: AgentMapping[];
}> {
  await ensurePostgresSchema();
  const pool = getPool();

  const [settingsRes, agentsRes, mappingsRes] = await Promise.all([
    pool.query('SELECT * FROM settings WHERE id = 1'),
    pool.query('SELECT id, agent_name FROM agents'),
    pool.query(
      'SELECT aa.raw_agent_name, a.agent_name, aa.created_at FROM agent_aliases aa JOIN agents a ON a.id = aa.agent_id ORDER BY aa.created_at DESC'
    ),
  ]);

  const agentById = new Map<number, string>();
  for (const a of agentsRes.rows) {
    agentById.set(Number(a.id), String(a.agent_name));
  }

  const s = settingsRes.rows[0];
  const settings: AppSettings = s
    ? {
        slaThresholdMinutes: Number(s.sla_threshold_minutes),
        observationWindowHours: Number(s.observation_window_hours),
        minSampleForRanking: Number(s.min_sample_for_ranking),
        defaultDateRange: String(s.default_date_range ?? 'last30'),
        timezone: String(s.timezone ?? 'Asia/Kolkata'),
        retentionDays: Number(s.retention_days ?? 730),
        departments: Array.isArray(s.departments_json) ? s.departments_json : [...DEFAULT_DEPARTMENTS],
        scoreWeights:
          s.score_weights_json && typeof s.score_weights_json === 'object'
            ? { ...DEFAULT_SETTINGS.scoreWeights, ...s.score_weights_json }
            : { ...DEFAULT_SETTINGS.scoreWeights },
        updatedAt: new Date(s.updated_at).toISOString(),
      }
    : { ...DEFAULT_SETTINGS };

  const agentMappings: AgentMapping[] = mappingsRes.rows.map((m) => ({
    rawName: String(m.raw_agent_name),
    canonicalAgent: String(m.agent_name),
    createdAt: new Date(m.created_at).toISOString(),
  }));

  const whereParts: string[] = [];
  const params: unknown[] = [];
  const hasValidDate = (v?: string) => Boolean(v && /^\d{4}-\d{2}-\d{2}$/.test(v));

  let startBoundIso: string | null = null;
  let endBoundIso: string | null = null;

  if (hasValidDate(options.startDate)) {
    startBoundIso = `${options.startDate}T00:00:00.000+05:30`;
    params.push(startBoundIso);
    whereParts.push(`timestamp >= $${params.length}::timestamptz`);
  }
  if (hasValidDate(options.endDate)) {
    endBoundIso = `${options.endDate}T23:59:59.999+05:30`;
    params.push(endBoundIso);
    whereParts.push(`timestamp <= $${params.length}::timestamptz`);
  }

  const whereSql = whereParts.length > 0 ? `WHERE ${whereParts.join(' AND ')}` : '';
  const periodRes = await pool.query(
    `SELECT * FROM call_records ${whereSql} ORDER BY timestamp ASC`,
    params
  );
  const periodRecords = periodRes.rows.map((r) => mapCallRecordRow(r, agentById));

  let followUpRecords: CallRecord[] = [];
  if (endBoundIso && periodRecords.length > 0) {
    const missedPhones = Array.from(
      new Set(
        periodRecords
          .map((r) => r.phoneNormalized)
          .filter((p) => Boolean(p))
      )
    );
    if (missedPhones.length > 0) {
      const followRes = await pool.query(
        `SELECT * FROM call_records
         WHERE normalized_phone_number = ANY($1::text[])
           AND timestamp > $2::timestamptz
         ORDER BY timestamp ASC`,
        [missedPhones, endBoundIso]
      );
      followUpRecords = followRes.rows.map((r) => mapCallRecordRow(r, agentById));
    }
  }

  return { settings, periodRecords, followUpRecords, agentMappings };
}

export async function insertCallRecordsIdempotent(
  batch: ImportBatch,
  records: CallRecord[]
): Promise<{ imported: number; duplicates: number }> {
  await ensurePostgresSchema();
  const pool = getPool();
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    const agentsRes = await client.query('SELECT id, agent_name FROM agents');
    const agentIdMap = new Map<string, number>();
    for (const a of agentsRes.rows) {
      agentIdMap.set(String(a.agent_name).toLowerCase(), Number(a.id));
    }

    await client.query(
      `INSERT INTO import_batches
        (id, file_name, file_type, format, total_records, valid_records, successful_records, duplicate_records, invalid_records, rejected_records, failed_records, import_status, file_fingerprint, unmapped_agents_json, column_mapping_json, notes, imported_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,0,0,$7,$8,$9,'processing',$10,$11::jsonb,$12::jsonb,$13,$14,NOW())`,
      [
        batch.id,
        batch.fileName,
        batch.fileType,
        batch.format,
        batch.totalRows,
        batch.validRows ?? records.length,
        batch.invalidRows,
        batch.rejectedRows ?? batch.invalidRows,
        batch.failedRows,
        batch.fileFingerprint ?? null,
        JSON.stringify(batch.unmappedAgents),
        JSON.stringify(batch.columnMapping),
        batch.notes,
        batch.createdAt,
      ]
    );

    const CHUNK_SIZE = 200;
    const COLS_PER_ROW = 26;
    let imported = 0;

    for (let start = 0; start < records.length; start += CHUNK_SIZE) {
      const chunk = records.slice(start, start + CHUNK_SIZE);
      const values: unknown[] = [];
      const rowPlaceholders: string[] = [];

      for (let i = 0; i < chunk.length; i++) {
        const r = chunk[i];
        const base = i * COLS_PER_ROW;
        const agentId = r.agentCanonical ? agentIdMap.get(r.agentCanonical.toLowerCase()) ?? null : null;

        rowPlaceholders.push(
          `(${Array.from({ length: COLS_PER_ROW }, (_, c) => `$${base + c + 1}`).join(',')})`
        );

        values.push(
          r.uid,
          r.event,
          r.callType,
          r.status,
          r.phoneRaw,
          r.phoneNormalized,
          r.contactName,
          r.country,
          r.state,
          agentId,
          r.agentRaw,
          r.userDetail,
          r.department,
          r.durationSeconds,
          r.billableSeconds ?? r.durationSeconds,
          r.pulseCount ?? (r.durationSeconds > 0 ? Math.ceil(r.durationSeconds / 60) : 0),
          r.timestampIso,
          r.logSource,
          r.note,
          r.sourceKind,
          r.leadOwnerRaw,
          r.connectedDateIso,
          r.connectedStatusRaw,
          r.connectedByRaw,
          r.importBatchId,
          r.createdAt
        );
      }

      const res = await client.query(
        `INSERT INTO call_records
          (uid, event, call_type, status, phone_number, normalized_phone_number, contact_name, country, state, agent_id, agent_name_raw, user_detail, department, duration_seconds, billable_seconds, pulse_count, timestamp, log_source, any_note, source_kind, lead_owner_raw, connected_date_iso, connected_status_raw, connected_by_raw, import_batch_id, created_at)
         VALUES ${rowPlaceholders.join(',')}
         ON CONFLICT (uid) DO NOTHING`,
        values
      );
      imported += res.rowCount ?? 0;
    }

    const dbDuplicates = records.length - imported;

    await client.query(
      `UPDATE import_batches
       SET successful_records = $2,
           duplicate_records = $3,
           import_status = 'completed',
           updated_at = NOW()
       WHERE id = $1`,
      [batch.id, imported, batch.duplicateRows + dbDuplicates]
    );

    await client.query('COMMIT');
    return { imported, duplicates: dbDuplicates };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function updateSettings(partial: Partial<AppSettings>): Promise<AppSettings> {
  await ensurePostgresSchema();
  const pool = getPool();
  const now = new Date().toISOString();
  const current = (await getAllDataSnapshot()).settings;
  const next: AppSettings = {
    slaThresholdMinutes: partial.slaThresholdMinutes ?? current.slaThresholdMinutes,
    observationWindowHours: partial.observationWindowHours ?? current.observationWindowHours,
    minSampleForRanking: partial.minSampleForRanking ?? current.minSampleForRanking,
    defaultDateRange: partial.defaultDateRange ?? current.defaultDateRange,
    timezone: 'Asia/Kolkata',
    retentionDays: partial.retentionDays ?? current.retentionDays,
    departments: partial.departments ?? current.departments,
    scoreWeights: partial.scoreWeights ?? current.scoreWeights,
    updatedAt: now,
  };

  await pool.query(
    `UPDATE settings
     SET sla_threshold_minutes = $1,
         observation_window_hours = $2,
         min_sample_for_ranking = $3,
         default_date_range = $4,
         timezone = $5,
         retention_days = $6,
         departments_json = $7::jsonb,
         score_weights_json = $8::jsonb,
         updated_at = $9
     WHERE id = 1`,
    [
      next.slaThresholdMinutes,
      next.observationWindowHours,
      next.minSampleForRanking,
      next.defaultDateRange,
      next.timezone,
      next.retentionDays,
      JSON.stringify(next.departments),
      JSON.stringify(next.scoreWeights),
      next.updatedAt,
    ]
  );
  return next;
}

export async function saveLeadOverrideWithAudit(
  override: LeadOverride,
  auditEntry: LeadAuditEntry
): Promise<{ override: LeadOverride; audit: LeadAuditEntry }> {
  await ensurePostgresSchema();
  const pool = getPool();
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO lead_notes (id, case_key, follow_up_status, note, updated_by, created_at)
       VALUES ($1,$2,$3,$4,$5,$6)`,
      [
        `NOTE-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        override.caseKey,
        override.followUpStatus,
        override.notes,
        override.updatedBy,
        override.updatedAt,
      ]
    );
    await client.query(
      `INSERT INTO audit_logs
        (id, action_type, record_id, phone_normalized, previous_value, new_value, updated_by, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [
        auditEntry.id,
        auditEntry.action,
        auditEntry.caseKey,
        auditEntry.phoneNormalized,
        `${auditEntry.previousStatus ?? ''} | ${auditEntry.previousNotes ?? ''}`.trim(),
        `${auditEntry.newStatus ?? ''} | ${auditEntry.newNotes ?? ''}`.trim(),
        auditEntry.updatedBy,
        auditEntry.createdAt,
      ]
    );
    await client.query('COMMIT');
    return { override, audit: auditEntry };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function saveAgentMapping(rawName: string, canonicalAgent: string): Promise<void> {
  await ensurePostgresSchema();
  const pool = getPool();
  const client = await pool.connect();
  const now = new Date().toISOString();
  const trimmed = rawName.trim();
  const lower = trimmed.toLowerCase();

  try {
    await client.query('BEGIN');
    const agentRes = await client.query(
      'SELECT id FROM agents WHERE LOWER(agent_name) = $1 LIMIT 1',
      [canonicalAgent.toLowerCase()]
    );
    if (agentRes.rows.length === 0) throw new Error('Approved agent not found.');
    const agentId = Number(agentRes.rows[0].id);

    await client.query(
      `INSERT INTO agent_aliases (agent_id, raw_agent_name, created_at)
       VALUES ($1,$2,$3)
       ON CONFLICT (raw_agent_name) DO UPDATE SET
         agent_id = EXCLUDED.agent_id,
         created_at = EXCLUDED.created_at`,
      [agentId, trimmed, now]
    );
    await client.query(
      `UPDATE call_records
       SET agent_id = $2
       WHERE LOWER(TRIM(agent_name_raw)) = $1 OR LOWER(TRIM(lead_owner_raw)) = $1`,
      [lower, agentId]
    );
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function clearAllData(): Promise<void> {
  await ensurePostgresSchema();
  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('DELETE FROM missed_call_events');
    await client.query('DELETE FROM callback_attempts');
    await client.query('DELETE FROM missed_call_cases');
    await client.query('DELETE FROM call_records');
    await client.query('DELETE FROM import_batches');
    await client.query('DELETE FROM lead_notes');
    await client.query('DELETE FROM audit_logs');
    await client.query('DELETE FROM agent_aliases');
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function findBatchByFingerprint(fingerprint: string): Promise<ImportBatch | null> {
  if (!fingerprint) return null;
  await ensurePostgresSchema();
  const pool = getPool();
  const res = await pool.query(
    'SELECT * FROM import_batches WHERE file_fingerprint = $1 LIMIT 1',
    [fingerprint]
  );
  if (res.rows.length === 0) return null;
  return mapBatchRow(res.rows[0]);
}

export async function getImportBatchesPaginated(
  page: number = 1,
  pageSize: number = 25
): Promise<{
  items: ImportBatch[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}> {
  const safePage = Math.max(1, Math.floor(page));
  const safeSize = Math.max(1, Math.min(100, Math.floor(pageSize)));
  const offset = (safePage - 1) * safeSize;

  await ensurePostgresSchema();
  const pool = getPool();
  const [countRes, rowsRes] = await Promise.all([
    pool.query('SELECT COUNT(*)::int AS cnt FROM import_batches'),
    pool.query(
      `SELECT ib.*,
              COALESCE(cr.cnt, 0)::int AS linked_record_count
       FROM import_batches ib
       LEFT JOIN (
         SELECT import_batch_id, COUNT(*) AS cnt
         FROM call_records
         WHERE import_batch_id IS NOT NULL
         GROUP BY import_batch_id
       ) cr ON cr.import_batch_id = ib.id
       ORDER BY ib.imported_at DESC
       LIMIT $1 OFFSET $2`,
      [safeSize, offset]
    ),
  ]);

  const total = Number(countRes.rows[0]?.cnt ?? 0);
  const items: ImportBatch[] = rowsRes.rows.map((b) => mapBatchRow(b, true));

  return {
    items,
    total,
    page: safePage,
    pageSize: safeSize,
    totalPages: Math.max(1, Math.ceil(total / safeSize)),
  };
}

export async function deleteImportBatch(
  batchId: string
): Promise<{ deleted: boolean; fileName: string | null; deletedRecords: number }> {
  const trimmed = batchId.trim();
  if (!trimmed) return { deleted: false, fileName: null, deletedRecords: 0 };

  await ensurePostgresSchema();
  const pool = getPool();
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    const existing = await client.query(
      'SELECT id, file_name FROM import_batches WHERE id = $1 LIMIT 1',
      [trimmed]
    );
    if (existing.rows.length === 0) {
      await client.query('ROLLBACK');
      return { deleted: false, fileName: null, deletedRecords: 0 };
    }
    const fileName = String(existing.rows[0].file_name);

    // Transactional delete strictly scoped to this Batch ID (never by calendar date)
    const delRecords = await client.query(
      'DELETE FROM call_records WHERE import_batch_id = $1',
      [trimmed]
    );
    await client.query('DELETE FROM import_batches WHERE id = $1', [trimmed]);
    await client.query(
      `INSERT INTO audit_logs
        (id, action_type, record_id, phone_normalized, previous_value, new_value, updated_by, created_at)
       VALUES ($1,$2,$3,'',$4,'deleted',$5,NOW())`,
      [
        `AUD-DEL-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        'BATCH_DELETED',
        trimmed,
        `${fileName} (${delRecords.rowCount ?? 0} call records)`,
        'Admin',
      ]
    );
    await client.query('COMMIT');
    return { deleted: true, fileName, deletedRecords: delRecords.rowCount ?? 0 };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// Local helper exported strictly for automated batch-deletion isolation unit tests
export function deleteImportBatchFromMemory(
  batches: ImportBatch[],
  records: CallRecord[],
  batchId: string
): { batches: ImportBatch[]; records: CallRecord[]; deletedRecords: number } {
  const nextBatches = batches.filter((b) => b.id !== batchId);
  const nextRecords = records.filter((r) => r.importBatchId !== batchId);
  return {
    batches: nextBatches,
    records: nextRecords,
    deletedRecords: records.length - nextRecords.length,
  };
}
