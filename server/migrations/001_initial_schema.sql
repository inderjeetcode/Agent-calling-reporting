-- PulseLine MIS - Neon Serverless PostgreSQL Schema Migration 001
-- MaxPetZ Hospitals Pvt. Ltd.
-- Compatible with Neon Serverless PostgreSQL.
-- Execute via `psql "$DATABASE_URL" -f server/migrations/001_initial_schema.sql`

CREATE TABLE IF NOT EXISTS settings (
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
);

INSERT INTO settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- 1. agents (Fixed 21 approved agents)
CREATE TABLE IF NOT EXISTS agents (
  id SERIAL PRIMARY KEY,
  agent_name TEXT UNIQUE NOT NULL,
  department TEXT NOT NULL DEFAULT 'General',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. agent_aliases (Manual mapping from raw MyOperator names to approved agents)
CREATE TABLE IF NOT EXISTS agent_aliases (
  id SERIAL PRIMARY KEY,
  agent_id INTEGER NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  raw_agent_name TEXT UNIQUE NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. import_batches (Audit log for every CSV/XLSX upload)
CREATE TABLE IF NOT EXISTS import_batches (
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
);

-- 4. call_records (Immutable raw MyOperator call log; UID deduplicated)
CREATE TABLE IF NOT EXISTS call_records (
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
);

CREATE INDEX IF NOT EXISTS idx_call_records_uid ON call_records (uid);
CREATE INDEX IF NOT EXISTS idx_call_records_phone ON call_records (phone_number);
CREATE INDEX IF NOT EXISTS idx_call_records_norm_phone ON call_records (normalized_phone_number, timestamp ASC);
CREATE INDEX IF NOT EXISTS idx_call_records_timestamp ON call_records (timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_call_records_agent_id ON call_records (agent_id, timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_call_records_status ON call_records (status);
CREATE INDEX IF NOT EXISTS idx_call_records_department ON call_records (department);

-- 5. missed_call_cases (Materialized unique missed-call cases: normalized_phone + lead_owner)
CREATE TABLE IF NOT EXISTS missed_call_cases (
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
);

CREATE INDEX IF NOT EXISTS idx_mcc_norm_phone ON missed_call_cases (phone_number_normalized);
CREATE INDEX IF NOT EXISTS idx_mcc_lead_owner ON missed_call_cases (lead_owner_id);
CREATE INDEX IF NOT EXISTS idx_mcc_first_missed ON missed_call_cases (first_missed_at DESC);
CREATE INDEX IF NOT EXISTS idx_mcc_classification ON missed_call_cases (classification);

-- 6. missed_call_events (Every individual raw missed-call event mapped to a case)
CREATE TABLE IF NOT EXISTS missed_call_events (
  id BIGSERIAL PRIMARY KEY,
  case_id BIGINT NOT NULL REFERENCES missed_call_cases(id) ON DELETE CASCADE,
  call_record_id BIGINT NOT NULL REFERENCES call_records(id) ON DELETE CASCADE,
  missed_at TIMESTAMPTZ NOT NULL,
  UNIQUE (case_id, call_record_id)
);

-- 7. callback_attempts (Every outbound callback attempt mapped to a case)
CREATE TABLE IF NOT EXISTS callback_attempts (
  id BIGSERIAL PRIMARY KEY,
  case_id BIGINT NOT NULL REFERENCES missed_call_cases(id) ON DELETE CASCADE,
  call_record_id BIGINT NOT NULL REFERENCES call_records(id) ON DELETE CASCADE,
  callback_at TIMESTAMPTZ NOT NULL,
  callback_status TEXT NOT NULL,
  callback_agent_id INTEGER REFERENCES agents(id) ON DELETE SET NULL,
  duration_seconds INTEGER NOT NULL DEFAULT 0,
  UNIQUE (case_id, call_record_id)
);

-- 8. lead_notes (Internal follow-up notes & manual status overrides — never mutates raw records)
CREATE TABLE IF NOT EXISTS lead_notes (
  id TEXT PRIMARY KEY,
  case_key TEXT NOT NULL,
  follow_up_status TEXT NOT NULL DEFAULT 'Open' CHECK (follow_up_status IN ('Open', 'In Progress', 'Contacted', 'Resolved', 'Escalated', 'Closed')),
  note TEXT NOT NULL DEFAULT '',
  updated_by TEXT NOT NULL DEFAULT 'MIS Operator',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_lead_notes_case_key ON lead_notes (case_key, created_at DESC);

-- 9. audit_logs (Immutable trail of manual updates & configuration changes)
CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  action_type TEXT NOT NULL,
  record_id TEXT NOT NULL,
  phone_normalized TEXT DEFAULT '',
  previous_value TEXT,
  new_value TEXT,
  updated_by TEXT NOT NULL DEFAULT 'MIS Operator',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs (created_at DESC);
