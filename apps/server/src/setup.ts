import { hashPassword, validatePassword } from './auth';
import type { Db } from './db';
import { ApiError } from './http';

export interface InitialSetupInput {
  institutionName: string;
  unitLevel: 'MI' | 'MTs' | 'MA';
  unitName: string;
  unitCode: string;
  adminUsername: string;
  adminDisplayName: string;
  adminPassword: string;
  academicYearName?: string;
  academicYearStartsOn?: string;
  academicYearEndsOn?: string;
}

const SUBJECTS: Array<[string, string, string, string[]]> = [
  ['QH', "Al-Qur'an Hadis", 'pai', ['MI', 'MTs', 'MA']],
  ['AA', 'Akidah Akhlak', 'pai', ['MI', 'MTs', 'MA']],
  ['FK', 'Fikih', 'pai', ['MI', 'MTs', 'MA']],
  ['SKI', 'Sejarah Kebudayaan Islam', 'pai', ['MI', 'MTs', 'MA']],
  ['BA', 'Bahasa Arab', 'pai', ['MI', 'MTs', 'MA']],
  ['BIN', 'Bahasa Indonesia', 'general', ['MI', 'MTs', 'MA']],
  ['MTK', 'Matematika', 'general', ['MI', 'MTs', 'MA']],
  ['BIG', 'Bahasa Inggris', 'general', ['MTs', 'MA']],
  ['IPA', 'Ilmu Pengetahuan Alam', 'general', ['MI', 'MTs']],
  ['IPS', 'Ilmu Pengetahuan Sosial', 'general', ['MI', 'MTs']],
];

function required(value: string, label: string): string {
  const text = value.trim();
  if (!text) throw new ApiError(400, 'validation', `${label} wajib diisi.`);
  return text;
}

function defaultAcademicYear(now = new Date()): {
  name: string;
  startsOn: string;
  endsOn: string;
  activeSemester: 'Ganjil' | 'Genap';
} {
  const year = now.getUTCFullYear();
  const startYear = now.getUTCMonth() >= 6 ? year : year - 1;
  return {
    name: `${startYear}/${startYear + 1}`,
    startsOn: `${startYear}-07-01`,
    endsOn: `${startYear + 1}-06-30`,
    activeSemester: now.getUTCMonth() >= 6 ? 'Ganjil' : 'Genap',
  };
}

/**
 * Setup produksi pertama. Hanya boleh jalan pada database yang benar-benar
 * belum mempunyai lembaga dan pengguna, sehingga tidak bisa dipakai untuk
 * mengambil alih instalasi yang sudah berjalan.
 */
export async function createInitialSetup(db: Db, input: InitialSetupInput) {
  const institutionName = required(input.institutionName, 'Nama lembaga');
  const unitName = required(input.unitName, 'Nama unit');
  const unitCode = required(input.unitCode, 'Kode unit').toUpperCase();
  const adminUsername = required(input.adminUsername, 'Nama pengguna admin');
  const adminDisplayName = required(input.adminDisplayName, 'Nama admin');
  if (!['MI', 'MTs', 'MA'].includes(input.unitLevel)) {
    throw new ApiError(400, 'validation', 'Jenjang unit harus MI, MTs, atau MA.');
  }
  if (!/^[A-Za-z0-9._-]{3,64}$/.test(adminUsername)) {
    throw new ApiError(
      400,
      'validation',
      'Nama pengguna admin harus 3-64 karakter huruf, angka, titik, garis bawah, atau strip.',
    );
  }
  const password = validatePassword(input.adminPassword);
  if (password.length < 12) {
    throw new ApiError(400, 'validation', 'Kata sandi admin pertama minimal 12 karakter.');
  }
  const fallbackYear = defaultAcademicYear();
  const academicYearName = input.academicYearName?.trim() || fallbackYear.name;
  const startsOn = input.academicYearStartsOn?.trim() || fallbackYear.startsOn;
  const endsOn = input.academicYearEndsOn?.trim() || fallbackYear.endsOn;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startsOn) || !/^\d{4}-\d{2}-\d{2}$/.test(endsOn)) {
    throw new ApiError(400, 'validation', 'Tanggal tahun ajaran harus format YYYY-MM-DD.');
  }
  if (endsOn <= startsOn) {
    throw new ApiError(400, 'validation', 'Tanggal selesai tahun ajaran harus setelah tanggal mulai.');
  }

  const passwordHash = await hashPassword(password);
  return db.transaction(async (tx) => {
    // Kunci transaksi setup agar dua proses tidak membuat admin pertama bersamaan.
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
      'madrasah-open-initial-setup',
    ]);
    const existing = await tx.query<{ institutions: string; users: string }>(
      `SELECT
         (SELECT count(*) FROM institutions) AS institutions,
         (SELECT count(*) FROM users) AS users`,
    );
    if (Number(existing.rows[0].institutions) > 0 || Number(existing.rows[0].users) > 0) {
      throw new ApiError(
        409,
        'setup_already_done',
        'Setup pertama sudah dilakukan. Setup tidak bisa dijalankan lagi.',
      );
    }

    const institution = await tx.query<{ id: string }>(
      'INSERT INTO institutions (name) VALUES ($1) RETURNING id',
      [institutionName],
    );
    const institutionId = institution.rows[0].id;
    const unit = await tx.query<{ id: string }>(
      `INSERT INTO units (institution_id, level, name, code)
       VALUES ($1, $2, $3, $4) RETURNING id`,
      [institutionId, input.unitLevel, unitName, unitCode],
    );
    const academicYear = await tx.query<{ id: string }>(
      `INSERT INTO academic_years (institution_id, name, starts_on, ends_on, is_active)
       VALUES ($1, $2, $3, $4, TRUE) RETURNING id`,
      [institutionId, academicYearName, startsOn, endsOn],
    );
    const startMs = Date.parse(`${startsOn}T00:00:00Z`);
    const endMs = Date.parse(`${endsOn}T00:00:00Z`);
    const midpoint = new Date(startMs + Math.floor((endMs - startMs) / 2));
    const ganjilEndsOn = midpoint.toISOString().slice(0, 10);
    const genapStartsOn = new Date(midpoint.getTime() + 24 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 10);
    await tx.query(
      `INSERT INTO semesters (academic_year_id, name, starts_on, ends_on, is_active)
       VALUES
         ($1, 'Ganjil', $2, $3, $5),
         ($1, 'Genap', $4, $6, NOT $5)`,
      [
        academicYear.rows[0].id,
        startsOn,
        ganjilEndsOn,
        genapStartsOn,
        fallbackYear.activeSemester === 'Ganjil',
        endsOn,
      ],
    );
    for (const [code, name, category, levels] of SUBJECTS) {
      await tx.query(
        `INSERT INTO subjects (institution_id, code, name, category, levels)
         VALUES ($1, $2, $3, $4, $5)`,
        [institutionId, code, name, category, levels],
      );
    }
    const admin = await tx.query<{ id: string }>(
      `INSERT INTO users
         (institution_id, username, password_hash, display_name, role, must_change_password)
       VALUES ($1, $2, $3, $4, 'madrasah_admin', FALSE)
       RETURNING id`,
      [institutionId, adminUsername, passwordHash, adminDisplayName],
    );
    await tx.query(
      `INSERT INTO audit_logs (institution_id, unit_id, actor_user_id, action, entity_type, entity_id)
       VALUES ($1, $2, $3, 'initial_setup', 'institution', $4)`,
      [institutionId, unit.rows[0].id, admin.rows[0].id, institutionId],
    );
    return {
      institutionId,
      unitId: unit.rows[0].id,
      academicYearId: academicYear.rows[0].id,
      adminUserId: admin.rows[0].id,
      adminUsername,
    };
  });
}
