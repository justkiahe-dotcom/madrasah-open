-- Buku nilai dan ekspor RDM (Rapor Digital Madrasah).
--
-- Desain nilai akhir:
-- - Nilai akhir DIHITUNG LIVE dari grade_components berstatus 'published'
--   (komponen 'draft' belum ikut dihitung) dan grade_entries-nya, dengan
--   normalisasi score/max_score*100 lalu rata-rata berbobot.
-- - grade_settings menyimpan KKTP, pembulatan, kebijakan nilai kosong,
--   status terbit (published_at) dan kunci (locked_at) per
--   rombel+mapel+semester.
-- - final_grades adalah SNAPSHOT nilai akhir yang dibuat/diperbarui saat
--   diterbitkan (publish), dikunci (lock), remedial, atau deskripsi diisi.
--   Siswa/orang tua hanya membaca snapshot yang published = TRUE, jadi
--   perubahan draf sesudah terbit tidak bocor sebelum diterbitkan ulang.
-- - Semua perubahan nilai tercatat di grade_audit_logs (lama -> baru,
--   pelaku, alasan untuk kunci/buka kunci).
--
-- RDM: format template resmi berubah per semester dan datang dari operator,
-- jadi aplikasi TIDAK mengarang format resmi. Template .xlsx unggahan
-- operator disimpan apa adanya (semua sheet di kolom sheets, sheet terpilih
-- di template_rows) lalu kolomnya dipetakan (rdm_mappings) ke field buku
-- nilai. Ekspor menulis ulang nilai ke baris template yang cocok.
--
-- Migrasi ini idempoten (IF NOT EXISTS) agar aman dijalankan ulang manual.
--
-- Bahasa produk yang jujur: aplikasi ini KOMPATIBEL TEMPLATE RDM (mengisi
-- berkas template Excel yang diunggah operator untuk diunggah manusia ke
-- instalasi RDM madrasah sendiri). Tidak ada API resmi RDM/EMIS dan
-- aplikasi ini tidak menulis database RDM atau mengotomasi login apa pun.

-- Kunci identitas madrasah: NSM 12 digit (npsn 8 digit sudah ada sejak
-- 0001). Keduanya opsional, tetapi bila diisi formatnya ditegakkan.
ALTER TABLE units ADD COLUMN IF NOT EXISTS nsm TEXT;
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'units_nsm_format') THEN
        ALTER TABLE units ADD CONSTRAINT units_nsm_format
            CHECK (nsm IS NULL OR nsm ~ '^[0-9]{12}$');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'units_npsn_format') THEN
        ALTER TABLE units ADD CONSTRAINT units_npsn_format
            CHECK (npsn IS NULL OR npsn ~ '^[0-9]{8}$');
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS grade_settings (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    institution_id UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
    unit_id UUID NOT NULL REFERENCES units(id) ON DELETE CASCADE,
    class_id UUID NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
    subject_id UUID NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
    semester_id UUID NOT NULL REFERENCES semesters(id) ON DELETE CASCADE,
    teacher_id UUID REFERENCES teachers(id) ON DELETE SET NULL,
    kktp NUMERIC(6, 2) NOT NULL DEFAULT 75 CHECK (kktp >= 0 AND kktp <= 100),
    rounding TEXT NOT NULL DEFAULT 'integer'
        CHECK (rounding IN ('none', 'one_decimal', 'integer')),
    empty_policy TEXT NOT NULL DEFAULT 'ignore'
        CHECK (empty_policy IN ('ignore', 'zero')),
    published_at TIMESTAMPTZ,
    published_by UUID REFERENCES users(id) ON DELETE SET NULL,
    locked_at TIMESTAMPTZ,
    locked_by UUID REFERENCES users(id) ON DELETE SET NULL,
    lock_reason TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (class_id, subject_id, semester_id)
);
CREATE INDEX IF NOT EXISTS idx_grade_settings_unit
    ON grade_settings (unit_id, semester_id);

-- Komponen nilai per rombel+mapel+semester. source 'assignment'/'exam'
-- berarti komponen ini hasil sinkronisasi tugas/CBT (source_id menunjuk
-- assignments.id / exams.id); indeks unik parsial mencegah komponen ganda
-- dari sumber yang sama untuk rombel+mapel+semester yang sama.
CREATE TABLE IF NOT EXISTS grade_components (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    institution_id UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
    unit_id UUID NOT NULL REFERENCES units(id) ON DELETE CASCADE,
    class_id UUID NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
    subject_id UUID NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
    semester_id UUID NOT NULL REFERENCES semesters(id) ON DELETE CASCADE,
    teacher_id UUID REFERENCES teachers(id) ON DELETE SET NULL,
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    name TEXT NOT NULL,
    -- Kurikulum Merdeka: sumatif per Tujuan Pembelajaran (sumatif_tp,
    -- label TP di tp_label, KKTP per komponen di kktp) dan Sumatif Akhir
    -- Semester (sas). kind lama pts/pas tetap untuk kurikulum sebelumnya.
    kind TEXT NOT NULL DEFAULT 'lainnya' CHECK (kind IN (
        'formatif', 'sumatif', 'sumatif_tp', 'sas', 'tugas', 'pts', 'pas',
        'praktik', 'proyek', 'lainnya'
    )),
    tp_label TEXT,
    -- KKTP khusus komponen ini; NULL = memakai grade_settings.kktp mapel.
    kktp NUMERIC(6, 2) CHECK (kktp IS NULL OR (kktp >= 0 AND kktp <= 100)),
    weight NUMERIC(8, 2) NOT NULL DEFAULT 1 CHECK (weight > 0),
    max_score NUMERIC(8, 2) NOT NULL DEFAULT 100 CHECK (max_score > 0),
    source TEXT NOT NULL DEFAULT 'manual'
        CHECK (source IN ('manual', 'assignment', 'exam')),
    source_id UUID,
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK ((source = 'manual' AND source_id IS NULL)
        OR (source <> 'manual' AND source_id IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_grade_components_source_unique
    ON grade_components (class_id, subject_id, semester_id, source, source_id)
    WHERE source <> 'manual';
CREATE INDEX IF NOT EXISTS idx_grade_components_scope
    ON grade_components (class_id, subject_id, semester_id, status);

-- Nilai per siswa per komponen. score NULL = belum ada nilai.
-- is_override TRUE = nilai komponen sumber (tugas/CBT) diubah manual oleh
-- guru; sinkronisasi berikutnya TIDAK menimpanya dan mencatat lewatan itu.
-- source_score adalah nilai terakhir dari sumber, untuk perbandingan.
CREATE TABLE IF NOT EXISTS grade_entries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    component_id UUID NOT NULL REFERENCES grade_components(id) ON DELETE CASCADE,
    student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    score NUMERIC(8, 2) CHECK (score IS NULL OR score >= 0),
    note TEXT,
    entered_by UUID REFERENCES users(id) ON DELETE SET NULL,
    is_override BOOLEAN NOT NULL DEFAULT FALSE,
    source_score NUMERIC(8, 2),
    source_synced_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (component_id, student_id)
);
CREATE INDEX IF NOT EXISTS idx_grade_entries_student
    ON grade_entries (student_id);

-- Snapshot nilai akhir per siswa. final_after_remedial dihitung server:
-- max(final_score, min(remedial_score, kktp)) — remedial tidak menurunkan
-- nilai dan hasil akhirnya paling tinggi KKTP.
CREATE TABLE IF NOT EXISTS final_grades (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    institution_id UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
    unit_id UUID NOT NULL REFERENCES units(id) ON DELETE CASCADE,
    class_id UUID NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
    subject_id UUID NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
    semester_id UUID NOT NULL REFERENCES semesters(id) ON DELETE CASCADE,
    student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    final_score NUMERIC(6, 2),
    predicate TEXT CHECK (predicate IS NULL OR predicate IN ('A', 'B', 'C', 'D', 'E')),
    description TEXT,
    remedial_score NUMERIC(6, 2)
        CHECK (remedial_score IS NULL OR (remedial_score >= 0 AND remedial_score <= 100)),
    final_after_remedial NUMERIC(6, 2),
    below_kktp BOOLEAN NOT NULL DEFAULT FALSE,
    incomplete BOOLEAN NOT NULL DEFAULT TRUE,
    published BOOLEAN NOT NULL DEFAULT FALSE,
    locked_at TIMESTAMPTZ,
    locked_by UUID REFERENCES users(id) ON DELETE SET NULL,
    computed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (class_id, subject_id, semester_id, student_id)
);
CREATE INDEX IF NOT EXISTS idx_final_grades_student
    ON final_grades (student_id, semester_id, published);
CREATE INDEX IF NOT EXISTS idx_final_grades_scope
    ON final_grades (class_id, subject_id, semester_id);

-- Audit khusus buku nilai: siapa mengubah apa, nilai lama -> baru, alasan.
CREATE TABLE IF NOT EXISTS grade_audit_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    institution_id UUID REFERENCES institutions(id) ON DELETE SET NULL,
    unit_id UUID REFERENCES units(id) ON DELETE SET NULL,
    actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    action TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id TEXT,
    class_id UUID REFERENCES classes(id) ON DELETE SET NULL,
    subject_id UUID REFERENCES subjects(id) ON DELETE SET NULL,
    semester_id UUID REFERENCES semesters(id) ON DELETE SET NULL,
    student_id UUID REFERENCES students(id) ON DELETE SET NULL,
    old_data JSONB,
    new_data JSONB,
    reason TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_grade_audit_scope
    ON grade_audit_logs (class_id, subject_id, semester_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_grade_audit_actor
    ON grade_audit_logs (actor_user_id, created_at DESC);

-- Template RDM unggahan operator. sheets = semua sheet berkas asli
-- ([{name, rows}]) agar sheet lain ikut terbawa saat ekspor; template_rows
-- = baris sheet terpilih (sheet_name), headers = baris header_row (1-based).
-- Berkas aslinya juga disimpan lewat tabel files (file_id) bila diunggah
-- sebagai berkas; seed contoh hanya menyimpan barisnya (is_example TRUE,
-- jelas fiktif, bukan format resmi).
CREATE TABLE IF NOT EXISTS rdm_templates (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    institution_id UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
    unit_id UUID NOT NULL REFERENCES units(id) ON DELETE CASCADE,
    semester_id UUID NOT NULL REFERENCES semesters(id) ON DELETE CASCADE,
    subject_id UUID REFERENCES subjects(id) ON DELETE SET NULL,
    name TEXT NOT NULL,
    sheet_name TEXT NOT NULL,
    header_row INTEGER NOT NULL DEFAULT 1 CHECK (header_row >= 1),
    headers JSONB NOT NULL DEFAULT '[]'::jsonb,
    template_rows JSONB NOT NULL DEFAULT '[]'::jsonb,
    sheets JSONB NOT NULL DEFAULT '[]'::jsonb,
    file_id UUID REFERENCES files(id) ON DELETE SET NULL,
    original_filename TEXT,
    is_example BOOLEAN NOT NULL DEFAULT FALSE,
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_rdm_templates_scope
    ON rdm_templates (unit_id, semester_id, subject_id);

-- Pemetaan kolom template -> field buku nilai, disimpan per
-- unit+semester+mapel (subject_id NULL = berlaku umum unit itu) agar
-- semester berikutnya tinggal pakai. mapping bentuknya:
-- {"columns":[{"index":0,"header":"NISN","field":"nisn"}, ...]}
-- field: nisn|nis|nama|rombel|nilai_akhir|predikat|deskripsi|
--        component:<grade_components.id>|constant|empty|keep
-- match_field: kunci mencocokkan baris template ke siswa (nisn|nis|nama).
CREATE TABLE IF NOT EXISTS rdm_mappings (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    institution_id UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
    unit_id UUID NOT NULL REFERENCES units(id) ON DELETE CASCADE,
    semester_id UUID NOT NULL REFERENCES semesters(id) ON DELETE CASCADE,
    subject_id UUID REFERENCES subjects(id) ON DELETE CASCADE,
    template_id UUID NOT NULL REFERENCES rdm_templates(id) ON DELETE CASCADE,
    match_field TEXT NOT NULL DEFAULT 'nisn'
        CHECK (match_field IN ('nisn', 'nis', 'nama')),
    mapping JSONB NOT NULL DEFAULT '{"columns":[]}'::jsonb,
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_rdm_mappings_subject_unique
    ON rdm_mappings (unit_id, semester_id, subject_id)
    WHERE subject_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_rdm_mappings_general_unique
    ON rdm_mappings (unit_id, semester_id)
    WHERE subject_id IS NULL;

-- Antrean ekspor RDM: setiap berkas hasil ekspor tercatat agar alur
-- guru -> operator jelas: siapa mengekspor kapan, untuk rombel/mapel apa,
-- dan apakah operator sudah mengunggahnya ke instalasi RDM madrasah.
-- Status diubah manusia (operator/admin atau guru pengekspor); aplikasi
-- tidak mengunggah apa pun ke RDM/EMIS.
CREATE TABLE IF NOT EXISTS rdm_exports (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    institution_id UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
    unit_id UUID NOT NULL REFERENCES units(id) ON DELETE CASCADE,
    class_id UUID REFERENCES classes(id) ON DELETE SET NULL,
    subject_id UUID REFERENCES subjects(id) ON DELETE SET NULL,
    semester_id UUID REFERENCES semesters(id) ON DELETE SET NULL,
    template_id UUID REFERENCES rdm_templates(id) ON DELETE SET NULL,
    mapping_id UUID REFERENCES rdm_mappings(id) ON DELETE SET NULL,
    kind TEXT NOT NULL DEFAULT 'template' CHECK (kind IN ('template', 'default')),
    filename TEXT NOT NULL,
    file_id UUID REFERENCES files(id) ON DELETE SET NULL,
    row_count INTEGER NOT NULL DEFAULT 0 CHECK (row_count >= 0),
    status TEXT NOT NULL DEFAULT 'belum_diunggah'
        CHECK (status IN ('belum_diunggah', 'sudah_diunggah')),
    note TEXT,
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    marked_by UUID REFERENCES users(id) ON DELETE SET NULL,
    marked_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_rdm_exports_scope
    ON rdm_exports (unit_id, semester_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_rdm_exports_creator
    ON rdm_exports (created_by, created_at DESC);
