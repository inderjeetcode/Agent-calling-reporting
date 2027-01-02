-- PulseLine MIS - Neon Serverless PostgreSQL Schema Migration 002
-- Strictly additive migration: preserves all existing call_records and import_batches.
-- Adds file fingerprinting, batch-level validation counts, performance indexes,
-- and optional first-run admin credential storage when ADMIN_API_SECRET is not set.

ALTER TABLE import_batches
  ADD COLUMN IF NOT EXISTS file_fingerprint TEXT,
  ADD COLUMN IF NOT EXISTS valid_records INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS rejected_records INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE UNIQUE INDEX IF NOT EXISTS idx_import_batches_file_fingerprint
  ON import_batches (file_fingerprint)
  WHERE file_fingerprint IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_import_batches_imported_at
  ON import_batches (imported_at DESC);

CREATE INDEX IF NOT EXISTS idx_call_records_batch_id
  ON call_records (import_batch_id);

CREATE TABLE IF NOT EXISTS app_admin_config (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  password_hash TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO app_admin_config (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
