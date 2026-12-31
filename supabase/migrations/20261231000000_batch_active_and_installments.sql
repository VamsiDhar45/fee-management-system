-- Add is_active (if not already present) and installment template columns to batches
ALTER TABLE batches ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE batches ADD COLUMN IF NOT EXISTS installment_count INTEGER NOT NULL DEFAULT 1;
ALTER TABLE batches ADD COLUMN IF NOT EXISTS installment_due_dates JSONB NOT NULL DEFAULT '[]'::jsonb;
