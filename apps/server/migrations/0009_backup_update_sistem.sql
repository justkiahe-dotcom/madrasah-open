-- Backup, restore, dan cek update dari dalam aplikasi (batch 4).
--
-- Arsip backup adalah berkas .mopen-backup (ZIP berisi manifest.json,
-- database.json ekspor logis per tabel, dan folder uploads/) yang
-- disimpan di <DATA_DIR>/backups dengan nama acak. Tabel di bawah hanya
-- menyimpan pengaturan + riwayatnya, bukan isi backup.
--
-- system_settings: satu baris per lembaga (jadwal backup otomatis,
-- retensi, sakelar cek update berkala).
-- backup_history: setiap pembuatan backup (manual/terjadwal/pengaman
-- sebelum restore), termasuk yang gagal, agar statusnya terlihat jujur.
-- update_checks: riwayat pemeriksaan versi terbaru ke GitHub.
--
-- Migrasi ini idempoten (IF NOT EXISTS) agar aman dijalankan ulang manual.

CREATE TABLE IF NOT EXISTS system_settings (
    institution_id UUID PRIMARY KEY REFERENCES institutions(id) ON DELETE CASCADE,
    backup_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    -- Jam backup otomatis harian, waktu Asia/Jakarta (HH:MM).
    backup_time TEXT NOT NULL DEFAULT '02:00'
        CHECK (backup_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
    -- Berapa backup terakhir yang disimpan; yang lebih lama dihapus.
    backup_retention INTEGER NOT NULL DEFAULT 7
        CHECK (backup_retention BETWEEN 1 AND 90),
    update_check_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS backup_history (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    institution_id UUID REFERENCES institutions(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('manual', 'scheduled', 'pre_restore')),
    status TEXT NOT NULL CHECK (status IN ('success', 'failed')),
    -- Nama berkas di <DATA_DIR>/backups (acak, tidak bisa ditebak).
    filename TEXT,
    size_bytes BIGINT,
    checksum_sha256 TEXT,
    app_version TEXT,
    table_count INTEGER,
    row_count BIGINT,
    file_count INTEGER,
    encrypted BOOLEAN NOT NULL DEFAULT FALSE,
    error_message TEXT,
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_backup_history_created
    ON backup_history (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_backup_history_kind
    ON backup_history (kind, created_at DESC);

CREATE TABLE IF NOT EXISTS update_checks (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    institution_id UUID REFERENCES institutions(id) ON DELETE CASCADE,
    status TEXT NOT NULL CHECK (status IN ('ok', 'failed')),
    current_version TEXT NOT NULL,
    latest_version TEXT,
    update_available BOOLEAN NOT NULL DEFAULT FALSE,
    source TEXT,
    release_name TEXT,
    release_notes TEXT,
    release_url TEXT,
    error_message TEXT,
    checked_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_update_checks_created
    ON update_checks (created_at DESC);
