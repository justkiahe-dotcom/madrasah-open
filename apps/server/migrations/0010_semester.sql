-- Pilihan semester selain semester aktif.
-- is_unlocked: admin membuka kunci semester lampau agar data semester itu
-- boleh diubah lagi; tanpa itu semester non-aktif hanya bisa dilihat.
-- Idempoten: aman dijalankan ulang manual.

ALTER TABLE semesters
    ADD COLUMN IF NOT EXISTS is_unlocked BOOLEAN NOT NULL DEFAULT FALSE;

-- Bila kolom sempat ada dalam keadaan nullable (mis. dibuat manual),
-- rapikan ke bentuk baku tanpa mengubah nilai yang sudah terisi.
UPDATE semesters SET is_unlocked = FALSE WHERE is_unlocked IS NULL;
ALTER TABLE semesters ALTER COLUMN is_unlocked SET DEFAULT FALSE;
ALTER TABLE semesters ALTER COLUMN is_unlocked SET NOT NULL;

-- Daftar semester per lembaga diurutkan dari tahun ajaran terbaru.
CREATE INDEX IF NOT EXISTS idx_academic_years_institution_starts
    ON academic_years (institution_id, starts_on DESC);
CREATE INDEX IF NOT EXISTS idx_semesters_year_starts
    ON semesters (academic_year_id, starts_on);

-- Filter daftar per semester terpilih (jadwal per semester, rombel per
-- tahun ajaran semester itu, promosi rombel antar-tahun ajaran).
CREATE INDEX IF NOT EXISTS idx_schedule_slots_semester
    ON schedule_slots (semester_id, class_id);
CREATE INDEX IF NOT EXISTS idx_classes_academic_year
    ON classes (academic_year_id, unit_id, grade_level);
CREATE INDEX IF NOT EXISTS idx_class_students_class_status
    ON class_students (class_id, status);
