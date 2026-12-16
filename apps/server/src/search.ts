import { dayOfWeek, todayWib } from './akademik';
import type { CurrentUser } from './auth';
import type { Db } from './db';
import { ApiError } from './http';
import {
  assertUnitInInstitution,
  assertUnitVisible,
  institutionOrThrow,
  isUuid,
  studentScope,
  visibleUnitIds,
} from './master';
import {
  activeClassesOfStudents,
  canReadAnnouncement,
  isAdmin,
  isReadOnlyStaff,
  linkedStudentIds,
  teacherIdOf,
} from './scope';

/*
 * Pencarian global + ringkasan "Perlu dikerjakan" untuk redesign Ruang Guru.
 *
 * Cakupan mengikuti aturan yang sudah ada, tidak membuka akses baru:
 * - Admin/kepala/waka/bendahara: unit yang terlihat (visibleUnitIds).
 * - Guru: siswa rombel yang diajar/wali (studentScope), guru seunit terkait,
 *   rombel/mapel yang terkait dengannya.
 * - Siswa: dirinya, rombelnya, mapel rombelnya, pengumuman sasarannya.
 * - Orang tua: anaknya, rombel anak, mapel rombel anak, pengumuman sasaran.
 * - Pengumuman selalu lewat canReadAnnouncement (scope.ts).
 *
 * Parameter unitId (opsional) mempersempit ke satu unit yang terlihat;
 * tanpa unitId semua unit terlihat dipakai. Pengumuman seluruh lembaga
 * (unit_id NULL) tetap ikut saat unitId diberikan karena sasarannya memang
 * mencakup unit itu; canReadAnnouncement tetap penentu akhirnya.
 */

export type SearchResultType =
  | 'student'
  | 'teacher'
  | 'class'
  | 'subject'
  | 'announcement';

export interface SearchResult {
  type: SearchResultType;
  id: string;
  title: string;
  subtitle: string;
  page: string;
  unitId: string | null;
}

export type ActionPage =
  | 'assignments'
  | 'attendance'
  | 'journal'
  | 'notifications'
  | 'announcements';

export interface ActionItem {
  id: string;
  kind: string;
  title: string;
  detail: string;
  count: number;
  page: ActionPage;
  priority: 'high' | 'normal' | 'low';
}

const LIMIT_PER_TYPE = 5;
const ANNOUNCEMENT_CANDIDATES = 50;
const DUE_SOON_DAYS = 7;
const IMPORTANT_ANNOUNCEMENT_DAYS = 30;

interface UnitContext {
  institutionId: string;
  /** Unit yang diminta lewat ?unitId=, atau null bila tidak diberikan. */
  unitId: string | null;
  /** Unit efektif: [unitId] bila diberikan, visibleUnitIds bila tidak. null = semua unit lembaga. */
  effective: string[] | null;
}

async function unitContext(
  db: Db,
  user: CurrentUser,
  url: URL,
): Promise<UnitContext> {
  const institutionId = await institutionOrThrow(db, user);
  const visible = await visibleUnitIds(db, user);
  const unitId = url.searchParams.get('unitId')?.trim() || null;
  if (!unitId) return { institutionId, unitId: null, effective: visible };
  if (!isUuid(unitId)) {
    throw new ApiError(400, 'validation', 'Parameter unitId tidak valid.');
  }
  assertUnitVisible(visible, unitId);
  if (visible === null) {
    // Admin sistem melihat semua unit, tetapi unitnya tetap harus milik lembaga ini.
    await assertUnitInInstitution(db, institutionId, unitId);
  }
  return { institutionId, unitId, effective: [unitId] };
}

/** Pembangun parameter SQL berurutan agar potongan WHERE mudah digabung. */
class Params {
  values: unknown[] = [];

  add(value: unknown): string {
    this.values.push(value);
    return `$${this.values.length}`;
  }
}

/** Predikat "kolom unit berada dalam cakupan efektif". */
function unitPredicate(
  column: string,
  effective: string[] | null,
  params: Params,
): string {
  if (effective === null) return 'TRUE';
  if (effective.length === 0) return 'FALSE';
  return `${column} = ANY(${params.add(effective)}::uuid[])`;
}

function likePattern(query: string): string {
  return `%${query.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
}

function isStaff(user: CurrentUser): boolean {
  return isAdmin(user) || isReadOnlyStaff(user) || user.role === 'treasurer';
}

/* ================= Pencarian global ================= */

async function searchStudents(
  db: Db,
  user: CurrentUser,
  ctx: UnitContext,
  pattern: string,
): Promise<SearchResult[]> {
  const params = new Params();
  const institution = params.add(ctx.institutionId);
  // studentScope adalah aturan daftar siswa yang sudah ada (siswa: dirinya,
  // orang tua: anaknya, guru: rombel diajar/wali, staf: unit terlihat).
  const scope = studentScope(user, ctx.effective, 's', params.values.length + 1);
  params.values.push(...scope.params);
  const match = params.add(pattern);
  const where = [
    `u.institution_id = ${institution}`,
    `(${scope.sql})`,
    `(s.full_name ILIKE ${match} OR s.nis ILIKE ${match} OR s.nisn ILIKE ${match})`,
  ];
  if (ctx.unitId) where.push(`s.unit_id = ${params.add(ctx.unitId)}`);
  const rows = await db.query<{
    id: string;
    full_name: string;
    nis: string | null;
    unit_id: string;
    unit_name: string;
    class_name: string | null;
  }>(
    `SELECT s.id, s.full_name, s.nis, s.unit_id, u.name AS unit_name,
            (SELECT c.name FROM class_students cs
               JOIN classes c ON c.id = cs.class_id
              WHERE cs.student_id = s.id AND cs.status = 'active'
              ORDER BY c.name LIMIT 1) AS class_name
     FROM students s
     JOIN units u ON u.id = s.unit_id
     WHERE ${where.join(' AND ')}
     ORDER BY s.full_name, s.id
     LIMIT ${params.add(LIMIT_PER_TYPE)}`,
    params.values,
  );
  return rows.rows.map((row) => ({
    type: 'student' as const,
    id: row.id,
    title: row.full_name,
    subtitle:
      `Siswa${row.class_name ? ` · Rombel ${row.class_name}` : ''}` +
      ` · ${row.unit_name}${row.nis ? ` · NIS ${row.nis}` : ''}`,
    page: 'master',
    unitId: row.unit_id,
  }));
}

async function searchTeachers(
  db: Db,
  user: CurrentUser,
  ctx: UnitContext,
  pattern: string,
): Promise<SearchResult[]> {
  // Siswa/orang tua tidak mencari guru: cakupannya hanya dirinya/anaknya,
  // rombel, mapel rombel, dan pengumuman sasaran.
  if (user.role === 'student' || user.role === 'guardian') return [];
  const params = new Params();
  const institution = params.add(ctx.institutionId);
  const match = params.add(pattern);
  const where = [
    `t.institution_id = ${institution}`,
    `(t.full_name ILIKE ${match} OR t.nip ILIKE ${match} OR t.nuptk ILIKE ${match})`,
  ];
  if (user.role === 'teacher') {
    const teacherId = await teacherIdOf(db, user);
    if (!teacherId) return [];
    const relatedUnits = await visibleUnitIds(db, user);
    const self = params.add(teacherId);
    if (relatedUnits && relatedUnits.length > 0) {
      const units = params.add(relatedUnits);
      where.push(
        `(t.id = ${self} OR EXISTS (SELECT 1 FROM teacher_units tu
             WHERE tu.teacher_id = t.id AND tu.unit_id = ANY(${units}::uuid[])))`,
      );
    } else {
      where.push(`t.id = ${self}`);
    }
    if (ctx.unitId) {
      where.push(
        `EXISTS (SELECT 1 FROM teacher_units tu
                  WHERE tu.teacher_id = t.id AND tu.unit_id = ${params.add(ctx.unitId)})`,
      );
    }
  } else if (ctx.effective !== null) {
    if (ctx.effective.length === 0) return [];
    where.push(
      `EXISTS (SELECT 1 FROM teacher_units tu
                WHERE tu.teacher_id = t.id
                  AND tu.unit_id = ANY(${params.add(ctx.effective)}::uuid[]))`,
    );
  }
  const unitScope =
    ctx.effective === null
      ? ''
      : `AND tu.unit_id = ANY(${params.add(ctx.effective)}::uuid[])`;
  const rows = await db.query<{
    id: string;
    full_name: string;
    unit_id: string | null;
    unit_names: string | null;
  }>(
    `SELECT t.id, t.full_name,
            (SELECT tu.unit_id FROM teacher_units tu
              WHERE tu.teacher_id = t.id ${unitScope}
              ORDER BY tu.is_primary DESC, tu.unit_id LIMIT 1) AS unit_id,
            (SELECT string_agg(u.name, ', ' ORDER BY u.name)
               FROM teacher_units tu JOIN units u ON u.id = tu.unit_id
              WHERE tu.teacher_id = t.id ${unitScope}) AS unit_names
     FROM teachers t
     WHERE ${where.join(' AND ')}
     ORDER BY t.full_name, t.id
     LIMIT ${params.add(LIMIT_PER_TYPE)}`,
    params.values,
  );
  return rows.rows.map((row) => ({
    type: 'teacher' as const,
    id: row.id,
    title: row.full_name,
    subtitle: `Guru${row.unit_names ? ` · ${row.unit_names}` : ''}`,
    page: 'master',
    unitId: row.unit_id,
  }));
}

async function searchClasses(
  db: Db,
  user: CurrentUser,
  ctx: UnitContext,
  pattern: string,
): Promise<SearchResult[]> {
  const params = new Params();
  const institution = params.add(ctx.institutionId);
  const match = params.add(pattern);
  const where = [
    `u.institution_id = ${institution}`,
    `(c.name ILIKE ${match} OR ht.full_name ILIKE ${match})`,
  ];
  if (isStaff(user)) {
    where.push(unitPredicate('c.unit_id', ctx.effective, params));
  } else if (user.role === 'teacher') {
    const teacherId = await teacherIdOf(db, user);
    if (!teacherId) return [];
    const me = params.add(teacherId);
    where.push(
      `(c.homeroom_teacher_id = ${me}
        OR EXISTS (SELECT 1 FROM teaching_assignments ta
                    WHERE ta.class_id = c.id AND ta.teacher_id = ${me})
        OR EXISTS (SELECT 1 FROM schedule_slots ss
                    WHERE ss.class_id = c.id AND ss.teacher_id = ${me}))`,
    );
    if (ctx.unitId) where.push(`c.unit_id = ${params.add(ctx.unitId)}`);
  } else {
    const linkedIds = await linkedStudentIds(db, user);
    const classes = await activeClassesOfStudents(db, linkedIds);
    const classIds = classes
      .filter((row) => !ctx.unitId || row.unit_id === ctx.unitId)
      .map((row) => row.class_id);
    if (classIds.length === 0) return [];
    where.push(`c.id = ANY(${params.add(classIds)}::uuid[])`);
  }
  const rows = await db.query<{
    id: string;
    name: string;
    grade_level: number;
    unit_id: string;
    unit_name: string;
    academic_year_name: string;
    homeroom_name: string | null;
  }>(
    `SELECT c.id, c.name, c.grade_level, c.unit_id, u.name AS unit_name,
            ay.name AS academic_year_name, ht.full_name AS homeroom_name
     FROM classes c
     JOIN units u ON u.id = c.unit_id
     JOIN academic_years ay ON ay.id = c.academic_year_id
     LEFT JOIN teachers ht ON ht.id = c.homeroom_teacher_id
     WHERE ${where.join(' AND ')}
     ORDER BY ay.is_active DESC, u.level, c.grade_level, c.name, c.id
     LIMIT ${params.add(LIMIT_PER_TYPE)}`,
    params.values,
  );
  return rows.rows.map((row) => ({
    type: 'class' as const,
    id: row.id,
    title: row.name,
    subtitle:
      `Rombel · ${row.unit_name} · Kelas ${row.grade_level}` +
      ` · ${row.academic_year_name}` +
      (row.homeroom_name ? ` · Wali ${row.homeroom_name}` : ''),
    page: 'master',
    unitId: row.unit_id,
  }));
}

async function searchSubjects(
  db: Db,
  user: CurrentUser,
  ctx: UnitContext,
  pattern: string,
): Promise<SearchResult[]> {
  const params = new Params();
  const institution = params.add(ctx.institutionId);
  const match = params.add(pattern);
  const where = [
    `sub.institution_id = ${institution}`,
    'sub.is_active',
    `(sub.name ILIKE ${match} OR sub.code ILIKE ${match})`,
  ];
  if (isStaff(user)) {
    // Mapel tidak terikat unit; yang relevan adalah mapel untuk jenjang
    // unit yang terlihat (atau unit yang diminta).
    if (ctx.effective !== null) {
      if (ctx.effective.length === 0) return [];
      where.push(
        `EXISTS (SELECT 1 FROM units u
                  WHERE u.id = ANY(${params.add(ctx.effective)}::uuid[])
                    AND u.level = ANY(sub.levels))`,
      );
    }
  } else if (user.role === 'teacher') {
    const teacherId = await teacherIdOf(db, user);
    if (!teacherId) return [];
    const me = params.add(teacherId);
    const unitInClass = ctx.unitId
      ? `AND c.unit_id = ${params.add(ctx.unitId)}`
      : '';
    const unitInSlot = ctx.unitId
      ? `AND ss.unit_id = ${params.add(ctx.unitId)}`
      : '';
    const unitInHomeroom = ctx.unitId
      ? `AND c.unit_id = ${params.add(ctx.unitId)}`
      : '';
    where.push(
      `(EXISTS (SELECT 1 FROM teaching_assignments ta
                  JOIN classes c ON c.id = ta.class_id
                 WHERE ta.subject_id = sub.id AND ta.teacher_id = ${me}
                   ${unitInClass})
        OR EXISTS (SELECT 1 FROM schedule_slots ss
                    WHERE ss.subject_id = sub.id AND ss.teacher_id = ${me}
                      ${unitInSlot})
        -- Wali kelas (guru kelas MI) mengampu semua mapel jenjang rombelnya.
        OR EXISTS (SELECT 1 FROM classes c
                     JOIN units u ON u.id = c.unit_id
                    WHERE c.homeroom_teacher_id = ${me}
                      AND u.level = ANY(sub.levels) ${unitInHomeroom}))`,
    );
  } else {
    const linkedIds = await linkedStudentIds(db, user);
    const classes = await activeClassesOfStudents(db, linkedIds);
    const classIds = classes
      .filter((row) => !ctx.unitId || row.unit_id === ctx.unitId)
      .map((row) => row.class_id);
    if (classIds.length === 0) return [];
    const ids = params.add(classIds);
    where.push(
      `(EXISTS (SELECT 1 FROM teaching_assignments ta
                  WHERE ta.subject_id = sub.id
                    AND ta.class_id = ANY(${ids}::uuid[]))
        OR EXISTS (SELECT 1 FROM schedule_slots ss
                    WHERE ss.subject_id = sub.id
                      AND ss.class_id = ANY(${ids}::uuid[])))`,
    );
  }
  const rows = await db.query<{
    id: string;
    code: string;
    name: string;
    levels: string[];
  }>(
    `SELECT sub.id, sub.code, sub.name, sub.levels
     FROM subjects sub
     WHERE ${where.join(' AND ')}
     ORDER BY CASE sub.category WHEN 'pai' THEN 1 WHEN 'general' THEN 2 ELSE 3 END,
              sub.name, sub.id
     LIMIT ${params.add(LIMIT_PER_TYPE)}`,
    params.values,
  );
  return rows.rows.map((row) => ({
    type: 'subject' as const,
    id: row.id,
    title: row.name,
    subtitle: `Mata pelajaran · ${row.code} · ${row.levels.join('/')}`,
    page: 'master',
    unitId: ctx.unitId,
  }));
}

interface AnnouncementCandidate {
  id: string;
  institution_id: string;
  unit_id: string | null;
  class_id: string | null;
  target_roles: string[];
  title: string;
  important: boolean;
  publish_at: string;
  expires_at: string | null;
  created_by: string | null;
  unit_name: string | null;
  class_name: string | null;
}

async function readableAnnouncements(
  db: Db,
  user: CurrentUser,
  ctx: UnitContext,
  extraWhere: string[],
  extraParams: unknown[],
  limit: number,
): Promise<AnnouncementCandidate[]> {
  const params = new Params();
  const where = [`a.institution_id = ${params.add(ctx.institutionId)}`];
  for (const fragment of extraWhere) {
    // Fragmen memakai penanda ? yang diganti nomor parameter berikutnya.
    where.push(fragment.replace(/\?/g, () => params.add(extraParams.shift())));
  }
  if (ctx.unitId) {
    const unit = params.add(ctx.unitId);
    where.push(`(a.unit_id IS NULL OR a.unit_id = ${unit})`);
  }
  const rows = await db.query<AnnouncementCandidate>(
    `SELECT a.id, a.institution_id, a.unit_id, a.class_id, a.target_roles,
            a.title, a.important, a.publish_at, a.expires_at, a.created_by,
            u.name AS unit_name, c.name AS class_name
     FROM announcements a
     LEFT JOIN units u ON u.id = a.unit_id
     LEFT JOIN classes c ON c.id = a.class_id
     WHERE ${where.join(' AND ')}
     ORDER BY a.publish_at DESC, a.created_at DESC
     LIMIT ${params.add(limit)}`,
    params.values,
  );
  const now = new Date();
  const readable: AnnouncementCandidate[] = [];
  for (const row of rows.rows) {
    if (await canReadAnnouncement(db, user, row, now)) readable.push(row);
  }
  return readable;
}

async function searchAnnouncements(
  db: Db,
  user: CurrentUser,
  ctx: UnitContext,
  pattern: string,
): Promise<SearchResult[]> {
  const readable = await readableAnnouncements(
    db,
    user,
    ctx,
    ['(a.title ILIKE ? OR a.body ILIKE ?)'],
    [pattern, pattern],
    ANNOUNCEMENT_CANDIDATES,
  );
  return readable.slice(0, LIMIT_PER_TYPE).map((row) => ({
    type: 'announcement' as const,
    id: row.id,
    title: row.title,
    subtitle:
      'Pengumuman · ' +
      (row.class_name
        ? `Rombel ${row.class_name}${row.unit_name ? ` · ${row.unit_name}` : ''}`
        : (row.unit_name ?? 'Seluruh lembaga')) +
      (row.important ? ' · Penting' : ''),
    page: 'announcements',
    unitId: row.unit_id,
  }));
}

export async function globalSearch(db: Db, user: CurrentUser, url: URL) {
  const query = url.searchParams.get('q')?.trim() ?? '';
  const ctx = await unitContext(db, user, url);
  if (query.length < 2) return { query, data: [] as SearchResult[] };
  const pattern = likePattern(query);
  const data: SearchResult[] = [
    ...(await searchStudents(db, user, ctx, pattern)),
    ...(await searchTeachers(db, user, ctx, pattern)),
    ...(await searchClasses(db, user, ctx, pattern)),
    ...(await searchSubjects(db, user, ctx, pattern)),
    ...(await searchAnnouncements(db, user, ctx, pattern)),
  ];
  return { query, data };
}

/* ================= Perlu dikerjakan ================= */

async function countQuery(
  db: Db,
  sql: string,
  params: unknown[],
): Promise<number> {
  const result = await db.query<{ count: string }>(sql, params);
  return Number(result.rows[0]?.count ?? 0);
}

function formatDue(value: string): string {
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(value));
}

async function assignmentAction(
  db: Db,
  user: CurrentUser,
  ctx: UnitContext,
): Promise<ActionItem | null> {
  if (isAdmin(user) || user.role === 'teacher') {
    // Pengumpulan yang belum dinilai, cakupan sama seperti daftar tugas:
    // admin per unit terlihat; guru tugasnya sendiri / mapel-rombel ajarnya /
    // rombel perwaliannya.
    const params = new Params();
    const where = [
      `a.institution_id = ${params.add(ctx.institutionId)}`,
      `a.status = 'published'`,
      's.score IS NULL',
    ];
    if (user.role === 'teacher') {
      const teacherId = await teacherIdOf(db, user);
      if (!teacherId) return null;
      const me = params.add(teacherId);
      const myUser = params.add(user.id);
      where.push(
        `(a.teacher_id = ${me} OR a.created_by = ${myUser}
          OR EXISTS (SELECT 1 FROM teaching_assignments ta
                      WHERE ta.class_id = a.class_id
                        AND ta.subject_id = a.subject_id
                        AND ta.teacher_id = ${me})
          OR EXISTS (SELECT 1 FROM classes c
                      WHERE c.id = a.class_id
                        AND c.homeroom_teacher_id = ${me}))`,
      );
      if (ctx.unitId) where.push(`a.unit_id = ${params.add(ctx.unitId)}`);
    } else {
      where.push(unitPredicate('a.unit_id', ctx.effective, params));
    }
    const count = await countQuery(
      db,
      `SELECT count(*) AS count
       FROM submissions s JOIN assignments a ON a.id = s.assignment_id
       WHERE ${where.join(' AND ')}`,
      params.values,
    );
    if (count === 0) return null;
    return {
      id: 'assignments-ungraded',
      kind: 'assignments_ungraded',
      title: 'Tugas belum dinilai',
      detail: `${count} pengumpulan siswa menunggu penilaian.`,
      count,
      page: 'assignments',
      priority: 'normal',
    };
  }
  if (user.role === 'student' || user.role === 'guardian') {
    // Tugas rombel sendiri/anak yang belum dikumpul dan tenggatnya dekat
    // (termasuk yang sudah lewat tenggat).
    const linkedIds = await linkedStudentIds(db, user);
    if (linkedIds.length === 0) return null;
    const params = new Params();
    const where = [
      `a.institution_id = ${params.add(ctx.institutionId)}`,
      `a.status = 'published'`,
      's.id IS NULL',
      `a.due_at <= now() + make_interval(days => ${params.add(DUE_SOON_DAYS)}::int)`,
    ];
    if (ctx.unitId) where.push(`a.unit_id = ${params.add(ctx.unitId)}`);
    const result = await db.query<{
      count: string;
      nearest_title: string | null;
      nearest_due: string | null;
    }>(
      `SELECT count(*) AS count,
              (array_agg(a.title ORDER BY a.due_at))[1] AS nearest_title,
              min(a.due_at) AS nearest_due
       FROM assignments a
       JOIN class_students cs
         ON cs.class_id = a.class_id AND cs.status = 'active'
        AND cs.student_id = ANY(${params.add(linkedIds)}::uuid[])
       LEFT JOIN submissions s
         ON s.assignment_id = a.id AND s.student_id = cs.student_id
       WHERE ${where.join(' AND ')}`,
      params.values,
    );
    const count = Number(result.rows[0]?.count ?? 0);
    if (count === 0) return null;
    const nearest = result.rows[0];
    return {
      id: 'assignments-due-soon',
      kind: 'assignments_due_soon',
      title:
        user.role === 'student'
          ? 'Tugas belum dikumpul'
          : 'Tugas anak belum dikumpul',
      detail:
        nearest.nearest_title && nearest.nearest_due
          ? `Terdekat: ${nearest.nearest_title} · tenggat ${formatDue(nearest.nearest_due)} WIB.`
          : `${count} tugas menunggu dikumpul.`,
      count,
      page: 'assignments',
      priority: 'high',
    };
  }
  // Kepala/waka/bendahara: tidak ada tindakan penilaian tugas.
  return null;
}

async function leaveAction(
  db: Db,
  user: CurrentUser,
  ctx: UnitContext,
): Promise<ActionItem | null> {
  // Izin menunggu keputusan: wali kelas, admin, kepala madrasah.
  if (!isAdmin(user) && user.role !== 'principal' && user.role !== 'teacher') {
    return null;
  }
  const params = new Params();
  const where = [
    `u.institution_id = ${params.add(ctx.institutionId)}`,
    `lr.status = 'pending'`,
  ];
  if (user.role === 'teacher') {
    const teacherId = await teacherIdOf(db, user);
    if (!teacherId) return null;
    where.push(
      `EXISTS (SELECT 1 FROM class_students cs
                 JOIN classes c ON c.id = cs.class_id
                WHERE cs.student_id = lr.student_id AND cs.status = 'active'
                  AND c.homeroom_teacher_id = ${params.add(teacherId)})`,
    );
    if (ctx.unitId) where.push(`lr.unit_id = ${params.add(ctx.unitId)}`);
  } else {
    where.push(unitPredicate('lr.unit_id', ctx.effective, params));
  }
  const count = await countQuery(
    db,
    `SELECT count(*) AS count
     FROM leave_requests lr JOIN units u ON u.id = lr.unit_id
     WHERE ${where.join(' AND ')}`,
    params.values,
  );
  if (count === 0) return null;
  return {
    id: 'leave-pending',
    kind: 'leave_pending',
    title: 'Izin menunggu keputusan',
    detail: `${count} pengajuan izin/sakit menunggu keputusan.`,
    count,
    page: 'attendance',
    priority: 'high',
  };
}

async function journalAction(
  db: Db,
  user: CurrentUser,
  ctx: UnitContext,
): Promise<ActionItem | null> {
  // Jurnal hari ini belum terisi: guru untuk jadwalnya sendiri (termasuk
  // slot yang ia gantikan hari ini), admin/kepala/waka untuk unitnya.
  if (user.role !== 'teacher' && !isAdmin(user) && !isReadOnlyStaff(user)) {
    return null;
  }
  const date = todayWib();
  const params = new Params();
  const where = [
    `u.institution_id = ${params.add(ctx.institutionId)}`,
    'ay.is_active',
    `ss.day_of_week = ${params.add(dayOfWeek(date))}`,
    `NOT EXISTS (SELECT 1 FROM schedule_exceptions se
                  WHERE se.schedule_slot_id = ss.id
                    AND se.exception_date = ${params.add(date)}
                    AND se.kind = 'libur')`,
    `NOT EXISTS (SELECT 1 FROM teaching_journals tj
                  WHERE tj.schedule_slot_id = ss.id
                    AND tj.journal_date = ${params.add(date)})`,
  ];
  if (user.role === 'teacher') {
    const teacherId = await teacherIdOf(db, user);
    if (!teacherId) return null;
    const me = params.add(teacherId);
    where.push(
      `(ss.teacher_id = ${me}
        OR EXISTS (SELECT 1 FROM schedule_exceptions se
                    WHERE se.schedule_slot_id = ss.id
                      AND se.exception_date = ${params.add(date)}
                      AND se.substitute_teacher_id = ${me}))`,
    );
    if (ctx.unitId) where.push(`ss.unit_id = ${params.add(ctx.unitId)}`);
  } else {
    where.push(unitPredicate('ss.unit_id', ctx.effective, params));
  }
  const count = await countQuery(
    db,
    `SELECT count(*) AS count
     FROM schedule_slots ss
     JOIN units u ON u.id = ss.unit_id
     JOIN classes c ON c.id = ss.class_id
     JOIN academic_years ay ON ay.id = c.academic_year_id
     WHERE ${where.join(' AND ')}`,
    params.values,
  );
  if (count === 0) return null;
  return {
    id: 'journal-today-unfilled',
    kind: 'journal_today_unfilled',
    title: 'Jurnal hari ini belum terisi',
    detail:
      user.role === 'teacher'
        ? `${count} jadwal mengajar Anda hari ini belum ada jurnalnya.`
        : `${count} jadwal hari ini belum ada jurnalnya.`,
    count,
    page: 'journal',
    priority: 'normal',
  };
}

async function whatsappAction(
  db: Db,
  user: CurrentUser,
  ctx: UnitContext,
): Promise<ActionItem | null> {
  // Antrean WhatsApp hanya untuk admin + kepala (sama seperti daftar outbox).
  if (!isAdmin(user) && user.role !== 'principal') return null;
  const params = new Params();
  const where = [
    `o.institution_id = ${params.add(ctx.institutionId)}`,
    `o.status = 'failed'`,
  ];
  if (ctx.effective !== null) {
    if (ctx.effective.length === 0) return null;
    const units = params.add(ctx.effective);
    // Pesan tanpa siswa/orang tua (mis. pesan uji) ikut terhitung pada
    // cakupan unit pengguna, seperti daftar outbox; bila unitId diminta
    // eksplisit, hanya pesan yang terikat unit itu.
    const unassigned = ctx.unitId
      ? 'FALSE'
      : '(o.student_id IS NULL AND o.guardian_id IS NULL)';
    where.push(
      `(EXISTS (SELECT 1 FROM students su
                  WHERE su.id = o.student_id
                    AND su.unit_id = ANY(${units}::uuid[]))
        OR EXISTS (SELECT 1 FROM student_guardians sg
                     JOIN students su ON su.id = sg.student_id
                    WHERE sg.guardian_id = o.guardian_id
                      AND su.unit_id = ANY(${units}::uuid[]))
        OR ${unassigned})`,
    );
  }
  const count = await countQuery(
    db,
    `SELECT count(*) AS count FROM notification_outbox o
     WHERE ${where.join(' AND ')}`,
    params.values,
  );
  if (count === 0) return null;
  return {
    id: 'whatsapp-failed',
    kind: 'whatsapp_failed',
    title: 'Notifikasi WhatsApp gagal',
    detail: `${count} pesan WhatsApp gagal terkirim dan bisa dicoba lagi.`,
    count,
    page: 'notifications',
    priority: 'high',
  };
}

async function announcementAction(
  db: Db,
  user: CurrentUser,
  ctx: UnitContext,
): Promise<ActionItem | null> {
  // Pengumuman penting yang sedang aktif dan terbit dalam 30 hari terakhir,
  // hanya yang memang boleh dibaca pengguna ini.
  const readable = await readableAnnouncements(
    db,
    user,
    ctx,
    [
      'a.important',
      'a.publish_at <= now()',
      'a.publish_at >= now() - make_interval(days => ?::int)',
      '(a.expires_at IS NULL OR a.expires_at > now())',
    ],
    [IMPORTANT_ANNOUNCEMENT_DAYS],
    ANNOUNCEMENT_CANDIDATES * 2,
  );
  if (readable.length === 0) return null;
  return {
    id: 'announcements-important',
    kind: 'announcements_important',
    title: 'Pengumuman penting',
    detail: `Terbaru: ${readable[0].title}`,
    count: readable.length,
    page: 'announcements',
    priority: 'low',
  };
}

export async function actionSummary(db: Db, user: CurrentUser, url: URL) {
  const ctx = await unitContext(db, user, url);
  const candidates = [
    await assignmentAction(db, user, ctx),
    await leaveAction(db, user, ctx),
    await journalAction(db, user, ctx),
    await whatsappAction(db, user, ctx),
    await announcementAction(db, user, ctx),
  ];
  const rank = { high: 0, normal: 1, low: 2 } as const;
  const items = candidates
    .filter((item): item is ActionItem => item !== null)
    .sort((a, b) => rank[a.priority] - rank[b.priority] || b.count - a.count);
  const counts: Record<ActionPage, number> = {
    assignments: 0,
    attendance: 0,
    journal: 0,
    notifications: 0,
    announcements: 0,
  };
  for (const item of items) counts[item.page] += item.count;
  return { counts, items, date: todayWib(), generatedAt: new Date().toISOString() };
}
