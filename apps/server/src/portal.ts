import crypto from 'node:crypto';
import { ATTENDANCE_LABELS, DAY_LABELS, dayOfWeek, todayWib } from './akademik';
import {
  audit,
  hashPassword,
  requireRole,
  type CurrentUser,
  type Role,
} from './auth';
import type { Db } from './db';
import { assertUsableFile } from './files';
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
  normalizePhone,
  notifyAnnouncement,
  requireGuardianRecord,
  safeNotify,
} from './notifications';
import {
  canReadAnnouncement,
  classOrThrow,
  homeroomClassIds,
  isAdmin,
  requireTeacherId,
  unitOrThrow,
} from './scope';
import {
  dateInSemesterSql,
  resolveSemesterFromUrl,
  timestampInSemesterSql,
  type SemesterInfo,
} from './semester';

/*
 * Pengumuman, portal orang tua, dan akun orang tua.
 *
 * Pengumuman dibuat admin, kepala madrasah (unitnya), atau wali kelas
 * (hanya rombel perwaliannya). Sasaran dinyatakan unit/rombel + role;
 * siswa/guru/orang tua hanya melihat yang sasarannya mencakup dirinya
 * atau anaknya (lihat canReadAnnouncement di scope.ts). Pengumuman
 * penting diteruskan ke WhatsApp orang tua sasaran lewat antrean
 * notifikasi.
 *
 * Portal orang tua: satu akun bisa beberapa anak lintas unit. Orang tua
 * hanya melihat anaknya; anak orang lain ditolak 403 seperti pola izin
 * dan tugas yang sudah ada.
 *
 * Akun orang tua dibuatkan admin dari data master guardian (tidak ada
 * aktivasi mandiri yang lemah): username bawaan nomor WhatsApp
 * ternormalisasi, kata sandi awal acak tampil sekali, wajib diganti saat
 * masuk pertama. Tautan akun memakai guardians.user_id yang sudah ada
 * sejak migrasi 0001 — tidak ada kolom users.guardian_id.
 */

const ALL_ROLES: Role[] = [
  'system_admin', 'madrasah_admin', 'principal', 'vice_curriculum',
  'teacher', 'student', 'guardian', 'treasurer',
];

/* ================= Pengumuman ================= */

const ANNOUNCEMENT_SELECT = `
  a.id, a.institution_id, a.unit_id, u.name AS unit_name, u.level AS unit_level,
  a.class_id, c.name AS class_name, a.target_roles, a.title, a.body,
  a.important, a.publish_at, a.expires_at, a.attachment_file_id,
  f.original_name AS attachment_name, f.mime_type AS attachment_mime_type,
  f.size_bytes AS attachment_size_bytes,
  a.created_by, creator.display_name AS created_by_name,
  a.created_at, a.updated_at`;
const ANNOUNCEMENT_FROM = `
  FROM announcements a
  LEFT JOIN units u ON u.id = a.unit_id
  LEFT JOIN classes c ON c.id = a.class_id
  LEFT JOIN files f ON f.id = a.attachment_file_id
  LEFT JOIN users creator ON creator.id = a.created_by`;

interface AnnouncementRow {
  id: string;
  institution_id: string;
  unit_id: string | null;
  unit_name: string | null;
  unit_level: string | null;
  class_id: string | null;
  class_name: string | null;
  target_roles: string[];
  title: string;
  body: string;
  important: boolean;
  publish_at: string;
  expires_at: string | null;
  attachment_file_id: string | null;
  attachment_name: string | null;
  attachment_mime_type: string | null;
  attachment_size_bytes: string | number | null;
  created_by: string | null;
  created_by_name: string | null;
  created_at: string;
  updated_at: string;
}

function publicAnnouncement(row: AnnouncementRow, user: CurrentUser) {
  const now = Date.now();
  const publishAt = new Date(row.publish_at).getTime();
  const expiresAt = row.expires_at ? new Date(row.expires_at).getTime() : null;
  return {
    id: row.id,
    institutionId: row.institution_id,
    unitId: row.unit_id,
    unitName: row.unit_name,
    unitLevel: row.unit_level,
    classId: row.class_id,
    className: row.class_name,
    targetRoles: row.target_roles,
    title: row.title,
    body: row.body,
    important: row.important,
    publishAt: row.publish_at,
    expiresAt: row.expires_at,
    isPublished: publishAt <= now && (expiresAt === null || expiresAt > now),
    isScheduled: publishAt > now,
    isExpired: expiresAt !== null && expiresAt <= now,
    attachment: row.attachment_file_id
      ? {
          fileId: row.attachment_file_id,
          originalName: row.attachment_name,
          mimeType: row.attachment_mime_type,
          sizeBytes: row.attachment_size_bytes === null
            ? null
            : Number(row.attachment_size_bytes),
          downloadUrl: `/api/files/${row.attachment_file_id}`,
        }
      : null,
    createdBy: row.created_by,
    createdByName: row.created_by_name,
    canEdit: row.created_by === user.id ||
      ((isAdmin(user) || user.role === 'principal') &&
        (!user.unitId || row.unit_id === user.unitId)),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function announcementOrThrow(db: Db, id: string): Promise<AnnouncementRow> {
  if (!isUuid(id)) throw new ApiError(404, 'not_found', 'Pengumuman tidak ditemukan.');
  const result = await db.query<AnnouncementRow>(
    `SELECT ${ANNOUNCEMENT_SELECT} ${ANNOUNCEMENT_FROM} WHERE a.id = $1`,
    [id],
  );
  if (!result.rows[0]) throw new ApiError(404, 'not_found', 'Pengumuman tidak ditemukan.');
  return result.rows[0];
}

export async function listAnnouncements(db: Db, user: CurrentUser, url: URL) {
  const institutionId = await institutionOrThrow(db, user);
  const result = await db.query<AnnouncementRow>(
    `SELECT ${ANNOUNCEMENT_SELECT} ${ANNOUNCEMENT_FROM}
     WHERE a.institution_id = $1
     ORDER BY a.publish_at DESC, a.created_at DESC
     LIMIT 500`,
    [institutionId],
  );
  const now = new Date();
  const readable: AnnouncementRow[] = [];
  for (const row of result.rows) {
    if (await canReadAnnouncement(db, user, row, now)) readable.push(row);
  }
  const unitId = url.searchParams.get('unitId');
  const classId = url.searchParams.get('classId');
  const important = url.searchParams.get('important');
  const mine = url.searchParams.get('mine') === '1';
  const query = url.searchParams.get('q')?.trim().toLowerCase();
  const filtered = readable.filter((row) => {
    if (unitId && row.unit_id !== unitId) return false;
    if (classId && row.class_id !== classId) return false;
    if (important === '1' && !row.important) return false;
    if (important === '0' && row.important) return false;
    if (mine && row.created_by !== user.id) return false;
    if (query && !`${row.title} ${row.body}`.toLowerCase().includes(query)) return false;
    return true;
  });
  const page = pageParams(url);
  const data = filtered
    .slice(page.offset, page.offset + page.pageSize)
    .map((row) => publicAnnouncement(row, user));
  return paged(data, filtered.length, page);
}

export async function getAnnouncement(db: Db, user: CurrentUser, id: string) {
  await institutionOrThrow(db, user);
  const row = await announcementOrThrow(db, id);
  if (!(await canReadAnnouncement(db, user, row))) {
    throw new ApiError(403, 'forbidden', 'Pengumuman ini bukan untuk Anda.');
  }
  return publicAnnouncement(row, user);
}

interface AnnouncementPayload {
  unitId: string | null;
  classId: string | null;
  targetRoles: string[];
  title: string;
  body: string;
  important: boolean;
  publishAt: string;
  expiresAt: string | null;
  attachmentFileId: string | null;
}

function validDateTime(value: unknown, field: string, label: string): string {
  const text = str(value);
  const date = new Date(text);
  if (!text || Number.isNaN(date.getTime())) {
    throw new ApiError(400, 'validation', `${label} harus tanggal-waktu ISO yang valid.`, {
      [field]: 'Tanggal-waktu tidak valid.',
    });
  }
  return date.toISOString();
}

function announcementPayload(
  body: Record<string, unknown>,
  existing?: AnnouncementRow,
): AnnouncementPayload {
  const pick = (key: string, fallback: unknown) =>
    body[key] === undefined ? fallback : body[key];
  const title = requiredStr(pick('title', existing?.title), 'title', 'Judul pengumuman');
  if (title.length > 200) {
    throw new ApiError(400, 'validation', 'Judul pengumuman maksimal 200 karakter.');
  }
  const text = requiredStr(pick('body', existing?.body), 'body', 'Isi pengumuman');
  if (text.length > 10000) {
    throw new ApiError(400, 'validation', 'Isi pengumuman maksimal 10000 karakter.');
  }
  const rolesInput = pick('targetRoles', existing?.target_roles ?? ['guardian', 'student', 'teacher']);
  if (!Array.isArray(rolesInput) || rolesInput.length === 0) {
    throw new ApiError(400, 'validation', 'Sasaran role wajib dipilih minimal satu.', {
      targetRoles: 'Pilih minimal satu sasaran.',
    });
  }
  const targetRoles = [...new Set(rolesInput.map((role) => str(role)))];
  for (const role of targetRoles) {
    if (!ALL_ROLES.includes(role as Role)) {
      throw new ApiError(400, 'validation', `Role sasaran tidak dikenal: ${role}.`);
    }
  }
  const publishAt = body.publishAt === undefined && existing
    ? new Date(existing.publish_at).toISOString()
    : body.publishAt === undefined
      ? new Date().toISOString()
      : validDateTime(body.publishAt, 'publishAt', 'Waktu terbit');
  const expiresRaw = pick('expiresAt', existing?.expires_at ?? null);
  const expiresAt = expiresRaw === null || str(expiresRaw) === ''
    ? null
    : validDateTime(expiresRaw, 'expiresAt', 'Waktu berakhir');
  if (expiresAt && new Date(expiresAt).getTime() <= new Date(publishAt).getTime()) {
    throw new ApiError(
      400, 'validation',
      'Waktu berakhir harus sesudah waktu terbit.',
      { expiresAt: 'Harus sesudah waktu terbit.' },
    );
  }
  const importantInput = pick('important', existing?.important ?? false);
  if (typeof importantInput !== 'boolean') {
    throw new ApiError(400, 'validation', 'important harus true atau false.');
  }
  return {
    unitId: nullableStr(pick('unitId', existing?.unit_id ?? null)),
    classId: nullableStr(pick('classId', existing?.class_id ?? null)),
    targetRoles,
    title,
    body: text,
    important: importantInput,
    publishAt,
    expiresAt,
    attachmentFileId: nullableStr(
      pick('attachmentFileId', existing?.attachment_file_id ?? null),
    ),
  };
}

/**
 * Tegakkan cakupan pembuat: admin dalam unitnya, kepala hanya unitnya,
 * wali kelas hanya rombel perwaliannya (unit mengikuti rombel).
 * Mengembalikan payload dengan unitId yang sudah dipastikan.
 */
async function assertAnnouncementScope(
  db: Db,
  user: CurrentUser,
  institutionId: string,
  payload: AnnouncementPayload,
): Promise<AnnouncementPayload> {
  const result = { ...payload };
  if (result.classId) {
    const klass = await classOrThrow(db, result.classId);
    if (result.unitId && result.unitId !== klass.unit_id) {
      throw new ApiError(
        400, 'validation',
        'Rombel itu bukan bagian dari unit yang dipilih.',
        { classId: 'Rombel tidak cocok dengan unit.' },
      );
    }
    result.unitId = klass.unit_id;
  }
  if (result.unitId) {
    const unit = await unitOrThrow(db, result.unitId);
    if (unit.institution_id !== institutionId) {
      throw new ApiError(403, 'forbidden', 'Unit ini bukan bagian dari lembaga Anda.');
    }
  }

  if (isAdmin(user)) {
    if (result.unitId) {
      assertUnitVisible(await visibleUnitIds(db, user), result.unitId);
    } else if (user.unitId) {
      // Admin ber-unit tidak membuat pengumuman seluruh lembaga.
      result.unitId = user.unitId;
    }
    return result;
  }
  if (user.role === 'principal') {
    if (user.unitId) {
      if (result.unitId && result.unitId !== user.unitId) {
        throw new ApiError(403, 'forbidden', 'Kepala madrasah hanya membuat pengumuman untuk unitnya.');
      }
      result.unitId = user.unitId;
    }
    return result;
  }
  if (user.role === 'teacher') {
    const teacherId = await requireTeacherId(db, user);
    const homeroom = await homeroomClassIds(db, teacherId);
    if (!result.classId || !homeroom.includes(result.classId)) {
      throw new ApiError(
        403, 'forbidden',
        'Wali kelas hanya bisa membuat pengumuman untuk rombel perwaliannya.',
      );
    }
    const allowedRoles = ['guardian', 'student', 'teacher'];
    if (result.targetRoles.some((role) => !allowedRoles.includes(role))) {
      throw new ApiError(
        400, 'validation',
        'Pengumuman wali kelas hanya untuk orang tua, siswa, atau guru rombelnya.',
        { targetRoles: 'Sasaran tidak diizinkan untuk wali kelas.' },
      );
    }
    return result;
  }
  throw new ApiError(
    403, 'forbidden',
    'Pengumuman hanya bisa dibuat admin, kepala madrasah, atau wali kelas.',
  );
}

async function assertCanModifyAnnouncement(
  db: Db,
  user: CurrentUser,
  existing: AnnouncementRow,
): Promise<void> {
  if (isAdmin(user) || user.role === 'principal') {
    if (existing.unit_id) {
      const visible = await visibleUnitIds(db, user);
      assertUnitVisible(visible, existing.unit_id);
    } else if (user.unitId) {
      throw new ApiError(403, 'forbidden', 'Pengumuman seluruh lembaga di luar cakupan unit Anda.');
    }
    return;
  }
  if (user.role === 'teacher' && existing.created_by === user.id) return;
  throw new ApiError(403, 'forbidden', 'Anda tidak bisa mengubah pengumuman ini.');
}

async function maybeNotifyAnnouncement(db: Db, row: AnnouncementRow): Promise<void> {
  const now = new Date();
  if (!row.important) return;
  if (new Date(row.publish_at).getTime() > now.getTime()) return; // disapu worker saat waktunya
  if (row.expires_at && new Date(row.expires_at).getTime() <= now.getTime()) return;
  await safeNotify('pengumuman penting', () => notifyAnnouncement(db, row, now));
}

export async function createAnnouncement(
  db: Db,
  user: CurrentUser,
  body: Record<string, unknown>,
) {
  requireRole(user, [...ADMIN_ROLES, 'principal', 'teacher']);
  const institutionId = await institutionOrThrow(db, user);
  const payload = await assertAnnouncementScope(
    db, user, institutionId, announcementPayload(body),
  );
  if (payload.attachmentFileId) {
    await assertUsableFile(db, user, payload.attachmentFileId);
  }
  const inserted = await db.query<{ id: string }>(
    `INSERT INTO announcements
       (institution_id, unit_id, class_id, target_roles, title, body,
        important, publish_at, expires_at, attachment_file_id, created_by)
     VALUES ($1,$2,$3,$4::text[],$5,$6,$7,$8,$9,$10,$11)
     RETURNING id`,
    [
      institutionId, payload.unitId, payload.classId, payload.targetRoles,
      payload.title, payload.body, payload.important, payload.publishAt,
      payload.expiresAt, payload.attachmentFileId, user.id,
    ],
  );
  const row = await announcementOrThrow(db, inserted.rows[0].id);
  await audit(db, user, 'create', 'announcement', row.id, null,
    publicAnnouncement(row, user), row.unit_id);
  await maybeNotifyAnnouncement(db, row);
  return publicAnnouncement(row, user);
}

export async function updateAnnouncement(
  db: Db,
  user: CurrentUser,
  id: string,
  body: Record<string, unknown>,
) {
  requireRole(user, [...ADMIN_ROLES, 'principal', 'teacher']);
  const institutionId = await institutionOrThrow(db, user);
  const existing = await announcementOrThrow(db, id);
  if (existing.institution_id !== institutionId) {
    throw new ApiError(404, 'not_found', 'Pengumuman tidak ditemukan.');
  }
  await assertCanModifyAnnouncement(db, user, existing);
  const payload = await assertAnnouncementScope(
    db, user, institutionId, announcementPayload(body, existing),
  );
  if (payload.attachmentFileId && payload.attachmentFileId !== existing.attachment_file_id) {
    await assertUsableFile(db, user, payload.attachmentFileId);
  }
  await db.query(
    `UPDATE announcements SET unit_id = $1, class_id = $2,
            target_roles = $3::text[], title = $4, body = $5,
            important = $6, publish_at = $7, expires_at = $8,
            attachment_file_id = $9, updated_at = now()
     WHERE id = $10`,
    [
      payload.unitId, payload.classId, payload.targetRoles, payload.title,
      payload.body, payload.important, payload.publishAt, payload.expiresAt,
      payload.attachmentFileId, id,
    ],
  );
  const row = await announcementOrThrow(db, id);
  await audit(db, user, 'update', 'announcement', id,
    publicAnnouncement(existing, user), publicAnnouncement(row, user), row.unit_id);
  await maybeNotifyAnnouncement(db, row);
  return publicAnnouncement(row, user);
}

export async function deleteAnnouncement(db: Db, user: CurrentUser, id: string) {
  requireRole(user, [...ADMIN_ROLES, 'principal', 'teacher']);
  const institutionId = await institutionOrThrow(db, user);
  const existing = await announcementOrThrow(db, id);
  if (existing.institution_id !== institutionId) {
    throw new ApiError(404, 'not_found', 'Pengumuman tidak ditemukan.');
  }
  await assertCanModifyAnnouncement(db, user, existing);
  await db.query('DELETE FROM announcements WHERE id = $1', [id]);
  await audit(db, user, 'delete', 'announcement', id,
    publicAnnouncement(existing, user), null, existing.unit_id);
  return { ok: true };
}

/* ================= Portal orang tua ================= */

interface ChildRow {
  student_id: string;
  full_name: string;
  nisn: string | null;
  nis: string | null;
  gender: string | null;
  status: string;
  unit_id: string;
  unit_name: string;
  unit_level: string;
  class_id: string | null;
  class_name: string | null;
  grade_level: number | null;
  homeroom_teacher_name: string | null;
  relationship: string;
  is_primary: boolean;
}

async function childrenOfGuardian(
  db: Db,
  guardianId: string,
  semester?: SemesterInfo | null,
): Promise<ChildRow[]> {
  const result = await db.query<ChildRow>(
    `SELECT s.id AS student_id, s.full_name, s.nisn, s.nis, s.gender, s.status,
            s.unit_id, u.name AS unit_name, u.level AS unit_level,
            c.id AS class_id, c.name AS class_name, c.grade_level,
            t.full_name AS homeroom_teacher_name,
            sg.relationship, sg.is_primary
     FROM student_guardians sg
     JOIN students s ON s.id = sg.student_id
     JOIN units u ON u.id = s.unit_id
     LEFT JOIN class_students cs
       ON cs.student_id = s.id
      AND ($2::uuid IS NULL AND cs.status = 'active'
           OR $2::uuid IS NOT NULL AND cs.class_id IN (
             SELECT id FROM classes WHERE academic_year_id = $2::uuid))
     LEFT JOIN classes c ON c.id = cs.class_id
     LEFT JOIN teachers t ON t.id = c.homeroom_teacher_id
     WHERE sg.guardian_id = $1
     ORDER BY u.level, s.full_name`,
    [guardianId, semester?.academicYearId ?? null],
  );
  return result.rows;
}

function numberOrNull(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

async function childSummary(
  db: Db,
  child: ChildRow,
  detail: boolean,
  semester?: SemesterInfo | null,
): Promise<Record<string, unknown>> {
  const today = todayWib();
  const month = today.slice(0, 7);

  const todayInSemester =
    !semester || (today >= semester.startsOn && today <= semester.endsOn);
  const attendanceToday = todayInSemester
    ? await db.query<{ status: string; note: string | null }>(
        `SELECT status, note FROM attendance_records
         WHERE student_id = $1 AND attendance_date = $2 AND source = 'daily'`,
        [child.student_id, today],
      )
    : { rows: [] as Array<{ status: string; note: string | null }> };
  const monthRows = semester
    ? await db.query<{ status: string; count: string }>(
        `SELECT status, count(*) AS count FROM attendance_records
         WHERE student_id = $1 AND source = 'daily'
           AND ${dateInSemesterSql('attendance_date', '$2', '$3')}
         GROUP BY status`,
        [child.student_id, semester.startsOn, semester.endsOn],
      )
    : await db.query<{ status: string; count: string }>(
        `SELECT status, count(*) AS count FROM attendance_records
         WHERE student_id = $1 AND source = 'daily'
           AND to_char(attendance_date, 'YYYY-MM') = $2
         GROUP BY status`,
        [child.student_id, month],
      );
  const monthCounts: Record<string, number> = {
    present: 0, sick: 0, permission: 0, absent: 0, late: 0,
  };
  for (const row of monthRows.rows) monthCounts[row.status] = Number(row.count);
  const recordedDays = Object.values(monthCounts).reduce((sum, n) => sum + n, 0);

  let assignments: Record<string, unknown> = {
    unsubmittedCount: 0,
    nearestDue: null,
    unsubmitted: [],
  };
  if (child.class_id) {
    const unsubmitted = await db.query(
      `SELECT a.id, a.title, a.due_at AS "dueAt", sub.name AS "subjectName",
              t.full_name AS "teacherName"
       FROM assignments a
       JOIN subjects sub ON sub.id = a.subject_id
       LEFT JOIN teachers t ON t.id = a.teacher_id
       LEFT JOIN submissions s
         ON s.assignment_id = a.id AND s.student_id = $2
       WHERE a.class_id = $1 AND a.status = 'published' AND s.id IS NULL
         AND ($3::date IS NULL OR ${timestampInSemesterSql('COALESCE(a.due_at, a.created_at)', '$3', '$4')})
       ORDER BY a.due_at`,
      [
        child.class_id, child.student_id,
        semester?.startsOn ?? null, semester?.endsOn ?? null,
      ],
    );
    const list = (unsubmitted.rows as Array<Record<string, unknown>>).map((row) => ({
      ...row,
      overdue: new Date(String(row.dueAt)).getTime() < Date.now(),
    }));
    assignments = {
      unsubmittedCount: list.length,
      nearestDue: list[0] ?? null,
      unsubmitted: detail ? list.slice(0, 10) : list.slice(0, 3),
    };
  }

  const grades = await db.query(
    `SELECT fg.id, sub.name AS "subjectName", sem.name AS "semesterName",
            fg.final_score AS "finalScore",
            fg.final_after_remedial AS "finalAfterRemedial",
            fg.predicate, fg.description, fg.below_kktp AS "belowKktp",
            fg.incomplete, fg.computed_at AS "computedAt"
     FROM final_grades fg
     JOIN subjects sub ON sub.id = fg.subject_id
     JOIN semesters sem ON sem.id = fg.semester_id
     WHERE fg.student_id = $1 AND fg.published
       AND ($3::uuid IS NULL OR fg.semester_id = $3::uuid)
     ORDER BY fg.computed_at DESC
     LIMIT $2`,
    [child.student_id, detail ? 20 : 3, semester?.id ?? null],
  );
  const latestGrades = (grades.rows as Array<Record<string, unknown>>).map((row) => ({
    ...row,
    finalScore: numberOrNull(row.finalAfterRemedial ?? row.finalScore),
    finalAfterRemedial: numberOrNull(row.finalAfterRemedial),
  }));

  let scheduleToday: unknown[] = [];
  if (child.class_id) {
    const slots = await db.query(
      `SELECT ss.id, ss.period, to_char(ss.start_time, 'HH24:MI') AS "startTime",
              to_char(ss.end_time, 'HH24:MI') AS "endTime", ss.room,
              sub.name AS "subjectName", t.full_name AS "teacherName",
              ex.kind AS "exceptionKind", ex.note AS "exceptionNote",
              sub_t.full_name AS "substituteTeacherName"
       FROM schedule_slots ss
       JOIN subjects sub ON sub.id = ss.subject_id
       JOIN teachers t ON t.id = ss.teacher_id
       LEFT JOIN schedule_exceptions ex
         ON ex.schedule_slot_id = ss.id AND ex.exception_date = $3
       LEFT JOIN teachers sub_t ON sub_t.id = ex.substitute_teacher_id
       WHERE ss.class_id = $1 AND ss.day_of_week = $2
         AND ($4::uuid IS NULL OR ss.semester_id = $4::uuid)
       ORDER BY ss.start_time, ss.period`,
      [child.class_id, dayOfWeek(today), today, semester?.id ?? null],
    );
    scheduleToday = slots.rows;
  }

  const announcements = await db.query(
    `SELECT a.id, a.title, a.body, a.important, a.publish_at AS "publishAt",
            a.expires_at AS "expiresAt", a.unit_id AS "unitId",
            a.class_id AS "classId", a.attachment_file_id AS "attachmentFileId"
     FROM announcements a
     JOIN units u ON u.id = $1
     WHERE a.institution_id = u.institution_id
       AND 'guardian' = ANY(a.target_roles)
       AND a.publish_at <= now()
       AND (a.expires_at IS NULL OR a.expires_at > now())
       AND (a.unit_id IS NULL OR a.unit_id = $1)
       AND (a.class_id IS NULL OR a.class_id = $2::uuid)
     ORDER BY a.important DESC, a.publish_at DESC
     LIMIT 5`,
    [child.unit_id, child.class_id],
  );

  const summary: Record<string, unknown> = {
    studentId: child.student_id,
    fullName: child.full_name,
    nisn: child.nisn,
    nis: child.nis,
    gender: child.gender,
    status: child.status,
    relationship: child.relationship,
    isPrimaryGuardian: child.is_primary,
    unit: { id: child.unit_id, name: child.unit_name, level: child.unit_level },
    class: child.class_id
      ? {
          id: child.class_id,
          name: child.class_name,
          gradeLevel: child.grade_level,
          homeroomTeacherName: child.homeroom_teacher_name,
        }
      : null,
    attendance: {
      today: attendanceToday.rows[0]
        ? {
            date: today,
            status: attendanceToday.rows[0].status,
            statusLabel: ATTENDANCE_LABELS[attendanceToday.rows[0].status] ?? attendanceToday.rows[0].status,
            note: attendanceToday.rows[0].note,
          }
        : { date: today, status: null, statusLabel: 'Belum dicatat', note: null },
      month: {
        month: semester ? null : month,
        ...(semester
          ? { semesterId: semester.id, semesterLabel: semester.label }
          : {}),
        ...monthCounts,
        recordedDays,
        presentPercent: recordedDays === 0
          ? null
          : Math.round(((monthCounts.present + monthCounts.late) / recordedDays) * 100),
      },
    },
    assignments,
    latestGrades,
    ...(semester
      ? { semesterId: semester.id, selectedSemester: semester }
      : {}),
    scheduleToday: {
      date: today,
      dayOfWeek: dayOfWeek(today),
      dayLabel: DAY_LABELS[dayOfWeek(today)],
      slots: scheduleToday,
    },
    announcements: announcements.rows,
  };

  if (detail) {
    const recent = await db.query(
      `SELECT to_char(attendance_date, 'YYYY-MM-DD') AS date, status, note
       FROM attendance_records
       WHERE student_id = $1 AND source = 'daily'
         AND ($2::date IS NULL OR ${dateInSemesterSql('attendance_date', '$2', '$3')})
       ORDER BY attendance_date DESC LIMIT 14`,
      [child.student_id, semester?.startsOn ?? null, semester?.endsOn ?? null],
    );
    summary.recentAttendance = (recent.rows as Array<Record<string, unknown>>).map(
      (row) => ({
        ...row,
        statusLabel: ATTENDANCE_LABELS[String(row.status)] ?? row.status,
      }),
    );
    const submitted = await db.query(
      `SELECT a.id AS "assignmentId", a.title, sub.name AS "subjectName",
              a.due_at AS "dueAt", s.submitted_at AS "submittedAt",
              s.is_late AS "isLate", s.score, a.max_score AS "maxScore",
              s.feedback
       FROM submissions s
       JOIN assignments a ON a.id = s.assignment_id
       JOIN subjects sub ON sub.id = a.subject_id
       WHERE s.student_id = $1
         AND ($2::date IS NULL OR ${timestampInSemesterSql('COALESCE(a.due_at, a.created_at)', '$2', '$3')})
       ORDER BY s.submitted_at DESC LIMIT 5`,
      [child.student_id, semester?.startsOn ?? null, semester?.endsOn ?? null],
    );
    summary.recentSubmissions = (submitted.rows as Array<Record<string, unknown>>).map(
      (row) => ({
        ...row,
        score: numberOrNull(row.score),
        maxScore: numberOrNull(row.maxScore),
      }),
    );
    const leaves = await db.query(
      `SELECT id, kind, to_char(starts_on, 'YYYY-MM-DD') AS "startsOn",
              to_char(ends_on, 'YYYY-MM-DD') AS "endsOn", reason, status,
              decision_note AS "decisionNote", created_at AS "createdAt"
       FROM leave_requests WHERE student_id = $1
         AND ($2::date IS NULL OR (starts_on <= $3::date AND ends_on >= $2::date))
       ORDER BY created_at DESC LIMIT 5`,
      [child.student_id, semester?.startsOn ?? null, semester?.endsOn ?? null],
    );
    summary.recentLeaveRequests = leaves.rows;
  }
  return summary;
}

export async function portalChildren(
  db: Db,
  user: CurrentUser,
  url?: URL,
) {
  const guardian = await requireGuardianRecord(db, user);
  const semester = url ? await resolveSemesterFromUrl(db, user, url) : null;
  const children = await childrenOfGuardian(db, guardian.id, semester);
  const data: Array<Record<string, unknown>> = [];
  const seen = new Set<string>();
  for (const child of children) {
    if (seen.has(child.student_id)) continue;
    seen.add(child.student_id);
    data.push(await childSummary(db, child, false, semester));
  }
  const announcementMap = new Map<string, Record<string, unknown>>();
  for (const child of data) {
    for (const item of child.announcements as Array<Record<string, unknown>>) {
      announcementMap.set(String(item.id), item);
    }
  }
  const announcements = [...announcementMap.values()]
    .sort((a, b) => String(b.publishAt).localeCompare(String(a.publishAt)))
    .slice(0, 10);
  return {
    guardian: {
      id: guardian.id,
      fullName: guardian.full_name,
      phoneWhatsapp: guardian.phone_whatsapp,
    },
    today: todayWib(),
    data,
    announcements,
    ...(semester
      ? { semesterId: semester.id, selectedSemester: semester }
      : {}),
  };
}

export async function portalChild(
  db: Db,
  user: CurrentUser,
  studentId: string,
  url?: URL,
) {
  const guardian = await requireGuardianRecord(db, user);
  const semester = url ? await resolveSemesterFromUrl(db, user, url) : null;
  if (!isUuid(studentId)) {
    throw new ApiError(404, 'not_found', 'Data anak tidak ditemukan.');
  }
  const children = await childrenOfGuardian(db, guardian.id, semester);
  const child = children.find((item) => item.student_id === studentId);
  if (!child) {
    // Pola yang sama dengan izin/tugas: anak orang lain ditolak 403.
    throw new ApiError(403, 'forbidden', 'Siswa ini bukan anak Anda.');
  }
  return {
    guardian: {
      id: guardian.id,
      fullName: guardian.full_name,
      phoneWhatsapp: guardian.phone_whatsapp,
    },
    today: todayWib(),
    data: await childSummary(db, child, true, semester),
    ...(semester
      ? { semesterId: semester.id, selectedSemester: semester }
      : {}),
  };
}

/* ================= Data & akun orang tua (admin) ================= */

export async function listGuardians(db: Db, user: CurrentUser, url: URL) {
  requireRole(user, [...ADMIN_ROLES, 'principal', 'vice_curriculum']);
  const institutionId = await institutionOrThrow(db, user);
  const params: unknown[] = [institutionId];
  const where = ['g.institution_id = $1'];
  const scopeUnitId = url.searchParams.get('unitId') ?? user.unitId;
  if (scopeUnitId) {
    if (url.searchParams.get('unitId')) {
      assertUnitVisible(await visibleUnitIds(db, user), scopeUnitId);
    }
    params.push(scopeUnitId);
    where.push(`EXISTS (SELECT 1 FROM student_guardians sg
                         JOIN students s ON s.id = sg.student_id
                         WHERE sg.guardian_id = g.id AND s.unit_id = $${params.length})`);
  }
  const query = url.searchParams.get('q')?.trim();
  if (query) {
    params.push(`%${query}%`);
    where.push(
      `(g.full_name ILIKE $${params.length} OR g.phone_whatsapp ILIKE $${params.length}
        OR EXISTS (SELECT 1 FROM student_guardians sg
                   JOIN students s ON s.id = sg.student_id
                   WHERE sg.guardian_id = g.id AND s.full_name ILIKE $${params.length}))`,
    );
  }
  const page = pageParams(url);
  const total = await db.query<{ count: string }>(
    `SELECT count(*) AS count FROM guardians g WHERE ${where.join(' AND ')}`,
    params,
  );
  const rows = await db.query(
    `SELECT g.id, g.full_name AS "fullName", g.phone_whatsapp AS "phoneWhatsapp",
            g.email, g.address, g.user_id AS "userId", u.username,
            g.created_at AS "createdAt", g.updated_at AS "updatedAt"
     FROM guardians g
     LEFT JOIN users u ON u.id = g.user_id
     WHERE ${where.join(' AND ')}
     ORDER BY g.full_name
     LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, page.pageSize, page.offset],
  );
  const guardians = rows.rows as Array<Record<string, unknown>>;
  if (guardians.length > 0) {
    const childRows = await db.query(
      `SELECT sg.guardian_id AS "guardianId", s.id AS "studentId",
              s.full_name AS "fullName", s.unit_id AS "unitId",
              u.name AS "unitName", u.level AS "unitLevel",
              c.id AS "classId", c.name AS "className",
              sg.relationship, sg.is_primary AS "isPrimary"
       FROM student_guardians sg
       JOIN students s ON s.id = sg.student_id
       JOIN units u ON u.id = s.unit_id
       LEFT JOIN class_students cs
         ON cs.student_id = s.id AND cs.status = 'active'
       LEFT JOIN classes c ON c.id = cs.class_id
       WHERE sg.guardian_id = ANY($1::uuid[])
       ORDER BY s.full_name`,
      [guardians.map((guardian) => guardian.id)],
    );
    const byGuardian = new Map<string, unknown[]>();
    for (const row of childRows.rows as Array<Record<string, unknown>>) {
      const list = byGuardian.get(String(row.guardianId)) ?? [];
      list.push(row);
      byGuardian.set(String(row.guardianId), list);
    }
    for (const guardian of guardians) {
      guardian.children = byGuardian.get(String(guardian.id)) ?? [];
      guardian.hasAccount = Boolean(guardian.userId);
      guardian.phoneNormalized = normalizePhone(
        typeof guardian.phoneWhatsapp === 'string' ? guardian.phoneWhatsapp : '',
      );
    }
  }
  return paged(guardians, Number(total.rows[0].count), page);
}

function randomInitialPassword(): string {
  // Alfabet tanpa karakter ambigu (0/O, 1/l/I) agar mudah dibacakan admin.
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  const bytes = crypto.randomBytes(12);
  const chars = [...bytes].map((byte) => alphabet[byte % alphabet.length]);
  return `${chars.slice(0, 4).join('')}-${chars.slice(4, 8).join('')}-${chars.slice(8, 12).join('')}`;
}

/**
 * Buat/hubungkan akun portal untuk satu guardian.
 * Body opsional: { username, existingUserId, resetPassword }.
 * Kata sandi awal acak hanya tampil pada respons ini, sekali.
 */
export async function createGuardianAccount(
  db: Db,
  user: CurrentUser,
  guardianId: string,
  body: Record<string, unknown>,
) {
  requireRole(user, ADMIN_ROLES);
  const institutionId = await institutionOrThrow(db, user);
  if (!isUuid(guardianId)) {
    throw new ApiError(404, 'not_found', 'Data orang tua/wali tidak ditemukan.');
  }
  const found = await db.query<{
    id: string;
    full_name: string;
    phone_whatsapp: string | null;
    email: string | null;
    user_id: string | null;
    username: string | null;
  }>(
    `SELECT g.id, g.full_name, g.phone_whatsapp, g.email, g.user_id, u.username
     FROM guardians g LEFT JOIN users u ON u.id = g.user_id
     WHERE g.id = $1 AND g.institution_id = $2`,
    [guardianId, institutionId],
  );
  const guardian = found.rows[0];
  if (!guardian) {
    throw new ApiError(404, 'not_found', 'Data orang tua/wali tidak ditemukan.');
  }
  if (user.unitId) {
    const childUnits = await db.query<{ unit_id: string }>(
      `SELECT DISTINCT s.unit_id FROM student_guardians sg
       JOIN students s ON s.id = sg.student_id WHERE sg.guardian_id = $1`,
      [guardianId],
    );
    if (
      childUnits.rows.length > 0 &&
      !childUnits.rows.some((row) => row.unit_id === user.unitId)
    ) {
      throw new ApiError(403, 'forbidden', 'Orang tua ini anaknya di luar unit Anda.');
    }
  }

  // Hubungkan akun guardian yang sudah ada.
  const existingUserId = nullableStr(body.existingUserId);
  if (existingUserId) {
    if (guardian.user_id) {
      throw new ApiError(409, 'conflict', 'Orang tua ini sudah punya akun portal.');
    }
    if (!isUuid(existingUserId)) {
      throw new ApiError(404, 'not_found', 'Akun pengguna tidak ditemukan.');
    }
    const account = await db.query<{
      id: string; username: string; role: string; institution_id: string | null;
    }>(
      'SELECT id, username, role, institution_id FROM users WHERE id = $1',
      [existingUserId],
    );
    if (!account.rows[0]) {
      throw new ApiError(404, 'not_found', 'Akun pengguna tidak ditemukan.');
    }
    if (account.rows[0].role !== 'guardian' || account.rows[0].institution_id !== institutionId) {
      throw new ApiError(
        400, 'validation',
        'Akun yang dihubungkan harus akun orang tua/wali di lembaga ini.',
      );
    }
    const linked = await db.query(
      'SELECT id FROM guardians WHERE user_id = $1 AND id <> $2',
      [existingUserId, guardianId],
    );
    if (linked.rows.length > 0) {
      throw new ApiError(409, 'conflict', 'Akun itu sudah terhubung ke orang tua lain.');
    }
    await db.query(
      'UPDATE guardians SET user_id = $1, updated_at = now() WHERE id = $2',
      [existingUserId, guardianId],
    );
    await audit(db, user, 'link_account', 'guardian', guardianId, null,
      { userId: existingUserId, username: account.rows[0].username });
    return {
      guardianId,
      userId: existingUserId,
      username: account.rows[0].username,
      initialPassword: null,
      mustChangePassword: false,
      linkedExisting: true,
    };
  }

  // Sudah punya akun: hanya reset kata sandi bila diminta eksplisit.
  if (guardian.user_id) {
    if (body.resetPassword !== true) {
      throw new ApiError(
        409, 'conflict',
        `Orang tua ini sudah punya akun portal (${guardian.username}). ` +
        'Kirim resetPassword: true bila kata sandinya perlu diatur ulang.',
      );
    }
    const initialPassword = randomInitialPassword();
    const hash = await hashPassword(initialPassword);
    await db.transaction(async (tx) => {
      await tx.query(
        `UPDATE users SET password_hash = $1, must_change_password = TRUE,
                is_active = TRUE, updated_at = now() WHERE id = $2`,
        [hash, guardian.user_id],
      );
      await tx.query(
        'UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL',
        [guardian.user_id],
      );
    });
    await audit(db, user, 'reset_guardian_password', 'guardian', guardianId, null,
      { userId: guardian.user_id, username: guardian.username });
    return {
      guardianId,
      userId: guardian.user_id,
      username: guardian.username,
      initialPassword,
      mustChangePassword: true,
      linkedExisting: false,
    };
  }

  const usernameInput = nullableStr(body.username);
  const username = (usernameInput ?? normalizePhone(guardian.phone_whatsapp ?? '') ?? '')
    .toLowerCase();
  if (!username) {
    throw new ApiError(
      400, 'validation',
      'Nomor WhatsApp orang tua belum valid untuk dijadikan nama pengguna. ' +
      'Perbaiki nomornya atau kirim username pilihan admin.',
      { username: 'Isi nama pengguna atau perbaiki nomor WhatsApp.' },
    );
  }
  if (!/^[a-z0-9][a-z0-9._-]{2,63}$/.test(username)) {
    throw new ApiError(
      400, 'validation',
      'Nama pengguna 3-64 karakter: huruf kecil, angka, titik, garis bawah, atau strip.',
      { username: 'Format nama pengguna tidak valid.' },
    );
  }
  const clash = await db.query(
    `SELECT id FROM users
     WHERE institution_id = $1 AND lower(username) = $2`,
    [institutionId, username],
  );
  if (clash.rows.length > 0) {
    throw new ApiError(409, 'conflict', 'Nama pengguna itu sudah dipakai akun lain.');
  }

  const initialPassword = randomInitialPassword();
  const hash = await hashPassword(initialPassword);
  const userId = await db.transaction(async (tx) => {
    const created = await tx.query<{ id: string }>(
      `INSERT INTO users
         (institution_id, unit_id, username, email, password_hash,
          display_name, role, must_change_password)
       VALUES ($1, NULL, $2, $3, $4, $5, 'guardian', TRUE)
       RETURNING id`,
      [institutionId, username, guardian.email, hash, guardian.full_name],
    );
    await tx.query(
      'UPDATE guardians SET user_id = $1, updated_at = now() WHERE id = $2',
      [created.rows[0].id, guardianId],
    );
    return created.rows[0].id;
  });
  await audit(db, user, 'create_guardian_account', 'guardian', guardianId, null,
    { userId, username });
  return {
    guardianId,
    userId,
    username,
    initialPassword,
    mustChangePassword: true,
    linkedExisting: false,
  };
}
