-- Add concession / discount tracking to fee_structures
ALTER TABLE fee_structures ADD COLUMN IF NOT EXISTS discount_amount DECIMAL(12, 2) NOT NULL DEFAULT 0;
ALTER TABLE fee_structures ADD COLUMN IF NOT EXISTS discount_reason TEXT;
