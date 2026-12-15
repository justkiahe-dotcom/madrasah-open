import { audit, requireRole, type CurrentUser } from './auth';
import { toCsv } from './csv';
import type { Db } from './db';
import { writeExcel } from './excel';
import { ApiError } from './http';
import {
  ADMIN_ROLES,
  assertUnitVisible,
  institutionOrThrow,
  isUuid,
  nullableStr,
  pageParams,
  paged,
  requiredStr,
  str,
  visibleUnitIds,
} from './master';
import {
  notifyAttendance,
  notifyLeaveDecision,
  safeNotify,
} from './notifications';
import {
  dateInSemesterSql,
  resolveSemesterFromUrl,
  type SemesterInfo,
} from './semester';

/*
 * Jadwal pelajaran, absensi, dan jurnal mengajar.
 *
 * Guard ditegakkan di server untuk setiap endpoint:
 * - Jadwal ditulis admin/waka kurikulum; dibaca sesuai cakupan peran.
 * - Absensi harian ditulis wali kelas/guru kelas rombelnya (atau admin);
 *   absensi mapel ditulis guru pengampu slotnya (atau guru pengganti/admin).
 * - Jurnal ditulis guru pemilik slot; kepala/waka membaca untuk supervisi.
 * Orang tua hanya anaknya, siswa hanya dirinya, kepala selalu read-only.
 */

export const DAY_LABELS = ['', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu', 'Minggu'];
export const ATTENDANCE_LABELS: Record<string, string> = {
  present: 'Hadir',
  sick: 'Sakit',
  permission: 'Izin',
  absent: 'Alpa',
  late: 'Terlambat',
};
const ATTENDANCE_STATUSES = Object.keys(ATTENDANCE_LABELS);
const EXCEPTION_KINDS = ['libur', 'tukar_jam', 'guru_berhalangan', 'pengganti'];
export const EXCEPTION_LABELS: Record<string, string> = {
  libur: 'Libur',
  tukar_jam: 'Tukar Jam',
  guru_berhalangan: 'Guru Berhalangan',
  pengganti: 'Guru Pengganti',
};

/** Tanggal hari ini menurut Asia/Jakarta (WIB), format YYYY-MM-DD. */
export function todayWib(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

export function validDate(value: unknown, field = 'date', label = 'Tanggal'): string {
  const text = str(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || Number.isNaN(Date.parse(`${text}T00:00:00Z`))) {
    throw new ApiError(400, 'validation', `${label} harus format YYYY-MM-DD.`, {
      [field]: 'Format YYYY-MM-DD.',
    });
  }
  return text;
}

function validMonth(value: string | null): string {
  const text = value?.trim() || todayWib().slice(0, 7);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(text)) {
    throw new ApiError(400, 'validation', 'Bulan harus format YYYY-MM.');
  }
  return text;
}

/** Hari dalam seminggu 1=Senin..7=Minggu untuk tanggal YYYY-MM-DD. */
export function dayOfWeek(date: string): number {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return day === 0 ? 7 : day;
}

function addDays(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

function validTime(value: unknown, field: string, label: string): string {
  const text = str(value);
  if (!/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(text)) {
    throw new ApiError(400, 'validation', `${label} harus format HH:MM.`, {
      [field]: 'Format HH:MM.',
    });
  }
  return text.slice(0, 5);
}

async function teacherIdOf(db: Db, user: CurrentUser): Promise<string | null> {
  if (user.role !== 'teacher') return null;
  const result = await db.query<{ id: string }>(
    'SELECT id FROM teachers WHERE user_id = $1',
    [user.id],
  );
  return result.rows[0]?.id ?? null;
}

async function studentIdOf(db: Db, user: CurrentUser): Promise<string | null> {
  if (user.role !== 'student') return null;
  const result = await db.query<{ id: string }>(
    'SELECT id FROM students WHERE user_id = $1',
    [user.id],
  );
  return result.rows[0]?.id ?? null;
}

/** Rombel aktif siswa (untuk siswa/orang tua). */
async function classIdsOfStudents(
  db: Db,
  studentIds: string[],
  academicYearId?: string | null,
): Promise<string[]> {
  if (studentIds.length === 0) return [];
  // Dengan tahun ajaran semester terpilih, rombel lama siswa itu ikut
  // (keanggotaan moved karena promosi); tanpa itu hanya rombel aktif.
  const result = await db.query<{ class_id: string }>(
    `SELECT DISTINCT cs.class_id FROM class_students cs
     JOIN classes c ON c.id = cs.class_id
     WHERE cs.student_id = ANY($1::uuid[])
       AND ($2::uuid IS NULL AND cs.status = 'active'
            OR $2::uuid IS NOT NULL AND c.academic_year_id = $2::uuid)`,
    [studentIds, academicYearId ?? null],
  );
  return result.rows.map((row) => row.class_id);
}

async function guardianStudentIds(db: Db, user: CurrentUser): Promise<string[]> {
  const result = await db.query<{ student_id: string }>(
    `SELECT sg.student_id FROM student_guardians sg
     JOIN guardians g ON g.id = sg.guardian_id WHERE g.user_id = $1`,
    [user.id],
  );
  return result.rows.map((row) => row.student_id);
}

interface ClassRow {
  id: string;
  unit_id: string;
  unit_level: string;
  academic_year_id: string;
  name: string;
  homeroom_teacher_id: string | null;
}

async function classOrThrow(db: Db, classId: string): Promise<ClassRow> {
  if (!isUuid(classId)) throw new ApiError(404, 'not_found', 'Rombel tidak ditemukan.');
  const result = await db.query<ClassRow>(
    `SELECT c.id, c.unit_id, u.level AS unit_level, c.academic_year_id,
            c.name, c.homeroom_teacher_id
     FROM classes c JOIN units u ON u.id = c.unit_id WHERE c.id = $1`,
    [classId],
  );
  if (!result.rows[0]) throw new ApiError(404, 'not_found', 'Rombel tidak ditemukan.');
  return result.rows[0];
}

/** Boleh melihat rombel ini? (jadwal/absensi/jurnal rombel) */
async function assertCanViewClass(
  db: Db,
  user: CurrentUser,
  klass: ClassRow,
): Promise<void> {
  if (ADMIN_ROLES.includes(user.role)) {
    assertUnitVisible(await visibleUnitIds(db, user), klass.unit_id);
    return;
  }
  if (['principal', 'vice_curriculum', 'treasurer'].includes(user.role)) {
    assertUnitVisible(await visibleUnitIds(db, user), klass.unit_id);
    return;
  }
  if (user.role === 'teacher') {
    const teacherId = await teacherIdOf(db, user);
    if (!teacherId) throw new ApiError(403, 'forbidden', 'Akun guru belum terhubung ke data guru.');
    if (klass.homeroom_teacher_id === teacherId) return;
    const teaches = await db.query(
      `SELECT 1 FROM teaching_assignments WHERE class_id = $1 AND teacher_id = $2
       UNION SELECT 1 FROM schedule_slots WHERE class_id = $1 AND teacher_id = $2`,
      [klass.id, teacherId],
    );
    if (teaches.rows.length > 0) return;
    throw new ApiError(403, 'forbidden', 'Rombel ini bukan rombel yang Anda ajar.');
  }
  if (user.role === 'student') {
    const studentId = await studentIdOf(db, user);
    const ids = studentId
      ? await classIdsOfStudents(db, [studentId], klass.academic_year_id)
      : [];
    if (ids.includes(klass.id)) return;
    throw new ApiError(403, 'forbidden', 'Rombel ini bukan rombel Anda.');
  }
  if (user.role === 'guardian') {
    const ids = await classIdsOfStudents(
      db, await guardianStudentIds(db, user), klass.academic_year_id,
    );
    if (ids.includes(klass.id)) return;
    throw new ApiError(403, 'forbidden', 'Rombel ini bukan rombel anak Anda.');
  }
  throw new ApiError(403, 'forbidden', 'Peran Anda tidak diizinkan melihat rombel ini.');
}

async function activeYearSemester(
  db: Db,
  institutionId: string,
): Promise<{ academicYearId: string | null; semesterId: string | null }> {
  const year = await db.query<{ id: string }>(
    'SELECT id FROM academic_years WHERE institution_id = $1 AND is_active LIMIT 1',
    [institutionId],
  );
  const academicYearId = year.rows[0]?.id ?? null;
  if (!academicYearId) return { academicYearId: null, semesterId: null };
  const semester = await db.query<{ id: string }>(
    'SELECT id FROM semesters WHERE academic_year_id = $1 AND is_active LIMIT 1',
    [academicYearId],
  );
  return { academicYearId, semesterId: semester.rows[0]?.id ?? null };
}

/* ================= Jadwal pelajaran ================= */

const SLOT_SELECT = `
  ss.id, ss.unit_id AS "unitId", u.name AS "unitName", u.level AS "unitLevel",
  ss.academic_year_id AS "academicYearId", ss.semester_id AS "semesterId",
  ss.class_id AS "classId", c.name AS "className",
  ss.subject_id AS "subjectId", sub.name AS "subjectName", sub.code AS "subjectCode",
  sub.category AS "subjectCategory",
  ss.teacher_id AS "teacherId", t.full_name AS "teacherName",
  ss.day_of_week AS "dayOfWeek", ss.period,
  to_char(ss.start_time, 'HH24:MI') AS "startTime",
  to_char(ss.end_time, 'HH24:MI') AS "endTime",
  ss.room, ss.created_at AS "createdAt", ss.updated_at AS "updatedAt"`;
const SLOT_FROM = `
  FROM schedule_slots ss
  JOIN units u ON u.id = ss.unit_id
  JOIN classes c ON c.id = ss.class_id
  JOIN subjects sub ON sub.id = ss.subject_id
  JOIN teachers t ON t.id = ss.teacher_id`;

async function slotOrThrow(db: Db, id: string) {
  if (!isUuid(id)) throw new ApiError(404, 'not_found', 'Jadwal tidak ditemukan.');
  const result = await db.query(`SELECT ${SLOT_SELECT} ${SLOT_FROM} WHERE ss.id = $1`, [id]);
  if (!result.rows[0]) throw new ApiError(404, 'not_found', 'Jadwal tidak ditemukan.');
  return result.rows[0] as Record<string, unknown>;
}

interface SlotPayload {
  classId: string;
  subjectId: string;
  teacherId: string;
  dayOfWeek: number;
  period: number;
  startTime: string;
  endTime: string;
  room: string | null;
}

function slotPayload(body: Record<string, unknown>): SlotPayload {
  const dayOfWeek = Number(body.dayOfWeek);
  if (!Number.isInteger(dayOfWeek) || dayOfWeek < 1 || dayOfWeek > 7) {
    throw new ApiError(400, 'validation', 'Hari harus antara Senin (1) dan Minggu (7).');
  }
  const period = Number(body.period);
  if (!Number.isInteger(period) || period < 1 || period > 20) {
    throw new ApiError(400, 'validation', 'Jam ke- harus antara 1 dan 20.');
  }
  const startTime = validTime(body.startTime, 'startTime', 'Jam mulai');
  const endTime = validTime(body.endTime, 'endTime', 'Jam selesai');
  if (endTime <= startTime) {
    throw new ApiError(400, 'validation', 'Jam selesai harus setelah jam mulai.');
  }
  return {
    classId: requiredStr(body.classId, 'classId', 'Rombel'),
    subjectId: requiredStr(body.subjectId, 'subjectId', 'Mata pelajaran'),
    teacherId: requiredStr(body.teacherId, 'teacherId', 'Guru'),
    dayOfWeek,
    period,
    startTime,
    endTime,
    room: nullableStr(body.room),
  };
}

/** Periksa bentrok guru/rombel/ruang pada hari dan rentang jam yang sama. */
async function assertNoConflict(
  db: Db,
  slot: SlotPayload & { unitId: string; academicYearId: string; semesterId: string | null },
  excludeId: string | null,
): Promise<void> {
  const result = await db.query<Record<string, unknown>>(
    `SELECT ${SLOT_SELECT} ${SLOT_FROM}
     WHERE ss.academic_year_id = $1
       AND ss.semester_id IS NOT DISTINCT FROM $2::uuid
       AND ss.day_of_week = $3
       AND ss.start_time < $5::time AND ss.end_time > $4::time
       AND ($6::uuid IS NULL OR ss.id <> $6::uuid)
       AND (ss.teacher_id = $7 OR ss.class_id = $8
            OR ($9::text IS NOT NULL AND $9 <> '' AND ss.unit_id = $10
                AND lower(coalesce(ss.room, '')) = lower($9)))`,
    [
      slot.academicYearId, slot.semesterId, slot.dayOfWeek,
      slot.startTime, slot.endTime, excludeId,
      slot.teacherId, slot.classId, slot.room, slot.unitId,
    ],
  );
  for (const row of result.rows) {
    const when = `${DAY_LABELS[slot.dayOfWeek]} ${row.startTime}–${row.endTime}`;
    if (row.teacherId === slot.teacherId) {
      throw new ApiError(
        409, 'schedule_conflict',
        `Bentrok guru: ${row.teacherName} sudah mengajar ${row.subjectName} di rombel ${row.className} pada ${when}.`,
      );
    }
    if (row.classId === slot.classId) {
      throw new ApiError(
        409, 'schedule_conflict',
        `Bentrok rombel: rombel ${row.className} sudah ada pelajaran ${row.subjectName} (${row.teacherName}) pada ${when}.`,
      );
    }
    throw new ApiError(
      409, 'schedule_conflict',
      `Bentrok ruang: ruang ${row.room} sudah dipakai rombel ${row.className} untuk ${row.subjectName} pada ${when}.`,
    );
  }
}

async function prepareSlot(
  db: Db,
  user: CurrentUser,
  body: Record<string, unknown>,
  excludeId: string | null,
) {
  requireRole(user, [...ADMIN_ROLES, 'vice_curriculum']);
  const institutionId = await institutionOrThrow(db, user);
  const data = slotPayload(body);
  const klass = await classOrThrow(db, data.classId);
  assertUnitVisible(await visibleUnitIds(db, user), klass.unit_id);

  const subject = await db.query<{ name: string; levels: string[]; is_active: boolean }>(
    'SELECT name, levels, is_active FROM subjects WHERE id = $1 AND institution_id = $2',
    [data.subjectId, institutionId],
  );
  if (!subject.rows[0]) {
    throw new ApiError(400, 'validation', 'Mata pelajaran tidak ditemukan.');
  }
  if (!subject.rows[0].levels.includes(klass.unit_level)) {
    throw new ApiError(
      400, 'validation',
      `Mata pelajaran ${subject.rows[0].name} tidak berlaku untuk jenjang ${klass.unit_level}.`,
    );
  }
  const teacher = await db.query<{ full_name: string; is_active: boolean; in_unit: boolean }>(
    `SELECT t.full_name, t.is_active,
            EXISTS (SELECT 1 FROM teacher_units tu
                    WHERE tu.teacher_id = t.id AND tu.unit_id = $2) AS in_unit
     FROM teachers t WHERE t.id = $1 AND t.institution_id = $3`,
    [data.teacherId, klass.unit_id, institutionId],
  );
  if (!teacher.rows[0]) throw new ApiError(400, 'validation', 'Guru tidak ditemukan.');
  if (!teacher.rows[0].in_unit && klass.homeroom_teacher_id !== data.teacherId) {
    throw new ApiError(
      400, 'validation',
      `Guru ${teacher.rows[0].full_name} belum terhubung ke unit rombel ini. Hubungkan dulu di Data Master Guru.`,
    );
  }

  const active = await activeYearSemester(db, institutionId);
  const academicYearId =
    nullableStr(body.academicYearId) ?? klass.academic_year_id ?? active.academicYearId;
  if (!academicYearId) {
    throw new ApiError(409, 'setup_required', 'Tahun ajaran aktif belum diatur.');
  }
  const semesterId = nullableStr(body.semesterId) ?? active.semesterId;
  const prepared = {
    ...data,
    unitId: klass.unit_id,
    academicYearId,
    semesterId,
  };
  await assertNoConflict(db, prepared, excludeId);
  return prepared;
}

/** Jadwal dan penugasan mengajar selalu sejalan (input sekali). */
async function syncTeachingAssignment(
  db: Db,
  classId: string,
  subjectId: string,
  teacherId: string,
): Promise<void> {
  await db.query(
    `INSERT INTO teaching_assignments (class_id, subject_id, teacher_id)
     VALUES ($1, $2, $3)
     ON CONFLICT (class_id, subject_id) DO UPDATE SET teacher_id = EXCLUDED.teacher_id`,
    [classId, subjectId, teacherId],
  );
}

export async function listSchedule(db: Db, user: CurrentUser, url: URL) {
  const institutionId = await institutionOrThrow(db, user);
  const semester = await resolveSemesterFromUrl(db, user, url);
  const visible = await visibleUnitIds(db, user);
  const params: unknown[] = [institutionId];
  const where = ['u.institution_id = $1'];

  const classId = url.searchParams.get('classId');
  const teacherId = url.searchParams.get('teacherId');
  const unitId = url.searchParams.get('unitId');
  const day = url.searchParams.get('dayOfWeek');

  if (classId) {
    const klass = await classOrThrow(db, classId);
    await assertCanViewClass(db, user, klass);
    params.push(classId);
    where.push(`ss.class_id = $${params.length}`);
  } else if (teacherId) {
    // Jadwal guru: guru itu sendiri, atau peran pengelola/pengawas unitnya.
    if (user.role === 'teacher') {
      const own = await teacherIdOf(db, user);
      if (own !== teacherId) {
        throw new ApiError(403, 'forbidden', 'Anda hanya bisa melihat jadwal Anda sendiri.');
      }
    } else if (![...ADMIN_ROLES, 'principal', 'vice_curriculum', 'treasurer'].includes(user.role)) {
      throw new ApiError(403, 'forbidden', 'Peran Anda tidak bisa melihat jadwal guru.');
    }
    params.push(teacherId);
    where.push(`ss.teacher_id = $${params.length}`);
    if (visible !== null && !ADMIN_ROLES.includes(user.role)) {
      if (visible.length === 0) where.push('FALSE');
      else {
        params.push(visible);
        where.push(`ss.unit_id = ANY($${params.length}::uuid[])`);
      }
    }
  } else {
    // Tanpa filter rombel/guru: batasi ke cakupan peran.
    if (user.role === 'teacher') {
      const own = await teacherIdOf(db, user);
      params.push(own);
      where.push(`ss.teacher_id = $${params.length}`);
    } else if (user.role === 'student') {
      const studentId = await studentIdOf(db, user);
      const ids = studentId
        ? await classIdsOfStudents(db, [studentId], semester?.academicYearId)
        : [];
      if (ids.length === 0) where.push('FALSE');
      else {
        params.push(ids);
        where.push(`ss.class_id = ANY($${params.length}::uuid[])`);
      }
    } else if (user.role === 'guardian') {
      const ids = await classIdsOfStudents(
        db, await guardianStudentIds(db, user), semester?.academicYearId,
      );
      if (ids.length === 0) where.push('FALSE');
      else {
        params.push(ids);
        where.push(`ss.class_id = ANY($${params.length}::uuid[])`);
      }
    } else if (visible !== null) {
      if (visible.length === 0) where.push('FALSE');
      else {
        params.push(visible);
        where.push(`ss.unit_id = ANY($${params.length}::uuid[])`);
      }
    }
  }
  if (unitId) {
    assertUnitVisible(visible, unitId);
    params.push(unitId);
    where.push(`ss.unit_id = $${params.length}`);
  }
  if (semester) {
    params.push(semester.id);
    where.push(`ss.semester_id = $${params.length}`);
  }
  if (day) {
    const dayNumber = Number(day);
    if (!Number.isInteger(dayNumber) || dayNumber < 1 || dayNumber > 7) {
      throw new ApiError(400, 'validation', 'Hari harus antara 1 dan 7.');
    }
    params.push(dayNumber);
    where.push(`ss.day_of_week = $${params.length}`);
  }
  const rows = await db.query(
    `SELECT ${SLOT_SELECT} ${SLOT_FROM} WHERE ${where.join(' AND ')}
     ORDER BY ss.day_of_week, ss.start_time, ss.period, c.name`,
    params,
  );
  return { data: rows.rows, total: rows.rows.length };
}

export async function createScheduleSlot(
  db: Db,
  user: CurrentUser,
  body: Record<string, unknown>,
) {
  const data = await prepareSlot(db, user, body, null);
  const id = await db.transaction(async (tx) => {
    const result = await tx.query<{ id: string }>(
      `INSERT INTO schedule_slots
         (unit_id, academic_year_id, semester_id, class_id, subject_id, teacher_id,
          day_of_week, period, start_time, end_time, room)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
      [
        data.unitId, data.academicYearId, data.semesterId, data.classId,
        data.subjectId, data.teacherId, data.dayOfWeek, data.period,
        data.startTime, data.endTime, data.room,
      ],
    );
    await syncTeachingAssignment(tx, data.classId, data.subjectId, data.teacherId);
    return result.rows[0].id;
  });
  const slot = await slotOrThrow(db, id);
  await audit(db, user, 'create', 'schedule_slot', id, null, slot, data.unitId);
  return slot;
}

export async function updateScheduleSlot(
  db: Db,
  user: CurrentUser,
  id: string,
  body: Record<string, unknown>,
) {
  const before = await slotOrThrow(db, id);
  const data = await prepareSlot(db, user, { ...before, ...body }, id);
  await db.transaction(async (tx) => {
    await tx.query(
      `UPDATE schedule_slots SET unit_id=$1, academic_year_id=$2, semester_id=$3,
              class_id=$4, subject_id=$5, teacher_id=$6, day_of_week=$7,
              period=$8, start_time=$9, end_time=$10, room=$11, updated_at=now()
       WHERE id=$12`,
      [
        data.unitId, data.academicYearId, data.semesterId, data.classId,
        data.subjectId, data.teacherId, data.dayOfWeek, data.period,
        data.startTime, data.endTime, data.room, id,
      ],
    );
    await syncTeachingAssignment(tx, data.classId, data.subjectId, data.teacherId);
  });
  const slot = await slotOrThrow(db, id);
  await audit(db, user, 'update', 'schedule_slot', id, before, slot, data.unitId);
  return slot;
}

export async function deleteScheduleSlot(db: Db, user: CurrentUser, id: string) {
  requireRole(user, [...ADMIN_ROLES, 'vice_curriculum']);
  const before = await slotOrThrow(db, id);
  assertUnitVisible(await visibleUnitIds(db, user), String(before.unitId));
  await db.query('DELETE FROM schedule_slots WHERE id = $1', [id]);
  await audit(db, user, 'delete', 'schedule_slot', id, before, null, String(before.unitId));
  return { ok: true };
}

/** Salin jadwal antar-rombel, atau dari semester lain ke semester aktif. */
export async function copySchedule(
  db: Db,
  user: CurrentUser,
  body: Record<string, unknown>,
) {
  requireRole(user, [...ADMIN_ROLES, 'vice_curriculum']);
  const institutionId = await institutionOrThrow(db, user);
  const fromClassId = requiredStr(body.fromClassId, 'fromClassId', 'Rombel asal');
  const toClassId = nullableStr(body.toClassId) ?? fromClassId;
  const fromKlass = await classOrThrow(db, fromClassId);
  const toKlass = await classOrThrow(db, toClassId);
  const visible = await visibleUnitIds(db, user);
  assertUnitVisible(visible, fromKlass.unit_id);
  assertUnitVisible(visible, toKlass.unit_id);

  const active = await activeYearSemester(db, institutionId);
  const fromSemesterId = nullableStr(body.fromSemesterId);
  const toSemesterId = nullableStr(body.toSemesterId) ?? active.semesterId;
  if (fromClassId === toClassId && fromSemesterId === toSemesterId) {
    throw new ApiError(
      400, 'validation',
      'Rombel dan semester tujuan sama dengan asal. Pilih rombel lain atau semester lain.',
    );
  }
  const source = await db.query<Record<string, unknown>>(
    `SELECT ${SLOT_SELECT} ${SLOT_FROM}
     WHERE ss.class_id = $1 AND ss.semester_id IS NOT DISTINCT FROM $2::uuid
     ORDER BY ss.day_of_week, ss.start_time`,
    [fromClassId, fromSemesterId ?? toSemesterId],
  );
  let copied = 0;
  const skipped: string[] = [];
  for (const row of source.rows) {
    try {
      await createScheduleSlot(db, user, {
        classId: toClassId,
        subjectId: row.subjectId,
        teacherId: row.teacherId,
        dayOfWeek: row.dayOfWeek,
        period: row.period,
        startTime: row.startTime,
        endTime: row.endTime,
        room: row.room,
        semesterId: toSemesterId,
      });
      copied += 1;
    } catch (error) {
      skipped.push(
        `${DAY_LABELS[Number(row.dayOfWeek)]} ${row.startTime} ${row.subjectName}: ${
          error instanceof Error ? error.message : 'gagal disalin'
        }`,
      );
    }
  }
  return { copied, skipped, total: source.rows.length };
}

/* ---------- Pengecualian jadwal ---------- */

const EXCEPTION_SELECT = `
  se.id, se.unit_id AS "unitId", se.schedule_slot_id AS "scheduleSlotId",
  to_char(se.exception_date, 'YYYY-MM-DD') AS "date", se.kind,
  se.substitute_teacher_id AS "substituteTeacherId",
  st.full_name AS "substituteTeacherName",
  to_char(se.new_start_time, 'HH24:MI') AS "newStartTime",
  to_char(se.new_end_time, 'HH24:MI') AS "newEndTime",
  se.note, c.name AS "className", sub.name AS "subjectName",
  t.full_name AS "teacherName",
  to_char(ss.start_time, 'HH24:MI') AS "startTime",
  to_char(ss.end_time, 'HH24:MI') AS "endTime", ss.day_of_week AS "dayOfWeek"`;
const EXCEPTION_FROM = `
  FROM schedule_exceptions se
  JOIN schedule_slots ss ON ss.id = se.schedule_slot_id
  JOIN classes c ON c.id = ss.class_id
  JOIN subjects sub ON sub.id = ss.subject_id
  JOIN teachers t ON t.id = ss.teacher_id
  LEFT JOIN teachers st ON st.id = se.substitute_teacher_id`;

export async function listScheduleExceptions(db: Db, user: CurrentUser, url: URL) {
  await institutionOrThrow(db, user);
  const visible = await visibleUnitIds(db, user);
  const params: unknown[] = [];
  const where: string[] = [];
  if (user.role === 'teacher') {
    const own = await teacherIdOf(db, user);
    params.push(own);
    where.push(`(ss.teacher_id = $${params.length} OR se.substitute_teacher_id = $${params.length})`);
  } else if (user.role === 'student' || user.role === 'guardian') {
    const studentIds =
      user.role === 'student'
        ? [await studentIdOf(db, user)].filter(Boolean) as string[]
        : await guardianStudentIds(db, user);
    const classIds = await classIdsOfStudents(db, studentIds);
    if (classIds.length === 0) where.push('FALSE');
    else {
      params.push(classIds);
      where.push(`ss.class_id = ANY($${params.length}::uuid[])`);
    }
  } else if (visible !== null) {
    if (visible.length === 0) where.push('FALSE');
    else {
      params.push(visible);
      where.push(`se.unit_id = ANY($${params.length}::uuid[])`);
    }
  }
  const date = url.searchParams.get('date');
  if (date) {
    params.push(validDate(date));
    where.push(`se.exception_date = $${params.length}`);
  }
  const classId = url.searchParams.get('classId');
  if (classId) {
    params.push(classId);
    where.push(`ss.class_id = $${params.length}`);
  }
  const rows = await db.query(
    `SELECT ${EXCEPTION_SELECT} ${EXCEPTION_FROM}
     ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
     ORDER BY se.exception_date, ss.start_time`,
    params,
  );
  return { data: rows.rows, total: rows.rows.length };
}

export async function createScheduleException(
  db: Db,
  user: CurrentUser,
  body: Record<string, unknown>,
) {
  requireRole(user, [...ADMIN_ROLES, 'vice_curriculum']);
  await institutionOrThrow(db, user);
  const slotId = requiredStr(body.scheduleSlotId, 'scheduleSlotId', 'Jadwal');
  const slot = await slotOrThrow(db, slotId);
  assertUnitVisible(await visibleUnitIds(db, user), String(slot.unitId));
  const kind = str(body.kind);
  if (!EXCEPTION_KINDS.includes(kind)) {
    throw new ApiError(400, 'validation', 'Jenis perubahan jadwal tidak valid.');
  }
  const date = validDate(body.date);
  const substituteTeacherId = nullableStr(body.substituteTeacherId);
  if ((kind === 'pengganti') && !substituteTeacherId) {
    throw new ApiError(400, 'validation', 'Guru pengganti wajib dipilih.');
  }
  const newStartTime = body.newStartTime ? validTime(body.newStartTime, 'newStartTime', 'Jam mulai baru') : null;
  const newEndTime = body.newEndTime ? validTime(body.newEndTime, 'newEndTime', 'Jam selesai baru') : null;
  if (newStartTime && newEndTime && newEndTime <= newStartTime) {
    throw new ApiError(400, 'validation', 'Jam selesai baru harus setelah jam mulai baru.');
  }
  try {
    const result = await db.query<{ id: string }>(
      `INSERT INTO schedule_exceptions
         (unit_id, schedule_slot_id, exception_date, kind, substitute_teacher_id,
          new_start_time, new_end_time, note, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
      [
        slot.unitId, slotId, date, kind, substituteTeacherId,
        newStartTime, newEndTime, nullableStr(body.note), user.id,
      ],
    );
    const row = await db.query(
      `SELECT ${EXCEPTION_SELECT} ${EXCEPTION_FROM} WHERE se.id = $1`,
      [result.rows[0].id],
    );
    await audit(db, user, 'create', 'schedule_exception', result.rows[0].id, null, row.rows[0], String(slot.unitId));
    return row.rows[0];
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (/unique|duplicate/i.test(message)) {
      throw new ApiError(409, 'conflict', 'Perubahan jadwal yang sama sudah ada pada tanggal itu.');
    }
    throw error;
  }
}

export async function deleteScheduleException(db: Db, user: CurrentUser, id: string) {
  requireRole(user, [...ADMIN_ROLES, 'vice_curriculum']);
  if (!isUuid(id)) throw new ApiError(404, 'not_found', 'Perubahan jadwal tidak ditemukan.');
  const before = await db.query(
    `SELECT ${EXCEPTION_SELECT} ${EXCEPTION_FROM} WHERE se.id = $1`,
    [id],
  );
  if (!before.rows[0]) throw new ApiError(404, 'not_found', 'Perubahan jadwal tidak ditemukan.');
  assertUnitVisible(
    await visibleUnitIds(db, user),
    String((before.rows[0] as Record<string, unknown>).unitId),
  );
  await db.query('DELETE FROM schedule_exceptions WHERE id = $1', [id]);
  await audit(db, user, 'delete', 'schedule_exception', id, before.rows[0], null,
    String((before.rows[0] as Record<string, unknown>).unitId));
  return { ok: true };
}

/** Jadwal pada satu tanggal untuk pengguna login, lengkap dengan pengecualian. */
export async function scheduleOnDate(db: Db, user: CurrentUser, url: URL) {
  const date = validDate(url.searchParams.get('date') ?? todayWib());
  const day = dayOfWeek(date);
  const listUrl = new URL('http://localhost/api/schedule');
  listUrl.searchParams.set('dayOfWeek', String(day));
  const unitId = url.searchParams.get('unitId');
  if (unitId) listUrl.searchParams.set('unitId', unitId);
  const classId = url.searchParams.get('classId');
  if (classId) listUrl.searchParams.set('classId', classId);
  const semesterId = url.searchParams.get('semesterId');
  if (semesterId) listUrl.searchParams.set('semesterId', semesterId);
  const { data } = await listSchedule(db, user, listUrl);

  const exceptionUrl = new URL('http://localhost/api/schedule/exceptions');
  exceptionUrl.searchParams.set('date', date);
  const exceptions = await listScheduleExceptions(db, user, exceptionUrl);
  const bySlot = new Map<string, Record<string, unknown>[]>();
  for (const item of exceptions.data as Array<Record<string, unknown>>) {
    const key = String(item.scheduleSlotId);
    bySlot.set(key, [...(bySlot.get(key) ?? []), item]);
  }
  const slots: Array<Record<string, unknown>> = (data as Array<Record<string, unknown>>).map((slot) => {
    const slotExceptions = bySlot.get(String(slot.id)) ?? [];
    const substitute = slotExceptions.find((item) => item.substituteTeacherId);
    const swapped = slotExceptions.find((item) => item.kind === 'tukar_jam');
    return {
      ...slot,
      date,
      exceptions: slotExceptions,
      isHoliday: slotExceptions.some((item) => item.kind === 'libur'),
      teacherAbsent: slotExceptions.some((item) => item.kind === 'guru_berhalangan'),
      effectiveTeacherId: substitute?.substituteTeacherId ?? slot.teacherId,
      effectiveTeacherName: substitute?.substituteTeacherName ?? slot.teacherName,
      effectiveStartTime: swapped?.newStartTime ?? slot.startTime,
      effectiveEndTime: swapped?.newEndTime ?? slot.endTime,
    };
  });
  // Guru pengganti juga melihat slot yang ia gantikan hari itu.
  if (user.role === 'teacher') {
    const own = await teacherIdOf(db, user);
    const extra = (exceptions.data as Array<Record<string, unknown>>).filter(
      (item) => item.substituteTeacherId === own &&
        !slots.some((slot) => slot.id === item.scheduleSlotId),
    );
    for (const item of extra) {
      const slot = await slotOrThrow(db, String(item.scheduleSlotId));
      slots.push({
        ...slot,
        date,
        exceptions: [item],
        isHoliday: false,
        teacherAbsent: false,
        effectiveTeacherId: own,
        effectiveTeacherName: item.substituteTeacherName,
        effectiveStartTime: slot.startTime,
        effectiveEndTime: slot.endTime,
      } as never);
    }
    slots.sort((a, b) => String(a.effectiveStartTime).localeCompare(String(b.effectiveStartTime)));
  }
  return { date, dayOfWeek: day, dayLabel: DAY_LABELS[day], data: slots, total: slots.length };
}

/* ================= Absensi ================= */

async function assertCanWriteAttendance(
  db: Db,
  user: CurrentUser,
  klass: ClassRow,
  slot: Record<string, unknown> | null,
  date: string,
): Promise<void> {
  if (ADMIN_ROLES.includes(user.role)) {
    assertUnitVisible(await visibleUnitIds(db, user), klass.unit_id);
    return;
  }
  if (user.role !== 'teacher') {
    throw new ApiError(403, 'forbidden', 'Peran Anda tidak bisa mengisi absensi.');
  }
  const teacherId = await teacherIdOf(db, user);
  if (!teacherId) throw new ApiError(403, 'forbidden', 'Akun guru belum terhubung ke data guru.');
  if (!slot) {
    // Absensi harian: wali kelas/guru kelas rombelnya.
    if (klass.homeroom_teacher_id === teacherId) return;
    throw new ApiError(
      403, 'forbidden',
      'Absensi harian hanya bisa diisi wali kelas rombel ini atau admin.',
    );
  }
  if (slot.teacherId === teacherId) return;
  const substitute = await db.query(
    `SELECT 1 FROM schedule_exceptions
     WHERE schedule_slot_id = $1 AND exception_date = $2 AND substitute_teacher_id = $3`,
    [slot.id, date, teacherId],
  );
  if (substitute.rows.length > 0) return;
  throw new ApiError(
    403, 'forbidden',
    'Absensi mapel hanya bisa diisi guru pengampu atau guru penggantinya.',
  );
}

export async function attendanceRoster(db: Db, user: CurrentUser, url: URL) {
  await institutionOrThrow(db, user);
  const semester = await resolveSemesterFromUrl(db, user, url);
  const classId = requiredStr(url.searchParams.get('classId'), 'classId', 'Rombel');
  const klass = await classOrThrow(db, classId);
  await assertCanViewClass(db, user, klass);
  const date = validDate(url.searchParams.get('date') ?? todayWib());
  const slotId = nullableStr(url.searchParams.get('slotId'));
  const slot = slotId ? await slotOrThrow(db, slotId) : null;
  if (slot && slot.classId !== classId) {
    throw new ApiError(400, 'validation', 'Jadwal bukan milik rombel ini.');
  }
  const emptySummary = {
    ...Object.fromEntries(ATTENDANCE_STATUSES.map((status) => [status, 0])),
    total: 0,
    recorded: 0,
  };
  // Tanggal di luar rentang semester terpilih: roster kosong (filter jujur),
  // bukan roster tanggal lain yang menyamar.
  if (semester && (date < semester.startsOn || date > semester.endsOn)) {
    return {
      classId,
      className: klass.name,
      unitId: klass.unit_id,
      date,
      slot,
      data: [],
      summary: emptySummary,
      semesterId: semester.id,
      selectedSemester: semester,
    };
  }
  // Melihat semester terpilih: anggota rombel saat itu (termasuk yang sudah
  // moved/lulus setelahnya) tetap tampil; tanpa semester perilaku lama.
  const memberWhere = semester
    ? `cs.class_id = $1 AND cs.status IN ('active', 'moved')`
    : `cs.class_id = $1 AND cs.status = 'active'`;
  const studentJoin = semester
    ? 'JOIN students s ON s.id = cs.student_id'
    : `JOIN students s ON s.id = cs.student_id AND s.status = 'active'`;
  const rows = await db.query(
    `SELECT s.id AS "studentId", s.full_name AS "fullName", s.nisn, s.nis, s.gender,
            ar.status, ar.note,
            lr.kind AS "leaveKind", lr.reason AS "leaveReason"
     FROM class_students cs
     ${studentJoin}
     LEFT JOIN attendance_records ar
       ON ar.student_id = s.id AND ar.attendance_date = $2
      AND ar.source = $3
      AND ($4::uuid IS NULL OR ar.schedule_slot_id = $4::uuid)
     LEFT JOIN leave_requests lr
       ON lr.student_id = s.id AND lr.status = 'approved'
      AND $2::date BETWEEN lr.starts_on AND lr.ends_on
     WHERE ${memberWhere}
     ORDER BY s.full_name`,
    [classId, date, slot ? 'subject' : 'daily', slotId],
  );
  const data = (rows.rows as Array<Record<string, unknown>>).map((row) => ({
    ...row,
    // Izin/sakit yang sudah disetujui menjadi status awal yang jujur.
    status: row.status ?? (row.leaveKind === 'sick' ? 'sick' : row.leaveKind ? 'permission' : null),
    fromLeave: !row.status && Boolean(row.leaveKind),
  }));
  const summary = Object.fromEntries(
    ATTENDANCE_STATUSES.map((status) => [
      status,
      data.filter((row) => row.status === status).length,
    ]),
  );
  return {
    classId,
    className: klass.name,
    unitId: klass.unit_id,
    date,
    slot,
    data,
    summary: { ...summary, total: data.length, recorded: data.filter((r) => r.status).length },
    ...(semester ? { semesterId: semester.id, selectedSemester: semester } : {}),
  };
}

export async function saveAttendanceBulk(
  db: Db,
  user: CurrentUser,
  body: Record<string, unknown>,
) {
  const institutionId = await institutionOrThrow(db, user);
  const classId = requiredStr(body.classId, 'classId', 'Rombel');
  const klass = await classOrThrow(db, classId);
  const date = validDate(body.date ?? todayWib());
  const slotId = nullableStr(body.slotId);
  const slot = slotId ? await slotOrThrow(db, slotId) : null;
  if (slot && slot.classId !== classId) {
    throw new ApiError(400, 'validation', 'Jadwal bukan milik rombel ini.');
  }
  await assertCanWriteAttendance(db, user, klass, slot, date);

  const records = Array.isArray(body.records) ? body.records : [];
  if (records.length === 0) {
    throw new ApiError(400, 'validation', 'Tidak ada data absensi yang dikirim.');
  }
  const members = await db.query<{ student_id: string }>(
    `SELECT cs.student_id FROM class_students cs
     JOIN students s ON s.id = cs.student_id AND s.status = 'active'
     WHERE cs.class_id = $1 AND cs.status = 'active'`,
    [classId],
  );
  const memberIds = new Set(members.rows.map((row) => row.student_id));
  const cleaned: Array<{ studentId: string; status: string; note: string | null }> = [];
  for (const item of records as Array<Record<string, unknown>>) {
    const studentId = str(item?.studentId);
    const status = str(item?.status);
    if (!memberIds.has(studentId)) {
      throw new ApiError(400, 'validation', 'Ada siswa yang bukan anggota rombel ini.');
    }
    if (!ATTENDANCE_STATUSES.includes(status)) {
      throw new ApiError(400, 'validation', 'Status absensi tidak valid.');
    }
    cleaned.push({ studentId, status, note: nullableStr(item?.note) });
  }

  const source = slot ? 'subject' : 'daily';
  const before = await db.query(
    `SELECT student_id AS "studentId", status FROM attendance_records
     WHERE class_id = $1 AND attendance_date = $2 AND source = $3
       AND ($4::uuid IS NULL OR schedule_slot_id = $4::uuid)`,
    [classId, date, source, slotId],
  );
  await db.transaction(async (tx) => {
    for (const record of cleaned) {
      if (source === 'daily') {
        await tx.query(
          `INSERT INTO attendance_records
             (unit_id, class_id, student_id, schedule_slot_id, attendance_date, source, status, note, recorded_by)
           VALUES ($1,$2,$3,NULL,$4,'daily',$5,$6,$7)
           ON CONFLICT (student_id, attendance_date) WHERE source = 'daily'
           DO UPDATE SET status = EXCLUDED.status, note = EXCLUDED.note,
                         class_id = EXCLUDED.class_id, recorded_by = EXCLUDED.recorded_by,
                         updated_at = now()`,
          [klass.unit_id, classId, record.studentId, date, record.status, record.note, user.id],
        );
      } else {
        await tx.query(
          `INSERT INTO attendance_records
             (unit_id, class_id, student_id, schedule_slot_id, attendance_date, source, status, note, recorded_by)
           VALUES ($1,$2,$3,$4,$5,'subject',$6,$7,$8)
           ON CONFLICT (student_id, schedule_slot_id, attendance_date) WHERE source = 'subject'
           DO UPDATE SET status = EXCLUDED.status, note = EXCLUDED.note,
                         recorded_by = EXCLUDED.recorded_by, updated_at = now()`,
          [klass.unit_id, classId, record.studentId, slotId, date, record.status, record.note, user.id],
        );
      }
    }
  });
  await audit(
    db, user, 'save_attendance', 'attendance', classId,
    before.rows,
    { date, source, slotId, records: cleaned },
    klass.unit_id,
  );
  // Kabar WhatsApp ketidakhadiran harian (alpa/sakit/izin). Absensi per
  // mapel tidak dikabari agar orang tua tidak menerima pesan beruntun.
  // Simpan ulang status yang sama tidak mengirim ulang (dedupe_key);
  // perubahan status membuat kabar baru.
  if (source === 'daily') {
    const beforeStatus = new Map(
      (before.rows as Array<Record<string, unknown>>).map((row) => [
        String(row.studentId), String(row.status),
      ]),
    );
    for (const record of cleaned) {
      if (!['absent', 'sick', 'permission'].includes(record.status)) continue;
      if (beforeStatus.get(record.studentId) === record.status) continue;
      await safeNotify('ketidakhadiran', () => notifyAttendance(db, {
        institutionId,
        studentId: record.studentId,
        date,
        status: record.status,
      }));
    }
  }
  const rosterUrl = new URL('http://localhost/api/attendance/roster');
  rosterUrl.searchParams.set('classId', classId);
  rosterUrl.searchParams.set('date', date);
  if (slotId) rosterUrl.searchParams.set('slotId', slotId);
  return attendanceRoster(db, user, rosterUrl);
}

export async function attendanceSummary(db: Db, user: CurrentUser, url: URL) {
  await institutionOrThrow(db, user);
  const semester = await resolveSemesterFromUrl(db, user, url);
  // Dengan semester terpilih tanpa parameter month, rentang semester yang
  // berlaku (bukan bulan berjalan). Keduanya ada -> irisan keduanya.
  const monthParam = url.searchParams.get('month');
  const month = monthParam || !semester ? validMonth(monthParam) : null;
  const classId = url.searchParams.get('classId');
  const studentId = url.searchParams.get('studentId');
  const params: unknown[] = [];
  const where = [`ar.source = 'daily'`];
  if (month) {
    params.push(month);
    where.push(`to_char(ar.attendance_date, 'YYYY-MM') = $${params.length}`);
  }
  if (semester) {
    params.push(semester.startsOn, semester.endsOn);
    where.push(dateInSemesterSql(
      'ar.attendance_date', `$${params.length - 1}`, `$${params.length}`,
    ));
  }
  if (classId) {
    const klass = await classOrThrow(db, classId);
    await assertCanViewClass(db, user, klass);
    params.push(classId);
    where.push(`ar.class_id = $${params.length}`);
  } else if (studentId) {
    // Siswa hanya dirinya, orang tua hanya anaknya, guru hanya siswa kelasnya.
    const student = await db.query<{ unit_id: string }>(
      'SELECT unit_id FROM students WHERE id = $1',
      [studentId],
    );
    if (!student.rows[0]) throw new ApiError(404, 'not_found', 'Siswa tidak ditemukan.');
    if (user.role === 'student') {
      if ((await studentIdOf(db, user)) !== studentId) {
        throw new ApiError(403, 'forbidden', 'Anda hanya bisa melihat kehadiran Anda sendiri.');
      }
    } else if (user.role === 'guardian') {
      if (!(await guardianStudentIds(db, user)).includes(studentId)) {
        throw new ApiError(403, 'forbidden', 'Siswa ini bukan anak Anda.');
      }
    } else if (user.role === 'teacher') {
      const classIds = await classIdsOfStudents(
        db, [studentId], semester?.academicYearId,
      );
      let allowed = false;
      for (const id of classIds) {
        try {
          await assertCanViewClass(db, user, await classOrThrow(db, id));
          allowed = true;
        } catch { /* coba rombel berikutnya */ }
      }
      if (!allowed) throw new ApiError(403, 'forbidden', 'Siswa ini bukan siswa kelas Anda.');
    } else {
      assertUnitVisible(await visibleUnitIds(db, user), student.rows[0].unit_id);
    }
    params.push(studentId);
    where.push(`ar.student_id = $${params.length}`);
  } else {
    const visible = await visibleUnitIds(db, user);
    if (user.role === 'teacher') {
      const own = await teacherIdOf(db, user);
      params.push(own);
      where.push(`EXISTS (SELECT 1 FROM classes c WHERE c.id = ar.class_id
                    AND (c.homeroom_teacher_id = $${params.length}
                         OR EXISTS (SELECT 1 FROM teaching_assignments ta
                                    WHERE ta.class_id = c.id AND ta.teacher_id = $${params.length})))`);
    } else if (user.role === 'student' || user.role === 'guardian') {
      const ids = user.role === 'student'
        ? [await studentIdOf(db, user)].filter(Boolean) as string[]
        : await guardianStudentIds(db, user);
      if (ids.length === 0) where.push('FALSE');
      else {
        params.push(ids);
        where.push(`ar.student_id = ANY($${params.length}::uuid[])`);
      }
    } else if (visible !== null) {
      if (visible.length === 0) where.push('FALSE');
      else {
        params.push(visible);
        where.push(`ar.unit_id = ANY($${params.length}::uuid[])`);
      }
    }
    const unitId = url.searchParams.get('unitId');
    if (unitId) {
      assertUnitVisible(visible, unitId);
      params.push(unitId);
      where.push(`ar.unit_id = $${params.length}`);
    }
  }
  const rows = await db.query(
    `SELECT s.id AS "studentId", s.full_name AS "fullName", s.nisn, s.nis,
            c.name AS "className", u.name AS "unitName",
            count(*) FILTER (WHERE ar.status = 'present')::int AS present,
            count(*) FILTER (WHERE ar.status = 'sick')::int AS sick,
            count(*) FILTER (WHERE ar.status = 'permission')::int AS permission,
            count(*) FILTER (WHERE ar.status = 'absent')::int AS absent,
            count(*) FILTER (WHERE ar.status = 'late')::int AS late,
            count(*)::int AS total
     FROM attendance_records ar
     JOIN students s ON s.id = ar.student_id
     JOIN classes c ON c.id = ar.class_id
     JOIN units u ON u.id = ar.unit_id
     WHERE ${where.join(' AND ')}
     GROUP BY s.id, s.full_name, s.nisn, s.nis, c.name, u.name
     ORDER BY c.name, s.full_name`,
    params,
  );
  return {
    month,
    data: rows.rows,
    total: rows.rows.length,
    ...(semester ? { semesterId: semester.id, selectedSemester: semester } : {}),
  };
}

/** Kehadiran anak/diri sendiri untuk orang tua dan siswa. */
export async function myAttendance(db: Db, user: CurrentUser, url: URL) {
  requireRole(user, ['guardian', 'student']);
  await institutionOrThrow(db, user);
  const semester = await resolveSemesterFromUrl(db, user, url);
  const monthParam = url.searchParams.get('month');
  const month = monthParam || !semester ? validMonth(monthParam) : null;
  const studentIds = user.role === 'student'
    ? [await studentIdOf(db, user)].filter(Boolean) as string[]
    : await guardianStudentIds(db, user);
  const semesterFields = semester
    ? { semesterId: semester.id, selectedSemester: semester }
    : {};
  if (studentIds.length === 0) return { month, children: [], ...semesterFields };
  const students = await db.query(
    `SELECT s.id AS "studentId", s.full_name AS "fullName", u.name AS "unitName",
            u.level AS "unitLevel", c.name AS "className"
     FROM students s JOIN units u ON u.id = s.unit_id
     LEFT JOIN class_students cs ON cs.student_id = s.id
       AND ($2::uuid IS NULL AND cs.status = 'active'
            OR $2::uuid IS NOT NULL AND cs.class_id IN (
              SELECT id FROM classes WHERE academic_year_id = $2::uuid))
     LEFT JOIN classes c ON c.id = cs.class_id
     WHERE s.id = ANY($1::uuid[]) ORDER BY s.full_name`,
    [studentIds, semester?.academicYearId ?? null],
  );
  const children = [];
  const seenStudents = new Set<string>();
  for (const student of students.rows as Array<Record<string, unknown>>) {
    if (seenStudents.has(String(student.studentId))) continue;
    seenStudents.add(String(student.studentId));
    const params: unknown[] = [student.studentId];
    const where = [`student_id = $1`, `source = 'daily'`];
    if (month) {
      params.push(month);
      where.push(`to_char(attendance_date, 'YYYY-MM') = $${params.length}`);
    }
    if (semester) {
      params.push(semester.startsOn, semester.endsOn);
      where.push(dateInSemesterSql(
        'attendance_date', `$${params.length - 1}`, `$${params.length}`,
      ));
    }
    const records = await db.query(
      `SELECT to_char(attendance_date, 'YYYY-MM-DD') AS date, status, note, source
       FROM attendance_records
       WHERE ${where.join(' AND ')}
       ORDER BY attendance_date DESC`,
      params,
    );
    const summary = Object.fromEntries(
      ATTENDANCE_STATUSES.map((status) => [
        status,
        (records.rows as Array<Record<string, unknown>>).filter((r) => r.status === status).length,
      ]),
    );
    children.push({ ...student, records: records.rows, summary: { ...summary, total: records.rows.length } });
  }
  return { month, children, ...semesterFields };
}

export async function exportAttendance(db: Db, user: CurrentUser, url: URL) {
  requireRole(user, [...ADMIN_ROLES, 'principal', 'vice_curriculum', 'teacher']);
  const format = (url.searchParams.get('format') ?? 'csv').toLowerCase();
  if (!['csv', 'xlsx'].includes(format)) {
    throw new ApiError(400, 'validation', 'Format ekspor harus csv atau xlsx.');
  }
  const summary = await attendanceSummary(db, user, url);
  const periodLabel = summary.month
    ?? (summary.selectedSemester as SemesterInfo | undefined)?.label
    ?? 'semester';
  const headers = ['nama', 'nisn', 'nis', 'unit', 'rombel', 'hadir', 'sakit', 'izin', 'alpa', 'terlambat', 'total_hari_tercatat', 'bulan'];
  const rows = (summary.data as Array<Record<string, unknown>>).map((row) => [
    row.fullName, row.nisn ?? '', row.nis ?? '', row.unitName, row.className,
    row.present, row.sick, row.permission, row.absent, row.late, row.total, periodLabel,
  ]);
  const filename = `rekap-absensi-${periodLabel.replace(/[^A-Za-z0-9]+/g, '-')}.${format}`;
  if (format === 'xlsx') {
    return {
      buffer: await writeExcel('Rekap Absensi', headers, rows),
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      filename,
    };
  }
  return {
    buffer: Buffer.from(toCsv(headers, rows), 'utf8'),
    contentType: 'text/csv; charset=utf-8',
    filename,
  };
}

/* ---------- Izin / sakit ---------- */

const LEAVE_SELECT = `
  lr.id, lr.unit_id AS "unitId", lr.student_id AS "studentId",
  s.full_name AS "studentName", c.name AS "className", u.name AS "unitName",
  lr.kind, to_char(lr.starts_on, 'YYYY-MM-DD') AS "startsOn",
  to_char(lr.ends_on, 'YYYY-MM-DD') AS "endsOn", lr.reason, lr.status,
  lr.decision_note AS "decisionNote", lr.created_at AS "createdAt"`;
const LEAVE_FROM = `
  FROM leave_requests lr
  JOIN students s ON s.id = lr.student_id
  JOIN units u ON u.id = lr.unit_id
  LEFT JOIN class_students cs ON cs.student_id = s.id AND cs.status = 'active'
  LEFT JOIN classes c ON c.id = cs.class_id`;

export async function listLeaveRequests(db: Db, user: CurrentUser, url: URL) {
  await institutionOrThrow(db, user);
  const params: unknown[] = [];
  const where: string[] = [];
  if (user.role === 'student') {
    params.push(await studentIdOf(db, user));
    where.push(`lr.student_id = $${params.length}`);
  } else if (user.role === 'guardian') {
    const ids = await guardianStudentIds(db, user);
    if (ids.length === 0) where.push('FALSE');
    else {
      params.push(ids);
      where.push(`lr.student_id = ANY($${params.length}::uuid[])`);
    }
  } else if (user.role === 'teacher') {
    const own = await teacherIdOf(db, user);
    params.push(own);
    where.push(`EXISTS (SELECT 1 FROM class_students cs2
                  JOIN classes c2 ON c2.id = cs2.class_id
                  WHERE cs2.student_id = lr.student_id AND cs2.status = 'active'
                    AND c2.homeroom_teacher_id = $${params.length})`);
  } else {
    const visible = await visibleUnitIds(db, user);
    if (visible !== null) {
      if (visible.length === 0) where.push('FALSE');
      else {
        params.push(visible);
        where.push(`lr.unit_id = ANY($${params.length}::uuid[])`);
      }
    }
  }
  const status = url.searchParams.get('status');
  if (status) {
    params.push(status);
    where.push(`lr.status = $${params.length}`);
  }
  const rows = await db.query(
    `SELECT DISTINCT ${LEAVE_SELECT} ${LEAVE_FROM}
     ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
     ORDER BY lr.created_at DESC LIMIT 100`,
    params,
  );
  return { data: rows.rows, total: rows.rows.length };
}

export async function createLeaveRequest(
  db: Db,
  user: CurrentUser,
  body: Record<string, unknown>,
) {
  requireRole(user, [...ADMIN_ROLES, 'teacher', 'guardian', 'student']);
  await institutionOrThrow(db, user);
  const studentId = requiredStr(body.studentId, 'studentId', 'Siswa');
  const student = await db.query<{ unit_id: string }>(
    'SELECT unit_id FROM students WHERE id = $1',
    [studentId],
  );
  if (!student.rows[0]) throw new ApiError(404, 'not_found', 'Siswa tidak ditemukan.');
  if (user.role === 'student' && (await studentIdOf(db, user)) !== studentId) {
    throw new ApiError(403, 'forbidden', 'Anda hanya bisa mengajukan izin untuk diri sendiri.');
  }
  if (user.role === 'guardian' && !(await guardianStudentIds(db, user)).includes(studentId)) {
    throw new ApiError(403, 'forbidden', 'Siswa ini bukan anak Anda.');
  }
  if (user.role === 'teacher') {
    const classIds = await classIdsOfStudents(db, [studentId]);
    let allowed = false;
    for (const id of classIds) {
      try {
        await assertCanViewClass(db, user, await classOrThrow(db, id));
        allowed = true;
      } catch { /* lanjut */ }
    }
    if (!allowed) throw new ApiError(403, 'forbidden', 'Siswa ini bukan siswa kelas Anda.');
  }
  if (ADMIN_ROLES.includes(user.role)) {
    assertUnitVisible(await visibleUnitIds(db, user), student.rows[0].unit_id);
  }
  const kind = str(body.kind);
  if (!['sick', 'permission'].includes(kind)) {
    throw new ApiError(400, 'validation', 'Jenis izin harus sakit atau izin.');
  }
  const startsOn = validDate(body.startsOn, 'startsOn', 'Tanggal mulai');
  const endsOn = validDate(body.endsOn ?? startsOn, 'endsOn', 'Tanggal selesai');
  if (endsOn < startsOn) {
    throw new ApiError(400, 'validation', 'Tanggal selesai tidak boleh sebelum tanggal mulai.');
  }
  const reason = requiredStr(body.reason, 'reason', 'Keterangan');
  // Admin/wali yang mencatat langsung dianggap disetujui; pengajuan orang
  // tua/siswa menunggu persetujuan.
  const status = ADMIN_ROLES.includes(user.role) || user.role === 'teacher'
    ? 'approved'
    : 'pending';
  const result = await db.query<{ id: string }>(
    `INSERT INTO leave_requests
       (unit_id, student_id, kind, starts_on, ends_on, reason, status, requested_by,
        decided_by, decided_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
    [
      student.rows[0].unit_id, studentId, kind, startsOn, endsOn, reason, status,
      user.id, status === 'approved' ? user.id : null,
      status === 'approved' ? new Date() : null,
    ],
  );
  const row = await db.query(
    `SELECT ${LEAVE_SELECT} ${LEAVE_FROM} WHERE lr.id = $1 LIMIT 1`,
    [result.rows[0].id],
  );
  await audit(db, user, 'create', 'leave_request', result.rows[0].id, null, row.rows[0], student.rows[0].unit_id);
  if (status === 'approved') {
    const institutionId = await institutionOrThrow(db, user);
    await safeNotify('keputusan izin', () => notifyLeaveDecision(db, {
      institutionId,
      leaveRequestId: result.rows[0].id,
      studentId,
      kind,
      startsOn,
      endsOn,
      status,
      decisionNote: null,
      requestedByUserId: user.id,
    }));
  }
  return row.rows[0];
}

export async function decideLeaveRequest(
  db: Db,
  user: CurrentUser,
  id: string,
  body: Record<string, unknown>,
) {
  requireRole(user, [...ADMIN_ROLES, 'teacher']);
  if (!isUuid(id)) throw new ApiError(404, 'not_found', 'Pengajuan izin tidak ditemukan.');
  const existing = await db.query<{
    unit_id: string; student_id: string; status: string; kind: string;
    starts_on: string; ends_on: string; requested_by: string | null;
  }>(
    `SELECT unit_id, student_id, status, kind,
            to_char(starts_on, 'YYYY-MM-DD') AS starts_on,
            to_char(ends_on, 'YYYY-MM-DD') AS ends_on, requested_by
     FROM leave_requests WHERE id = $1`,
    [id],
  );
  if (!existing.rows[0]) throw new ApiError(404, 'not_found', 'Pengajuan izin tidak ditemukan.');
  if (user.role === 'teacher') {
    const own = await teacherIdOf(db, user);
    const homeroom = await db.query(
      `SELECT 1 FROM class_students cs JOIN classes c ON c.id = cs.class_id
       WHERE cs.student_id = $1 AND cs.status = 'active' AND c.homeroom_teacher_id = $2`,
      [existing.rows[0].student_id, own],
    );
    if (homeroom.rows.length === 0) {
      throw new ApiError(403, 'forbidden', 'Hanya wali kelas siswa ini atau admin yang bisa memutuskan izin.');
    }
  } else {
    assertUnitVisible(await visibleUnitIds(db, user), existing.rows[0].unit_id);
  }
  const status = str(body.status);
  if (!['approved', 'rejected'].includes(status)) {
    throw new ApiError(400, 'validation', 'Keputusan harus disetujui atau ditolak.');
  }
  await db.query(
    `UPDATE leave_requests SET status = $1, decided_by = $2, decided_at = now(),
            decision_note = $3, updated_at = now() WHERE id = $4`,
    [status, user.id, nullableStr(body.decisionNote), id],
  );
  const row = await db.query(
    `SELECT ${LEAVE_SELECT} ${LEAVE_FROM} WHERE lr.id = $1 LIMIT 1`,
    [id],
  );
  await audit(db, user, 'decide', 'leave_request', id, existing.rows[0], row.rows[0], existing.rows[0].unit_id);
  const institutionId = await institutionOrThrow(db, user);
  await safeNotify('keputusan izin', () => notifyLeaveDecision(db, {
    institutionId,
    leaveRequestId: id,
    studentId: existing.rows[0].student_id,
    kind: existing.rows[0].kind,
    startsOn: existing.rows[0].starts_on,
    endsOn: existing.rows[0].ends_on,
    status,
    decisionNote: nullableStr(body.decisionNote),
    requestedByUserId: existing.rows[0].requested_by,
  }));
  return row.rows[0];
}

/* ================= Jurnal mengajar ================= */

const JOURNAL_SELECT = `
  tj.id, tj.unit_id AS "unitId", u.name AS "unitName",
  tj.teacher_id AS "teacherId", t.full_name AS "teacherName",
  tj.schedule_slot_id AS "scheduleSlotId",
  tj.class_id AS "classId", c.name AS "className",
  tj.subject_id AS "subjectId", sub.name AS "subjectName",
  to_char(tj.journal_date, 'YYYY-MM-DD') AS "date",
  tj.material, tj.activity, tj.obstacle, tj.follow_up AS "followUp",
  tj.present_count AS "presentCount", tj.total_count AS "totalCount",
  to_char(ss.start_time, 'HH24:MI') AS "startTime",
  to_char(ss.end_time, 'HH24:MI') AS "endTime",
  ss.day_of_week AS "dayOfWeek", ss.period,
  tj.created_at AS "createdAt", tj.updated_at AS "updatedAt"`;
const JOURNAL_FROM = `
  FROM teaching_journals tj
  JOIN units u ON u.id = tj.unit_id
  JOIN teachers t ON t.id = tj.teacher_id
  JOIN classes c ON c.id = tj.class_id
  JOIN subjects sub ON sub.id = tj.subject_id
  JOIN schedule_slots ss ON ss.id = tj.schedule_slot_id`;

/** Jurnal guru login pada satu tanggal: slot jadwal + status terisi/belum. */
export async function journalsToday(db: Db, user: CurrentUser, url: URL) {
  requireRole(user, ['teacher', ...ADMIN_ROLES, 'principal', 'vice_curriculum']);
  const date = validDate(url.searchParams.get('date') ?? todayWib());
  const schedule = await scheduleOnDate(db, user, new URL(`http://localhost/api/schedule/today?date=${date}`));
  const slotIds = (schedule.data as Array<Record<string, unknown>>).map((slot) => slot.id);
  let journals: Array<Record<string, unknown>> = [];
  if (slotIds.length > 0) {
    const rows = await db.query(
      `SELECT ${JOURNAL_SELECT} ${JOURNAL_FROM}
       WHERE tj.schedule_slot_id = ANY($1::uuid[]) AND tj.journal_date = $2`,
      [slotIds, date],
    );
    journals = rows.rows as Array<Record<string, unknown>>;
  }
  const bySlot = new Map(journals.map((journal) => [String(journal.scheduleSlotId), journal]));
  const data = (schedule.data as Array<Record<string, unknown>>).map((slot) => ({
    slot,
    journal: bySlot.get(String(slot.id)) ?? null,
    filled: bySlot.has(String(slot.id)),
  }));
  return {
    date,
    dayLabel: schedule.dayLabel,
    data,
    summary: {
      total: data.filter((item) => !item.slot.isHoliday).length,
      filled: data.filter((item) => item.filled).length,
    },
  };
}

function journalPayload(body: Record<string, unknown>) {
  return {
    material: requiredStr(body.material, 'material', 'Materi'),
    activity: nullableStr(body.activity),
    obstacle: nullableStr(body.obstacle),
    followUp: nullableStr(body.followUp),
  };
}

async function attendanceCountsForSlot(
  db: Db,
  slotId: string,
  classId: string,
  date: string,
): Promise<{ present: number | null; total: number | null }> {
  const subject = await db.query<{ present: string; total: string }>(
    `SELECT count(*) FILTER (WHERE status IN ('present', 'late')) AS present,
            count(*) AS total
     FROM attendance_records
     WHERE schedule_slot_id = $1 AND attendance_date = $2 AND source = 'subject'`,
    [slotId, date],
  );
  if (Number(subject.rows[0].total) > 0) {
    return { present: Number(subject.rows[0].present), total: Number(subject.rows[0].total) };
  }
  const daily = await db.query<{ present: string; total: string }>(
    `SELECT count(*) FILTER (WHERE status IN ('present', 'late')) AS present,
            count(*) AS total
     FROM attendance_records
     WHERE class_id = $1 AND attendance_date = $2 AND source = 'daily'`,
    [classId, date],
  );
  if (Number(daily.rows[0].total) > 0) {
    return { present: Number(daily.rows[0].present), total: Number(daily.rows[0].total) };
  }
  return { present: null, total: null };
}

export async function createJournal(
  db: Db,
  user: CurrentUser,
  body: Record<string, unknown>,
) {
  requireRole(user, ['teacher', ...ADMIN_ROLES]);
  await institutionOrThrow(db, user);
  const slotId = requiredStr(body.scheduleSlotId, 'scheduleSlotId', 'Jadwal');
  const slot = await slotOrThrow(db, slotId);
  const date = validDate(body.date ?? todayWib());
  if (date > todayWib()) {
    throw new ApiError(400, 'validation', 'Jurnal tidak bisa diisi untuk tanggal yang belum terjadi.');
  }
  if (dayOfWeek(date) !== Number(slot.dayOfWeek)) {
    throw new ApiError(
      400, 'validation',
      `Tanggal itu bukan hari ${DAY_LABELS[Number(slot.dayOfWeek)]} sesuai jadwalnya.`,
    );
  }
  let teacherId = String(slot.teacherId);
  if (user.role === 'teacher') {
    const own = await teacherIdOf(db, user);
    if (!own) throw new ApiError(403, 'forbidden', 'Akun guru belum terhubung ke data guru.');
    if (own !== teacherId) {
      const substitute = await db.query(
        `SELECT 1 FROM schedule_exceptions
         WHERE schedule_slot_id = $1 AND exception_date = $2 AND substitute_teacher_id = $3`,
        [slotId, date, own],
      );
      if (substitute.rows.length === 0) {
        throw new ApiError(403, 'forbidden', 'Jurnal ini bukan jadwal mengajar Anda.');
      }
      teacherId = own;
    }
  } else {
    assertUnitVisible(await visibleUnitIds(db, user), String(slot.unitId));
    teacherId = nullableStr(body.teacherId) ?? teacherId;
  }
  const data = journalPayload(body);
  const counts = await attendanceCountsForSlot(db, slotId, String(slot.classId), date);
  try {
    const result = await db.query<{ id: string }>(
      `INSERT INTO teaching_journals
         (unit_id, teacher_id, schedule_slot_id, class_id, subject_id, journal_date,
          material, activity, obstacle, follow_up, present_count, total_count, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
      [
        slot.unitId, teacherId, slotId, slot.classId, slot.subjectId, date,
        data.material, data.activity, data.obstacle, data.followUp,
        counts.present, counts.total, user.id,
      ],
    );
    const row = await db.query(
      `SELECT ${JOURNAL_SELECT} ${JOURNAL_FROM} WHERE tj.id = $1`,
      [result.rows[0].id],
    );
    await audit(db, user, 'create', 'teaching_journal', result.rows[0].id, null, row.rows[0], String(slot.unitId));
    return row.rows[0];
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (/unique|duplicate/i.test(message)) {
      throw new ApiError(409, 'conflict', 'Jurnal untuk jadwal dan tanggal ini sudah terisi. Ubah jurnal yang ada.');
    }
    throw error;
  }
}

export async function updateJournal(
  db: Db,
  user: CurrentUser,
  id: string,
  body: Record<string, unknown>,
) {
  requireRole(user, ['teacher', ...ADMIN_ROLES]);
  if (!isUuid(id)) throw new ApiError(404, 'not_found', 'Jurnal tidak ditemukan.');
  const before = await db.query(
    `SELECT ${JOURNAL_SELECT} ${JOURNAL_FROM} WHERE tj.id = $1`,
    [id],
  );
  if (!before.rows[0]) throw new ApiError(404, 'not_found', 'Jurnal tidak ditemukan.');
  const journal = before.rows[0] as Record<string, unknown>;
  if (user.role === 'teacher') {
    const own = await teacherIdOf(db, user);
    if (own !== journal.teacherId) {
      throw new ApiError(403, 'forbidden', 'Anda hanya bisa mengubah jurnal Anda sendiri.');
    }
    // Terkunci setelah 7 hari dari tanggal mengajar; admin tetap bisa membuka.
    if (String(journal.date) < addDays(todayWib(), -7)) {
      throw new ApiError(
        403, 'journal_locked',
        'Jurnal sudah terkunci karena lebih dari 7 hari. Hubungi admin madrasah bila perlu koreksi.',
      );
    }
  } else {
    assertUnitVisible(await visibleUnitIds(db, user), String(journal.unitId));
  }
  const data = journalPayload({ ...journal, ...body });
  const counts = await attendanceCountsForSlot(
    db, String(journal.scheduleSlotId), String(journal.classId), String(journal.date),
  );
  await db.query(
    `UPDATE teaching_journals SET material=$1, activity=$2, obstacle=$3,
            follow_up=$4, present_count=$5, total_count=$6, updated_at=now()
     WHERE id=$7`,
    [
      data.material, data.activity, data.obstacle, data.followUp,
      counts.present ?? journal.presentCount, counts.total ?? journal.totalCount, id,
    ],
  );
  const row = await db.query(
    `SELECT ${JOURNAL_SELECT} ${JOURNAL_FROM} WHERE tj.id = $1`,
    [id],
  );
  await audit(db, user, 'update', 'teaching_journal', id, journal, row.rows[0], String(journal.unitId));
  return row.rows[0];
}

export async function listJournals(db: Db, user: CurrentUser, url: URL) {
  requireRole(user, ['teacher', ...ADMIN_ROLES, 'principal', 'vice_curriculum']);
  await institutionOrThrow(db, user);
  const semester = await resolveSemesterFromUrl(db, user, url);
  const params: unknown[] = [];
  const where: string[] = [];
  if (user.role === 'teacher') {
    params.push(await teacherIdOf(db, user));
    where.push(`tj.teacher_id = $${params.length}`);
  } else {
    const visible = await visibleUnitIds(db, user);
    if (visible !== null) {
      if (visible.length === 0) where.push('FALSE');
      else {
        params.push(visible);
        where.push(`tj.unit_id = ANY($${params.length}::uuid[])`);
      }
    }
    const teacherId = url.searchParams.get('teacherId');
    if (teacherId) {
      params.push(teacherId);
      where.push(`tj.teacher_id = $${params.length}`);
    }
    const unitId = url.searchParams.get('unitId');
    if (unitId) {
      assertUnitVisible(visible, unitId);
      params.push(unitId);
      where.push(`tj.unit_id = $${params.length}`);
    }
  }
  const classId = url.searchParams.get('classId');
  if (classId) {
    params.push(classId);
    where.push(`tj.class_id = $${params.length}`);
  }
  const month = url.searchParams.get('month');
  if (month) {
    params.push(validMonth(month));
    where.push(`to_char(tj.journal_date, 'YYYY-MM') = $${params.length}`);
  }
  if (semester) {
    params.push(semester.startsOn, semester.endsOn);
    where.push(dateInSemesterSql(
      'tj.journal_date', `$${params.length - 1}`, `$${params.length}`,
    ));
  }
  const paging = pageParams(url);
  const total = await db.query<{ count: string }>(
    `SELECT count(*) ${JOURNAL_FROM} ${where.length ? `WHERE ${where.join(' AND ')}` : ''}`,
    params,
  );
  const rows = await db.query(
    `SELECT ${JOURNAL_SELECT} ${JOURNAL_FROM}
     ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
     ORDER BY tj.journal_date DESC, ss.start_time
     LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, paging.pageSize, paging.offset],
  );
  return paged(rows.rows, Number(total.rows[0].count), paging);
}

/** Rekap keterisian jurnal per guru dalam satu bulan/semester (supervisi). */
export async function journalSummary(db: Db, user: CurrentUser, url: URL) {
  requireRole(user, ['teacher', ...ADMIN_ROLES, 'principal', 'vice_curriculum']);
  await institutionOrThrow(db, user);
  const semester = await resolveSemesterFromUrl(db, user, url);
  const monthParam = url.searchParams.get('month');
  const month = monthParam || !semester ? validMonth(monthParam) : null;
  // Periode hitung: bulan, rentang semester, atau irisan keduanya.
  let periodStart: string;
  let periodEnd: string;
  if (month) {
    const [year, monthNumber] = month.split('-').map(Number);
    const daysInMonth = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
    periodStart = `${month}-01`;
    periodEnd = `${month}-${String(daysInMonth).padStart(2, '0')}`;
  } else {
    periodStart = semester!.startsOn;
    periodEnd = semester!.endsOn;
  }
  if (semester && month) {
    if (semester.startsOn > periodStart) periodStart = semester.startsOn;
    if (semester.endsOn < periodEnd) periodEnd = semester.endsOn;
  }
  const semesterFields = semester
    ? { semesterId: semester.id, selectedSemester: semester }
    : {};
  if (periodStart > periodEnd) {
    return { month, data: [], total: 0, ...semesterFields };
  }
  const visible = await visibleUnitIds(db, user);
  const params: unknown[] = [];
  const unitWhere: string[] = [];
  const journalWhere: string[] = [];
  if (user.role === 'teacher') {
    params.push(await teacherIdOf(db, user));
    unitWhere.push(`ss.teacher_id = $${params.length}`);
    journalWhere.push(`tj.teacher_id = $${params.length}`);
  } else if (visible !== null) {
    if (visible.length === 0) {
      unitWhere.push('FALSE');
      journalWhere.push('FALSE');
    } else {
      params.push(visible);
      unitWhere.push(`ss.unit_id = ANY($${params.length}::uuid[])`);
      journalWhere.push(`tj.unit_id = ANY($${params.length}::uuid[])`);
    }
  }
  const unitId = url.searchParams.get('unitId');
  if (unitId && user.role !== 'teacher') {
    assertUnitVisible(visible, unitId);
    params.push(unitId);
    unitWhere.push(`ss.unit_id = $${params.length}`);
    journalWhere.push(`tj.unit_id = $${params.length}`);
  }
  const journalParamCount = params.length;
  if (semester) {
    params.push(semester.id);
    unitWhere.push(`ss.semester_id = $${params.length}`);
  }
  // Slot terjadwal guru pada periode itu; kewajiban dihitung dari kemunculan
  // hari jadwalnya di periode tersebut (libur insidental tidak dikurangkan,
  // dinyatakan apa adanya di tampilan).
  const slots = await db.query<Record<string, unknown>>(
    `SELECT ss.teacher_id AS "teacherId", t.full_name AS "teacherName",
            ss.day_of_week AS "dayOfWeek", count(*)::int AS "slotCount"
     FROM schedule_slots ss JOIN teachers t ON t.id = ss.teacher_id
     ${unitWhere.length ? `WHERE ${unitWhere.join(' AND ')}` : ''}
     GROUP BY ss.teacher_id, t.full_name, ss.day_of_week`,
    params,
  );
  const filledParams: unknown[] = [periodStart, periodEnd];
  const filledWhere = [
    dateInSemesterSql('tj.journal_date', '$1', '$2'),
    ...journalWhere.map((clause) =>
      clause.replace(/\$(\d+)/g, (_, n) => `$${Number(n) + 2}`),
    ),
  ];
  const filled = await db.query<Record<string, unknown>>(
    `SELECT tj.teacher_id AS "teacherId", count(*)::int AS filled
     FROM teaching_journals tj
     WHERE ${filledWhere.join(' AND ')}
     GROUP BY tj.teacher_id`,
    [...filledParams, ...params.slice(0, journalParamCount)],
  );
  const filledByTeacher = new Map(
    (filled.rows as Array<Record<string, unknown>>).map((row) => [String(row.teacherId), Number(row.filled)]),
  );
  const occurrencesByDay = new Map<number, number>();
  for (
    let date = periodStart;
    date <= periodEnd;
    date = addDays(date, 1)
  ) {
    const day = dayOfWeek(date);
    occurrencesByDay.set(day, (occurrencesByDay.get(day) ?? 0) + 1);
  }
  const byTeacher = new Map<string, Record<string, unknown>>();
  for (const row of slots.rows as Array<Record<string, unknown>>) {
    const teacherId = String(row.teacherId);
    const occurrences = occurrencesByDay.get(Number(row.dayOfWeek)) ?? 0;
    const current = byTeacher.get(teacherId) ?? {
      teacherId,
      teacherName: row.teacherName,
      expected: 0,
      filled: filledByTeacher.get(teacherId) ?? 0,
    };
    current.expected = Number(current.expected) + occurrences * Number(row.slotCount);
    byTeacher.set(teacherId, current);
  }
  // Guru yang mengisi jurnal sebagai pengganti tetap muncul di rekap.
  for (const [teacherId, count] of filledByTeacher) {
    if (!byTeacher.has(teacherId)) {
      const teacher = await db.query<{ full_name: string }>(
        'SELECT full_name FROM teachers WHERE id = $1',
        [teacherId],
      );
      byTeacher.set(teacherId, {
        teacherId,
        teacherName: teacher.rows[0]?.full_name ?? 'Guru',
        expected: 0,
        filled: count,
      });
    }
  }
  const data = [...byTeacher.values()]
    .map((row) => ({
      ...row,
      percent: Number(row.expected) > 0
        ? Math.min(100, Math.round((Number(row.filled) / Number(row.expected)) * 100))
        : null,
    }))
    .sort((a, b) => String((a as Record<string, unknown>).teacherName).localeCompare(String((b as Record<string, unknown>).teacherName)));
  return { month, data, total: data.length, ...semesterFields };
}

export async function exportJournals(db: Db, user: CurrentUser, url: URL) {
  requireRole(user, [...ADMIN_ROLES, 'principal', 'vice_curriculum', 'teacher']);
  const format = (url.searchParams.get('format') ?? 'csv').toLowerCase();
  if (!['csv', 'xlsx'].includes(format)) {
    throw new ApiError(400, 'validation', 'Format ekspor harus csv atau xlsx.');
  }
  const semester = await resolveSemesterFromUrl(db, user, url);
  const monthParam = url.searchParams.get('month');
  const month = monthParam || !semester ? validMonth(monthParam) : null;
  const listUrl = new URL('http://localhost/api/journals');
  if (month) listUrl.searchParams.set('month', month);
  if (semester) listUrl.searchParams.set('semesterId', semester.id);
  const unitId = url.searchParams.get('unitId');
  if (unitId) listUrl.searchParams.set('unitId', unitId);
  const teacherId = url.searchParams.get('teacherId');
  if (teacherId) listUrl.searchParams.set('teacherId', teacherId);
  listUrl.searchParams.set('pageSize', '100');
  const all: Array<Record<string, unknown>> = [];
  let page = 1;
  for (;;) {
    listUrl.searchParams.set('page', String(page));
    const result = await listJournals(db, user, listUrl);
    all.push(...(result.data as Array<Record<string, unknown>>));
    if (all.length >= result.total || result.data.length === 0) break;
    page += 1;
  }
  const headers = ['tanggal', 'guru', 'unit', 'rombel', 'mata_pelajaran', 'jam', 'materi', 'kegiatan', 'kendala', 'tindak_lanjut', 'hadir', 'total_siswa'];
  const rows = all.map((row) => [
    row.date, row.teacherName, row.unitName, row.className, row.subjectName,
    `${row.startTime}–${row.endTime}`, row.material, row.activity ?? '',
    row.obstacle ?? '', row.followUp ?? '', row.presentCount ?? '', row.totalCount ?? '',
  ]);
  const periodLabel = month ?? semester?.label ?? 'semester';
  const filename = `jurnal-mengajar-${periodLabel.replace(/[^A-Za-z0-9]+/g, '-')}.${format}`;
  if (format === 'xlsx') {
    return {
      buffer: await writeExcel('Jurnal Mengajar', headers, rows),
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      filename,
    };
  }
  return {
    buffer: Buffer.from(toCsv(headers, rows), 'utf8'),
    contentType: 'text/csv; charset=utf-8',
    filename,
  };
}

/**
 * Angka kehadiran + jurnal untuk dashboard. Tanpa semester: hari ini.
 * Dengan semester terpilih: hitungan dalam rentang semester itu dan slot
 * jadwal semester itu.
 */
export async function dashboardToday(
  db: Db,
  user: CurrentUser,
  unitId: string | null,
  semester?: SemesterInfo | null,
): Promise<{
  date: string;
  attendance: { recorded: number; present: number; percent: number | null };
  journals: { filled: number; totalSlots: number };
}> {
  void user;
  const date = todayWib();
  const day = dayOfWeek(date);
  if (!unitId) {
    return {
      date,
      attendance: { recorded: 0, present: 0, percent: null },
      journals: { filled: 0, totalSlots: 0 },
    };
  }
  if (semester) {
    const attendance = await db.query<{ recorded: string; present: string }>(
      `SELECT count(*) AS recorded,
              count(*) FILTER (WHERE status IN ('present', 'late')) AS present
       FROM attendance_records
       WHERE unit_id = $1 AND source = 'daily'
         AND ${dateInSemesterSql('attendance_date', '$2', '$3')}`,
      [unitId, semester.startsOn, semester.endsOn],
    );
    const recorded = Number(attendance.rows[0].recorded);
    const present = Number(attendance.rows[0].present);
    const slots = await db.query<{ total: string }>(
      `SELECT count(*) AS total FROM schedule_slots
       WHERE unit_id = $1 AND semester_id = $2`,
      [unitId, semester.id],
    );
    const filled = await db.query<{ filled: string }>(
      `SELECT count(*) AS filled FROM teaching_journals
       WHERE unit_id = $1
         AND ${dateInSemesterSql('journal_date', '$2', '$3')}`,
      [unitId, semester.startsOn, semester.endsOn],
    );
    return {
      date,
      attendance: {
        recorded,
        present,
        percent: recorded > 0 ? Math.round((present / recorded) * 100) : null,
      },
      journals: {
        filled: Number(filled.rows[0].filled),
        totalSlots: Number(slots.rows[0].total),
      },
    };
  }
  const attendance = await db.query<{ recorded: string; present: string }>(
    `SELECT count(*) AS recorded,
            count(*) FILTER (WHERE status IN ('present', 'late')) AS present
     FROM attendance_records
     WHERE unit_id = $1 AND attendance_date = $2 AND source = 'daily'`,
    [unitId, date],
  );
  const recorded = Number(attendance.rows[0].recorded);
  const present = Number(attendance.rows[0].present);
  const slots = await db.query<{ total: string }>(
    `SELECT count(*) AS total FROM schedule_slots ss
     WHERE ss.unit_id = $1 AND ss.day_of_week = $2
       AND NOT EXISTS (SELECT 1 FROM schedule_exceptions se
                       WHERE se.schedule_slot_id = ss.id
                         AND se.exception_date = $3 AND se.kind = 'libur')`,
    [unitId, day, date],
  );
  const filled = await db.query<{ filled: string }>(
    `SELECT count(*) AS filled FROM teaching_journals
     WHERE unit_id = $1 AND journal_date = $2`,
    [unitId, date],
  );
  return {
    date,
    attendance: {
      recorded,
      present,
      percent: recorded > 0 ? Math.round((present / recorded) * 100) : null,
    },
    journals: {
      filled: Number(filled.rows[0].filled),
      totalSlots: Number(slots.rows[0].total),
    },
  };
}
