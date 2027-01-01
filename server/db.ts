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

async function ensurePostgresSchema(): Promise<void> {
  if (pgInitialized) return;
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
    const migrationPath = path.resolve(process.cwd(), 'server/migrations/001_initial_schema.sql');
    const sql = fs.readFileSync(migrationPath, 'utf-8');
    await pool.query(sql);

    for (let i = 0; i < APPROVED_AGENTS.length; i++) {
      const name = APPROVED_AGENTS[i];
      await pool.query(
        `INSERT INTO agents (agent_name, department, is_active, sort_order)
         VALUES ($1, $2, TRUE, $3)
         ON CONFLICT (agent_name) DO NOTHING`,
        [name, inferDefaultDepartment(name), i + 1]
      );
    }
    pgInitialized = true;
  } finally {
    if (useSeparatePool) {
      await pool.end();
    }
  }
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
      importedRows: Number(b.successful_records),
      duplicateRows: Number(b.duplicate_records),
      invalidRows: Number(b.invalid_records ?? 0),
      failedRows: Number(b.failed_records),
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
          (id, file_name, file_type, format, total_records, successful_records, duplicate_records, invalid_records, failed_records, import_status, unmapped_agents_json, column_mapping_json, notes, imported_at)
         VALUES ($1,$2,$3,$4,$5,0,0,$6,$7,'processing',$8::jsonb,$9::jsonb,$10,$11)`,
        [
          batch.id,
          batch.fileName,
          batch.fileType,
          batch.format,
          batch.totalRows,
          batch.invalidRows,
          batch.failedRows,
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
        `UPDATE import_batches SET successful_records = $2, duplicate_records = $3, import_status = 'completed' WHERE id = $1`,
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
