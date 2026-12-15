import crypto from 'node:crypto';
import { audit, requireRole, type CurrentUser } from './auth';
import {
  answerIsEmpty,
  assertCanReadBank,
  scoreAnswer,
  validateAnswerShape,
  QUESTION_TYPES,
  type BankRow,
} from './bankSoal';
import { toCsv } from './csv';
import type { Db } from './db';
import { writeExcel } from './excel';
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
import { bool, num, validDateTime } from './pembelajaran';
import {
  activeClassesOfStudents,
  assertCanModifyOwned,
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
} from './scope';
import {
  resolveSemesterFromUrl,
  timestampInSemesterSql,
} from './semester';

/*
 * CBT: ujian terjadwal per rombel (bisa multi-rombel).
 *
 * - Soal dipilih manual dan/atau acak N dari bank, lalu di-snapshot ke
 *   exam_questions saat ujian disusun; bank berubah tidak mengubah ujian.
 * - Terbit menghasilkan token masuk. Siswa masuk dengan token dalam jendela
 *   starts_at..ends_at; satu sesi per siswa per ujian.
 * - Urutan soal/pilihan diacak deterministik per sesi (seed dari id sesi)
 *   dan dibekukan di exam_sessions, jadi refresh/putus melanjutkan urutan
 *   yang sama. Autosave per soal; waktu habis menutup sesi di server saat
 *   diakses dan jawaban tersimpan tetap dinilai.
 * - Kunci jawaban tidak pernah dikirim ke siswa sebelum kebijakan
 *   show_result mengizinkan (immediate/after_close/never).
 * - Koreksi objektif otomatis (lihat bankSoal.scoreAnswer); essay dinilai
 *   guru lalu total dihitung ulang. exam_events mencatat blur/keluar tab
 *   dari klien untuk dilihat guru (catatan, bukan bukti pasti).
 */

const STAFF_READ = [
  'system_admin', 'madrasah_admin', 'principal', 'vice_curriculum', 'teacher',
] as const;
const SHOW_RESULTS = ['immediate', 'after_close', 'never'];
const EVENT_KINDS = [
  'blur', 'focus', 'visibility_hidden', 'visibility_visible',
  'fullscreen_exit', 'copy', 'paste', 'other',
];

function validation(message: string, field?: string): ApiError {
  return new ApiError(400, 'validation', message, field ? { [field]: message } : undefined);
}

/** PRNG deterministik (mulberry32) dari seed teks. */
export function seededShuffle<T>(items: T[], seedText: string): T[] {
  const hash = crypto.createHash('sha256').update(seedText).digest();
  let state = hash.readUInt32LE(0) || 1;
  const random = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

const EXAM_SELECT = `
  e.id, e.institution_id AS "institutionId", e.unit_id AS "unitId",
  u.name AS "unitName", u.level AS "unitLevel",
  e.subject_id AS "subjectId", sub.name AS "subjectName", sub.code AS "subjectCode",
  sub.category AS "subjectCategory",
  e.teacher_id AS "teacherId", t.full_name AS "teacherName",
  e.created_by AS "createdBy", e.title, e.description, e.status,
  e.starts_at AS "startsAt", e.ends_at AS "endsAt",
  e.duration_minutes AS "durationMinutes", e.token,
  e.shuffle_questions AS "shuffleQuestions",
  e.shuffle_options AS "shuffleOptions",
  e.show_result AS "showResult",
  e.published_at AS "publishedAt", e.closed_at AS "closedAt",
  (SELECT count(*) FROM exam_questions eq WHERE eq.exam_id = e.id) AS "questionCount",
  (SELECT COALESCE(json_agg(json_build_object(
      'id', c.id, 'name', c.name, 'gradeLevel', c.grade_level) ORDER BY c.name), '[]'::json)
   FROM exam_classes ec JOIN classes c ON c.id = ec.class_id
   WHERE ec.exam_id = e.id) AS classes,
  e.created_at AS "createdAt", e.updated_at AS "updatedAt"`;
const EXAM_FROM = `
  FROM exams e
  JOIN units u ON u.id = e.unit_id
  JOIN subjects sub ON sub.id = e.subject_id
  LEFT JOIN teachers t ON t.id = e.teacher_id`;

export interface ExamRow extends Record<string, unknown> {
  id: string;
  unitId: string;
  unitLevel: string;
  subjectId: string;
  teacherId: string | null;
  createdBy: string | null;
  status: string;
  startsAt: string;
  endsAt: string;
  durationMinutes: number;
  token: string | null;
  shuffleQuestions: boolean;
  shuffleOptions: boolean;
  showResult: string;
  questionCount: string | number;
  classes: Array<{ id: string; name: string; gradeLevel: number }>;
}

async function examOrThrow(db: Db, id: string): Promise<ExamRow> {
  if (!isUuid(id)) throw new ApiError(404, 'not_found', 'Ujian tidak ditemukan.');
  const result = await db.query(`SELECT ${EXAM_SELECT} ${EXAM_FROM} WHERE e.id = $1`, [id]);
  if (!result.rows[0]) throw new ApiError(404, 'not_found', 'Ujian tidak ditemukan.');
  return result.rows[0] as ExamRow;
}

function examPhase(exam: ExamRow, now = new Date()): string {
  if (exam.status === 'draft') return 'draft';
  if (exam.status === 'closed') return 'closed';
  if (now.getTime() < new Date(exam.startsAt).getTime()) return 'scheduled';
  if (now.getTime() > new Date(exam.endsAt).getTime()) return 'ended';
  return 'open';
}

/** Bentuk ujian untuk staf (termasuk token) atau siswa/orang tua (tanpa token). */
function normalizeExam(exam: ExamRow, includeToken: boolean): Record<string, unknown> {
  const { token, ...rest } = exam;
  return {
    ...rest,
    questionCount: Number(exam.questionCount),
    phase: examPhase(exam),
    ...(includeToken ? { token } : {}),
  };
}

async function examClassIds(db: Db, examId: string): Promise<string[]> {
  const result = await db.query<{ class_id: string }>(
    'SELECT class_id FROM exam_classes WHERE exam_id = $1',
    [examId],
  );
  return result.rows.map((row) => row.class_id);
}

async function assertCanReadExamStaff(
  db: Db,
  user: CurrentUser,
  exam: ExamRow,
): Promise<void> {
  if (isAdmin(user) || isReadOnlyStaff(user)) {
    await assertStaffUnitVisible(db, user, exam.unitId);
    return;
  }
  if (user.role === 'teacher') {
    const teacherId = await requireTeacherId(db, user);
    if (exam.createdBy === user.id || exam.teacherId === teacherId) return;
    for (const classId of await examClassIds(db, exam.id)) {
      if (await teacherTeachesClassSubject(db, teacherId, classId, exam.subjectId)) return;
    }
    throw new ApiError(403, 'forbidden', 'Ujian ini bukan ujian kelas/mapel Anda.');
  }
  throw new ApiError(403, 'forbidden', 'Peran Anda tidak diizinkan melihat ujian ini.');
}

async function examAcademicYearId(
  db: Db,
  exam: ExamRow,
): Promise<string | null> {
  const result = await db.query<{ academic_year_id: string }>(
    `SELECT c.academic_year_id FROM exam_classes ec
     JOIN classes c ON c.id = ec.class_id
     WHERE ec.exam_id = $1 LIMIT 1`,
    [exam.id],
  );
  return result.rows[0]?.academic_year_id ?? null;
}

async function assertStudentInExam(
  db: Db,
  user: CurrentUser,
  exam: ExamRow,
  historical = false,
): Promise<string[]> {
  const linked = await linkedStudentIds(db, user);
  // Membaca ujian/hasil semester lampau boleh dari rombel lama sendiri;
  // masuk ujian (historical=false) tetap hanya rombel aktif.
  const classes = historical
    ? await activeClassesOfStudents(db, linked, await examAcademicYearId(db, exam))
    : await activeClassesOfStudents(db, linked);
  const examClasses = new Set(await examClassIds(db, exam.id));
  const mine = classes
    .filter((row) => examClasses.has(row.class_id))
    .map((row) => row.student_id);
  if (mine.length === 0) {
    throw new ApiError(
      403,
      'forbidden',
      user.role === 'student'
        ? 'Ujian ini bukan untuk rombel Anda.'
        : 'Ujian ini bukan untuk rombel anak Anda.',
    );
  }
  return [...new Set(mine)];
}

/* ---------- Susun ujian ---------- */

interface ExamPayload {
  subjectId: string;
  title: string;
  description: string | null;
  startsAt: string;
  endsAt: string;
  durationMinutes: number;
  shuffleQuestions: boolean;
  shuffleOptions: boolean;
  showResult: string;
}

function examPayload(body: Record<string, unknown>, existing?: ExamRow): ExamPayload {
  const pick = (key: string) => (body[key] === undefined ? existing?.[key] : body[key]);
  const startsAt = validDateTime(pick('startsAt'), 'startsAt', 'Waktu mulai ujian');
  const endsAt = validDateTime(pick('endsAt'), 'endsAt', 'Waktu selesai ujian');
  if (new Date(endsAt).getTime() <= new Date(startsAt).getTime()) {
    throw validation('Waktu selesai harus setelah waktu mulai.', 'endsAt');
  }
  const duration = num(pick('durationMinutes') ?? 60);
  if (duration === null || !Number.isInteger(duration) || duration < 1 || duration > 600) {
    throw validation('Durasi ujian harus 1–600 menit.', 'durationMinutes');
  }
  const showResult = str(pick('showResult') ?? 'after_close');
  if (!SHOW_RESULTS.includes(showResult)) {
    throw validation('Kebijakan hasil harus immediate, after_close, atau never.', 'showResult');
  }
  return {
    subjectId: requiredStr(pick('subjectId'), 'subjectId', 'Mata pelajaran'),
    title: requiredStr(pick('title'), 'title', 'Judul ujian'),
    description: nullableStr(pick('description')),
    startsAt,
    endsAt,
    durationMinutes: duration,
    shuffleQuestions: bool(pick('shuffleQuestions'), true),
    shuffleOptions: bool(pick('shuffleOptions'), true),
    showResult,
  };
}

async function resolveExamClasses(
  db: Db,
  user: CurrentUser,
  body: Record<string, unknown>,
  subjectId: string,
): Promise<{ classes: Awaited<ReturnType<typeof classOrThrow>>[]; teacherId: string | null }> {
  const raw = Array.isArray(body.classIds)
    ? body.classIds.map((value) => str(value)).filter(Boolean)
    : [];
  const single = nullableStr(body.classId);
  const classIds = [...new Set(raw.length ? raw : single ? [single] : [])];
  if (classIds.length === 0) {
    throw validation('Rombel ujian wajib dipilih.', 'classIds');
  }
  const subject = await subjectOrThrow(db, subjectId);
  const classes = [];
  let teacherId: string | null = null;
  let unitId: string | null = null;
  for (const classId of classIds) {
    const klass = await classOrThrow(db, classId);
    if (unitId && klass.unit_id !== unitId) {
      throw validation('Semua rombel ujian harus dalam satu unit.');
    }
    unitId = klass.unit_id;
    if (!subject.levels.includes(klass.unit_level)) {
      throw validation(
        `Mata pelajaran ${subject.name} tidak dipakai di jenjang ${klass.unit_level}.`,
      );
    }
    teacherId = await assertCanWriteTeaching(db, user, {
      unitId: klass.unit_id,
      subjectId,
      classId: klass.id,
    });
    classes.push(klass);
  }
  return { classes, teacherId };
}

interface SelectedQuestion {
  id: string;
  bank_id: string;
  type: string;
  stem: string;
  options: unknown;
  correct_answer: unknown;
  explanation: string | null;
  points: string | number;
  image_file_id: string | null;
}

/**
 * Pilih soal manual (questionIds) dan/atau acak (random: {bankId, count,
 * type?, difficulty?} atau daftarnya), periksa hak bank, kembalikan baris soal.
 */
async function selectQuestions(
  db: Db,
  user: CurrentUser,
  body: Record<string, unknown>,
): Promise<SelectedQuestion[]> {
  const manualIds = Array.isArray(body.questionIds)
    ? [...new Set(body.questionIds.map((value) => str(value)).filter(Boolean))]
    : [];
  const randomSpecs = Array.isArray(body.random)
    ? (body.random as Array<Record<string, unknown>>)
    : body.random && typeof body.random === 'object'
      ? [body.random as Record<string, unknown>]
      : [];

  const selected: SelectedQuestion[] = [];
  const seen = new Set<string>();

  const loadBank = async (bankId: string): Promise<BankRow> => {
    if (!isUuid(bankId)) throw new ApiError(404, 'not_found', 'Bank soal tidak ditemukan.');
    const result = await db.query(
      `SELECT b.id, b.unit_id AS "unitId", b.subject_id AS "subjectId", b.level,
              b.visibility, b.owner_teacher_id AS "ownerTeacherId",
              b.created_by AS "createdBy", b.institution_id AS "institutionId",
              b.name, 0 AS "questionCount"
       FROM question_banks b WHERE b.id = $1`,
      [bankId],
    );
    if (!result.rows[0]) throw new ApiError(404, 'not_found', 'Bank soal tidak ditemukan.');
    const bank = result.rows[0] as BankRow;
    await assertCanReadBank(db, user, bank);
    return bank;
  };

  if (manualIds.length > 0) {
    if (manualIds.some((id) => !isUuid(id))) throw validation('Daftar soal tidak valid.', 'questionIds');
    const result = await db.query<SelectedQuestion>(
      `SELECT id, bank_id, type, stem, options, correct_answer, explanation,
              points, image_file_id
       FROM questions WHERE id = ANY($1::uuid[])`,
      [manualIds],
    );
    if (result.rows.length !== manualIds.length) {
      throw validation('Ada soal yang tidak ditemukan.', 'questionIds');
    }
    const byId = new Map(result.rows.map((row) => [row.id, row]));
    const bankIds = [...new Set(result.rows.map((row) => row.bank_id))];
    for (const bankId of bankIds) await loadBank(bankId);
    for (const id of manualIds) {
      const row = byId.get(id) as SelectedQuestion;
      selected.push(row);
      seen.add(id);
    }
  }

  for (const spec of randomSpecs) {
    const bankId = str(spec.bankId);
    if (!bankId) throw validation('Bank soal untuk pilihan acak wajib dipilih.', 'random');
    await loadBank(bankId);
    const count = num(spec.count);
    if (count === null || !Number.isInteger(count) || count < 1 || count > 200) {
      throw validation('Jumlah soal acak harus 1–200.', 'random');
    }
    const where = ['bank_id = $1'];
    const values: unknown[] = [bankId];
    if (spec.type) {
      if (!QUESTION_TYPES.includes(str(spec.type) as never)) {
        throw validation('Tipe soal acak tidak dikenal.', 'random');
      }
      values.push(str(spec.type));
      where.push(`type = $${values.length}`);
    }
    if (spec.difficulty) {
      if (!['mudah', 'sedang', 'sulit'].includes(str(spec.difficulty))) {
        throw validation('Tingkat kesulitan soal acak tidak dikenal.', 'random');
      }
      values.push(str(spec.difficulty));
      where.push(`difficulty = $${values.length}`);
    }
    const pool = await db.query<SelectedQuestion>(
      `SELECT id, bank_id, type, stem, options, correct_answer, explanation,
              points, image_file_id
       FROM questions WHERE ${where.join(' AND ')}`,
      values,
    );
    const available = pool.rows.filter((row) => !seen.has(row.id));
    if (available.length < count) {
      throw validation(
        `Soal di bank tidak cukup: diminta ${count}, tersedia ${available.length} yang cocok.`,
        'random',
      );
    }
    const picked = seededShuffle(
      available,
      `random:${bankId}:${crypto.randomBytes(8).toString('hex')}`,
    ).slice(0, count);
    for (const row of picked) {
      selected.push(row);
      seen.add(row.id);
    }
  }

  if (selected.length > 300) throw validation('Maksimal 300 soal per ujian.');
  return selected;
}

async function snapshotQuestions(
  db: Db,
  examId: string,
  questions: SelectedQuestion[],
): Promise<void> {
  await db.query('DELETE FROM exam_questions WHERE exam_id = $1', [examId]);
  for (const [index, question] of questions.entries()) {
    await db.query(
      `INSERT INTO exam_questions (exam_id, question_id, position, type, stem, options,
                                   correct_answer, explanation, points, image_file_id)
       VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8,$9,$10)`,
      [
        examId, question.id, index + 1, question.type, question.stem,
        JSON.stringify(question.options ?? []),
        question.correct_answer === null || question.correct_answer === undefined
          ? null
          : JSON.stringify(question.correct_answer),
        question.explanation, Number(question.points), question.image_file_id,
      ],
    );
  }
}

export async function createExam(
  db: Db,
  user: CurrentUser,
  body: Record<string, unknown>,
) {
  requireRole(user, ['system_admin', 'madrasah_admin', 'teacher']);
  const institutionId = await institutionOrThrow(db, user);
  const payload = examPayload(body);
  const { classes, teacherId } = await resolveExamClasses(db, user, body, payload.subjectId);
  const questions = await selectQuestions(db, user, body);
  const unitId = classes[0].unit_id;

  const examId = await db.transaction(async (tx) => {
    const result = await tx.query<{ id: string }>(
      `INSERT INTO exams (institution_id, unit_id, subject_id, teacher_id, created_by,
                          title, description, starts_at, ends_at, duration_minutes,
                          shuffle_questions, shuffle_options, show_result)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
      [
        institutionId, unitId, payload.subjectId, teacherId, user.id, payload.title,
        payload.description, payload.startsAt, payload.endsAt, payload.durationMinutes,
        payload.shuffleQuestions, payload.shuffleOptions, payload.showResult,
      ],
    );
    const id = result.rows[0].id;
    for (const klass of classes) {
      await tx.query('INSERT INTO exam_classes (exam_id, class_id) VALUES ($1, $2)', [
        id,
        klass.id,
      ]);
    }
    await snapshotQuestions(tx, id, questions);
    return id;
  });
  const exam = normalizeExam(await examOrThrow(db, examId), true);
  await audit(db, user, 'create', 'exam', examId, null, exam, unitId);
  return exam;
}

export async function updateExam(
  db: Db,
  user: CurrentUser,
  id: string,
  body: Record<string, unknown>,
) {
  const existing = await examOrThrow(db, id);
  await assertCanModifyOwned(
    db,
    user,
    { unitId: existing.unitId, teacherId: existing.teacherId, createdBy: existing.createdBy },
    'Ujian',
  );
  if (existing.status === 'closed') {
    throw new ApiError(409, 'conflict', 'Ujian yang sudah ditutup tidak bisa diubah.');
  }
  const payload = examPayload(body, existing);
  const wantsClasses = body.classIds !== undefined || body.classId !== undefined;
  const wantsQuestions = body.questionIds !== undefined || body.random !== undefined;
  if (existing.status === 'published' && (wantsClasses || wantsQuestions)) {
    throw new ApiError(
      409,
      'conflict',
      'Rombel dan soal ujian yang sudah diterbitkan tidak bisa diubah. Buat ujian baru bila perlu.',
    );
  }
  if (existing.status === 'published') {
    const lockedChanged =
      payload.subjectId !== existing.subjectId ||
      payload.shuffleQuestions !== existing.shuffleQuestions ||
      payload.shuffleOptions !== existing.shuffleOptions ||
      payload.showResult !== existing.showResult;
    if (lockedChanged) {
      throw new ApiError(
        409,
        'conflict',
        'Mata pelajaran, pengacakan, dan kebijakan hasil ujian yang sudah diterbitkan tidak bisa diubah. Buat ujian baru bila perlu.',
      );
    }
    const sessions = await db.query<{ total: string }>(
      'SELECT count(*) AS total FROM exam_sessions WHERE exam_id = $1',
      [id],
    );
    if (Number(sessions.rows[0].total) > 0) {
      const substantiveChanged =
        payload.title !== existing.title ||
        payload.description !== (existing.description ?? null) ||
        payload.durationMinutes !== existing.durationMinutes ||
        new Date(payload.startsAt).getTime() !== new Date(existing.startsAt).getTime() ||
        new Date(payload.endsAt).getTime() < new Date(existing.endsAt).getTime();
      if (substantiveChanged) {
        throw new ApiError(
          409,
          'conflict',
          'Ujian sudah dikerjakan siswa. Hanya waktu selesai yang boleh diperpanjang; perubahan lain wajib membuat ujian baru.',
        );
      }
    }
  }
  let classes: Awaited<ReturnType<typeof resolveExamClasses>>['classes'] | null = null;
  if (wantsClasses) {
    classes = (await resolveExamClasses(db, user, body, payload.subjectId)).classes;
    if (classes[0].unit_id !== existing.unitId) {
      throw validation('Unit ujian tidak bisa dipindah.');
    }
  } else if (!isAdmin(user)) {
    // Guru tetap harus mengajar mapel ini di salah satu rombel ujian.
    const teacherId = await requireTeacherId(db, user);
    let allowed = existing.createdBy === user.id || existing.teacherId === teacherId;
    if (!allowed) {
      for (const classId of await examClassIds(db, id)) {
        if (await teacherTeachesClassSubject(db, teacherId, classId, payload.subjectId)) {
          allowed = true;
          break;
        }
      }
    }
    if (!allowed) throw new ApiError(403, 'forbidden', 'Ujian ini bukan ujian Anda.');
  }
  const questions = wantsQuestions ? await selectQuestions(db, user, body) : null;

  await db.transaction(async (tx) => {
    await tx.query(
      `UPDATE exams SET subject_id=$1, title=$2, description=$3, starts_at=$4,
              ends_at=$5, duration_minutes=$6, shuffle_questions=$7,
              shuffle_options=$8, show_result=$9, updated_at=now() WHERE id=$10`,
      [
        payload.subjectId, payload.title, payload.description, payload.startsAt,
        payload.endsAt, payload.durationMinutes, payload.shuffleQuestions,
        payload.shuffleOptions, payload.showResult, id,
      ],
    );
    if (classes) {
      await tx.query('DELETE FROM exam_classes WHERE exam_id = $1', [id]);
      for (const klass of classes) {
        await tx.query('INSERT INTO exam_classes (exam_id, class_id) VALUES ($1, $2)', [
          id,
          klass.id,
        ]);
      }
    }
    if (questions) await snapshotQuestions(tx, id, questions);
  });
  const updated = normalizeExam(await examOrThrow(db, id), true);
  await audit(db, user, 'update', 'exam', id, normalizeExam(existing, true), updated, existing.unitId);
  return updated;
}

export async function deleteExam(db: Db, user: CurrentUser, id: string) {
  const existing = await examOrThrow(db, id);
  await assertCanModifyOwned(
    db,
    user,
    { unitId: existing.unitId, teacherId: existing.teacherId, createdBy: existing.createdBy },
    'Ujian',
  );
  const sessions = await db.query<{ total: string }>(
    'SELECT count(*) AS total FROM exam_sessions WHERE exam_id = $1',
    [id],
  );
  if (Number(sessions.rows[0].total) > 0) {
    throw new ApiError(
      409,
      'conflict',
      'Ujian ini sudah dikerjakan siswa sehingga tidak bisa dihapus. Tutup ujian saja.',
    );
  }
  await db.query('DELETE FROM exams WHERE id = $1', [id]);
  await audit(db, user, 'delete', 'exam', id, normalizeExam(existing, true), null, existing.unitId);
  return { ok: true };
}

function generateToken(): string {
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  return Array.from({ length: 6 }, () => alphabet[crypto.randomInt(alphabet.length)]).join('');
}

export async function publishExam(db: Db, user: CurrentUser, id: string) {
  const existing = await examOrThrow(db, id);
  await assertCanModifyOwned(
    db,
    user,
    { unitId: existing.unitId, teacherId: existing.teacherId, createdBy: existing.createdBy },
    'Ujian',
  );
  if (existing.status === 'published') return normalizeExam(existing, true);
  if (existing.status === 'closed') {
    throw new ApiError(409, 'conflict', 'Ujian yang sudah ditutup tidak bisa diterbitkan lagi.');
  }
  if (Number(existing.questionCount) === 0) {
    throw validation('Ujian belum punya soal. Pilih soal dulu sebelum diterbitkan.');
  }
  if (existing.classes.length === 0) {
    throw validation('Ujian belum punya rombel. Pilih rombel dulu sebelum diterbitkan.');
  }
  const token = existing.token ?? generateToken();
  await db.query(
    `UPDATE exams SET status='published', token=$1, published_at=now(), updated_at=now()
     WHERE id=$2`,
    [token, id],
  );
  const published = normalizeExam(await examOrThrow(db, id), true);
  await audit(db, user, 'publish', 'exam', id, null, { tokenChanged: true }, existing.unitId);
  return published;
}

/** Ganti token ujian terbit (mis. token bocor ke rombel lain). */
export async function regenerateExamToken(db: Db, user: CurrentUser, id: string) {
  const existing = await examOrThrow(db, id);
  await assertCanModifyOwned(
    db,
    user,
    { unitId: existing.unitId, teacherId: existing.teacherId, createdBy: existing.createdBy },
    'Ujian',
  );
  if (existing.status !== 'published') {
    throw new ApiError(409, 'conflict', 'Token hanya ada pada ujian yang sudah diterbitkan.');
  }
  const token = generateToken();
  await db.query('UPDATE exams SET token = $1, updated_at = now() WHERE id = $2', [token, id]);
  await audit(db, user, 'regenerate_token', 'exam', id, null, { tokenChanged: true }, existing.unitId);
  return normalizeExam(await examOrThrow(db, id), true);
}

export async function closeExam(db: Db, user: CurrentUser, id: string) {
  const existing = await examOrThrow(db, id);
  await assertCanModifyOwned(
    db,
    user,
    { unitId: existing.unitId, teacherId: existing.teacherId, createdBy: existing.createdBy },
    'Ujian',
  );
  if (existing.status === 'draft') {
    throw new ApiError(409, 'conflict', 'Ujian draf tidak perlu ditutup; hapus saja bila batal.');
  }
  // Sesi yang masih berjalan ditutup dan dinilai dari jawaban tersimpan.
  const open = await db.query<{ id: string }>(
    `SELECT id FROM exam_sessions WHERE exam_id = $1 AND status = 'in_progress'`,
    [id],
  );
  for (const row of open.rows) {
    await finalizeSession(db, row.id, 'expired');
  }
  await db.query(
    `UPDATE exams SET status='closed', closed_at=now(), updated_at=now() WHERE id=$1`,
    [id],
  );
  const closed = normalizeExam(await examOrThrow(db, id), true);
  await audit(db, user, 'close', 'exam', id, null, closed, existing.unitId);
  return closed;
}

/* ---------- Daftar & detail ujian ---------- */

export async function listExams(db: Db, user: CurrentUser, url: URL) {
  requireRole(user, [...STAFF_READ, 'student', 'guardian']);
  await institutionOrThrow(db, user);
  const semester = await resolveSemesterFromUrl(db, user, url);
  const params = pageParams(url);
  const where: string[] = [];
  const values: unknown[] = [];
  const push = (value: unknown) => {
    values.push(value);
    return `$${values.length}`;
  };
  const includeToken = !(user.role === 'student' || user.role === 'guardian');

  if (isAdmin(user) || isReadOnlyStaff(user)) {
    const visible = await visibleUnitIds(db, user);
    if (visible !== null) {
      if (visible.length === 0) where.push('FALSE');
      else where.push(`e.unit_id = ANY(${push(visible)}::uuid[])`);
    }
  } else if (user.role === 'teacher') {
    const teacherId = await requireTeacherId(db, user);
    where.push(
      `(e.teacher_id = ${push(teacherId)} OR e.created_by = ${push(user.id)}
        OR EXISTS (SELECT 1 FROM exam_classes ec
                   JOIN teaching_assignments ta ON ta.class_id = ec.class_id
                        AND ta.subject_id = e.subject_id
                   WHERE ec.exam_id = e.id AND ta.teacher_id = ${push(teacherId)})
        OR EXISTS (SELECT 1 FROM exam_classes ec
                   JOIN classes c ON c.id = ec.class_id
                   WHERE ec.exam_id = e.id AND c.homeroom_teacher_id = ${push(teacherId)}))`,
    );
  } else {
    const classes = await activeClassesOfStudents(
      db, await linkedStudentIds(db, user), semester?.academicYearId,
    );
    if (classes.length === 0) where.push('FALSE');
    else {
      where.push(`e.status <> 'draft'`);
      where.push(
        `EXISTS (SELECT 1 FROM exam_classes ec WHERE ec.exam_id = e.id
                 AND ec.class_id = ANY(${push(classes.map((row) => row.class_id))}::uuid[]))`,
      );
    }
  }

  const search = str(url.searchParams.get('search'));
  if (search) where.push(`e.title ILIKE ${push(`%${search}%`)}`);
  for (const [param, column] of [
    ['unitId', 'e.unit_id'],
    ['subjectId', 'e.subject_id'],
  ] as const) {
    const value = url.searchParams.get(param);
    if (value) {
      if (!isUuid(value)) throw validation(`Filter ${param} tidak valid.`);
      where.push(`${column} = ${push(value)}`);
    }
  }
  const classId = url.searchParams.get('classId');
  if (classId) {
    if (!isUuid(classId)) throw validation('Filter classId tidak valid.');
    where.push(
      `EXISTS (SELECT 1 FROM exam_classes ec WHERE ec.exam_id = e.id AND ec.class_id = ${push(classId)})`,
    );
  }
  const status = url.searchParams.get('status');
  if (status) {
    if (!['draft', 'published', 'closed'].includes(status)) {
      throw validation('Status ujian harus draft, published, atau closed.');
    }
    where.push(`e.status = ${push(status)}`);
  }

  if (semester) {
    where.push(timestampInSemesterSql(
      'COALESCE(e.starts_at, e.created_at)',
      push(semester.startsOn), push(semester.endsOn),
    ));
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = await db.query<{ count: string }>(
    `SELECT count(*) FROM exams e ${whereSql}`,
    values,
  );
  const result = await db.query(
    `SELECT ${EXAM_SELECT} ${EXAM_FROM} ${whereSql}
     ORDER BY e.starts_at DESC, e.created_at DESC
     LIMIT ${push(params.pageSize)} OFFSET ${push(params.offset)}`,
    values,
  );
  const rows = (result.rows as ExamRow[]).map((exam) => normalizeExam(exam, includeToken));

  if (user.role === 'student' || user.role === 'guardian') {
    const linked = await linkedStudentIds(db, user);
    if (rows.length > 0 && linked.length > 0) {
      const sessions = await db.query<{
        exam_id: string;
        student_id: string;
        status: string;
      }>(
        `SELECT exam_id, student_id, status FROM exam_sessions
         WHERE exam_id = ANY($1::uuid[]) AND student_id = ANY($2::uuid[])`,
        [rows.map((row) => row.id), linked],
      );
      for (const row of rows) {
        row.mySessions = sessions.rows
          .filter((session) => session.exam_id === row.id)
          .map((session) => ({ studentId: session.student_id, status: session.status }));
      }
    }
  }
  return paged(rows, Number(total.rows[0].count), params);
}

/** Soal snapshot untuk guru (dengan kunci) — hanya staf yang berhak. */
export async function getExamQuestions(db: Db, user: CurrentUser, id: string) {
  requireRole(user, [...STAFF_READ]);
  const exam = await examOrThrow(db, id);
  await assertCanReadExamStaff(db, user, exam);
  const result = await db.query(
    `SELECT eq.id, eq.question_id AS "questionId", eq.position, eq.type, eq.stem,
            eq.options, eq.correct_answer AS "correctAnswer", eq.explanation,
            eq.points, eq.image_file_id AS "imageFileId",
            CASE WHEN f.id IS NULL THEN NULL ELSE json_build_object(
              'id', f.id, 'originalName', f.original_name, 'mimeType', f.mime_type,
              'sizeBytes', f.size_bytes, 'downloadUrl', '/api/files/' || f.id::text
            ) END AS image
     FROM exam_questions eq LEFT JOIN files f ON f.id = eq.image_file_id
     WHERE eq.exam_id = $1 ORDER BY eq.position`,
    [id],
  );
  return {
    exam: normalizeExam(exam, true),
    data: (result.rows as Array<Record<string, unknown>>).map((row) => ({
      ...row,
      points: Number(row.points),
    })),
  };
}

export async function getExam(db: Db, user: CurrentUser, id: string) {
  requireRole(user, [...STAFF_READ, 'student', 'guardian']);
  const exam = await examOrThrow(db, id);
  if (user.role === 'student' || user.role === 'guardian') {
    if (exam.status === 'draft') {
      throw new ApiError(403, 'forbidden', 'Ujian ini belum diterbitkan.');
    }
    await assertStudentInExam(db, user, exam, true);
    return normalizeExam(exam, false);
  }
  await assertCanReadExamStaff(db, user, exam);
  return normalizeExam(exam, true);
}

/* ---------- Sesi ujian siswa ---------- */

interface SessionRow {
  id: string;
  exam_id: string;
  student_id: string;
  status: string;
  started_at: string;
  deadline_at: string;
  submitted_at: string | null;
  question_order: string[];
  option_orders: Record<string, string[]>;
  score_points: string | number | null;
  max_points: string | number | null;
  score_percent: string | number | null;
  needs_manual_grading: boolean;
}

async function sessionOrThrow(db: Db, sessionId: string): Promise<SessionRow> {
  if (!isUuid(sessionId)) throw new ApiError(404, 'not_found', 'Sesi ujian tidak ditemukan.');
  const result = await db.query<SessionRow>(
    'SELECT * FROM exam_sessions WHERE id = $1',
    [sessionId],
  );
  if (!result.rows[0]) throw new ApiError(404, 'not_found', 'Sesi ujian tidak ditemukan.');
  return result.rows[0];
}

interface ExamQuestionRow {
  id: string;
  position: number;
  type: string;
  stem: string;
  options: unknown;
  correct_answer: unknown;
  explanation: string | null;
  points: string | number;
  image_file_id: string | null;
}

async function examQuestions(db: Db, examId: string): Promise<ExamQuestionRow[]> {
  const result = await db.query<ExamQuestionRow>(
    `SELECT id, position, type, stem, options, correct_answer, explanation,
            points, image_file_id
     FROM exam_questions WHERE exam_id = $1 ORDER BY position`,
    [examId],
  );
  return result.rows;
}

/** Hitung ulang nilai sesi dari jawaban tersimpan (objektif + essay ternilai). */
export async function recomputeSessionScore(db: Db, sessionId: string): Promise<void> {
  const session = await sessionOrThrow(db, sessionId);
  const questions = await examQuestions(db, session.exam_id);
  const answers = await db.query<{
    exam_question_id: string;
    answer: unknown;
    score: string | number | null;
  }>(
    'SELECT exam_question_id, answer, score FROM exam_answers WHERE session_id = $1',
    [sessionId],
  );
  const byQuestion = new Map(answers.rows.map((row) => [row.exam_question_id, row]));
  let earned = 0;
  let max = 0;
  let needsManual = false;
  for (const question of questions) {
    const points = Number(question.points);
    max += points;
    const answer = byQuestion.get(question.id);
    if (question.type === 'essay') {
      if (answer && !answerIsEmpty('essay', answer.answer) && answer.score === null) {
        needsManual = true;
      }
      earned += answer?.score === null || answer?.score === undefined
        ? 0
        : Number(answer.score);
      continue;
    }
    const scored = scoreAnswer(
      question.type,
      question.correct_answer,
      answer?.answer ?? null,
      points,
    );
    earned += scored.score ?? 0;
    if (answer) {
      await db.query(
        'UPDATE exam_answers SET score = $1, is_correct = $2 WHERE session_id = $3 AND exam_question_id = $4',
        [scored.score, scored.isCorrect, sessionId, question.id],
      );
    }
  }
  const percent = max > 0 ? Math.round((earned / max) * 10000) / 100 : 0;
  await db.query(
    `UPDATE exam_sessions SET score_points = $1, max_points = $2,
            score_percent = $3, needs_manual_grading = $4, updated_at = now()
     WHERE id = $5`,
    [
      Math.round(earned * 100) / 100,
      Math.round(max * 100) / 100,
      percent,
      needsManual,
      sessionId,
    ],
  );
}

async function finalizeSession(
  db: Db,
  sessionId: string,
  status: 'submitted' | 'expired',
): Promise<SessionRow> {
  return db.transaction(async (tx) => {
    // Kunci baris sesi yang sama dengan autosave agar jawaban tidak bisa
    // masuk di tengah finalisasi dan skor tidak menjadi basi.
    const locked = await tx.query<SessionRow>(
      'SELECT * FROM exam_sessions WHERE id = $1 FOR UPDATE',
      [sessionId],
    );
    if (!locked.rows[0]) {
      throw new ApiError(404, 'not_found', 'Sesi ujian tidak ditemukan.');
    }
    if (locked.rows[0].status === 'in_progress') {
      await tx.query(
        `UPDATE exam_sessions SET status = $1, submitted_at = COALESCE(submitted_at, now()),
                updated_at = now() WHERE id = $2`,
        [status, sessionId],
      );
    }
    await recomputeSessionScore(tx, sessionId);
    return sessionOrThrow(tx, sessionId);
  });
}

/** Tutup sesi yang waktunya habis; kembalikan sesi terbaru. */
async function expireIfNeeded(db: Db, session: SessionRow): Promise<SessionRow> {
  if (
    session.status === 'in_progress' &&
    Date.now() > new Date(session.deadline_at).getTime()
  ) {
    return finalizeSession(db, session.id, 'expired');
  }
  return session;
}

function shuffledOptionsFor(
  question: ExamQuestionRow,
  optionOrder: string[] | undefined,
): unknown {
  if (question.type === 'matching') {
    const options = (question.options ?? {}) as {
      left?: Array<{ id: string; text: string }>;
      right?: Array<{ id: string; text: string }>;
    };
    const right = options.right ?? [];
    const byId = new Map(right.map((option) => [option.id, option]));
    const ordered = optionOrder
      ? optionOrder.map((id) => byId.get(id)).filter(Boolean)
      : right;
    return { left: options.left ?? [], right: ordered };
  }
  if (Array.isArray(question.options)) {
    const options = question.options as Array<{ id: string; text: string }>;
    if (!optionOrder) return options;
    const byId = new Map(options.map((option) => [option.id, option]));
    return optionOrder.map((id) => byId.get(id)).filter(Boolean);
  }
  return question.options;
}

/** Tampilan sesi untuk siswa: soal teracak, TANPA kunci/pembahasan. */
async function sessionView(db: Db, exam: ExamRow, session: SessionRow) {
  const questions = await examQuestions(db, exam.id);
  const byId = new Map(questions.map((question) => [question.id, question]));
  const orderedIds = (session.question_order?.length
    ? session.question_order
    : questions.map((question) => question.id)
  ).filter((id) => byId.has(id));
  const answers = await db.query<{ exam_question_id: string; answer: unknown }>(
    'SELECT exam_question_id, answer FROM exam_answers WHERE session_id = $1',
    [session.id],
  );
  const answerByQuestion = new Map(
    answers.rows.map((row) => [row.exam_question_id, row.answer]),
  );
  return {
    exam: normalizeExam(exam, false),
    session: {
      id: session.id,
      examId: session.exam_id,
      studentId: session.student_id,
      status: session.status,
      startedAt: session.started_at,
      deadlineAt: session.deadline_at,
      submittedAt: session.submitted_at,
      serverNow: new Date().toISOString(),
    },
    questions: orderedIds.map((id, index) => {
      const question = byId.get(id) as ExamQuestionRow;
      return {
        id: question.id,
        number: index + 1,
        type: question.type,
        stem: question.stem,
        options: shuffledOptionsFor(question, session.option_orders?.[question.id]),
        points: Number(question.points),
        image: question.image_file_id
          ? { id: question.image_file_id, downloadUrl: `/api/files/${question.image_file_id}` }
          : null,
        answer: answerByQuestion.get(question.id) ?? null,
      };
    }),
  };
}

export async function enterExam(
  db: Db,
  user: CurrentUser,
  examId: string,
  body: Record<string, unknown>,
) {
  requireRole(user, ['student']);
  const exam = await examOrThrow(db, examId);
  const studentId = await studentIdOf(db, user);
  if (!studentId) throw new ApiError(403, 'forbidden', 'Akun siswa belum terhubung ke data siswa.');
  await assertStudentInExam(db, user, exam);
  if (exam.status !== 'published') {
    throw new ApiError(
      409,
      'exam_not_open',
      exam.status === 'draft'
        ? 'Ujian ini belum diterbitkan.'
        : 'Ujian ini sudah ditutup.',
    );
  }
  const now = Date.now();
  if (now < new Date(exam.startsAt).getTime()) {
    throw new ApiError(409, 'exam_not_open', 'Ujian belum dimulai. Tunggu jadwalnya.');
  }
  if (now > new Date(exam.endsAt).getTime()) {
    throw new ApiError(409, 'exam_closed', 'Jendela waktu ujian sudah berakhir.');
  }
  const token = str(body.token).toUpperCase();
  if (!token || !exam.token || token !== exam.token.toUpperCase()) {
    throw new ApiError(403, 'invalid_token', 'Token ujian salah. Periksa token dari guru.');
  }

  const existing = await db.query<SessionRow>(
    'SELECT * FROM exam_sessions WHERE exam_id = $1 AND student_id = $2',
    [examId, studentId],
  );
  if (existing.rows[0]) {
    const session = await expireIfNeeded(db, existing.rows[0]);
    if (session.status !== 'in_progress') {
      throw new ApiError(
        409,
        'already_submitted',
        'Anda sudah mengumpulkan ujian ini. Satu siswa hanya satu kali kesempatan.',
      );
    }
    return sessionView(db, exam, session);
  }

  const questions = await examQuestions(db, examId);
  if (questions.length === 0) throw validation('Ujian ini belum punya soal.');
  const deadline = new Date(
    Math.min(now + exam.durationMinutes * 60_000, new Date(exam.endsAt).getTime()),
  );
  // Id sesi dibuat dulu agar urutan acak deterministik dari id itu.
  const sessionId = crypto.randomUUID();
  const questionOrder = exam.shuffleQuestions
    ? seededShuffle(questions.map((q) => q.id), `questions:${sessionId}`)
    : questions.map((q) => q.id);
  const optionOrders: Record<string, string[]> = {};
  for (const question of questions) {
    let optionIds: string[] = [];
    if (question.type === 'matching') {
      const options = (question.options ?? {}) as { right?: Array<{ id: string }> };
      optionIds = (options.right ?? []).map((option) => option.id);
    } else if (Array.isArray(question.options)) {
      optionIds = (question.options as Array<{ id: string }>).map((option) => option.id);
    }
    if (optionIds.length > 1) {
      optionOrders[question.id] = exam.shuffleOptions
        ? seededShuffle(optionIds, `options:${sessionId}:${question.id}`)
        : optionIds;
    }
  }
  let inserted;
  try {
    inserted = await db.query<SessionRow>(
      `INSERT INTO exam_sessions (id, exam_id, student_id, deadline_at,
                                  question_order, option_orders)
       VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb) RETURNING *`,
      [
        sessionId, examId, studentId, deadline.toISOString(),
        JSON.stringify(questionOrder), JSON.stringify(optionOrders),
      ],
    );
  } catch (error) {
    // Dua permintaan masuk bersamaan: yang kalah memakai sesi yang menang.
    const raced = await db.query<SessionRow>(
      'SELECT * FROM exam_sessions WHERE exam_id = $1 AND student_id = $2',
      [examId, studentId],
    );
    if (!raced.rows[0]) throw error;
    const session = await expireIfNeeded(db, raced.rows[0]);
    if (session.status !== 'in_progress') {
      throw new ApiError(
        409,
        'already_submitted',
        'Anda sudah mengumpulkan ujian ini. Satu siswa hanya satu kali kesempatan.',
      );
    }
    return sessionView(db, exam, session);
  }
  await audit(
    db, user, 'enter', 'exam_session', sessionId, null,
    { examId, studentId }, exam.unitId,
  );
  return sessionView(db, exam, inserted.rows[0]);
}

/** Lanjutkan sesi setelah refresh/putus (tanpa token lagi). */
export async function myExamSession(db: Db, user: CurrentUser, examId: string) {
  requireRole(user, ['student']);
  const exam = await examOrThrow(db, examId);
  const studentId = await studentIdOf(db, user);
  if (!studentId) throw new ApiError(403, 'forbidden', 'Akun siswa belum terhubung ke data siswa.');
  const result = await db.query<SessionRow>(
    'SELECT * FROM exam_sessions WHERE exam_id = $1 AND student_id = $2',
    [examId, studentId],
  );
  if (!result.rows[0]) {
    throw new ApiError(404, 'not_found', 'Anda belum masuk ujian ini. Masuk dengan token dari guru.');
  }
  const session = await expireIfNeeded(db, result.rows[0]);
  return sessionView(db, exam, session);
}

async function ownSessionOrThrow(
  db: Db,
  user: CurrentUser,
  sessionId: string,
): Promise<SessionRow> {
  const session = await sessionOrThrow(db, sessionId);
  const studentId = await studentIdOf(db, user);
  if (!studentId || session.student_id !== studentId) {
    throw new ApiError(403, 'forbidden', 'Sesi ujian ini bukan milik Anda.');
  }
  return session;
}

export async function autosaveAnswer(
  db: Db,
  user: CurrentUser,
  sessionId: string,
  examQuestionId: string,
  body: Record<string, unknown>,
) {
  requireRole(user, ['student']);
  const owned = await ownSessionOrThrow(db, user, sessionId);
  if (!isUuid(examQuestionId)) {
    throw new ApiError(404, 'not_found', 'Soal ujian tidak ditemukan.');
  }
  const question = await db.query<ExamQuestionRow>(
    `SELECT id, position, type, stem, options, correct_answer, explanation,
            points, image_file_id
     FROM exam_questions WHERE id = $1 AND exam_id = $2`,
    [examQuestionId, owned.exam_id],
  );
  if (!question.rows[0]) {
    throw new ApiError(404, 'not_found', 'Soal ujian tidak ditemukan.');
  }
  const answer = validateAnswerShape(question.rows[0].type, body.answer);

  const result = await db.transaction(async (tx) => {
    const locked = await tx.query<SessionRow>(
      'SELECT * FROM exam_sessions WHERE id = $1 FOR UPDATE',
      [sessionId],
    );
    const session = locked.rows[0];
    if (!session) throw new ApiError(404, 'not_found', 'Sesi ujian tidak ditemukan.');
    if (session.status === 'in_progress' && Date.now() > new Date(session.deadline_at).getTime()) {
      await tx.query(
        `UPDATE exam_sessions SET status = 'expired',
                submitted_at = COALESCE(submitted_at, now()), updated_at = now()
         WHERE id = $1`,
        [sessionId],
      );
      await recomputeSessionScore(tx, sessionId);
      return { expired: true as const };
    }
    if (session.status !== 'in_progress') {
      throw new ApiError(
        409,
        session.status === 'expired' ? 'time_expired' : 'already_submitted',
        session.status === 'expired'
          ? 'Waktu ujian habis. Jawaban yang tersimpan tetap dinilai.'
          : 'Ujian sudah dikumpulkan.',
      );
    }
    await tx.query(
      `INSERT INTO exam_answers (session_id, exam_question_id, answer)
       VALUES ($1, $2, $3::jsonb)
       ON CONFLICT (session_id, exam_question_id)
       DO UPDATE SET answer = EXCLUDED.answer, updated_at = now()`,
      [sessionId, examQuestionId, JSON.stringify(answer)],
    );
    return {
      ok: true as const,
      sessionId,
      examQuestionId,
      answer,
      savedAt: new Date().toISOString(),
      deadlineAt: session.deadline_at,
    };
  });
  if ('expired' in result) {
    throw new ApiError(
      409,
      'time_expired',
      'Waktu ujian habis. Jawaban yang tersimpan tetap dinilai.',
    );
  }
  return result;
}

export async function submitExamSession(db: Db, user: CurrentUser, sessionId: string) {
  requireRole(user, ['student']);
  let session = await ownSessionOrThrow(db, user, sessionId);
  const exam = await examOrThrow(db, session.exam_id);
  session = await expireIfNeeded(db, session);
  if (session.status === 'in_progress') {
    session = await finalizeSession(db, sessionId, 'submitted');
    await audit(
      db, user, 'submit', 'exam_session', sessionId, null,
      { examId: exam.id, scorePercent: session.score_percent }, exam.unitId,
    );
  }
  return resultView(db, user, exam, session);
}

export async function recordExamEvent(
  db: Db,
  user: CurrentUser,
  sessionId: string,
  body: Record<string, unknown>,
) {
  requireRole(user, ['student']);
  let session = await ownSessionOrThrow(db, user, sessionId);
  session = await expireIfNeeded(db, session);
  if (session.status !== 'in_progress') return { ok: true, ignored: true };
  const kind = str(body.kind);
  if (!EVENT_KINDS.includes(kind)) {
    throw validation(`Jenis kejadian harus salah satu: ${EVENT_KINDS.join(', ')}.`, 'kind');
  }
  const recent = await db.query<{ total: string; duplicate: string }>(
    `SELECT count(*) AS total,
            count(*) FILTER (
              WHERE kind = $2 AND created_at > now() - interval '2 seconds'
            ) AS duplicate
     FROM exam_events
     WHERE session_id = $1 AND created_at > now() - interval '1 minute'`,
    [session.id, kind],
  );
  if (Number(recent.rows[0]?.duplicate ?? 0) > 0) return { ok: true, ignored: true };
  if (Number(recent.rows[0]?.total ?? 0) >= 30) {
    throw new ApiError(429, 'too_many_events', 'Terlalu banyak kejadian ujian dikirim. Tunggu sebentar.');
  }
  await db.query(
    'INSERT INTO exam_events (session_id, kind, detail) VALUES ($1, $2, $3)',
    [session.id, kind, nullableStr(body.detail)?.slice(0, 500) ?? null],
  );
  return { ok: true };
}

/* ---------- Hasil ---------- */

function resultAllowed(exam: ExamRow, session: SessionRow): boolean {
  if (session.status === 'in_progress') return false;
  if (exam.showResult === 'immediate') return true;
  if (exam.showResult === 'never') return false;
  // after_close
  return exam.status === 'closed' || Date.now() > new Date(exam.endsAt).getTime();
}

async function resultView(
  db: Db,
  user: CurrentUser,
  exam: ExamRow,
  session: SessionRow,
) {
  const allowed = resultAllowed(exam, session);
  const base: Record<string, unknown> = {
    exam: normalizeExam(exam, false),
    session: {
      id: session.id,
      studentId: session.student_id,
      status: session.status,
      startedAt: session.started_at,
      deadlineAt: session.deadline_at,
      submittedAt: session.submitted_at,
    },
    showResult: exam.showResult,
    resultVisible: allowed,
  };
  if (!allowed) {
    base.message =
      session.status === 'in_progress'
        ? 'Ujian masih berjalan.'
        : exam.showResult === 'never'
          ? 'Nilai ujian ini tidak ditampilkan ke siswa. Tanyakan ke guru bila perlu.'
          : 'Nilai akan tampil setelah ujian ditutup.';
    return base;
  }
  const questions = await examQuestions(db, exam.id);
  const answers = await db.query<{
    exam_question_id: string;
    answer: unknown;
    score: string | number | null;
    is_correct: boolean | null;
    feedback: string | null;
  }>(
    `SELECT exam_question_id, answer, score, is_correct, feedback
     FROM exam_answers WHERE session_id = $1`,
    [session.id],
  );
  const byQuestion = new Map(answers.rows.map((row) => [row.exam_question_id, row]));
  const order = session.question_order?.length
    ? session.question_order
    : questions.map((question) => question.id);
  const byId = new Map(questions.map((question) => [question.id, question]));
  base.scorePoints = session.score_points === null ? null : Number(session.score_points);
  base.maxPoints = session.max_points === null ? null : Number(session.max_points);
  base.scorePercent =
    session.score_percent === null ? null : Number(session.score_percent);
  base.needsManualGrading = session.needs_manual_grading;
  base.questions = order
    .filter((id) => byId.has(id))
    .map((id, index) => {
      const question = byId.get(id) as ExamQuestionRow;
      const answer = byQuestion.get(id);
      return {
        id: question.id,
        number: index + 1,
        type: question.type,
        stem: question.stem,
        options: shuffledOptionsFor(question, session.option_orders?.[question.id]),
        points: Number(question.points),
        image: question.image_file_id
          ? { id: question.image_file_id, downloadUrl: `/api/files/${question.image_file_id}` }
          : null,
        answer: answer?.answer ?? null,
        correctAnswer: question.correct_answer,
        explanation: question.explanation,
        score: answer?.score === null || answer?.score === undefined
          ? null
          : Number(answer.score),
        isCorrect: answer?.is_correct ?? null,
        feedback: answer?.feedback ?? null,
      };
    });
  void user;
  return base;
}

export async function myExamResult(
  db: Db,
  user: CurrentUser,
  examId: string,
  url: URL,
) {
  requireRole(user, ['student', 'guardian']);
  const exam = await examOrThrow(db, examId);
  if (exam.status === 'draft') {
    throw new ApiError(403, 'forbidden', 'Ujian ini belum diterbitkan.');
  }
  const mine = await assertStudentInExam(db, user, exam, true);
  const requested = url.searchParams.get('studentId');
  const studentId = requested && mine.includes(requested) ? requested : mine[0];
  const result = await db.query<SessionRow>(
    'SELECT * FROM exam_sessions WHERE exam_id = $1 AND student_id = $2',
    [examId, studentId],
  );
  if (!result.rows[0]) {
    return {
      exam: normalizeExam(exam, false),
      session: null,
      showResult: exam.showResult,
      resultVisible: false,
      message: 'Belum ada sesi ujian untuk siswa ini.',
    };
  }
  const session = await expireIfNeeded(db, result.rows[0]);
  return resultView(db, user, exam, session);
}

/** Rekap hasil per siswa untuk guru/admin/kepala. */
export async function examResults(db: Db, user: CurrentUser, examId: string) {
  requireRole(user, [...STAFF_READ]);
  const exam = await examOrThrow(db, examId);
  await assertCanReadExamStaff(db, user, exam);
  // Tutup sesi yang waktunya sudah habis agar rekap mutakhir.
  const open = await db.query<SessionRow>(
    `SELECT * FROM exam_sessions WHERE exam_id = $1 AND status = 'in_progress'
       AND deadline_at < now()`,
    [examId],
  );
  for (const session of open.rows) await finalizeSession(db, session.id, 'expired');

  const roster = await db.query<{
    student_id: string;
    full_name: string;
    nisn: string | null;
    nis: string | null;
    class_id: string;
    class_name: string;
    session_id: string | null;
    status: string | null;
    started_at: string | null;
    submitted_at: string | null;
    score_points: string | number | null;
    max_points: string | number | null;
    score_percent: string | number | null;
    needs_manual_grading: boolean | null;
    event_count: string;
  }>(
    `SELECT st.id AS student_id, st.full_name, st.nisn, st.nis,
            c.id AS class_id, c.name AS class_name,
            s.id AS session_id, s.status, s.started_at, s.submitted_at,
            s.score_points, s.max_points, s.score_percent, s.needs_manual_grading,
            (SELECT count(*) FROM exam_events ev WHERE ev.session_id = s.id
               AND ev.kind IN ('blur','visibility_hidden','fullscreen_exit','copy','paste'))
              AS event_count
     FROM exam_classes ec
     JOIN classes c ON c.id = ec.class_id
     JOIN class_students cs ON cs.class_id = c.id AND cs.status = 'active'
     JOIN students st ON st.id = cs.student_id AND st.status = 'active'
     LEFT JOIN exam_sessions s ON s.exam_id = ec.exam_id AND s.student_id = st.id
     WHERE ec.exam_id = $1
     ORDER BY c.name, st.full_name`,
    [examId],
  );
  const data = roster.rows.map((row) => ({
    studentId: row.student_id,
    studentName: row.full_name,
    nisn: row.nisn,
    nis: row.nis,
    classId: row.class_id,
    className: row.class_name,
    sessionId: row.session_id,
    status: row.status ?? 'not_started',
    startedAt: row.started_at,
    submittedAt: row.submitted_at,
    scorePoints: row.score_points === null ? null : Number(row.score_points),
    maxPoints: row.max_points === null ? null : Number(row.max_points),
    scorePercent: row.score_percent === null ? null : Number(row.score_percent),
    needsManualGrading: row.needs_manual_grading ?? false,
    suspiciousEventCount: Number(row.event_count),
  }));
  const finished = data.filter((row) => row.scorePercent !== null);
  return {
    exam: normalizeExam(exam, true),
    data,
    summary: {
      students: data.length,
      started: data.filter((row) => row.status !== 'not_started').length,
      submitted: data.filter((row) => row.status === 'submitted').length,
      expired: data.filter((row) => row.status === 'expired').length,
      inProgress: data.filter((row) => row.status === 'in_progress').length,
      needsManualGrading: data.filter((row) => row.needsManualGrading).length,
      averagePercent: finished.length
        ? Math.round(
            (finished.reduce((sum, row) => sum + (row.scorePercent ?? 0), 0) /
              finished.length) *
              100,
          ) / 100
        : null,
    },
  };
}

/** Analisis butir: persen benar penuh + rata-rata poin per soal. */
export async function examAnalysis(db: Db, user: CurrentUser, examId: string) {
  requireRole(user, [...STAFF_READ]);
  const exam = await examOrThrow(db, examId);
  await assertCanReadExamStaff(db, user, exam);
  const questions = await examQuestions(db, examId);
  const sessions = await db.query<{ total: string }>(
    `SELECT count(*) AS total FROM exam_sessions
     WHERE exam_id = $1 AND status IN ('submitted', 'expired')`,
    [examId],
  );
  const finishedSessions = Number(sessions.rows[0].total);
  const answers = await db.query<{
    exam_question_id: string;
    answer: unknown;
    score: string | number | null;
    is_correct: boolean | null;
  }>(
    `SELECT a.exam_question_id, a.answer, a.score, a.is_correct
     FROM exam_answers a JOIN exam_sessions s ON s.id = a.session_id
     WHERE s.exam_id = $1 AND s.status IN ('submitted', 'expired')`,
    [examId],
  );
  const data = questions.map((question) => {
    const rows = answers.rows.filter((row) => row.exam_question_id === question.id);
    const answered = rows.filter((row) => !answerIsEmpty(question.type, row.answer));
    const correct = rows.filter((row) => row.is_correct === true).length;
    const scored = rows.filter((row) => row.score !== null);
    return {
      examQuestionId: question.id,
      position: question.position,
      type: question.type,
      stem: question.stem,
      points: Number(question.points),
      finishedSessions,
      answeredCount: answered.length,
      correctCount: correct,
      percentCorrect:
        finishedSessions > 0
          ? Math.round((correct / finishedSessions) * 10000) / 100
          : null,
      averageScore: scored.length
        ? Math.round(
            (scored.reduce((sum, row) => sum + Number(row.score), 0) / scored.length) * 100,
          ) / 100
        : null,
    };
  });
  return { exam: normalizeExam(exam, true), data };
}

export async function examEvents(db: Db, user: CurrentUser, examId: string, url: URL) {
  requireRole(user, [...STAFF_READ]);
  const exam = await examOrThrow(db, examId);
  await assertCanReadExamStaff(db, user, exam);
  const sessionId = url.searchParams.get('sessionId');
  const values: unknown[] = [examId];
  let filter = '';
  if (sessionId) {
    if (!isUuid(sessionId)) throw validation('Filter sessionId tidak valid.');
    values.push(sessionId);
    filter = `AND ev.session_id = $${values.length}`;
  }
  const result = await db.query(
    `SELECT ev.id, ev.session_id AS "sessionId", s.student_id AS "studentId",
            st.full_name AS "studentName", ev.kind, ev.detail,
            ev.created_at AS "createdAt"
     FROM exam_events ev
     JOIN exam_sessions s ON s.id = ev.session_id
     JOIN students st ON st.id = s.student_id
     WHERE s.exam_id = $1 ${filter}
     ORDER BY ev.created_at DESC LIMIT 500`,
    values,
  );
  return { exam: normalizeExam(exam, true), data: result.rows };
}

/** Nilai essay (manual) oleh guru pemilik/admin; total dihitung ulang. */
export async function gradeExamAnswer(
  db: Db,
  user: CurrentUser,
  sessionId: string,
  examQuestionId: string,
  body: Record<string, unknown>,
) {
  const session = await sessionOrThrow(db, sessionId);
  const exam = await examOrThrow(db, session.exam_id);
  await assertCanModifyOwned(
    db,
    user,
    { unitId: exam.unitId, teacherId: exam.teacherId, createdBy: exam.createdBy },
    'Ujian',
  );
  if (!isUuid(examQuestionId)) {
    throw new ApiError(404, 'not_found', 'Soal ujian tidak ditemukan.');
  }
  const question = await db.query<ExamQuestionRow>(
    `SELECT id, position, type, stem, options, correct_answer, explanation,
            points, image_file_id
     FROM exam_questions WHERE id = $1 AND exam_id = $2`,
    [examQuestionId, exam.id],
  );
  if (!question.rows[0]) throw new ApiError(404, 'not_found', 'Soal ujian tidak ditemukan.');
  if (question.rows[0].type !== 'essay') {
    throw new ApiError(
      409,
      'conflict',
      'Soal objektif dinilai otomatis dan tidak bisa diubah manual.',
    );
  }
  const points = Number(question.rows[0].points);
  const score = num(body.score);
  if (score === null || score < 0 || score > points) {
    throw validation(`Nilai essay harus antara 0 dan ${points}.`, 'score');
  }
  const answer = await db.query(
    'SELECT id FROM exam_answers WHERE session_id = $1 AND exam_question_id = $2',
    [sessionId, examQuestionId],
  );
  if (!answer.rows[0]) {
    throw new ApiError(404, 'not_found', 'Siswa belum menjawab soal essay ini.');
  }
  await db.query(
    `UPDATE exam_answers SET score = $1, feedback = $2, graded_by = $3,
            graded_at = now(), updated_at = now()
     WHERE session_id = $4 AND exam_question_id = $5`,
    [Math.round(score * 100) / 100, nullableStr(body.feedback), user.id, sessionId, examQuestionId],
  );
  await recomputeSessionScore(db, sessionId);
  const updated = await sessionOrThrow(db, sessionId);
  await audit(
    db, user, 'grade_essay', 'exam_session', sessionId, null,
    { examQuestionId, score, scorePercent: updated.score_percent }, exam.unitId,
  );
  return {
    sessionId,
    examQuestionId,
    score: Math.round(score * 100) / 100,
    scorePoints: updated.score_points === null ? null : Number(updated.score_points),
    maxPoints: updated.max_points === null ? null : Number(updated.max_points),
    scorePercent: updated.score_percent === null ? null : Number(updated.score_percent),
    needsManualGrading: updated.needs_manual_grading,
  };
}

/** Jawaban satu sesi untuk guru (termasuk essay yang menunggu nilai). */
export async function examSessionAnswers(
  db: Db,
  user: CurrentUser,
  sessionId: string,
) {
  requireRole(user, [...STAFF_READ]);
  const session = await sessionOrThrow(db, sessionId);
  const exam = await examOrThrow(db, session.exam_id);
  await assertCanReadExamStaff(db, user, exam);
  const questions = await examQuestions(db, exam.id);
  const answers = await db.query<{
    exam_question_id: string;
    answer: unknown;
    score: string | number | null;
    is_correct: boolean | null;
    feedback: string | null;
  }>(
    `SELECT exam_question_id, answer, score, is_correct, feedback
     FROM exam_answers WHERE session_id = $1`,
    [sessionId],
  );
  const byQuestion = new Map(answers.rows.map((row) => [row.exam_question_id, row]));
  const student = await db.query<{ full_name: string }>(
    'SELECT full_name FROM students WHERE id = $1',
    [session.student_id],
  );
  return {
    exam: normalizeExam(exam, true),
    session: {
      id: session.id,
      studentId: session.student_id,
      studentName: student.rows[0]?.full_name ?? null,
      status: session.status,
      startedAt: session.started_at,
      deadlineAt: session.deadline_at,
      submittedAt: session.submitted_at,
      scorePoints: session.score_points === null ? null : Number(session.score_points),
      maxPoints: session.max_points === null ? null : Number(session.max_points),
      scorePercent: session.score_percent === null ? null : Number(session.score_percent),
      needsManualGrading: session.needs_manual_grading,
    },
    data: questions.map((question) => {
      const answer = byQuestion.get(question.id);
      return {
        examQuestionId: question.id,
        position: question.position,
        type: question.type,
        stem: question.stem,
        options: question.options,
        correctAnswer: question.correct_answer,
        explanation: question.explanation,
        points: Number(question.points),
        answer: answer?.answer ?? null,
        score: answer?.score === null || answer?.score === undefined
          ? null
          : Number(answer.score),
        isCorrect: answer?.is_correct ?? null,
        feedback: answer?.feedback ?? null,
      };
    }),
  };
}

/** Reset sesi siswa (kesempatan ulang) oleh guru pemilik/admin. */
export async function resetExamSession(db: Db, user: CurrentUser, sessionId: string) {
  const session = await sessionOrThrow(db, sessionId);
  const exam = await examOrThrow(db, session.exam_id);
  await assertCanModifyOwned(
    db,
    user,
    { unitId: exam.unitId, teacherId: exam.teacherId, createdBy: exam.createdBy },
    'Ujian',
  );
  await db.query('DELETE FROM exam_sessions WHERE id = $1', [sessionId]);
  await audit(
    db, user, 'reset', 'exam_session', sessionId,
    { examId: exam.id, studentId: session.student_id, status: session.status }, null,
    exam.unitId,
  );
  return { ok: true };
}

export async function exportExamResults(
  db: Db,
  user: CurrentUser,
  examId: string,
  format: string,
) {
  if (!['csv', 'xlsx'].includes(format)) {
    throw validation('Format ekspor harus csv atau xlsx.');
  }
  const results = await examResults(db, user, examId);
  const headers = [
    'nama', 'nisn', 'nis', 'rombel', 'status', 'mulai', 'kumpul',
    'poin', 'poin_maksimal', 'nilai_persen', 'menunggu_nilai_essay',
    'kejadian_mencurigakan',
  ];
  const rows = results.data.map((row) => [
    row.studentName, row.nisn ?? '', row.nis ?? '', row.className, row.status,
    row.startedAt ?? '', row.submittedAt ?? '', row.scorePoints ?? '',
    row.maxPoints ?? '', row.scorePercent ?? '',
    row.needsManualGrading ? 'ya' : 'tidak', row.suspiciousEventCount,
  ]);
  const safeTitle = str(results.exam.title)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  const filename = `hasil-ujian-${safeTitle || 'cbt'}.${format}`;
  if (format === 'xlsx') {
    return {
      buffer: await writeExcel('Hasil Ujian', headers, rows),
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

export { teacherIdOf };
