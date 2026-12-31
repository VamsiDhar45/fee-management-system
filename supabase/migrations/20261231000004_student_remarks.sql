-- Create student_remarks table to store dated remarks/notes from managers and accountants
CREATE TABLE IF NOT EXISTS student_remarks (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    remark TEXT NOT NULL,
    remark_date DATE NOT NULL DEFAULT CURRENT_DATE,
    created_by UUID REFERENCES profiles(id) DEFAULT auth.uid(),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

ALTER TABLE student_remarks ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow full access for authenticated users" ON student_remarks;
CREATE POLICY "Allow full access for authenticated users"
ON student_remarks FOR ALL TO authenticated
USING (true)
WITH CHECK (true);
