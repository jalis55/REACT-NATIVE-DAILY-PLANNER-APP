-- Migration 002: Add soft delete column to tasks table
-- This enables offline-safe sync: deletes are marked is_deleted=true
-- instead of hard-deleted, so the sync engine can propagate them.
-- Idempotent: safe to run on projects that already have the column (e.g. from 001).

ALTER TABLE tasks ADD COLUMN IF NOT EXISTS is_deleted BOOLEAN NOT NULL DEFAULT false;

-- Index to speed up pull queries (owner + updated_at ordering).
CREATE INDEX IF NOT EXISTS idx_tasks_owner_updated_at ON tasks(owner_id, updated_at);
