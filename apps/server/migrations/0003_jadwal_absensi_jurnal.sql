-- Jadwal pelajaran, pengecualian jadwal, absensi, izin, dan jurnal mengajar.
-- Semua tabel membawa unit_id (langsung atau lewat rombel) agar cakupan antar
-- unit MI/MTs/MA tidak tercampur dan guard per peran bisa ditegakkan di server.

CREATE TABLE IF NOT EXISTS schedule_slots (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    unit_id UUID NOT NULL REFERENCES units(id) ON DELETE CASCADE,
    academic_year_id UUID NOT NULL REFERENCES academic_years(id) ON DELETE CASCADE,
    semester_id UUID REFERENCES semesters(id) ON DELETE SET NULL,
    class_id UUID NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
    subject_id UUID NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
    teacher_id UUID NOT NULL REFERENCES teachers(id) ON DELETE CASCADE,
    day_of_week INTEGER NOT NULL CHECK (day_of_week BETWEEN 1 AND 7),
    period INTEGER NOT NULL CHECK (period BETWEEN 1 AND 20),
    start_time TIME NOT NULL,
    end_time TIME NOT NULL,
    room TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (end_time > start_time)
);
CREATE INDEX IF NOT EXISTS idx_schedule_slots_class
    ON schedule_slots (class_id, day_of_week, start_time);
CREATE INDEX IF NOT EXISTS idx_schedule_slots_teacher
    ON schedule_slots (teacher_id, day_of_week, start_time);
CREATE INDEX IF NOT EXISTS idx_schedule_slots_unit
    ON schedule_slots (unit_id, academic_year_id, semester_id, day_of_week);
CREATE INDEX IF NOT EXISTS idx_schedule_slots_room
    ON schedule_slots (unit_id, lower(room), day_of_week, start_time)
    WHERE room IS NOT NULL AND room <> '';

-- Perubahan insidental pada tanggal tertentu: libur, tukar jam, guru
-- berhalangan, atau guru pengganti. Jadwal regulernya sendiri tidak diubah.
CREATE TABLE IF NOT EXISTS schedule_exceptions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    unit_id UUID NOT NULL REFERENCES units(id) ON DELETE CASCADE,
    schedule_slot_id UUID NOT NULL REFERENCES schedule_slots(id) ON DELETE CASCADE,
    exception_date DATE NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('libur', 'tukar_jam', 'guru_berhalangan', 'pengganti')),
    substitute_teacher_id UUID REFERENCES teachers(id) ON DELETE SET NULL,
    new_start_time TIME,
    new_end_time TIME,
    note TEXT,
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (new_end_time IS NULL OR new_start_time IS NULL OR new_end_time > new_start_time),
    UNIQUE (schedule_slot_id, exception_date, kind)
);
CREATE INDEX IF NOT EXISTS idx_schedule_exceptions_date
    ON schedule_exceptions (unit_id, exception_date);
CREATE INDEX IF NOT EXISTS idx_schedule_exceptions_slot
    ON schedule_exceptions (schedule_slot_id, exception_date);

-- Absensi harian (source='daily', schedule_slot_id NULL) dan absensi per
-- mapel (source='subject', schedule_slot_id terisi). Indeks unik parsial
-- membuat simpan ulang idempoten: tidak pernah menggandakan baris.
CREATE TABLE IF NOT EXISTS attendance_records (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    unit_id UUID NOT NULL REFERENCES units(id) ON DELETE CASCADE,
    class_id UUID NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
    student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    schedule_slot_id UUID REFERENCES schedule_slots(id) ON DELETE SET NULL,
    attendance_date DATE NOT NULL,
    source TEXT NOT NULL DEFAULT 'daily' CHECK (source IN ('daily', 'subject')),
    status TEXT NOT NULL CHECK (status IN ('present', 'sick', 'permission', 'absent', 'late')),
    note TEXT,
    recorded_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK ((source = 'daily' AND schedule_slot_id IS NULL)
        OR (source = 'subject' AND schedule_slot_id IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_attendance_daily_unique
    ON attendance_records (student_id, attendance_date) WHERE source = 'daily';
CREATE UNIQUE INDEX IF NOT EXISTS idx_attendance_subject_unique
    ON attendance_records (student_id, schedule_slot_id, attendance_date)
    WHERE source = 'subject';
CREATE INDEX IF NOT EXISTS idx_attendance_class_date
    ON attendance_records (class_id, attendance_date, source);
CREATE INDEX IF NOT EXISTS idx_attendance_student_date
    ON attendance_records (student_id, attendance_date DESC);
CREATE INDEX IF NOT EXISTS idx_attendance_unit_date
    ON attendance_records (unit_id, attendance_date, source);

-- Surat izin/sakit sederhana: diajukan orang tua/siswa/admin, disetujui
-- wali kelas atau admin. Absensi pada rentang tanggalnya bisa dirujuk ke sini.
CREATE TABLE IF NOT EXISTS leave_requests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    unit_id UUID NOT NULL REFERENCES units(id) ON DELETE CASCADE,
    student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('sick', 'permission')),
    starts_on DATE NOT NULL,
    ends_on DATE NOT NULL,
    reason TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'approved', 'rejected')),
    requested_by UUID REFERENCES users(id) ON DELETE SET NULL,
    decided_by UUID REFERENCES users(id) ON DELETE SET NULL,
    decided_at TIMESTAMPTZ,
    decision_note TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (ends_on >= starts_on)
);
CREATE INDEX IF NOT EXISTS idx_leave_requests_student
    ON leave_requests (student_id, starts_on DESC);
CREATE INDEX IF NOT EXISTS idx_leave_requests_unit_status
    ON leave_requests (unit_id, status, starts_on DESC);

-- Jurnal mengajar: satu guru, satu slot jadwal, satu tanggal = satu jurnal.
CREATE TABLE IF NOT EXISTS teaching_journals (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    unit_id UUID NOT NULL REFERENCES units(id) ON DELETE CASCADE,
    teacher_id UUID NOT NULL REFERENCES teachers(id) ON DELETE CASCADE,
    schedule_slot_id UUID NOT NULL REFERENCES schedule_slots(id) ON DELETE CASCADE,
    class_id UUID NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
    subject_id UUID NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
    journal_date DATE NOT NULL,
    material TEXT NOT NULL,
    activity TEXT,
    obstacle TEXT,
    follow_up TEXT,
    present_count INTEGER CHECK (present_count IS NULL OR present_count >= 0),
    total_count INTEGER CHECK (total_count IS NULL OR total_count >= 0),
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (teacher_id, schedule_slot_id, journal_date)
);
CREATE INDEX IF NOT EXISTS idx_teaching_journals_teacher_date
    ON teaching_journals (teacher_id, journal_date DESC);
CREATE INDEX IF NOT EXISTS idx_teaching_journals_unit_date
    ON teaching_journals (unit_id, journal_date DESC);
CREATE INDEX IF NOT EXISTS idx_teaching_journals_class_date
    ON teaching_journals (class_id, journal_date DESC);
