import type { CurrentUser } from './auth';
import { parseCsv, toCsv } from './csv';
import type { Db } from './db';
import { readExcelRows, writeExcelSheets, type ExcelCell } from './excel';
import { ApiError } from './http';
import { isUuid, nullableStr, str } from './master';
import {
  assertStaffUnitVisible,
  classOrThrow,
  isAdmin,
  isReadOnlyStaff,
  linkedStudentIds,
  requireTeacherId,
  subjectOrThrow,
  teacherIdOf,
  type ClassRow,
  type SubjectRow,
} from './scope';
import { notifyGradePublished, safeNotify } from './notifications';
import { resolveSemester } from './semester';

/*
 * Buku nilai per rombel + mata pelajaran + semester.
 *
 * Aturan pokok (blueprint bagian 4 dan 5.7):
 * - Admin: semua dalam cakupan unitnya. Kepala/waka: read-only unitnya.
 * - Guru: menulis hanya mapel/rombel yang diajar (teaching_assignments atau
 *   slot jadwal). Wali kelas membaca semua mapel rombelnya; wali kelas MI
 *   (guru kelas) menulis semua mapel rombelnya.
 * - Siswa hanya dirinya, orang tua hanya anaknya, dan keduanya hanya
 *   membaca SNAPSHOT nilai akhir yang sudah diterbitkan. Komponen draf dan
 *   nilai akhir draf tidak pernah bocor ke siswa/orang tua.
 * - Bendahara: tidak ada akses buku nilai.
 *
 * Hitungan nilai akhir (live): komponen berstatus 'published' saja yang
 * dihitung (draf = belum dihitung). Tiap nilai dinormalisasi
 * score/max_score*100, lalu rata-rata berbobot weight. Nilai kosong:
 * empty_policy 'ignore' (bawaan) mengabaikannya dari pembagi dan menandai
 * incomplete; 'zero' menghitungnya 0. Hasil dibulatkan sesuai rounding
 * ('integer' bawaan, 'one_decimal', 'none' = dua desimal).
 *
 * Snapshot final_grades dibuat/diperbarui saat publish, lock, remedial,
 * dan pengisian deskripsi. Remedial: final_after_remedial =
 * max(final, min(remedial, KKTP)) — tidak menurunkan nilai, hasil akhir
 * paling tinggi KKTP. Predikat dari nilai efektif (setelah remedial bila
 * ada): A >= 90, B >= 80, C >= 70, D >= 60, E < 60.
 */

export const GRADE_KINDS = [
  'formatif', 'sumatif', 'sumatif_tp', 'sas', 'tugas', 'pts', 'pas',
  'praktik', 'proyek', 'lainnya',
] as const;
export const GRADE_KIND_LABELS: Record<string, string> = {
  formatif: 'Formatif', sumatif: 'Sumatif',
  sumatif_tp: 'Sumatif per TP', sas: 'SAS (Sumatif Akhir Semester)',
  tugas: 'Tugas', pts: 'PTS', pas: 'PAS', praktik: 'Praktik',
  proyek: 'Proyek', lainnya: 'Lainnya',
};
export const ROUNDING_MODES = ['none', 'one_decimal', 'integer'] as const;
export const EMPTY_POLICIES = ['ignore', 'zero'] as const;

export function parseNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string') {
    const text = value.trim().replace(/\s+/g, '').replace(',', '.');
    if (!text) return null;
    const parsed = Number(text);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function roundScore(value: number, rounding: string): number {
  if (rounding === 'integer') return Math.round(value);
  if (rounding === 'one_decimal') return Math.round(value * 10) / 10;
  return Math.round(value * 100) / 100;
}

export function predicateOf(score: number | null): string | null {
  if (score === null) return null;
  if (score >= 90) return 'A';
  if (score >= 80) return 'B';
  if (score >= 70) return 'C';
  if (score >= 60) return 'D';
  return 'E';
}

/** Aturan remedial tunggal di seluruh aplikasi. Lihat kepala berkas. */
export function finalAfterRemedial(
  finalScore: number | null,
  remedialScore: number | null,
  kktp: number,
  rounding: string,
): number | null {
  if (remedialScore === null) return finalScore;
  const capped = Math.min(remedialScore, kktp);
  return roundScore(Math.max(finalScore ?? 0, capped), rounding);
}

export interface GradeScope {
  classRow: ClassRow;
  subject: SubjectRow;
  semesterId: string;
  unitId: string;
  institutionId: string;
  teacherId: string | null;
  isHomeroom: boolean;
  canWrite: boolean;
}

async function resolveSemesterId(
  db: Db,
  classRow: ClassRow,
  semesterIdInput: unknown,
): Promise<string> {
  const semesterId = nullableStr(semesterIdInput);
  if (semesterId) {
    if (!isUuid(semesterId)) {
      throw new ApiError(404, 'not_found', 'Semester tidak ditemukan.');
    }
    const result = await db.query(
      'SELECT id FROM semesters WHERE id = $1 AND academic_year_id = $2',
      [semesterId, classRow.academic_year_id],
    );
    if (!result.rows[0]) {
      throw new ApiError(
        400, 'validation',
        'Semester itu bukan semester tahun ajaran rombel ini.',
        { semesterId: 'Semester tidak cocok dengan tahun ajaran rombel.' },
      );
    }
    return semesterId;
  }
  const active = await db.query<{ id: string }>(
    'SELECT id FROM semesters WHERE academic_year_id = $1 AND is_active LIMIT 1',
    [classRow.academic_year_id],
  );
  if (!active.rows[0]) {
    throw new ApiError(
      409, 'setup_required',
      'Semester aktif belum diatur untuk tahun ajaran rombel ini. Atur semester aktif atau kirim semesterId.',
    );
  }
  return active.rows[0].id;
}

/** Guru mengajar mapel ini di rombel ini lewat penugasan/slot (tanpa wali). */
async function teacherStrictlyTeaches(
  db: Db,
  teacherId: string,
  classId: string,
  subjectId: string,
): Promise<boolean> {
  const result = await db.query(
    `SELECT 1 FROM teaching_assignments
      WHERE class_id = $1 AND subject_id = $3 AND teacher_id = $2
     UNION
     SELECT 1 FROM schedule_slots
      WHERE class_id = $1 AND subject_id = $3 AND teacher_id = $2`,
    [classId, teacherId, subjectId],
  );
  return result.rows.length > 0;
}

/**
 * Guard buku nilai satu rombel+mapel. mode 'write' menolak peran read-only
 * (kepala/waka, wali kelas MTs/MA untuk mapel yang tidak diajar).
 */
export async function resolveGradeScope(
  db: Db,
  user: CurrentUser,
  classId: string,
  subjectId: string,
  semesterIdInput: unknown,
  mode: 'read' | 'write',
): Promise<GradeScope> {
  if (user.role === 'treasurer') {
    throw new ApiError(403, 'forbidden', 'Bendahara tidak memiliki akses buku nilai.');
  }
  if (user.role === 'student' || user.role === 'guardian') {
    throw new ApiError(
      403, 'forbidden',
      'Siswa dan orang tua melihat nilai lewat rekap nilai terbit, bukan buku nilai kelas.',
    );
  }
  const classRow = await classOrThrow(db, classId);
  const subject = await subjectOrThrow(db, subjectId);
  const unit = await db.query<{ institution_id: string }>(
    'SELECT institution_id FROM units WHERE id = $1',
    [classRow.unit_id],
  );
  const institutionId = unit.rows[0]?.institution_id ?? '';
  if (subject.institution_id !== institutionId) {
    throw new ApiError(400, 'validation', 'Mata pelajaran itu bukan milik lembaga unit ini.');
  }
  if (!subject.levels.includes(classRow.unit_level)) {
    throw new ApiError(
      400, 'validation',
      `Mata pelajaran ${subject.name} tidak dipakai di jenjang ${classRow.unit_level}.`,
    );
  }
  const semesterId = await resolveSemesterId(db, classRow, semesterIdInput);
  const base = {
    classRow, subject, semesterId,
    unitId: classRow.unit_id, institutionId,
  };

  if (isAdmin(user) || isReadOnlyStaff(user)) {
    await assertStaffUnitVisible(db, user, classRow.unit_id);
    const canWrite = isAdmin(user);
    if (mode === 'write' && !canWrite) {
      throw new ApiError(403, 'forbidden', 'Peran Anda hanya bisa melihat (read-only).');
    }
    return { ...base, teacherId: null, isHomeroom: false, canWrite };
  }

  // Guru.
  const teacherId = await requireTeacherId(db, user);
  const isHomeroom = classRow.homeroom_teacher_id === teacherId;
  const teaches = await teacherStrictlyTeaches(db, teacherId, classId, subjectId);
  // Wali kelas MI adalah guru kelas: menulis semua mapel rombelnya.
  const canWrite = teaches || (isHomeroom && classRow.unit_level === 'MI');
  if (!teaches && !isHomeroom) {
    throw new ApiError(
      403, 'forbidden',
      'Anda hanya bisa membuka buku nilai mata pelajaran dan rombel yang Anda ajar, atau rombel perwalian Anda.',
    );
  }
  if (mode === 'write' && !canWrite) {
    throw new ApiError(
      403, 'forbidden',
      'Sebagai wali kelas Anda bisa melihat rekap rombel ini; mengubah nilai hanya guru pengampu mapelnya.',
    );
  }
  return { ...base, teacherId, isHomeroom, canWrite };
}

/** Guard tingkat rombel (leger): admin/kepala/waka unit, atau wali kelas. */
export async function resolveClassScope(
  db: Db,
  user: CurrentUser,
  classId: string,
  semesterIdInput: unknown,
): Promise<{ classRow: ClassRow; semesterId: string; unitId: string; institutionId: string; canWrite: boolean }> {
  if (user.role === 'treasurer' || user.role === 'student' || user.role === 'guardian') {
    throw new ApiError(403, 'forbidden', 'Peran Anda tidak diizinkan melihat leger rombel.');
  }
  const classRow = await classOrThrow(db, classId);
  const unit = await db.query<{ institution_id: string }>(
    'SELECT institution_id FROM units WHERE id = $1',
    [classRow.unit_id],
  );
  const semesterId = await resolveSemesterId(db, classRow, semesterIdInput);
  const base = {
    classRow, semesterId, unitId: classRow.unit_id,
    institutionId: unit.rows[0]?.institution_id ?? '',
  };
  if (isAdmin(user) || isReadOnlyStaff(user)) {
    await assertStaffUnitVisible(db, user, classRow.unit_id);
    return { ...base, canWrite: isAdmin(user) };
  }
  const teacherId = await requireTeacherId(db, user);
  if (classRow.homeroom_teacher_id !== teacherId) {
    throw new ApiError(
      403, 'forbidden',
      'Leger semua mata pelajaran hanya untuk wali kelas rombel ini, admin, kepala, dan wakil kurikulum.',
    );
  }
  return { ...base, canWrite: false };
}

export interface GradeSettings {
  id: string | null;
  exists: boolean;
  kktp: number;
  rounding: string;
  emptyPolicy: string;
  publishedAt: string | null;
  publishedBy: string | null;
  lockedAt: string | null;
  lockedBy: string | null;
  lockReason: string | null;
  updatedAt: string | null;
}

const SETTINGS_SELECT = `id, kktp, rounding, empty_policy AS "emptyPolicy",
  published_at AS "publishedAt", published_by AS "publishedBy",
  locked_at AS "lockedAt", locked_by AS "lockedBy",
  lock_reason AS "lockReason", updated_at AS "updatedAt"`;

function normalizeSettings(row: Record<string, unknown> | null): GradeSettings {
  if (!row) {
    return {
      id: null, exists: false, kktp: 75, rounding: 'integer',
      emptyPolicy: 'ignore', publishedAt: null, publishedBy: null,
      lockedAt: null, lockedBy: null, lockReason: null, updatedAt: null,
    };
  }
  return {
    id: row.id as string,
    exists: true,
    kktp: Number(row.kktp),
    rounding: row.rounding as string,
    emptyPolicy: row.emptyPolicy as string,
    publishedAt: (row.publishedAt as string) ?? null,
    publishedBy: (row.publishedBy as string) ?? null,
    lockedAt: (row.lockedAt as string) ?? null,
    lockedBy: (row.lockedBy as string) ?? null,
    lockReason: (row.lockReason as string) ?? null,
    updatedAt: (row.updatedAt as string) ?? null,
  };
}

export async function loadSettings(
  db: Db,
  scope: Pick<GradeScope, 'classRow' | 'subject' | 'semesterId'>,
): Promise<GradeSettings> {
  const result = await db.query(
    `SELECT ${SETTINGS_SELECT} FROM grade_settings
     WHERE class_id = $1 AND subject_id = $2 AND semester_id = $3`,
    [scope.classRow.id, scope.subject.id, scope.semesterId],
  );
  return normalizeSettings((result.rows[0] as Record<string, unknown>) ?? null);
}

async function ensureSettings(
  db: Db,
  user: CurrentUser,
  scope: GradeScope,
): Promise<GradeSettings> {
  const existing = await loadSettings(db, scope);
  if (existing.exists) return existing;
  const result = await db.query(
    `INSERT INTO grade_settings
       (institution_id, unit_id, class_id, subject_id, semester_id, teacher_id)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (class_id, subject_id, semester_id) DO UPDATE SET updated_at = now()
     RETURNING ${SETTINGS_SELECT}`,
    [scope.institutionId, scope.unitId, scope.classRow.id, scope.subject.id,
     scope.semesterId, scope.teacherId],
  );
  void user;
  return normalizeSettings(result.rows[0] as Record<string, unknown>);
}

function assertNotLocked(settings: GradeSettings): void {
  if (settings.lockedAt) {
    throw new ApiError(
      409, 'locked',
      'Buku nilai ini sudah dikunci admin. Minta admin membuka kunci (dengan alasan) sebelum mengubah nilai.',
    );
  }
}

export async function auditGrade(
  db: Db,
  user: CurrentUser,
  scope: { institutionId: string; unitId: string; classRow: ClassRow; subject: SubjectRow; semesterId: string },
  action: string,
  entityType: string,
  entityId: string | null,
  oldData: unknown,
  newData: unknown,
  options: { reason?: string | null; studentId?: string | null } = {},
): Promise<void> {
  await db.query(
    `INSERT INTO grade_audit_logs
       (institution_id, unit_id, actor_user_id, action, entity_type, entity_id,
        class_id, subject_id, semester_id, student_id, old_data, new_data, reason)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12::jsonb, $13)`,
    [
      scope.institutionId, scope.unitId, user.id, action, entityType, entityId,
      scope.classRow.id, scope.subject.id, scope.semesterId,
      options.studentId ?? null,
      oldData === null || oldData === undefined ? null : JSON.stringify(oldData),
      newData === null || newData === undefined ? null : JSON.stringify(newData),
      options.reason ?? null,
    ],
  );
}

export interface ComponentRow {
  id: string;
  name: string;
  kind: string;
  kindLabel: string;
  weight: number;
  maxScore: number;
  /** Label Tujuan Pembelajaran (Kurikulum Merdeka), mis. "TP 3.1 ...". */
  tpLabel: string | null;
  /** KKTP khusus komponen; null = memakai KKTP mapel (grade_settings). */
  kktp: number | null;
  source: string;
  sourceId: string | null;
  status: string;
  teacherId: string | null;
  createdAt: string;
  updatedAt: string;
}

const COMPONENT_SELECT = `id, name, kind, weight, max_score AS "maxScore",
  tp_label AS "tpLabel", kktp,
  source, source_id AS "sourceId", status, teacher_id AS "teacherId",
  created_at AS "createdAt", updated_at AS "updatedAt"`;

function normalizeComponent(row: Record<string, unknown>): ComponentRow {
  return {
    id: row.id as string,
    name: row.name as string,
    kind: row.kind as string,
    kindLabel: GRADE_KIND_LABELS[row.kind as string] ?? (row.kind as string),
    weight: Number(row.weight),
    maxScore: Number(row.maxScore),
    tpLabel: (row.tpLabel as string) ?? null,
    kktp: row.kktp === null || row.kktp === undefined ? null : Number(row.kktp),
    source: row.source as string,
    sourceId: (row.sourceId as string) ?? null,
    status: row.status as string,
    teacherId: (row.teacherId as string) ?? null,
    createdAt: row.createdAt as string,
    updatedAt: row.updatedAt as string,
  };
}

export async function loadComponents(db: Db, scope: GradeScope): Promise<ComponentRow[]> {
  const result = await db.query(
    `SELECT ${COMPONENT_SELECT} FROM grade_components
     WHERE class_id = $1 AND subject_id = $2 AND semester_id = $3
     ORDER BY created_at, name`,
    [scope.classRow.id, scope.subject.id, scope.semesterId],
  );
  return (result.rows as Array<Record<string, unknown>>).map(normalizeComponent);
}

export interface RosterStudent {
  studentId: string;
  studentName: string;
  nisn: string | null;
  nis: string | null;
}

export async function loadRoster(
  db: Db,
  classId: string,
  semesterId?: string | null,
): Promise<RosterStudent[]> {
  // Anggota aktif selalu tampil. Untuk semester tertentu, anggota yang
  // sudah moved/lulus setelahnya tetapi punya nilai di semester itu juga
  // tampil, agar buku nilai/leger semester lampau tidak kosong setelah
  // promosi. Siswa pindah tanpa nilai semester itu tidak ikut.
  const result = await db.query(
    `SELECT st.id AS "studentId", st.full_name AS "studentName",
            st.nisn, st.nis
     FROM class_students cs JOIN students st ON st.id = cs.student_id
     WHERE cs.class_id = $1
       AND (
         (cs.status = 'active' AND st.status = 'active')
         OR ($2::uuid IS NOT NULL AND (
           EXISTS (SELECT 1 FROM final_grades fg
                   WHERE fg.class_id = $1 AND fg.semester_id = $2::uuid
                     AND fg.student_id = st.id)
           OR EXISTS (SELECT 1 FROM grade_entries ge
                      JOIN grade_components gc ON gc.id = ge.component_id
                      WHERE gc.class_id = $1 AND gc.semester_id = $2::uuid
                        AND ge.student_id = st.id)
         ))
       )
     ORDER BY st.full_name`,
    [classId, semesterId ?? null],
  );
  return result.rows as unknown as RosterStudent[];
}

export interface EntryCell {
  entryId: string | null;
  score: number | null;
  normalized: number | null;
  note: string | null;
  isOverride: boolean;
  sourceScore: number | null;
  /** Nilai ternormalisasi di bawah KKTP komponen (atau KKTP mapel). */
  belowKktp: boolean;
}

export interface StudentGrade {
  studentId: string;
  studentName: string;
  nisn: string | null;
  nis: string | null;
  entries: Record<string, EntryCell>;
  /** Nilai akhir hitungan live dari komponen published. */
  finalScore: number | null;
  remedialScore: number | null;
  finalAfterRemedial: number | null;
  /** Nilai efektif live: setelah remedial bila ada, selain itu finalScore. */
  effectiveScore: number | null;
  predicate: string | null;
  belowKktp: boolean;
  incomplete: boolean;
  description: string | null;
  /** Snapshot tersimpan (publish/lock/remedial/deskripsi), bila ada. */
  snapshot: {
    finalScore: number | null;
    predicate: string | null;
    finalAfterRemedial: number | null;
    belowKktp: boolean;
    incomplete: boolean;
    published: boolean;
    lockedAt: string | null;
    computedAt: string;
  } | null;
}

export interface Gradebook {
  scope: GradeScope;
  settings: GradeSettings;
  components: ComponentRow[];
  students: StudentGrade[];
  /** Snapshot terbit lebih lama dari perubahan komponen/nilai terakhir. */
  snapshotStale: boolean;
}

/** Hitung buku nilai live + snapshot untuk satu rombel+mapel+semester. */
export async function computeGradebook(db: Db, scope: GradeScope): Promise<Gradebook> {
  const settings = await loadSettings(db, scope);
  const components = await loadComponents(db, scope);
  const roster = await loadRoster(db, scope.classRow.id, scope.semesterId);
  const componentIds = components.map((component) => component.id);

  const entryRows = componentIds.length
    ? (await db.query(
        `SELECT id, component_id AS "componentId", student_id AS "studentId",
                score, note, is_override AS "isOverride",
                source_score AS "sourceScore"
         FROM grade_entries WHERE component_id = ANY($1::uuid[])`,
        [componentIds],
      )).rows as Array<Record<string, unknown>>
    : [];
  const entryByKey = new Map<string, Record<string, unknown>>();
  for (const row of entryRows) {
    entryByKey.set(`${row.componentId}:${row.studentId}`, row);
  }

  const finalRows = (await db.query(
    `SELECT student_id AS "studentId", final_score AS "finalScore", predicate,
            description, remedial_score AS "remedialScore",
            final_after_remedial AS "finalAfterRemedial",
            below_kktp AS "belowKktp", incomplete, published,
            locked_at AS "lockedAt", computed_at AS "computedAt"
     FROM final_grades
     WHERE class_id = $1 AND subject_id = $2 AND semester_id = $3`,
    [scope.classRow.id, scope.subject.id, scope.semesterId],
  )).rows as Array<Record<string, unknown>>;
  const finalByStudent = new Map(finalRows.map((row) => [row.studentId as string, row]));

  const counted = components.filter((component) => component.status === 'published');
  const students: StudentGrade[] = roster.map((student) => {
    const entries: Record<string, EntryCell> = {};
    let weightedSum = 0;
    let weightTotal = 0;
    let missing = 0;
    for (const component of components) {
      const row = entryByKey.get(`${component.id}:${student.studentId}`);
      const score = row?.score === null || row?.score === undefined
        ? null : Number(row.score);
      const normalized = score === null
        ? null
        : Math.round((score / component.maxScore) * 10000) / 100;
      entries[component.id] = {
        entryId: (row?.id as string) ?? null,
        score,
        normalized,
        note: (row?.note as string) ?? null,
        isOverride: Boolean(row?.isOverride),
        sourceScore: row?.sourceScore === null || row?.sourceScore === undefined
          ? null : Number(row.sourceScore),
        belowKktp: normalized !== null &&
          normalized < (component.kktp ?? settings.kktp),
      };
    }
    for (const component of counted) {
      const cell = entries[component.id];
      if (cell.normalized === null) {
        missing++;
        if (settings.emptyPolicy === 'zero') weightTotal += component.weight;
        continue;
      }
      weightedSum += cell.normalized * component.weight;
      weightTotal += component.weight;
    }
    const finalScore = weightTotal > 0
      ? roundScore(weightedSum / weightTotal, settings.rounding)
      : null;
    const final = finalByStudent.get(student.studentId);
    const remedialScore = final?.remedialScore === null || final?.remedialScore === undefined
      ? null : Number(final.remedialScore);
    const afterRemedial = finalAfterRemedial(
      finalScore, remedialScore, settings.kktp, settings.rounding,
    );
    const effectiveScore = remedialScore === null ? finalScore : afterRemedial;
    return {
      ...student,
      entries,
      finalScore,
      remedialScore,
      finalAfterRemedial: remedialScore === null ? null : afterRemedial,
      effectiveScore,
      predicate: predicateOf(effectiveScore),
      belowKktp: effectiveScore !== null && effectiveScore < settings.kktp,
      incomplete: counted.length === 0 || missing > 0,
      description: (final?.description as string) ?? null,
      snapshot: final
        ? {
            finalScore: final.finalScore === null ? null : Number(final.finalScore),
            predicate: (final.predicate as string) ?? null,
            finalAfterRemedial: final.finalAfterRemedial === null
              ? null : Number(final.finalAfterRemedial),
            belowKktp: Boolean(final.belowKktp),
            incomplete: Boolean(final.incomplete),
            published: Boolean(final.published),
            lockedAt: (final.lockedAt as string) ?? null,
            computedAt: final.computedAt as string,
          }
        : null,
    };
  });

  let snapshotStale = false;
  if (settings.publishedAt) {
    const stale = await db.query<{ stale: boolean }>(
      `SELECT (
         EXISTS (SELECT 1 FROM grade_components
                  WHERE class_id = $1 AND subject_id = $2 AND semester_id = $3
                    AND updated_at > $4::timestamptz)
         OR EXISTS (SELECT 1 FROM grade_entries ge
                      JOIN grade_components gc ON gc.id = ge.component_id
                     WHERE gc.class_id = $1 AND gc.subject_id = $2
                       AND gc.semester_id = $3
                       AND ge.updated_at > $4::timestamptz)
       ) AS stale`,
      [scope.classRow.id, scope.subject.id, scope.semesterId, settings.publishedAt],
    );
    snapshotStale = Boolean(stale.rows[0]?.stale);
  }

  return { scope, settings, components, students, snapshotStale };
}

function gradebookView(gb: Gradebook) {
  const { scope, settings } = gb;
  const below = gb.students.filter((student) => student.belowKktp);
  return {
    class: {
      id: scope.classRow.id, name: scope.classRow.name,
      gradeLevel: scope.classRow.grade_level, unitId: scope.unitId,
      unitLevel: scope.classRow.unit_level,
      homeroomTeacherId: scope.classRow.homeroom_teacher_id,
    },
    subject: {
      id: scope.subject.id, code: scope.subject.code, name: scope.subject.name,
      category: scope.subject.category,
    },
    semesterId: scope.semesterId,
    canWrite: scope.canWrite,
    isHomeroom: scope.isHomeroom,
    settings: {
      ...settings,
      published: Boolean(settings.publishedAt),
      locked: Boolean(settings.lockedAt),
    },
    components: gb.components,
    students: gb.students,
    summary: {
      students: gb.students.length,
      components: gb.components.length,
      publishedComponents: gb.components.filter((c) => c.status === 'published').length,
      belowKktp: below.length,
      incomplete: gb.students.filter((student) => student.incomplete).length,
      snapshotStale: gb.snapshotStale,
    },
    belowKktpStudents: below.map((student) => ({
      studentId: student.studentId, studentName: student.studentName,
      nisn: student.nisn, nis: student.nis,
      effectiveScore: student.effectiveScore, kktp: settings.kktp,
    })),
  };
}

function scopeFromQuery(url: URL): { classId: string; subjectId: string; semesterId: string | null } {
  const classId = str(url.searchParams.get('classId'));
  const subjectId = str(url.searchParams.get('subjectId'));
  if (!classId || !subjectId) {
    throw new ApiError(400, 'validation', 'classId dan subjectId wajib diisi.', {
      classId: classId ? '' : 'Wajib diisi.',
      subjectId: subjectId ? '' : 'Wajib diisi.',
    });
  }
  return { classId, subjectId, semesterId: url.searchParams.get('semesterId') };
}

export async function getGradebook(db: Db, user: CurrentUser, url: URL) {
  const query = scopeFromQuery(url);
  const scope = await resolveGradeScope(
    db, user, query.classId, query.subjectId, query.semesterId, 'read',
  );
  return gradebookView(await computeGradebook(db, scope));
}

export async function listComponents(db: Db, user: CurrentUser, url: URL) {
  const query = scopeFromQuery(url);
  const scope = await resolveGradeScope(
    db, user, query.classId, query.subjectId, query.semesterId, 'read',
  );
  return { data: await loadComponents(db, scope), semesterId: scope.semesterId };
}

export async function getSettings(db: Db, user: CurrentUser, url: URL) {
  const query = scopeFromQuery(url);
  const scope = await resolveGradeScope(
    db, user, query.classId, query.subjectId, query.semesterId, 'read',
  );
  const settings = await loadSettings(db, scope);
  return {
    data: {
      ...settings,
      published: Boolean(settings.publishedAt),
      locked: Boolean(settings.lockedAt),
      classId: scope.classRow.id, subjectId: scope.subject.id,
      semesterId: scope.semesterId, canWrite: scope.canWrite,
    },
  };
}

async function scopeFromBody(
  db: Db, user: CurrentUser, body: Record<string, unknown>, mode: 'read' | 'write',
): Promise<GradeScope> {
  const classId = str(body.classId);
  const subjectId = str(body.subjectId);
  if (!classId || !subjectId) {
    throw new ApiError(400, 'validation', 'classId dan subjectId wajib diisi.');
  }
  return resolveGradeScope(db, user, classId, subjectId, body.semesterId, mode);
}

export async function updateSettings(
  db: Db, user: CurrentUser, body: Record<string, unknown>,
) {
  const scope = await scopeFromBody(db, user, body, 'write');
  const before = await ensureSettings(db, user, scope);
  assertNotLocked(before);
  const kktp = body.kktp === undefined ? before.kktp : parseNumber(body.kktp);
  if (kktp === null || kktp < 0 || kktp > 100) {
    throw new ApiError(400, 'validation', 'KKTP harus antara 0 dan 100.', {
      kktp: 'Antara 0 dan 100.',
    });
  }
  const rounding = body.rounding === undefined ? before.rounding : str(body.rounding);
  if (!(ROUNDING_MODES as readonly string[]).includes(rounding)) {
    throw new ApiError(400, 'validation', 'Pembulatan harus none, one_decimal, atau integer.', {
      rounding: 'none | one_decimal | integer',
    });
  }
  const emptyPolicy = body.emptyPolicy === undefined
    ? before.emptyPolicy : str(body.emptyPolicy);
  if (!(EMPTY_POLICIES as readonly string[]).includes(emptyPolicy)) {
    throw new ApiError(400, 'validation', 'Kebijakan nilai kosong harus ignore atau zero.', {
      emptyPolicy: 'ignore | zero',
    });
  }
  const result = await db.query(
    `UPDATE grade_settings SET kktp = $1, rounding = $2, empty_policy = $3,
            updated_at = now()
     WHERE id = $4 RETURNING ${SETTINGS_SELECT}`,
    [kktp, rounding, emptyPolicy, before.id],
  );
  const after = normalizeSettings(result.rows[0] as Record<string, unknown>);
  await auditGrade(db, user, scope, 'update_settings', 'grade_settings', after.id,
    { kktp: before.kktp, rounding: before.rounding, emptyPolicy: before.emptyPolicy },
    { kktp: after.kktp, rounding: after.rounding, emptyPolicy: after.emptyPolicy });
  return {
    ...after, published: Boolean(after.publishedAt), locked: Boolean(after.lockedAt),
    classId: scope.classRow.id, subjectId: scope.subject.id,
    semesterId: scope.semesterId, canWrite: scope.canWrite,
  };
}

function validKind(value: unknown, fallback: string): string {
  const kind = value === undefined ? fallback : str(value);
  if (!(GRADE_KINDS as readonly string[]).includes(kind)) {
    throw new ApiError(
      400, 'validation',
      `Jenis komponen harus salah satu: ${GRADE_KINDS.join(', ')}.`,
      { kind: GRADE_KINDS.join(' | ') },
    );
  }
  return kind;
}

function validStatus(value: unknown, fallback: string): string {
  const status = value === undefined ? fallback : str(value);
  if (status !== 'draft' && status !== 'published') {
    throw new ApiError(400, 'validation', 'Status komponen harus draft atau published.', {
      status: 'draft | published',
    });
  }
  return status;
}

function validPositive(value: unknown, fallback: number, field: string, label: string): number {
  const parsed = value === undefined ? fallback : parseNumber(value);
  if (parsed === null || parsed <= 0 || parsed > 100000) {
    throw new ApiError(400, 'validation', `${label} harus lebih dari 0.`, {
      [field]: 'Harus lebih dari 0.',
    });
  }
  return Math.round(parsed * 100) / 100;
}

function validComponentKktp(value: unknown, fallback: number | null): number | null {
  if (value === undefined) return fallback;
  if (value === null || value === '') return null;
  const kktp = parseNumber(value);
  if (kktp === null || kktp < 0 || kktp > 100) {
    throw new ApiError(400, 'validation', 'KKTP komponen harus antara 0 dan 100.', {
      kktp: 'Antara 0 dan 100, atau kosong untuk memakai KKTP mapel.',
    });
  }
  return Math.round(kktp * 100) / 100;
}

export async function createComponent(
  db: Db, user: CurrentUser, body: Record<string, unknown>,
) {
  const scope = await scopeFromBody(db, user, body, 'write');
  assertNotLocked(await loadSettings(db, scope));
  if (body.source !== undefined && str(body.source) !== 'manual') {
    throw new ApiError(
      400, 'validation',
      'Komponen dari tugas/CBT dibuat lewat sinkronisasi (POST /api/grades/sync), bukan manual.',
    );
  }
  const name = str(body.name);
  if (!name) {
    throw new ApiError(400, 'validation', 'Nama komponen wajib diisi.', {
      name: 'Wajib diisi.',
    });
  }
  const result = await db.query(
    `INSERT INTO grade_components
       (institution_id, unit_id, class_id, subject_id, semester_id, teacher_id,
        created_by, name, kind, weight, max_score, tp_label, kktp, source, status)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 'manual', $14)
     RETURNING ${COMPONENT_SELECT}`,
    [
      scope.institutionId, scope.unitId, scope.classRow.id, scope.subject.id,
      scope.semesterId, scope.teacherId, user.id, name.slice(0, 200),
      validKind(body.kind, 'lainnya'),
      validPositive(body.weight, 1, 'weight', 'Bobot'),
      validPositive(body.maxScore, 100, 'maxScore', 'Nilai maksimum'),
      nullableStr(body.tpLabel)?.slice(0, 500) ?? null,
      validComponentKktp(body.kktp, null),
      validStatus(body.status, 'draft'),
    ],
  );
  const component = normalizeComponent(result.rows[0] as Record<string, unknown>);
  await auditGrade(db, user, scope, 'create_component', 'grade_component',
    component.id, null, component);
  return component;
}

async function componentOrThrow(db: Db, componentId: string) {
  if (!isUuid(componentId)) {
    throw new ApiError(404, 'not_found', 'Komponen nilai tidak ditemukan.');
  }
  const result = await db.query(
    `SELECT ${COMPONENT_SELECT}, class_id AS "classId",
            subject_id AS "subjectId", semester_id AS "semesterId"
     FROM grade_components WHERE id = $1`,
    [componentId],
  );
  if (!result.rows[0]) {
    throw new ApiError(404, 'not_found', 'Komponen nilai tidak ditemukan.');
  }
  const row = result.rows[0] as Record<string, unknown>;
  return {
    component: normalizeComponent(row),
    classId: row.classId as string,
    subjectId: row.subjectId as string,
    semesterId: row.semesterId as string,
  };
}

export async function updateComponent(
  db: Db, user: CurrentUser, componentId: string, body: Record<string, unknown>,
) {
  const found = await componentOrThrow(db, componentId);
  const scope = await resolveGradeScope(
    db, user, found.classId, found.subjectId, found.semesterId, 'write',
  );
  assertNotLocked(await loadSettings(db, scope));
  const before = found.component;
  const name = body.name === undefined ? before.name : str(body.name);
  if (!name) {
    throw new ApiError(400, 'validation', 'Nama komponen wajib diisi.', {
      name: 'Wajib diisi.',
    });
  }
  const maxScore = validPositive(body.maxScore, before.maxScore, 'maxScore', 'Nilai maksimum');
  if (maxScore !== before.maxScore && before.source !== 'manual') {
    throw new ApiError(
      409, 'conflict',
      'Nilai maksimum komponen dari tugas/CBT mengikuti sumbernya dan tidak bisa diubah manual.',
    );
  }
  if (maxScore < before.maxScore) {
    const highest = await db.query<{ max: string | null }>(
      'SELECT max(score) AS max FROM grade_entries WHERE component_id = $1',
      [componentId],
    );
    const highestScore = highest.rows[0]?.max === null || highest.rows[0]?.max === undefined
      ? null : Number(highest.rows[0].max);
    if (highestScore !== null && highestScore > maxScore) {
      throw new ApiError(
        409, 'conflict',
        `Ada nilai ${highestScore} yang melebihi nilai maksimum baru ${maxScore}. Perbaiki nilainya dulu.`,
      );
    }
  }
  const result = await db.query(
    `UPDATE grade_components SET name = $1, kind = $2, weight = $3,
            max_score = $4, tp_label = $5, kktp = $6, status = $7,
            updated_at = now()
     WHERE id = $8 RETURNING ${COMPONENT_SELECT}`,
    [
      name.slice(0, 200), validKind(body.kind, before.kind),
      validPositive(body.weight, before.weight, 'weight', 'Bobot'),
      maxScore,
      body.tpLabel === undefined
        ? before.tpLabel
        : nullableStr(body.tpLabel)?.slice(0, 500) ?? null,
      validComponentKktp(body.kktp, before.kktp),
      validStatus(body.status, before.status), componentId,
    ],
  );
  const after = normalizeComponent(result.rows[0] as Record<string, unknown>);
  await auditGrade(db, user, scope, 'update_component', 'grade_component',
    componentId, before, after);
  return after;
}

export async function deleteComponent(db: Db, user: CurrentUser, componentId: string) {
  const found = await componentOrThrow(db, componentId);
  const scope = await resolveGradeScope(
    db, user, found.classId, found.subjectId, found.semesterId, 'write',
  );
  assertNotLocked(await loadSettings(db, scope));
  const count = await db.query<{ count: string }>(
    'SELECT count(*) AS count FROM grade_entries WHERE component_id = $1',
    [componentId],
  );
  await db.query('DELETE FROM grade_components WHERE id = $1', [componentId]);
  await auditGrade(db, user, scope, 'delete_component', 'grade_component',
    componentId, { ...found.component, entries: Number(count.rows[0].count) }, null);
  return { ok: true, deletedEntries: Number(count.rows[0].count) };
}

/** Simpan satu nilai (dipakai bulk + impor). Mengembalikan nilai lama. */
async function saveEntry(
  db: Db,
  user: CurrentUser,
  scope: GradeScope,
  component: ComponentRow,
  studentId: string,
  score: number | null,
  note: string | null,
  overrideFlag: boolean | undefined,
): Promise<{ oldScore: number | null; entry: Record<string, unknown> }> {
  const before = await db.query(
    `SELECT id, score, note, is_override AS "isOverride",
            source_score AS "sourceScore"
     FROM grade_entries WHERE component_id = $1 AND student_id = $2`,
    [component.id, studentId],
  );
  const old = before.rows[0] as Record<string, unknown> | undefined;
  const oldScore = old?.score === null || old?.score === undefined
    ? null : Number(old.score);
  // Mengubah manual nilai komponen sumber = override, kecuali pemanggil
  // secara eksplisit melepas override (override: false).
  const isOverride = component.source === 'manual'
    ? false
    : overrideFlag !== undefined
      ? overrideFlag
      : true;
  const result = await db.query(
    `INSERT INTO grade_entries
       (component_id, student_id, score, note, entered_by, is_override)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (component_id, student_id) DO UPDATE SET
       score = EXCLUDED.score, note = EXCLUDED.note,
       entered_by = EXCLUDED.entered_by, is_override = EXCLUDED.is_override,
       updated_at = now()
     RETURNING id, component_id AS "componentId", student_id AS "studentId",
               score, note, is_override AS "isOverride",
               source_score AS "sourceScore",
               source_synced_at AS "sourceSyncedAt", updated_at AS "updatedAt"`,
    [component.id, studentId, score, note, user.id, isOverride],
  );
  const row = result.rows[0] as Record<string, unknown>;
  return {
    oldScore,
    entry: {
      ...row,
      score: row.score === null ? null : Number(row.score),
      sourceScore: row.sourceScore === null ? null : Number(row.sourceScore),
      normalized: score === null
        ? null : Math.round((score / component.maxScore) * 10000) / 100,
    },
  };
}

function validEntryScore(value: unknown, component: ComponentRow): number | null {
  if (value === null || value === undefined || value === '') return null;
  const score = parseNumber(value);
  if (score === null || score < 0 || score > component.maxScore) {
    throw new ApiError(
      400, 'validation',
      `Nilai harus antara 0 dan ${component.maxScore} (nilai maksimum komponen ${component.name}).`,
    );
  }
  return Math.round(score * 100) / 100;
}

export async function saveEntriesBulk(
  db: Db, user: CurrentUser, body: Record<string, unknown>,
) {
  const componentId = str(body.componentId);
  if (!componentId) {
    throw new ApiError(400, 'validation', 'componentId wajib diisi.');
  }
  const found = await componentOrThrow(db, componentId);
  const scope = await resolveGradeScope(
    db, user, found.classId, found.subjectId, found.semesterId, 'write',
  );
  assertNotLocked(await loadSettings(db, scope));
  const items = Array.isArray(body.items) ? body.items : null;
  if (!items || items.length === 0) {
    throw new ApiError(400, 'validation', 'Daftar nilai (items) wajib diisi.');
  }
  if (items.length > 500) {
    throw new ApiError(400, 'validation', 'Maksimal 500 nilai per pengiriman.');
  }
  const rosterIds = new Set((await loadRoster(db, scope.classRow.id))
    .map((student) => student.studentId));
  const data: Array<Record<string, unknown>> = [];
  const errors: Array<{ studentId: string; message: string }> = [];
  for (const item of items as Array<Record<string, unknown>>) {
    const studentId = str(item?.studentId);
    try {
      if (!isUuid(studentId) || !rosterIds.has(studentId)) {
        throw new ApiError(400, 'validation', 'Siswa bukan anggota aktif rombel ini.');
      }
      const score = validEntryScore(item.score, found.component);
      const { oldScore, entry } = await saveEntry(
        db, user, scope, found.component, studentId, score,
        nullableStr(item.note),
        typeof item.override === 'boolean' ? item.override : undefined,
      );
      if (oldScore !== score) {
        await auditGrade(db, user, scope, 'update_entry', 'grade_entry',
          entry.id as string,
          { componentId, componentName: found.component.name, score: oldScore },
          { componentId, componentName: found.component.name, score,
            isOverride: entry.isOverride },
          { studentId });
      }
      data.push(entry);
    } catch (error) {
      errors.push({
        studentId,
        message: error instanceof Error ? error.message : 'Gagal menyimpan nilai.',
      });
    }
  }
  return { data, errors, saved: data.length };
}

/**
 * Tulis snapshot final_grades untuk semua siswa rombel dari hitungan live.
 * Deskripsi dan remedial yang sudah ada dipertahankan; nilai setelah
 * remedial dihitung ulang dari nilai akhir snapshot baru.
 */
async function snapshotFinals(
  db: Db,
  scope: GradeScope,
  gb: Gradebook,
  options: { published: boolean; lockedBy: string | null },
): Promise<void> {
  for (const student of gb.students) {
    const after = finalAfterRemedial(
      student.finalScore, student.remedialScore,
      gb.settings.kktp, gb.settings.rounding,
    );
    const effective = student.remedialScore === null ? student.finalScore : after;
    await db.query(
      `INSERT INTO final_grades
         (institution_id, unit_id, class_id, subject_id, semester_id, student_id,
          final_score, predicate, description, remedial_score,
          final_after_remedial, below_kktp, incomplete, published,
          locked_at, locked_by, computed_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14,
               CASE WHEN $15::uuid IS NULL THEN NULL ELSE now() END, $15, now())
       ON CONFLICT (class_id, subject_id, semester_id, student_id) DO UPDATE SET
         final_score = EXCLUDED.final_score,
         predicate = EXCLUDED.predicate,
         final_after_remedial = EXCLUDED.final_after_remedial,
         below_kktp = EXCLUDED.below_kktp,
         incomplete = EXCLUDED.incomplete,
         published = EXCLUDED.published,
         locked_at = CASE WHEN EXCLUDED.locked_by IS NULL
                          THEN final_grades.locked_at ELSE now() END,
         locked_by = COALESCE(EXCLUDED.locked_by, final_grades.locked_by),
         computed_at = now(), updated_at = now()`,
      [
        scope.institutionId, scope.unitId, scope.classRow.id, scope.subject.id,
        scope.semesterId, student.studentId, student.finalScore,
        predicateOf(effective), student.description, student.remedialScore,
        student.remedialScore === null ? null : after,
        effective !== null && effective < gb.settings.kktp,
        student.incomplete, options.published, options.lockedBy,
      ],
    );
  }
}

export async function publishGrades(
  db: Db, user: CurrentUser, body: Record<string, unknown>,
) {
  const scope = await scopeFromBody(db, user, body, 'write');
  const settings = await ensureSettings(db, user, scope);
  const gb = await computeGradebook(db, scope);
  await db.transaction(async (tx) => {
    await snapshotFinals(tx, scope, gb, {
      published: true,
      lockedBy: settings.lockedAt ? settings.lockedBy : null,
    });
    await tx.query(
      `UPDATE grade_settings SET published_at = now(), published_by = $1,
              updated_at = now() WHERE id = $2`,
      [user.id, settings.id],
    );
  });
  await auditGrade(db, user, scope, 'publish', 'grade_settings', settings.id,
    { publishedAt: settings.publishedAt },
    { published: true, students: gb.students.length,
      belowKktp: gb.students.filter((s) => s.belowKktp).length });
  // Kabar WhatsApp ke orang tua rombel ini. Setiap penerbitan eksplisit
  // adalah peristiwa baru (publishEventId = waktu terbit di pengaturan);
  // dedupe_key mencegah ganda untuk peristiwa yang sama.
  const publishedSettings = await loadSettings(db, scope);
  await safeNotify('nilai diterbitkan', () => notifyGradePublished(db, {
    institutionId: scope.institutionId,
    classId: scope.classRow.id,
    subjectId: scope.subject.id,
    subjectName: scope.subject.name,
    semesterId: scope.semesterId,
    publishEventId: String(publishedSettings.publishedAt ?? settings.id ?? 'terbit'),
  }));
  return gradebookView(await computeGradebook(db, scope));
}

export async function unpublishGrades(
  db: Db, user: CurrentUser, body: Record<string, unknown>,
) {
  const scope = await scopeFromBody(db, user, body, 'write');
  const settings = await ensureSettings(db, user, scope);
  await db.transaction(async (tx) => {
    await tx.query(
      `UPDATE grade_settings SET published_at = NULL, published_by = NULL,
              updated_at = now() WHERE id = $1`,
      [settings.id],
    );
    await tx.query(
      `UPDATE final_grades SET published = FALSE, updated_at = now()
       WHERE class_id = $1 AND subject_id = $2 AND semester_id = $3`,
      [scope.classRow.id, scope.subject.id, scope.semesterId],
    );
  });
  await auditGrade(db, user, scope, 'unpublish', 'grade_settings', settings.id,
    { publishedAt: settings.publishedAt }, { published: false });
  return gradebookView(await computeGradebook(db, scope));
}

function requiredReason(body: Record<string, unknown>, action: string): string {
  const reason = str(body.reason);
  if (!reason) {
    throw new ApiError(
      400, 'validation',
      `Alasan ${action} wajib diisi agar tercatat di log audit.`,
      { reason: 'Wajib diisi.' },
    );
  }
  return reason.slice(0, 500);
}

export async function lockGrades(
  db: Db, user: CurrentUser, body: Record<string, unknown>,
) {
  if (!isAdmin(user)) {
    throw new ApiError(403, 'forbidden', 'Hanya admin yang bisa mengunci buku nilai.');
  }
  const scope = await scopeFromBody(db, user, body, 'write');
  const reason = requiredReason(body, 'mengunci');
  const settings = await ensureSettings(db, user, scope);
  if (settings.lockedAt) {
    throw new ApiError(409, 'locked', 'Buku nilai ini sudah terkunci.');
  }
  const gb = await computeGradebook(db, scope);
  await db.transaction(async (tx) => {
    // Kunci membekukan snapshot apa adanya; status terbit tidak berubah.
    await snapshotFinals(tx, scope, gb, {
      published: Boolean(settings.publishedAt), lockedBy: user.id,
    });
    await tx.query(
      `UPDATE grade_settings SET locked_at = now(), locked_by = $1,
              lock_reason = $2, updated_at = now() WHERE id = $3`,
      [user.id, reason, settings.id],
    );
  });
  await auditGrade(db, user, scope, 'lock', 'grade_settings', settings.id,
    { lockedAt: null }, { locked: true }, { reason });
  return gradebookView(await computeGradebook(db, scope));
}

export async function unlockGrades(
  db: Db, user: CurrentUser, body: Record<string, unknown>,
) {
  if (!isAdmin(user)) {
    throw new ApiError(403, 'forbidden', 'Hanya admin yang bisa membuka kunci buku nilai.');
  }
  const scope = await scopeFromBody(db, user, body, 'write');
  const reason = requiredReason(body, 'membuka kunci');
  const settings = await ensureSettings(db, user, scope);
  if (!settings.lockedAt) {
    throw new ApiError(409, 'conflict', 'Buku nilai ini tidak terkunci.');
  }
  await db.transaction(async (tx) => {
    await tx.query(
      `UPDATE grade_settings SET locked_at = NULL, locked_by = NULL,
              lock_reason = NULL, updated_at = now() WHERE id = $1`,
      [settings.id],
    );
    await tx.query(
      `UPDATE final_grades SET locked_at = NULL, locked_by = NULL,
              updated_at = now()
       WHERE class_id = $1 AND subject_id = $2 AND semester_id = $3`,
      [scope.classRow.id, scope.subject.id, scope.semesterId],
    );
  });
  await auditGrade(db, user, scope, 'unlock', 'grade_settings', settings.id,
    { lockedAt: settings.lockedAt, lockReason: settings.lockReason },
    { locked: false }, { reason });
  return gradebookView(await computeGradebook(db, scope));
}

/**
 * Perbarui satu baris snapshot (remedial/deskripsi). Bila snapshot belum
 * ada, dibuat dari hitungan live (belum terbit). Bila snapshot sudah terbit
 * atau terkunci, nilai akhir snapshot TIDAK diganti hitungan live.
 */
async function upsertSnapshotField(
  db: Db,
  scope: GradeScope,
  gb: Gradebook,
  student: StudentGrade,
  fields: { remedialScore?: number | null; description?: string | null },
): Promise<void> {
  const remedialScore = fields.remedialScore !== undefined
    ? fields.remedialScore : student.remedialScore;
  const description = fields.description !== undefined
    ? fields.description : student.description;
  const frozen = Boolean(student.snapshot && (student.snapshot.published || student.snapshot.lockedAt));
  const baseFinal = frozen ? student.snapshot!.finalScore : student.finalScore;
  const after = finalAfterRemedial(
    baseFinal, remedialScore, gb.settings.kktp, gb.settings.rounding,
  );
  const effective = remedialScore === null ? baseFinal : after;
  await db.query(
    `INSERT INTO final_grades
       (institution_id, unit_id, class_id, subject_id, semester_id, student_id,
        final_score, predicate, description, remedial_score,
        final_after_remedial, below_kktp, incomplete, published, computed_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, now())
     ON CONFLICT (class_id, subject_id, semester_id, student_id) DO UPDATE SET
       final_score = EXCLUDED.final_score,
       predicate = EXCLUDED.predicate,
       description = EXCLUDED.description,
       remedial_score = EXCLUDED.remedial_score,
       final_after_remedial = EXCLUDED.final_after_remedial,
       below_kktp = EXCLUDED.below_kktp,
       incomplete = EXCLUDED.incomplete,
       computed_at = now(), updated_at = now()`,
    [
      scope.institutionId, scope.unitId, scope.classRow.id, scope.subject.id,
      scope.semesterId, student.studentId, baseFinal, predicateOf(effective),
      description, remedialScore, remedialScore === null ? null : after,
      effective !== null && effective < gb.settings.kktp,
      frozen ? student.snapshot!.incomplete : student.incomplete,
      student.snapshot?.published ?? false,
    ],
  );
}

export async function saveRemedialBulk(
  db: Db, user: CurrentUser, body: Record<string, unknown>,
) {
  const scope = await scopeFromBody(db, user, body, 'write');
  assertNotLocked(await loadSettings(db, scope));
  const items = Array.isArray(body.items) ? body.items : null;
  if (!items || items.length === 0) {
    throw new ApiError(400, 'validation', 'Daftar remedial (items) wajib diisi.');
  }
  const gb = await computeGradebook(db, scope);
  const byStudent = new Map(gb.students.map((student) => [student.studentId, student]));
  const data: Array<Record<string, unknown>> = [];
  const errors: Array<{ studentId: string; message: string }> = [];
  for (const item of items as Array<Record<string, unknown>>) {
    const studentId = str(item?.studentId);
    try {
      const student = byStudent.get(studentId);
      if (!student) {
        throw new ApiError(400, 'validation', 'Siswa bukan anggota aktif rombel ini.');
      }
      const raw = item.remedialScore;
      const remedialScore = raw === null || raw === undefined || raw === ''
        ? null : parseNumber(raw);
      if (raw !== null && raw !== undefined && raw !== '' &&
          (remedialScore === null || remedialScore < 0 || remedialScore > 100)) {
        throw new ApiError(400, 'validation', 'Nilai remedial harus antara 0 dan 100.');
      }
      const rounded = remedialScore === null
        ? null : Math.round(remedialScore * 100) / 100;
      await upsertSnapshotField(db, scope, gb, student, { remedialScore: rounded });
      const after = finalAfterRemedial(
        student.snapshot?.published || student.snapshot?.lockedAt
          ? student.snapshot.finalScore : student.finalScore,
        rounded, gb.settings.kktp, gb.settings.rounding,
      );
      await auditGrade(db, user, scope, 'remedial', 'final_grade', null,
        { remedialScore: student.remedialScore },
        { remedialScore: rounded, finalAfterRemedial: rounded === null ? null : after,
          kktp: gb.settings.kktp },
        { studentId });
      data.push({
        studentId, remedialScore: rounded,
        finalAfterRemedial: rounded === null ? null : after,
      });
    } catch (error) {
      errors.push({
        studentId,
        message: error instanceof Error ? error.message : 'Gagal menyimpan remedial.',
      });
    }
  }
  return { data, errors, saved: data.length };
}

export async function saveDescriptionsBulk(
  db: Db, user: CurrentUser, body: Record<string, unknown>,
) {
  const scope = await scopeFromBody(db, user, body, 'write');
  assertNotLocked(await loadSettings(db, scope));
  const items = Array.isArray(body.items) ? body.items : null;
  if (!items || items.length === 0) {
    throw new ApiError(400, 'validation', 'Daftar deskripsi (items) wajib diisi.');
  }
  const gb = await computeGradebook(db, scope);
  const byStudent = new Map(gb.students.map((student) => [student.studentId, student]));
  const data: Array<Record<string, unknown>> = [];
  const errors: Array<{ studentId: string; message: string }> = [];
  for (const item of items as Array<Record<string, unknown>>) {
    const studentId = str(item?.studentId);
    try {
      const student = byStudent.get(studentId);
      if (!student) {
        throw new ApiError(400, 'validation', 'Siswa bukan anggota aktif rombel ini.');
      }
      const description = nullableStr(item.description)?.slice(0, 2000) ?? null;
      await upsertSnapshotField(db, scope, gb, student, { description });
      await auditGrade(db, user, scope, 'description', 'final_grade', null,
        { description: student.description }, { description }, { studentId });
      data.push({ studentId, description });
    } catch (error) {
      errors.push({
        studentId,
        message: error instanceof Error ? error.message : 'Gagal menyimpan deskripsi.',
      });
    }
  }
  return { data, errors, saved: data.length };
}

/** Templat kalimat bantu deskripsi dari capaian tertinggi/terendah. */
export function suggestDescription(
  subjectName: string,
  student: StudentGrade,
  components: ComponentRow[],
  kktp: number,
): string {
  const scored = components
    .filter((component) => component.status === 'published')
    .map((component) => ({
      name: component.name,
      normalized: student.entries[component.id]?.normalized ?? null,
    }))
    .filter((item): item is { name: string; normalized: number } =>
      item.normalized !== null)
    .sort((a, b) => b.normalized - a.normalized);
  if (scored.length === 0 || student.effectiveScore === null) {
    return `Capaian ${subjectName} belum lengkap; nilai komponen masih perlu dilengkapi.`;
  }
  const highest = scored[0];
  const lowest = scored[scored.length - 1];
  const opening = student.effectiveScore >= 90
    ? 'Menunjukkan penguasaan yang sangat baik'
    : student.effectiveScore >= kktp
      ? 'Menunjukkan penguasaan yang baik'
      : 'Perlu pendampingan lebih lanjut';
  if (scored.length === 1 || highest.name === lowest.name) {
    return `${opening} pada ${subjectName}, terutama pada ${highest.name}.`;
  }
  return `${opening} pada ${subjectName}, terutama pada ${highest.name}, ` +
    `dan perlu penguatan pada ${lowest.name}.`;
}

export async function generateDescriptions(
  db: Db, user: CurrentUser, body: Record<string, unknown>,
) {
  const scope = await scopeFromBody(db, user, body, 'write');
  const gb = await computeGradebook(db, scope);
  const wanted = Array.isArray(body.studentIds)
    ? new Set((body.studentIds as unknown[]).map((id) => str(id)))
    : null;
  const data = gb.students
    .filter((student) => !wanted || wanted.has(student.studentId))
    .map((student) => ({
      studentId: student.studentId,
      studentName: student.studentName,
      currentDescription: student.description,
      suggestedDescription: suggestDescription(
        scope.subject.name, student, gb.components, gb.settings.kktp,
      ),
    }));
  // Hanya usulan; menyimpan tetap lewat POST /api/grades/descriptions/bulk
  // setelah guru memeriksa/menyunting kalimatnya.
  return { data };
}

/** Tugas dan ujian yang bisa ditarik menjadi komponen buku nilai ini. */
export async function listSyncSources(db: Db, user: CurrentUser, url: URL) {
  const query = scopeFromQuery(url);
  const scope = await resolveGradeScope(
    db, user, query.classId, query.subjectId, query.semesterId, 'read',
  );
  const assignments = (await db.query(
    `SELECT a.id, a.title, a.max_score AS "maxScore", a.status, a.due_at AS "dueAt",
            (SELECT count(*)::int FROM submissions s
              WHERE s.assignment_id = a.id AND s.score IS NOT NULL) AS "gradedCount",
            (SELECT gc.id FROM grade_components gc
              WHERE gc.class_id = $1 AND gc.subject_id = $2 AND gc.semester_id = $3
                AND gc.source = 'assignment' AND gc.source_id = a.id) AS "componentId"
     FROM assignments a
     WHERE a.class_id = $1 AND a.subject_id = $2
     ORDER BY a.due_at DESC`,
    [scope.classRow.id, scope.subject.id, scope.semesterId],
  )).rows as Array<Record<string, unknown>>;
  const exams = (await db.query(
    `SELECT e.id, e.title, e.status, e.starts_at AS "startsAt",
            e.ends_at AS "endsAt",
            (SELECT count(*)::int FROM exam_sessions es
              WHERE es.exam_id = e.id AND es.status IN ('submitted', 'expired')
                AND es.score_percent IS NOT NULL) AS "gradedCount",
            (SELECT count(*)::int FROM exam_sessions es
              WHERE es.exam_id = e.id AND es.needs_manual_grading) AS "needsManualGradingCount",
            (SELECT gc.id FROM grade_components gc
              WHERE gc.class_id = $1 AND gc.subject_id = $2 AND gc.semester_id = $3
                AND gc.source = 'exam' AND gc.source_id = e.id) AS "componentId"
     FROM exams e JOIN exam_classes ec ON ec.exam_id = e.id
     WHERE ec.class_id = $1 AND e.subject_id = $2
     ORDER BY e.starts_at DESC`,
    [scope.classRow.id, scope.subject.id, scope.semesterId],
  )).rows as Array<Record<string, unknown>>;
  return {
    semesterId: scope.semesterId,
    assignments: assignments.map((row) => ({
      ...row, maxScore: Number(row.maxScore),
      alreadySynced: Boolean(row.componentId),
    })),
    exams: exams.map((row) => ({ ...row, alreadySynced: Boolean(row.componentId) })),
  };
}

/**
 * Tarik/sinkronkan nilai tugas atau CBT menjadi satu komponen.
 * - Komponen sumber yang sama tidak pernah digandakan (indeks unik parsial).
 * - Nilai yang diubah manual (is_override) TIDAK ditimpa; lewatan itu
 *   dilaporkan di skippedOverride dan tercatat di audit.
 * - Tugas: score dari submissions, max_score dari assignments.
 *   CBT: score_percent (0-100) dari exam_sessions yang sudah
 *   submitted/expired; max_score komponen 100. Sesi yang masih butuh
 *   koreksi essay tetap ditarik dengan persen sementaranya dan dihitung
 *   di needsManualGrading agar guru tahu.
 */
export async function syncComponent(
  db: Db, user: CurrentUser, body: Record<string, unknown>,
) {
  const scope = await scopeFromBody(db, user, body, 'write');
  assertNotLocked(await loadSettings(db, scope));
  const source = str(body.source);
  const sourceId = str(body.sourceId);
  if (source !== 'assignment' && source !== 'exam') {
    throw new ApiError(400, 'validation', 'source harus assignment atau exam.', {
      source: 'assignment | exam',
    });
  }
  if (!isUuid(sourceId)) {
    throw new ApiError(404, 'not_found', 'Sumber nilai tidak ditemukan.');
  }

  let title = '';
  let maxScore = 100;
  let defaultKind = source === 'assignment' ? 'tugas' : 'sumatif';
  let scores: Array<{ studentId: string; score: number }> = [];
  let needsManualGrading = 0;

  if (source === 'assignment') {
    const found = await db.query(
      `SELECT id, title, max_score AS "maxScore", class_id AS "classId",
              subject_id AS "subjectId"
       FROM assignments WHERE id = $1`,
      [sourceId],
    );
    const assignment = found.rows[0] as Record<string, unknown> | undefined;
    if (!assignment) throw new ApiError(404, 'not_found', 'Tugas tidak ditemukan.');
    if (assignment.classId !== scope.classRow.id ||
        assignment.subjectId !== scope.subject.id) {
      throw new ApiError(
        400, 'validation',
        'Tugas itu bukan tugas rombel dan mata pelajaran ini.',
      );
    }
    title = assignment.title as string;
    maxScore = Number(assignment.maxScore);
    const rows = (await db.query(
      `SELECT student_id AS "studentId", score FROM submissions
       WHERE assignment_id = $1 AND score IS NOT NULL`,
      [sourceId],
    )).rows as Array<Record<string, unknown>>;
    scores = rows.map((row) => ({
      studentId: row.studentId as string, score: Number(row.score),
    }));
  } else {
    const found = await db.query(
      `SELECT e.id, e.title, e.subject_id AS "subjectId",
              EXISTS (SELECT 1 FROM exam_classes ec
                       WHERE ec.exam_id = e.id AND ec.class_id = $2) AS "forClass"
       FROM exams e WHERE e.id = $1`,
      [sourceId, scope.classRow.id],
    );
    const exam = found.rows[0] as Record<string, unknown> | undefined;
    if (!exam) throw new ApiError(404, 'not_found', 'Ujian tidak ditemukan.');
    if (exam.subjectId !== scope.subject.id || !exam.forClass) {
      throw new ApiError(
        400, 'validation',
        'Ujian itu bukan ujian rombel dan mata pelajaran ini.',
      );
    }
    title = exam.title as string;
    maxScore = 100;
    const rows = (await db.query(
      `SELECT student_id AS "studentId", score_percent AS "scorePercent",
              score_points AS "scorePoints", max_points AS "maxPoints",
              needs_manual_grading AS "needsManualGrading"
       FROM exam_sessions
       WHERE exam_id = $1 AND status IN ('submitted', 'expired')`,
      [sourceId],
    )).rows as Array<Record<string, unknown>>;
    for (const row of rows) {
      if (row.needsManualGrading) needsManualGrading++;
      let percent: number | null = row.scorePercent === null
        ? null : Number(row.scorePercent);
      if (percent === null && row.scorePoints !== null &&
          row.maxPoints !== null && Number(row.maxPoints) > 0) {
        percent = Math.round(
          (Number(row.scorePoints) / Number(row.maxPoints)) * 10000,
        ) / 100;
      }
      if (percent !== null) {
        scores.push({ studentId: row.studentId as string, score: percent });
      }
    }
  }

  const existing = await db.query(
    `SELECT ${COMPONENT_SELECT} FROM grade_components
     WHERE class_id = $1 AND subject_id = $2 AND semester_id = $3
       AND source = $4 AND source_id = $5`,
    [scope.classRow.id, scope.subject.id, scope.semesterId, source, sourceId],
  );
  let component: ComponentRow;
  let created = false;
  if (existing.rows[0]) {
    component = normalizeComponent(existing.rows[0] as Record<string, unknown>);
    // Maksimum mengikuti sumber; bobot/jenis/nama/status pilihan guru tetap.
    if (component.maxScore !== maxScore) {
      const updated = await db.query(
        `UPDATE grade_components SET max_score = $1, updated_at = now()
         WHERE id = $2 RETURNING ${COMPONENT_SELECT}`,
        [maxScore, component.id],
      );
      component = normalizeComponent(updated.rows[0] as Record<string, unknown>);
    }
  } else {
    const inserted = await db.query(
      `INSERT INTO grade_components
         (institution_id, unit_id, class_id, subject_id, semester_id, teacher_id,
          created_by, name, kind, weight, max_score, tp_label, kktp, source,
          source_id, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14,
               $15, $16)
       RETURNING ${COMPONENT_SELECT}`,
      [
        scope.institutionId, scope.unitId, scope.classRow.id, scope.subject.id,
        scope.semesterId, scope.teacherId, user.id,
        (str(body.name) || title).slice(0, 200),
        validKind(body.kind, defaultKind),
        validPositive(body.weight, 1, 'weight', 'Bobot'),
        maxScore, nullableStr(body.tpLabel)?.slice(0, 500) ?? null,
        validComponentKktp(body.kktp, null),
        source, sourceId, validStatus(body.status, 'published'),
      ],
    );
    component = normalizeComponent(inserted.rows[0] as Record<string, unknown>);
    created = true;
  }
  void defaultKind;

  const rosterIds = new Set((await loadRoster(db, scope.classRow.id))
    .map((student) => student.studentId));
  let insertedCount = 0;
  let updatedCount = 0;
  let unchangedCount = 0;
  const skippedOverride: Array<{ studentId: string; score: number; sourceScore: number }> = [];
  let skippedNotInClass = 0;
  for (const item of scores) {
    if (!rosterIds.has(item.studentId)) {
      skippedNotInClass++;
      continue;
    }
    const score = Math.round(Math.min(item.score, maxScore) * 100) / 100;
    const before = await db.query(
      `SELECT score, is_override AS "isOverride" FROM grade_entries
       WHERE component_id = $1 AND student_id = $2`,
      [component.id, item.studentId],
    );
    const old = before.rows[0] as Record<string, unknown> | undefined;
    if (old?.isOverride) {
      // Catat nilai sumber terbaru tanpa menimpa nilai manual guru.
      await db.query(
        `UPDATE grade_entries SET source_score = $1, source_synced_at = now(),
                updated_at = now()
         WHERE component_id = $2 AND student_id = $3`,
        [score, component.id, item.studentId],
      );
      skippedOverride.push({
        studentId: item.studentId,
        score: Number(old.score), sourceScore: score,
      });
      continue;
    }
    const oldScore = old?.score === null || old?.score === undefined
      ? null : Number(old.score);
    await db.query(
      `INSERT INTO grade_entries
         (component_id, student_id, score, entered_by, is_override,
          source_score, source_synced_at)
       VALUES ($1, $2, $3, $4, FALSE, $3, now())
       ON CONFLICT (component_id, student_id) DO UPDATE SET
         score = EXCLUDED.score, entered_by = EXCLUDED.entered_by,
         source_score = EXCLUDED.source_score,
         source_synced_at = now(), updated_at = now()`,
      [component.id, item.studentId, score, user.id],
    );
    if (!old) insertedCount++;
    else if (oldScore !== score) updatedCount++;
    else unchangedCount++;
  }

  const report = {
    component, created, source, sourceId,
    inserted: insertedCount, updated: updatedCount, unchanged: unchangedCount,
    skippedOverride, skippedNotInClass, needsManualGrading,
    gradedInSource: scores.length,
  };
  await auditGrade(db, user, scope, 'sync_component', 'grade_component',
    component.id, null,
    { source, sourceId, created, inserted: insertedCount, updated: updatedCount,
      unchanged: unchangedCount,
      skippedOverride: skippedOverride.map((item) => item.studentId),
      needsManualGrading });
  return report;
}

/* ---------- Impor nilai per komponen (Excel/CSV) ---------- */

const IMPORT_HEADERS = ['nisn', 'nis', 'nama', 'nilai', 'catatan'];

function normalizeImportHeader(header: string): string {
  const key = header.trim().toLowerCase()
    .replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  const aliases: Record<string, string> = {
    nisn: 'nisn', nis: 'nis', nama: 'nama', nama_siswa: 'nama',
    nilai: 'nilai', score: 'nilai', catatan: 'catatan', note: 'catatan',
  };
  return aliases[key] ?? key;
}

async function parseGradeUpload(
  buffer: Buffer, format: string, filename: string,
): Promise<string[][]> {
  const isExcel = format === 'xlsx' || /\.xlsx$/i.test(filename);
  try {
    return isExcel ? await readExcelRows(buffer) : parseCsv(buffer.toString('utf8'));
  } catch {
    throw new ApiError(
      400, 'invalid_file',
      'Berkas tidak bisa dibaca. Gunakan template CSV atau Excel (.xlsx) impor nilai.',
    );
  }
}

interface GradeImportRow {
  rowNumber: number;
  data: Record<string, string>;
  valid: boolean;
  errors: string[];
  studentId: string | null;
  studentName: string | null;
  score: number | null;
}

async function buildGradeImport(
  db: Db, user: CurrentUser, componentId: string,
  buffer: Buffer, format: string, filename: string,
): Promise<{ scope: GradeScope; component: ComponentRow; rows: GradeImportRow[] }> {
  const found = await componentOrThrow(db, componentId);
  const scope = await resolveGradeScope(
    db, user, found.classId, found.subjectId, found.semesterId, 'write',
  );
  assertNotLocked(await loadSettings(db, scope));
  const rows = await parseGradeUpload(buffer, format, filename);
  if (rows.length === 0) {
    throw new ApiError(400, 'invalid_file', 'Berkas kosong. Gunakan template impor nilai.');
  }
  const headers = rows[0].map(normalizeImportHeader);
  if (!headers.includes('nilai') ||
      !(headers.includes('nisn') || headers.includes('nis') || headers.includes('nama'))) {
    throw new ApiError(
      400, 'invalid_file',
      'Kolom wajib tidak ditemukan: perlu kolom "nilai" dan salah satu dari "nisn", "nis", "nama". Gunakan template impor nilai.',
    );
  }
  const records = rows.slice(1);
  if (records.length > 2000) {
    throw new ApiError(400, 'invalid_file', 'Maksimal 2.000 baris per impor. Pecah berkasnya.');
  }
  const roster = await loadRoster(db, scope.classRow.id, scope.semesterId);
  const byNisn = new Map(roster.filter((s) => s.nisn).map((s) => [s.nisn as string, s]));
  const byNis = new Map(roster.filter((s) => s.nis).map((s) => [s.nis as string, s]));
  const byName = new Map<string, RosterStudent[]>();
  for (const student of roster) {
    const key = student.studentName.trim().toLowerCase();
    byName.set(key, [...(byName.get(key) ?? []), student]);
  }
  const seen = new Set<string>();
  const previewRows: GradeImportRow[] = records.map((row, index) => {
    const data: Record<string, string> = {};
    headers.forEach((header, column) => {
      data[header] = (row[column] ?? '').trim();
    });
    const errors: string[] = [];
    let student: RosterStudent | undefined;
    if (data.nisn) student = byNisn.get(data.nisn);
    if (!student && data.nis) student = byNis.get(data.nis);
    if (!student && data.nama) {
      const matches = byName.get(data.nama.trim().toLowerCase()) ?? [];
      if (matches.length === 1) student = matches[0];
      else if (matches.length > 1) {
        errors.push(`Nama "${data.nama}" dipakai lebih dari satu siswa di rombel ini; pakai NISN/NIS.`);
      }
    }
    if (!student && errors.length === 0) {
      errors.push('Siswa tidak ditemukan di rombel ini (cek NISN/NIS/nama).');
    }
    if (student && seen.has(student.studentId)) {
      errors.push(`Siswa ${student.studentName} muncul lebih dari sekali di berkas ini.`);
    }
    if (student) seen.add(student.studentId);
    let score: number | null = null;
    if (data.nilai === '' || data.nilai === undefined) {
      errors.push('Nilai kosong.');
    } else {
      score = parseNumber(data.nilai);
      if (score === null) errors.push(`Nilai "${data.nilai}" bukan angka.`);
      else if (score < 0 || score > found.component.maxScore) {
        errors.push(`Nilai ${score} di luar rentang 0-${found.component.maxScore}.`);
        score = null;
      } else {
        score = Math.round(score * 100) / 100;
      }
    }
    return {
      rowNumber: index + 2, data, valid: errors.length === 0, errors,
      studentId: student?.studentId ?? null,
      studentName: student?.studentName ?? null, score,
    };
  });
  return { scope, component: found.component, rows: previewRows };
}

export async function importEntriesPreview(
  db: Db, user: CurrentUser, componentId: string,
  buffer: Buffer, format: string, filename: string,
) {
  const preview = await buildGradeImport(db, user, componentId, buffer, format, filename);
  return {
    component: preview.component,
    summary: {
      total: preview.rows.length,
      valid: preview.rows.filter((row) => row.valid).length,
      invalid: preview.rows.filter((row) => !row.valid).length,
    },
    rows: preview.rows,
  };
}

export async function importEntriesConfirm(
  db: Db, user: CurrentUser, componentId: string,
  buffer: Buffer, format: string, filename: string,
) {
  const preview = await buildGradeImport(db, user, componentId, buffer, format, filename);
  let saved = 0;
  for (const row of preview.rows) {
    if (!row.valid || !row.studentId || row.score === null) continue;
    const { oldScore } = await saveEntry(
      db, user, preview.scope, preview.component, row.studentId, row.score,
      nullableStr(row.data.catatan), undefined,
    );
    if (oldScore !== row.score) {
      await auditGrade(db, user, preview.scope, 'import_entry', 'grade_entry', null,
        { componentId, score: oldScore },
        { componentId, score: row.score, rowNumber: row.rowNumber },
        { studentId: row.studentId });
    }
    saved++;
  }
  return {
    component: preview.component,
    summary: {
      total: preview.rows.length, saved,
      invalid: preview.rows.filter((row) => !row.valid).length,
    },
    rows: preview.rows,
  };
}

export async function gradeImportTemplate(
  db: Db, user: CurrentUser, url: URL,
): Promise<{ buffer: Buffer; contentType: string; filename: string }> {
  const format = url.searchParams.get('format') ?? 'csv';
  let rows: string[][] = [['0000000001', 'MI-001', 'Ananda Contoh Satu', '85', '']];
  const classId = str(url.searchParams.get('classId'));
  const subjectId = str(url.searchParams.get('subjectId'));
  if (classId && subjectId) {
    const scope = await resolveGradeScope(
      db, user, classId, subjectId, url.searchParams.get('semesterId'), 'read',
    );
    rows = (await loadRoster(db, scope.classRow.id)).map((student) => [
      student.nisn ?? '', student.nis ?? '', student.studentName, '', '',
    ]);
  } else if (user.role === 'treasurer' || user.role === 'student' || user.role === 'guardian') {
    throw new ApiError(403, 'forbidden', 'Peran Anda tidak diizinkan mengunduh template impor nilai.');
  }
  if (format === 'xlsx') {
    return {
      buffer: await writeExcelSheets([{
        name: 'Impor Nilai',
        rows: [IMPORT_HEADERS, ...rows] as ExcelCell[][],
      }]),
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      filename: 'template-impor-nilai.xlsx',
    };
  }
  return {
    buffer: Buffer.from(toCsv(IMPORT_HEADERS, rows), 'utf8'),
    contentType: 'text/csv; charset=utf-8',
    filename: 'template-impor-nilai.csv',
  };
}

/* ---------- Ekspor bawaan per mapel (BUKAN format resmi RDM) ---------- */

/** Nilai efektif untuk ekspor: snapshot bila terbit/terkunci, selain itu live. */
export function effectiveForExport(student: StudentGrade): {
  finalScore: number | null; predicate: string | null;
  belowKktp: boolean; incomplete: boolean; fromSnapshot: boolean;
} {
  if (student.snapshot && (student.snapshot.published || student.snapshot.lockedAt)) {
    const effective = student.snapshot.finalAfterRemedial ?? student.snapshot.finalScore;
    return {
      finalScore: effective,
      predicate: student.snapshot.predicate,
      belowKktp: student.snapshot.belowKktp,
      incomplete: student.snapshot.incomplete,
      fromSnapshot: true,
    };
  }
  return {
    finalScore: student.effectiveScore,
    predicate: student.predicate,
    belowKktp: student.belowKktp,
    incomplete: student.incomplete,
    fromSnapshot: false,
  };
}

export async function exportGradebookDefault(
  db: Db, user: CurrentUser, url: URL,
): Promise<{ buffer: Buffer; contentType: string; filename: string }> {
  const query = scopeFromQuery(url);
  const scope = await resolveGradeScope(
    db, user, query.classId, query.subjectId, query.semesterId, 'read',
  );
  const gb = await computeGradebook(db, scope);
  const format = url.searchParams.get('format') ?? 'xlsx';
  const headers = [
    'nisn', 'nis', 'nama', 'rombel',
    ...gb.components.map((component) =>
      component.status === 'draft' ? `${component.name} (draf)` : component.name),
    'nilai_akhir', 'predikat', 'deskripsi', 'keterangan',
  ];
  const rows: ExcelCell[][] = gb.students.map((student) => {
    const effective = effectiveForExport(student);
    const notes = [
      effective.belowKktp ? `Di bawah KKTP ${gb.settings.kktp}` : '',
      effective.incomplete ? 'Belum lengkap' : '',
      student.remedialScore !== null ? `Remedial ${student.remedialScore}` : '',
    ].filter(Boolean).join('; ');
    return [
      student.nisn ?? '', student.nis ?? '', student.studentName,
      scope.classRow.name,
      ...gb.components.map((component) => student.entries[component.id]?.score ?? null),
      effective.finalScore, effective.predicate ?? '',
      student.description ?? '', notes,
    ];
  });
  const base = `buku-nilai-${scope.subject.code}-${scope.classRow.name}`
    .replace(/[^a-zA-Z0-9-]+/g, '-');
  await auditGrade(db, user, scope, 'export_default', 'gradebook', null, null,
    { format, rows: rows.length, snapshotStale: gb.snapshotStale });
  if (format === 'csv') {
    return {
      buffer: Buffer.from(toCsv(headers, rows), 'utf8'),
      contentType: 'text/csv; charset=utf-8',
      filename: `${base}.csv`,
    };
  }
  return {
    buffer: await writeExcelSheets([{
      name: `${scope.subject.code} ${scope.classRow.name}`,
      rows: [headers, ...rows],
    }]),
    contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    filename: `${base}.xlsx`,
  };
}

/* ---------- Leger rombel dan rekap per siswa ---------- */

async function subjectsForClass(
  db: Db, classId: string, semesterId: string,
): Promise<Array<{ id: string; code: string; name: string; category: string }>> {
  const result = await db.query(
    `SELECT DISTINCT s.id, s.code, s.name, s.category FROM subjects s
     WHERE s.is_active AND s.id IN (
       SELECT subject_id FROM teaching_assignments WHERE class_id = $1
       UNION SELECT subject_id FROM schedule_slots WHERE class_id = $1
       UNION SELECT subject_id FROM grade_components
              WHERE class_id = $1 AND semester_id = $2
       UNION SELECT subject_id FROM grade_settings
              WHERE class_id = $1 AND semester_id = $2
       UNION SELECT subject_id FROM final_grades
              WHERE class_id = $1 AND semester_id = $2
     )
     ORDER BY s.name`,
    [classId, semesterId],
  );
  return result.rows as Array<{ id: string; code: string; name: string; category: string }>;
}

export async function getLeger(db: Db, user: CurrentUser, url: URL) {
  const classId = str(url.searchParams.get('classId'));
  if (!classId) throw new ApiError(400, 'validation', 'classId wajib diisi.');
  const classScope = await resolveClassScope(
    db, user, classId, url.searchParams.get('semesterId'),
  );
  const subjects = await subjectsForClass(db, classId, classScope.semesterId);
  const roster = await loadRoster(db, classId, classScope.semesterId);
  const byStudent = new Map(roster.map((student) => [student.studentId, {
    ...student,
    subjects: {} as Record<string, Record<string, unknown>>,
    average: null as number | null,
    belowKktpCount: 0,
    incompleteCount: 0,
  }]));
  const subjectViews: Array<Record<string, unknown>> = [];
  for (const subject of subjects) {
    // Leger dibaca wali/admin/kepala/waka; hitung langsung tanpa guard
    // per mapel karena guard rombel sudah ditegakkan di atas.
    const scope: GradeScope = {
      classRow: classScope.classRow,
      subject: await subjectOrThrow(db, subject.id),
      semesterId: classScope.semesterId,
      unitId: classScope.unitId, institutionId: classScope.institutionId,
      teacherId: null, isHomeroom: user.role === 'teacher', canWrite: false,
    };
    const gb = await computeGradebook(db, scope);
    subjectViews.push({
      ...subject,
      kktp: gb.settings.kktp,
      published: Boolean(gb.settings.publishedAt),
      locked: Boolean(gb.settings.lockedAt),
      snapshotStale: gb.snapshotStale,
      belowKktp: gb.students.filter((s) => effectiveForExport(s).belowKktp).length,
    });
    for (const student of gb.students) {
      const row = byStudent.get(student.studentId);
      if (!row) continue;
      const effective = effectiveForExport(student);
      row.subjects[subject.id] = {
        finalScore: effective.finalScore,
        predicate: effective.predicate,
        belowKktp: effective.belowKktp,
        incomplete: effective.incomplete,
        published: Boolean(gb.settings.publishedAt),
        remedialScore: student.remedialScore,
      };
      if (effective.belowKktp) row.belowKktpCount++;
      if (effective.incomplete) row.incompleteCount++;
    }
  }
  const students = [...byStudent.values()].map((row) => {
    const finals = Object.values(row.subjects)
      .map((subject) => subject.finalScore as number | null)
      .filter((score): score is number => score !== null);
    return {
      ...row,
      average: finals.length
        ? Math.round((finals.reduce((sum, score) => sum + score, 0) / finals.length) * 100) / 100
        : null,
    };
  });
  return {
    class: {
      id: classScope.classRow.id, name: classScope.classRow.name,
      gradeLevel: classScope.classRow.grade_level, unitId: classScope.unitId,
      unitLevel: classScope.classRow.unit_level,
    },
    semesterId: classScope.semesterId,
    subjects: subjectViews,
    students,
  };
}

async function studentClassRow(
  db: Db,
  studentId: string,
  semesterIdInput?: unknown,
) {
  if (!isUuid(studentId)) {
    throw new ApiError(404, 'not_found', 'Siswa tidak ditemukan.');
  }
  // Dengan semesterId, rombel siswa pada tahun ajaran semester itu yang
  // dipakai (termasuk keanggotaan moved setelah promosi), bukan rombel
  // aktif sekarang. Semester tidak dikenal tetap ditolak resolveSemesterId
  // di buildStudentRecap; di sini cukup dicocokkan tahun ajarannya.
  const semesterId = nullableStr(semesterIdInput);
  const result = await db.query(
    `SELECT st.id AS "studentId", st.full_name AS "studentName", st.nisn, st.nis,
            st.unit_id AS "unitId", cs.class_id AS "classId"
     FROM students st
     LEFT JOIN class_students cs
       ON cs.student_id = st.id
      AND ($2::uuid IS NULL AND cs.status = 'active'
           OR $2::uuid IS NOT NULL AND cs.class_id IN (
             SELECT c.id FROM classes c
             JOIN semesters sem ON sem.academic_year_id = c.academic_year_id
             WHERE sem.id = $2::uuid))
     WHERE st.id = $1
     ORDER BY cs.joined_at DESC LIMIT 1`,
    [studentId, semesterId && isUuid(semesterId) ? semesterId : null],
  );
  if (!result.rows[0]) throw new ApiError(404, 'not_found', 'Siswa tidak ditemukan.');
  const row = result.rows[0] as Record<string, unknown>;
  // semesterId tidak valid: jangan diam-diam memakai rombel aktif.
  if (semesterId && !isUuid(semesterId)) {
    throw new ApiError(404, 'not_found', 'Semester tidak ditemukan.');
  }
  if (semesterId && !row.classId) {
    const semester = await db.query(
      'SELECT id FROM semesters WHERE id = $1',
      [semesterId],
    );
    if (!semester.rows[0]) {
      throw new ApiError(404, 'not_found', 'Semester tidak ditemukan.');
    }
  }
  return row;
}

/**
 * Rekap satu siswa semua mapel. publishedOnly=TRUE untuk siswa/orang tua:
 * hanya snapshot terbit + rincian komponen published; mapel yang belum
 * diterbitkan tidak muncul sama sekali (tidak bocor draf).
 */
async function buildStudentRecap(
  db: Db,
  student: Record<string, unknown>,
  semesterIdInput: unknown,
  publishedOnly: boolean,
) {
  const classId = student.classId as string | null;
  if (!classId) {
    return {
      student: {
        studentId: student.studentId, studentName: student.studentName,
        nisn: student.nisn, nis: student.nis, classId: null, className: null,
      },
      semesterId: null, subjects: [], average: null,
    };
  }
  const classRow = await classOrThrow(db, classId);
  const semesterId = await resolveSemesterId(db, classRow, semesterIdInput);
  const unit = await db.query<{ institution_id: string }>(
    'SELECT institution_id FROM units WHERE id = $1', [classRow.unit_id],
  );
  const subjects = await subjectsForClass(db, classId, semesterId);
  const subjectViews: Array<Record<string, unknown>> = [];
  for (const subject of subjects) {
    const scope: GradeScope = {
      classRow, subject: await subjectOrThrow(db, subject.id), semesterId,
      unitId: classRow.unit_id,
      institutionId: unit.rows[0]?.institution_id ?? '',
      teacherId: null, isHomeroom: false, canWrite: false,
    };
    const gb = await computeGradebook(db, scope);
    const mine = gb.students.find((item) => item.studentId === student.studentId);
    if (!mine) continue;
    if (publishedOnly && !(mine.snapshot?.published)) continue;
    const effective = effectiveForExport(mine);
    const visibleComponents = publishedOnly
      ? gb.components.filter((component) => component.status === 'published')
      : gb.components;
    subjectViews.push({
      subjectId: subject.id, subjectCode: subject.code,
      subjectName: subject.name, subjectCategory: subject.category,
      kktp: gb.settings.kktp,
      published: Boolean(gb.settings.publishedAt),
      locked: Boolean(gb.settings.lockedAt),
      finalScore: publishedOnly
        ? (mine.snapshot!.finalAfterRemedial ?? mine.snapshot!.finalScore)
        : effective.finalScore,
      predicate: publishedOnly ? mine.snapshot!.predicate : effective.predicate,
      belowKktp: publishedOnly ? mine.snapshot!.belowKktp : effective.belowKktp,
      incomplete: publishedOnly ? mine.snapshot!.incomplete : effective.incomplete,
      remedialScore: mine.remedialScore,
      description: mine.description,
      components: visibleComponents.map((component) => ({
        componentId: component.id, name: component.name, kind: component.kind,
        kindLabel: component.kindLabel, weight: component.weight,
        maxScore: component.maxScore, status: component.status,
        tpLabel: component.tpLabel,
        kktp: component.kktp ?? gb.settings.kktp,
        score: mine.entries[component.id]?.score ?? null,
        normalized: mine.entries[component.id]?.normalized ?? null,
      })),
    });
  }
  const finals = subjectViews
    .map((subject) => subject.finalScore as number | null)
    .filter((score): score is number => score !== null);
  return {
    student: {
      studentId: student.studentId, studentName: student.studentName,
      nisn: student.nisn, nis: student.nis,
      classId, className: classRow.name, unitId: classRow.unit_id,
      unitLevel: classRow.unit_level, gradeLevel: classRow.grade_level,
    },
    semesterId,
    subjects: subjectViews,
    average: finals.length
      ? Math.round((finals.reduce((sum, score) => sum + score, 0) / finals.length) * 100) / 100
      : null,
  };
}

export async function getStudentRecap(
  db: Db, user: CurrentUser, studentId: string, url: URL,
) {
  if (user.role === 'treasurer') {
    throw new ApiError(403, 'forbidden', 'Bendahara tidak memiliki akses buku nilai.');
  }
  const semesterId = url.searchParams.get('semesterId');
  if (semesterId) await resolveSemester(db, user, semesterId);
  const student = await studentClassRow(db, studentId, semesterId);
  if (user.role === 'student' || user.role === 'guardian') {
    const linked = await linkedStudentIds(db, user);
    if (!linked.includes(studentId)) {
      throw new ApiError(
        403, 'forbidden',
        user.role === 'student'
          ? 'Anda hanya bisa melihat nilai Anda sendiri.'
          : 'Anda hanya bisa melihat nilai anak Anda.',
      );
    }
    return buildStudentRecap(db, student, semesterId, true);
  }
  if (isAdmin(user) || isReadOnlyStaff(user)) {
    await assertStaffUnitVisible(db, user, student.unitId as string);
    return buildStudentRecap(db, student, semesterId, false);
  }
  // Guru: hanya wali kelas rombel siswa ini (rekap semua mapel).
  const teacherId = await requireTeacherId(db, user);
  const classId = student.classId as string | null;
  if (!classId) throw new ApiError(403, 'forbidden', 'Siswa ini belum punya rombel aktif.');
  const classRow = await classOrThrow(db, classId);
  if (classRow.homeroom_teacher_id !== teacherId) {
    throw new ApiError(
      403, 'forbidden',
      'Rekap semua mata pelajaran hanya untuk wali kelas siswa ini; guru mapel membuka buku nilai mapelnya.',
    );
  }
  return buildStudentRecap(db, student, semesterId, false);
}

/** Nilai terbit untuk siswa (dirinya) dan orang tua (anak-anaknya). */
export async function getMyGrades(db: Db, user: CurrentUser, url: URL) {
  if (user.role !== 'student' && user.role !== 'guardian') {
    throw new ApiError(
      403, 'forbidden',
      'Endpoint ini untuk siswa dan orang tua. Staf memakai buku nilai/leger/rekap siswa.',
    );
  }
  const linked = await linkedStudentIds(db, user);
  const wanted = str(url.searchParams.get('studentId'));
  const studentIds = wanted ? linked.filter((id) => id === wanted) : linked;
  if (wanted && studentIds.length === 0) {
    throw new ApiError(
      403, 'forbidden',
      user.role === 'student'
        ? 'Anda hanya bisa melihat nilai Anda sendiri.'
        : 'Siswa itu bukan anak Anda.',
    );
  }
  const semesterId = url.searchParams.get('semesterId');
  if (semesterId) await resolveSemester(db, user, semesterId);
  const data = [];
  for (const studentId of studentIds) {
    data.push(await buildStudentRecap(
      db, await studentClassRow(db, studentId, semesterId), semesterId, true,
    ));
  }
  return { data };
}

export async function listGradeAudit(db: Db, user: CurrentUser, url: URL) {
  const query = scopeFromQuery(url);
  const scope = await resolveGradeScope(
    db, user, query.classId, query.subjectId, query.semesterId, 'read',
  );
  const limit = Math.min(200, Math.max(1, Number(url.searchParams.get('limit') ?? 50) || 50));
  const result = await db.query(
    `SELECT ga.id, ga.action, ga.entity_type AS "entityType",
            ga.entity_id AS "entityId", ga.student_id AS "studentId",
            st.full_name AS "studentName",
            ga.old_data AS "oldData", ga.new_data AS "newData",
            ga.reason, ga.created_at AS "createdAt",
            u.display_name AS "actorName", u.role AS "actorRole"
     FROM grade_audit_logs ga
     LEFT JOIN users u ON u.id = ga.actor_user_id
     LEFT JOIN students st ON st.id = ga.student_id
     WHERE ga.class_id = $1 AND ga.subject_id = $2 AND ga.semester_id = $3
     ORDER BY ga.created_at DESC LIMIT $4`,
    [scope.classRow.id, scope.subject.id, scope.semesterId, limit],
  );
  return { data: result.rows, semesterId: scope.semesterId };
}

export { teacherIdOf };

/* ---------- Service data nilai akhir (sumber tunggal untuk ekspor) ---------- */

export interface CollectedFinalGrade {
  studentId: string;
  studentName: string;
  nisn: string | null;
  nis: string | null;
  className: string;
  /** Nilai akhir efektif skala 0-100 (snapshot terbit/terkunci, selain itu live). */
  finalScore: number | null;
  predicate: string | null;
  description: string | null;
  belowKktp: boolean;
  incomplete: boolean;
  remedialScore: number | null;
  fromSnapshot: boolean;
  /** Nilai SAS ternormalisasi 0-100, null bila belum ada komponen SAS terbit. */
  sasScore: number | null;
  componentScores: Record<string, {
    componentId: string;
    name: string;
    kind: string;
    tpLabel: string | null;
    kktp: number;
    score: number | null;
    normalized: number | null;
  }>;
}

export interface CollectedFinalGrades {
  scope: GradeScope;
  settings: GradeSettings;
  components: ComponentRow[];
  students: CollectedFinalGrade[];
  snapshotStale: boolean;
  published: boolean;
  locked: boolean;
}

/**
 * Pengumpulan data nilai akhir satu rombel+mapel+semester, terpisah dari
 * penulisan berkas apa pun. Ekspor template RDM dan ekspor bawaan memakai
 * service ini; adapter masa depan (mis. bridge RDM fase terpisah, setelah
 * ada database staging RDM sungguhan untuk dipetakan) memakai sumber data
 * yang sama tanpa mengubah logika hitung/guard/snapshot di sini.
 * Semua nilai akhir dan nilai komponen ternormalisasi berada di skala
 * 0-100; nilai mentah di luar rentang komponen ditolak saat entri/impor.
 */
export async function collectFinalGrades(
  db: Db, scope: GradeScope,
): Promise<CollectedFinalGrades> {
  const gb = await computeGradebook(db, scope);
  const sasComponents = gb.components.filter(
    (component) => component.kind === 'sas' && component.status === 'published',
  );
  const sasComponent = sasComponents[sasComponents.length - 1] ?? null;
  const students = gb.students.map((student) => {
    const effective = effectiveForExport(student);
    const componentScores: CollectedFinalGrade['componentScores'] = {};
    for (const component of gb.components) {
      const cell = student.entries[component.id];
      componentScores[component.id] = {
        componentId: component.id,
        name: component.name,
        kind: component.kind,
        tpLabel: component.tpLabel,
        kktp: component.kktp ?? gb.settings.kktp,
        score: cell?.score ?? null,
        normalized: cell?.normalized === null || cell?.normalized === undefined
          ? null : roundScore(cell.normalized, gb.settings.rounding),
      };
    }
    return {
      studentId: student.studentId,
      studentName: student.studentName,
      nisn: student.nisn,
      nis: student.nis,
      className: scope.classRow.name,
      finalScore: effective.finalScore,
      predicate: effective.predicate,
      description: student.description,
      belowKktp: effective.belowKktp,
      incomplete: effective.incomplete,
      remedialScore: student.remedialScore,
      fromSnapshot: effective.fromSnapshot,
      sasScore: sasComponent
        ? componentScores[sasComponent.id]?.normalized ?? null
        : null,
      componentScores,
    };
  });
  return {
    scope,
    settings: gb.settings,
    components: gb.components,
    students,
    snapshotStale: gb.snapshotStale,
    published: Boolean(gb.settings.publishedAt),
    locked: Boolean(gb.settings.lockedAt),
  };
}
