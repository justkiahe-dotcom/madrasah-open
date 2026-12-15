import type { CurrentUser } from './auth';
import type { Db } from './db';
import { ApiError } from './http';
import { ADMIN_ROLES, assertUnitVisible, isUuid, visibleUnitIds } from './master';

/*
 * Cakupan akses bersama untuk materi, tugas, bank soal, dan CBT.
 *
 * Aturan pokok (blueprint bagian 4):
 * - Admin sistem/madrasah: semua dalam cakupan unitnya.
 * - Kepala madrasah + wakil kurikulum: read-only unitnya.
 * - Guru: hanya mapel/rombel yang diajar (teaching_assignments atau slot
 *   jadwal), plus semua mapel rombel perwaliannya (guru kelas MI).
 * - Siswa: hanya rombelnya; orang tua: hanya rombel anaknya.
 * - Bendahara: tidak ada akses pembelajaran.
 */

export async function teacherIdOf(db: Db, user: CurrentUser): Promise<string | null> {
  if (user.role !== 'teacher') return null;
  const result = await db.query<{ id: string }>(
    'SELECT id FROM teachers WHERE user_id = $1',
    [user.id],
  );
  return result.rows[0]?.id ?? null;
}

export async function requireTeacherId(db: Db, user: CurrentUser): Promise<string> {
  const teacherId = await teacherIdOf(db, user);
  if (!teacherId) {
    throw new ApiError(403, 'forbidden', 'Akun guru belum terhubung ke data guru.');
  }
  return teacherId;
}

export async function studentIdOf(db: Db, user: CurrentUser): Promise<string | null> {
  if (user.role !== 'student') return null;
  const result = await db.query<{ id: string }>(
    'SELECT id FROM students WHERE user_id = $1',
    [user.id],
  );
  return result.rows[0]?.id ?? null;
}

export async function guardianStudentIds(db: Db, user: CurrentUser): Promise<string[]> {
  const result = await db.query<{ student_id: string }>(
    `SELECT sg.student_id FROM student_guardians sg
     JOIN guardians g ON g.id = sg.guardian_id WHERE g.user_id = $1`,
    [user.id],
  );
  return result.rows.map((row) => row.student_id);
}

export interface StudentClassRow {
  student_id: string;
  class_id: string;
  unit_id: string;
  unit_level: string;
  grade_level: number;
}

/**
 * Rombel aktif untuk sekumpulan siswa. Bila academicYearId diberikan
 * (semester terpilih), rombel siswa pada tahun ajaran itu yang dipakai,
 * termasuk keanggotaan yang sudah moved karena promosi — tetap hanya
 * rombel siswa itu sendiri/anaknya, tidak membuka rombel orang lain.
 */
export async function activeClassesOfStudents(
  db: Db,
  studentIds: string[],
  academicYearId?: string | null,
): Promise<StudentClassRow[]> {
  if (studentIds.length === 0) return [];
  const result = await db.query<StudentClassRow>(
    `SELECT cs.student_id, cs.class_id, c.unit_id, u.level AS unit_level,
            c.grade_level
     FROM class_students cs
     JOIN classes c ON c.id = cs.class_id
     JOIN units u ON u.id = c.unit_id
     WHERE cs.student_id = ANY($1::uuid[])
       AND ($2::uuid IS NULL AND cs.status = 'active'
            OR $2::uuid IS NOT NULL AND c.academic_year_id = $2::uuid)`,
    [studentIds, academicYearId ?? null],
  );
  return result.rows;
}

/** Siswa-siswa ini pernah/sedang menjadi anggota rombel ini? */
export async function studentsWereInClass(
  db: Db,
  studentIds: string[],
  classId: string,
): Promise<boolean> {
  if (studentIds.length === 0) return false;
  const result = await db.query(
    `SELECT 1 FROM class_students
     WHERE student_id = ANY($1::uuid[]) AND class_id = $2 LIMIT 1`,
    [studentIds, classId],
  );
  return result.rows.length > 0;
}

/** Siswa-siswa yang terhubung ke akun ini: dirinya (siswa) atau anaknya. */
export async function linkedStudentIds(db: Db, user: CurrentUser): Promise<string[]> {
  if (user.role === 'student') {
    const id = await studentIdOf(db, user);
    return id ? [id] : [];
  }
  if (user.role === 'guardian') return guardianStudentIds(db, user);
  return [];
}

export interface ClassRow {
  id: string;
  unit_id: string;
  unit_level: string;
  grade_level: number;
  academic_year_id: string;
  name: string;
  homeroom_teacher_id: string | null;
}

export async function classOrThrow(db: Db, classId: string): Promise<ClassRow> {
  if (!isUuid(classId)) throw new ApiError(404, 'not_found', 'Rombel tidak ditemukan.');
  const result = await db.query<ClassRow>(
    `SELECT c.id, c.unit_id, u.level AS unit_level, c.grade_level,
            c.academic_year_id, c.name, c.homeroom_teacher_id
     FROM classes c JOIN units u ON u.id = c.unit_id WHERE c.id = $1`,
    [classId],
  );
  if (!result.rows[0]) throw new ApiError(404, 'not_found', 'Rombel tidak ditemukan.');
  return result.rows[0];
}

export interface SubjectRow {
  id: string;
  institution_id: string;
  code: string;
  name: string;
  category: string;
  levels: string[];
}

export async function subjectOrThrow(db: Db, subjectId: string): Promise<SubjectRow> {
  if (!isUuid(subjectId)) {
    throw new ApiError(404, 'not_found', 'Mata pelajaran tidak ditemukan.');
  }
  const result = await db.query<SubjectRow>(
    `SELECT id, institution_id, code, name, category, levels
     FROM subjects WHERE id = $1 AND is_active`,
    [subjectId],
  );
  if (!result.rows[0]) {
    throw new ApiError(404, 'not_found', 'Mata pelajaran tidak ditemukan.');
  }
  return result.rows[0];
}

export interface UnitRow {
  id: string;
  institution_id: string;
  level: string;
  name: string;
}

export async function unitOrThrow(db: Db, unitId: string): Promise<UnitRow> {
  if (!isUuid(unitId)) throw new ApiError(404, 'not_found', 'Unit tidak ditemukan.');
  const result = await db.query<UnitRow>(
    'SELECT id, institution_id, level, name FROM units WHERE id = $1',
    [unitId],
  );
  if (!result.rows[0]) throw new ApiError(404, 'not_found', 'Unit tidak ditemukan.');
  return result.rows[0];
}

/** Guru mengajar mapel ini di rombel ini, atau wali kelas rombel ini. */
export async function teacherTeachesClassSubject(
  db: Db,
  teacherId: string,
  classId: string,
  subjectId: string,
): Promise<boolean> {
  const result = await db.query(
    `SELECT 1 FROM classes WHERE id = $1 AND homeroom_teacher_id = $2
     UNION
     SELECT 1 FROM teaching_assignments
      WHERE class_id = $1 AND subject_id = $3 AND teacher_id = $2
     UNION
     SELECT 1 FROM schedule_slots
      WHERE class_id = $1 AND subject_id = $3 AND teacher_id = $2`,
    [classId, teacherId, subjectId],
  );
  return result.rows.length > 0;
}

/** Guru terhubung ke unit ini (penugasan unit, wali, atau mengajar di sana). */
export async function teacherInUnit(
  db: Db,
  teacherId: string,
  unitId: string,
): Promise<boolean> {
  const result = await db.query(
    `SELECT 1 FROM teacher_units WHERE teacher_id = $1 AND unit_id = $2
     UNION
     SELECT 1 FROM classes WHERE unit_id = $2 AND homeroom_teacher_id = $1
     UNION
     SELECT 1 FROM teaching_assignments ta
       JOIN classes c ON c.id = ta.class_id
      WHERE ta.teacher_id = $1 AND c.unit_id = $2
     UNION
     SELECT 1 FROM schedule_slots WHERE teacher_id = $1 AND unit_id = $2`,
    [teacherId, unitId],
  );
  return result.rows.length > 0;
}

/** Guru mengajar mapel ini di unit ini (untuk materi tingkat/unit). */
export async function teacherTeachesSubjectInUnit(
  db: Db,
  teacherId: string,
  unitId: string,
  subjectId: string,
): Promise<boolean> {
  const result = await db.query(
    `SELECT 1 FROM teaching_assignments ta
       JOIN classes c ON c.id = ta.class_id
      WHERE ta.teacher_id = $1 AND ta.subject_id = $3 AND c.unit_id = $2
     UNION
     SELECT 1 FROM schedule_slots
      WHERE teacher_id = $1 AND unit_id = $2 AND subject_id = $3
     UNION
     -- Wali kelas (guru kelas MI) mengampu semua mapel rombelnya di unit ini.
     SELECT 1 FROM classes WHERE unit_id = $2 AND homeroom_teacher_id = $1`,
    [teacherId, unitId, subjectId],
  );
  return result.rows.length > 0;
}

export function isAdmin(user: CurrentUser): boolean {
  return ADMIN_ROLES.includes(user.role);
}

export function isReadOnlyStaff(user: CurrentUser): boolean {
  return user.role === 'principal' || user.role === 'vice_curriculum';
}

/** Admin/kepala/waka hanya dalam unit yang terlihat olehnya. */
export async function assertStaffUnitVisible(
  db: Db,
  user: CurrentUser,
  unitId: string,
): Promise<void> {
  assertUnitVisible(await visibleUnitIds(db, user), unitId);
}

/**
 * Boleh menulis konten pembelajaran untuk (unit, mapel, rombel?) ini?
 * Admin: ya dalam cakupannya. Guru: mapel/rombel yang diajar; tanpa rombel
 * (materi tingkat/unit) cukup mengajar mapel itu di unit tersebut.
 * Mengembalikan teacherId guru (null untuk admin).
 */
export async function assertCanWriteTeaching(
  db: Db,
  user: CurrentUser,
  scope: { unitId: string; subjectId: string; classId?: string | null },
): Promise<string | null> {
  if (isAdmin(user)) {
    await assertStaffUnitVisible(db, user, scope.unitId);
    return null;
  }
  if (user.role !== 'teacher') {
    throw new ApiError(
      403,
      'forbidden',
      user.role === 'principal' || user.role === 'vice_curriculum'
        ? 'Peran Anda hanya bisa melihat (read-only).'
        : 'Peran Anda tidak diizinkan membuat konten pembelajaran.',
    );
  }
  const teacherId = await requireTeacherId(db, user);
  const allowed = scope.classId
    ? await teacherTeachesClassSubject(db, teacherId, scope.classId, scope.subjectId)
    : await teacherTeachesSubjectInUnit(db, teacherId, scope.unitId, scope.subjectId);
  if (!allowed) {
    throw new ApiError(
      403,
      'forbidden',
      'Anda hanya bisa membuat konten untuk mata pelajaran dan rombel yang Anda ajar.',
    );
  }
  return teacherId;
}

/**
 * Boleh membaca konten yang ditujukan ke (unit, gradeLevel?, classId?).
 * Dipakai materi; tugas/ujian memakai rombelnya masing-masing.
 * published=false (draf) hanya untuk penulis/admin.
 */
export async function assertCanReadTargeted(
  db: Db,
  user: CurrentUser,
  target: {
    unitId: string;
    classId: string | null;
    gradeLevel: number | null;
    subjectId: string;
    teacherId: string | null;
    createdBy: string | null;
    status: string;
  },
): Promise<void> {
  const isOwner =
    target.createdBy === user.id ||
    (user.role === 'teacher' &&
      target.teacherId !== null &&
      target.teacherId === (await teacherIdOf(db, user)));
  if (isAdmin(user) || isReadOnlyStaff(user)) {
    await assertStaffUnitVisible(db, user, target.unitId);
    return;
  }
  if (user.role === 'teacher') {
    if (isOwner) return;
    if (target.status !== 'published') {
      throw new ApiError(403, 'forbidden', 'Draf ini milik guru lain.');
    }
    const teacherId = await requireTeacherId(db, user);
    // Materi terbit dibagikan antar-guru dalam satu unit (kolaborasi);
    // draf tetap hanya penulisnya. Menulis tetap dibatasi mapel/rombel ajar.
    if (await teacherInUnit(db, teacherId, target.unitId)) return;
    throw new ApiError(403, 'forbidden', 'Konten ini di luar unit yang Anda ajar.');
  }
  if (user.role === 'student' || user.role === 'guardian') {
    if (target.status !== 'published') {
      throw new ApiError(403, 'forbidden', 'Konten ini belum diterbitkan.');
    }
    const linkedIds = await linkedStudentIds(db, user);
    const classes = await activeClassesOfStudents(db, linkedIds);
    const match = classes.some(
      (row) =>
        row.unit_id === target.unitId &&
        (target.classId
          ? row.class_id === target.classId
          : target.gradeLevel === null || row.grade_level === target.gradeLevel),
    );
    if (match) return;
    // Materi rombel lama milik sendiri/anaknya tetap boleh dibaca saat
    // melihat semester lampau (keanggotaan sudah moved karena promosi).
    if (
      target.classId &&
      (await studentsWereInClass(db, linkedIds, target.classId))
    ) {
      return;
    }
    throw new ApiError(
      403,
      'forbidden',
      user.role === 'student'
        ? 'Konten ini bukan untuk rombel Anda.'
        : 'Konten ini bukan untuk rombel anak Anda.',
    );
  }
  throw new ApiError(403, 'forbidden', 'Peran Anda tidak diizinkan melihat konten ini.');
}

/** Penulis konten (guru pemilik) atau admin boleh mengubah/menghapus. */
export async function assertCanModifyOwned(
  db: Db,
  user: CurrentUser,
  owned: { unitId: string; teacherId: string | null; createdBy: string | null },
  label: string,
): Promise<void> {
  if (isAdmin(user)) {
    await assertStaffUnitVisible(db, user, owned.unitId);
    return;
  }
  if (user.role === 'teacher') {
    const teacherId = await requireTeacherId(db, user);
    if (owned.createdBy === user.id || owned.teacherId === teacherId) return;
    throw new ApiError(403, 'forbidden', `${label} ini milik guru lain.`);
  }
  throw new ApiError(
    403,
    'forbidden',
    user.role === 'principal' || user.role === 'vice_curriculum'
      ? 'Peran Anda hanya bisa melihat (read-only).'
      : `Peran Anda tidak diizinkan mengubah ${label.toLowerCase()} ini.`,
  );
}

/* ---------- Pengumuman ---------- */

export interface AnnouncementScopeRow {
  institution_id: string;
  unit_id: string | null;
  class_id: string | null;
  target_roles: string[];
  publish_at: string | Date;
  expires_at: string | Date | null;
  created_by: string | null;
}

/** Rombel perwalian guru (wali kelas / guru kelas MI). */
export async function homeroomClassIds(
  db: Db,
  teacherId: string,
): Promise<string[]> {
  const result = await db.query<{ id: string }>(
    'SELECT id FROM classes WHERE homeroom_teacher_id = $1',
    [teacherId],
  );
  return result.rows.map((row) => row.id);
}

/**
 * Boleh membaca pengumuman ini?
 * - Admin/kepala/waka: semua pengumuman dalam cakupan unitnya, termasuk
 *   yang terjadwal/kedaluwarsa (tampilan pengelolaan & supervisi).
 * - Guru penulis: pengumumannya sendiri.
 * - Guru/siswa/orang tua/bendahara lain: hanya yang sasarannya mencakup
 *   role-nya, sudah terbit, belum kedaluwarsa, dan unit/rombelnya cocok
 *   dengan dirinya (guru) atau anaknya (orang tua).
 */
export async function canReadAnnouncement(
  db: Db,
  user: CurrentUser,
  row: AnnouncementScopeRow,
  now: Date = new Date(),
): Promise<boolean> {
  if (user.institutionId && user.institutionId !== row.institution_id) {
    return false;
  }
  if (isAdmin(user) || isReadOnlyStaff(user)) {
    if (!row.unit_id) return true;
    const visible = await visibleUnitIds(db, user);
    return visible === null || visible.includes(row.unit_id);
  }
  if (row.created_by === user.id) return true;
  const publishAt = new Date(row.publish_at).getTime();
  if (publishAt > now.getTime()) return false;
  if (row.expires_at && new Date(row.expires_at).getTime() <= now.getTime()) {
    return false;
  }
  if (!row.target_roles.includes(user.role)) return false;
  if (user.role === 'teacher') {
    if (!row.unit_id) return true;
    const teacherId = await teacherIdOf(db, user);
    if (!teacherId) return false;
    if (row.class_id) {
      const result = await db.query(
        `SELECT 1 FROM classes WHERE id = $1 AND homeroom_teacher_id = $2
         UNION
         SELECT 1 FROM teaching_assignments WHERE class_id = $1 AND teacher_id = $2
         UNION
         SELECT 1 FROM schedule_slots WHERE class_id = $1 AND teacher_id = $2`,
        [row.class_id, teacherId],
      );
      return result.rows.length > 0;
    }
    return teacherInUnit(db, teacherId, row.unit_id);
  }
  if (user.role === 'student' || user.role === 'guardian') {
    if (!row.unit_id) return true;
    const linkedIds = await linkedStudentIds(db, user);
    const classes = await activeClassesOfStudents(db, linkedIds);
    if (
      classes.some(
        (item) =>
          item.unit_id === row.unit_id &&
          (!row.class_id || item.class_id === row.class_id),
      )
    ) {
      return true;
    }
    return row.class_id
      ? studentsWereInClass(db, linkedIds, row.class_id)
      : false;
  }
  if (user.role === 'treasurer') {
    return !row.unit_id || !user.unitId || user.unitId === row.unit_id;
  }
  return false;
}
