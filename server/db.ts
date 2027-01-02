import fs from 'node:fs';
import path from 'node:path';
import { Pool } from 'pg';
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

interface StoreData {
  settings: AppSettings;
  callRecords: CallRecord[];
  importBatches: ImportBatch[];
  leadOverrides: LeadOverride[];
  leadAuditLog: LeadAuditEntry[];
  agentMappings: AgentMapping[];
  adminPasswordHash?: string | null;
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

const DATA_DIR = path.resolve(process.cwd(), 'data');
const STORE_PATH = path.resolve(DATA_DIR, 'pulseline-store.json');

let pgPool: Pool | null = null;
let pgInitialized = false;
let memoryStore: StoreData | null = null;

export function isPostgresConfigured(): boolean {
  return Boolean(process.env.DATABASE_URL && process.env.DATABASE_URL.trim().length > 0);
}

function getPool(): Pool {
  if (!pgPool) {
    pgPool = new Pool({
      connectionString: process.env.DATABASE_URL,
      max: 12,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 10000,
    });
  }
  return pgPool;
}

export async function checkDatabaseHealth(): Promise<{ mode: 'postgres' | 'local'; ok: boolean; latencyMs: number }> {
  const started = Date.now();
  if (isPostgresConfigured()) {
    try {
      const pool = getPool();
      await pool.query('SELECT 1');
      return { mode: 'postgres', ok: true, latencyMs: Date.now() - started };
    } catch {
      return { mode: 'postgres', ok: false, latencyMs: Date.now() - started };
    }
  }
  return { mode: 'local', ok: true, latencyMs: Date.now() - started };
}

let pgInitPromise: Promise<void> | null = null;

async function ensurePostgresSchema(): Promise<void> {
  if (pgInitialized) return;
  if (pgInitPromise) return pgInitPromise;

  pgInitPromise = (async () => {
    const migrationUrl = (process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL || '').trim();
    const useSeparatePool =
      Boolean(process.env.DATABASE_URL_UNPOOLED && process.env.DATABASE_URL_UNPOOLED.trim()) &&
      migrationUrl !== (process.env.DATABASE_URL || '').trim();

    const pool = useSeparatePool
      ? new Pool({
          connectionString: migrationUrl,
          max: 2,
          idleTimeoutMillis: 10000,
          connectionTimeoutMillis: 10000,
        })
      : getPool();

    try {
      const migration001 = path.resolve(process.cwd(), 'server/migrations/001_initial_schema.sql');
      if (fs.existsSync(migration001)) {
        await pool.query(fs.readFileSync(migration001, 'utf-8'));
      }

      // Run strictly additive 002 DDL on the SAME runtime pool used by queries
      // so tables/columns are guaranteed to exist where queries execute.
      const runtimePool = getPool();
      await runtimePool.query(
        `ALTER TABLE import_batches
           ADD COLUMN IF NOT EXISTS file_fingerprint TEXT,
           ADD COLUMN IF NOT EXISTS valid_records INTEGER NOT NULL DEFAULT 0,
           ADD COLUMN IF NOT EXISTS rejected_records INTEGER NOT NULL DEFAULT 0,
           ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`
      );
      await runtimePool.query(
        `CREATE UNIQUE INDEX IF NOT EXISTS idx_import_batches_file_fingerprint
           ON import_batches (file_fingerprint)
           WHERE file_fingerprint IS NOT NULL`
      );
      await runtimePool.query(
        `CREATE INDEX IF NOT EXISTS idx_import_batches_imported_at
           ON import_batches (imported_at DESC)`
      );
      await runtimePool.query(
        `CREATE INDEX IF NOT EXISTS idx_call_records_batch_id
           ON call_records (import_batch_id)`
      );
      await runtimePool.query(
        `CREATE TABLE IF NOT EXISTS app_admin_config (
           id INTEGER PRIMARY KEY CHECK (id = 1),
           password_hash TEXT,
           updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
         )`
      );
      await runtimePool.query(
        `INSERT INTO app_admin_config (id) VALUES (1) ON CONFLICT (id) DO NOTHING`
      );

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
      if (useSeparatePool) {
        await pool.end();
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

function loadLocalStore(): StoreData {
  if (memoryStore) return memoryStore;
  try {
    if (fs.existsSync(STORE_PATH)) {
      const raw = fs.readFileSync(STORE_PATH, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<StoreData>;
      memoryStore = {
        settings: {
          ...DEFAULT_SETTINGS,
          ...(parsed.settings ?? {}),
          scoreWeights: {
            ...DEFAULT_SETTINGS.scoreWeights,
            ...(parsed.settings?.scoreWeights ?? {}),
          },
        },
        callRecords: Array.isArray(parsed.callRecords) ? parsed.callRecords : [],
        importBatches: Array.isArray(parsed.importBatches) ? parsed.importBatches : [],
        leadOverrides: Array.isArray(parsed.leadOverrides) ? parsed.leadOverrides : [],
        leadAuditLog: Array.isArray(parsed.leadAuditLog) ? parsed.leadAuditLog : [],
        agentMappings: Array.isArray(parsed.agentMappings) ? parsed.agentMappings : [],
        adminPasswordHash: typeof parsed.adminPasswordHash === 'string' ? parsed.adminPasswordHash : null,
      };
      return memoryStore;
    }
  } catch (err) {
    console.error('Failed to read local store, initializing clean store:', err);
  }
  memoryStore = {
    settings: { ...DEFAULT_SETTINGS },
    callRecords: [],
    importBatches: [],
    leadOverrides: [],
    leadAuditLog: [],
    agentMappings: [],
    adminPasswordHash: null,
  };
  return memoryStore;
}

function persistLocalStore(store: StoreData): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmpPath = `${STORE_PATH}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(store), 'utf-8');
  fs.renameSync(tmpPath, STORE_PATH);
}

export async function getAllDataSnapshot(): Promise<StoreData> {
  if (isPostgresConfigured()) {
    await ensurePostgresSchema();
    const pool = getPool();
    const [settingsRes, agentsRes, recordsRes, batchesRes, notesRes, auditRes, mappingsRes] =
      await Promise.all([
        pool.query('SELECT * FROM settings WHERE id = 1'),
        pool.query('SELECT id, agent_name FROM agents'),
        pool.query('SELECT * FROM call_records ORDER BY timestamp DESC'),
        pool.query('SELECT * FROM import_batches ORDER BY imported_at DESC'),
        pool.query('SELECT DISTINCT ON (case_key) case_key, follow_up_status, note, updated_by, created_at FROM lead_notes ORDER BY case_key, created_at DESC'),
        pool.query('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 500'),
        pool.query('SELECT aa.raw_agent_name, a.agent_name, aa.created_at FROM agent_aliases aa JOIN agents a ON a.id = aa.agent_id ORDER BY aa.created_at DESC'),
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

    const importBatches: ImportBatch[] = batchesRes.rows.map((b) => ({
      id: String(b.id),
      fileName: String(b.file_name),
      fileType: b.file_type,
      format: b.format,
      totalRows: Number(b.total_records),
      validRows: Number(b.valid_records ?? b.successful_records ?? 0),
      importedRows: Number(b.successful_records),
      duplicateRows: Number(b.duplicate_records),
      invalidRows: Number(b.invalid_records ?? 0),
      rejectedRows: Number(b.rejected_records ?? b.invalid_records ?? 0),
      failedRows: Number(b.failed_records),
      status: b.import_status ?? 'completed',
      fileFingerprint: b.file_fingerprint ? String(b.file_fingerprint) : null,
      unmappedAgents: Array.isArray(b.unmapped_agents_json) ? b.unmapped_agents_json : [],
      columnMapping:
        b.column_mapping_json && typeof b.column_mapping_json === 'object' ? b.column_mapping_json : {},
      notes: String(b.notes ?? ''),
      createdAt: new Date(b.imported_at).toISOString(),
    }));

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

  return loadLocalStore();
}

export async function insertCallRecordsIdempotent(
  batch: ImportBatch,
  records: CallRecord[]
): Promise<{ imported: number; duplicates: number }> {
  if (isPostgresConfigured()) {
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

      let imported = 0;
      let duplicates = 0;
      for (const r of records) {
        const agentId = r.agentCanonical ? agentIdMap.get(r.agentCanonical.toLowerCase()) ?? null : null;
        const res = await client.query(
          `INSERT INTO call_records
            (uid, event, call_type, status, phone_number, normalized_phone_number, contact_name, country, state, agent_id, agent_name_raw, user_detail, department, duration_seconds, billable_seconds, pulse_count, timestamp, log_source, any_note, source_kind, lead_owner_raw, connected_date_iso, connected_status_raw, connected_by_raw, import_batch_id, created_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26)
           ON CONFLICT (uid) DO NOTHING`,
          [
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
            r.createdAt,
          ]
        );
        if ((res.rowCount ?? 0) > 0) imported++;
        else duplicates++;
      }

      await client.query(
        `UPDATE import_batches
         SET successful_records = $2,
             duplicate_records = $3,
             import_status = 'completed',
             updated_at = NOW()
         WHERE id = $1`,
        [batch.id, imported, batch.duplicateRows + duplicates]
      );
      await client.query('COMMIT');
      return { imported, duplicates };
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  const store = loadLocalStore();
  const existingUids = new Set(store.callRecords.map((r) => r.uid));
  let imported = 0;
  let duplicates = 0;

  for (const r of records) {
    if (existingUids.has(r.uid)) {
      duplicates++;
      continue;
    }
    existingUids.add(r.uid);
    store.callRecords.push({
      ...r,
      billableSeconds: r.billableSeconds ?? r.durationSeconds,
      pulseCount: r.pulseCount ?? (r.durationSeconds > 0 ? Math.ceil(r.durationSeconds / 60) : 0),
    });
    imported++;
  }

  store.importBatches.unshift({
    ...batch,
    importedRows: imported,
    duplicateRows: batch.duplicateRows + duplicates,
  });
  persistLocalStore(store);
  return { imported, duplicates };
}

export async function updateSettings(partial: Partial<AppSettings>): Promise<AppSettings> {
  const now = new Date().toISOString();
  if (isPostgresConfigured()) {
    await ensurePostgresSchema();
    const pool = getPool();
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

  const store = loadLocalStore();
  store.settings = {
    slaThresholdMinutes: partial.slaThresholdMinutes ?? store.settings.slaThresholdMinutes,
    observationWindowHours: partial.observationWindowHours ?? store.settings.observationWindowHours,
    minSampleForRanking: partial.minSampleForRanking ?? store.settings.minSampleForRanking,
    defaultDateRange: partial.defaultDateRange ?? store.settings.defaultDateRange,
    timezone: 'Asia/Kolkata',
    retentionDays: partial.retentionDays ?? store.settings.retentionDays,
    departments: partial.departments ?? store.settings.departments,
    scoreWeights: partial.scoreWeights ?? store.settings.scoreWeights,
    updatedAt: now,
  };
  persistLocalStore(store);
  return store.settings;
}

export async function saveLeadOverrideWithAudit(
  override: LeadOverride,
  auditEntry: LeadAuditEntry
): Promise<{ override: LeadOverride; audit: LeadAuditEntry }> {
  if (isPostgresConfigured()) {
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

  const store = loadLocalStore();
  const idx = store.leadOverrides.findIndex((o) => o.caseKey === override.caseKey);
  if (idx >= 0) store.leadOverrides[idx] = override;
  else store.leadOverrides.push(override);
  store.leadAuditLog.unshift(auditEntry);
  if (store.leadAuditLog.length > 500) {
    store.leadAuditLog = store.leadAuditLog.slice(0, 500);
  }
  persistLocalStore(store);
  return { override, audit: auditEntry };
}

export async function saveAgentMapping(
  rawName: string,
  canonicalAgent: string
): Promise<void> {
  const now = new Date().toISOString();
  const trimmed = rawName.trim();
  const lower = trimmed.toLowerCase();

  if (isPostgresConfigured()) {
    await ensurePostgresSchema();
    const pool = getPool();
    const client = await pool.connect();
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
      return;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  const store = loadLocalStore();
  const idx = store.agentMappings.findIndex((m) => m.rawName.toLowerCase() === lower);
  if (idx >= 0) {
    store.agentMappings[idx] = { rawName: trimmed, canonicalAgent, createdAt: now };
  } else {
    store.agentMappings.unshift({ rawName: trimmed, canonicalAgent, createdAt: now });
  }
  for (const r of store.callRecords) {
    if (
      r.agentRaw.trim().toLowerCase() === lower ||
      r.leadOwnerRaw.trim().toLowerCase() === lower
    ) {
      r.agentCanonical = canonicalAgent;
      r.isUnmappedAgent = false;
    }
  }
  persistLocalStore(store);
}

export async function clearAllData(): Promise<void> {
  if (isPostgresConfigured()) {
    await ensurePostgresSchema();
    const pool = getPool();
    await pool.query(
      'TRUNCATE missed_call_events, callback_attempts, missed_call_cases, call_records, import_batches, lead_notes, audit_logs, agent_aliases RESTART IDENTITY CASCADE'
    );
    return;
  }

  const store = loadLocalStore();
  store.callRecords = [];
  store.importBatches = [];
  store.leadOverrides = [];
  store.leadAuditLog = [];
  store.agentMappings = [];
  persistLocalStore(store);
}

export async function findBatchByFingerprint(fingerprint: string): Promise<ImportBatch | null> {
  if (!fingerprint) return null;
  if (isPostgresConfigured()) {
    await ensurePostgresSchema();
    const pool = getPool();
    const res = await pool.query(
      'SELECT * FROM import_batches WHERE file_fingerprint = $1 LIMIT 1',
      [fingerprint]
    );
    if (res.rows.length === 0) return null;
    const b = res.rows[0];
    return {
      id: String(b.id),
      fileName: String(b.file_name),
      fileType: b.file_type,
      format: b.format,
      totalRows: Number(b.total_records),
      validRows: Number(b.valid_records ?? b.successful_records ?? 0),
      importedRows: Number(b.successful_records),
      duplicateRows: Number(b.duplicate_records),
      invalidRows: Number(b.invalid_records ?? 0),
      rejectedRows: Number(b.rejected_records ?? b.invalid_records ?? 0),
      failedRows: Number(b.failed_records),
      status: b.import_status ?? 'completed',
      fileFingerprint: b.file_fingerprint ? String(b.file_fingerprint) : null,
      unmappedAgents: Array.isArray(b.unmapped_agents_json) ? b.unmapped_agents_json : [],
      columnMapping:
        b.column_mapping_json && typeof b.column_mapping_json === 'object' ? b.column_mapping_json : {},
      notes: String(b.notes ?? ''),
      createdAt: new Date(b.imported_at).toISOString(),
    };
  }

  const store = loadLocalStore();
  return store.importBatches.find((b) => b.fileFingerprint === fingerprint) ?? null;
}

export async function getImportBatchesPaginated(
  page: number = 1,
  pageSize: number = 25
): Promise<{ items: ImportBatch[]; total: number; page: number; pageSize: number; totalPages: number }> {
  const safePage = Math.max(1, Math.floor(page));
  const safeSize = Math.max(1, Math.min(100, Math.floor(pageSize)));
  const offset = (safePage - 1) * safeSize;

  if (isPostgresConfigured()) {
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
    const items: ImportBatch[] = rowsRes.rows.map((b) => ({
      id: String(b.id),
      fileName: String(b.file_name),
      fileType: b.file_type,
      format: b.format,
      totalRows: Number(b.total_records),
      validRows: Number(b.valid_records ?? b.successful_records ?? 0),
      importedRows: Number(b.successful_records),
      duplicateRows: Number(b.duplicate_records),
      invalidRows: Number(b.invalid_records ?? 0),
      rejectedRows: Number(b.rejected_records ?? b.invalid_records ?? 0),
      failedRows: Number(b.failed_records),
      status: b.import_status ?? 'completed',
      fileFingerprint: b.file_fingerprint ? String(b.file_fingerprint) : null,
      linkedRecordCount: Number(b.linked_record_count ?? 0),
      unmappedAgents: Array.isArray(b.unmapped_agents_json) ? b.unmapped_agents_json : [],
      columnMapping:
        b.column_mapping_json && typeof b.column_mapping_json === 'object' ? b.column_mapping_json : {},
      notes: String(b.notes ?? ''),
      createdAt: new Date(b.imported_at).toISOString(),
    }));

    return {
      items,
      total,
      page: safePage,
      pageSize: safeSize,
      totalPages: Math.max(1, Math.ceil(total / safeSize)),
    };
  }

  const store = loadLocalStore();
  const countByBatch = new Map<string, number>();
  for (const r of store.callRecords) {
    if (r.importBatchId) {
      countByBatch.set(r.importBatchId, (countByBatch.get(r.importBatchId) ?? 0) + 1);
    }
  }
  const total = store.importBatches.length;
  const items = store.importBatches.slice(offset, offset + safeSize).map((b) => ({
    ...b,
    status: b.status ?? 'completed',
    linkedRecordCount: countByBatch.get(b.id) ?? 0,
  }));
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

  if (isPostgresConfigured()) {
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

      // Transactional delete strictly scoped to this batch ID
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

  const store = loadLocalStore();
  const batchIdx = store.importBatches.findIndex((b) => b.id === trimmed);
  if (batchIdx < 0) return { deleted: false, fileName: null, deletedRecords: 0 };
  const fileName = store.importBatches[batchIdx].fileName;
  const before = store.callRecords.length;
  store.callRecords = store.callRecords.filter((r) => r.importBatchId !== trimmed);
  const deletedRecords = before - store.callRecords.length;
  store.importBatches.splice(batchIdx, 1);
  store.leadAuditLog.unshift({
    id: `AUD-DEL-${Date.now()}`,
    caseKey: trimmed,
    phoneNormalized: '',
    action: 'BATCH_DELETED',
    previousStatus: `${fileName} (${deletedRecords} records)`,
    newStatus: 'deleted',
    previousNotes: null,
    newNotes: null,
    updatedBy: 'Admin',
    createdAt: new Date().toISOString(),
  });
  persistLocalStore(store);
  return { deleted: true, fileName, deletedRecords };
}

export async function getAdminPasswordHash(): Promise<string | null> {
  if (isPostgresConfigured()) {
    await ensurePostgresSchema();
    const pool = getPool();
    const res = await pool.query('SELECT password_hash FROM app_admin_config WHERE id = 1');
    const hash = res.rows[0]?.password_hash;
    return typeof hash === 'string' && hash.trim() ? hash.trim() : null;
  }
  const store = loadLocalStore();
  return store.adminPasswordHash ?? null;
}

export async function setAdminPasswordHash(hash: string): Promise<void> {
  if (isPostgresConfigured()) {
    await ensurePostgresSchema();
    const pool = getPool();
    await pool.query(
      `INSERT INTO app_admin_config (id, password_hash, updated_at)
       VALUES (1, $1, NOW())
       ON CONFLICT (id) DO UPDATE SET
         password_hash = EXCLUDED.password_hash,
         updated_at = NOW()`,
      [hash]
    );
    return;
  }
  const store = loadLocalStore();
  store.adminPasswordHash = hash;
  persistLocalStore(store);
}

// Local helper exported strictly for automated batch-deletion isolation tests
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

