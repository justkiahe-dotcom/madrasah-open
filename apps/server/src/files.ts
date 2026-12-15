import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { CurrentUser } from './auth';
import type { Db } from './db';
import { ApiError } from './http';
import { isPathInside } from './paths';
import { isUuid } from './master';
import {
  activeClassesOfStudents,
  assertCanReadTargeted,
  assertStaffUnitVisible,
  canReadAnnouncement,
  isAdmin,
  isReadOnlyStaff,
  linkedStudentIds,
  studentsWereInClass,
  teacherIdOf,
  teacherInUnit,
  teacherTeachesClassSubject,
} from './scope';

/*
 * Unggahan berkas: multipart/form-data asli (bukan base64) agar foto tugas
 * dari HP tidak membengkak 33% dan web bisa memakai FormData bawaan peramban.
 * Parser di bawah bekerja pada Buffer (aman biner) dan teruji.
 *
 * Berkas disimpan di <DATA_DIR>/uploads/YYYY/MM/<acak>.<ext>; folder itu
 * TIDAK pernah disajikan statis. Unduhan hanya lewat GET /api/files/:id
 * setelah hak atas materi/tugas/pengumpulan/soal terkait diperiksa.
 */

export interface UploadedPart {
  fieldName: string;
  filename: string;
  contentType: string;
  data: Buffer;
}

export interface MultipartData {
  fields: Record<string, string>;
  files: UploadedPart[];
}

const MAX_MULTIPART_PARTS = 50;
const MAX_MULTIPART_FILES = 20;
const MAX_MULTIPART_FIELDS = 50;
const MAX_MULTIPART_HEADER_BYTES = 16 * 1024;
const MAX_MULTIPART_FIELD_BYTES = 64 * 1024;

export function parseMultipart(body: Buffer, contentType: string): MultipartData {
  const match = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType);
  const boundary = (match?.[1] ?? match?.[2] ?? '').trim();
  if (!boundary) {
    throw new ApiError(400, 'invalid_upload', 'Format unggahan tidak valid (multipart).');
  }
  const delimiter = Buffer.from(`--${boundary}`);
  const fields: Record<string, string> = {};
  const files: UploadedPart[] = [];

  let partCount = 0;
  let cursor = body.indexOf(delimiter);
  if (cursor === -1) {
    throw new ApiError(400, 'invalid_upload', 'Format unggahan tidak valid (multipart).');
  }
  cursor += delimiter.length;

  for (;;) {
    // Setelah delimiter: "--" berarti selesai, CRLF berarti bagian berikutnya.
    if (body[cursor] === 0x2d && body[cursor + 1] === 0x2d) break;
    if (body[cursor] === 0x0d && body[cursor + 1] === 0x0a) cursor += 2;
    else if (body[cursor] === 0x0a) cursor += 1;
    else break;

    partCount += 1;
    if (partCount > MAX_MULTIPART_PARTS) {
      throw new ApiError(413, 'payload_too_large', 'Unggahan berisi terlalu banyak bagian.');
    }
    const headerEnd = body.indexOf('\r\n\r\n', cursor);
    if (headerEnd === -1 || headerEnd - cursor > MAX_MULTIPART_HEADER_BYTES) {
      throw new ApiError(400, 'invalid_upload', 'Format unggahan tidak valid (multipart).');
    }
    const headerText = body.subarray(cursor, headerEnd).toString('utf8');
    const dataStart = headerEnd + 4;
    // Data berakhir tepat sebelum CRLF + delimiter berikutnya.
    const nextDelimiter = body.indexOf(delimiter, dataStart);
    if (nextDelimiter === -1) {
      throw new ApiError(400, 'invalid_upload', 'Format unggahan tidak valid (multipart).');
    }
    let dataEnd = nextDelimiter;
    if (dataEnd >= 2 && body[dataEnd - 2] === 0x0d && body[dataEnd - 1] === 0x0a) {
      dataEnd -= 2;
    } else if (dataEnd >= 1 && body[dataEnd - 1] === 0x0a) {
      dataEnd -= 1;
    }
    const data = body.subarray(dataStart, dataEnd);

    const disposition = /content-disposition:\s*form-data;([^\r\n]*)/i.exec(headerText);
    const params = disposition?.[1] ?? '';
    const name = /name="([^"]*)"/.exec(params)?.[1] ?? '';
    const filename = /filename="([^"]*)"/.exec(params)?.[1];
    const partType =
      /content-type:\s*([^\r\n;]+)/i.exec(headerText)?.[1]?.trim().toLowerCase() ??
      'application/octet-stream';
    if (name.length > 200 || (filename?.length ?? 0) > 500) {
      throw new ApiError(413, 'payload_too_large', 'Nama bagian atau berkas unggahan terlalu panjang.');
    }
    if (name) {
      if (filename !== undefined && filename !== '') {
        if (files.length >= MAX_MULTIPART_FILES) {
          throw new ApiError(413, 'payload_too_large', 'Terlalu banyak berkas dalam satu unggahan.');
        }
        files.push({ fieldName: name, filename, contentType: partType, data: Buffer.from(data) });
      } else if (filename === undefined) {
        if (Object.keys(fields).length >= MAX_MULTIPART_FIELDS || data.length > MAX_MULTIPART_FIELD_BYTES) {
          throw new ApiError(413, 'payload_too_large', 'Isian formulir unggahan terlalu banyak atau terlalu besar.');
        }
        fields[name] = data.toString('utf8');
      }
      // filename="" berarti input berkas kosong dari peramban: abaikan.
    }
    cursor = nextDelimiter + delimiter.length;
  }
  return { fields, files };
}

/* ---------- Validasi tipe berkas: ekstensi + mime + magic bytes ---------- */

interface AllowedType {
  mime: string;
  /** Cek magic bytes; null berarti format teks tanpa tanda tangan. */
  magic: ((data: Buffer) => boolean) | null;
}

function startsWith(data: Buffer, bytes: number[]): boolean {
  return bytes.every((byte, index) => data[index] === byte);
}

const ZIP_MAGIC = (data: Buffer) => startsWith(data, [0x50, 0x4b, 0x03, 0x04]);
const OLE_MAGIC = (data: Buffer) =>
  startsWith(data, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);

export const ALLOWED_UPLOAD_TYPES: Record<string, AllowedType> = {
  '.pdf': {
    mime: 'application/pdf',
    magic: (data) => data.subarray(0, 5).toString('latin1') === '%PDF-',
  },
  '.png': {
    mime: 'image/png',
    magic: (data) => startsWith(data, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  },
  '.jpg': { mime: 'image/jpeg', magic: (data) => startsWith(data, [0xff, 0xd8, 0xff]) },
  '.jpeg': { mime: 'image/jpeg', magic: (data) => startsWith(data, [0xff, 0xd8, 0xff]) },
  '.gif': {
    mime: 'image/gif',
    magic: (data) => ['GIF87a', 'GIF89a'].includes(data.subarray(0, 6).toString('latin1')),
  },
  '.webp': {
    mime: 'image/webp',
    magic: (data) =>
      data.subarray(0, 4).toString('latin1') === 'RIFF' &&
      data.subarray(8, 12).toString('latin1') === 'WEBP',
  },
  '.docx': {
    mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    magic: ZIP_MAGIC,
  },
  '.xlsx': {
    mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    magic: ZIP_MAGIC,
  },
  '.pptx': {
    mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    magic: ZIP_MAGIC,
  },
  '.doc': { mime: 'application/msword', magic: OLE_MAGIC },
  '.xls': { mime: 'application/vnd.ms-excel', magic: OLE_MAGIC },
  '.ppt': { mime: 'application/vnd.ms-powerpoint', magic: OLE_MAGIC },
  '.txt': { mime: 'text/plain', magic: null },
  '.csv': { mime: 'text/csv', magic: null },
  '.mp3': {
    mime: 'audio/mpeg',
    magic: (data) =>
      data.subarray(0, 3).toString('latin1') === 'ID3' || startsWith(data, [0xff, 0xfb]),
  },
  '.mp4': {
    mime: 'video/mp4',
    magic: (data) => data.subarray(4, 8).toString('latin1') === 'ftyp',
  },
};

export interface ValidatedUpload {
  originalName: string;
  extension: string;
  mimeType: string;
  data: Buffer;
}

export function validateUpload(
  part: UploadedPart,
  maxBytes: number,
): ValidatedUpload {
  // Nama asli hanya untuk tampilan; buang komponen path apa pun.
  const originalName = path.basename(part.filename.replace(/\\/g, '/')).slice(0, 200);
  const extension = path.extname(originalName).toLowerCase();
  const allowed = ALLOWED_UPLOAD_TYPES[extension];
  if (!allowed) {
    throw new ApiError(
      400,
      'invalid_file_type',
      `Tipe berkas "${extension || '(tanpa ekstensi)'}" tidak diizinkan. ` +
        'Gunakan PDF, gambar (JPG/PNG/GIF/WebP), dokumen (DOC/DOCX/XLS/XLSX/PPT/PPTX), TXT, CSV, MP3, atau MP4.',
    );
  }
  if (part.data.length === 0) {
    throw new ApiError(400, 'invalid_file', 'Berkas kosong.');
  }
  if (part.data.length > maxBytes) {
    throw new ApiError(
      413,
      'payload_too_large',
      `Berkas terlalu besar. Maksimal ${Math.round(maxBytes / (1024 * 1024))} MB per berkas.`,
    );
  }
  // Mime dari klien harus cocok bila dikirim (octet-stream ditoleransi,
  // keputusan akhir tetap magic bytes di bawah).
  const declared = part.contentType.split(';')[0].trim().toLowerCase();
  if (
    declared &&
    declared !== 'application/octet-stream' &&
    declared !== allowed.mime &&
    !(extension === '.txt' && declared.startsWith('text/')) &&
    !(extension === '.csv' && declared.startsWith('text/'))
  ) {
    throw new ApiError(
      400,
      'invalid_file_type',
      'Isi berkas tidak cocok dengan ekstensinya.',
    );
  }
  if (allowed.magic && !allowed.magic(part.data)) {
    throw new ApiError(
      400,
      'invalid_file_type',
      'Isi berkas tidak cocok dengan ekstensinya.',
    );
  }
  if (!allowed.magic && part.data.includes(0)) {
    throw new ApiError(400, 'invalid_file_type', 'Berkas teks mengandung data biner.');
  }
  return { originalName, extension, mimeType: allowed.mime, data: part.data };
}

/* ---------- Penyimpanan ---------- */

export interface FileRecord {
  id: string;
  institutionId: string | null;
  unitId: string | null;
  ownerUserId: string | null;
  originalName: string;
  storedName: string;
  relativePath: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
  downloadUrl: string;
}

const FILE_COLUMNS = `id, institution_id AS "institutionId", unit_id AS "unitId",
  owner_user_id AS "ownerUserId", original_name AS "originalName",
  stored_name AS "storedName", relative_path AS "relativePath",
  mime_type AS "mimeType", size_bytes AS "sizeBytes", created_at AS "createdAt"`;

function toFileRecord(row: Record<string, unknown>): FileRecord {
  const record = row as unknown as Omit<FileRecord, 'downloadUrl' | 'sizeBytes'> & {
    sizeBytes: string | number;
  };
  return {
    ...record,
    sizeBytes: Number(record.sizeBytes),
    downloadUrl: `/api/files/${record.id}`,
  };
}

export function publicFile(row: Record<string, unknown> | null): Record<string, unknown> | null {
  if (!row) return null;
  const file = toFileRecord(row);
  return {
    id: file.id,
    originalName: file.originalName,
    mimeType: file.mimeType,
    sizeBytes: file.sizeBytes,
    downloadUrl: file.downloadUrl,
    createdAt: file.createdAt,
  };
}

export async function storeUpload(
  db: Db,
  user: CurrentUser,
  dataDir: string,
  upload: ValidatedUpload,
  scope: { institutionId: string | null; unitId: string | null },
): Promise<FileRecord> {
  const now = new Date();
  const folder = path.posix.join(
    'uploads',
    String(now.getUTCFullYear()),
    String(now.getUTCMonth() + 1).padStart(2, '0'),
  );
  const storedName = `${crypto.randomBytes(16).toString('hex')}${upload.extension}`;
  const relativePath = path.posix.join(folder, storedName);
  const absolute = path.join(dataDir, ...relativePath.split('/'));
  await fs.promises.mkdir(path.dirname(absolute), { recursive: true });
  await fs.promises.writeFile(absolute, upload.data, { flag: 'wx' });
  try {
    const result = await db.query(
      `INSERT INTO files (institution_id, unit_id, owner_user_id, original_name,
                          stored_name, relative_path, mime_type, size_bytes)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING ${FILE_COLUMNS}`,
      [
        scope.institutionId,
        scope.unitId,
        user.id,
        upload.originalName,
        storedName,
        relativePath,
        upload.mimeType,
        upload.data.length,
      ],
    );
    return toFileRecord(result.rows[0] as Record<string, unknown>);
  } catch (error) {
    await fs.promises.rm(absolute, { force: true }).catch(() => undefined);
    throw error;
  }
}

export async function fileOrThrow(db: Db, fileId: string): Promise<FileRecord> {
  if (!isUuid(fileId)) throw new ApiError(404, 'not_found', 'Berkas tidak ditemukan.');
  const result = await db.query(`SELECT ${FILE_COLUMNS} FROM files WHERE id = $1`, [fileId]);
  if (!result.rows[0]) throw new ApiError(404, 'not_found', 'Berkas tidak ditemukan.');
  return toFileRecord(result.rows[0] as Record<string, unknown>);
}

/**
 * Berkas yang dirujuk lewat fileId di payload JSON harus milik pengunggah
 * (atau admin), agar orang tidak menempelkan berkas orang lain.
 */
export async function assertUsableFile(
  db: Db,
  user: CurrentUser,
  fileId: string,
): Promise<FileRecord> {
  const file = await fileOrThrow(db, fileId);
  if (file.ownerUserId !== user.id && !isAdmin(user)) {
    throw new ApiError(403, 'forbidden', 'Berkas ini bukan unggahan Anda.');
  }
  return file;
}

/** Hapus baris + isi berkas bila tidak dirujuk entitas mana pun lagi. */
export async function deleteFileIfUnreferenced(
  db: Db,
  dataDir: string,
  fileId: string | null,
): Promise<void> {
  if (!fileId) return;
  const refs = await db.query<{ total: string }>(
    `SELECT (
       (SELECT count(*) FROM materials WHERE file_id = $1) +
       (SELECT count(*) FROM assignments WHERE attachment_file_id = $1) +
       (SELECT count(*) FROM submissions WHERE file_id = $1) +
       (SELECT count(*) FROM questions WHERE image_file_id = $1) +
       (SELECT count(*) FROM questions WHERE options::text LIKE '%' || $1::text || '%') +
       (SELECT count(*) FROM exam_questions WHERE image_file_id = $1) +
       (SELECT count(*) FROM exam_questions WHERE options::text LIKE '%' || $1::text || '%') +
       (SELECT count(*) FROM announcements WHERE attachment_file_id = $1)
     ) AS total`,
    [fileId],
  );
  if (Number(refs.rows[0]?.total ?? 0) > 0) return;
  const result = await db.query<{ relative_path: string }>(
    'DELETE FROM files WHERE id = $1 RETURNING relative_path',
    [fileId],
  );
  const relative = result.rows[0]?.relative_path;
  if (relative) {
    const absolute = path.resolve(dataDir, ...relative.split('/'));
    if (isPathInside(dataDir, absolute)) {
      await fs.promises.rm(absolute, { force: true }).catch(() => undefined);
    }
  }
}

/* ---------- Otorisasi unduhan ---------- */

async function canDownloadViaMaterial(
  db: Db,
  user: CurrentUser,
  fileId: string,
): Promise<boolean> {
  const result = await db.query<{
    unit_id: string;
    class_id: string | null;
    grade_level: number | null;
    subject_id: string;
    teacher_id: string | null;
    created_by: string | null;
    status: string;
  }>(
    `SELECT unit_id, class_id, grade_level, subject_id, teacher_id, created_by, status
     FROM materials WHERE file_id = $1`,
    [fileId],
  );
  for (const row of result.rows) {
    try {
      await assertCanReadTargeted(db, user, {
        unitId: row.unit_id,
        classId: row.class_id,
        gradeLevel: row.grade_level,
        subjectId: row.subject_id,
        teacherId: row.teacher_id,
        createdBy: row.created_by,
        status: row.status,
      });
      return true;
    } catch {
      // coba rujukan berikutnya
    }
  }
  return false;
}

async function canDownloadViaAssignment(
  db: Db,
  user: CurrentUser,
  fileId: string,
): Promise<boolean> {
  const result = await db.query<{
    unit_id: string;
    class_id: string;
    subject_id: string;
    teacher_id: string | null;
    created_by: string | null;
    status: string;
  }>(
    `SELECT unit_id, class_id, subject_id, teacher_id, created_by, status
     FROM assignments WHERE attachment_file_id = $1`,
    [fileId],
  );
  for (const row of result.rows) {
    if (await canReadAssignmentLike(db, user, row)) return true;
  }
  return false;
}

export async function canReadAssignmentLike(
  db: Db,
  user: CurrentUser,
  row: {
    unit_id: string;
    class_id: string;
    subject_id: string;
    teacher_id: string | null;
    created_by: string | null;
    status: string;
  },
): Promise<boolean> {
  if (isAdmin(user) || isReadOnlyStaff(user)) {
    try {
      await assertStaffUnitVisible(db, user, row.unit_id);
      return true;
    } catch {
      return false;
    }
  }
  if (user.role === 'teacher') {
    const teacherId = await teacherIdOf(db, user);
    if (!teacherId) return false;
    if (row.created_by === user.id || row.teacher_id === teacherId) return true;
    return teacherTeachesClassSubject(db, teacherId, row.class_id, row.subject_id);
  }
  if (user.role === 'student' || user.role === 'guardian') {
    if (row.status !== 'published') return false;
    const linkedIds = await linkedStudentIds(db, user);
    const classes = await activeClassesOfStudents(db, linkedIds);
    if (classes.some((item) => item.class_id === row.class_id)) return true;
    // Tugas rombel lama sendiri/anaknya (semester lampau) tetap terbaca.
    return studentsWereInClass(db, linkedIds, row.class_id);
  }
  return false;
}

async function canDownloadViaSubmission(
  db: Db,
  user: CurrentUser,
  fileId: string,
): Promise<boolean> {
  const result = await db.query<{
    student_id: string;
    unit_id: string;
    class_id: string;
    subject_id: string;
    teacher_id: string | null;
    created_by: string | null;
    status: string;
  }>(
    `SELECT s.student_id, a.unit_id, a.class_id, a.subject_id, a.teacher_id,
            a.created_by, a.status
     FROM submissions s JOIN assignments a ON a.id = s.assignment_id
     WHERE s.file_id = $1`,
    [fileId],
  );
  for (const row of result.rows) {
    if (user.role === 'student' || user.role === 'guardian') {
      if ((await linkedStudentIds(db, user)).includes(row.student_id)) return true;
      continue;
    }
    if (await canReadAssignmentLike(db, user, row)) return true;
  }
  return false;
}

async function canDownloadViaQuestion(
  db: Db,
  user: CurrentUser,
  fileId: string,
): Promise<boolean> {
  // Gambar soal bank: hanya yang boleh membaca banknya (bukan siswa).
  const banks = await db.query<{
    unit_id: string | null;
    visibility: string;
    owner_teacher_id: string | null;
    created_by: string | null;
  }>(
    `SELECT b.unit_id, b.visibility, b.owner_teacher_id, b.created_by
     FROM questions q JOIN question_banks b ON b.id = q.bank_id
     WHERE q.image_file_id = $1 OR q.options::text LIKE '%' || $1::text || '%'`,
    [fileId],
  );
  for (const bank of banks.rows) {
    if (await canReadBankLike(db, user, bank)) return true;
  }
  // Gambar soal snapshot ujian: siswa/orang tua rombel ujian yang sudah
  // diterbitkan boleh melihatnya (itu soal yang sedang mereka kerjakan).
  const exams = await db.query<{
    exam_id: string;
    unit_id: string;
    subject_id: string;
    teacher_id: string | null;
    created_by: string | null;
    status: string;
  }>(
    `SELECT e.id AS exam_id, e.unit_id, e.subject_id, e.teacher_id, e.created_by, e.status
     FROM exam_questions eq JOIN exams e ON e.id = eq.exam_id
     WHERE eq.image_file_id = $1 OR eq.options::text LIKE '%' || $1::text || '%'`,
    [fileId],
  );
  for (const exam of exams.rows) {
    if (isAdmin(user) || isReadOnlyStaff(user)) {
      try {
        await assertStaffUnitVisible(db, user, exam.unit_id);
        return true;
      } catch {
        continue;
      }
    }
    if (user.role === 'teacher') {
      const teacherId = await teacherIdOf(db, user);
      if (exam.created_by === user.id || (teacherId && exam.teacher_id === teacherId)) {
        return true;
      }
      continue;
    }
    if (
      (user.role === 'student' || user.role === 'guardian') &&
      exam.status !== 'draft'
    ) {
      const linkedIds = await linkedStudentIds(db, user);
      const classes = await activeClassesOfStudents(db, linkedIds);
      const examClasses = await db.query<{ class_id: string }>(
        'SELECT class_id FROM exam_classes WHERE exam_id = $1',
        [exam.exam_id],
      );
      const allowed = new Set(examClasses.rows.map((row) => row.class_id));
      if (classes.some((item) => allowed.has(item.class_id))) return true;
      for (const classId of allowed) {
        if (await studentsWereInClass(db, linkedIds, classId)) return true;
      }
    }
  }
  return false;
}

export async function canReadBankLike(
  db: Db,
  user: CurrentUser,
  bank: {
    unit_id: string | null;
    visibility: string;
    owner_teacher_id: string | null;
    created_by: string | null;
  },
): Promise<boolean> {
  if (isAdmin(user)) {
    if (!bank.unit_id) return true;
    try {
      await assertStaffUnitVisible(db, user, bank.unit_id);
      return true;
    } catch {
      return false;
    }
  }
  if (isReadOnlyStaff(user)) {
    if (!bank.unit_id) return false;
    try {
      await assertStaffUnitVisible(db, user, bank.unit_id);
      return true;
    } catch {
      return false;
    }
  }
  if (user.role === 'teacher') {
    const teacherId = await teacherIdOf(db, user);
    if (!teacherId) return false;
    if (bank.created_by === user.id || bank.owner_teacher_id === teacherId) return true;
    if (bank.visibility === 'unit' && bank.unit_id) {
      return teacherInUnit(db, teacherId, bank.unit_id);
    }
    return false;
  }
  return false;
}

async function canDownloadViaAnnouncement(
  db: Db,
  user: CurrentUser,
  fileId: string,
): Promise<boolean> {
  const result = await db.query<{
    institution_id: string;
    unit_id: string | null;
    class_id: string | null;
    target_roles: string[];
    publish_at: string;
    expires_at: string | null;
    created_by: string | null;
  }>(
    `SELECT institution_id, unit_id, class_id, target_roles, publish_at,
            expires_at, created_by
     FROM announcements WHERE attachment_file_id = $1`,
    [fileId],
  );
  for (const row of result.rows) {
    if (await canReadAnnouncement(db, user, row)) return true;
  }
  return false;
}

export async function downloadFile(
  db: Db,
  user: CurrentUser,
  dataDir: string,
  fileId: string,
): Promise<{ buffer: Buffer; contentType: string; filename: string }> {
  const file = await fileOrThrow(db, fileId);
  let allowed = file.ownerUserId === user.id;
  if (!allowed && isAdmin(user)) {
    allowed = true;
    if (file.unitId) {
      try {
        await assertStaffUnitVisible(db, user, file.unitId);
      } catch {
        allowed = false;
      }
    }
  }
  if (!allowed) allowed = await canDownloadViaMaterial(db, user, fileId);
  if (!allowed) allowed = await canDownloadViaAssignment(db, user, fileId);
  if (!allowed) allowed = await canDownloadViaSubmission(db, user, fileId);
  if (!allowed) allowed = await canDownloadViaQuestion(db, user, fileId);
  if (!allowed) allowed = await canDownloadViaAnnouncement(db, user, fileId);
  if (!allowed) {
    throw new ApiError(403, 'forbidden', 'Anda tidak berhak mengunduh berkas ini.');
  }
  const absolute = path.resolve(dataDir, ...file.relativePath.split('/'));
  if (!isPathInside(dataDir, absolute)) {
    throw new ApiError(403, 'forbidden', 'Akses ditolak.');
  }
  let buffer: Buffer;
  try {
    buffer = await fs.promises.readFile(absolute);
  } catch {
    throw new ApiError(
      410,
      'file_missing',
      'Berkas tidak ditemukan di penyimpanan server. Hubungi admin madrasah.',
    );
  }
  // Nama unduhan dibersihkan dari karakter pemutus header.
  const filename = file.originalName.replace(/["\r\n]/g, '_');
  return { buffer, contentType: file.mimeType, filename };
}

/** Hapus berkas unggahan sendiri yang belum dipakai (atau admin). */
export async function deleteUploadedFile(
  db: Db,
  user: CurrentUser,
  dataDir: string,
  fileId: string,
): Promise<{ ok: true }> {
  const file = await fileOrThrow(db, fileId);
  if (file.ownerUserId !== user.id && !isAdmin(user)) {
    throw new ApiError(403, 'forbidden', 'Berkas ini bukan unggahan Anda.');
  }
  const before = await db.query('SELECT id FROM files WHERE id = $1', [fileId]);
  await deleteFileIfUnreferenced(db, dataDir, fileId);
  const after = await db.query('SELECT id FROM files WHERE id = $1', [fileId]);
  if (before.rows.length > 0 && after.rows.length > 0) {
    throw new ApiError(
      409,
      'conflict',
      'Berkas masih dipakai materi/tugas/soal/pengumuman. Hapus atau ganti di sana dulu.',
    );
  }
  return { ok: true };
}
