-- Enforce case-insensitive uniqueness on student admission_number (ignoring blanks/nulls)
CREATE UNIQUE INDEX IF NOT EXISTS students_admission_number_unique_idx
ON students (LOWER(TRIM(admission_number)))
WHERE admission_number IS NOT NULL AND TRIM(admission_number) <> '';
