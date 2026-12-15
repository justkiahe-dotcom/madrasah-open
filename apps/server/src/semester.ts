import { requireRole, type CurrentUser } from './auth';
import type { Db } from './db';
import { ApiError } from './http';

/*
 * Semester: daftar, tahun ajaran baru, aktivasi, buka/tutup kunci, promosi
 * rombel, dan helper bersama filter baca per semester terpilih.
 *
 * Aturan pokok:
 * - Semua peran yang sudah masuk boleh melihat daftar semester lembaganya
 *   (termasuk bendahara, hanya daftar). Admin sistem tanpa lembaga melihat
 *   lembaga pertama di instalasi ini.
 * - Hanya admin (system_admin/madrasah_admin) yang membuat tahun ajaran,
 *   mengaktifkan semester, membuka kunci, dan mempromosikan rombel.
 * - Semester non-aktif yang terkunci hanya bisa dilihat: guard tulis di
 *   app.ts menolak ubah-data yang membawa header x-selected-semester-id
 *   menunjuk semester itu (lihat assertSemesterWritable).
 * - Filter baca semesterId hanya berlaku bila parameternya ada; tanpa
 *   parameter perilaku lama persis.
 */

export interface SemesterInfo {
  id: string;
  name: string;
  startsOn: string;
  endsOn: string;
  isActive: boolean;
  isUnlocked: boolean;
  academicYearId: string;
  academicYearName: string;
  academicYearIsActive: boolean;
  label: string;
}

const ADMIN_ROLES = ['system_admin', 'madrasah_admin'] as const;

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

const SEMESTER_SELECT = `
  s.id, s.name,
  to_char(s.starts_on, 'YYYY-MM-DD') AS "startsOn",
  to_char(s.ends_on, 'YYYY-MM-DD') AS "endsOn",
  s.is_active AS "isActive", s.is_unlocked AS "isUnlocked",
  ay.id AS "academicYearId", ay.name AS "academicYearName",
  ay.is_active AS "academicYearIsActive"`;
const SEMESTER_FROM = `
  FROM semesters s
  JOIN academic_years ay ON ay.id = s.academic_year_id`;

function toSemesterInfo(row: Record<string, unknown>): SemesterInfo {
  const name = String(row.name);
  const academicYearName = String(row.academicYearName);
  return {
    id: String(row.id),
    name,
    startsOn: String(row.startsOn),
    endsOn: String(row.endsOn),
    isActive: Boolean(row.isActive),
    isUnlocked: Boolean(row.isUnlocked),
    academicYearId: String(row.academicYearId),
    academicYearName,
    academicYearIsActive: Boolean(row.academicYearIsActive),
    label: `Semester ${name} ${academicYearName}`,
  };
}

/** Semester efektif aktif: semester dan tahun ajarannya sama-sama aktif. */
export function isEffectiveActiveSemester(semester: SemesterInfo): boolean {
  return semester.isActive && semester.academicYearIsActive;
}

/**
 * Lembaga efektif untuk urusan semester. Pengguna berlembaga memakai
 * lembaganya; admin sistem tanpa lembaga memakai lembaga pertama.
 * Peran lain tanpa lembaga tidak diberi lembaga tebakan (null).
 */
export async function semesterInstitutionId(
  db: Db,
  user: CurrentUser,
): Promise<string | null> {
  if (user.institutionId) return user.institutionId;
  if (user.role !== 'system_admin') return null;
  const result = await db.query<{ id: string }>(
    'SELECT id FROM institutions ORDER BY created_at, id LIMIT 1',
  );
  return result.rows[0]?.id ?? null;
}

async function institutionOrThrow(db: Db, user: CurrentUser): Promise<string> {
  const institutionId = await semesterInstitutionId(db, user);
  if (!institutionId) {
    throw new ApiError(
      409,
      'setup_required',
      'Lembaga belum dibuat. Buat lembaga terlebih dahulu sebelum mengatur semester.',
    );
  }
  return institutionId;
}

async function auditSemester(
  db: Db,
  user: CurrentUser,
  institutionId: string,
  action: string,
  entityType: string,
  entityId: string | null,
  before: unknown,
  after: unknown,
): Promise<void> {
  await db.query(
    `INSERT INTO audit_logs
       (institution_id, unit_id, actor_user_id, action, entity_type, entity_id, before_data, after_data)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb)`,
    [
      institutionId,
      user.unitId,
      user.id,
      action,
      entityType,
      entityId,
      before === null || before === undefined ? null : JSON.stringify(before),
      after === null || after === undefined ? null : JSON.stringify(after),
    ],
  );
}

/**
 * Selesaikan semesterId pilihan pengguna. Kosong -> null (perilaku lama).
 * Tidak ditemukan / bukan lembaga pengguna -> 404, tidak membocorkan
 * keberadaan semester lembaga lain.
 */
export async function resolveSemester(
  db: Db,
  user: CurrentUser,
  semesterIdInput: unknown,
): Promise<SemesterInfo | null> {
  const semesterId = text(semesterIdInput);
  if (!semesterId) return null;
  if (!isUuid(semesterId)) {
    throw new ApiError(404, 'not_found', 'Semester tidak ditemukan.');
  }
  const institutionId = await semesterInstitutionId(db, user);
  if (!institutionId) {
    throw new ApiError(404, 'not_found', 'Semester tidak ditemukan.');
  }
  const result = await db.query(
    `SELECT ${SEMESTER_SELECT} ${SEMESTER_FROM}
     WHERE s.id = $1 AND ay.institution_id = $2`,
    [semesterId, institutionId],
  );
  if (!result.rows[0]) {
    throw new ApiError(404, 'not_found', 'Semester tidak ditemukan.');
  }
  return toSemesterInfo(result.rows[0] as Record<string, unknown>);
}

/** resolveSemester dari parameter query semesterId (bila ada). */
export async function resolveSemesterFromUrl(
  db: Db,
  user: CurrentUser,
  url: URL,
): Promise<SemesterInfo | null> {
  if (!url.searchParams.has('semesterId')) return null;
  return resolveSemester(db, user, url.searchParams.get('semesterId'));
}

/* ---------- Potongan SQL rentang semester (dipakai modul lain) ---------- */

/** Kolom DATE di dalam rentang semester. Placeholder dari pemanggil. */
export function dateInSemesterSql(
  column: string,
  startsPlaceholder: string,
  endsPlaceholder: string,
): string {
  return `${column} BETWEEN ${startsPlaceholder}::date AND ${endsPlaceholder}::date`;
}

/**
 * Kolom TIMESTAMPTZ di dalam rentang semester, dihitung menurut tanggal
 * Asia/Jakarta agar batas semester mengikuti hari madrasah, bukan UTC.
 */
export function timestampInSemesterSql(
  column: string,
  startsPlaceholder: string,
  endsPlaceholder: string,
): string {
  return `(${column} AT TIME ZONE 'Asia/Jakarta')::date
    BETWEEN ${startsPlaceholder}::date AND ${endsPlaceholder}::date`;
}

/** Rentang tanggal [startColumn, endColumn] beririsan dengan semester. */
export function overlapSemesterSql(
  startColumn: string,
  endColumn: string,
  startsPlaceholder: string,
  endsPlaceholder: string,
): string {
  return `${startColumn} <= ${endsPlaceholder}::date
    AND ${endColumn} >= ${startsPlaceholder}::date`;
}

/**
 * Guard tulis global: header x-selected-semester-id menunjuk semester
 * non-aktif yang masih terkunci -> 403 semester_locked. Header kosong,
 * semester aktif, atau semester yang kuncinya dibuka admin -> lolos.
 * Semester tidak dikenal / lembaga lain -> 404.
 */
export async function assertSemesterWritable(
  db: Db,
  user: CurrentUser,
  headerValue: string | string[] | undefined,
): Promise<void> {
  const semesterId = text(Array.isArray(headerValue) ? headerValue[0] : headerValue);
  if (!semesterId) return;
  const semester = await resolveSemester(db, user, semesterId);
  if (!semester) return;
  if (isEffectiveActiveSemester(semester) || semester.isUnlocked) return;
  throw new ApiError(
    403,
    'semester_locked',
    `Semester yang dipilih (${semester.label}) bukan semester aktif dan masih terkunci, ` +
      'jadi data tidak bisa diubah. Kembali ke semester aktif untuk mengubah data, ' +
      'atau minta admin madrasah membuka kunci semester ini.',
  );
}

/* ================= Daftar semester ================= */

export async function listSemesters(db: Db, user: CurrentUser) {
  const institutionId = await semesterInstitutionId(db, user);
  if (!institutionId) return { data: [], activeSemesterId: null };
  const result = await db.query(
    `SELECT ${SEMESTER_SELECT} ${SEMESTER_FROM}
     WHERE ay.institution_id = $1
     ORDER BY ay.starts_on DESC, s.starts_on DESC, s.name`,
    [institutionId],
  );
  const data = (result.rows as Array<Record<string, unknown>>).map(toSemesterInfo);
  const active = data.find((semester) => isEffectiveActiveSemester(semester));
  return { data, activeSemesterId: active?.id ?? null };
}

/* ================= Tahun ajaran baru ================= */

function validDate(value: unknown, field: string, label: string): string {
  const date = text(value);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) {
    throw new ApiError(400, 'validation', `${label} harus format YYYY-MM-DD.`, {
      [field]: 'Format YYYY-MM-DD.',
    });
  }
  const [, year, month, day] = match.map(Number) as unknown as number[];
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    throw new ApiError(400, 'validation', `${label} bukan tanggal yang valid.`, {
      [field]: 'Tanggal tidak valid.',
    });
  }
  return date;
}

function requireOrder(
  earlier: string,
  later: string,
  message: string,
  field: string,
): void {
  if (!(earlier < later)) {
    throw new ApiError(400, 'validation', message, { [field]: message });
  }
}

export async function createAcademicYear(
  db: Db,
  user: CurrentUser,
  body: Record<string, unknown>,
) {
  requireRole(user, [...ADMIN_ROLES]);
  const institutionId = await institutionOrThrow(db, user);
  const name = text(body.name);
  if (!name) {
    throw new ApiError(400, 'validation', 'Nama tahun ajaran wajib diisi.', {
      name: 'Wajib diisi.',
    });
  }
  if (name.length > 50) {
    throw new ApiError(400, 'validation', 'Nama tahun ajaran terlalu panjang.', {
      name: 'Maksimal 50 karakter.',
    });
  }
  const startsOn = validDate(body.startsOn, 'startsOn', 'Tanggal mulai tahun ajaran');
  const endsOn = validDate(body.endsOn, 'endsOn', 'Tanggal selesai tahun ajaran');
  const ganjilStartsOn = validDate(
    body.ganjilStartsOn, 'ganjilStartsOn', 'Tanggal mulai semester Ganjil',
  );
  const ganjilEndsOn = validDate(
    body.ganjilEndsOn, 'ganjilEndsOn', 'Tanggal selesai semester Ganjil',
  );
  const genapStartsOn = validDate(
    body.genapStartsOn, 'genapStartsOn', 'Tanggal mulai semester Genap',
  );
  const genapEndsOn = validDate(
    body.genapEndsOn, 'genapEndsOn', 'Tanggal selesai semester Genap',
  );
  requireOrder(
    startsOn, endsOn,
    'Tanggal selesai tahun ajaran harus setelah tanggal mulainya.', 'endsOn',
  );
  requireOrder(
    ganjilStartsOn, ganjilEndsOn,
    'Tanggal selesai semester Ganjil harus setelah tanggal mulainya.', 'ganjilEndsOn',
  );
  requireOrder(
    genapStartsOn, genapEndsOn,
    'Tanggal selesai semester Genap harus setelah tanggal mulainya.', 'genapEndsOn',
  );
  if (ganjilStartsOn < startsOn || ganjilEndsOn > endsOn) {
    throw new ApiError(
      400, 'validation',
      'Rentang semester Ganjil harus di dalam rentang tahun ajaran.',
      { ganjilStartsOn: 'Di luar rentang tahun ajaran.' },
    );
  }
  if (genapStartsOn < startsOn || genapEndsOn > endsOn) {
    throw new ApiError(
      400, 'validation',
      'Rentang semester Genap harus di dalam rentang tahun ajaran.',
      { genapStartsOn: 'Di luar rentang tahun ajaran.' },
    );
  }
  if (!(ganjilEndsOn < genapStartsOn)) {
    throw new ApiError(
      400, 'validation',
      'Semester Genap harus mulai setelah semester Ganjil selesai.',
      { genapStartsOn: 'Harus setelah semester Ganjil selesai.' },
    );
  }

  const duplicate = await db.query(
    `SELECT id FROM academic_years
     WHERE institution_id = $1 AND lower(name) = lower($2)`,
    [institutionId, name],
  );
  if (duplicate.rows[0]) {
    throw new ApiError(
      409, 'conflict',
      `Tahun ajaran "${name}" sudah ada di lembaga ini.`,
      { name: 'Sudah ada.' },
    );
  }
  const overlap = await db.query<{ name: string }>(
    `SELECT name FROM academic_years
     WHERE institution_id = $1 AND starts_on <= $3::date AND ends_on >= $2::date
     ORDER BY starts_on LIMIT 1`,
    [institutionId, startsOn, endsOn],
  );
  if (overlap.rows[0]) {
    throw new ApiError(
      409, 'conflict',
      `Rentang tanggal itu bertumpang tindih dengan tahun ajaran "${overlap.rows[0].name}". ` +
        'Periksa kembali tanggal mulai dan selesainya.',
    );
  }

  try {
    const created = await db.transaction(async (tx) => {
      const year = await tx.query<{ id: string }>(
        `INSERT INTO academic_years (institution_id, name, starts_on, ends_on, is_active)
         VALUES ($1, $2, $3, $4, FALSE) RETURNING id`,
        [institutionId, name, startsOn, endsOn],
      );
      const academicYearId = year.rows[0].id;
      await tx.query(
        `INSERT INTO semesters
           (academic_year_id, name, starts_on, ends_on, is_active, is_unlocked)
         VALUES ($1, 'Ganjil', $2, $3, FALSE, FALSE),
                ($1, 'Genap', $4, $5, FALSE, FALSE)`,
        [academicYearId, ganjilStartsOn, ganjilEndsOn, genapStartsOn, genapEndsOn],
      );
      const semesters = await tx.query(
        `SELECT ${SEMESTER_SELECT} ${SEMESTER_FROM}
         WHERE ay.id = $1 ORDER BY s.starts_on`,
        [academicYearId],
      );
      const data = {
        id: academicYearId,
        name,
        startsOn,
        endsOn,
        isActive: false,
        semesters: (semesters.rows as Array<Record<string, unknown>>).map(toSemesterInfo),
      };
      await auditSemester(
        tx, user, institutionId, 'create', 'academic_year', academicYearId, null, data,
      );
      return data;
    });
    return { data: created };
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (/duplicate key|unique/i.test(message)) {
      throw new ApiError(
        409, 'conflict', `Tahun ajaran "${name}" sudah ada di lembaga ini.`,
      );
    }
    throw error;
  }
}

/* ================= Aktivasi & kunci ================= */

export async function activateSemester(
  db: Db,
  user: CurrentUser,
  semesterId: string,
) {
  requireRole(user, [...ADMIN_ROLES]);
  const institutionId = await institutionOrThrow(db, user);
  const before = await resolveSemester(db, user, semesterId);
  if (!before) throw new ApiError(404, 'not_found', 'Semester tidak ditemukan.');
  const after = await db.transaction(async (tx) => {
    // Nonaktifkan yang lain dulu agar indeks unik "satu aktif" tidak bentrok.
    // Data lama (rombel, jadwal, nilai, dan lain-lain) tidak diubah.
    await tx.query(
      `UPDATE semesters SET is_active = FALSE
       WHERE id <> $1
         AND academic_year_id IN (
           SELECT id FROM academic_years WHERE institution_id = $2
         )`,
      [before.id, institutionId],
    );
    await tx.query(
      `UPDATE academic_years SET is_active = FALSE
       WHERE institution_id = $1 AND id <> $2`,
      [institutionId, before.academicYearId],
    );
    await tx.query(
      'UPDATE academic_years SET is_active = TRUE WHERE id = $1',
      [before.academicYearId],
    );
    await tx.query('UPDATE semesters SET is_active = TRUE WHERE id = $1', [before.id]);
    const result = await tx.query(
      `SELECT ${SEMESTER_SELECT} ${SEMESTER_FROM} WHERE s.id = $1`,
      [before.id],
    );
    const info = toSemesterInfo(result.rows[0] as Record<string, unknown>);
    await auditSemester(
      tx, user, institutionId, 'activate', 'semester', before.id, before, info,
    );
    return info;
  });
  return { data: after, activeSemesterId: after.id };
}

export async function setSemesterUnlocked(
  db: Db,
  user: CurrentUser,
  semesterId: string,
  body: Record<string, unknown>,
) {
  requireRole(user, [...ADMIN_ROLES]);
  const institutionId = await institutionOrThrow(db, user);
  if (typeof body.unlocked !== 'boolean') {
    throw new ApiError(
      400, 'validation',
      'unlocked harus true (buka kunci) atau false (kunci lagi).',
      { unlocked: 'Harus true atau false.' },
    );
  }
  const before = await resolveSemester(db, user, semesterId);
  if (!before) throw new ApiError(404, 'not_found', 'Semester tidak ditemukan.');
  const after = await db.transaction(async (tx) => {
    await tx.query('UPDATE semesters SET is_unlocked = $1 WHERE id = $2', [
      body.unlocked,
      before.id,
    ]);
    const result = await tx.query(
      `SELECT ${SEMESTER_SELECT} ${SEMESTER_FROM} WHERE s.id = $1`,
      [before.id],
    );
    const info = toSemesterInfo(result.rows[0] as Record<string, unknown>);
    await auditSemester(
      tx, user, institutionId,
      body.unlocked ? 'unlock' : 'lock', 'semester', before.id, before, info,
    );
    return info;
  });
  return { data: after };
}

/* ================= Promosi rombel ================= */

const FINAL_GRADE: Record<string, number> = { MI: 6, MTs: 9, MA: 12 };

interface YearRow {
  id: string;
  name: string;
  starts_on: string;
  ends_on: string;
}

async function academicYearOrThrow(
  db: Db,
  institutionId: string,
  yearIdInput: unknown,
  field: string,
  label: string,
): Promise<YearRow> {
  const yearId = text(yearIdInput);
  if (!yearId) {
    throw new ApiError(400, 'validation', `${label} wajib dipilih.`, {
      [field]: 'Wajib dipilih.',
    });
  }
  if (!isUuid(yearId)) {
    throw new ApiError(404, 'not_found', 'Tahun ajaran tidak ditemukan.');
  }
  const result = await db.query<YearRow>(
    `SELECT id, name,
            to_char(starts_on, 'YYYY-MM-DD') AS starts_on,
            to_char(ends_on, 'YYYY-MM-DD') AS ends_on
     FROM academic_years WHERE id = $1 AND institution_id = $2`,
    [yearId, institutionId],
  );
  if (!result.rows[0]) {
    throw new ApiError(404, 'not_found', 'Tahun ajaran tidak ditemukan.');
  }
  return result.rows[0];
}

/** Nama rombel tujuan: angka di awal nama diganti tingkat baru (7A -> 8A). */
function promotedClassName(name: string, gradeLevel: number): string {
  return name.replace(/^\d+/, String(gradeLevel));
}

export interface PromotionSummary {
  classesCreated: number;
  studentsPromoted: number;
  skipped: number;
  graduated: number;
}

/**
 * Promosi rombel massal dari satu tahun ajaran ke tahun ajaran berikutnya.
 *
 * - Rombel tujuan dibuat di unit yang sama, tingkat +1, nama mengikuti
 *   angka awal nama asal; bila nama itu bentrok dengan rombel tingkat lain
 *   di tahun tujuan, dipakai nama asal. Rombel tujuan yang sudah ada
 *   (tingkat cocok) dipakai ulang, tidak dibuat ganda.
 * - Tingkat akhir jenjang tidak dibuatkan rombel: kelas 12 siswanya
 *   ditandai lulus (graduated); kelas 6/9 keanggotaannya ditandai moved
 *   saja dan status siswa tidak diubah (mereka lanjut ke jenjang berikut
 *   di luar promosi ini), dihitung sebagai skipped.
 * - Siswa disalin: keanggotaan lama moved + left_at, keanggotaan baru
 *   active. Penugasan mengajar disalin ke rombel tujuan.
 * - Idempoten: menjalankan ulang pasangan tahun yang sama tidak
 *   menggandakan rombel/siswa (keanggotaan asal sudah moved).
 */
export async function promoteClasses(
  db: Db,
  user: CurrentUser,
  body: Record<string, unknown>,
) {
  requireRole(user, [...ADMIN_ROLES]);
  const institutionId = await institutionOrThrow(db, user);
  const fromYear = await academicYearOrThrow(
    db, institutionId, body.fromAcademicYearId,
    'fromAcademicYearId', 'Tahun ajaran asal',
  );
  const toYear = await academicYearOrThrow(
    db, institutionId, body.toAcademicYearId,
    'toAcademicYearId', 'Tahun ajaran tujuan',
  );
  if (fromYear.id === toYear.id) {
    throw new ApiError(
      400, 'validation',
      'Tahun ajaran asal dan tujuan tidak boleh sama.',
      { toAcademicYearId: 'Pilih tahun ajaran lain.' },
    );
  }
  if (!(toYear.starts_on > fromYear.starts_on)) {
    throw new ApiError(
      400, 'validation',
      'Tahun ajaran tujuan harus dimulai setelah tahun ajaran asal.',
      { toAcademicYearId: 'Harus setelah tahun ajaran asal.' },
    );
  }

  const summary = await db.transaction(async (tx) => {
    const result: PromotionSummary = {
      classesCreated: 0,
      studentsPromoted: 0,
      skipped: 0,
      graduated: 0,
    };
    const classes = await tx.query<{
      id: string;
      unit_id: string;
      unit_level: string;
      name: string;
      grade_level: number;
      homeroom_teacher_id: string | null;
      capacity: number | null;
    }>(
      `SELECT c.id, c.unit_id, u.level AS unit_level, c.name, c.grade_level,
              c.homeroom_teacher_id, c.capacity
       FROM classes c JOIN units u ON u.id = c.unit_id
       WHERE c.academic_year_id = $1 AND u.institution_id = $2
       ORDER BY CASE u.level WHEN 'MI' THEN 1 WHEN 'MTs' THEN 2 ELSE 3 END,
                c.grade_level, c.name`,
      [fromYear.id, institutionId],
    );

    for (const source of classes.rows) {
      const finalGrade = FINAL_GRADE[source.unit_level] ?? 12;
      const isFinal = source.grade_level >= finalGrade;
      const members = await tx.query<{ student_id: string; status: string }>(
        `SELECT cs.student_id, s.status
         FROM class_students cs JOIN students s ON s.id = cs.student_id
         WHERE cs.class_id = $1 AND cs.status = 'active'
         ORDER BY s.full_name`,
        [source.id],
      );
      const activeMembers = members.rows.filter((row) => row.status === 'active');
      result.skipped += members.rows.length - activeMembers.length;

      if (isFinal) {
        for (const member of activeMembers) {
          await tx.query(
            `UPDATE class_students
             SET status = 'moved', left_at = CURRENT_DATE
             WHERE class_id = $1 AND student_id = $2 AND status = 'active'`,
            [source.id, member.student_id],
          );
          if (source.grade_level >= 12) {
            await tx.query(
              `UPDATE students SET status = 'graduated', updated_at = now()
               WHERE id = $1 AND status = 'active'`,
              [member.student_id],
            );
            result.graduated += 1;
          } else {
            // Akhir MI/MTs: lanjut jenjang berikutnya di luar promosi ini.
            result.skipped += 1;
          }
        }
        continue;
      }

      const targetGrade = source.grade_level + 1;
      const candidates = [
        ...new Set([promotedClassName(source.name, targetGrade), source.name]),
      ];
      let targetClassId: string | null = null;
      for (const candidate of candidates) {
        const existing = await tx.query<{ id: string; grade_level: number }>(
          `SELECT id, grade_level FROM classes
           WHERE unit_id = $1 AND academic_year_id = $2 AND name = $3`,
          [source.unit_id, toYear.id, candidate],
        );
        if (existing.rows[0]) {
          if (existing.rows[0].grade_level === targetGrade) {
            targetClassId = existing.rows[0].id;
            break;
          }
          continue; // bentrok dengan tingkat lain: coba nama berikutnya
        }
        const created = await tx.query<{ id: string }>(
          `INSERT INTO classes
             (unit_id, academic_year_id, name, grade_level, homeroom_teacher_id, capacity)
           VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
          [
            source.unit_id, toYear.id, candidate, targetGrade,
            source.homeroom_teacher_id, source.capacity,
          ],
        );
        targetClassId = created.rows[0].id;
        result.classesCreated += 1;
        break;
      }
      if (!targetClassId) {
        // Kedua nama bentrok dengan rombel tingkat lain di tahun tujuan:
        // jangan pindahkan siswa ke rombel yang salah.
        result.skipped += activeMembers.length;
        continue;
      }

      await tx.query(
        `INSERT INTO teaching_assignments (class_id, subject_id, teacher_id, weekly_hours)
         SELECT $1, subject_id, teacher_id, weekly_hours
         FROM teaching_assignments WHERE class_id = $2
         ON CONFLICT (class_id, subject_id) DO NOTHING`,
        [targetClassId, source.id],
      );

      for (const member of activeMembers) {
        const already = await tx.query<{ class_id: string }>(
          `SELECT cs.class_id FROM class_students cs
           JOIN classes c ON c.id = cs.class_id
           WHERE cs.student_id = $1 AND cs.status = 'active'
             AND c.academic_year_id = $2`,
          [member.student_id, toYear.id],
        );
        if (already.rows.length > 0) {
          // Sudah ditempatkan di tahun tujuan (promosi sebelumnya/manual):
          // tutup keanggotaan asal, jangan gandakan.
          await tx.query(
            `UPDATE class_students
             SET status = 'moved', left_at = CURRENT_DATE
             WHERE class_id = $1 AND student_id = $2 AND status = 'active'`,
            [source.id, member.student_id],
          );
          result.skipped += 1;
          continue;
        }
        await tx.query(
          `INSERT INTO class_students (class_id, student_id, status, joined_at)
           VALUES ($1, $2, 'active', CURRENT_DATE)
           ON CONFLICT (class_id, student_id)
           DO UPDATE SET status = 'active', left_at = NULL`,
          [targetClassId, member.student_id],
        );
        await tx.query(
          `UPDATE class_students
           SET status = 'moved', left_at = CURRENT_DATE
           WHERE class_id = $1 AND student_id = $2 AND status = 'active'`,
          [source.id, member.student_id],
        );
        result.studentsPromoted += 1;
      }
    }

    await auditSemester(
      tx, user, institutionId, 'promote', 'academic_year', toYear.id,
      { fromAcademicYearId: fromYear.id, fromAcademicYearName: fromYear.name },
      { toAcademicYearName: toYear.name, ...result },
    );
    return result;
  });

  return { ...summary, data: summary };
}
