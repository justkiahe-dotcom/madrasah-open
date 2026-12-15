-- Skema awal LMS Madrasah.
-- Satu instalasi melayani satu yayasan/lembaga (institutions) yang bisa punya
-- beberapa unit (MI, MTs, MA). Hampir semua tabel operasional membawa unit_id
-- agar data antar-unit tidak tercampur; users membawa institution_id dan
-- unit_id opsional (admin sistem tidak terikat unit, guru lintas unit satu akun).

-- gen_random_uuid() adalah fungsi bawaan PostgreSQL 13+, tanpa ekstensi.

CREATE TABLE institutions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL,
    address TEXT,
    phone TEXT,
    email TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE units (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    institution_id UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
    level TEXT NOT NULL CHECK (level IN ('MI', 'MTs', 'MA')),
    name TEXT NOT NULL,
    code TEXT NOT NULL,
    npsn TEXT,
    address TEXT,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (institution_id, code)
);
CREATE INDEX idx_units_institution ON units (institution_id);

CREATE TABLE academic_years (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    institution_id UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    starts_on DATE NOT NULL,
    ends_on DATE NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (ends_on > starts_on),
    UNIQUE (institution_id, name)
);
-- Hanya satu tahun ajaran aktif per lembaga.
CREATE UNIQUE INDEX idx_academic_years_one_active
    ON academic_years (institution_id) WHERE is_active;

CREATE TABLE semesters (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    academic_year_id UUID NOT NULL REFERENCES academic_years(id) ON DELETE CASCADE,
    name TEXT NOT NULL CHECK (name IN ('Ganjil', 'Genap')),
    starts_on DATE NOT NULL,
    ends_on DATE NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT FALSE,
    CHECK (ends_on > starts_on),
    UNIQUE (academic_year_id, name)
);
CREATE UNIQUE INDEX idx_semesters_one_active
    ON semesters (academic_year_id) WHERE is_active;

-- Role utama akun. Wali kelas dan guru kelas MI bukan role terpisah:
-- kedudukan itu ditentukan penugasan (classes.homeroom_teacher_id dan
-- teaching_assignments), sehingga satu guru bisa merangkap tanpa akun ganda.
CREATE TABLE users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    institution_id UUID REFERENCES institutions(id) ON DELETE CASCADE,
    unit_id UUID REFERENCES units(id) ON DELETE SET NULL,
    username TEXT NOT NULL,
    email TEXT,
    password_hash TEXT NOT NULL,
    display_name TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN (
        'system_admin', 'madrasah_admin', 'principal', 'vice_curriculum',
        'teacher', 'student', 'guardian', 'treasurer'
    )),
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    must_change_password BOOLEAN NOT NULL DEFAULT FALSE,
    last_login_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Username unik di dalam lembaga; admin sistem (institution_id NULL) unik global.
CREATE UNIQUE INDEX idx_users_username_per_institution
    ON users (institution_id, lower(username)) WHERE institution_id IS NOT NULL;
CREATE UNIQUE INDEX idx_users_username_system
    ON users (lower(username)) WHERE institution_id IS NULL;
CREATE INDEX idx_users_unit ON users (unit_id);
CREATE INDEX idx_users_role ON users (institution_id, role);

CREATE TABLE teachers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    institution_id UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
    user_id UUID UNIQUE REFERENCES users(id) ON DELETE SET NULL,
    full_name TEXT NOT NULL,
    nip TEXT,
    nuptk TEXT,
    phone_whatsapp TEXT,
    email TEXT,
    employment_status TEXT,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_teachers_institution ON teachers (institution_id);

-- Guru bisa mengajar di lebih dari satu unit (mis. Bahasa Arab di MTs dan MA).
CREATE TABLE teacher_units (
    teacher_id UUID NOT NULL REFERENCES teachers(id) ON DELETE CASCADE,
    unit_id UUID NOT NULL REFERENCES units(id) ON DELETE CASCADE,
    is_primary BOOLEAN NOT NULL DEFAULT FALSE,
    PRIMARY KEY (teacher_id, unit_id)
);
CREATE INDEX idx_teacher_units_unit ON teacher_units (unit_id);

CREATE TABLE students (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    unit_id UUID NOT NULL REFERENCES units(id) ON DELETE CASCADE,
    user_id UUID UNIQUE REFERENCES users(id) ON DELETE SET NULL,
    full_name TEXT NOT NULL,
    nisn TEXT,
    nis TEXT,
    birth_date DATE,
    gender TEXT CHECK (gender IN ('L', 'P')),
    address TEXT,
    status TEXT NOT NULL DEFAULT 'active'
        CHECK (status IN ('active', 'graduated', 'transferred', 'dropped')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_students_unit ON students (unit_id, status);
CREATE UNIQUE INDEX idx_students_nisn ON students (nisn) WHERE nisn IS NOT NULL;
CREATE UNIQUE INDEX idx_students_nis_per_unit
    ON students (unit_id, nis) WHERE nis IS NOT NULL;

CREATE TABLE guardians (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    institution_id UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
    user_id UUID UNIQUE REFERENCES users(id) ON DELETE SET NULL,
    full_name TEXT NOT NULL,
    phone_whatsapp TEXT,
    email TEXT,
    address TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_guardians_institution ON guardians (institution_id);

-- Satu orang tua bisa punya beberapa anak, termasuk beda unit.
CREATE TABLE student_guardians (
    student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    guardian_id UUID NOT NULL REFERENCES guardians(id) ON DELETE CASCADE,
    relationship TEXT NOT NULL DEFAULT 'orang_tua'
        CHECK (relationship IN ('ayah', 'ibu', 'orang_tua', 'wali')),
    is_primary BOOLEAN NOT NULL DEFAULT FALSE,
    PRIMARY KEY (student_id, guardian_id)
);
CREATE INDEX idx_student_guardians_guardian ON student_guardians (guardian_id);

CREATE TABLE classes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    unit_id UUID NOT NULL REFERENCES units(id) ON DELETE CASCADE,
    academic_year_id UUID NOT NULL REFERENCES academic_years(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    grade_level INTEGER NOT NULL CHECK (grade_level BETWEEN 1 AND 12),
    homeroom_teacher_id UUID REFERENCES teachers(id) ON DELETE SET NULL,
    capacity INTEGER CHECK (capacity IS NULL OR capacity > 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (unit_id, academic_year_id, name)
);
CREATE INDEX idx_classes_unit_year ON classes (unit_id, academic_year_id);
CREATE INDEX idx_classes_homeroom ON classes (homeroom_teacher_id);

-- Keanggotaan rombel per tahun ajaran; riwayat kelas lama tetap tersimpan.
CREATE TABLE class_students (
    class_id UUID NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
    student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'active'
        CHECK (status IN ('active', 'moved', 'left')),
    joined_at DATE NOT NULL DEFAULT CURRENT_DATE,
    left_at DATE,
    PRIMARY KEY (class_id, student_id)
);
CREATE INDEX idx_class_students_student ON class_students (student_id);

CREATE TABLE subjects (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    institution_id UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
    code TEXT NOT NULL,
    name TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'general'
        CHECK (category IN ('pai', 'general', 'local', 'program')),
    -- Jenjang yang memakai mapel ini, mis. ARRAY['MI','MTs','MA'].
    levels TEXT[] NOT NULL DEFAULT ARRAY['MI', 'MTs', 'MA'],
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (institution_id, code)
);
CREATE INDEX idx_subjects_institution ON subjects (institution_id, category);

-- Penugasan mengajar: guru X mengajar mapel Y di rombel Z pada tahun ajaran ini.
CREATE TABLE teaching_assignments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    class_id UUID NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
    subject_id UUID NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
    teacher_id UUID NOT NULL REFERENCES teachers(id) ON DELETE CASCADE,
    weekly_hours INTEGER CHECK (weekly_hours IS NULL OR weekly_hours > 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (class_id, subject_id)
);
CREATE INDEX idx_teaching_assignments_teacher ON teaching_assignments (teacher_id);
CREATE INDEX idx_teaching_assignments_subject ON teaching_assignments (subject_id);

-- Log audit perubahan data penting (nilai, data siswa, akun).
CREATE TABLE audit_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    institution_id UUID REFERENCES institutions(id) ON DELETE SET NULL,
    unit_id UUID REFERENCES units(id) ON DELETE SET NULL,
    actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    action TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id TEXT,
    before_data JSONB,
    after_data JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_audit_logs_entity ON audit_logs (entity_type, entity_id, created_at DESC);
CREATE INDEX idx_audit_logs_actor ON audit_logs (actor_user_id, created_at DESC);
