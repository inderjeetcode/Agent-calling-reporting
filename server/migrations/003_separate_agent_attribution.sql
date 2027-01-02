-- PulseLine MIS - Neon Serverless PostgreSQL Schema Migration 003
-- Strictly additive migration: preserves all existing call_records, import_batches, and historical records.
-- Adds separate attribution columns on missed_call_cases so Missed Call Agent,
-- inbound Receiving Agent, and outbound Callback/Recovery Agent are stored independently.

ALTER TABLE missed_call_cases
  ADD COLUMN IF NOT EXISTS missed_call_agent TEXT,
  ADD COLUMN IF NOT EXISTS receiving_agent TEXT,
  ADD COLUMN IF NOT EXISTS receiving_call_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS recovery_agent TEXT,
  ADD COLUMN IF NOT EXISTS recovery_call_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS recovery_channel TEXT CHECK (recovery_channel IS NULL OR recovery_channel IN ('inbound_received', 'outbound_callback'));
