-- Pencatatan zakat fitrah, zakat maal, infak, dan sedekah Program
-- Ramadhan: penerimaan serta penyaluran, uang maupun barang (mis. beras).
-- Data keuangan ini hanya diakses admin dan kepala/waka unit terkait
-- melalui API; siswa/orang tua/guru/bendahara tidak melihat daftarnya.
-- Migrasi idempoten agar aman dijalankan ulang manual.

CREATE TABLE IF NOT EXISTS ramadhan_zakat_entries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    program_id UUID NOT NULL REFERENCES ramadhan_programs(id) ON DELETE CASCADE,
    student_id UUID REFERENCES students(id) ON DELETE SET NULL,
    direction TEXT NOT NULL CHECK (direction IN ('penerimaan', 'penyaluran')),
    kind TEXT NOT NULL CHECK (kind IN (
        'zakat_fitrah', 'zakat_maal', 'infak', 'sedekah'
    )),
    party_name TEXT NOT NULL,
    amount_rupiah BIGINT NOT NULL DEFAULT 0 CHECK (amount_rupiah >= 0),
    quantity NUMERIC(12,3) CHECK (quantity IS NULL OR quantity > 0),
    quantity_unit TEXT CHECK (
        quantity_unit IS NULL OR quantity_unit IN ('kg', 'liter', 'paket', 'buah')
    ),
    payment_method TEXT NOT NULL DEFAULT 'tunai' CHECK (payment_method IN (
        'tunai', 'transfer', 'beras', 'barang', 'lainnya'
    )),
    transaction_date DATE NOT NULL,
    note TEXT,
    recorded_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (amount_rupiah > 0 OR quantity IS NOT NULL),
    CHECK ((quantity IS NULL) = (quantity_unit IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_ramadhan_zakat_program
    ON ramadhan_zakat_entries (program_id, transaction_date, created_at);
CREATE INDEX IF NOT EXISTS idx_ramadhan_zakat_student
    ON ramadhan_zakat_entries (student_id);
CREATE INDEX IF NOT EXISTS idx_ramadhan_zakat_kind
    ON ramadhan_zakat_entries (program_id, kind, direction);
