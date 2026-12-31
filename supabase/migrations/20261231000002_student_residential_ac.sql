-- Add residential and AC preference columns to students
ALTER TABLE students ADD COLUMN IF NOT EXISTS is_residential BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE students ADD COLUMN IF NOT EXISTS is_ac BOOLEAN;
