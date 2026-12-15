-- Materi, tugas, bank soal, dan CBT (ujian komputer).
--
-- Berkas unggahan TIDAK disimpan di database dan TIDAK disajikan sebagai
-- folder statis publik: tabel files hanya menyimpan metadata, isi berkas ada
-- di DATA_DIR/uploads dengan nama simpan acak, dan unduhan selalu lewat
-- endpoint terautorisasi yang memeriksa hak atas materi/tugas/soal terkait.
--
-- Soal ujian disalin (snapshot) ke exam_questions saat ujian disusun, jadi
-- mengubah bank soal tidak pernah mengubah ujian yang sudah berjalan, dan
-- soal yang sudah dipakai ujian terkunci dari ubah/hapus (ditegakkan server).
--
-- Migrasi ini idempoten (IF NOT EXISTS) agar aman dijalankan ulang manual.

CREATE TABLE IF NOT EXISTS files (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    institution_id UUID REFERENCES institutions(id) ON DELETE SET NULL,
    unit_id UUID REFERENCES units(id) ON DELETE SET NULL,
    owner_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    original_name TEXT NOT NULL,
    stored_name TEXT NOT NULL UNIQUE,
    -- Path relatif terhadap DATA_DIR, mis. uploads/2026/12/<acak>.pdf
    relative_path TEXT NOT NULL UNIQUE,
    mime_type TEXT NOT NULL,
    size_bytes BIGINT NOT NULL CHECK (size_bytes > 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_files_owner ON files (owner_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_files_unit ON files (unit_id, created_at DESC);

-- Materi per mapel. class_id terisi = satu rombel; class_id NULL +
-- grade_level terisi = semua rombel tingkat itu di unit; keduanya NULL =
-- seluruh unit. kind: file (file_id), link (url), atau text (body).
CREATE TABLE IF NOT EXISTS materials (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    institution_id UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
    unit_id UUID NOT NULL REFERENCES units(id) ON DELETE CASCADE,
    subject_id UUID NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
    class_id UUID REFERENCES classes(id) ON DELETE CASCADE,
    grade_level INTEGER CHECK (grade_level IS NULL OR grade_level BETWEEN 1 AND 12),
    teacher_id UUID REFERENCES teachers(id) ON DELETE SET NULL,
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    title TEXT NOT NULL,
    description TEXT,
    kind TEXT NOT NULL CHECK (kind IN ('file', 'link', 'text')),
    file_id UUID REFERENCES files(id) ON DELETE SET NULL,
    url TEXT,
    body TEXT,
    status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('draft', 'published')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK ((kind = 'file' AND file_id IS NOT NULL)
        OR (kind = 'link' AND url IS NOT NULL AND url <> '')
        OR (kind = 'text' AND body IS NOT NULL AND body <> ''))
);
CREATE INDEX IF NOT EXISTS idx_materials_unit_subject
    ON materials (unit_id, subject_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_materials_class ON materials (class_id, status);
CREATE INDEX IF NOT EXISTS idx_materials_teacher ON materials (teacher_id, created_at DESC);

-- Tugas per rombel + mapel. Pengumpulan dan nilai menempel di submissions;
-- score/max_score disimpan apa adanya agar siap mengalir ke buku nilai.
CREATE TABLE IF NOT EXISTS assignments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    institution_id UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
    unit_id UUID NOT NULL REFERENCES units(id) ON DELETE CASCADE,
    subject_id UUID NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
    class_id UUID NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
    teacher_id UUID REFERENCES teachers(id) ON DELETE SET NULL,
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    title TEXT NOT NULL,
    instructions TEXT,
    attachment_file_id UUID REFERENCES files(id) ON DELETE SET NULL,
    due_at TIMESTAMPTZ NOT NULL,
    allow_late BOOLEAN NOT NULL DEFAULT TRUE,
    max_score NUMERIC(8, 2) NOT NULL DEFAULT 100 CHECK (max_score > 0),
    status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('draft', 'published')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_assignments_class
    ON assignments (class_id, status, due_at);
CREATE INDEX IF NOT EXISTS idx_assignments_unit_subject
    ON assignments (unit_id, subject_id, due_at);
CREATE INDEX IF NOT EXISTS idx_assignments_teacher ON assignments (teacher_id, due_at DESC);

-- Satu pengumpulan per siswa per tugas; revisi memperbarui baris yang sama.
-- submitted_by_role menandai pengumpulan dibantu orang tua (MI).
CREATE TABLE IF NOT EXISTS submissions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    assignment_id UUID NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
    student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    submitted_by UUID REFERENCES users(id) ON DELETE SET NULL,
    submitted_by_role TEXT NOT NULL DEFAULT 'student'
        CHECK (submitted_by_role IN ('student', 'guardian')),
    text TEXT,
    file_id UUID REFERENCES files(id) ON DELETE SET NULL,
    submitted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    is_late BOOLEAN NOT NULL DEFAULT FALSE,
    score NUMERIC(8, 2) CHECK (score IS NULL OR score >= 0),
    feedback TEXT,
    graded_by UUID REFERENCES users(id) ON DELETE SET NULL,
    graded_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (assignment_id, student_id),
    CHECK ((text IS NOT NULL AND text <> '') OR file_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_submissions_assignment ON submissions (assignment_id, submitted_at);
CREATE INDEX IF NOT EXISTS idx_submissions_student ON submissions (student_id, submitted_at DESC);

-- Bank soal per mapel + jenjang. visibility 'private' = milik guru pemilik;
-- 'unit' = bersama satu unit (guru unit itu boleh membaca/memakai, yang
-- mengubah tetap pemilik/admin). unit_id NULL hanya untuk bank pribadi
-- lintas unit milik guru (mis. guru Bahasa Arab MTs+MA).
CREATE TABLE IF NOT EXISTS question_banks (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    institution_id UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
    unit_id UUID REFERENCES units(id) ON DELETE CASCADE,
    subject_id UUID NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
    level TEXT NOT NULL CHECK (level IN ('MI', 'MTs', 'MA')),
    name TEXT NOT NULL,
    description TEXT,
    visibility TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'unit')),
    owner_teacher_id UUID REFERENCES teachers(id) ON DELETE SET NULL,
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (visibility = 'private' OR unit_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_question_banks_subject
    ON question_banks (subject_id, level, visibility);
CREATE INDEX IF NOT EXISTS idx_question_banks_unit ON question_banks (unit_id, subject_id);
CREATE INDEX IF NOT EXISTS idx_question_banks_owner ON question_banks (owner_teacher_id);

-- options dan correct_answer JSONB terstruktur, bentuknya divalidasi server
-- per tipe soal (lihat docs/api-pembelajaran.md). stem disimpan apa adanya,
-- termasuk teks Arab RTL dan harakat.
CREATE TABLE IF NOT EXISTS questions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    bank_id UUID NOT NULL REFERENCES question_banks(id) ON DELETE CASCADE,
    type TEXT NOT NULL CHECK (type IN (
        'multiple_choice', 'multiple_response', 'true_false',
        'matching', 'short_answer', 'essay'
    )),
    stem TEXT NOT NULL,
    options JSONB NOT NULL DEFAULT '[]'::jsonb,
    correct_answer JSONB,
    explanation TEXT,
    difficulty TEXT NOT NULL DEFAULT 'sedang'
        CHECK (difficulty IN ('mudah', 'sedang', 'sulit')),
    points NUMERIC(8, 2) NOT NULL DEFAULT 1 CHECK (points > 0),
    image_file_id UUID REFERENCES files(id) ON DELETE SET NULL,
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_questions_bank ON questions (bank_id, type, difficulty);

-- Ujian CBT. token dibuat saat diterbitkan; show_result mengatur kapan siswa
-- boleh melihat nilai + kunci: immediate (setelah kumpul), after_close
-- (setelah ujian ditutup/jendela berakhir), never (tidak ditampilkan).
CREATE TABLE IF NOT EXISTS exams (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    institution_id UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
    unit_id UUID NOT NULL REFERENCES units(id) ON DELETE CASCADE,
    subject_id UUID NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
    teacher_id UUID REFERENCES teachers(id) ON DELETE SET NULL,
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    title TEXT NOT NULL,
    description TEXT,
    status TEXT NOT NULL DEFAULT 'draft'
        CHECK (status IN ('draft', 'published', 'closed')),
    starts_at TIMESTAMPTZ NOT NULL,
    ends_at TIMESTAMPTZ NOT NULL,
    duration_minutes INTEGER NOT NULL DEFAULT 60
        CHECK (duration_minutes BETWEEN 1 AND 600),
    token TEXT,
    shuffle_questions BOOLEAN NOT NULL DEFAULT TRUE,
    shuffle_options BOOLEAN NOT NULL DEFAULT TRUE,
    show_result TEXT NOT NULL DEFAULT 'after_close'
        CHECK (show_result IN ('immediate', 'after_close', 'never')),
    published_at TIMESTAMPTZ,
    closed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (ends_at > starts_at)
);
CREATE INDEX IF NOT EXISTS idx_exams_unit ON exams (unit_id, status, starts_at);
CREATE INDEX IF NOT EXISTS idx_exams_teacher ON exams (teacher_id, starts_at DESC);
CREATE INDEX IF NOT EXISTS idx_exams_subject ON exams (subject_id, status);

-- Ujian bisa untuk beberapa rombel sekaligus (mis. PTS satu tingkat).
CREATE TABLE IF NOT EXISTS exam_classes (
    exam_id UUID NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
    class_id UUID NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
    PRIMARY KEY (exam_id, class_id)
);
CREATE INDEX IF NOT EXISTS idx_exam_classes_class ON exam_classes (class_id);

-- Snapshot soal ujian: salinan penuh dari bank saat disusun. question_id
-- hanya penanda asal (untuk kunci ubah/hapus soal bank); isi yang dinilai
-- selalu dari snapshot ini.
CREATE TABLE IF NOT EXISTS exam_questions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    exam_id UUID NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
    question_id UUID REFERENCES questions(id) ON DELETE SET NULL,
    position INTEGER NOT NULL CHECK (position >= 1),
    type TEXT NOT NULL CHECK (type IN (
        'multiple_choice', 'multiple_response', 'true_false',
        'matching', 'short_answer', 'essay'
    )),
    stem TEXT NOT NULL,
    options JSONB NOT NULL DEFAULT '[]'::jsonb,
    correct_answer JSONB,
    explanation TEXT,
    points NUMERIC(8, 2) NOT NULL DEFAULT 1 CHECK (points > 0),
    image_file_id UUID REFERENCES files(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (exam_id, position)
);
CREATE INDEX IF NOT EXISTS idx_exam_questions_exam ON exam_questions (exam_id, position);
CREATE INDEX IF NOT EXISTS idx_exam_questions_question ON exam_questions (question_id);

-- Satu sesi per siswa per ujian (satu kali kesempatan; guru bisa mereset).
-- question_order/option_orders adalah urutan acak deterministik per sesi
-- yang dibekukan saat sesi dibuat, jadi refresh/putus tidak mengacak ulang.
CREATE TABLE IF NOT EXISTS exam_sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    exam_id UUID NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
    student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'in_progress'
        CHECK (status IN ('in_progress', 'submitted', 'expired')),
    started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    deadline_at TIMESTAMPTZ NOT NULL,
    submitted_at TIMESTAMPTZ,
    question_order JSONB NOT NULL DEFAULT '[]'::jsonb,
    option_orders JSONB NOT NULL DEFAULT '{}'::jsonb,
    score_points NUMERIC(10, 2),
    max_points NUMERIC(10, 2),
    score_percent NUMERIC(6, 2),
    needs_manual_grading BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (exam_id, student_id)
);
CREATE INDEX IF NOT EXISTS idx_exam_sessions_exam ON exam_sessions (exam_id, status);
CREATE INDEX IF NOT EXISTS idx_exam_sessions_student ON exam_sessions (student_id, started_at DESC);

-- Jawaban per soal snapshot; autosave memperbarui baris yang sama.
-- score NULL = belum dinilai (essay menunggu guru); is_correct hanya untuk
-- jawaban yang benar penuh.
CREATE TABLE IF NOT EXISTS exam_answers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    session_id UUID NOT NULL REFERENCES exam_sessions(id) ON DELETE CASCADE,
    exam_question_id UUID NOT NULL REFERENCES exam_questions(id) ON DELETE CASCADE,
    answer JSONB,
    score NUMERIC(8, 2) CHECK (score IS NULL OR score >= 0),
    is_correct BOOLEAN,
    feedback TEXT,
    graded_by UUID REFERENCES users(id) ON DELETE SET NULL,
    graded_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (session_id, exam_question_id)
);
CREATE INDEX IF NOT EXISTS idx_exam_answers_session ON exam_answers (session_id);
CREATE INDEX IF NOT EXISTS idx_exam_answers_question ON exam_answers (exam_question_id);

-- Catatan anti-cheat realistis dari klien: keluar tab/aplikasi, blur, dll.
-- Ini catatan untuk guru, bukan bukti kecurangan yang pasti.
CREATE TABLE IF NOT EXISTS exam_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    session_id UUID NOT NULL REFERENCES exam_sessions(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN (
        'blur', 'focus', 'visibility_hidden', 'visibility_visible',
        'fullscreen_exit', 'copy', 'paste', 'other'
    )),
    detail TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_exam_events_session ON exam_events (session_id, created_at);
