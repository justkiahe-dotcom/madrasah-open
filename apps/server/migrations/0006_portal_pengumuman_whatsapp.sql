-- Portal orang tua, pengumuman, dan notifikasi WhatsApp.
--
-- Gateway WhatsApp dipilih dan dibayar madrasah sendiri (self-hosted):
-- aplikasi menyediakan konektor webhook generik / Fonnte / WAHA, bukan
-- menanggung biaya pesannya. Token gateway disimpan TERENKRIPSI
-- (AES-256-GCM, kunci dari env NOTIFICATION_SECRET di server) dan tidak
-- pernah keluar lewat API; yang tampil hanya 4 karakter terakhirnya.
--
-- Semua pesan keluar melewati notification_outbox (antrean): dedupe_key
-- unik mencegah pesan ganda, status/attempts/next_attempt_at mencatat
-- percobaan kirim dan jeda ulangnya, dan orang tua bisa berhenti
-- berlangganan per jenis lewat notification_preferences.
--
-- Akun orang tua TIDAK memakai kolom baru: tautannya tetap
-- guardians.user_id (sudah ada sejak 0001), satu akun bisa beberapa anak
-- termasuk beda unit lewat student_guardians.
--
-- Migrasi ini idempoten (IF NOT EXISTS) agar aman dijalankan ulang manual.

CREATE TABLE IF NOT EXISTS announcements (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    institution_id UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
    -- unit_id NULL = seluruh lembaga; class_id terisi = satu rombel
    -- (unit_id wajib ikut terisi, ditegakkan constraint di bawah).
    unit_id UUID REFERENCES units(id) ON DELETE CASCADE,
    class_id UUID REFERENCES classes(id) ON DELETE CASCADE,
    -- Role sasaran, mis. ARRAY['guardian','student','teacher'].
    target_roles TEXT[] NOT NULL DEFAULT ARRAY['guardian', 'student', 'teacher'],
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    -- Pengumuman penting diteruskan ke WhatsApp orang tua sasaran.
    important BOOLEAN NOT NULL DEFAULT FALSE,
    publish_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at TIMESTAMPTZ,
    attachment_file_id UUID REFERENCES files(id) ON DELETE SET NULL,
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (cardinality(target_roles) > 0),
    CHECK (target_roles <@ ARRAY[
        'system_admin', 'madrasah_admin', 'principal', 'vice_curriculum',
        'teacher', 'student', 'guardian', 'treasurer'
    ]),
    CHECK (class_id IS NULL OR unit_id IS NOT NULL),
    CHECK (expires_at IS NULL OR expires_at > publish_at)
);
CREATE INDEX IF NOT EXISTS idx_announcements_institution
    ON announcements (institution_id, publish_at DESC);
CREATE INDEX IF NOT EXISTS idx_announcements_unit
    ON announcements (unit_id, publish_at DESC);
CREATE INDEX IF NOT EXISTS idx_announcements_class
    ON announcements (class_id, publish_at DESC);
CREATE INDEX IF NOT EXISTS idx_announcements_creator
    ON announcements (created_by, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_announcements_attachment
    ON announcements (attachment_file_id);

-- Satu baris pengaturan per lembaga. enabled_kinds dan templates adalah
-- objek JSON per jenis notifikasi, mis.
--   enabled_kinds: {"attendance": true, "announcement": true, ...}
--   templates:     {"attendance": "Assalamu'alaikum ... {namaAnak} ..."}
-- Kunci yang tidak ada berarti memakai bawaan aplikasi.
-- quiet_hours: {"enabled": true, "start": "21:00", "end": "05:00"}
-- (jam Asia/Jakarta; pesan penting tetap dikirim).
CREATE TABLE IF NOT EXISTS notification_settings (
    institution_id UUID PRIMARY KEY REFERENCES institutions(id) ON DELETE CASCADE,
    provider TEXT NOT NULL DEFAULT 'none'
        CHECK (provider IN ('none', 'webhook', 'fonnte', 'waha')),
    -- webhook: URL tujuan POST. waha: alamat dasar server WAHA.
    -- fonnte: kosong = https://api.fonnte.com/send.
    base_url TEXT,
    -- Nama sesi WAHA (bawaan 'default'); tidak dipakai provider lain.
    session_name TEXT NOT NULL DEFAULT 'default',
    -- Token gateway terenkripsi AES-256-GCM (format v1:iv:tag:cipher,
    -- base64). token_last4 hanya untuk tampilan masked di admin.
    token_encrypted TEXT,
    token_last4 TEXT,
    enabled_kinds JSONB NOT NULL DEFAULT '{}'::jsonb,
    templates JSONB NOT NULL DEFAULT '{}'::jsonb,
    quiet_hours JSONB NOT NULL
        DEFAULT '{"enabled": true, "start": "21:00", "end": "05:00"}'::jsonb,
    updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_notification_settings_updated_by
    ON notification_settings (updated_by);

-- Antrean pesan keluar. phone selalu ternormalisasi format internasional
-- tanpa '+' (628...); nomor yang tidak valid masuk sebagai status
-- 'failed' permanen agar admin melihatnya, bukan hilang diam-diam.
CREATE TABLE IF NOT EXISTS notification_outbox (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    institution_id UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
    guardian_id UUID REFERENCES guardians(id) ON DELETE SET NULL,
    student_id UUID REFERENCES students(id) ON DELETE SET NULL,
    phone TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN (
        'attendance', 'announcement', 'grade_published',
        'assignment', 'leave_decision', 'test'
    )),
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    -- Kunci anti-ganda, mis. attendance:<student>:<tanggal>:<status>:<guardian>.
    dedupe_key TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL DEFAULT 'queued'
        CHECK (status IN ('queued', 'sent', 'failed')),
    attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_error TEXT,
    related_type TEXT,
    related_id TEXT,
    -- Pesan penting menembus jam tenang.
    important BOOLEAN NOT NULL DEFAULT FALSE,
    sent_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_notification_outbox_due
    ON notification_outbox (status, next_attempt_at, created_at);
CREATE INDEX IF NOT EXISTS idx_notification_outbox_institution
    ON notification_outbox (institution_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notification_outbox_guardian
    ON notification_outbox (guardian_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notification_outbox_student
    ON notification_outbox (student_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notification_outbox_kind_status
    ON notification_outbox (institution_id, kind, status);

-- Berhenti berlangganan per jenis, milik orang tua sendiri.
-- Tidak ada baris = berlangganan (enabled TRUE).
CREATE TABLE IF NOT EXISTS notification_preferences (
    guardian_id UUID NOT NULL REFERENCES guardians(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN (
        'attendance', 'announcement', 'grade_published',
        'assignment', 'leave_decision'
    )),
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (guardian_id, kind)
);
CREATE INDEX IF NOT EXISTS idx_notification_preferences_kind
    ON notification_preferences (kind, enabled);
