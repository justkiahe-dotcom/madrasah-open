-- Program Ramadhan: agenda pesantren kilat/kegiatan Ramadhan per unit,
-- absensi kegiatan, kelompok tadarus + capaian, dan jurnal mutaba'ah
-- harian siswa dengan verifikasi pekanan orang tua/guru.
--
-- Prinsip yang ditegakkan skema ini:
-- - Satu program per unit per tahun ajaran per tahun Hijriah. Tanggal
--   Masehi diisi admin (penetapan awal Ramadhan mengikuti keputusan
--   pemerintah/madrasah); hijri_offset hanya catatan penyesuaian tampilan
--   -2..+2 hari, aplikasi tidak mengarang kalender Hijriah sendiri.
-- - Jalur peserta ('islami' / 'alternatif') adalah pilihan program,
--   BUKAN kolom agama: tidak ada kolom agama di mana pun. Siswa jalur
--   alternatif mengikuti agenda bimbingan rohani & jurnal kebaikan yang
--   setara, tanpa ditandai agamanya.
-- - Status 'berhalangan' (puasa/shalat/absensi) tidak membawa alasan dan
--   tidak ada kolom skor/peringkat: rekap bersifat deskriptif, bukan
--   leaderboard ibadah anak.
-- - Pencatatan zakat/infak SENGAJA belum ada di migrasi ini (fase
--   berikutnya); agenda kepanitiaan zakat/santunan hanya jadwal kegiatan.
--
-- Migrasi ini idempoten (IF NOT EXISTS) agar aman dijalankan ulang manual.

CREATE TABLE IF NOT EXISTS ramadhan_programs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    institution_id UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
    unit_id UUID NOT NULL REFERENCES units(id) ON DELETE CASCADE,
    academic_year_id UUID NOT NULL REFERENCES academic_years(id) ON DELETE CASCADE,
    hijri_year INTEGER NOT NULL CHECK (hijri_year BETWEEN 1300 AND 1600),
    title TEXT NOT NULL,
    start_date DATE NOT NULL,
    end_date DATE NOT NULL,
    -- Penyesuaian tampilan tanggal Hijriah terhadap penetapan resmi.
    hijri_offset SMALLINT NOT NULL DEFAULT 0 CHECK (hijri_offset BETWEEN -2 AND 2),
    status TEXT NOT NULL DEFAULT 'draft'
        CHECK (status IN ('draft', 'active', 'closed')),
    -- Siapa memverifikasi jurnal pekanan: orang tua, guru wali, atau tidak ada.
    verification_mode TEXT NOT NULL DEFAULT 'guardian'
        CHECK (verification_mode IN ('guardian', 'teacher', 'none')),
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (end_date >= start_date),
    UNIQUE (unit_id, academic_year_id, hijri_year)
);
CREATE INDEX IF NOT EXISTS idx_ramadhan_programs_institution
    ON ramadhan_programs (institution_id, status);
CREATE INDEX IF NOT EXISTS idx_ramadhan_programs_unit
    ON ramadhan_programs (unit_id, academic_year_id);
CREATE INDEX IF NOT EXISTS idx_ramadhan_programs_creator
    ON ramadhan_programs (created_by);

-- Fase program, mis. belajar mandiri di rumah, kegiatan di madrasah,
-- libur Idulfitri, masuk kembali. Tanggal fase bebas di dalam/di sekitar
-- rentang program (fase libur/masuk bisa melewati end_date program).
CREATE TABLE IF NOT EXISTS ramadhan_phases (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    program_id UUID NOT NULL REFERENCES ramadhan_programs(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('mandiri', 'madrasah', 'libur', 'masuk')),
    label TEXT NOT NULL,
    start_date DATE NOT NULL,
    end_date DATE NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (end_date >= start_date)
);
CREATE INDEX IF NOT EXISTS idx_ramadhan_phases_program
    ON ramadhan_phases (program_id, start_date);

-- Peserta program beserta jalurnya. Siswa yang belum terdaftar dianggap
-- jalur islami oleh API (peserta otomatis saat templat diterapkan).
CREATE TABLE IF NOT EXISTS ramadhan_participants (
    program_id UUID NOT NULL REFERENCES ramadhan_programs(id) ON DELETE CASCADE,
    student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    track TEXT NOT NULL DEFAULT 'islami'
        CHECK (track IN ('islami', 'alternatif')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (program_id, student_id)
);
CREATE INDEX IF NOT EXISTS idx_ramadhan_participants_student
    ON ramadhan_participants (student_id);

-- Agenda kegiatan. class_id NULL = seluruh unit. teacher_id = penanggung
-- jawab (PJ). audience menyaring roster absensi terhadap jalur peserta:
-- 'muslim' hanya jalur islami, 'alternatif' hanya jalur alternatif,
-- 'semua' keduanya.
CREATE TABLE IF NOT EXISTS ramadhan_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    program_id UUID NOT NULL REFERENCES ramadhan_programs(id) ON DELETE CASCADE,
    class_id UUID REFERENCES classes(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN (
        'sanlat', 'tadarus', 'kultum', 'dhuha', 'zuhur', 'hafalan',
        'buka_bersama', 'lomba', 'santunan', 'itikaf', 'kajian',
        'alternatif', 'lainnya'
    )),
    title TEXT NOT NULL,
    event_date DATE NOT NULL,
    start_time TIME,
    end_time TIME,
    location TEXT,
    teacher_id UUID REFERENCES teachers(id) ON DELETE SET NULL,
    speaker_name TEXT,
    theme TEXT,
    description TEXT,
    audience TEXT NOT NULL DEFAULT 'semua'
        CHECK (audience IN ('semua', 'muslim', 'alternatif')),
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (end_time IS NULL OR start_time IS NULL OR end_time > start_time)
);
CREATE INDEX IF NOT EXISTS idx_ramadhan_events_program
    ON ramadhan_events (program_id, event_date, start_time);
CREATE INDEX IF NOT EXISTS idx_ramadhan_events_class
    ON ramadhan_events (class_id, event_date);
CREATE INDEX IF NOT EXISTS idx_ramadhan_events_teacher
    ON ramadhan_events (teacher_id, event_date);

CREATE TABLE IF NOT EXISTS ramadhan_attendance (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    event_id UUID NOT NULL REFERENCES ramadhan_events(id) ON DELETE CASCADE,
    student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    status TEXT NOT NULL
        CHECK (status IN ('hadir', 'izin', 'sakit', 'alpa', 'berhalangan')),
    note TEXT,
    recorded_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (event_id, student_id)
);
CREATE INDEX IF NOT EXISTS idx_ramadhan_attendance_student
    ON ramadhan_attendance (student_id, event_id);

-- Kelompok tadarus (halaqah) dengan mentor dan target bacaan.
CREATE TABLE IF NOT EXISTS ramadhan_tadarus_groups (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    program_id UUID NOT NULL REFERENCES ramadhan_programs(id) ON DELETE CASCADE,
    class_id UUID REFERENCES classes(id) ON DELETE SET NULL,
    name TEXT NOT NULL,
    mentor_teacher_id UUID REFERENCES teachers(id) ON DELETE SET NULL,
    target_label TEXT,
    target_juz_from INTEGER CHECK (target_juz_from IS NULL OR target_juz_from BETWEEN 1 AND 30),
    target_juz_to INTEGER CHECK (target_juz_to IS NULL OR target_juz_to BETWEEN 1 AND 30),
    target_pages INTEGER CHECK (target_pages IS NULL OR target_pages > 0),
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (target_juz_from IS NULL OR target_juz_to IS NULL
           OR target_juz_to >= target_juz_from)
);
CREATE INDEX IF NOT EXISTS idx_ramadhan_groups_program
    ON ramadhan_tadarus_groups (program_id);
CREATE INDEX IF NOT EXISTS idx_ramadhan_groups_mentor
    ON ramadhan_tadarus_groups (mentor_teacher_id);
CREATE INDEX IF NOT EXISTS idx_ramadhan_groups_class
    ON ramadhan_tadarus_groups (class_id);

CREATE TABLE IF NOT EXISTS ramadhan_tadarus_members (
    group_id UUID NOT NULL REFERENCES ramadhan_tadarus_groups(id) ON DELETE CASCADE,
    student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (group_id, student_id)
);
CREATE INDEX IF NOT EXISTS idx_ramadhan_members_student
    ON ramadhan_tadarus_members (student_id);

-- Capaian bacaan: student_id NULL = capaian kelompok bersama,
-- terisi = capaian perorangan anggota.
CREATE TABLE IF NOT EXISTS ramadhan_tadarus_records (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    group_id UUID NOT NULL REFERENCES ramadhan_tadarus_groups(id) ON DELETE CASCADE,
    student_id UUID REFERENCES students(id) ON DELETE SET NULL,
    record_date DATE NOT NULL,
    juz INTEGER CHECK (juz IS NULL OR juz BETWEEN 1 AND 30),
    page_from INTEGER CHECK (page_from IS NULL OR page_from > 0),
    page_to INTEGER CHECK (page_to IS NULL OR page_to > 0),
    surah TEXT,
    ayat_from INTEGER CHECK (ayat_from IS NULL OR ayat_from > 0),
    ayat_to INTEGER CHECK (ayat_to IS NULL OR ayat_to > 0),
    note TEXT,
    recorded_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (page_from IS NULL OR page_to IS NULL OR page_to >= page_from),
    CHECK (ayat_from IS NULL OR ayat_to IS NULL OR ayat_to >= ayat_from)
);
CREATE INDEX IF NOT EXISTS idx_ramadhan_records_group
    ON ramadhan_tadarus_records (group_id, record_date);
CREATE INDEX IF NOT EXISTS idx_ramadhan_records_student
    ON ramadhan_tadarus_records (student_id, record_date);

-- Jurnal mutaba'ah harian. Satu baris per siswa per hari per program.
-- prayers: {"subuh":"jamaah","dzuhur":"sendiri",...} dengan nilai
-- jamaah/sendiri/berhalangan/tidak; kunci yang tidak ada = belum diisi.
-- 'berhalangan' tidak pernah mewajibkan catatan/alasan.
-- filled_by_role mencatat siapa yang mengisi (siswa sendiri, orang tua
-- membantu anak MI, guru membantu input dari kertas, admin).
-- client_id: kunci idempoten dari antrean offline perangkat (opsional).
CREATE TABLE IF NOT EXISTS ramadhan_journals (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    program_id UUID NOT NULL REFERENCES ramadhan_programs(id) ON DELETE CASCADE,
    student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    journal_date DATE NOT NULL,
    track TEXT NOT NULL DEFAULT 'islami'
        CHECK (track IN ('islami', 'alternatif')),
    fasting TEXT CHECK (fasting IS NULL OR fasting IN (
        'penuh', 'setengah', 'berhalangan', 'tidak')),
    prayers JSONB NOT NULL DEFAULT '{}'::jsonb,
    tarawih TEXT CHECK (tarawih IS NULL OR tarawih IN (
        'jamaah', 'sendiri', 'berhalangan', 'tidak')),
    tarawih_rakaat INTEGER CHECK (tarawih_rakaat IS NULL
        OR tarawih_rakaat BETWEEN 0 AND 40),
    kultum_theme TEXT,
    kultum_summary TEXT,
    mosque_name TEXT,
    speaker_name TEXT,
    tadarus_surah TEXT,
    tadarus_ayat TEXT,
    sedekah BOOLEAN,
    help_parents BOOLEAN,
    kebaikan TEXT,
    refleksi TEXT,
    filled_by UUID REFERENCES users(id) ON DELETE SET NULL,
    filled_by_role TEXT CHECK (filled_by_role IS NULL OR filled_by_role IN (
        'student', 'guardian', 'teacher', 'admin')),
    client_id TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (program_id, student_id, journal_date)
);
CREATE INDEX IF NOT EXISTS idx_ramadhan_journals_student
    ON ramadhan_journals (student_id, journal_date);
CREATE INDEX IF NOT EXISTS idx_ramadhan_journals_program_date
    ON ramadhan_journals (program_id, journal_date);

-- Verifikasi pekanan jurnal (orang tua, atau guru wali bila mode teacher).
-- week_start adalah tanggal awal pekan yang diverifikasi (diisi klien,
-- lazimnya Senin); unik per siswa per pekan.
CREATE TABLE IF NOT EXISTS ramadhan_journal_verifications (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    program_id UUID NOT NULL REFERENCES ramadhan_programs(id) ON DELETE CASCADE,
    student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    week_start DATE NOT NULL,
    verified_by UUID REFERENCES users(id) ON DELETE SET NULL,
    verified_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    note TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (program_id, student_id, week_start)
);
CREATE INDEX IF NOT EXISTS idx_ramadhan_verifications_student
    ON ramadhan_journal_verifications (student_id, week_start);

-- Jenis notifikasi WhatsApp baru 'ramadhan' (pengingat agenda ke orang
-- tua roster). Constraint lama dari 0006 diganti; aman dijalankan ulang.
ALTER TABLE notification_outbox
    DROP CONSTRAINT IF EXISTS notification_outbox_kind_check;
ALTER TABLE notification_outbox
    ADD CONSTRAINT notification_outbox_kind_check CHECK (kind IN (
        'attendance', 'announcement', 'grade_published',
        'assignment', 'leave_decision', 'ramadhan', 'test'
    ));
ALTER TABLE notification_preferences
    DROP CONSTRAINT IF EXISTS notification_preferences_kind_check;
ALTER TABLE notification_preferences
    ADD CONSTRAINT notification_preferences_kind_check CHECK (kind IN (
        'attendance', 'announcement', 'grade_published',
        'assignment', 'leave_decision', 'ramadhan'
    ));
