import { audit, requireRole, type CurrentUser } from './auth';
import type { Db } from './db';
import {
  assertUsableFile,
  canReadAssignmentLike,
  deleteFileIfUnreferenced,
  publicFile,
  storeUpload,
  validateUpload,
  type UploadedPart,
} from './files';
import { ApiError } from './http';
import {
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
  activeClassesOfStudents,
  assertCanModifyOwned,
  assertCanReadTargeted,
  assertCanWriteTeaching,
  assertStaffUnitVisible,
  classOrThrow,
  isAdmin,
  isReadOnlyStaff,
  linkedStudentIds,
  requireTeacherId,
  studentIdOf,
  subjectOrThrow,
  teacherIdOf,
  teacherTeachesClassSubject,
  unitOrThrow,
} from './scope';
import { notifyAssignment, safeNotify } from './notifications';
import {
  resolveSemesterFromUrl,
  timestampInSemesterSql,
} from './semester';

/*
 * Materi dan tugas.
 *
 * Materi: guru menulis untuk mapel/rombel yang diajar; class_id NULL berarti
 * semua rombel tingkat itu (grade_level) atau seluruh unit (keduanya NULL).
 * Siswa/orang tua membaca materi terbit rombelnya; kepala/waka read-only.
 *
 * Tugas: per rombel+mapel, lampiran opsional. Siswa mengumpulkan teks/file/
 * foto, boleh revisi; lewat tenggat ditandai terlambat dan hanya diterima
 * bila allow_late. Orang tua boleh membantu mengumpulkan atas nama anak MI
 * (ditandai submitted_by_role='guardian'). Nilai+umpan balik guru tersimpan
 * di submissions siap mengalir ke buku nilai.
 */

export interface UploadContext {
  dataDir: string;
  maxUploadBytes: number;
  /** Berkas dari multipart field "file", bila ada. */
  file: UploadedPart | null;
}

export function num(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function bool(value: unknown, fallback: boolean): boolean {
  if (value === undefined || value === null || value === '') return fallback;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    if (['true', '1', 'ya'].includes(value.toLowerCase())) return true;
    if (['false', '0', 'tidak'].includes(value.toLowerCase())) return false;
  }
  return Boolean(value);
}

export function validDateTime(value: unknown, field: string, label: string): string {
  const text = str(value);
  const parsed = new Date(text);
  if (!text || Number.isNaN(parsed.getTime())) {
    throw new ApiError(400, 'validation', `${label} harus tanggal-waktu ISO yang valid.`, {
      [field]: 'Tanggal-waktu tidak valid.',
    });
  }
  return parsed.toISOString();
}

/** Simpan berkas multipart (setelah guard lolos) atau pakai fileId JSON. */
async function resolveFileId(
  db: Db,
  user: CurrentUser,
  upload: UploadContext,
  body: Record<string, unknown>,
  scope: { institutionId: string | null; unitId: string | null },
  field = 'fileId',
): Promise<string | null> {
  if (upload.file) {
    const validated = validateUpload(upload.file, upload.maxUploadBytes);
    const stored = await storeUpload(db, user, upload.dataDir, validated, scope);
    return stored.id;
  }
  const fileId = nullableStr(body[field]);
  if (!fileId) return null;
  const file = await assertUsableFile(db, user, fileId);
  return file.id;
}

/* ================= Materi ================= */

const MATERIAL_SELECT = `
  m.id, m.institution_id AS "institutionId", m.unit_id AS "unitId",
  u.name AS "unitName", u.level AS "unitLevel",
  m.subject_id AS "subjectId", sub.name AS "subjectName", sub.code AS "subjectCode",
  sub.category AS "subjectCategory",
  m.class_id AS "classId", c.name AS "className", m.grade_level AS "gradeLevel",
  m.teacher_id AS "teacherId", t.full_name AS "teacherName",
  m.created_by AS "createdBy", m.title, m.description, m.kind, m.url, m.body,
  m.status, m.file_id AS "fileId",
  CASE WHEN f.id IS NULL THEN NULL ELSE json_build_object(
    'id', f.id, 'originalName', f.original_name, 'mimeType', f.mime_type,
    'sizeBytes', f.size_bytes, 'downloadUrl', '/api/files/' || f.id::text
  ) END AS file,
  m.created_at AS "createdAt", m.updated_at AS "updatedAt"`;
const MATERIAL_FROM = `
  FROM materials m
  JOIN units u ON u.id = m.unit_id
  JOIN subjects sub ON sub.id = m.subject_id
  LEFT JOIN classes c ON c.id = m.class_id
  LEFT JOIN teachers t ON t.id = m.teacher_id
  LEFT JOIN files f ON f.id = m.file_id`;

interface MaterialRow extends Record<string, unknown> {
  id: string;
  unitId: string;
  subjectId: string;
  classId: string | null;
  gradeLevel: number | null;
  teacherId: string | null;
  createdBy: string | null;
  status: string;
  fileId: string | null;
  kind: string;
}

async function materialOrThrow(db: Db, id: string): Promise<MaterialRow> {
  if (!isUuid(id)) throw new ApiError(404, 'not_found', 'Materi tidak ditemukan.');
  const result = await db.query(`SELECT ${MATERIAL_SELECT} ${MATERIAL_FROM} WHERE m.id = $1`, [
    id,
  ]);
  if (!result.rows[0]) throw new ApiError(404, 'not_found', 'Materi tidak ditemukan.');
  return result.rows[0] as MaterialRow;
}

function normalizeMaterial(row: MaterialRow): Record<string, unknown> {
  const file = row.file as Record<string, unknown> | null;
  return {
    ...row,
    file: file ? { ...file, sizeBytes: Number(file.sizeBytes) } : null,
  };
}

export async function listMaterials(db: Db, user: CurrentUser, url: URL) {
  requireRole(user, [
    'system_admin', 'madrasah_admin', 'principal', 'vice_curriculum',
    'teacher', 'student', 'guardian',
  ]);
  await institutionOrThrow(db, user);
  const semester = await resolveSemesterFromUrl(db, user, url);
  const params = pageParams(url);
  const where: string[] = [];
  const values: unknown[] = [];
  const push = (value: unknown) => {
    values.push(value);
    return `$${values.length}`;
  };

  if (isAdmin(user) || isReadOnlyStaff(user)) {
    const visible = await visibleUnitIds(db, user);
    if (visible !== null) {
      if (visible.length === 0) where.push('FALSE');
      else where.push(`m.unit_id = ANY(${push(visible)}::uuid[])`);
    }
  } else if (user.role === 'teacher') {
    const teacherId = await requireTeacherId(db, user);
    where.push(
      `(m.teacher_id = ${push(teacherId)} OR m.created_by = ${push(user.id)}
        OR (m.status = 'published' AND m.unit_id IN (
          SELECT unit_id FROM teacher_units WHERE teacher_id = ${push(teacherId)}
          UNION SELECT unit_id FROM classes WHERE homeroom_teacher_id = ${push(teacherId)}
          UNION SELECT c.unit_id FROM teaching_assignments ta
                JOIN classes c ON c.id = ta.class_id WHERE ta.teacher_id = ${push(teacherId)}
          UNION SELECT unit_id FROM schedule_slots WHERE teacher_id = ${push(teacherId)}
        )))`,
    );
  } else {
    const classes = await activeClassesOfStudents(
      db, await linkedStudentIds(db, user), semester?.academicYearId,
    );
    if (classes.length === 0) {
      where.push('FALSE');
    } else {
      const classIds = classes.map((row) => row.class_id);
      const unitGrades = classes.map((row) => `${row.unit_id}:${row.grade_level}`);
      const unitIds = [...new Set(classes.map((row) => row.unit_id))];
      where.push(`m.status = 'published'`);
      where.push(
        `((m.class_id IS NOT NULL AND m.class_id = ANY(${push(classIds)}::uuid[]))
          OR (m.class_id IS NULL AND m.grade_level IS NOT NULL
              AND (m.unit_id::text || ':' || m.grade_level::text) = ANY(${push(unitGrades)}::text[]))
          OR (m.class_id IS NULL AND m.grade_level IS NULL
              AND m.unit_id = ANY(${push(unitIds)}::uuid[])))`,
      );
    }
  }

  const search = str(url.searchParams.get('search'));
  if (search) {
    const slot = push(`%${search}%`);
    where.push(`(m.title ILIKE ${slot} OR m.description ILIKE ${slot})`);
  }
  for (const [param, column] of [
    ['unitId', 'm.unit_id'],
    ['subjectId', 'm.subject_id'],
    ['classId', 'm.class_id'],
  ] as const) {
    const value = url.searchParams.get(param);
    if (value) {
      if (!isUuid(value)) throw new ApiError(400, 'validation', `Filter ${param} tidak valid.`);
      where.push(`${column} = ${push(value)}`);
    }
  }
  const status = url.searchParams.get('status');
  if (status) {
    if (!['draft', 'published'].includes(status)) {
      throw new ApiError(400, 'validation', 'Status materi harus draft atau published.');
    }
    where.push(`m.status = ${push(status)}`);
  }
  const kind = url.searchParams.get('kind');
  if (kind) {
    if (!['file', 'link', 'text'].includes(kind)) {
      throw new ApiError(400, 'validation', 'Jenis materi harus file, link, atau text.');
    }
    where.push(`m.kind = ${push(kind)}`);
  }

  if (semester) {
    where.push(timestampInSemesterSql(
      'm.created_at', push(semester.startsOn), push(semester.endsOn),
    ));
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = await db.query<{ count: string }>(
    `SELECT count(*) FROM materials m ${whereSql}`,
    values,
  );
  const result = await db.query(
    `SELECT ${MATERIAL_SELECT} ${MATERIAL_FROM} ${whereSql}
     ORDER BY m.created_at DESC LIMIT ${push(params.pageSize)} OFFSET ${push(params.offset)}`,
    values,
  );
  return paged(
    (result.rows as MaterialRow[]).map(normalizeMaterial),
    Number(total.rows[0].count),
    params,
  );
}

export async function getMaterial(db: Db, user: CurrentUser, id: string) {
  requireRole(user, [
    'system_admin', 'madrasah_admin', 'principal', 'vice_curriculum',
    'teacher', 'student', 'guardian',
  ]);
  const material = await materialOrThrow(db, id);
  await assertCanReadTargeted(db, user, {
    unitId: material.unitId,
    classId: material.classId,
    gradeLevel: material.gradeLevel,
    subjectId: material.subjectId,
    teacherId: material.teacherId,
    createdBy: material.createdBy,
    status: material.status,
  });
  return normalizeMaterial(material);
}

interface MaterialPayload {
  unitId: string;
  subjectId: string;
  classId: string | null;
  gradeLevel: number | null;
  title: string;
  description: string | null;
  kind: string;
  url: string | null;
  body: string | null;
  status: string;
}

async function materialPayload(
  db: Db,
  body: Record<string, unknown>,
  existing?: MaterialRow,
): Promise<MaterialPayload> {
  const pick = (key: string) => (body[key] === undefined ? existing?.[key] : body[key]);
  const classId = nullableStr(pick('classId'));
  let unitId = nullableStr(pick('unitId'));
  let gradeLevel = num(pick('gradeLevel'));
  if (classId) {
    const klass = await classOrThrow(db, classId);
    if (unitId && unitId !== klass.unit_id) {
      throw new ApiError(400, 'validation', 'Rombel tidak berada di unit yang dipilih.');
    }
    unitId = klass.unit_id;
    // Rombel spesifik: tingkat mengikuti rombel, tidak perlu disimpan ganda.
    gradeLevel = null;
  }
  if (!unitId) {
    throw new ApiError(400, 'validation', 'Unit wajib dipilih.', { unitId: 'Wajib dipilih.' });
  }
  const unit = await unitOrThrow(db, unitId);
  const subjectId = requiredStr(pick('subjectId'), 'subjectId', 'Mata pelajaran');
  const subject = await subjectOrThrow(db, subjectId);
  if (!subject.levels.includes(unit.level)) {
    throw new ApiError(
      400,
      'validation',
      `Mata pelajaran ${subject.name} tidak dipakai di jenjang ${unit.level}.`,
    );
  }
  if (gradeLevel !== null && (!Number.isInteger(gradeLevel) || gradeLevel < 1 || gradeLevel > 12)) {
    throw new ApiError(400, 'validation', 'Tingkat harus antara 1 dan 12.');
  }
  const kind = requiredStr(pick('kind') ?? 'text', 'kind', 'Jenis materi');
  if (!['file', 'link', 'text'].includes(kind)) {
    throw new ApiError(400, 'validation', 'Jenis materi harus file, link, atau text.');
  }
  const url = nullableStr(pick('url'));
  if (kind === 'link') {
    if (!url || !/^https?:\/\//i.test(url)) {
      throw new ApiError(400, 'validation', 'Tautan materi harus diawali http:// atau https://.', {
        url: 'Tautan tidak valid.',
      });
    }
  }
  const textBody = nullableStr(pick('body'));
  if (kind === 'text' && !textBody) {
    throw new ApiError(400, 'validation', 'Isi materi teks wajib diisi.', {
      body: 'Wajib diisi.',
    });
  }
  const status = str(pick('status') ?? 'published');
  if (!['draft', 'published'].includes(status)) {
    throw new ApiError(400, 'validation', 'Status materi harus draft atau published.');
  }
  return {
    unitId,
    subjectId,
    classId,
    gradeLevel,
    title: requiredStr(pick('title'), 'title', 'Judul materi'),
    description: nullableStr(pick('description')),
    kind,
    url: kind === 'link' ? url : null,
    body: kind === 'text' ? textBody : nullableStr(pick('body')),
    status,
  };
}

export async function createMaterial(
  db: Db,
  user: CurrentUser,
  body: Record<string, unknown>,
  upload: UploadContext,
) {
  const institutionId = await institutionOrThrow(db, user);
  const payload = await materialPayload(db, body);
  const teacherId = await assertCanWriteTeaching(db, user, payload);
  let fileId: string | null = null;
  if (payload.kind === 'file' || upload.file || body.fileId) {
    fileId = await resolveFileId(db, user, upload, body, {
      institutionId,
      unitId: payload.unitId,
    });
  }
  if (payload.kind === 'file' && !fileId) {
    throw new ApiError(400, 'validation', 'Berkas materi wajib diunggah.', {
      file: 'Wajib diunggah.',
    });
  }
  try {
    const result = await db.query<{ id: string }>(
      `INSERT INTO materials (institution_id, unit_id, subject_id, class_id, grade_level,
                              teacher_id, created_by, title, description, kind, file_id,
                              url, body, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`,
      [
        institutionId, payload.unitId, payload.subjectId, payload.classId,
        payload.gradeLevel, teacherId, user.id, payload.title, payload.description,
        payload.kind, fileId, payload.url, payload.body, payload.status,
      ],
    );
    const created = await materialOrThrow(db, result.rows[0].id);
    await audit(db, user, 'create', 'material', created.id, null, normalizeMaterial(created), payload.unitId);
    return normalizeMaterial(created);
  } catch (error) {
    if (upload.file && fileId) await deleteFileIfUnreferenced(db, upload.dataDir, fileId);
    throw error;
  }
}

export async function updateMaterial(
  db: Db,
  user: CurrentUser,
  id: string,
  body: Record<string, unknown>,
  upload: UploadContext,
) {
  const existing = await materialOrThrow(db, id);
  await assertCanModifyOwned(
    db,
    user,
    { unitId: existing.unitId, teacherId: existing.teacherId, createdBy: existing.createdBy },
    'Materi',
  );
  const payload = await materialPayload(db, body, existing);
  // Pindah unit/mapel/rombel tetap harus dalam hak mengajar penulis.
  if (!isAdmin(user)) await assertCanWriteTeaching(db, user, payload);
  else await assertStaffUnitVisible(db, user, payload.unitId);

  let fileId = existing.fileId;
  if (upload.file || body.fileId !== undefined) {
    fileId = await resolveFileId(db, user, upload, body, {
      institutionId: existing.institutionId as string,
      unitId: payload.unitId,
    });
  }
  if (payload.kind === 'file' && !fileId) {
    throw new ApiError(400, 'validation', 'Berkas materi wajib diunggah.', {
      file: 'Wajib diunggah.',
    });
  }
  if (payload.kind !== 'file' && body.fileId === undefined && !upload.file) {
    // Ganti jenis menjauhi file: lepaskan berkas lama.
    fileId = null;
  }
  await db.query(
    `UPDATE materials SET unit_id=$1, subject_id=$2, class_id=$3, grade_level=$4,
            title=$5, description=$6, kind=$7, file_id=$8, url=$9, body=$10,
            status=$11, updated_at=now() WHERE id=$12`,
    [
      payload.unitId, payload.subjectId, payload.classId, payload.gradeLevel,
      payload.title, payload.description, payload.kind, fileId, payload.url,
      payload.body, payload.status, id,
    ],
  );
  if (existing.fileId && existing.fileId !== fileId) {
    await deleteFileIfUnreferenced(db, upload.dataDir, existing.fileId);
  }
  const updated = await materialOrThrow(db, id);
  await audit(db, user, 'update', 'material', id, normalizeMaterial(existing), normalizeMaterial(updated), payload.unitId);
  return normalizeMaterial(updated);
}

export async function deleteMaterial(
  db: Db,
  user: CurrentUser,
  id: string,
  upload: UploadContext,
) {
  const existing = await materialOrThrow(db, id);
  await assertCanModifyOwned(
    db,
    user,
    { unitId: existing.unitId, teacherId: existing.teacherId, createdBy: existing.createdBy },
    'Materi',
  );
  await db.query('DELETE FROM materials WHERE id = $1', [id]);
  await deleteFileIfUnreferenced(db, upload.dataDir, existing.fileId);
  await audit(db, user, 'delete', 'material', id, normalizeMaterial(existing), null, existing.unitId);
  return { ok: true };
}

/* ================= Tugas ================= */

const ASSIGNMENT_SELECT = `
  a.id, a.institution_id AS "institutionId", a.unit_id AS "unitId",
  u.name AS "unitName", u.level AS "unitLevel",
  a.subject_id AS "subjectId", sub.name AS "subjectName", sub.code AS "subjectCode",
  sub.category AS "subjectCategory",
  a.class_id AS "classId", c.name AS "className", c.grade_level AS "gradeLevel",
  a.teacher_id AS "teacherId", t.full_name AS "teacherName",
  a.created_by AS "createdBy", a.title, a.instructions,
  a.attachment_file_id AS "attachmentFileId",
  CASE WHEN f.id IS NULL THEN NULL ELSE json_build_object(
    'id', f.id, 'originalName', f.original_name, 'mimeType', f.mime_type,
    'sizeBytes', f.size_bytes, 'downloadUrl', '/api/files/' || f.id::text
  ) END AS attachment,
  a.due_at AS "dueAt", a.allow_late AS "allowLate",
  a.max_score AS "maxScore", a.status,
  a.created_at AS "createdAt", a.updated_at AS "updatedAt"`;
const ASSIGNMENT_FROM = `
  FROM assignments a
  JOIN units u ON u.id = a.unit_id
  JOIN subjects sub ON sub.id = a.subject_id
  JOIN classes c ON c.id = a.class_id
  LEFT JOIN teachers t ON t.id = a.teacher_id
  LEFT JOIN files f ON f.id = a.attachment_file_id`;

export interface AssignmentRow extends Record<string, unknown> {
  id: string;
  unitId: string;
  unitLevel: string;
  subjectId: string;
  classId: string;
  teacherId: string | null;
  createdBy: string | null;
  attachmentFileId: string | null;
  dueAt: string;
  allowLate: boolean;
  maxScore: string | number;
  status: string;
}

async function assignmentOrThrow(db: Db, id: string): Promise<AssignmentRow> {
  if (!isUuid(id)) throw new ApiError(404, 'not_found', 'Tugas tidak ditemukan.');
  const result = await db.query(
    `SELECT ${ASSIGNMENT_SELECT} ${ASSIGNMENT_FROM} WHERE a.id = $1`,
    [id],
  );
  if (!result.rows[0]) throw new ApiError(404, 'not_found', 'Tugas tidak ditemukan.');
  return result.rows[0] as AssignmentRow;
}

function normalizeAssignment(row: AssignmentRow): Record<string, unknown> {
  const attachment = row.attachment as Record<string, unknown> | null;
  return {
    ...row,
    maxScore: Number(row.maxScore),
    attachment: attachment
      ? { ...attachment, sizeBytes: Number(attachment.sizeBytes) }
      : null,
  };
}

async function assertCanReadAssignment(
  db: Db,
  user: CurrentUser,
  assignment: AssignmentRow,
): Promise<void> {
  const allowed = await canReadAssignmentLike(db, user, {
    unit_id: assignment.unitId,
    class_id: assignment.classId,
    subject_id: assignment.subjectId,
    teacher_id: assignment.teacherId,
    created_by: assignment.createdBy,
    status: assignment.status,
  });
  if (!allowed) {
    throw new ApiError(403, 'forbidden', 'Tugas ini di luar cakupan Anda.');
  }
}

/** Status pengumpulan seorang siswa untuk satu tugas. */
export type SubmissionStatus = 'not_submitted' | 'submitted' | 'late' | 'graded';

export function submissionStatus(row: {
  score: unknown;
  is_late?: unknown;
  isLate?: unknown;
} | null): SubmissionStatus {
  if (!row) return 'not_submitted';
  if (row.score !== null && row.score !== undefined) return 'graded';
  return row.is_late === true || row.isLate === true ? 'late' : 'submitted';
}

const SUBMISSION_SELECT = `
  s.id, s.assignment_id AS "assignmentId", s.student_id AS "studentId",
  st.full_name AS "studentName", st.nisn, st.nis,
  s.submitted_by AS "submittedBy", s.submitted_by_role AS "submittedByRole",
  s.text, s.file_id AS "fileId",
  CASE WHEN f.id IS NULL THEN NULL ELSE json_build_object(
    'id', f.id, 'originalName', f.original_name, 'mimeType', f.mime_type,
    'sizeBytes', f.size_bytes, 'downloadUrl', '/api/files/' || f.id::text
  ) END AS file,
  s.submitted_at AS "submittedAt", s.is_late AS "isLate",
  s.score, s.feedback, s.graded_by AS "gradedBy", s.graded_at AS "gradedAt",
  s.created_at AS "createdAt", s.updated_at AS "updatedAt"`;
const SUBMISSION_FROM = `
  FROM submissions s
  JOIN students st ON st.id = s.student_id
  LEFT JOIN files f ON f.id = s.file_id`;

function normalizeSubmission(row: Record<string, unknown>): Record<string, unknown> {
  const file = row.file as Record<string, unknown> | null;
  return {
    ...row,
    score: row.score === null || row.score === undefined ? null : Number(row.score),
    file: file ? { ...file, sizeBytes: Number(file.sizeBytes) } : null,
    status: submissionStatus(row as { score: unknown; isLate: unknown }),
  };
}

/** Pengumpulan milik siswa-siswa terhubung (untuk daftar tugas siswa/ortu). */
async function mySubmissionsFor(
  db: Db,
  assignmentIds: string[],
  studentIds: string[],
): Promise<Map<string, Record<string, unknown>>> {
  const map = new Map<string, Record<string, unknown>>();
  if (assignmentIds.length === 0 || studentIds.length === 0) return map;
  const result = await db.query(
    `SELECT ${SUBMISSION_SELECT} ${SUBMISSION_FROM}
     WHERE s.assignment_id = ANY($1::uuid[]) AND s.student_id = ANY($2::uuid[])`,
    [assignmentIds, studentIds],
  );
  for (const row of result.rows as Array<Record<string, unknown>>) {
    map.set(`${row.assignmentId}:${row.studentId}`, normalizeSubmission(row));
  }
  return map;
}

export async function listAssignments(db: Db, user: CurrentUser, url: URL) {
  requireRole(user, [
    'system_admin', 'madrasah_admin', 'principal', 'vice_curriculum',
    'teacher', 'student', 'guardian',
  ]);
  await institutionOrThrow(db, user);
  const semester = await resolveSemesterFromUrl(db, user, url);
  const params = pageParams(url);
  const where: string[] = [];
  const values: unknown[] = [];
  const push = (value: unknown) => {
    values.push(value);
    return `$${values.length}`;
  };

  let linkedIds: string[] = [];
  if (isAdmin(user) || isReadOnlyStaff(user)) {
    const visible = await visibleUnitIds(db, user);
    if (visible !== null) {
      if (visible.length === 0) where.push('FALSE');
      else where.push(`a.unit_id = ANY(${push(visible)}::uuid[])`);
    }
  } else if (user.role === 'teacher') {
    const teacherId = await requireTeacherId(db, user);
    where.push(
      `(a.teacher_id = ${push(teacherId)} OR a.created_by = ${push(user.id)}
        OR EXISTS (SELECT 1 FROM teaching_assignments ta
                   WHERE ta.class_id = a.class_id AND ta.subject_id = a.subject_id
                     AND ta.teacher_id = ${push(teacherId)})
        OR EXISTS (SELECT 1 FROM classes c
                   WHERE c.id = a.class_id AND c.homeroom_teacher_id = ${push(teacherId)}))`,
    );
  } else {
    linkedIds = await linkedStudentIds(db, user);
    const classes = await activeClassesOfStudents(db, linkedIds, semester?.academicYearId);
    if (classes.length === 0) where.push('FALSE');
    else {
      where.push(`a.status = 'published'`);
      where.push(
        `a.class_id = ANY(${push(classes.map((row) => row.class_id))}::uuid[])`,
      );
    }
  }

  const search = str(url.searchParams.get('search'));
  if (search) where.push(`a.title ILIKE ${push(`%${search}%`)}`);
  for (const [param, column] of [
    ['unitId', 'a.unit_id'],
    ['subjectId', 'a.subject_id'],
    ['classId', 'a.class_id'],
  ] as const) {
    const value = url.searchParams.get(param);
    if (value) {
      if (!isUuid(value)) throw new ApiError(400, 'validation', `Filter ${param} tidak valid.`);
      where.push(`${column} = ${push(value)}`);
    }
  }
  const status = url.searchParams.get('status');
  if (status) {
    if (!['draft', 'published'].includes(status)) {
      throw new ApiError(400, 'validation', 'Status tugas harus draft atau published.');
    }
    where.push(`a.status = ${push(status)}`);
  }

  if (semester) {
    // Tenggat tugas menentukan semesternya; due_at selalu terisi di skema,
    // COALESCE menjaga baris lama bila suatu saat boleh kosong.
    where.push(timestampInSemesterSql(
      'COALESCE(a.due_at, a.created_at)',
      push(semester.startsOn), push(semester.endsOn),
    ));
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = await db.query<{ count: string }>(
    `SELECT count(*) FROM assignments a ${whereSql}`,
    values,
  );
  const result = await db.query(
    `SELECT ${ASSIGNMENT_SELECT} ${ASSIGNMENT_FROM} ${whereSql}
     ORDER BY a.due_at ASC, a.created_at DESC
     LIMIT ${push(params.pageSize)} OFFSET ${push(params.offset)}`,
    values,
  );
  const rows = (result.rows as AssignmentRow[]).map(normalizeAssignment);

  // Siswa/orang tua: sertakan status + nilai pengumpulannya sendiri/anaknya.
  if (user.role === 'student' || user.role === 'guardian') {
    const submissions = await mySubmissionsFor(
      db,
      rows.map((row) => row.id as string),
      linkedIds,
    );
    for (const row of rows) {
      const mine = linkedIds
        .map((studentId) => submissions.get(`${row.id}:${studentId}`))
        .filter(Boolean);
      row.mySubmissions = mine;
      row.mySubmission = mine[0] ?? null;
      row.myStatus = mine[0]
        ? (mine[0] as Record<string, unknown>).status
        : 'not_submitted';
    }
  }
  // Guru/admin: ringkasan jumlah pengumpulan.
  if (user.role === 'teacher' || isAdmin(user) || isReadOnlyStaff(user)) {
    if (rows.length > 0) {
      const counts = await db.query<{
        assignment_id: string;
        submitted: string;
        graded: string;
        students: string;
      }>(
        `SELECT a.id AS assignment_id,
                count(DISTINCT s.id) AS submitted,
                count(DISTINCT s.id) FILTER (WHERE s.score IS NOT NULL) AS graded,
                count(DISTINCT cs.student_id) AS students
         FROM assignments a
         LEFT JOIN submissions s ON s.assignment_id = a.id
         LEFT JOIN class_students cs ON cs.class_id = a.class_id AND cs.status = 'active'
         WHERE a.id = ANY($1::uuid[]) GROUP BY a.id`,
        [rows.map((row) => row.id)],
      );
      const byId = new Map(counts.rows.map((row) => [row.assignment_id, row]));
      for (const row of rows) {
        const count = byId.get(row.id as string);
        row.submissionSummary = {
          submitted: Number(count?.submitted ?? 0),
          graded: Number(count?.graded ?? 0),
          students: Number(count?.students ?? 0),
        };
      }
    }
  }
  return paged(rows, Number(total.rows[0].count), params);
}

export async function getAssignment(db: Db, user: CurrentUser, id: string, url: URL) {
  requireRole(user, [
    'system_admin', 'madrasah_admin', 'principal', 'vice_curriculum',
    'teacher', 'student', 'guardian',
  ]);
  const assignment = await assignmentOrThrow(db, id);
  await assertCanReadAssignment(db, user, assignment);
  const result = normalizeAssignment(assignment);
  if (user.role === 'student' || user.role === 'guardian') {
    const linkedIds = await linkedStudentIds(db, user);
    const submissions = await mySubmissionsFor(db, [id], linkedIds);
    const mine = linkedIds
      .map((studentId) => submissions.get(`${id}:${studentId}`))
      .filter(Boolean);
    result.mySubmissions = mine;
    result.mySubmission = mine[0] ?? null;
    result.myStatus = mine[0]
      ? (mine[0] as Record<string, unknown>).status
      : 'not_submitted';
    void url;
  }
  return result;
}

interface AssignmentPayload {
  subjectId: string;
  title: string;
  instructions: string | null;
  dueAt: string;
  allowLate: boolean;
  maxScore: number;
  status: string;
}

function assignmentPayload(
  body: Record<string, unknown>,
  existing?: AssignmentRow,
): AssignmentPayload {
  const pick = (key: string) => (body[key] === undefined ? existing?.[key] : body[key]);
  const maxScore = num(pick('maxScore') ?? 100);
  if (maxScore === null || maxScore <= 0 || maxScore > 10000) {
    throw new ApiError(400, 'validation', 'Nilai maksimal harus lebih dari 0.', {
      maxScore: 'Harus lebih dari 0.',
    });
  }
  const status = str(pick('status') ?? 'published');
  if (!['draft', 'published'].includes(status)) {
    throw new ApiError(400, 'validation', 'Status tugas harus draft atau published.');
  }
  return {
    subjectId: requiredStr(pick('subjectId'), 'subjectId', 'Mata pelajaran'),
    title: requiredStr(pick('title'), 'title', 'Judul tugas'),
    instructions: nullableStr(pick('instructions')),
    dueAt: validDateTime(pick('dueAt'), 'dueAt', 'Tenggat tugas'),
    allowLate: bool(pick('allowLate'), true),
    maxScore,
    status,
  };
}

export async function createAssignment(
  db: Db,
  user: CurrentUser,
  body: Record<string, unknown>,
  upload: UploadContext,
) {
  const institutionId = await institutionOrThrow(db, user);
  const payload = assignmentPayload(body);
  const subject = await subjectOrThrow(db, payload.subjectId);

  // Satu rombel (classId) atau beberapa sekaligus (classIds): satu baris
  // tugas per rombel agar pengumpulan/nilai tiap rombel terpisah rapi.
  const classIdsRaw = Array.isArray(body.classIds)
    ? body.classIds.map((value) => str(value)).filter(Boolean)
    : [];
  const single = nullableStr(body.classId);
  const classIds = [...new Set(classIdsRaw.length ? classIdsRaw : single ? [single] : [])];
  if (classIds.length === 0) {
    throw new ApiError(400, 'validation', 'Rombel wajib dipilih.', {
      classId: 'Wajib dipilih.',
    });
  }
  const classes = [];
  for (const classId of classIds) {
    const klass = await classOrThrow(db, classId);
    if (!subject.levels.includes(klass.unit_level)) {
      throw new ApiError(
        400,
        'validation',
        `Mata pelajaran ${subject.name} tidak dipakai di jenjang ${klass.unit_level}.`,
      );
    }
    classes.push(klass);
  }
  let teacherId: string | null = null;
  for (const klass of classes) {
    teacherId = await assertCanWriteTeaching(db, user, {
      unitId: klass.unit_id,
      subjectId: payload.subjectId,
      classId: klass.id,
    });
  }

  let attachmentFileId: string | null = null;
  if (upload.file || body.attachmentFileId || body.fileId) {
    attachmentFileId = await resolveFileId(
      db,
      user,
      upload,
      { fileId: body.attachmentFileId ?? body.fileId },
      { institutionId, unitId: classes[0].unit_id },
    );
  }
  const created: Record<string, unknown>[] = [];
  try {
    for (const klass of classes) {
      const result = await db.query<{ id: string }>(
        `INSERT INTO assignments (institution_id, unit_id, subject_id, class_id,
                                  teacher_id, created_by, title, instructions,
                                  attachment_file_id, due_at, allow_late, max_score, status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
        [
          institutionId, klass.unit_id, payload.subjectId, klass.id, teacherId, user.id,
          payload.title, payload.instructions, attachmentFileId, payload.dueAt,
          payload.allowLate, payload.maxScore, payload.status,
        ],
      );
      const row = normalizeAssignment(await assignmentOrThrow(db, result.rows[0].id));
      await audit(db, user, 'create', 'assignment', row.id as string, null, row, klass.unit_id);
      created.push(row);
    }
  } catch (error) {
    if (upload.file && attachmentFileId && created.length === 0) {
      await deleteFileIfUnreferenced(db, upload.dataDir, attachmentFileId);
    }
    throw error;
  }
  if (payload.status === 'published') {
    for (let index = 0; index < created.length; index += 1) {
      const klass = classes[index];
      await safeNotify('tugas baru', () => notifyAssignment(db, {
        institutionId,
        assignmentId: String(created[index].id),
        classId: klass.id,
        className: klass.name,
        subjectName: subject.name,
        title: payload.title,
        dueAt: payload.dueAt,
      }));
    }
  }
  return classIds.length === 1 ? created[0] : { data: created };
}

export async function updateAssignment(
  db: Db,
  user: CurrentUser,
  id: string,
  body: Record<string, unknown>,
  upload: UploadContext,
) {
  const existing = await assignmentOrThrow(db, id);
  await assertCanModifyOwned(
    db,
    user,
    { unitId: existing.unitId, teacherId: existing.teacherId, createdBy: existing.createdBy },
    'Tugas',
  );
  const payload = assignmentPayload(body, existing);
  const subject = await subjectOrThrow(db, payload.subjectId);
  if (!subject.levels.includes(existing.unitLevel)) {
    throw new ApiError(
      400,
      'validation',
      `Mata pelajaran ${subject.name} tidak dipakai di jenjang ${existing.unitLevel}.`,
    );
  }
  if (!isAdmin(user)) {
    await assertCanWriteTeaching(db, user, {
      unitId: existing.unitId,
      subjectId: payload.subjectId,
      classId: existing.classId,
    });
  }
  let attachmentFileId = existing.attachmentFileId;
  if (upload.file || body.attachmentFileId !== undefined || body.fileId !== undefined) {
    attachmentFileId = await resolveFileId(
      db,
      user,
      upload,
      { fileId: body.attachmentFileId ?? body.fileId },
      { institutionId: existing.institutionId as string, unitId: existing.unitId },
    );
  }
  await db.query(
    `UPDATE assignments SET subject_id=$1, title=$2, instructions=$3,
            attachment_file_id=$4, due_at=$5, allow_late=$6, max_score=$7,
            status=$8, updated_at=now() WHERE id=$9`,
    [
      payload.subjectId, payload.title, payload.instructions, attachmentFileId,
      payload.dueAt, payload.allowLate, payload.maxScore, payload.status, id,
    ],
  );
  if (existing.attachmentFileId && existing.attachmentFileId !== attachmentFileId) {
    await deleteFileIfUnreferenced(db, upload.dataDir, existing.attachmentFileId);
  }
  const updated = normalizeAssignment(await assignmentOrThrow(db, id));
  await audit(db, user, 'update', 'assignment', id, normalizeAssignment(existing), updated, existing.unitId);
  if (existing.status !== 'published' && payload.status === 'published') {
    await safeNotify('tugas baru', () => notifyAssignment(db, {
      institutionId: String(existing.institutionId),
      assignmentId: id,
      classId: existing.classId,
      className: String(existing.className ?? ''),
      subjectName: subject.name,
      title: payload.title,
      dueAt: payload.dueAt,
    }));
  }
  return updated;
}

export async function deleteAssignment(
  db: Db,
  user: CurrentUser,
  id: string,
  upload: UploadContext,
) {
  const existing = await assignmentOrThrow(db, id);
  await assertCanModifyOwned(
    db,
    user,
    { unitId: existing.unitId, teacherId: existing.teacherId, createdBy: existing.createdBy },
    'Tugas',
  );
  const submissionFiles = await db.query<{ file_id: string }>(
    'SELECT file_id FROM submissions WHERE assignment_id = $1 AND file_id IS NOT NULL',
    [id],
  );
  await db.query('DELETE FROM assignments WHERE id = $1', [id]);
  await deleteFileIfUnreferenced(db, upload.dataDir, existing.attachmentFileId);
  for (const row of submissionFiles.rows) {
    await deleteFileIfUnreferenced(db, upload.dataDir, row.file_id);
  }
  await audit(db, user, 'delete', 'assignment', id, normalizeAssignment(existing), null, existing.unitId);
  return { ok: true };
}

/* ---------- Pengumpulan & penilaian tugas ---------- */

export async function submitAssignment(
  db: Db,
  user: CurrentUser,
  assignmentId: string,
  body: Record<string, unknown>,
  upload: UploadContext,
) {
  requireRole(user, ['student', 'guardian']);
  const assignment = await assignmentOrThrow(db, assignmentId);
  if (assignment.status !== 'published') {
    throw new ApiError(403, 'forbidden', 'Tugas ini belum diterbitkan.');
  }

  let studentId: string;
  let submittedByRole: 'student' | 'guardian';
  if (user.role === 'student') {
    const own = await studentIdOf(db, user);
    if (!own) throw new ApiError(403, 'forbidden', 'Akun siswa belum terhubung ke data siswa.');
    studentId = own;
    submittedByRole = 'student';
  } else {
    // Orang tua hanya membantu anak MI (blueprint 5.5); MTs/MA mandiri.
    if (assignment.unitLevel !== 'MI') {
      throw new ApiError(
        403,
        'forbidden',
        'Pengumpulan dibantu orang tua hanya untuk jenjang MI.',
      );
    }
    const requested = nullableStr(body.studentId);
    const children = await linkedStudentIds(db, user);
    if (requested && !children.includes(requested)) {
      throw new ApiError(403, 'forbidden', 'Siswa ini bukan anak Anda.');
    }
    if (!requested && children.length !== 1) {
      throw new ApiError(400, 'validation', 'Pilih anak yang tugasnya dikumpulkan.', {
        studentId: 'Wajib dipilih.',
      });
    }
    studentId = requested ?? children[0];
    submittedByRole = 'guardian';
  }

  const classes = await activeClassesOfStudents(db, [studentId]);
  if (!classes.some((row) => row.class_id === assignment.classId)) {
    throw new ApiError(403, 'forbidden', 'Tugas ini bukan untuk rombel siswa tersebut.');
  }

  const now = new Date();
  const dueAt = new Date(assignment.dueAt);
  const isLate = now.getTime() > dueAt.getTime();
  if (isLate && !assignment.allowLate) {
    throw new ApiError(
      409,
      'deadline_passed',
      'Tenggat tugas sudah lewat dan pengumpulan terlambat tidak diterima.',
    );
  }

  const text = nullableStr(body.text);
  let fileId: string | null = null;
  if (upload.file || body.fileId) {
    fileId = await resolveFileId(db, user, upload, body, {
      institutionId: assignment.institutionId as string,
      unitId: assignment.unitId,
    });
  }
  if (!text && !fileId) {
    throw new ApiError(400, 'validation', 'Isi pengumpulan (teks atau berkas/foto) wajib ada.');
  }

  const previous = await db.query<{ file_id: string | null }>(
    'SELECT file_id FROM submissions WHERE assignment_id = $1 AND student_id = $2',
    [assignmentId, studentId],
  );
  // Revisi mengganti isi dan mengosongkan nilai lama agar dinilai ulang.
  const result = await db.query(
    `INSERT INTO submissions (assignment_id, student_id, submitted_by, submitted_by_role,
                              text, file_id, submitted_at, is_late)
     VALUES ($1,$2,$3,$4,$5,$6,now(),$7)
     ON CONFLICT (assignment_id, student_id) DO UPDATE SET
       submitted_by = EXCLUDED.submitted_by,
       submitted_by_role = EXCLUDED.submitted_by_role,
       text = EXCLUDED.text, file_id = EXCLUDED.file_id,
       submitted_at = now(), is_late = EXCLUDED.is_late,
       score = NULL, feedback = NULL, graded_by = NULL, graded_at = NULL,
       updated_at = now()
     RETURNING id`,
    [assignmentId, studentId, user.id, submittedByRole, text, fileId, isLate],
  );
  const oldFileId = previous.rows[0]?.file_id ?? null;
  if (oldFileId && oldFileId !== fileId) {
    await deleteFileIfUnreferenced(db, upload.dataDir, oldFileId);
  }
  const saved = await db.query(
    `SELECT ${SUBMISSION_SELECT} ${SUBMISSION_FROM} WHERE s.id = $1`,
    [result.rows[0].id],
  );
  const submission = normalizeSubmission(saved.rows[0] as Record<string, unknown>);
  await audit(
    db, user, previous.rows.length ? 'resubmit' : 'submit', 'submission',
    submission.id as string, null,
    { assignmentId, studentId, isLate, submittedByRole },
    assignment.unitId,
  );
  return submission;
}

/** Daftar pengumpulan satu tugas: semua siswa rombel + statusnya. */
export async function listSubmissions(db: Db, user: CurrentUser, assignmentId: string) {
  requireRole(user, [
    'system_admin', 'madrasah_admin', 'principal', 'vice_curriculum', 'teacher',
  ]);
  const assignment = await assignmentOrThrow(db, assignmentId);
  await assertCanReadAssignment(db, user, assignment);
  const roster = await db.query<{
    student_id: string;
    full_name: string;
    nisn: string | null;
    nis: string | null;
  }>(
    `SELECT st.id AS student_id, st.full_name, st.nisn, st.nis
     FROM class_students cs JOIN students st ON st.id = cs.student_id
     WHERE cs.class_id = $1 AND cs.status = 'active' AND st.status = 'active'
     ORDER BY st.full_name`,
    [assignment.classId],
  );
  const submissions = await db.query(
    `SELECT ${SUBMISSION_SELECT} ${SUBMISSION_FROM} WHERE s.assignment_id = $1`,
    [assignmentId],
  );
  const byStudent = new Map(
    (submissions.rows as Array<Record<string, unknown>>).map((row) => [
      row.studentId as string,
      normalizeSubmission(row),
    ]),
  );
  const data = roster.rows.map((student) => {
    const submission = byStudent.get(student.student_id) ?? null;
    return {
      studentId: student.student_id,
      studentName: student.full_name,
      nisn: student.nisn,
      nis: student.nis,
      status: submission ? submission.status : 'not_submitted',
      submission,
    };
  });
  return {
    assignment: normalizeAssignment(assignment),
    data,
    summary: {
      students: data.length,
      submitted: data.filter((row) => row.status !== 'not_submitted').length,
      late: data.filter((row) => row.status === 'late').length,
      graded: data.filter((row) => row.status === 'graded').length,
      notSubmitted: data.filter((row) => row.status === 'not_submitted').length,
    },
  };
}

async function assertCanGrade(db: Db, user: CurrentUser, assignment: AssignmentRow) {
  if (isAdmin(user)) {
    await assertStaffUnitVisible(db, user, assignment.unitId);
    return;
  }
  if (user.role === 'teacher') {
    const teacherId = await requireTeacherId(db, user);
    if (assignment.createdBy === user.id || assignment.teacherId === teacherId) return;
    if (
      await teacherTeachesClassSubject(db, teacherId, assignment.classId, assignment.subjectId)
    ) {
      return;
    }
    throw new ApiError(403, 'forbidden', 'Tugas ini bukan tugas kelas/mapel Anda.');
  }
  throw new ApiError(
    403,
    'forbidden',
    user.role === 'principal' || user.role === 'vice_curriculum'
      ? 'Peran Anda hanya bisa melihat (read-only).'
      : 'Peran Anda tidak diizinkan memberi nilai.',
  );
}

function validScore(value: unknown, maxScore: number): number {
  const score = num(value);
  if (score === null || score < 0 || score > maxScore) {
    throw new ApiError(400, 'validation', `Nilai harus antara 0 dan ${maxScore}.`, {
      score: `Antara 0 dan ${maxScore}.`,
    });
  }
  return Math.round(score * 100) / 100;
}

export async function gradeSubmission(
  db: Db,
  user: CurrentUser,
  assignmentId: string,
  submissionId: string,
  body: Record<string, unknown>,
) {
  const assignment = await assignmentOrThrow(db, assignmentId);
  await assertCanGrade(db, user, assignment);
  if (!isUuid(submissionId)) {
    throw new ApiError(404, 'not_found', 'Pengumpulan tidak ditemukan.');
  }
  const score = validScore(body.score, Number(assignment.maxScore));
  const feedback = nullableStr(body.feedback);
  const before = await db.query(
    `SELECT ${SUBMISSION_SELECT} ${SUBMISSION_FROM}
     WHERE s.id = $1 AND s.assignment_id = $2`,
    [submissionId, assignmentId],
  );
  if (!before.rows[0]) throw new ApiError(404, 'not_found', 'Pengumpulan tidak ditemukan.');
  await db.query(
    `UPDATE submissions SET score = $1, feedback = $2, graded_by = $3,
            graded_at = now(), updated_at = now() WHERE id = $4`,
    [score, feedback, user.id, submissionId],
  );
  const after = await db.query(
    `SELECT ${SUBMISSION_SELECT} ${SUBMISSION_FROM} WHERE s.id = $1`,
    [submissionId],
  );
  const graded = normalizeSubmission(after.rows[0] as Record<string, unknown>);
  await audit(
    db, user, 'grade', 'submission', submissionId,
    normalizeSubmission(before.rows[0] as Record<string, unknown>), graded,
    assignment.unitId,
  );
  return graded;
}

export async function gradeSubmissionsBulk(
  db: Db,
  user: CurrentUser,
  assignmentId: string,
  body: Record<string, unknown>,
) {
  const assignment = await assignmentOrThrow(db, assignmentId);
  await assertCanGrade(db, user, assignment);
  const items = Array.isArray(body.items) ? body.items : null;
  if (!items || items.length === 0) {
    throw new ApiError(400, 'validation', 'Daftar nilai (items) wajib diisi.');
  }
  if (items.length > 200) {
    throw new ApiError(400, 'validation', 'Maksimal 200 nilai per pengiriman.');
  }
  const results: Record<string, unknown>[] = [];
  const errors: Array<{ submissionId: string; message: string }> = [];
  for (const item of items as Array<Record<string, unknown>>) {
    const submissionId = str(item?.submissionId);
    try {
      results.push(await gradeSubmission(db, user, assignmentId, submissionId, item));
    } catch (error) {
      errors.push({
        submissionId,
        message: error instanceof Error ? error.message : 'Gagal menilai.',
      });
    }
  }
  return { data: results, errors, graded: results.length };
}

export { publicFile };
