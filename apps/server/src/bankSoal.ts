import { audit, requireRole, type CurrentUser } from './auth';
import { parseCsv, toCsv } from './csv';
import type { Db } from './db';
import { readExcelRows, writeExcel } from './excel';
import {
  assertUsableFile,
  canReadBankLike,
  deleteFileIfUnreferenced,
  storeUpload,
  validateUpload,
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
import { bool, num, type UploadContext } from './pembelajaran';
import { parseWordQuestions, wordTemplateFile } from './docx';
import {
  assertStaffUnitVisible,
  isAdmin,
  isReadOnlyStaff,
  requireTeacherId,
  subjectOrThrow,
  teacherIdOf,
  teacherInUnit,
  unitOrThrow,
} from './scope';

/*
 * Bank soal per mapel + jenjang.
 *
 * Tipe soal: multiple_choice, multiple_response (PG kompleks), true_false,
 * matching (menjodohkan), short_answer (isian singkat), essay.
 * options/correct_answer JSON terstruktur, divalidasi per tipe di server:
 * - multiple_choice:   options [{id,text}], correct {optionId}
 * - multiple_response: options [{id,text}], correct {optionIds:[...]}
 * - true_false:        options Benar/Salah, correct {value:boolean}
 * - matching:          options {left:[{id,text}], right:[{id,text}]},
 *                      correct {pairs:{leftId:rightId}}
 * - short_answer:      options [], correct {answers:["...", ...]} (alternatif)
 * - essay:             options [], correct null (dinilai guru)
 * Jawaban siswa memakai bentuk yang sama (short/essay: {text}).
 *
 * Skor objektif: PG/benar-salah penuh atau 0; PG kompleks parsial
 * max(0, (benarDipilih - salahDipilih) / totalBenar) x poin; menjodohkan
 * parsial per pasangan benar; isian singkat dinormalisasi (huruf kecil,
 * spasi, tanda baca, harakat Arab) lalu dicocokkan ke alternatif jawaban.
 *
 * Soal yang sudah dipakai ujian (ada di exam_questions) terkunci ubah/hapus
 * (409) — gunakan duplikat untuk membuat versi baru yang bebas diedit.
 */

export const QUESTION_TYPES = [
  'multiple_choice',
  'multiple_response',
  'true_false',
  'matching',
  'short_answer',
  'essay',
] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];

export const QUESTION_TYPE_LABELS: Record<QuestionType, string> = {
  multiple_choice: 'Pilihan Ganda',
  multiple_response: 'Pilihan Ganda Kompleks',
  true_false: 'Benar-Salah',
  matching: 'Menjodohkan',
  short_answer: 'Isian Singkat',
  essay: 'Essay/Uraian',
};

const DIFFICULTIES = ['mudah', 'sedang', 'sulit'];
const LEVELS = ['MI', 'MTs', 'MA'];
const STAFF_READ = [
  'system_admin', 'madrasah_admin', 'principal', 'vice_curriculum', 'teacher',
] as const;

function validation(message: string, field?: string): ApiError {
  return new ApiError(400, 'validation', message, field ? { [field]: message } : undefined);
}

interface OptionItem {
  id: string;
  text: string;
  imageFileId?: string | null;
}

function optionList(value: unknown, label: string): OptionItem[] {
  if (!Array.isArray(value)) throw validation(`${label} harus berupa daftar pilihan.`, 'options');
  const seen = new Set<string>();
  const options = value.map((item, index) => {
    const record = (item ?? {}) as Record<string, unknown>;
    const id = str(record.id) || String.fromCharCode(65 + index);
    const text = str(record.text);
    const imageFileId = nullableStr(record.imageFileId);
    if (imageFileId && !isUuid(imageFileId)) {
      throw validation(`Gambar ${label.toLowerCase()} ke-${index + 1} tidak valid.`, 'options');
    }
    if (!text && !imageFileId) {
      throw validation(`Teks ${label.toLowerCase()} ke-${index + 1} kosong.`, 'options');
    }
    if (seen.has(id)) throw validation(`Kode pilihan "${id}" ganda.`, 'options');
    seen.add(id);
    return imageFileId ? { id, text, imageFileId } : { id, text };
  });
  return options;
}

export interface NormalizedQuestion {
  type: QuestionType;
  stem: string;
  options: unknown;
  correctAnswer: unknown;
  explanation: string | null;
  difficulty: string;
  points: number;
  topic: string | null;
}

/** Validasi + normalisasi bentuk soal per tipe. Dipakai CRUD dan impor. */
export function normalizeQuestionShape(body: Record<string, unknown>): NormalizedQuestion {
  const type = str(body.type) as QuestionType;
  if (!QUESTION_TYPES.includes(type)) {
    throw validation(
      `Tipe soal harus salah satu: ${QUESTION_TYPES.join(', ')}.`,
      'type',
    );
  }
  const stem = requiredStr(body.stem, 'stem', 'Soal');
  const difficulty = str(body.difficulty ?? 'sedang');
  if (!DIFFICULTIES.includes(difficulty)) {
    throw validation('Tingkat kesulitan harus mudah, sedang, atau sulit.', 'difficulty');
  }
  const points = num(body.points ?? 1);
  if (points === null || points <= 0 || points > 1000) {
    throw validation('Poin soal harus lebih dari 0.', 'points');
  }
  const correct = (body.correctAnswer ?? body.correct_answer ?? null) as
    | Record<string, unknown>
    | null;
  let options: unknown = [];
  let correctAnswer: unknown = null;

  if (type === 'multiple_choice' || type === 'multiple_response') {
    const list = optionList(body.options, 'Pilihan');
    if (list.length < 2) throw validation('Pilihan minimal 2.', 'options');
    options = list;
    const ids = new Set(list.map((option) => option.id));
    if (type === 'multiple_choice') {
      const optionId = str(correct?.optionId);
      if (!ids.has(optionId)) {
        throw validation('Kunci jawaban harus salah satu kode pilihan.', 'correctAnswer');
      }
      correctAnswer = { optionId };
    } else {
      const raw = Array.isArray(correct?.optionIds) ? correct.optionIds : [];
      const optionIds = [...new Set(raw.map((value) => str(value)).filter(Boolean))];
      if (optionIds.length === 0 || optionIds.some((id) => !ids.has(id))) {
        throw validation(
          'Kunci PG kompleks harus daftar kode pilihan yang valid.',
          'correctAnswer',
        );
      }
      correctAnswer = { optionIds };
    }
  } else if (type === 'true_false') {
    options = [
      { id: 'true', text: 'Benar' },
      { id: 'false', text: 'Salah' },
    ];
    if (typeof correct?.value !== 'boolean') {
      throw validation('Kunci benar-salah harus true atau false.', 'correctAnswer');
    }
    correctAnswer = { value: correct.value };
  } else if (type === 'matching') {
    const raw = (body.options ?? {}) as Record<string, unknown>;
    const left = optionList(raw.left, 'Kolom kiri');
    const right = optionList(raw.right, 'Kolom kanan');
    if (left.length < 2 || right.length < 2) {
      throw validation('Menjodohkan butuh minimal 2 pasangan.', 'options');
    }
    if (left.length !== right.length) {
      throw validation('Jumlah kolom kiri dan kanan harus sama.', 'options');
    }
    options = { left, right };
    const pairsRaw = (correct?.pairs ?? {}) as Record<string, unknown>;
    const rightIds = new Set(right.map((option) => option.id));
    const pairs: Record<string, string> = {};
    const usedRight = new Set<string>();
    for (const item of left) {
      const target = str(pairsRaw[item.id]);
      if (!rightIds.has(target)) {
        throw validation(
          `Pasangan untuk "${item.text}" belum diisi dengan kode kanan yang valid.`,
          'correctAnswer',
        );
      }
      if (usedRight.has(target)) {
        throw validation('Satu pilihan kanan tidak boleh dipasangkan dua kali.', 'correctAnswer');
      }
      usedRight.add(target);
      pairs[item.id] = target;
    }
    correctAnswer = { pairs };
  } else if (type === 'short_answer') {
    options = [];
    const raw = Array.isArray(correct?.answers) ? correct.answers : [];
    const answers = [...new Set(raw.map((value) => str(value)).filter(Boolean))];
    if (answers.length === 0) {
      throw validation('Isian singkat butuh minimal satu jawaban yang diterima.', 'correctAnswer');
    }
    correctAnswer = { answers };
  } else {
    options = [];
    correctAnswer = null;
  }

  return {
    type,
    stem,
    options,
    correctAnswer,
    explanation: nullableStr(body.explanation),
    topic: nullableStr(body.topic)?.slice(0, 200) ?? null,
    difficulty,
    points: Math.round(points * 100) / 100,
  };
}

/** Normalisasi jawaban isian singkat: huruf, spasi, tanda baca, harakat. */
export function normalizeShortAnswer(value: unknown): string {
  return str(value)
    .normalize('NFKC')
    .toLowerCase()
    // Harakat/tanwin Arab, superscript alef, dan tatweel tidak membedakan.
    .replace(/[\u064B-\u0652\u0670\u0640]/g, '')
    // Diakritik Latin.
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface ScoreResult {
  /** null = menunggu penilaian manual (essay). */
  score: number | null;
  isCorrect: boolean | null;
}

/** Koreksi otomatis satu jawaban objektif. Essay mengembalikan null. */
export function scoreAnswer(
  type: string,
  correctAnswer: unknown,
  answer: unknown,
  points: number,
): ScoreResult {
  const correct = (correctAnswer ?? {}) as Record<string, unknown>;
  const given = (answer ?? {}) as Record<string, unknown>;
  const round = (value: number) => Math.round(value * 100) / 100;

  if (type === 'essay') return { score: null, isCorrect: null };
  if (answer === null || answer === undefined) return { score: 0, isCorrect: false };

  if (type === 'multiple_choice') {
    const ok = str(given.optionId) !== '' && str(given.optionId) === str(correct.optionId);
    return { score: ok ? points : 0, isCorrect: ok };
  }
  if (type === 'true_false') {
    const ok = typeof given.value === 'boolean' && given.value === correct.value;
    return { score: ok ? points : 0, isCorrect: ok };
  }
  if (type === 'multiple_response') {
    const correctIds = new Set(
      (Array.isArray(correct.optionIds) ? correct.optionIds : []).map((v) => str(v)),
    );
    const chosen = new Set(
      (Array.isArray(given.optionIds) ? given.optionIds : []).map((v) => str(v)).filter(Boolean),
    );
    if (correctIds.size === 0) return { score: 0, isCorrect: false };
    let hits = 0;
    let misses = 0;
    for (const id of chosen) {
      if (correctIds.has(id)) hits += 1;
      else misses += 1;
    }
    // Skor parsial: pilihan salah mengurangi, lantai 0.
    const ratio = Math.max(0, (hits - misses) / correctIds.size);
    return {
      score: round(points * ratio),
      isCorrect: hits === correctIds.size && misses === 0,
    };
  }
  if (type === 'matching') {
    const pairs = (correct.pairs ?? {}) as Record<string, unknown>;
    const givenPairs = (given.pairs ?? {}) as Record<string, unknown>;
    const leftIds = Object.keys(pairs);
    if (leftIds.length === 0) return { score: 0, isCorrect: false };
    const hits = leftIds.filter((id) => str(givenPairs[id]) === str(pairs[id])).length;
    return {
      score: round((points * hits) / leftIds.length),
      isCorrect: hits === leftIds.length,
    };
  }
  if (type === 'short_answer') {
    const accepted = (Array.isArray(correct.answers) ? correct.answers : []).map((value) =>
      normalizeShortAnswer(value),
    );
    const ok =
      normalizeShortAnswer(given.text) !== '' &&
      accepted.includes(normalizeShortAnswer(given.text));
    return { score: ok ? points : 0, isCorrect: ok };
  }
  return { score: 0, isCorrect: false };
}

/** Validasi bentuk jawaban siswa sebelum autosave (longgar tapi terstruktur). */
export function validateAnswerShape(type: string, answer: unknown): Record<string, unknown> {
  if (answer === null || answer === undefined) return {};
  if (typeof answer !== 'object' || Array.isArray(answer)) {
    throw validation('Jawaban harus berupa objek.', 'answer');
  }
  const given = answer as Record<string, unknown>;
  if (type === 'multiple_choice') return { optionId: str(given.optionId) };
  if (type === 'multiple_response') {
    const raw = Array.isArray(given.optionIds) ? given.optionIds : [];
    return { optionIds: [...new Set(raw.map((v) => str(v)).filter(Boolean))] };
  }
  if (type === 'true_false') {
    return typeof given.value === 'boolean' ? { value: given.value } : {};
  }
  if (type === 'matching') {
    const pairsRaw = (given.pairs ?? {}) as Record<string, unknown>;
    const pairs: Record<string, string> = {};
    for (const [key, value] of Object.entries(pairsRaw)) {
      if (str(value)) pairs[key] = str(value);
    }
    return { pairs };
  }
  // short_answer & essay
  return { text: typeof given.text === 'string' ? given.text.slice(0, 20000) : '' };
}

export function answerIsEmpty(type: string, answer: unknown): boolean {
  const given = (answer ?? {}) as Record<string, unknown>;
  if (type === 'multiple_choice') return !str(given.optionId);
  if (type === 'multiple_response') {
    return !Array.isArray(given.optionIds) || given.optionIds.length === 0;
  }
  if (type === 'true_false') return typeof given.value !== 'boolean';
  if (type === 'matching') {
    return Object.keys((given.pairs ?? {}) as Record<string, unknown>).length === 0;
  }
  return !str(given.text);
}

/* ================= Bank soal ================= */

const BANK_SELECT = `
  b.id, b.institution_id AS "institutionId", b.unit_id AS "unitId",
  u.name AS "unitName", u.level AS "unitLevel",
  b.subject_id AS "subjectId", sub.name AS "subjectName", sub.code AS "subjectCode",
  sub.category AS "subjectCategory",
  b.level, b.name, b.description, b.visibility,
  b.owner_teacher_id AS "ownerTeacherId", t.full_name AS "ownerTeacherName",
  b.created_by AS "createdBy",
  (SELECT count(*) FROM questions q WHERE q.bank_id = b.id) AS "questionCount",
  b.created_at AS "createdAt", b.updated_at AS "updatedAt"`;
const BANK_FROM = `
  FROM question_banks b
  LEFT JOIN units u ON u.id = b.unit_id
  JOIN subjects sub ON sub.id = b.subject_id
  LEFT JOIN teachers t ON t.id = b.owner_teacher_id`;

export interface BankRow extends Record<string, unknown> {
  id: string;
  unitId: string | null;
  subjectId: string;
  level: string;
  visibility: string;
  ownerTeacherId: string | null;
  createdBy: string | null;
  questionCount: string | number;
}

async function bankOrThrow(db: Db, id: string): Promise<BankRow> {
  if (!isUuid(id)) throw new ApiError(404, 'not_found', 'Bank soal tidak ditemukan.');
  const result = await db.query(`SELECT ${BANK_SELECT} ${BANK_FROM} WHERE b.id = $1`, [id]);
  if (!result.rows[0]) throw new ApiError(404, 'not_found', 'Bank soal tidak ditemukan.');
  return result.rows[0] as BankRow;
}

function normalizeBank(row: BankRow): Record<string, unknown> {
  return { ...row, questionCount: Number(row.questionCount) };
}

export async function assertCanReadBank(
  db: Db,
  user: CurrentUser,
  bank: BankRow,
): Promise<void> {
  const allowed = await canReadBankLike(db, user, {
    unit_id: bank.unitId,
    visibility: bank.visibility,
    owner_teacher_id: bank.ownerTeacherId,
    created_by: bank.createdBy,
  });
  if (!allowed) throw new ApiError(403, 'forbidden', 'Bank soal ini di luar cakupan Anda.');
}

/** Mengubah bank/soal: pemilik guru atau admin. Bank bersama tetap milik penulisnya. */
export async function assertCanModifyBank(
  db: Db,
  user: CurrentUser,
  bank: BankRow,
): Promise<void> {
  if (isAdmin(user)) {
    if (bank.unitId) await assertStaffUnitVisible(db, user, bank.unitId);
    return;
  }
  if (user.role === 'teacher') {
    const teacherId = await requireTeacherId(db, user);
    if (bank.createdBy === user.id || bank.ownerTeacherId === teacherId) return;
    throw new ApiError(
      403,
      'forbidden',
      'Bank soal bersama hanya bisa diubah pemiliknya; Anda boleh membaca dan memakainya untuk ujian.',
    );
  }
  throw new ApiError(
    403,
    'forbidden',
    isReadOnlyStaff(user)
      ? 'Peran Anda hanya bisa melihat (read-only).'
      : 'Peran Anda tidak diizinkan mengubah bank soal.',
  );
}

export async function listQuestionBanks(db: Db, user: CurrentUser, url: URL) {
  requireRole(user, [...STAFF_READ]);
  await institutionOrThrow(db, user);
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
      else where.push(`(b.unit_id = ANY(${push(visible)}::uuid[]) OR b.unit_id IS NULL)`);
    }
    if (isReadOnlyStaff(user)) where.push(`b.unit_id IS NOT NULL`);
  } else {
    const teacherId = await requireTeacherId(db, user);
    where.push(
      `(b.owner_teacher_id = ${push(teacherId)} OR b.created_by = ${push(user.id)}
        OR (b.visibility = 'unit' AND b.unit_id IN (
          SELECT unit_id FROM teacher_units WHERE teacher_id = ${push(teacherId)}
          UNION SELECT unit_id FROM classes WHERE homeroom_teacher_id = ${push(teacherId)}
          UNION SELECT c.unit_id FROM teaching_assignments ta
                JOIN classes c ON c.id = ta.class_id WHERE ta.teacher_id = ${push(teacherId)}
          UNION SELECT unit_id FROM schedule_slots WHERE teacher_id = ${push(teacherId)}
        )))`,
    );
  }

  const search = str(url.searchParams.get('search'));
  if (search) where.push(`b.name ILIKE ${push(`%${search}%`)}`);
  for (const [param, column] of [
    ['unitId', 'b.unit_id'],
    ['subjectId', 'b.subject_id'],
  ] as const) {
    const value = url.searchParams.get(param);
    if (value) {
      if (!isUuid(value)) throw validation(`Filter ${param} tidak valid.`);
      where.push(`${column} = ${push(value)}`);
    }
  }
  const level = url.searchParams.get('level');
  if (level) {
    if (!LEVELS.includes(level)) throw validation('Jenjang harus MI, MTs, atau MA.');
    where.push(`b.level = ${push(level)}`);
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = await db.query<{ count: string }>(
    `SELECT count(*) FROM question_banks b ${whereSql}`,
    values,
  );
  const result = await db.query(
    `SELECT ${BANK_SELECT} ${BANK_FROM} ${whereSql}
     ORDER BY b.created_at DESC LIMIT ${push(params.pageSize)} OFFSET ${push(params.offset)}`,
    values,
  );
  return paged(
    (result.rows as BankRow[]).map(normalizeBank),
    Number(total.rows[0].count),
    params,
  );
}

export async function getQuestionBank(db: Db, user: CurrentUser, id: string) {
  requireRole(user, [...STAFF_READ]);
  const bank = await bankOrThrow(db, id);
  await assertCanReadBank(db, user, bank);
  return normalizeBank(bank);
}

async function bankPayload(
  db: Db,
  user: CurrentUser,
  body: Record<string, unknown>,
  existing?: BankRow,
) {
  const pick = (key: string) => (body[key] === undefined ? existing?.[key] : body[key]);
  const subjectId = requiredStr(pick('subjectId'), 'subjectId', 'Mata pelajaran');
  const subject = await subjectOrThrow(db, subjectId);
  const level = requiredStr(pick('level'), 'level', 'Jenjang');
  if (!LEVELS.includes(level)) throw validation('Jenjang harus MI, MTs, atau MA.', 'level');
  if (!subject.levels.includes(level)) {
    throw validation(`Mata pelajaran ${subject.name} tidak dipakai di jenjang ${level}.`);
  }
  const visibility = str(pick('visibility') ?? 'private');
  if (!['private', 'unit'].includes(visibility)) {
    throw validation('Visibilitas bank harus private atau unit.', 'visibility');
  }
  let unitId = nullableStr(pick('unitId'));
  if (visibility === 'unit' && !unitId) {
    throw validation('Bank bersama wajib memilih unit.', 'unitId');
  }
  if (unitId) {
    const unit = await unitOrThrow(db, unitId);
    if (unit.level !== level) {
      throw validation(`Unit ${unit.name} jenjangnya ${unit.level}, bukan ${level}.`);
    }
    if (isAdmin(user)) await assertStaffUnitVisible(db, user, unitId);
    if (user.role === 'teacher') {
      const teacherId = await requireTeacherId(db, user);
      if (!(await teacherInUnit(db, teacherId, unitId))) {
        throw new ApiError(403, 'forbidden', 'Anda tidak mengajar di unit tersebut.');
      }
    }
  }
  return {
    subjectId,
    level,
    unitId,
    visibility,
    name: requiredStr(pick('name'), 'name', 'Nama bank soal'),
    description: nullableStr(pick('description')),
  };
}

export async function createQuestionBank(
  db: Db,
  user: CurrentUser,
  body: Record<string, unknown>,
) {
  requireRole(user, ['system_admin', 'madrasah_admin', 'teacher']);
  const institutionId = await institutionOrThrow(db, user);
  const payload = await bankPayload(db, user, body);
  const ownerTeacherId = user.role === 'teacher' ? await requireTeacherId(db, user) : null;
  const result = await db.query<{ id: string }>(
    `INSERT INTO question_banks (institution_id, unit_id, subject_id, level, name,
                                 description, visibility, owner_teacher_id, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
    [
      institutionId, payload.unitId, payload.subjectId, payload.level, payload.name,
      payload.description, payload.visibility, ownerTeacherId, user.id,
    ],
  );
  const bank = normalizeBank(await bankOrThrow(db, result.rows[0].id));
  await audit(db, user, 'create', 'question_bank', bank.id as string, null, bank, payload.unitId);
  return bank;
}

export async function updateQuestionBank(
  db: Db,
  user: CurrentUser,
  id: string,
  body: Record<string, unknown>,
) {
  const existing = await bankOrThrow(db, id);
  await assertCanModifyBank(db, user, existing);
  const payload = await bankPayload(db, user, body, existing);
  await db.query(
    `UPDATE question_banks SET unit_id=$1, subject_id=$2, level=$3, name=$4,
            description=$5, visibility=$6, updated_at=now() WHERE id=$7`,
    [
      payload.unitId, payload.subjectId, payload.level, payload.name,
      payload.description, payload.visibility, id,
    ],
  );
  const updated = normalizeBank(await bankOrThrow(db, id));
  await audit(db, user, 'update', 'question_bank', id, normalizeBank(existing), updated, payload.unitId);
  return updated;
}

export async function deleteQuestionBank(
  db: Db,
  user: CurrentUser,
  id: string,
  upload: UploadContext,
) {
  const existing = await bankOrThrow(db, id);
  await assertCanModifyBank(db, user, existing);
  const used = await db.query<{ total: string }>(
    `SELECT count(*) AS total FROM exam_questions eq
     JOIN questions q ON q.id = eq.question_id WHERE q.bank_id = $1`,
    [id],
  );
  if (Number(used.rows[0].total) > 0) {
    throw new ApiError(
      409,
      'conflict',
      'Bank ini berisi soal yang sudah dipakai ujian, jadi tidak bisa dihapus.',
    );
  }
  const images = await db.query<{ image_file_id: string | null; options: unknown }>(
    'SELECT image_file_id, options FROM questions WHERE bank_id = $1',
    [id],
  );
  await db.query('DELETE FROM question_banks WHERE id = $1', [id]);
  for (const row of images.rows) {
    await deleteFileIfUnreferenced(db, upload.dataDir, row.image_file_id);
    for (const imageId of optionImageIds(row.options)) {
      await deleteFileIfUnreferenced(db, upload.dataDir, imageId);
    }
  }
  await audit(db, user, 'delete', 'question_bank', id, normalizeBank(existing), null, existing.unitId);
  return { ok: true };
}

/* ================= Soal ================= */

const QUESTION_SELECT = `
  q.id, q.bank_id AS "bankId", q.type, q.stem, q.options,
  q.correct_answer AS "correctAnswer", q.explanation, q.difficulty,
  q.points, q.topic, q.image_file_id AS "imageFileId",
  CASE WHEN f.id IS NULL THEN NULL ELSE json_build_object(
    'id', f.id, 'originalName', f.original_name, 'mimeType', f.mime_type,
    'sizeBytes', f.size_bytes, 'downloadUrl', '/api/files/' || f.id::text
  ) END AS image,
  EXISTS (SELECT 1 FROM exam_questions eq WHERE eq.question_id = q.id) AS "usedInExam",
  q.created_by AS "createdBy", q.created_at AS "createdAt", q.updated_at AS "updatedAt"`;
const QUESTION_FROM = `
  FROM questions q LEFT JOIN files f ON f.id = q.image_file_id`;

interface QuestionRow extends Record<string, unknown> {
  id: string;
  bankId: string;
  type: string;
  points: string | number;
  imageFileId: string | null;
  usedInExam: boolean;
}

function normalizeQuestion(row: QuestionRow): Record<string, unknown> {
  const image = row.image as Record<string, unknown> | null;
  return {
    ...row,
    points: Number(row.points),
    typeLabel: QUESTION_TYPE_LABELS[row.type as QuestionType] ?? row.type,
    image: image ? { ...image, sizeBytes: Number(image.sizeBytes) } : null,
  };
}

async function questionOrThrow(db: Db, id: string): Promise<QuestionRow> {
  if (!isUuid(id)) throw new ApiError(404, 'not_found', 'Soal tidak ditemukan.');
  const result = await db.query(
    `SELECT ${QUESTION_SELECT} ${QUESTION_FROM} WHERE q.id = $1`,
    [id],
  );
  if (!result.rows[0]) throw new ApiError(404, 'not_found', 'Soal tidak ditemukan.');
  return result.rows[0] as QuestionRow;
}

export async function listQuestions(
  db: Db,
  user: CurrentUser,
  bankId: string,
  url: URL,
) {
  requireRole(user, [...STAFF_READ]);
  const bank = await bankOrThrow(db, bankId);
  await assertCanReadBank(db, user, bank);
  const params = pageParams(url);
  const where = ['q.bank_id = $1'];
  const values: unknown[] = [bankId];
  const push = (value: unknown) => {
    values.push(value);
    return `$${values.length}`;
  };
  const search = str(url.searchParams.get('search'));
  if (search) where.push(`q.stem ILIKE ${push(`%${search}%`)}`);
  const type = url.searchParams.get('type');
  if (type) {
    if (!QUESTION_TYPES.includes(type as QuestionType)) throw validation('Tipe soal tidak dikenal.');
    where.push(`q.type = ${push(type)}`);
  }
  const topic = url.searchParams.get('topic');
  if (topic) where.push(`q.topic ILIKE ${push(`%${topic}%`)}`);
  const difficulty = url.searchParams.get('difficulty');
  if (difficulty) {
    if (!DIFFICULTIES.includes(difficulty)) throw validation('Tingkat kesulitan tidak dikenal.');
    where.push(`q.difficulty = ${push(difficulty)}`);
  }
  const whereSql = `WHERE ${where.join(' AND ')}`;
  const total = await db.query<{ count: string }>(
    `SELECT count(*) FROM questions q ${whereSql}`,
    values,
  );
  const result = await db.query(
    `SELECT ${QUESTION_SELECT} ${QUESTION_FROM} ${whereSql}
     ORDER BY q.created_at ASC LIMIT ${push(params.pageSize)} OFFSET ${push(params.offset)}`,
    values,
  );
  return {
    bank: normalizeBank(bank),
    ...paged(
      (result.rows as QuestionRow[]).map(normalizeQuestion),
      Number(total.rows[0].count),
      params,
    ),
  };
}

async function resolveImageFileId(
  db: Db,
  user: CurrentUser,
  body: Record<string, unknown>,
  upload: UploadContext,
  bank: BankRow,
  existing?: QuestionRow,
): Promise<string | null> {
  if (upload.file) {
    const validated = validateUpload(upload.file, upload.maxUploadBytes);
    if (!validated.mimeType.startsWith('image/')) {
      throw validation('Gambar soal harus berkas gambar (JPG/PNG/GIF/WebP).', 'file');
    }
    const stored = await storeUpload(db, user, upload.dataDir, validated, {
      institutionId: bank.institutionId as string,
      unitId: bank.unitId,
    });
    return stored.id;
  }
  if (body.imageFileId !== undefined) {
    const fileId = nullableStr(body.imageFileId);
    if (!fileId) return null;
    const file = await assertUsableFile(db, user, fileId);
    if (!file.mimeType.startsWith('image/')) {
      throw validation('Gambar soal harus berkas gambar (JPG/PNG/GIF/WebP).', 'imageFileId');
    }
    return file.id;
  }
  return existing?.imageFileId ?? null;
}

function optionImageIds(options: unknown): string[] {
  const ids = new Set<string>();
  const collect = (value: unknown) => {
    if (Array.isArray(value)) {
      for (const item of value) {
        const id = nullableStr((item as Record<string, unknown>)?.imageFileId);
        if (id) ids.add(id);
      }
    } else if (value && typeof value === 'object') {
      collect((value as Record<string, unknown>).left);
      collect((value as Record<string, unknown>).right);
    }
  };
  collect(options);
  return [...ids];
}

/** Gambar pilihan harus unggahan sendiri/admin atau sudah dipakai bank ini. */
async function validateOptionImages(
  db: Db,
  user: CurrentUser,
  bankId: string,
  shape: NormalizedQuestion,
): Promise<void> {
  for (const id of optionImageIds(shape.options)) {
    try {
      const file = await assertUsableFile(db, user, id);
      if (!file.mimeType.startsWith('image/')) {
        throw validation('Gambar pilihan harus berkas gambar (JPG/PNG/GIF/WebP).', 'options');
      }
    } catch (error) {
      if (error instanceof ApiError && error.status === 403) {
        const used = await db.query(
          `SELECT 1 FROM questions WHERE bank_id = $1 AND options::text LIKE '%' || $2 || '%'`,
          [bankId, id],
        );
        if (used.rows.length > 0) continue;
      }
      throw error;
    }
  }
}

export async function createQuestion(
  db: Db,
  user: CurrentUser,
  bankId: string,
  body: Record<string, unknown>,
  upload: UploadContext,
) {
  const bank = await bankOrThrow(db, bankId);
  await assertCanModifyBank(db, user, bank);
  const shape = normalizeQuestionShape(body);
  await validateOptionImages(db, user, bankId, shape);
  const imageFileId = await resolveImageFileId(db, user, body, upload, bank);
  try {
    const result = await db.query<{ id: string }>(
      `INSERT INTO questions (bank_id, type, stem, options, correct_answer, explanation,
                              difficulty, points, topic, image_file_id, created_by)
       VALUES ($1,$2,$3,$4::jsonb,$5::jsonb,$6,$7,$8,$9,$10,$11) RETURNING id`,
      [
        bankId, shape.type, shape.stem, JSON.stringify(shape.options),
        shape.correctAnswer === null ? null : JSON.stringify(shape.correctAnswer),
        shape.explanation, shape.difficulty, shape.points, shape.topic, imageFileId, user.id,
      ],
    );
    const created = normalizeQuestion(await questionOrThrow(db, result.rows[0].id));
    await audit(db, user, 'create', 'question', created.id as string, null, created, bank.unitId);
    return created;
  } catch (error) {
    if (upload.file && imageFileId) {
      await deleteFileIfUnreferenced(db, upload.dataDir, imageFileId);
    }
    throw error;
  }
}

async function assertQuestionNotUsed(db: Db, question: QuestionRow): Promise<void> {
  if (question.usedInExam) {
    throw new ApiError(
      409,
      'question_locked',
      'Soal ini sudah dipakai ujian sehingga terkunci. Duplikat soal ini untuk membuat versi baru yang bisa diedit.',
    );
  }
  void db;
}

export async function updateQuestion(
  db: Db,
  user: CurrentUser,
  questionId: string,
  body: Record<string, unknown>,
  upload: UploadContext,
) {
  const existing = await questionOrThrow(db, questionId);
  const bank = await bankOrThrow(db, existing.bankId);
  await assertCanModifyBank(db, user, bank);
  await assertQuestionNotUsed(db, existing);
  const merged = {
    type: body.type ?? existing.type,
    stem: body.stem ?? existing.stem,
    options: body.options ?? existing.options,
    correctAnswer: body.correctAnswer ?? existing.correctAnswer,
    explanation: body.explanation ?? existing.explanation,
    difficulty: body.difficulty ?? existing.difficulty,
    points: body.points ?? existing.points,
    topic: body.topic ?? existing.topic,
  };
  const shape = normalizeQuestionShape(merged);
  await validateOptionImages(db, user, existing.bankId, shape);
  const imageFileId = await resolveImageFileId(db, user, body, upload, bank, existing);
  await db.query(
    `UPDATE questions SET type=$1, stem=$2, options=$3::jsonb, correct_answer=$4::jsonb,
            explanation=$5, difficulty=$6, points=$7, topic=$8, image_file_id=$9, updated_at=now()
     WHERE id=$10`,
    [
      shape.type, shape.stem, JSON.stringify(shape.options),
      shape.correctAnswer === null ? null : JSON.stringify(shape.correctAnswer),
      shape.explanation, shape.difficulty, shape.points, shape.topic, imageFileId, questionId,
    ],
  );
  if (existing.imageFileId && existing.imageFileId !== imageFileId) {
    await deleteFileIfUnreferenced(db, upload.dataDir, existing.imageFileId);
  }
  for (const imageId of optionImageIds(existing.options)) {
    if (!optionImageIds(shape.options).includes(imageId)) {
      await deleteFileIfUnreferenced(db, upload.dataDir, imageId);
    }
  }
  const updated = normalizeQuestion(await questionOrThrow(db, questionId));
  await audit(db, user, 'update', 'question', questionId, normalizeQuestion(existing), updated, bank.unitId);
  return updated;
}

export async function deleteQuestion(
  db: Db,
  user: CurrentUser,
  questionId: string,
  upload: UploadContext,
) {
  const existing = await questionOrThrow(db, questionId);
  const bank = await bankOrThrow(db, existing.bankId);
  await assertCanModifyBank(db, user, bank);
  await assertQuestionNotUsed(db, existing);
  await db.query('DELETE FROM questions WHERE id = $1', [questionId]);
  await deleteFileIfUnreferenced(db, upload.dataDir, existing.imageFileId);
  for (const imageId of optionImageIds(existing.options)) {
    await deleteFileIfUnreferenced(db, upload.dataDir, imageId);
  }
  await audit(db, user, 'delete', 'question', questionId, normalizeQuestion(existing), null, bank.unitId);
  return { ok: true };
}

/** Duplikat soal (termasuk yang terkunci) menjadi soal baru bebas edit. */
export async function duplicateQuestion(
  db: Db,
  user: CurrentUser,
  questionId: string,
  body: Record<string, unknown>,
) {
  const existing = await questionOrThrow(db, questionId);
  const sourceBank = await bankOrThrow(db, existing.bankId);
  await assertCanReadBank(db, user, sourceBank);
  const targetBankId = nullableStr(body.bankId) ?? existing.bankId;
  const targetBank = await bankOrThrow(db, targetBankId);
  await assertCanModifyBank(db, user, targetBank);
  const result = await db.query<{ id: string }>(
    `INSERT INTO questions (bank_id, type, stem, options, correct_answer, explanation,
                            difficulty, points, topic, image_file_id, created_by)
     SELECT $1, type, stem, options, correct_answer, explanation, difficulty,
            points, topic, image_file_id, $2
     FROM questions WHERE id = $3 RETURNING id`,
    [targetBankId, user.id, questionId],
  );
  const created = normalizeQuestion(await questionOrThrow(db, result.rows[0].id));
  await audit(
    db, user, 'duplicate', 'question', created.id as string,
    { sourceQuestionId: questionId }, created, targetBank.unitId,
  );
  return created;
}

/* ================= Impor/ekspor soal ================= */

export const QUESTION_TEMPLATE_COLUMNS = [
  'tipe', 'soal', 'opsi', 'jawaban_benar', 'pembahasan', 'tingkat_kesulitan', 'poin', 'topik',
];
const QUESTION_TEMPLATE_EXAMPLES: string[][] = [
  [
    'pilihan_ganda',
    'Rukun Islam yang pertama adalah …',
    'Syahadat|Shalat|Zakat|Puasa',
    'A',
    'Syahadat adalah rukun Islam pertama.',
    'mudah',
    '1',
    '',
  ],
  [
    'pg_kompleks',
    'Yang termasuk rukun wudhu adalah …',
    'Membasuh wajah|Membasuh telinga|Membasuh tangan|Berkumur',
    'A,C',
    '',
    'sedang',
    '2',
    '',
  ],
  ['benar_salah', 'Puasa Ramadhan hukumnya wajib bagi Muslim yang mampu.', '', 'benar', '', 'mudah', '1', ''],
  [
    'menjodohkan',
    'Jodohkan istilah berikut dengan artinya.',
    'Shalat=ibadah wajib lima waktu|Zakat=mengeluarkan sebagian harta|Haji=ibadah ke Baitullah',
    '',
    '',
    'sedang',
    '3',
    '',
  ],
  ['isian_singkat', 'Ibu kota Indonesia adalah …', '', 'Jakarta', '', 'mudah', '1', ''],
  ['essay', 'Jelaskan hikmah puasa Ramadhan bagi kehidupan sehari-hari.', '', '', '', 'sedang', '5', ''],
];

const TYPE_ALIASES: Record<string, QuestionType> = {
  pilihan_ganda: 'multiple_choice',
  pg: 'multiple_choice',
  multiple_choice: 'multiple_choice',
  pg_kompleks: 'multiple_response',
  pilihan_ganda_kompleks: 'multiple_response',
  multiple_response: 'multiple_response',
  benar_salah: 'true_false',
  true_false: 'true_false',
  menjodohkan: 'matching',
  matching: 'matching',
  isian_singkat: 'short_answer',
  isian: 'short_answer',
  short_answer: 'short_answer',
  essay: 'essay',
  uraian: 'essay',
};

export async function questionTemplateFile(format: string) {
  if (format === 'docx') return wordTemplateFile();
  if (format === 'xlsx') {
    return {
      buffer: await writeExcel('Bank Soal', QUESTION_TEMPLATE_COLUMNS, QUESTION_TEMPLATE_EXAMPLES),
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      filename: 'template-impor-soal.xlsx',
    };
  }
  return {
    buffer: Buffer.from(toCsv(QUESTION_TEMPLATE_COLUMNS, QUESTION_TEMPLATE_EXAMPLES), 'utf8'),
    contentType: 'text/csv; charset=utf-8',
    filename: 'template-impor-soal.csv',
  };
}

function splitPipe(value: string): string[] {
  return value
    .split('|')
    .map((item) => item.trim())
    .filter(Boolean);
}

/** Satu baris template -> bentuk soal API. Melempar Error berbahasa Indonesia. */
function rowToQuestion(data: Record<string, string>): Record<string, unknown> {
  const typeKey = (data.tipe ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  const type = TYPE_ALIASES[typeKey];
  if (!type) {
    throw new Error(
      `Tipe "${data.tipe}" tidak dikenal (pilihan_ganda, pg_kompleks, benar_salah, menjodohkan, isian_singkat, essay).`,
    );
  }
  const base: Record<string, unknown> = {
    type,
    stem: data.soal ?? '',
    explanation: data.pembahasan || null,
    difficulty: (data.tingkat_kesulitan || 'sedang').trim().toLowerCase(),
    points: data.poin ? Number(data.poin.replace(',', '.')) : 1,
    topic: data.topik || null,
  };
  const answer = (data.jawaban_benar ?? '').trim();
  if (type === 'multiple_choice' || type === 'multiple_response') {
    const texts = splitPipe(data.opsi ?? '');
    base.options = texts.map((text, index) => ({
      id: String.fromCharCode(65 + index),
      text,
    }));
    const letters = answer
      .split(/[,;\s]+/)
      .map((letter) => letter.trim().toUpperCase())
      .filter(Boolean);
    if (type === 'multiple_choice') {
      if (letters.length !== 1) throw new Error('Jawaban pilihan ganda harus satu huruf, mis. B.');
      base.correctAnswer = { optionId: letters[0] };
    } else {
      base.correctAnswer = { optionIds: letters };
    }
  } else if (type === 'true_false') {
    const key = answer.toLowerCase();
    if (!['benar', 'salah', 'true', 'false'].includes(key)) {
      throw new Error('Jawaban benar_salah harus "benar" atau "salah".');
    }
    base.correctAnswer = { value: key === 'benar' || key === 'true' };
  } else if (type === 'matching') {
    const pairs = splitPipe(data.opsi ?? '').map((item) => {
      const [left, ...rest] = item.split('=');
      return { left: (left ?? '').trim(), right: rest.join('=').trim() };
    });
    if (pairs.some((pair) => !pair.left || !pair.right)) {
      throw new Error('Opsi menjodohkan harus format "kiri=kanan|kiri=kanan".');
    }
    base.options = {
      left: pairs.map((pair, index) => ({ id: `L${index + 1}`, text: pair.left })),
      // Urutan kanan dibalik agar tidak langsung sejajar dengan kuncinya.
      right: [...pairs].reverse().map((pair, index) => ({
        id: `R${pairs.length - index}`,
        text: pair.right,
      })),
    };
    const correctPairs: Record<string, string> = {};
    pairs.forEach((_, index) => {
      correctPairs[`L${index + 1}`] = `R${index + 1}`;
    });
    base.correctAnswer = { pairs: correctPairs };
  } else if (type === 'short_answer') {
    base.correctAnswer = { answers: splitPipe(answer) };
  }
  return base;
}

interface QuestionPreviewRow {
  rowNumber: number;
  data: Record<string, string>;
  valid: boolean;
  errors: string[];
  question: Record<string, unknown> | null;
}

async function buildQuestionPreview(
  buffer: Buffer,
  format: string,
  filename: string,
): Promise<{ rows: QuestionPreviewRow[]; summary: Record<string, number> }> {
  const isExcel = format === 'xlsx' || /\.xlsx$/i.test(filename);
  let rows: string[][];
  try {
    rows = isExcel ? await readExcelRows(buffer) : parseCsv(buffer.toString('utf8'));
  } catch {
    throw new ApiError(
      400,
      'invalid_file',
      'Berkas tidak bisa dibaca. Gunakan template CSV atau Excel (.xlsx) bank soal.',
    );
  }
  if (rows.length === 0) {
    throw new ApiError(400, 'invalid_file', 'Berkas kosong. Gunakan template bank soal.');
  }
  const headers = rows[0].map((header) =>
    header.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, ''),
  );
  if (!headers.includes('tipe') || !headers.includes('soal')) {
    throw new ApiError(
      400,
      'invalid_file',
      'Kolom "tipe" dan "soal" tidak ditemukan. Gunakan template impor soal.',
    );
  }
  const records = rows.slice(1);
  if (records.length > 1000) {
    throw new ApiError(400, 'invalid_file', 'Maksimal 1.000 soal per impor. Pecah berkasnya.');
  }
  const preview: QuestionPreviewRow[] = records.map((row, index) => {
    const data: Record<string, string> = {};
    headers.forEach((header, column) => {
      data[header] = (row[column] ?? '').trim();
    });
    const errors: string[] = [];
    let question: Record<string, unknown> | null = null;
    try {
      const shape = normalizeQuestionShape(rowToQuestion(data));
      question = { ...shape };
    } catch (error) {
      errors.push(error instanceof Error ? error.message : 'Baris tidak valid.');
    }
    return { rowNumber: index + 2, data, valid: errors.length === 0, errors, question };
  });
  return {
    rows: preview,
    summary: {
      total: preview.length,
      valid: preview.filter((row) => row.valid).length,
      invalid: preview.filter((row) => !row.valid).length,
    },
  };
}

export async function importQuestionsPreview(
  db: Db,
  user: CurrentUser,
  bankId: string,
  buffer: Buffer,
  format: string,
  filename: string,
) {
  const bank = await bankOrThrow(db, bankId);
  await assertCanModifyBank(db, user, bank);
  const preview = await buildQuestionPreview(buffer, format, filename);
  return {
    bank: normalizeBank(bank),
    rows: preview.rows.map(({ question, ...row }) => ({ ...row, question })),
    summary: preview.summary,
  };
}

export async function importQuestionsConfirm(
  db: Db,
  user: CurrentUser,
  bankId: string,
  buffer: Buffer,
  format: string,
  filename: string,
) {
  const bank = await bankOrThrow(db, bankId);
  await assertCanModifyBank(db, user, bank);
  const preview = await buildQuestionPreview(buffer, format, filename);
  let imported = 0;
  await db.transaction(async (tx) => {
    for (const row of preview.rows) {
      if (!row.valid || !row.question) continue;
      const shape = row.question as unknown as NormalizedQuestion;
      await tx.query(
        `INSERT INTO questions (bank_id, type, stem, options, correct_answer, explanation,
                                difficulty, points, topic, created_by)
         VALUES ($1,$2,$3,$4::jsonb,$5::jsonb,$6,$7,$8,$9,$10)`,
        [
          bankId, shape.type, shape.stem, JSON.stringify(shape.options),
          shape.correctAnswer === null ? null : JSON.stringify(shape.correctAnswer),
          shape.explanation, shape.difficulty, shape.points, shape.topic, user.id,
        ],
      );
      imported += 1;
    }
  });
  await audit(
    db, user, 'import', 'question_bank', bankId, null,
    { imported, invalid: preview.summary.invalid }, bank.unitId,
  );
  return {
    imported,
    skipped: preview.summary.invalid,
    summary: preview.summary,
    rows: preview.rows.map(({ question, ...row }) => ({ ...row, question })),
  };
}

/* ================= Impor soal dari Word (.docx) ================= */

/**
 * Pratinjau impor Word: parse dokumen, simpan gambar tertanam ke
 * penyimpanan berkas (milik pengunggah, bisa dibatalkan/dihapus dari UI),
 * tandai duplikat terhadap bank + di dalam berkas. Guru memperbaiki
 * hasil pratinjau di UI lalu mengirimkannya ke confirm.
 */
export async function importWordPreview(
  db: Db,
  user: CurrentUser,
  bankId: string,
  buffer: Buffer,
  filename: string,
  upload: UploadContext,
) {
  const bank = await bankOrThrow(db, bankId);
  await assertCanModifyBank(db, user, bank);
  const parsed = parseWordQuestions(buffer, filename);

  // Simpan gambar tertanam; yang tidak didukung ditandai, bukan menggagalkan.
  const storedImages = new Map<string, { id: string; downloadUrl: string }>();
  const imageWarnings = new Map<string, string>();
  for (const [key, image] of parsed.images) {
    try {
      const validated = validateUpload(
        {
          fieldName: 'file',
          filename: image.filename,
          contentType: 'application/octet-stream',
          data: image.data,
        },
        upload.maxUploadBytes,
      );
      if (!validated.mimeType.startsWith('image/')) throw new Error('bukan gambar');
      const stored = await storeUpload(db, user, upload.dataDir, validated, {
        institutionId: bank.institutionId as string,
        unitId: bank.unitId,
      });
      storedImages.set(key, { id: stored.id, downloadUrl: stored.downloadUrl });
    } catch {
      imageWarnings.set(
        key,
        `Gambar "${image.filename}" tidak didukung (gunakan JPG/PNG/GIF/WebP) dan dilewati.`,
      );
    }
  }

  const existing = await db.query<{ type: string; stem: string }>(
    'SELECT type, stem FROM questions WHERE bank_id = $1',
    [bankId],
  );
  const seen = new Set(
    existing.rows.map((row) => `${row.type}:${normalizeShortAnswer(row.stem)}`),
  );

  const rows = parsed.items.map((item) => {
    const warnings = [...item.warnings];
    const mapImage = (key: string | null) => {
      if (!key) return null;
      const stored = storedImages.get(key);
      if (!stored) {
        const warning = imageWarnings.get(key);
        if (warning && !warnings.includes(warning)) warnings.push(warning);
        return null;
      }
      return stored;
    };
    const question = item.question;
    const stemImage = mapImage(question.imageKey);
    const mapOptions = (options: unknown): unknown => {
      if (Array.isArray(options)) {
        return options.map((option) => {
          const image = mapImage(option.imageKey);
          return {
            id: option.id,
            text: option.text,
            imageFileId: image?.id ?? null,
            image: image
              ? { id: image.id, downloadUrl: image.downloadUrl }
              : null,
          };
        });
      }
      const matching = options as { left: never[]; right: never[] };
      return { left: mapOptions(matching.left), right: mapOptions(matching.right) };
    };
    const duplicateKey = `${question.type}:${normalizeShortAnswer(question.stem)}`;
    const duplicate = seen.has(duplicateKey);
    if (duplicate) {
      warnings.push('Soal yang sama sudah ada di bank ini (atau muncul dua kali di berkas).');
    } else {
      seen.add(duplicateKey);
    }
    const status =
      item.errors.length > 0
        ? 'gagal'
        : warnings.length > 0
          ? 'perlu_dicek'
          : 'siap';
    return {
      number: item.number,
      status,
      errors: item.errors,
      warnings,
      duplicate,
      question: {
        type: question.type,
        stem: question.stem,
        options: mapOptions(question.options),
        correctAnswer: question.correctAnswer,
        explanation: question.explanation,
        difficulty: question.difficulty,
        points: question.points,
        topic: question.topic,
        imageFileId: stemImage?.id ?? null,
        image: stemImage
          ? { id: stemImage.id, downloadUrl: stemImage.downloadUrl }
          : null,
      },
    };
  });

  return {
    bank: normalizeBank(bank),
    filename,
    rows,
    summary: {
      total: rows.length,
      siap: rows.filter((row) => row.status === 'siap').length,
      perluDicek: rows.filter((row) => row.status === 'perlu_dicek').length,
      gagal: rows.filter((row) => row.status === 'gagal').length,
      duplikat: rows.filter((row) => row.duplicate).length,
    },
  };
}

/**
 * Simpan hasil pratinjau Word yang sudah diperiksa/diperbaiki guru.
 * Baris yang tidak dipilih dilewati; baris tidak valid dilaporkan,
 * tidak menggagalkan baris lain.
 */
export async function importWordConfirm(
  db: Db,
  user: CurrentUser,
  bankId: string,
  body: Record<string, unknown>,
  upload: UploadContext,
) {
  const bank = await bankOrThrow(db, bankId);
  await assertCanModifyBank(db, user, bank);
  const rawRows = Array.isArray(body.rows) ? body.rows : null;
  if (!rawRows || rawRows.length === 0) {
    throw validation('Tidak ada soal yang dikirim untuk disimpan.', 'rows');
  }
  if (rawRows.length > 500) {
    throw validation('Maksimal 500 soal per impor.', 'rows');
  }
  const filename = str(body.filename).slice(0, 200);
  const defaultTopic = nullableStr(body.topic)?.slice(0, 200) ?? null;
  const defaultDifficulty = str(body.difficulty);
  const results: Array<Record<string, unknown>> = [];
  let imported = 0;
  let skipped = 0;

  for (const raw of rawRows) {
    const row = (raw ?? {}) as Record<string, unknown>;
    const number = num(row.number) ?? results.length + 1;
    if (row.include !== true) {
      skipped += 1;
      results.push({ number, status: 'dilewati' });
      continue;
    }
    try {
      const questionBody = { ...((row.question ?? {}) as Record<string, unknown>) };
      if (!questionBody.topic && defaultTopic) questionBody.topic = defaultTopic;
      if (!questionBody.difficulty && defaultDifficulty) {
        questionBody.difficulty = defaultDifficulty;
      }
      const shape = normalizeQuestionShape(questionBody);
      await validateOptionImages(db, user, bankId, shape);
      let imageFileId: string | null = null;
      const rawImageId = nullableStr(questionBody.imageFileId);
      if (rawImageId) {
        const file = await assertUsableFile(db, user, rawImageId);
        if (!file.mimeType.startsWith('image/')) {
          throw validation('Gambar soal harus berkas gambar.', 'imageFileId');
        }
        imageFileId = file.id;
      }
      const inserted = await db.query<{ id: string }>(
        `INSERT INTO questions (bank_id, type, stem, options, correct_answer, explanation,
                                difficulty, points, topic, image_file_id, created_by)
         VALUES ($1,$2,$3,$4::jsonb,$5::jsonb,$6,$7,$8,$9,$10,$11) RETURNING id`,
        [
          bankId, shape.type, shape.stem, JSON.stringify(shape.options),
          shape.correctAnswer === null ? null : JSON.stringify(shape.correctAnswer),
          shape.explanation, shape.difficulty, shape.points, shape.topic,
          imageFileId, user.id,
        ],
      );
      imported += 1;
      results.push({ number, status: 'tersimpan', questionId: inserted.rows[0].id });
    } catch (error) {
      skipped += 1;
      results.push({
        number,
        status: 'gagal',
        error: error instanceof Error ? error.message : 'Soal tidak valid.',
      });
    }
  }

  await audit(
    db, user, 'import_word', 'question_bank', bankId, null,
    { filename, imported, skipped }, bank.unitId,
  );
  void upload;
  return { imported, skipped, results };
}

function questionToRow(question: Record<string, unknown>): unknown[] {
  const type = question.type as QuestionType;
  const typeName = Object.entries(TYPE_ALIASES).find(([, value]) => value === type)?.[0] ?? type;
  let opsi = '';
  let jawaban = '';
  const correct = (question.correctAnswer ?? {}) as Record<string, unknown>;
  if (type === 'multiple_choice' || type === 'multiple_response') {
    const options = (question.options as OptionItem[]) ?? [];
    opsi = options.map((option) => option.text).join('|');
    const letterOf = (id: string) => {
      const index = options.findIndex((option) => option.id === id);
      return index >= 0 ? String.fromCharCode(65 + index) : id;
    };
    jawaban =
      type === 'multiple_choice'
        ? letterOf(str(correct.optionId))
        : ((correct.optionIds as string[]) ?? []).map(letterOf).join(',');
  } else if (type === 'true_false') {
    jawaban = correct.value === true ? 'benar' : 'salah';
  } else if (type === 'matching') {
    const options = (question.options ?? {}) as { left?: OptionItem[]; right?: OptionItem[] };
    const pairs = (correct.pairs ?? {}) as Record<string, string>;
    const rightById = new Map((options.right ?? []).map((option) => [option.id, option.text]));
    opsi = (options.left ?? [])
      .map((option) => `${option.text}=${rightById.get(pairs[option.id]) ?? ''}`)
      .join('|');
  } else if (type === 'short_answer') {
    jawaban = ((correct.answers as string[]) ?? []).join('|');
  }
  return [
    typeName,
    question.stem,
    opsi,
    jawaban,
    question.explanation ?? '',
    question.difficulty,
    question.points,
    question.topic ?? '',
  ];
}

export async function exportQuestions(
  db: Db,
  user: CurrentUser,
  bankId: string,
  format: string,
) {
  const bank = await bankOrThrow(db, bankId);
  await assertCanReadBank(db, user, bank);
  if (!['csv', 'xlsx'].includes(format)) {
    throw validation('Format ekspor harus csv atau xlsx.');
  }
  const result = await db.query(
    `SELECT ${QUESTION_SELECT} ${QUESTION_FROM} WHERE q.bank_id = $1 ORDER BY q.created_at ASC`,
    [bankId],
  );
  const rows = (result.rows as QuestionRow[])
    .map(normalizeQuestion)
    .map(questionToRow);
  const safeName = str(bank.name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const filename = `bank-soal-${safeName || 'ekspor'}.${format}`;
  if (format === 'xlsx') {
    return {
      buffer: await writeExcel('Bank Soal', QUESTION_TEMPLATE_COLUMNS, rows),
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      filename,
    };
  }
  return {
    buffer: Buffer.from(toCsv(QUESTION_TEMPLATE_COLUMNS, rows), 'utf8'),
    contentType: 'text/csv; charset=utf-8',
    filename,
  };
}

export { bool };
