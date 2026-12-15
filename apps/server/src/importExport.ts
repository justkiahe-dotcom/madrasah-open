import crypto from 'node:crypto';
import { audit, hashPassword, requireRole, type CurrentUser } from './auth';
import { parseCsv, toCsv } from './csv';
import type { Db } from './db';
import { readExcelRows, writeExcel } from './excel';
import { ApiError } from './http';
import {
  ADMIN_ROLES,
  assertUnitVisible,
  friendlyDbError,
  institutionOrThrow,
  listClasses,
  listStudents,
  listSubjects,
  listTeachers,
  nullableStr,
  str,
  visibleUnitIds,
} from './master';

export type ImportKind = 'students' | 'teachers';
export type ExportKind = 'students' | 'teachers' | 'classes' | 'subjects';

export const TEMPLATE_COLUMNS: Record<ImportKind, string[]> = {
  students: [
    'nama', 'nisn', 'nis', 'unit', 'rombel', 'tanggal_lahir', 'jenis_kelamin',
    'alamat', 'nama_orang_tua', 'whatsapp_orang_tua', 'status',
  ],
  teachers: [
    'nama', 'nip', 'nuptk', 'unit', 'whatsapp', 'email', 'status_kepegawaian',
  ],
};

const TEMPLATE_EXAMPLES: Record<ImportKind, string[][]> = {
  students: [
    ['Ananda Contoh', '0012345678', 'MI-100', 'MI', '1A', '2019-05-17', 'L', 'Jl. Contoh No. 1', 'Orang Tua Contoh', '081200000001', 'aktif'],
  ],
  teachers: [
    ['Guru Contoh, S.Pd.I', '', '1234567890123456', 'MTs;MA', '081200000002', 'guru@example.invalid', 'GTY'],
  ],
};

const HEADER_ALIASES: Record<string, string> = {
  nama: 'nama', nama_siswa: 'nama', nama_guru: 'nama', nama_lengkap: 'nama',
  nisn: 'nisn', nis: 'nis', unit: 'unit', jenjang: 'unit', madrasah: 'unit',
  rombel: 'rombel', kelas: 'rombel', tanggal_lahir: 'tanggal_lahir',
  tgl_lahir: 'tanggal_lahir', jenis_kelamin: 'jenis_kelamin', jk: 'jenis_kelamin',
  alamat: 'alamat', nama_orang_tua: 'nama_orang_tua', orang_tua: 'nama_orang_tua',
  whatsapp_orang_tua: 'whatsapp_orang_tua', wa_orang_tua: 'whatsapp_orang_tua',
  status: 'status', nip: 'nip', nuptk: 'nuptk', whatsapp: 'whatsapp',
  wa: 'whatsapp', no_hp: 'whatsapp', email: 'email',
  status_kepegawaian: 'status_kepegawaian', kepegawaian: 'status_kepegawaian',
};

function normalizeHeader(header: string): string {
  const key = header
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return HEADER_ALIASES[key] ?? key;
}

export async function templateFile(
  kind: ImportKind,
  format: string,
): Promise<{ buffer: Buffer; contentType: string; filename: string }> {
  const headers = TEMPLATE_COLUMNS[kind];
  const examples = TEMPLATE_EXAMPLES[kind];
  const base = kind === 'students' ? 'template-impor-siswa' : 'template-impor-guru';
  if (format === 'xlsx') {
    return {
      buffer: await writeExcel(kind === 'students' ? 'Siswa' : 'Guru', headers, examples),
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      filename: `${base}.xlsx`,
    };
  }
  return {
    buffer: Buffer.from(toCsv(headers, examples), 'utf8'),
    contentType: 'text/csv; charset=utf-8',
    filename: `${base}.csv`,
  };
}

interface UnitRow { id: string; level: string; name: string; code: string }
interface ClassRow { id: string; unit_id: string; name: string }

interface PreviewRow {
  rowNumber: number;
  data: Record<string, string>;
  valid: boolean;
  errors: string[];
  warnings: string[];
  resolved: Record<string, unknown>;
}

async function parseUpload(
  buffer: Buffer,
  format: string,
  filename: string,
): Promise<string[][]> {
  const isExcel = format === 'xlsx' || /\.xlsx$/i.test(filename);
  try {
    return isExcel ? await readExcelRows(buffer) : parseCsv(buffer.toString('utf8'));
  } catch {
    throw new ApiError(
      400,
      'invalid_file',
      'Berkas tidak bisa dibaca. Gunakan template CSV atau Excel (.xlsx) yang disediakan.',
    );
  }
}

function rowsToRecords(rows: string[][]): Array<{ rowNumber: number; data: Record<string, string> }> {
  if (rows.length === 0) {
    throw new ApiError(400, 'invalid_file', 'Berkas kosong. Gunakan template yang disediakan.');
  }
  const headers = rows[0].map(normalizeHeader);
  if (!headers.includes('nama')) {
    throw new ApiError(
      400,
      'invalid_file',
      'Kolom "nama" tidak ditemukan. Gunakan template impor yang disediakan.',
    );
  }
  return rows.slice(1).map((row, index) => {
    const data: Record<string, string> = {};
    headers.forEach((header, column) => {
      data[header] = (row[column] ?? '').trim();
    });
    return { rowNumber: index + 2, data };
  });
}

function findUnit(units: UnitRow[], value: string): UnitRow | undefined {
  const key = value.trim().toLowerCase();
  return units.find(
    (unit) =>
      unit.code.toLowerCase() === key ||
      unit.level.toLowerCase() === key ||
      unit.name.toLowerCase() === key ||
      unit.id === value.trim(),
  );
}

const STATUS_MAP: Record<string, string> = {
  aktif: 'active', active: 'active', lulus: 'graduated', graduated: 'graduated',
  pindah: 'transferred', transferred: 'transferred', keluar: 'dropped', dropped: 'dropped',
};

async function buildPreview(
  db: Db,
  user: CurrentUser,
  kind: ImportKind,
  buffer: Buffer,
  format: string,
  filename: string,
): Promise<{ rows: PreviewRow[]; summary: Record<string, number> }> {
  requireRole(user, ADMIN_ROLES);
  const institutionId = await institutionOrThrow(db, user);
  const visible = await visibleUnitIds(db, user);
  const units = (
    await db.query<UnitRow>(
      'SELECT id, level, name, code FROM units WHERE institution_id = $1 AND is_active',
      [institutionId],
    )
  ).rows;
  const records = rowsToRecords(await parseUpload(buffer, format, filename));
  if (records.length > 2000) {
    throw new ApiError(400, 'invalid_file', 'Maksimal 2.000 baris per impor. Pecah berkasnya.');
  }

  const rows: PreviewRow[] = [];
  if (kind === 'students') {
    const classes = (
      await db.query<ClassRow>(
        `SELECT c.id, c.unit_id, c.name FROM classes c
         JOIN units u ON u.id = c.unit_id
         JOIN academic_years ay ON ay.id = c.academic_year_id AND ay.is_active
         WHERE u.institution_id = $1`,
        [institutionId],
      )
    ).rows;
    const existingNisn = new Set(
      (
        await db.query<{ nisn: string }>(
          'SELECT nisn FROM students WHERE nisn IS NOT NULL',
        )
      ).rows.map((row) => row.nisn),
    );
    const seenNisn = new Set<string>();
    for (const record of records) {
      const errors: string[] = [];
      const warnings: string[] = [];
      const data = record.data;
      if (!data.nama) errors.push('Nama siswa kosong.');
      const unit = data.unit ? findUnit(units, data.unit) : undefined;
      if (!data.unit) errors.push('Unit kosong (isi MI, MTs, atau MA).');
      else if (!unit) errors.push(`Unit "${data.unit}" tidak ditemukan.`);
      else if (visible !== null && !visible.includes(unit.id)) {
        errors.push('Unit di luar cakupan Anda.');
      }
      let classId: string | null = null;
      if (data.rombel && unit) {
        const klass = classes.find(
          (item) => item.unit_id === unit.id && item.name.toLowerCase() === data.rombel.toLowerCase(),
        );
        if (!klass) errors.push(`Rombel "${data.rombel}" tidak ditemukan di unit ${unit.level}. Buat rombelnya dulu.`);
        else classId = klass.id;
      }
      if (data.nisn && !/^\d{6,20}$/.test(data.nisn)) {
        errors.push('NISN harus berupa angka.');
      }
      if (data.nisn && existingNisn.has(data.nisn)) {
        errors.push(`NISN ${data.nisn} sudah ada di data siswa (duplikat).`);
      }
      if (data.nisn && seenNisn.has(data.nisn)) {
        errors.push(`NISN ${data.nisn} muncul lebih dari sekali di berkas ini.`);
      }
      if (data.nisn) seenNisn.add(data.nisn);
      if (!data.nisn) warnings.push('Tanpa NISN: akun siswa tidak bisa dibuat otomatis.');
      const genderRaw = (data.jenis_kelamin ?? '').toUpperCase();
      const gender = genderRaw.startsWith('L') ? 'L' : genderRaw.startsWith('P') ? 'P' : '';
      if (data.jenis_kelamin && !gender) errors.push('Jenis kelamin harus L atau P.');
      if (data.tanggal_lahir && !/^\d{4}-\d{2}-\d{2}$/.test(data.tanggal_lahir)) {
        errors.push('Tanggal lahir harus format YYYY-MM-DD (contoh 2019-05-17).');
      }
      const status = STATUS_MAP[(data.status || 'aktif').toLowerCase()];
      if (!status) errors.push(`Status "${data.status}" tidak dikenal (aktif/lulus/pindah/keluar).`);
      rows.push({
        rowNumber: record.rowNumber,
        data,
        valid: errors.length === 0,
        errors,
        warnings,
        resolved: {
          unitId: unit?.id ?? null,
          unitLevel: unit?.level ?? null,
          classId,
          gender: gender || null,
          status: status ?? 'active',
        },
      });
    }
  } else {
    for (const record of records) {
      const errors: string[] = [];
      const warnings: string[] = [];
      const data = record.data;
      if (!data.nama) errors.push('Nama guru kosong.');
      const unitValues = (data.unit ?? '')
        .split(/[;,]/)
        .map((value) => value.trim())
        .filter(Boolean);
      const unitIds: string[] = [];
      if (unitValues.length === 0) warnings.push('Tanpa unit: guru belum terhubung ke MI/MTs/MA.');
      for (const value of unitValues) {
        const unit = findUnit(units, value);
        if (!unit) errors.push(`Unit "${value}" tidak ditemukan.`);
        else if (visible !== null && !visible.includes(unit.id)) {
          errors.push('Unit di luar cakupan Anda.');
        } else unitIds.push(unit.id);
      }
      if (data.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)) {
        errors.push('Alamat email tidak valid.');
      }
      rows.push({
        rowNumber: record.rowNumber,
        data,
        valid: errors.length === 0,
        errors,
        warnings,
        resolved: { unitIds },
      });
    }
  }

  return {
    rows,
    summary: {
      total: rows.length,
      valid: rows.filter((row) => row.valid).length,
      invalid: rows.filter((row) => !row.valid).length,
    },
  };
}

export async function importPreview(
  db: Db,
  user: CurrentUser,
  kind: ImportKind,
  buffer: Buffer,
  format: string,
  filename: string,
) {
  const preview = await buildPreview(db, user, kind, buffer, format, filename);
  return {
    summary: preview.summary,
    rows: preview.rows.map(({ resolved, ...row }) => ({ ...row, resolved })),
  };
}

function initialPassword(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  return Array.from(crypto.randomBytes(10))
    .map((byte) => alphabet[byte % alphabet.length])
    .join('');
}

export async function importConfirm(
  db: Db,
  user: CurrentUser,
  kind: ImportKind,
  buffer: Buffer,
  format: string,
  filename: string,
  createAccounts: boolean,
) {
  const preview = await buildPreview(db, user, kind, buffer, format, filename);
  const institutionId = await institutionOrThrow(db, user);
  const validRows = preview.rows.filter((row) => row.valid);
  const credentials: Array<{ nama: string; username: string; initialPassword: string }> = [];
  let imported = 0;

  try {
    await db.transaction(async (tx) => {
      for (const row of validRows) {
        if (kind === 'students') {
          const unitId = String(row.resolved.unitId);
          const created = await tx.query<{ id: string }>(
            `INSERT INTO students (unit_id, full_name, nisn, nis, birth_date, gender, address, status)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
            [
              unitId,
              row.data.nama,
              nullableStr(row.data.nisn),
              nullableStr(row.data.nis),
              nullableStr(row.data.tanggal_lahir),
              row.resolved.gender,
              nullableStr(row.data.alamat),
              row.resolved.status,
            ],
          );
          const studentId = created.rows[0].id;
          if (row.resolved.classId) {
            await tx.query(
              `INSERT INTO class_students (class_id, student_id, status)
               VALUES ($1, $2, 'active') ON CONFLICT DO NOTHING`,
              [row.resolved.classId, studentId],
            );
          }
          if (row.data.nama_orang_tua || row.data.whatsapp_orang_tua) {
            let guardianId: string | null = null;
            if (row.data.whatsapp_orang_tua) {
              const byPhone = await tx.query<{ id: string }>(
                `SELECT id FROM guardians
                 WHERE institution_id = $1 AND phone_whatsapp = $2 LIMIT 1`,
                [institutionId, row.data.whatsapp_orang_tua],
              );
              guardianId = byPhone.rows[0]?.id ?? null;
            }
            if (!guardianId) {
              const guardian = await tx.query<{ id: string }>(
                `INSERT INTO guardians (institution_id, full_name, phone_whatsapp)
                 VALUES ($1, $2, $3) RETURNING id`,
                [
                  institutionId,
                  row.data.nama_orang_tua || 'Orang Tua/Wali',
                  nullableStr(row.data.whatsapp_orang_tua),
                ],
              );
              guardianId = guardian.rows[0].id;
            }
            await tx.query(
              `INSERT INTO student_guardians (student_id, guardian_id, relationship, is_primary)
               VALUES ($1, $2, 'orang_tua', TRUE) ON CONFLICT DO NOTHING`,
              [studentId, guardianId],
            );
          }
          if (createAccounts) {
            const username = row.data.nisn || row.data.nis;
            if (username) {
              const existing = await tx.query(
                `SELECT id FROM users
                 WHERE institution_id = $1 AND lower(username) = lower($2)`,
                [institutionId, username],
              );
              if (existing.rows.length === 0) {
                const password = initialPassword();
                const account = await tx.query<{ id: string }>(
                  `INSERT INTO users (institution_id, unit_id, username, password_hash, display_name, role, must_change_password)
                   VALUES ($1, $2, $3, $4, $5, 'student', TRUE) RETURNING id`,
                  [institutionId, unitId, username, await hashPassword(password), row.data.nama],
                );
                await tx.query('UPDATE students SET user_id = $1 WHERE id = $2', [
                  account.rows[0].id,
                  studentId,
                ]);
                credentials.push({ nama: row.data.nama, username, initialPassword: password });
              }
            }
          }
        } else {
          const created = await tx.query<{ id: string }>(
            `INSERT INTO teachers (institution_id, full_name, nip, nuptk, phone_whatsapp, email, employment_status)
             VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
            [
              institutionId,
              row.data.nama,
              nullableStr(row.data.nip),
              nullableStr(row.data.nuptk),
              nullableStr(row.data.whatsapp),
              nullableStr(row.data.email),
              nullableStr(row.data.status_kepegawaian),
            ],
          );
          const unitIds = row.resolved.unitIds as string[];
          for (const [index, unitId] of unitIds.entries()) {
            await tx.query(
              `INSERT INTO teacher_units (teacher_id, unit_id, is_primary)
               VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
              [created.rows[0].id, unitId, index === 0],
            );
          }
        }
        imported++;
      }
    });
  } catch (error) {
    throw friendlyDbError(error);
  }

  await audit(db, user, 'import', kind === 'students' ? 'student' : 'teacher', null, null, {
    imported,
    skipped: preview.summary.invalid,
    accountsCreated: credentials.length,
  });
  return {
    imported,
    skipped: preview.summary.invalid,
    summary: preview.summary,
    rows: preview.rows.filter((row) => !row.valid),
    credentials,
  };
}

/* ---------------- Ekspor ---------------- */

const EXPORT_DEFS: Record<
  ExportKind,
  { sheet: string; headers: string[]; pick: (row: Record<string, unknown>) => unknown[] }
> = {
  students: {
    sheet: 'Siswa',
    headers: TEMPLATE_COLUMNS.students,
    pick: (row) => [
      row.fullName, row.nisn, row.nis, row.unitLevel, row.className, row.birthDate,
      row.gender, row.address, row.guardianName, row.guardianWhatsapp, row.status,
    ],
  },
  teachers: {
    sheet: 'Guru',
    headers: TEMPLATE_COLUMNS.teachers,
    pick: (row) => [
      row.fullName, row.nip, row.nuptk, row.unitNames, row.phoneWhatsapp,
      row.email, row.employmentStatus,
    ],
  },
  classes: {
    sheet: 'Rombel',
    headers: ['unit', 'tahun_ajaran', 'nama_rombel', 'tingkat', 'wali_kelas', 'kapasitas', 'jumlah_siswa'],
    pick: (row) => [
      row.unitName, row.academicYearName, row.name, row.gradeLevel,
      row.homeroomTeacherName, row.capacity, row.studentCount,
    ],
  },
  subjects: {
    sheet: 'Mata Pelajaran',
    headers: ['kode', 'nama', 'kategori', 'jenjang', 'aktif'],
    pick: (row) => [
      row.code, row.name, row.category,
      Array.isArray(row.levels) ? row.levels.join(';') : row.levels,
      row.isActive ? 'ya' : 'tidak',
    ],
  },
};

export async function exportMaster(
  db: Db,
  user: CurrentUser,
  kind: ExportKind,
  format: string,
  url: URL,
): Promise<{ buffer: Buffer; contentType: string; filename: string }> {
  requireRole(user, [...ADMIN_ROLES, 'principal', 'vice_curriculum']);
  const exportUrl = new URL(url.toString());
  exportUrl.searchParams.set('page', '1');
  exportUrl.searchParams.set('pageSize', '100');

  // Ambil semua halaman agar ekspor tidak terpotong 100 baris pertama.
  const fetchAll = async (
    list: (db: Db, user: CurrentUser, url: URL) => Promise<{ data: unknown[]; total: number }>,
  ): Promise<Array<Record<string, unknown>>> => {
    const all: Array<Record<string, unknown>> = [];
    let page = 1;
    for (;;) {
      exportUrl.searchParams.set('page', String(page));
      const result = await list(db, user, exportUrl);
      all.push(...(result.data as Array<Record<string, unknown>>));
      if (all.length >= result.total || result.data.length === 0) break;
      page++;
    }
    return all;
  };

  const rows =
    kind === 'students'
      ? await fetchAll(listStudents)
      : kind === 'teachers'
        ? await fetchAll(listTeachers)
        : kind === 'classes'
          ? await fetchAll(listClasses)
          : await fetchAll(listSubjects);

  const def = EXPORT_DEFS[kind];
  const values = rows.map(def.pick);
  await audit(db, user, 'export', kind, null, null, { rows: values.length, format });
  const base = `data-${kind === 'students' ? 'siswa' : kind === 'teachers' ? 'guru' : kind === 'classes' ? 'rombel' : 'mata-pelajaran'}`;
  if (format === 'xlsx') {
    return {
      buffer: await writeExcel(def.sheet, def.headers, values),
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      filename: `${base}.xlsx`,
    };
  }
  return {
    buffer: Buffer.from(toCsv(def.headers, values), 'utf8'),
    contentType: 'text/csv; charset=utf-8',
    filename: `${base}.csv`,
  };
}

export function assertImportKind(value: string): ImportKind {
  if (value !== 'students' && value !== 'teachers') {
    throw new ApiError(404, 'not_found', 'Jenis impor tidak ditemukan.');
  }
  return value;
}

export function assertExportKind(value: string): ExportKind {
  if (!['students', 'teachers', 'classes', 'subjects'].includes(value)) {
    throw new ApiError(404, 'not_found', 'Jenis ekspor tidak ditemukan.');
  }
  return value as ExportKind;
}

export { str };
