-- Topik/materi per soal (diisi manual atau dari impor Word "Topik: …").
-- Bank soal tetap menentukan mapel + jenjang; topik membedakan bab di dalamnya.
ALTER TABLE questions ADD COLUMN IF NOT EXISTS topic TEXT;
CREATE INDEX IF NOT EXISTS idx_questions_bank_topic ON questions (bank_id, topic);
