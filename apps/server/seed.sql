-- Data contoh FIKTIF untuk mencoba aplikasi. Semua nama, NISN, dan nomor
-- telepon di berkas ini karangan. Jangan jalankan seed ini di server yang
-- sudah berisi data asli.
--
-- Akun admin demo: username "admin", kata sandi "admin-demo-123".
-- Akun ini ditandai must_change_password dan WAJIB diganti/dihapus sebelum
-- instalasi dipakai sungguhan.
--
-- Seed aman dijalankan ulang: baris yang sudah ada dilewati.

INSERT INTO institutions (id, name, address, phone, email) VALUES
    ('10000000-0000-4000-8000-000000000001',
     'Madrasah Contoh (Data Fiktif)',
     'Jl. Contoh No. 1, Kota Contoh', '080000000001', 'contoh@example.invalid')
ON CONFLICT (id) DO NOTHING;

INSERT INTO units (id, institution_id, level, name, code) VALUES
    ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 'MI',  'MI Madrasah Contoh',  'MI'),
    ('20000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001', 'MTs', 'MTs Madrasah Contoh', 'MTS'),
    ('20000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000001', 'MA',  'MA Madrasah Contoh',  'MA')
ON CONFLICT (id) DO NOTHING;

INSERT INTO academic_years (id, institution_id, name, starts_on, ends_on, is_active) VALUES
    ('30000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001',
     '2026/2027', '2026-07-13', '2027-06-19', TRUE)
ON CONFLICT (id) DO NOTHING;

INSERT INTO semesters (id, academic_year_id, name, starts_on, ends_on, is_active) VALUES
    ('31000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000001', 'Ganjil', '2026-07-13', '2026-12-19', TRUE),
    ('31000000-0000-4000-8000-000000000002', '30000000-0000-4000-8000-000000000001', 'Genap',  '2027-01-04', '2027-06-19', FALSE)
ON CONFLICT (id) DO NOTHING;

-- Admin demo. Hash scrypt dari kata sandi demo "admin-demo-123".
INSERT INTO users (id, institution_id, username, password_hash, display_name, role, must_change_password) VALUES
    ('40000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 'admin',
     'scrypt$1S9uIh6BeYKYP1gDpwCUHg==$If8eDN5AKfMvjmasAWqaPTToibjg44vakbLqQLfLv4n1gFdSiijE36QJROTJcOIjeSF0VhhBaXqbOPsEvqExtg==',
     'Admin Demo (Wajib Diganti)', 'system_admin', TRUE)
ON CONFLICT (id) DO NOTHING;

-- Katalog mata pelajaran: PAI dirinci, ditambah mapel umum dasar.
INSERT INTO subjects (id, institution_id, code, name, category, levels) VALUES
    ('50000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 'QH',  'Al-Qur''an Hadis', 'pai', ARRAY['MI','MTs','MA']),
    ('50000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001', 'AA',  'Akidah Akhlak',    'pai', ARRAY['MI','MTs','MA']),
    ('50000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000001', 'FK',  'Fikih',            'pai', ARRAY['MI','MTs','MA']),
    ('50000000-0000-4000-8000-000000000004', '10000000-0000-4000-8000-000000000001', 'SKI', 'Sejarah Kebudayaan Islam', 'pai', ARRAY['MI','MTs','MA']),
    ('50000000-0000-4000-8000-000000000005', '10000000-0000-4000-8000-000000000001', 'BA',  'Bahasa Arab',      'pai', ARRAY['MI','MTs','MA']),
    ('50000000-0000-4000-8000-000000000006', '10000000-0000-4000-8000-000000000001', 'BIN', 'Bahasa Indonesia', 'general', ARRAY['MI','MTs','MA']),
    ('50000000-0000-4000-8000-000000000007', '10000000-0000-4000-8000-000000000001', 'MTK', 'Matematika',       'general', ARRAY['MI','MTs','MA']),
    ('50000000-0000-4000-8000-000000000008', '10000000-0000-4000-8000-000000000001', 'BIG', 'Bahasa Inggris',   'general', ARRAY['MTs','MA']),
    ('50000000-0000-4000-8000-000000000009', '10000000-0000-4000-8000-000000000001', 'IPA', 'Ilmu Pengetahuan Alam', 'general', ARRAY['MI','MTs']),
    ('50000000-0000-4000-8000-000000000010', '10000000-0000-4000-8000-000000000001', 'IPS', 'Ilmu Pengetahuan Sosial', 'general', ARRAY['MI','MTs'])
ON CONFLICT (id) DO NOTHING;

INSERT INTO teachers (id, institution_id, full_name, phone_whatsapp) VALUES
    ('60000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 'Siti Contoh, S.Pd.I', '080000000101'),
    ('60000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001', 'Ahmad Contoh, S.Pd',  '080000000102'),
    ('60000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000001', 'Fatimah Contoh, M.Pd', '080000000103')
ON CONFLICT (id) DO NOTHING;

-- Guru Bahasa Arab (Fatimah Contoh) mengajar lintas unit MTs dan MA.
INSERT INTO teacher_units (teacher_id, unit_id, is_primary) VALUES
    ('60000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', TRUE),
    ('60000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000002', TRUE),
    ('60000000-0000-4000-8000-000000000003', '20000000-0000-4000-8000-000000000002', TRUE),
    ('60000000-0000-4000-8000-000000000003', '20000000-0000-4000-8000-000000000003', FALSE)
ON CONFLICT (teacher_id, unit_id) DO NOTHING;

INSERT INTO classes (id, unit_id, academic_year_id, name, grade_level, homeroom_teacher_id, capacity) VALUES
    ('70000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000001', '1A',  1,  '60000000-0000-4000-8000-000000000001', 28),
    ('70000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000002', '30000000-0000-4000-8000-000000000001', '7A',  7,  '60000000-0000-4000-8000-000000000002', 32),
    ('70000000-0000-4000-8000-000000000003', '20000000-0000-4000-8000-000000000003', '30000000-0000-4000-8000-000000000001', '10A', 10, '60000000-0000-4000-8000-000000000003', 32)
ON CONFLICT (id) DO NOTHING;

INSERT INTO students (id, unit_id, full_name, nisn, nis, gender, status) VALUES
    ('80000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'Ananda Contoh Satu',  '0000000001', 'MI-001', 'L', 'active'),
    ('80000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001', 'Ananda Contoh Dua',   '0000000002', 'MI-002', 'P', 'active'),
    ('80000000-0000-4000-8000-000000000003', '20000000-0000-4000-8000-000000000002', 'Siswa Contoh Tiga',   '0000000003', 'MTS-001', 'L', 'active'),
    ('80000000-0000-4000-8000-000000000004', '20000000-0000-4000-8000-000000000002', 'Siswa Contoh Empat',  '0000000004', 'MTS-002', 'P', 'active'),
    ('80000000-0000-4000-8000-000000000005', '20000000-0000-4000-8000-000000000003', 'Santri Contoh Lima',  '0000000005', 'MA-001', 'L', 'active'),
    ('80000000-0000-4000-8000-000000000006', '20000000-0000-4000-8000-000000000003', 'Santri Contoh Enam',  '0000000006', 'MA-002', 'P', 'active')
ON CONFLICT (id) DO NOTHING;

INSERT INTO class_students (class_id, student_id) VALUES
    ('70000000-0000-4000-8000-000000000001', '80000000-0000-4000-8000-000000000001'),
    ('70000000-0000-4000-8000-000000000001', '80000000-0000-4000-8000-000000000002'),
    ('70000000-0000-4000-8000-000000000002', '80000000-0000-4000-8000-000000000003'),
    ('70000000-0000-4000-8000-000000000002', '80000000-0000-4000-8000-000000000004'),
    ('70000000-0000-4000-8000-000000000003', '80000000-0000-4000-8000-000000000005'),
    ('70000000-0000-4000-8000-000000000003', '80000000-0000-4000-8000-000000000006')
ON CONFLICT (class_id, student_id) DO NOTHING;

INSERT INTO guardians (id, institution_id, full_name, phone_whatsapp) VALUES
    ('90000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 'Orang Tua Contoh Satu', '080000000201'),
    ('90000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001', 'Orang Tua Contoh Dua',  '080000000202')
ON CONFLICT (id) DO NOTHING;

-- Orang tua contoh satu punya anak di MI dan MTs (kakak-adik beda unit).
INSERT INTO student_guardians (student_id, guardian_id, relationship, is_primary) VALUES
    ('80000000-0000-4000-8000-000000000001', '90000000-0000-4000-8000-000000000001', 'orang_tua', TRUE),
    ('80000000-0000-4000-8000-000000000003', '90000000-0000-4000-8000-000000000001', 'orang_tua', TRUE),
    ('80000000-0000-4000-8000-000000000002', '90000000-0000-4000-8000-000000000002', 'orang_tua', TRUE)
ON CONFLICT (student_id, guardian_id) DO NOTHING;

INSERT INTO teaching_assignments (class_id, subject_id, teacher_id, weekly_hours) VALUES
    ('70000000-0000-4000-8000-000000000001', '50000000-0000-4000-8000-000000000003', '60000000-0000-4000-8000-000000000001', 2),
    ('70000000-0000-4000-8000-000000000002', '50000000-0000-4000-8000-000000000007', '60000000-0000-4000-8000-000000000002', 4),
    ('70000000-0000-4000-8000-000000000002', '50000000-0000-4000-8000-000000000005', '60000000-0000-4000-8000-000000000003', 3),
    ('70000000-0000-4000-8000-000000000003', '50000000-0000-4000-8000-000000000005', '60000000-0000-4000-8000-000000000003', 2)
ON CONFLICT (class_id, subject_id) DO NOTHING;

-- Jadwal contoh Madrasah Contoh (fiktif): tiap unit beberapa slot Senin-Jumat
-- agar dashboard, absensi mapel, dan jurnal langsung hidup saat demo.
-- Guru: Siti (MI), Ahmad (MTs), Fatimah (MTs+MA Bahasa Arab).
INSERT INTO schedule_slots
    (id, unit_id, academic_year_id, semester_id, class_id, subject_id, teacher_id,
     day_of_week, period, start_time, end_time, room) VALUES
    -- MI 1A, guru kelas Siti Contoh
    ('a0000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000001', '31000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000001', '50000000-0000-4000-8000-000000000003', '60000000-0000-4000-8000-000000000001', 1, 1, '07:00', '07:35', 'Ruang 1A'),
    ('a0000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000001', '31000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000001', '50000000-0000-4000-8000-000000000006', '60000000-0000-4000-8000-000000000001', 1, 2, '07:35', '08:10', 'Ruang 1A'),
    ('a0000000-0000-4000-8000-000000000003', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000001', '31000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000001', '50000000-0000-4000-8000-000000000007', '60000000-0000-4000-8000-000000000001', 2, 1, '07:00', '07:35', 'Ruang 1A'),
    ('a0000000-0000-4000-8000-000000000004', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000001', '31000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000001', '50000000-0000-4000-8000-000000000001', '60000000-0000-4000-8000-000000000001', 3, 1, '07:00', '07:35', 'Ruang 1A'),
    ('a0000000-0000-4000-8000-000000000005', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000001', '31000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000001', '50000000-0000-4000-8000-000000000002', '60000000-0000-4000-8000-000000000001', 4, 1, '07:00', '07:35', 'Ruang 1A'),
    ('a0000000-0000-4000-8000-000000000006', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000001', '31000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000001', '50000000-0000-4000-8000-000000000005', '60000000-0000-4000-8000-000000000001', 5, 1, '07:00', '07:35', 'Ruang 1A'),
    -- MTs 7A: Ahmad Contoh (Matematika), Fatimah Contoh (Bahasa Arab)
    ('a0000000-0000-4000-8000-000000000011', '20000000-0000-4000-8000-000000000002', '30000000-0000-4000-8000-000000000001', '31000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000002', '50000000-0000-4000-8000-000000000007', '60000000-0000-4000-8000-000000000002', 1, 1, '07:00', '07:40', 'Ruang 7A'),
    ('a0000000-0000-4000-8000-000000000012', '20000000-0000-4000-8000-000000000002', '30000000-0000-4000-8000-000000000001', '31000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000002', '50000000-0000-4000-8000-000000000005', '60000000-0000-4000-8000-000000000003', 1, 2, '07:40', '08:20', 'Ruang 7A'),
    ('a0000000-0000-4000-8000-000000000013', '20000000-0000-4000-8000-000000000002', '30000000-0000-4000-8000-000000000001', '31000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000002', '50000000-0000-4000-8000-000000000007', '60000000-0000-4000-8000-000000000002', 2, 1, '07:00', '07:40', 'Ruang 7A'),
    ('a0000000-0000-4000-8000-000000000014', '20000000-0000-4000-8000-000000000002', '30000000-0000-4000-8000-000000000001', '31000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000002', '50000000-0000-4000-8000-000000000002', '60000000-0000-4000-8000-000000000002', 3, 1, '07:00', '07:40', 'Ruang 7A'),
    ('a0000000-0000-4000-8000-000000000015', '20000000-0000-4000-8000-000000000002', '30000000-0000-4000-8000-000000000001', '31000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000002', '50000000-0000-4000-8000-000000000005', '60000000-0000-4000-8000-000000000003', 4, 1, '07:00', '07:40', 'Ruang 7A'),
    ('a0000000-0000-4000-8000-000000000016', '20000000-0000-4000-8000-000000000002', '30000000-0000-4000-8000-000000000001', '31000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000002', '50000000-0000-4000-8000-000000000003', '60000000-0000-4000-8000-000000000002', 5, 1, '07:00', '07:40', 'Ruang 7A'),
    -- MA 10A: Fatimah Contoh (Bahasa Arab, Fikih)
    ('a0000000-0000-4000-8000-000000000021', '20000000-0000-4000-8000-000000000003', '30000000-0000-4000-8000-000000000001', '31000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000003', '50000000-0000-4000-8000-000000000005', '60000000-0000-4000-8000-000000000003', 1, 3, '08:20', '09:05', 'Ruang 10A'),
    ('a0000000-0000-4000-8000-000000000022', '20000000-0000-4000-8000-000000000003', '30000000-0000-4000-8000-000000000001', '31000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000003', '50000000-0000-4000-8000-000000000003', '60000000-0000-4000-8000-000000000003', 2, 1, '07:00', '07:45', 'Ruang 10A'),
    ('a0000000-0000-4000-8000-000000000023', '20000000-0000-4000-8000-000000000003', '30000000-0000-4000-8000-000000000001', '31000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000003', '50000000-0000-4000-8000-000000000004', '60000000-0000-4000-8000-000000000003', 3, 1, '07:00', '07:45', 'Ruang 10A'),
    ('a0000000-0000-4000-8000-000000000024', '20000000-0000-4000-8000-000000000003', '30000000-0000-4000-8000-000000000001', '31000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000003', '50000000-0000-4000-8000-000000000005', '60000000-0000-4000-8000-000000000003', 4, 2, '07:45', '08:30', 'Ruang 10A'),
    ('a0000000-0000-4000-8000-000000000025', '20000000-0000-4000-8000-000000000003', '30000000-0000-4000-8000-000000000001', '31000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000003', '50000000-0000-4000-8000-000000000001', '60000000-0000-4000-8000-000000000003', 5, 1, '07:00', '07:45', 'Ruang 10A')
ON CONFLICT (id) DO NOTHING;

-- Materi, tugas, bank soal, dan ujian contoh (fiktif) agar menu pembelajaran
-- langsung hidup saat demo. Guru: Siti (MI), Ahmad (MTs), Fatimah (MTs+MA).
INSERT INTO materials
    (id, institution_id, unit_id, subject_id, class_id, grade_level, teacher_id,
     created_by, title, description, kind, body, url, status) VALUES
    ('b0000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001',
     '20000000-0000-4000-8000-000000000001', '50000000-0000-4000-8000-000000000003',
     '70000000-0000-4000-8000-000000000001', NULL, '60000000-0000-4000-8000-000000000001',
     '40000000-0000-4000-8000-000000000001',
     'Mengenal Rukun Islam (Contoh)', 'Materi contoh fiktif untuk rombel 1A.', 'text',
     'Rukun Islam ada lima: syahadat, shalat, zakat, puasa, dan haji bagi yang mampu.',
     NULL, 'published'),
    ('b0000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001',
     '20000000-0000-4000-8000-000000000002', '50000000-0000-4000-8000-000000000005',
     NULL, 7, '60000000-0000-4000-8000-000000000003',
     '40000000-0000-4000-8000-000000000001',
     'Video Kosakata Bahasa Arab (Contoh)', 'Untuk semua rombel kelas 7 MTs.', 'link',
     NULL, 'https://example.invalid/video-kosakata', 'published'),
    ('b0000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000001',
     '20000000-0000-4000-8000-000000000003', '50000000-0000-4000-8000-000000000005',
     NULL, NULL, '60000000-0000-4000-8000-000000000003',
     '40000000-0000-4000-8000-000000000001',
     'Pengantar Nahwu (Contoh)', 'Untuk seluruh unit MA.', 'text',
     'Nahwu mempelajari kedudukan kata dalam kalimat bahasa Arab.',
     NULL, 'published')
ON CONFLICT (id) DO NOTHING;

INSERT INTO assignments
    (id, institution_id, unit_id, subject_id, class_id, teacher_id, created_by,
     title, instructions, due_at, allow_late, max_score, status) VALUES
    ('b0000000-0000-4000-8000-000000000011', '10000000-0000-4000-8000-000000000001',
     '20000000-0000-4000-8000-000000000001', '50000000-0000-4000-8000-000000000003',
     '70000000-0000-4000-8000-000000000001', '60000000-0000-4000-8000-000000000001',
     '40000000-0000-4000-8000-000000000001',
     'Hafalan Rukun Islam (Contoh)', 'Tuliskan lima rukun Islam, boleh dibantu orang tua.',
     '2027-06-10T23:59:00+07:00', TRUE, 100, 'published'),
    ('b0000000-0000-4000-8000-000000000012', '10000000-0000-4000-8000-000000000001',
     '20000000-0000-4000-8000-000000000002', '50000000-0000-4000-8000-000000000007',
     '70000000-0000-4000-8000-000000000002', '60000000-0000-4000-8000-000000000002',
     '40000000-0000-4000-8000-000000000001',
     'Latihan Bilangan Bulat (Contoh)', 'Kerjakan soal 1-10 lalu foto hasilnya.',
     '2027-06-12T23:59:00+07:00', TRUE, 100, 'published')
ON CONFLICT (id) DO NOTHING;

INSERT INTO question_banks
    (id, institution_id, unit_id, subject_id, level, name, description,
     visibility, owner_teacher_id, created_by) VALUES
    ('c0000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001',
     '20000000-0000-4000-8000-000000000002', '50000000-0000-4000-8000-000000000003',
     'MTs', 'Bank Fikih MTs (Contoh)', 'Bank bersama unit MTs, data fiktif.',
     'unit', '60000000-0000-4000-8000-000000000002', '40000000-0000-4000-8000-000000000001'),
    ('c0000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001',
     '20000000-0000-4000-8000-000000000002', '50000000-0000-4000-8000-000000000007',
     'MTs', 'Bank Matematika MTs (Contoh)', 'Bank bersama unit MTs, data fiktif.',
     'unit', '60000000-0000-4000-8000-000000000002', '40000000-0000-4000-8000-000000000001')
ON CONFLICT (id) DO NOTHING;

INSERT INTO questions
    (id, bank_id, type, stem, options, correct_answer, explanation, difficulty, points, created_by) VALUES
    ('d0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000001',
     'multiple_choice',
     'مَا هُوَ أَوَّلُ أَرْكَانِ الْإِسْلَامِ؟ (Apa rukun Islam yang pertama?)',
     '[{"id":"A","text":"الشَّهَادَةُ (Syahadat)"},{"id":"B","text":"الصَّلَاةُ (Shalat)"},{"id":"C","text":"الزَّكَاةُ (Zakat)"},{"id":"D","text":"الصَّوْمُ (Puasa)"}]'::jsonb,
     '{"optionId":"A"}'::jsonb, 'Rukun Islam pertama adalah syahadat.', 'mudah', 1,
     '40000000-0000-4000-8000-000000000001'),
    ('d0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000001',
     'multiple_response', 'Yang termasuk rukun wudhu adalah …',
     '[{"id":"A","text":"Membasuh wajah"},{"id":"B","text":"Membasuh telinga"},{"id":"C","text":"Membasuh kedua tangan"},{"id":"D","text":"Berkumur"}]'::jsonb,
     '{"optionIds":["A","C"]}'::jsonb, 'Membasuh telinga dan berkumur adalah sunnah wudhu.', 'sedang', 2,
     '40000000-0000-4000-8000-000000000001'),
    ('d0000000-0000-4000-8000-000000000003', 'c0000000-0000-4000-8000-000000000001',
     'true_false', 'Puasa Ramadhan hukumnya wajib bagi Muslim yang mampu.',
     '[{"id":"true","text":"Benar"},{"id":"false","text":"Salah"}]'::jsonb,
     '{"value":true}'::jsonb, NULL, 'mudah', 1,
     '40000000-0000-4000-8000-000000000001'),
    ('d0000000-0000-4000-8000-000000000004', 'c0000000-0000-4000-8000-000000000001',
     'matching', 'Jodohkan istilah berikut dengan artinya.',
     '{"left":[{"id":"L1","text":"Shalat"},{"id":"L2","text":"Zakat"},{"id":"L3","text":"Haji"}],"right":[{"id":"R3","text":"Ibadah ke Baitullah"},{"id":"R2","text":"Mengeluarkan sebagian harta"},{"id":"R1","text":"Ibadah wajib lima waktu"}]}'::jsonb,
     '{"pairs":{"L1":"R1","L2":"R2","L3":"R3"}}'::jsonb, NULL, 'sedang', 3,
     '40000000-0000-4000-8000-000000000001'),
    ('d0000000-0000-4000-8000-000000000005', 'c0000000-0000-4000-8000-000000000001',
     'short_answer', 'Shalat wajib dalam sehari semalam ada … waktu.',
     '[]'::jsonb, '{"answers":["lima","5"]}'::jsonb, NULL, 'mudah', 1,
     '40000000-0000-4000-8000-000000000001'),
    ('d0000000-0000-4000-8000-000000000006', 'c0000000-0000-4000-8000-000000000001',
     'essay', 'Jelaskan hikmah puasa Ramadhan bagi kehidupan sehari-hari.',
     '[]'::jsonb, NULL, NULL, 'sedang', 5,
     '40000000-0000-4000-8000-000000000001'),
    ('d0000000-0000-4000-8000-000000000011', 'c0000000-0000-4000-8000-000000000002',
     'multiple_choice', 'Hasil dari (-7) + 12 adalah …',
     '[{"id":"A","text":"-5"},{"id":"B","text":"5"},{"id":"C","text":"19"},{"id":"D","text":"-19"}]'::jsonb,
     '{"optionId":"B"}'::jsonb, NULL, 'mudah', 1,
     '40000000-0000-4000-8000-000000000001'),
    ('d0000000-0000-4000-8000-000000000012', 'c0000000-0000-4000-8000-000000000002',
     'short_answer', 'Hasil dari 15 x 4 adalah …',
     '[]'::jsonb, '{"answers":["60"]}'::jsonb, NULL, 'mudah', 1,
     '40000000-0000-4000-8000-000000000001')
ON CONFLICT (id) DO NOTHING;

-- Ujian contoh masih draf: guru menerbitkannya untuk mendapat token.
INSERT INTO exams
    (id, institution_id, unit_id, subject_id, teacher_id, created_by, title,
     description, status, starts_at, ends_at, duration_minutes,
     shuffle_questions, shuffle_options, show_result) VALUES
    ('e0000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001',
     '20000000-0000-4000-8000-000000000002', '50000000-0000-4000-8000-000000000003',
     '60000000-0000-4000-8000-000000000002', '40000000-0000-4000-8000-000000000001',
     'Latihan Fikih MTs (Contoh)', 'Ujian contoh fiktif, masih draf.', 'draft',
     '2027-06-01T07:00:00+07:00', '2027-06-01T12:00:00+07:00', 30, TRUE, TRUE, 'immediate')
ON CONFLICT (id) DO NOTHING;

INSERT INTO exam_classes (exam_id, class_id) VALUES
    ('e0000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000002')
ON CONFLICT (exam_id, class_id) DO NOTHING;

INSERT INTO exam_questions
    (exam_id, question_id, position, type, stem, options, correct_answer,
     explanation, points, image_file_id)
SELECT 'e0000000-0000-4000-8000-000000000001', q.id,
       row_number() OVER (ORDER BY q.id), q.type, q.stem, q.options,
       q.correct_answer, q.explanation, q.points, q.image_file_id
FROM questions q
WHERE q.bank_id = 'c0000000-0000-4000-8000-000000000001'
ON CONFLICT (exam_id, position) DO NOTHING;

-- Buku nilai contoh (fiktif): MTs 7A Matematika dengan sumatif per TP
-- (Kurikulum Merdeka), tugas, SAS, dan satu komponen draf yang belum
-- dihitung; MI 1A Fikih satu komponen sumatif per TP. Nilai akhir belum
-- diterbitkan agar alur terbit/kunci bisa dicoba dari demo.
INSERT INTO grade_settings
    (id, institution_id, unit_id, class_id, subject_id, semester_id, teacher_id,
     kktp, rounding, empty_policy) VALUES
    ('f0000000-0000-4000-8000-000000000101', '10000000-0000-4000-8000-000000000001',
     '20000000-0000-4000-8000-000000000002', '70000000-0000-4000-8000-000000000002',
     '50000000-0000-4000-8000-000000000007', '31000000-0000-4000-8000-000000000001',
     '60000000-0000-4000-8000-000000000002', 75, 'integer', 'ignore'),
    ('f0000000-0000-4000-8000-000000000102', '10000000-0000-4000-8000-000000000001',
     '20000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000001',
     '50000000-0000-4000-8000-000000000003', '31000000-0000-4000-8000-000000000001',
     '60000000-0000-4000-8000-000000000001', 70, 'integer', 'ignore')
ON CONFLICT (class_id, subject_id, semester_id) DO NOTHING;

INSERT INTO grade_components
    (id, institution_id, unit_id, class_id, subject_id, semester_id, teacher_id,
     created_by, name, kind, weight, max_score, tp_label, kktp, source, status) VALUES
    ('f0000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001',
     '20000000-0000-4000-8000-000000000002', '70000000-0000-4000-8000-000000000002',
     '50000000-0000-4000-8000-000000000007', '31000000-0000-4000-8000-000000000001',
     '60000000-0000-4000-8000-000000000002', '40000000-0000-4000-8000-000000000001',
     'Sumatif TP Bilangan Bulat (Contoh)', 'sumatif_tp', 1, 100,
     'TP 3.1 Memahami bilangan bulat dan operasinya (contoh)', 70, 'manual', 'published'),
    ('f0000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001',
     '20000000-0000-4000-8000-000000000002', '70000000-0000-4000-8000-000000000002',
     '50000000-0000-4000-8000-000000000007', '31000000-0000-4000-8000-000000000001',
     '60000000-0000-4000-8000-000000000002', '40000000-0000-4000-8000-000000000001',
     'Tugas Latihan (Contoh)', 'tugas', 1, 100, NULL, NULL, 'manual', 'published'),
    ('f0000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000001',
     '20000000-0000-4000-8000-000000000002', '70000000-0000-4000-8000-000000000002',
     '50000000-0000-4000-8000-000000000007', '31000000-0000-4000-8000-000000000001',
     '60000000-0000-4000-8000-000000000002', '40000000-0000-4000-8000-000000000001',
     'SAS Ganjil (Contoh)', 'sas', 2, 100, NULL, NULL, 'manual', 'published'),
    ('f0000000-0000-4000-8000-000000000004', '10000000-0000-4000-8000-000000000001',
     '20000000-0000-4000-8000-000000000002', '70000000-0000-4000-8000-000000000002',
     '50000000-0000-4000-8000-000000000007', '31000000-0000-4000-8000-000000000001',
     '60000000-0000-4000-8000-000000000002', '40000000-0000-4000-8000-000000000001',
     'Kuis Formatif (Contoh, Draf)', 'formatif', 1, 100, NULL, NULL, 'manual', 'draft'),
    ('f0000000-0000-4000-8000-000000000011', '10000000-0000-4000-8000-000000000001',
     '20000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000001',
     '50000000-0000-4000-8000-000000000003', '31000000-0000-4000-8000-000000000001',
     '60000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000001',
     'Sumatif TP Rukun Islam (Contoh)', 'sumatif_tp', 1, 100,
     'TP 1.1 Mengenal rukun Islam (contoh)', 70, 'manual', 'published')
ON CONFLICT (id) DO NOTHING;

INSERT INTO grade_entries (component_id, student_id, score, entered_by) VALUES
    ('f0000000-0000-4000-8000-000000000001', '80000000-0000-4000-8000-000000000003', 80, '40000000-0000-4000-8000-000000000001'),
    ('f0000000-0000-4000-8000-000000000001', '80000000-0000-4000-8000-000000000004', 60, '40000000-0000-4000-8000-000000000001'),
    ('f0000000-0000-4000-8000-000000000002', '80000000-0000-4000-8000-000000000003', 90, '40000000-0000-4000-8000-000000000001'),
    ('f0000000-0000-4000-8000-000000000002', '80000000-0000-4000-8000-000000000004', 70, '40000000-0000-4000-8000-000000000001'),
    ('f0000000-0000-4000-8000-000000000003', '80000000-0000-4000-8000-000000000003', 85, '40000000-0000-4000-8000-000000000001'),
    ('f0000000-0000-4000-8000-000000000003', '80000000-0000-4000-8000-000000000004', 55, '40000000-0000-4000-8000-000000000001'),
    ('f0000000-0000-4000-8000-000000000004', '80000000-0000-4000-8000-000000000003', 100, '40000000-0000-4000-8000-000000000001'),
    ('f0000000-0000-4000-8000-000000000011', '80000000-0000-4000-8000-000000000001', 90, '40000000-0000-4000-8000-000000000001'),
    ('f0000000-0000-4000-8000-000000000011', '80000000-0000-4000-8000-000000000002', 80, '40000000-0000-4000-8000-000000000001')
ON CONFLICT (component_id, student_id) DO NOTHING;

-- Template RDM CONTOH FIKTIF (bukan format resmi) + pemetaannya, agar alur
-- pratinjau/ekspor kompatibel template RDM bisa dicoba dari demo. Satu
-- baris template sengaja siswa fiktif yang tidak ada di aplikasi dan satu
-- siswa aplikasi sengaja tidak ada di template, untuk melihat laporan
-- kecocokan.
INSERT INTO rdm_templates
    (id, institution_id, unit_id, semester_id, subject_id, name, sheet_name,
     header_row, headers, template_rows, sheets, is_example, created_by) VALUES
    ('f1000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001',
     '20000000-0000-4000-8000-000000000002', '31000000-0000-4000-8000-000000000001',
     '50000000-0000-4000-8000-000000000007',
     'Template RDM Contoh Fiktif — Bukan Format Resmi', 'Nilai MTK', 2,
     '["nisn","nama","rombel","tp_bilangan_bulat","kktp_tp","sas","nilai_akhir","predikat","deskripsi"]'::jsonb,
     '[["CONTOH FIKTIF — BUKAN FORMAT RESMI RDM",null,null,null,null,null,null,null,null],
       ["nisn","nama","rombel","tp_bilangan_bulat","kktp_tp","sas","nilai_akhir","predikat","deskripsi"],
       ["0000000003","Siswa Contoh Tiga","7A",null,null,null,null,null,null],
       ["0000000009","Siswa Fiktif Sembilan","7A",null,null,null,null,null,null]]'::jsonb,
     '[{"name":"Nilai MTK","rows":[["CONTOH FIKTIF — BUKAN FORMAT RESMI RDM",null,null,null,null,null,null,null,null],["nisn","nama","rombel","tp_bilangan_bulat","kktp_tp","sas","nilai_akhir","predikat","deskripsi"],["0000000003","Siswa Contoh Tiga","7A",null,null,null,null,null,null],["0000000009","Siswa Fiktif Sembilan","7A",null,null,null,null,null,null]]},
       {"name":"Petunjuk","rows":[["Template contoh fiktif untuk mencoba pemetaan kolom."],["Template sungguhan minta dari operator RDM madrasah Anda."]]}]'::jsonb,
     TRUE, '40000000-0000-4000-8000-000000000001')
ON CONFLICT (id) DO NOTHING;

INSERT INTO rdm_mappings
    (id, institution_id, unit_id, semester_id, subject_id, template_id,
     match_field, mapping, created_by, updated_by)
SELECT 'f2000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001',
       '20000000-0000-4000-8000-000000000002', '31000000-0000-4000-8000-000000000001',
       '50000000-0000-4000-8000-000000000007', 'f1000000-0000-4000-8000-000000000001',
       'nisn',
       '{"columns":[
          {"index":0,"header":"nisn","field":"nisn"},
          {"index":1,"header":"nama","field":"nama"},
          {"index":2,"header":"rombel","field":"rombel"},
          {"index":3,"header":"tp_bilangan_bulat","field":"component:f0000000-0000-4000-8000-000000000001"},
          {"index":4,"header":"kktp_tp","field":"component_kktp:f0000000-0000-4000-8000-000000000001"},
          {"index":5,"header":"sas","field":"sas"},
          {"index":6,"header":"nilai_akhir","field":"nilai_akhir"},
          {"index":7,"header":"predikat","field":"predikat"},
          {"index":8,"header":"deskripsi","field":"deskripsi"}
        ]}'::jsonb,
       '40000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000001'
WHERE NOT EXISTS (
    SELECT 1 FROM rdm_mappings
    WHERE id = 'f2000000-0000-4000-8000-000000000001'
       OR (unit_id = '20000000-0000-4000-8000-000000000002'
           AND semester_id = '31000000-0000-4000-8000-000000000001'
           AND subject_id = '50000000-0000-4000-8000-000000000007')
);

-- Pengumuman contoh (fiktif) Madrasah Contoh: satu untuk seluruh lembaga,
-- satu penting untuk orang tua+siswa MTs, satu wali kelas untuk rombel MI.
-- Sengaja tidak ada yang publish_at-nya baru-baru ini + penting untuk
-- orang tua seluruh lembaga, agar worker WhatsApp tidak mengirim apa pun
-- dari data contoh. Pengumuman penting MTs di bawah publish_at-nya jauh
-- di masa lalu (di luar jendela sapu 7 hari worker).
INSERT INTO announcements
    (id, institution_id, unit_id, class_id, target_roles, title, body,
     important, publish_at, expires_at, created_by) VALUES
    ('a1000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001',
     NULL, NULL, ARRAY['guardian', 'student', 'teacher'],
     'Selamat Datang di Madrasah Open (Contoh)',
     'Ini pengumuman contoh fiktif untuk seluruh lembaga. Pengumuman asli dibuat admin, kepala madrasah, atau wali kelas dari menu Pengumuman.',
     FALSE, '2026-07-13T07:00:00+07:00', NULL,
     '40000000-0000-4000-8000-000000000001'),
    ('a1000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001',
     '20000000-0000-4000-8000-000000000002', NULL, ARRAY['guardian', 'student'],
     'Jadwal Penilaian Tengah Semester MTs (Contoh)',
     'Pengumuman contoh fiktif: PTS MTs dilaksanakan sesuai jadwal yang dibagikan wali kelas. Mohon orang tua membantu ananda menyiapkan diri.',
     TRUE, '2026-07-13T07:00:00+07:00', NULL,
     '40000000-0000-4000-8000-000000000001'),
    ('a1000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000001',
     '20000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000001',
     ARRAY['guardian'],
     'Pengingat Buku Penghubung Rombel 1A (Contoh)',
     'Pengumuman contoh fiktif dari wali kelas: mohon buku penghubung ananda dibawa setiap hari Senin.',
     FALSE, '2026-07-13T07:00:00+07:00', NULL,
     '40000000-0000-4000-8000-000000000001')
ON CONFLICT (id) DO NOTHING;

-- Program Ramadhan contoh (fiktif) Madrasah Contoh: unit MTs dan MI pada
-- tahun ajaran aktif 2026/2027, Ramadhan 1448 H dengan tanggal contoh
-- Februari-Maret 2027. Tanggal ini CONTOH — madrasah wajib menyesuaikan
-- dengan penetapan awal Ramadhan/Idulfitri yang berlaku. Semua nama,
-- agenda, jurnal, dan capaian di bawah karangan untuk demo.
INSERT INTO ramadhan_programs
    (id, institution_id, unit_id, academic_year_id, hijri_year, title,
     start_date, end_date, hijri_offset, status, verification_mode, created_by)
VALUES
    ('a2000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001',
     '20000000-0000-4000-8000-000000000002', '30000000-0000-4000-8000-000000000001',
     1448, 'Ramadhan 1448 H MTs Madrasah Contoh (Contoh)',
     '2027-02-18', '2027-03-20', 0, 'active', 'guardian',
     '40000000-0000-4000-8000-000000000001'),
    ('a2000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001',
     '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000001',
     1448, 'Ramadhan 1448 H MI Madrasah Contoh (Contoh)',
     '2027-02-18', '2027-03-20', 0, 'active', 'guardian',
     '40000000-0000-4000-8000-000000000001')
ON CONFLICT (id) DO NOTHING;

INSERT INTO ramadhan_phases (id, program_id, kind, label, start_date, end_date) VALUES
    ('a2100000-0000-4000-8000-000000000001', 'a2000000-0000-4000-8000-000000000001', 'mandiri', 'Belajar mandiri di rumah (contoh)', '2027-02-18', '2027-02-20'),
    ('a2100000-0000-4000-8000-000000000002', 'a2000000-0000-4000-8000-000000000001', 'madrasah', 'Kegiatan Ramadhan di madrasah (contoh)', '2027-02-22', '2027-03-12'),
    ('a2100000-0000-4000-8000-000000000003', 'a2000000-0000-4000-8000-000000000001', 'libur', 'Libur Idulfitri (contoh)', '2027-03-15', '2027-03-24'),
    ('a2100000-0000-4000-8000-000000000004', 'a2000000-0000-4000-8000-000000000001', 'masuk', 'Masuk kembali (contoh)', '2027-03-29', '2027-03-31'),
    ('a2100000-0000-4000-8000-000000000011', 'a2000000-0000-4000-8000-000000000002', 'mandiri', 'Belajar mandiri di rumah (contoh)', '2027-02-18', '2027-02-20'),
    ('a2100000-0000-4000-8000-000000000012', 'a2000000-0000-4000-8000-000000000002', 'madrasah', 'Kegiatan Ramadhan di madrasah (contoh)', '2027-02-22', '2027-03-12'),
    ('a2100000-0000-4000-8000-000000000013', 'a2000000-0000-4000-8000-000000000002', 'libur', 'Libur Idulfitri (contoh)', '2027-03-15', '2027-03-24')
ON CONFLICT (id) DO NOTHING;

-- Peserta contoh: siswa MTs 7A dan MI 1A, jalur islami.
INSERT INTO ramadhan_participants (program_id, student_id, track) VALUES
    ('a2000000-0000-4000-8000-000000000001', '80000000-0000-4000-8000-000000000003', 'islami'),
    ('a2000000-0000-4000-8000-000000000001', '80000000-0000-4000-8000-000000000004', 'islami'),
    ('a2000000-0000-4000-8000-000000000002', '80000000-0000-4000-8000-000000000001', 'islami'),
    ('a2000000-0000-4000-8000-000000000002', '80000000-0000-4000-8000-000000000002', 'islami')
ON CONFLICT (program_id, student_id) DO NOTHING;

INSERT INTO ramadhan_events
    (id, program_id, class_id, kind, title, event_date, start_time, end_time,
     location, teacher_id, speaker_name, theme, description, audience, created_by)
VALUES
    ('a2200000-0000-4000-8000-000000000001', 'a2000000-0000-4000-8000-000000000001',
     NULL, 'dhuha', 'Dhuha berjamaah MTs (Contoh)', '2027-02-22', '06:45', '07:15',
     'Masjid madrasah (contoh)', '60000000-0000-4000-8000-000000000002', NULL, NULL,
     'Agenda contoh fiktif.', 'muslim', '40000000-0000-4000-8000-000000000001'),
    ('a2200000-0000-4000-8000-000000000002', 'a2000000-0000-4000-8000-000000000001',
     '70000000-0000-4000-8000-000000000002', 'tadarus', 'Tadarus kelompok 7A (Contoh)',
     '2027-02-22', '07:15', '08:00', 'Ruang 7A (contoh)',
     '60000000-0000-4000-8000-000000000003', NULL, 'Target juz 1 (contoh)',
     'Agenda contoh fiktif.', 'muslim', '40000000-0000-4000-8000-000000000001'),
    ('a2200000-0000-4000-8000-000000000003', 'a2000000-0000-4000-8000-000000000001',
     NULL, 'kajian', 'Kajian fiqih puasa (Contoh)', '2027-02-23', '08:00', '09:00',
     'Aula (contoh)', '60000000-0000-4000-8000-000000000002',
     'Ustaz Contoh (fiktif)', 'Fiqih puasa remaja (contoh)',
     'Agenda contoh fiktif.', 'muslim', '40000000-0000-4000-8000-000000000001'),
    ('a2200000-0000-4000-8000-000000000004', 'a2000000-0000-4000-8000-000000000001',
     NULL, 'buka_bersama', 'Buka bersama MTs (Contoh)', '2027-03-05', '17:00', '19:30',
     'Halaman madrasah (contoh)', '60000000-0000-4000-8000-000000000002', NULL, NULL,
     'Agenda contoh fiktif.', 'semua', '40000000-0000-4000-8000-000000000001'),
    ('a2200000-0000-4000-8000-000000000011', 'a2000000-0000-4000-8000-000000000002',
     NULL, 'dhuha', 'Dhuha berjamaah MI (Contoh)', '2027-02-22', '07:00', '07:30',
     'Musala MI (contoh)', '60000000-0000-4000-8000-000000000001', NULL, NULL,
     'Agenda contoh fiktif.', 'muslim', '40000000-0000-4000-8000-000000000001'),
    ('a2200000-0000-4000-8000-000000000012', 'a2000000-0000-4000-8000-000000000002',
     '70000000-0000-4000-8000-000000000001', 'hafalan',
     'Hafalan doa & surat pendek 1A (Contoh)', '2027-02-23', '07:30', '08:15',
     'Ruang 1A (contoh)', '60000000-0000-4000-8000-000000000001', NULL, NULL,
     'Agenda contoh fiktif.', 'muslim', '40000000-0000-4000-8000-000000000001')
ON CONFLICT (id) DO NOTHING;

INSERT INTO ramadhan_attendance (id, event_id, student_id, status, recorded_by) VALUES
    ('a2250000-0000-4000-8000-000000000001', 'a2200000-0000-4000-8000-000000000001',
     '80000000-0000-4000-8000-000000000003', 'hadir', '40000000-0000-4000-8000-000000000001'),
    ('a2250000-0000-4000-8000-000000000002', 'a2200000-0000-4000-8000-000000000001',
     '80000000-0000-4000-8000-000000000004', 'hadir', '40000000-0000-4000-8000-000000000001')
ON CONFLICT (event_id, student_id) DO NOTHING;

-- Kelompok tadarus contoh MTs: mentor Fatimah Contoh, anggota 7A.
INSERT INTO ramadhan_tadarus_groups
    (id, program_id, class_id, name, mentor_teacher_id, target_label,
     target_juz_from, target_juz_to, target_pages, created_by)
VALUES
    ('a2300000-0000-4000-8000-000000000001', 'a2000000-0000-4000-8000-000000000001',
     '70000000-0000-4000-8000-000000000002', 'Halaqah Contoh 7A (Contoh)',
     '60000000-0000-4000-8000-000000000003', 'Khatam juz 1-2 (contoh)',
     1, 2, NULL, '40000000-0000-4000-8000-000000000001')
ON CONFLICT (id) DO NOTHING;

INSERT INTO ramadhan_tadarus_members (group_id, student_id) VALUES
    ('a2300000-0000-4000-8000-000000000001', '80000000-0000-4000-8000-000000000003'),
    ('a2300000-0000-4000-8000-000000000001', '80000000-0000-4000-8000-000000000004')
ON CONFLICT (group_id, student_id) DO NOTHING;

INSERT INTO ramadhan_tadarus_records
    (id, group_id, student_id, record_date, juz, page_from, page_to, surah,
     ayat_from, ayat_to, note, recorded_by)
VALUES
    ('a2400000-0000-4000-8000-000000000001', 'a2300000-0000-4000-8000-000000000001',
     NULL, '2027-02-22', 1, 1, 5, 'Al-Baqarah', 1, 29,
     'Capaian kelompok contoh fiktif.', '40000000-0000-4000-8000-000000000001'),
    ('a2400000-0000-4000-8000-000000000002', 'a2300000-0000-4000-8000-000000000001',
     '80000000-0000-4000-8000-000000000003', '2027-02-23', 1, 6, 8,
     'Al-Baqarah', 30, 48, 'Capaian perorangan contoh fiktif.',
     '40000000-0000-4000-8000-000000000001')
ON CONFLICT (id) DO NOTHING;

-- Jurnal mutaba'ah contoh: dua siswa MTs beberapa hari (satu hari
-- 'berhalangan' tanpa catatan, sesuai aturan), satu anak MI dibantu
-- orang tua. Semua isi karangan.
INSERT INTO ramadhan_journals
    (id, program_id, student_id, journal_date, track, fasting, prayers,
     tarawih, tarawih_rakaat, kultum_theme, mosque_name, tadarus_surah,
     tadarus_ayat, sedekah, help_parents, kebaikan, refleksi,
     filled_by, filled_by_role)
VALUES
    ('a2500000-0000-4000-8000-000000000001', 'a2000000-0000-4000-8000-000000000001',
     '80000000-0000-4000-8000-000000000003', '2027-02-22', 'islami', 'penuh',
     '{"subuh":"jamaah","dzuhur":"jamaah","ashar":"sendiri","maghrib":"jamaah","isya":"jamaah"}'::jsonb,
     'jamaah', 11, 'Keutamaan puasa (contoh)', 'Masjid Contoh (fiktif)',
     'Al-Baqarah', '1-29', TRUE, TRUE,
     'Membantu menyiapkan buka puasa (contoh).', 'Hari pertama terasa ringan (contoh).',
     NULL, 'student'),
    ('a2500000-0000-4000-8000-000000000002', 'a2000000-0000-4000-8000-000000000001',
     '80000000-0000-4000-8000-000000000003', '2027-02-23', 'islami', 'penuh',
     '{"subuh":"jamaah","dzuhur":"jamaah","ashar":"jamaah","maghrib":"sendiri","isya":"jamaah"}'::jsonb,
     'jamaah', 11, NULL, 'Masjid Contoh (fiktif)', 'Al-Baqarah', '30-48',
     FALSE, TRUE, NULL, NULL, NULL, 'student'),
    ('a2500000-0000-4000-8000-000000000003', 'a2000000-0000-4000-8000-000000000001',
     '80000000-0000-4000-8000-000000000004', '2027-02-22', 'islami', 'penuh',
     '{"subuh":"sendiri","dzuhur":"jamaah","ashar":"sendiri","maghrib":"jamaah","isya":"sendiri"}'::jsonb,
     'sendiri', 8, NULL, NULL, 'Al-Kahfi', '1-10', TRUE, FALSE,
     NULL, NULL, NULL, 'student'),
    ('a2500000-0000-4000-8000-000000000004', 'a2000000-0000-4000-8000-000000000001',
     '80000000-0000-4000-8000-000000000004', '2027-02-23', 'islami', 'berhalangan',
     '{"subuh":"berhalangan","dzuhur":"berhalangan","ashar":"berhalangan","maghrib":"sendiri","isya":"sendiri"}'::jsonb,
     'berhalangan', NULL, NULL, NULL, NULL, NULL, NULL, TRUE,
     'Membantu orang tua di rumah (contoh).', NULL, NULL, 'student'),
    ('a2500000-0000-4000-8000-000000000011', 'a2000000-0000-4000-8000-000000000002',
     '80000000-0000-4000-8000-000000000001', '2027-02-22', 'islami', 'setengah',
     '{"subuh":"jamaah","dzuhur":"jamaah"}'::jsonb,
     NULL, NULL, NULL, 'Musala Contoh (fiktif)', 'Al-Ikhlas', '1-4',
     TRUE, TRUE, 'Berbagi takjil dengan tetangga (contoh).', NULL,
     NULL, 'guardian')
ON CONFLICT (program_id, student_id, journal_date) DO NOTHING;

-- Verifikasi pekanan contoh (fiktif) untuk jurnal Siswa Contoh Tiga.
INSERT INTO ramadhan_journal_verifications
    (id, program_id, student_id, week_start, verified_by, note)
VALUES
    ('a2600000-0000-4000-8000-000000000001', 'a2000000-0000-4000-8000-000000000001',
     '80000000-0000-4000-8000-000000000003', '2027-02-22',
     '40000000-0000-4000-8000-000000000001',
     'Verifikasi contoh fiktif; di pemakaian asli dilakukan orang tua dari portal.')
ON CONFLICT (program_id, student_id, week_start) DO NOTHING;

-- Tahun ajaran lampau contoh (fiktif) agar pemilih semester terbukti:
-- rombel 6A MTs tahun lalu, siswanya kini di 7A; nilai terbit + absensi lampau.
INSERT INTO academic_years (id, institution_id, name, starts_on, ends_on, is_active) VALUES
    ('30000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001',
     '2025/2026', '2025-07-14', '2026-06-20', FALSE)
ON CONFLICT (id) DO NOTHING;

INSERT INTO semesters (id, academic_year_id, name, starts_on, ends_on, is_active) VALUES
    ('31000000-0000-4000-8000-000000000003', '30000000-0000-4000-8000-000000000002', 'Ganjil', '2025-07-14', '2025-12-20', FALSE),
    ('31000000-0000-4000-8000-000000000004', '30000000-0000-4000-8000-000000000002', 'Genap',  '2026-01-05', '2026-06-20', FALSE)
ON CONFLICT (id) DO NOTHING;

INSERT INTO classes (id, unit_id, academic_year_id, name, grade_level, homeroom_teacher_id, capacity) VALUES
    ('70000000-0000-4000-8000-000000000004', '20000000-0000-4000-8000-000000000002', '30000000-0000-4000-8000-000000000002', '6A', 6, '60000000-0000-4000-8000-000000000002', 32)
ON CONFLICT (id) DO NOTHING;

INSERT INTO class_students (class_id, student_id, status, joined_at, left_at) VALUES
    ('70000000-0000-4000-8000-000000000004', '80000000-0000-4000-8000-000000000003', 'moved', '2025-07-14', '2026-06-20'),
    ('70000000-0000-4000-8000-000000000004', '80000000-0000-4000-8000-000000000004', 'moved', '2025-07-14', '2026-06-20')
ON CONFLICT (class_id, student_id) DO NOTHING;

INSERT INTO attendance_records (id, unit_id, class_id, student_id, attendance_date, source, status, note) VALUES
    ('71000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000002', '70000000-0000-4000-8000-000000000004', '80000000-0000-4000-8000-000000000003', '2026-03-02', 'daily', 'present', 'Absensi contoh semester lampau (fiktif).'),
    ('71000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000002', '70000000-0000-4000-8000-000000000004', '80000000-0000-4000-8000-000000000004', '2026-03-02', 'daily', 'present', 'Absensi contoh semester lampau (fiktif).')
ON CONFLICT (id) DO NOTHING;

INSERT INTO final_grades (id, institution_id, unit_id, class_id, subject_id, semester_id, student_id, final_score, predicate, description, incomplete, published) VALUES
    ('72000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000002', '70000000-0000-4000-8000-000000000004', '50000000-0000-4000-8000-000000000007', '31000000-0000-4000-8000-000000000004', '80000000-0000-4000-8000-000000000003', 88, 'B', 'Nilai contoh semester lampau (fiktif).', FALSE, TRUE),
    ('72000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000002', '70000000-0000-4000-8000-000000000004', '50000000-0000-4000-8000-000000000007', '31000000-0000-4000-8000-000000000004', '80000000-0000-4000-8000-000000000004', 91, 'A', 'Nilai contoh semester lampau (fiktif).', FALSE, TRUE)
ON CONFLICT (id) DO NOTHING;
