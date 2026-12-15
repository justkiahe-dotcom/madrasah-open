import fs from 'node:fs';
import path from 'node:path';
import type { CurrentUser } from './auth';
import {
  auditGrade,
  collectFinalGrades,
  exportGradebookDefault,
  resolveGradeScope,
  type CollectedFinalGrade,
  type CollectedFinalGrades,
  type GradeScope,
} from './bukuNilai';
import type { Db } from './db';
import {
  readExcelSheets,
  writeExcelSheets,
  type ExcelCell,
  type ExcelSheet,
} from './excel';
import {
  deleteFileIfUnreferenced,
  storeUpload,
  validateUpload,
  type UploadedPart,
} from './files';
import { ApiError } from './http';
import { isPathInside } from './paths';
import { isUuid, nullableStr, str, visibleUnitIds } from './master';
import {
  assertStaffUnitVisible,
  classOrThrow,
  isAdmin,
  isReadOnlyStaff,
  requireTeacherId,
  subjectOrThrow,
  teacherIdOf,
  teacherInUnit,
  teacherTeachesSubjectInUnit,
  unitOrThrow,
} from './scope';
import { resolveSemesterFromUrl } from './semester';

/*
 * Ekspor kompatibel template RDM (Rapor Digital Madrasah).
 *
 * Fakta yang mendasari desain ini:
 * - RDM adalah aplikasi yang diunduh dan dipasang sendiri oleh madrasah;
 *   guru/operator mengunggah berkas template nilai ke instalasi RDM itu.
 * - Tidak ada API resmi RDM/EMIS dan database RDM lokal tidak
 *   terdokumentasi. Aplikasi ini TIDAK menulis database RDM dan TIDAK
 *   mengotomasi login apa pun: hasilnya berkas Excel yang diunggah dan
 *   diverifikasi manusia (operator).
 * - Format template berubah per semester dan datang dari operator, jadi
 *   aplikasi tidak mengarang format resmi. Template .xlsx unggahan disimpan
 *   apa adanya (semua sheet), kolomnya dipetakan ke field buku nilai, lalu
 *   ekspor menulis nilai ke baris template yang cocok.
 * - Batasan library Excel (read/write-excel-file): hanya NILAI sel yang
 *   terbaca/tertulis. Nama sheet, urutan baris/kolom, dan isi sel
 *   dipertahankan; warna/font/lebar kolom/sel gabungan/validasi data/rumus
 *   TIDAK dipertahankan. Operator wajib memeriksa berkas hasil ekspor
 *   sebelum mengunggahnya ke RDM.
 * - Ekspor bawaan (/api/rdm/export-default) adalah rekap buku nilai biasa,
 *   dinyatakan jelas BUKAN format resmi RDM.
 *
 * Guard: admin semua dalam unitnya; kepala/waka read + ekspor unitnya;
 * guru mapel untuk mapel/rombel yang diajar (unggah template, pemetaan,
 * ekspor); siswa/orang tua/bendahara tidak punya akses RDM sama sekali.
 */

export interface RdmUploadContext {
  dataDir: string;
  maxUploadBytes: number;
  file: UploadedPart | null;
}

const MATCH_FIELDS = ['nisn', 'nis', 'nama'] as const;
const SIMPLE_FIELDS = [
  'nisn', 'nis', 'nama', 'rombel', 'nilai_akhir', 'predikat', 'deskripsi',
  'kktp', 'sas', 'constant', 'empty', 'keep',
] as const;

export const RDM_FIELD_LABELS: Record<string, string> = {
  nisn: 'NISN siswa',
  nis: 'NIS siswa',
  nama: 'Nama siswa',
  rombel: 'Nama rombel',
  nilai_akhir: 'Nilai akhir (setelah remedial bila ada)',
  predikat: 'Predikat (A-E)',
  deskripsi: 'Deskripsi capaian',
  kktp: 'KKTP mata pelajaran',
  sas: 'Nilai SAS (komponen kind sas, ternormalisasi 0-100)',
  constant: 'Nilai tetap (constant)',
  empty: 'Kosongkan kolom ini',
  keep: 'Pertahankan isi template',
};

function assertRdmRole(user: CurrentUser): void {
  if (user.role === 'student' || user.role === 'guardian' || user.role === 'treasurer') {
    throw new ApiError(
      403, 'forbidden',
      'Siswa, orang tua, dan bendahara tidak memiliki akses ekspor RDM.',
    );
  }
}

async function assertRdmReadUnit(
  db: Db, user: CurrentUser, unitId: string,
): Promise<void> {
  assertRdmRole(user);
  if (isAdmin(user) || isReadOnlyStaff(user)) {
    await assertStaffUnitVisible(db, user, unitId);
    return;
  }
  const teacherId = await requireTeacherId(db, user);
  if (!(await teacherInUnit(db, teacherId, unitId))) {
    throw new ApiError(403, 'forbidden', 'Unit ini di luar cakupan Anda.');
  }
}

async function assertRdmWrite(
  db: Db, user: CurrentUser, unitId: string, subjectId: string | null,
): Promise<void> {
  assertRdmRole(user);
  if (isAdmin(user)) {
    await assertStaffUnitVisible(db, user, unitId);
    return;
  }
  if (isReadOnlyStaff(user)) {
    throw new ApiError(403, 'forbidden', 'Peran Anda hanya bisa melihat (read-only).');
  }
  const teacherId = await requireTeacherId(db, user);
  const allowed = subjectId
    ? await teacherTeachesSubjectInUnit(db, teacherId, unitId, subjectId)
    : await teacherInUnit(db, teacherId, unitId);
  if (!allowed) {
    throw new ApiError(
      403, 'forbidden',
      subjectId
        ? 'Anda hanya bisa mengelola template RDM mata pelajaran yang Anda ajar di unit ini.'
        : 'Unit ini di luar cakupan Anda.',
    );
  }
}

async function resolveSemesterForUnit(
  db: Db, institutionId: string, semesterIdInput: unknown,
): Promise<string> {
  const semesterId = nullableStr(semesterIdInput);
  if (semesterId) {
    if (!isUuid(semesterId)) {
      throw new ApiError(404, 'not_found', 'Semester tidak ditemukan.');
    }
    const found = await db.query(
      `SELECT s.id FROM semesters s
       JOIN academic_years ay ON ay.id = s.academic_year_id
       WHERE s.id = $1 AND ay.institution_id = $2`,
      [semesterId, institutionId],
    );
    if (!found.rows[0]) {
      throw new ApiError(400, 'validation', 'Semester itu bukan milik lembaga ini.');
    }
    return semesterId;
  }
  const active = await db.query<{ id: string }>(
    `SELECT s.id FROM semesters s
     JOIN academic_years ay ON ay.id = s.academic_year_id AND ay.is_active
     WHERE ay.institution_id = $1 AND s.is_active LIMIT 1`,
    [institutionId],
  );
  if (!active.rows[0]) {
    throw new ApiError(
      409, 'setup_required',
      'Semester aktif belum diatur. Atur semester aktif atau kirim semesterId.',
    );
  }
  return active.rows[0].id;
}

interface TemplateRow {
  id: string;
  institutionId: string;
  unitId: string;
  semesterId: string;
  subjectId: string | null;
  name: string;
  sheetName: string;
  headerRow: number;
  headers: ExcelCell[];
  templateRows: ExcelCell[][];
  sheets: ExcelSheet[];
  fileId: string | null;
  originalFilename: string | null;
  isExample: boolean;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

const TEMPLATE_SELECT = `id, institution_id AS "institutionId",
  unit_id AS "unitId", semester_id AS "semesterId",
  subject_id AS "subjectId", name, sheet_name AS "sheetName",
  header_row AS "headerRow", headers, template_rows AS "templateRows",
  sheets, file_id AS "fileId", original_filename AS "originalFilename",
  is_example AS "isExample", created_by AS "createdBy",
  created_at AS "createdAt", updated_at AS "updatedAt"`;

function normalizeTemplate(row: Record<string, unknown>): TemplateRow {
  return row as unknown as TemplateRow;
}

function templateView(template: TemplateRow, includeRows = false) {
  const dataRows = template.templateRows.slice(template.headerRow);
  return {
    id: template.id,
    unitId: template.unitId,
    semesterId: template.semesterId,
    subjectId: template.subjectId,
    name: template.name,
    sheetName: template.sheetName,
    headerRow: template.headerRow,
    headers: template.headers,
    sheets: template.sheets.map((sheet) => ({
      name: sheet.name, rowCount: sheet.rows.length,
    })),
    dataRowCount: dataRows.filter((row) =>
      row.some((cell) => cell !== null && cell !== '')).length,
    previewRows: dataRows.slice(0, 5),
    ...(includeRows ? { templateRows: template.templateRows } : {}),
    fileId: template.fileId,
    originalFilename: template.originalFilename,
    isExample: template.isExample,
    exampleNote: template.isExample
      ? 'Template contoh FIKTIF untuk mencoba pemetaan. Bukan format resmi RDM.'
      : null,
    createdBy: template.createdBy,
    createdAt: template.createdAt,
    updatedAt: template.updatedAt,
  };
}

async function templateOrThrow(db: Db, templateId: string): Promise<TemplateRow> {
  if (!isUuid(templateId)) {
    throw new ApiError(404, 'not_found', 'Template RDM tidak ditemukan.');
  }
  const result = await db.query(
    `SELECT ${TEMPLATE_SELECT} FROM rdm_templates WHERE id = $1`,
    [templateId],
  );
  if (!result.rows[0]) {
    throw new ApiError(404, 'not_found', 'Template RDM tidak ditemukan.');
  }
  return normalizeTemplate(result.rows[0] as Record<string, unknown>);
}

function pickSheet(
  sheets: ExcelSheet[], sheetNameInput: unknown, headerRowInput: unknown,
): { sheet: ExcelSheet; headerRow: number; headers: ExcelCell[] } {
  if (sheets.length === 0) {
    throw new ApiError(400, 'invalid_file', 'Berkas Excel tidak memiliki sheet.');
  }
  const sheetName = nullableStr(sheetNameInput);
  const sheet = sheetName
    ? sheets.find((item) => item.name === sheetName)
    : sheets[0];
  if (!sheet) {
    throw new ApiError(
      400, 'validation',
      `Sheet "${sheetName}" tidak ditemukan. Sheet yang ada: ${sheets.map((s) => s.name).join(', ')}.`,
      { sheetName: 'Sheet tidak ditemukan.' },
    );
  }
  const headerRow = headerRowInput === undefined || headerRowInput === null || headerRowInput === ''
    ? 1
    : Number(headerRowInput);
  if (!Number.isInteger(headerRow) || headerRow < 1 || headerRow > sheet.rows.length) {
    throw new ApiError(
      400, 'validation',
      `Baris header harus antara 1 dan ${sheet.rows.length} untuk sheet ${sheet.name}.`,
      { headerRow: `Antara 1 dan ${sheet.rows.length}.` },
    );
  }
  const headers = sheet.rows[headerRow - 1] ?? [];
  if (!headers.some((cell) => cell !== null && String(cell).trim() !== '')) {
    throw new ApiError(
      400, 'validation',
      `Baris ${headerRow} di sheet ${sheet.name} kosong; pilih baris header yang berisi judul kolom.`,
      { headerRow: 'Baris header kosong.' },
    );
  }
  return { sheet, headerRow, headers };
}

export async function listRdmTemplates(db: Db, user: CurrentUser, url: URL) {
  assertRdmRole(user);
  const unitId = str(url.searchParams.get('unitId'));
  const semester = await resolveSemesterFromUrl(db, user, url);
  const semesterId = semester?.id ?? null;
  const subjectId = nullableStr(url.searchParams.get('subjectId'));
  const params: unknown[] = [];
  const conditions: string[] = [];
  if (unitId) {
    await assertRdmReadUnit(db, user, unitId);
    params.push(unitId);
    conditions.push(`unit_id = $${params.length}`);
  } else if (isAdmin(user) || isReadOnlyStaff(user)) {
    // Tanpa unitId: batasi ke unit yang terlihat.
    const visible = await visibleUnitIds(db, user);
    if (visible !== null) {
      if (visible.length === 0) return { data: [] };
      params.push(visible);
      conditions.push(`unit_id = ANY($${params.length}::uuid[])`);
    }
  } else {
    const teacherId = await requireTeacherId(db, user);
    params.push(teacherId);
    conditions.push(`unit_id IN (
      SELECT unit_id FROM teacher_units WHERE teacher_id = $${params.length}
      UNION SELECT unit_id FROM classes WHERE homeroom_teacher_id = $${params.length}
      UNION SELECT c.unit_id FROM teaching_assignments ta
              JOIN classes c ON c.id = ta.class_id
             WHERE ta.teacher_id = $${params.length}
      UNION SELECT unit_id FROM schedule_slots WHERE teacher_id = $${params.length}
    )`);
  }
  if (semesterId) {
    params.push(semesterId);
    conditions.push(`semester_id = $${params.length}`);
  }
  if (subjectId) {
    params.push(subjectId);
    conditions.push(`(subject_id = $${params.length} OR subject_id IS NULL)`);
  }
  const result = await db.query(
    `SELECT ${TEMPLATE_SELECT} FROM rdm_templates
     ${conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''}
     ORDER BY is_example, created_at DESC`,
    params,
  );
  return {
    data: (result.rows as Array<Record<string, unknown>>)
      .map((row) => templateView(normalizeTemplate(row))),
    fieldLabels: RDM_FIELD_LABELS,
  };
}

export async function uploadRdmTemplate(
  db: Db, user: CurrentUser, body: Record<string, unknown>,
  upload: RdmUploadContext,
) {
  assertRdmRole(user);
  const unitId = str(body.unitId);
  if (!unitId) throw new ApiError(400, 'validation', 'unitId wajib diisi.');
  const unit = await unitOrThrow(db, unitId);
  const subjectId = nullableStr(body.subjectId);
  if (subjectId) {
    const subject = await subjectOrThrow(db, subjectId);
    if (subject.institution_id !== unit.institution_id) {
      throw new ApiError(400, 'validation', 'Mata pelajaran itu bukan milik lembaga unit ini.');
    }
  }
  await assertRdmWrite(db, user, unitId, subjectId);
  if (!upload.file) {
    throw new ApiError(
      400, 'validation',
      'Berkas template wajib diunggah di field "file" (multipart/form-data, .xlsx).',
    );
  }
  const validated = validateUpload(upload.file, upload.maxUploadBytes);
  if (validated.extension !== '.xlsx') {
    throw new ApiError(
      400, 'invalid_file_type',
      'Template RDM harus berkas Excel .xlsx dari operator.',
    );
  }
  let sheets: ExcelSheet[];
  try {
    sheets = await readExcelSheets(validated.data);
  } catch {
    throw new ApiError(
      400, 'invalid_file',
      'Berkas .xlsx tidak bisa dibaca. Minta ulang template dari operator.',
    );
  }
  const { sheet, headerRow, headers } = pickSheet(sheets, body.sheetName, body.headerRow);
  const semesterId = await resolveSemesterForUnit(db, unit.institution_id, body.semesterId);
  const stored = await storeUpload(db, user, upload.dataDir, validated, {
    institutionId: unit.institution_id, unitId,
  });
  try {
    const result = await db.query(
      `INSERT INTO rdm_templates
         (institution_id, unit_id, semester_id, subject_id, name, sheet_name,
          header_row, headers, template_rows, sheets, file_id,
          original_filename, is_example, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb, $10::jsonb,
               $11, $12, FALSE, $13)
       RETURNING ${TEMPLATE_SELECT}`,
      [
        unit.institution_id, unitId, semesterId, subjectId,
        (str(body.name) || validated.originalName).slice(0, 200),
        sheet.name, headerRow, JSON.stringify(headers),
        JSON.stringify(sheet.rows), JSON.stringify(sheets),
        stored.id, validated.originalName, user.id,
      ],
    );
    return templateView(normalizeTemplate(result.rows[0] as Record<string, unknown>), true);
  } catch (error) {
    await deleteFileIfUnreferenced(db, upload.dataDir, stored.id).catch(() => undefined);
    throw error;
  }
}

export async function getRdmTemplate(db: Db, user: CurrentUser, templateId: string) {
  const template = await templateOrThrow(db, templateId);
  await assertRdmReadUnit(db, user, template.unitId);
  return templateView(template, true);
}

export async function updateRdmTemplate(
  db: Db, user: CurrentUser, templateId: string, body: Record<string, unknown>,
) {
  const template = await templateOrThrow(db, templateId);
  await assertRdmWrite(db, user, template.unitId, template.subjectId);
  const subjectId = body.subjectId === undefined
    ? template.subjectId : nullableStr(body.subjectId);
  if (subjectId && subjectId !== template.subjectId) {
    const subject = await subjectOrThrow(db, subjectId);
    if (subject.institution_id !== template.institutionId) {
      throw new ApiError(400, 'validation', 'Mata pelajaran itu bukan milik lembaga unit ini.');
    }
    await assertRdmWrite(db, user, template.unitId, subjectId);
  }
  const { sheet, headerRow, headers } = pickSheet(
    template.sheets,
    body.sheetName === undefined ? template.sheetName : body.sheetName,
    body.headerRow === undefined ? template.headerRow : body.headerRow,
  );
  const result = await db.query(
    `UPDATE rdm_templates SET name = $1, subject_id = $2, sheet_name = $3,
            header_row = $4, headers = $5::jsonb, template_rows = $6::jsonb,
            updated_at = now()
     WHERE id = $7 RETURNING ${TEMPLATE_SELECT}`,
    [
      (body.name === undefined ? template.name : str(body.name) || template.name).slice(0, 200),
      subjectId, sheet.name, headerRow, JSON.stringify(headers),
      JSON.stringify(sheet.rows), templateId,
    ],
  );
  return templateView(normalizeTemplate(result.rows[0] as Record<string, unknown>), true);
}

export async function deleteRdmTemplate(
  db: Db, user: CurrentUser, templateId: string, dataDir: string,
) {
  const template = await templateOrThrow(db, templateId);
  await assertRdmWrite(db, user, template.unitId, template.subjectId);
  await db.query('DELETE FROM rdm_templates WHERE id = $1', [templateId]);
  await deleteFileIfUnreferenced(db, dataDir, template.fileId).catch(() => undefined);
  return { ok: true };
}

/* ---------- Pemetaan kolom ---------- */

export interface MappingColumn {
  index: number;
  header: string;
  field: string;
  constant?: string;
}

interface MappingRow {
  id: string;
  institutionId: string;
  unitId: string;
  semesterId: string;
  subjectId: string | null;
  templateId: string;
  matchField: string;
  mapping: { columns: MappingColumn[] };
  createdAt: string;
  updatedAt: string;
}

const MAPPING_SELECT = `id, institution_id AS "institutionId",
  unit_id AS "unitId", semester_id AS "semesterId",
  subject_id AS "subjectId", template_id AS "templateId",
  match_field AS "matchField", mapping,
  created_at AS "createdAt", updated_at AS "updatedAt"`;

async function resolveMapping(
  db: Db, unitId: string, semesterId: string, subjectId: string | null,
): Promise<MappingRow | null> {
  const result = await db.query(
    `SELECT ${MAPPING_SELECT} FROM rdm_mappings
     WHERE unit_id = $1 AND semester_id = $2
       AND (subject_id = $3 OR subject_id IS NULL)
     ORDER BY subject_id NULLS LAST LIMIT 1`,
    [unitId, semesterId, subjectId],
  );
  return (result.rows[0] as unknown as MappingRow) ?? null;
}

export async function getRdmMapping(db: Db, user: CurrentUser, url: URL) {
  assertRdmRole(user);
  const unitId = str(url.searchParams.get('unitId'));
  if (!unitId) throw new ApiError(400, 'validation', 'unitId wajib diisi.');
  const unit = await unitOrThrow(db, unitId);
  await assertRdmReadUnit(db, user, unitId);
  const semesterId = await resolveSemesterForUnit(
    db, unit.institution_id, url.searchParams.get('semesterId'),
  );
  const subjectId = nullableStr(url.searchParams.get('subjectId'));
  const mapping = await resolveMapping(db, unitId, semesterId, subjectId);
  return { data: mapping, semesterId, fieldLabels: RDM_FIELD_LABELS };
}

function validMappingField(field: string): boolean {
  if ((SIMPLE_FIELDS as readonly string[]).includes(field)) return true;
  return /^(component|component_tp|component_kktp):[0-9a-f-]{36}$/i.test(field);
}

export async function saveRdmMapping(
  db: Db, user: CurrentUser, body: Record<string, unknown>,
) {
  assertRdmRole(user);
  const templateId = str(body.templateId);
  const template = await templateOrThrow(db, templateId);
  const unitId = str(body.unitId) || template.unitId;
  if (unitId !== template.unitId) {
    throw new ApiError(400, 'validation', 'Template itu milik unit lain.');
  }
  const subjectId = body.subjectId === undefined
    ? template.subjectId : nullableStr(body.subjectId);
  await assertRdmWrite(db, user, unitId, subjectId);
  const semesterId = body.semesterId === undefined
    ? template.semesterId
    : await resolveSemesterForUnit(db, template.institutionId, body.semesterId);
  const matchField = str(body.matchField) || 'nisn';
  if (!(MATCH_FIELDS as readonly string[]).includes(matchField)) {
    throw new ApiError(400, 'validation', 'matchField harus nisn, nis, atau nama.', {
      matchField: 'nisn | nis | nama',
    });
  }
  const rawColumns = Array.isArray(body.columns) ? body.columns : null;
  if (!rawColumns || rawColumns.length === 0) {
    throw new ApiError(400, 'validation', 'Pemetaan kolom (columns) wajib diisi.');
  }
  const columns: MappingColumn[] = [];
  const seenIndex = new Set<number>();
  for (const raw of rawColumns as Array<Record<string, unknown>>) {
    const index = Number(raw?.index);
    const field = str(raw?.field);
    if (!Number.isInteger(index) || index < 0 || index >= template.headers.length) {
      throw new ApiError(
        400, 'validation',
        `Indeks kolom ${String(raw?.index)} di luar jumlah kolom template (${template.headers.length}).`,
      );
    }
    if (seenIndex.has(index)) {
      throw new ApiError(400, 'validation', `Kolom indeks ${index} dipetakan lebih dari sekali.`);
    }
    seenIndex.add(index);
    if (!validMappingField(field)) {
      throw new ApiError(
        400, 'validation',
        `Field "${field}" tidak dikenal. Pilihan: ${SIMPLE_FIELDS.join(', ')}, component:<id>, component_tp:<id>, component_kktp:<id>.`,
      );
    }
    if (field.startsWith('component')) {
      const componentId = field.split(':')[1];
      const found = await db.query(
        `SELECT id, subject_id AS "subjectId", unit_id AS "unitId"
         FROM grade_components WHERE id = $1`,
        [componentId],
      );
      const component = found.rows[0] as Record<string, unknown> | undefined;
      if (!component) {
        throw new ApiError(400, 'validation', `Komponen ${componentId} tidak ditemukan.`);
      }
      if (component.unitId !== unitId ||
          (subjectId && component.subjectId !== subjectId)) {
        throw new ApiError(
          400, 'validation',
          'Komponen pada pemetaan harus komponen unit dan mata pelajaran yang sama.',
        );
      }
    }
    columns.push({
      index,
      header: str(raw?.header) ||
        String(template.headers[index] ?? `Kolom ${index + 1}`),
      field,
      ...(field === 'constant'
        ? { constant: str(raw?.constant).slice(0, 200) }
        : {}),
    });
  }
  if (!columns.some((column) => column.field === matchField)) {
    throw new ApiError(
      400, 'validation',
      `Kolom kunci pencocokan "${matchField}" harus ikut dipetakan agar baris template bisa dicocokkan ke siswa.`,
      { matchField: `Petakan satu kolom ke field ${matchField}.` },
    );
  }
  const mappingJson = JSON.stringify({ columns });
  const existing = await db.query(
    `SELECT id FROM rdm_mappings
     WHERE unit_id = $1 AND semester_id = $2
       AND subject_id IS NOT DISTINCT FROM $3::uuid`,
    [unitId, semesterId, subjectId],
  );
  let result;
  if (existing.rows[0]) {
    result = await db.query(
      `UPDATE rdm_mappings SET template_id = $1, match_field = $2,
              mapping = $3::jsonb, updated_by = $4, updated_at = now()
       WHERE id = $5 RETURNING ${MAPPING_SELECT}`,
      [templateId, matchField, mappingJson, user.id,
       (existing.rows[0] as { id: string }).id],
    );
  } else {
    result = await db.query(
      `INSERT INTO rdm_mappings
         (institution_id, unit_id, semester_id, subject_id, template_id,
          match_field, mapping, created_by, updated_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $8)
       RETURNING ${MAPPING_SELECT}`,
      [template.institutionId, unitId, semesterId, subjectId, templateId,
       matchField, mappingJson, user.id],
    );
  }
  return result.rows[0] as unknown as MappingRow;
}

/* ---------- Pratinjau, laporan kecocokan, dan ekspor template ---------- */

function normalizeKey(value: unknown, matchField: string): string {
  const text = value === null || value === undefined ? '' : String(value).trim();
  if (matchField === 'nama') return text.toLowerCase().replace(/\s+/g, ' ');
  // NISN/NIS: bandingkan tanpa nol di depan agar sel angka di template
  // (yang kehilangan nol depan) tetap cocok dengan data aplikasi.
  if (/^\d+$/.test(text)) return text.replace(/^0+(?=\d)/, '');
  return text.toLowerCase();
}

interface FilledRow {
  rowNumber: number;
  studentId: string | null;
  studentName: string | null;
  values: ExcelCell[];
  appended: boolean;
}

interface RdmFillResult {
  scope: GradeScope;
  template: TemplateRow;
  mapping: MappingRow;
  collected: CollectedFinalGrades;
  filledRows: FilledRow[];
  matchReport: {
    matched: number;
    appStudentsNotInTemplate: Array<Record<string, unknown>>;
    templateRowsNotInApp: Array<Record<string, unknown>>;
    duplicateTemplateKeys: string[];
  };
  warnings: string[];
}

/**
 * Nilai satu kolom template dari data nilai akhir terstruktur
 * (collectFinalGrades). Penulisan berkas terpisah dari pengumpulan data:
 * adapter ekspor lain di masa depan memakai CollectedFinalGrades yang sama.
 */
function fieldValue(
  field: string,
  column: MappingColumn,
  collected: CollectedFinalGrades,
  student: CollectedFinalGrade,
): ExcelCell {
  switch (field) {
    case 'nisn': return student.nisn ?? '';
    case 'nis': return student.nis ?? '';
    case 'nama': return student.studentName;
    case 'rombel': return student.className;
    case 'nilai_akhir': return student.finalScore;
    case 'predikat': return student.predicate ?? '';
    case 'deskripsi': return student.description ?? '';
    case 'kktp': return collected.settings.kktp;
    case 'sas': return student.sasScore;
    case 'constant': return column.constant ?? '';
    case 'empty': return null;
    default: {
      const [prefix, componentId] = field.split(':');
      const component = student.componentScores[componentId];
      if (!component) return null;
      if (prefix === 'component_tp') return component.tpLabel ?? component.name;
      if (prefix === 'component_kktp') return component.kktp;
      // component:<id> = nilai komponen ternormalisasi skala 0-100
      // (mis. sumatif per TP), apa pun max_score komponennya.
      return component.normalized;
    }
  }
}

async function fillTemplate(
  db: Db, user: CurrentUser, url: URL,
): Promise<RdmFillResult> {
  assertRdmRole(user);
  const templateId = str(url.searchParams.get('templateId'));
  const classId = str(url.searchParams.get('classId'));
  const subjectId = str(url.searchParams.get('subjectId'));
  if (!templateId || !classId || !subjectId) {
    throw new ApiError(
      400, 'validation', 'templateId, classId, dan subjectId wajib diisi.',
    );
  }
  const template = await templateOrThrow(db, templateId);
  const classRow = await classOrThrow(db, classId);
  if (classRow.unit_id !== template.unitId) {
    throw new ApiError(400, 'validation', 'Rombel itu bukan rombel unit template ini.');
  }
  if (template.subjectId && template.subjectId !== subjectId) {
    throw new ApiError(
      400, 'validation',
      'Template ini khusus mata pelajaran lain; unggah/pilih template untuk mapel ini.',
    );
  }
  // Guard ekspor: admin/kepala/waka unit, guru mapel rombel ini.
  const scope = await resolveGradeScope(
    db, user, classId, subjectId,
    url.searchParams.get('semesterId') ?? template.semesterId, 'read',
  );
  const mapping = await resolveMapping(
    db, template.unitId, scope.semesterId, subjectId,
  );
  if (!mapping || mapping.templateId !== template.id) {
    throw new ApiError(
      409, 'mapping_required',
      'Pemetaan kolom untuk unit, semester, dan mata pelajaran ini belum disimpan untuk template tersebut. Simpan pemetaan dulu (PUT /api/rdm/mappings).',
    );
  }
  const collected = await collectFinalGrades(db, scope);
  const columns = mapping.mapping.columns;
  const matchColumn = columns.find((column) => column.field === mapping.matchField);
  if (!matchColumn) {
    throw new ApiError(
      409, 'mapping_required',
      'Pemetaan tersimpan tidak memuat kolom kunci pencocokan; simpan ulang pemetaannya.',
    );
  }

  const studentByKey = new Map<string, CollectedFinalGrade>();
  for (const student of collected.students) {
    const key = normalizeKey(
      mapping.matchField === 'nisn' ? student.nisn
        : mapping.matchField === 'nis' ? student.nis : student.studentName,
      mapping.matchField,
    );
    if (key) studentByKey.set(key, student);
  }

  const warnings: string[] = [];
  if (collected.snapshotStale) {
    warnings.push(
      'Nilai berubah sesudah diterbitkan; ekspor memakai snapshot terbit. Terbitkan ulang bila perubahan itu memang final.',
    );
  }
  if (!collected.published) {
    warnings.push(
      'Nilai akhir belum diterbitkan; ekspor memakai hitungan live saat ini.',
    );
  }
  const incompleteCount = collected.students.filter(
    (student) => student.incomplete,
  ).length;
  if (incompleteCount > 0) {
    warnings.push(`${incompleteCount} siswa nilainya belum lengkap.`);
  }
  const belowCount = collected.students.filter(
    (student) => student.belowKktp,
  ).length;
  if (belowCount > 0) {
    warnings.push(`${belowCount} siswa di bawah KKTP ${collected.settings.kktp}.`);
  }
  for (const column of columns) {
    if (column.field.startsWith('component') &&
        !collected.components.some((c) => c.id === column.field.split(':')[1])) {
      warnings.push(
        `Kolom "${column.header}" memetakan komponen rombel lain; nilainya dikosongkan untuk rombel ini.`,
      );
    }
    if (column.field === 'sas' &&
        !collected.components.some((c) => c.kind === 'sas' && c.status === 'published')) {
      warnings.push('Belum ada komponen SAS terbit; kolom SAS dikosongkan.');
    }
  }

  const width = Math.max(
    template.headers.length,
    ...template.templateRows.map((row) => row.length),
    ...columns.map((column) => column.index + 1),
  );
  const filledRows: FilledRow[] = [];
  const matchedStudentIds = new Set<string>();
  const templateRowsNotInApp: Array<Record<string, unknown>> = [];
  const seenKeys = new Map<string, number>();
  const duplicateTemplateKeys: string[] = [];

  const dataRows = template.templateRows.slice(template.headerRow);
  dataRows.forEach((row, offset) => {
    const rowNumber = template.headerRow + offset + 1;
    const key = normalizeKey(row[matchColumn.index], mapping.matchField);
    if (!key) return; // baris kosong di template dilewati apa adanya
    if (seenKeys.has(key)) duplicateTemplateKeys.push(key);
    seenKeys.set(key, rowNumber);
    const student = studentByKey.get(key);
    if (!student) {
      templateRowsNotInApp.push({
        rowNumber, key: String(row[matchColumn.index] ?? ''),
        values: row,
      });
      return;
    }
    matchedStudentIds.add(student.studentId);
    const values: ExcelCell[] = Array.from({ length: width }, (_, index) =>
      row[index] ?? null);
    for (const column of columns) {
      if (column.field === 'keep') continue;
      values[column.index] = fieldValue(column.field, column, collected, student);
    }
    filledRows.push({
      rowNumber, studentId: student.studentId,
      studentName: student.studentName, values, appended: false,
    });
  });

  const appStudentsNotInTemplate = collected.students
    .filter((student) => !matchedStudentIds.has(student.studentId))
    .map((student) => ({
      studentId: student.studentId, studentName: student.studentName,
      nisn: student.nisn, nis: student.nis,
    }));
  // Siswa aplikasi yang tidak ada di template ditambahkan sebagai baris
  // baru di akhir agar tidak ada nilai yang hilang diam-diam; operator
  // melihatnya di laporan kecocokan dan bisa menghapusnya bila perlu.
  for (const missing of appStudentsNotInTemplate) {
    const student = collected.students.find((item) => item.studentId === missing.studentId)!;
    const values: ExcelCell[] = Array.from({ length: width }, () => null);
    for (const column of columns) {
      if (column.field === 'keep') continue;
      values[column.index] = fieldValue(column.field, column, collected, student);
    }
    filledRows.push({
      rowNumber: 0, studentId: student.studentId,
      studentName: student.studentName, values, appended: true,
    });
  }

  return {
    scope, template, mapping, collected, filledRows, warnings,
    matchReport: {
      matched: matchedStudentIds.size,
      appStudentsNotInTemplate,
      templateRowsNotInApp,
      duplicateTemplateKeys: [...new Set(duplicateTemplateKeys)],
    },
  };
}

export async function previewRdmExport(db: Db, user: CurrentUser, url: URL) {
  const filled = await fillTemplate(db, user, url);
  return {
    template: templateView(filled.template),
    mapping: filled.mapping,
    class: {
      id: filled.scope.classRow.id, name: filled.scope.classRow.name,
      unitId: filled.scope.unitId, unitLevel: filled.scope.classRow.unit_level,
    },
    subject: {
      id: filled.scope.subject.id, code: filled.scope.subject.code,
      name: filled.scope.subject.name,
    },
    semesterId: filled.scope.semesterId,
    headers: filled.template.headers,
    previewRows: filled.filledRows.slice(0, 5).map((row) => ({
      rowNumber: row.rowNumber, studentId: row.studentId,
      studentName: row.studentName, values: row.values, appended: row.appended,
    })),
    totalRows: filled.filledRows.length,
    matchReport: filled.matchReport,
    warnings: filled.warnings,
    formatNote:
      'Ekspor mempertahankan nama sheet, urutan baris/kolom, dan isi sel template; gaya/format asli (warna, lebar kolom, sel gabungan, rumus, validasi) tidak dipertahankan library Excel. Periksa berkas hasil ekspor sebelum mengunggahnya ke RDM.',
  };
}

async function recordRdmExport(
  db: Db, user: CurrentUser,
  input: {
    scope: GradeScope; templateId: string | null; mappingId: string | null;
    kind: 'template' | 'default'; filename: string; fileId: string | null;
    rowCount: number;
  },
): Promise<string> {
  const result = await db.query<{ id: string }>(
    `INSERT INTO rdm_exports
       (institution_id, unit_id, class_id, subject_id, semester_id,
        template_id, mapping_id, kind, filename, file_id, row_count, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
     RETURNING id`,
    [
      input.scope.institutionId, input.scope.unitId, input.scope.classRow.id,
      input.scope.subject.id, input.scope.semesterId, input.templateId,
      input.mappingId, input.kind, input.filename, input.fileId,
      input.rowCount, user.id,
    ],
  );
  return result.rows[0].id;
}

export async function exportRdmTemplate(
  db: Db, user: CurrentUser, url: URL, upload: RdmUploadContext,
): Promise<{ buffer: Buffer; contentType: string; filename: string; exportId: string }> {
  const filled = await fillTemplate(db, user, url);
  const { template, scope } = filled;
  // Susun ulang sheet terpilih: baris sebelum+header apa adanya, baris data
  // yang cocok diganti nilai terisi, baris template tak cocok dipertahankan
  // apa adanya (terlihat di laporan kecocokan), siswa aplikasi yang belum
  // ada di template ditambahkan di akhir.
  const filledByRow = new Map(
    filled.filledRows.filter((row) => !row.appended)
      .map((row) => [row.rowNumber, row.values]),
  );
  const sheetRows: ExcelCell[][] = template.templateRows.map((row, index) => {
    const rowNumber = index + 1;
    return filledByRow.get(rowNumber) ?? row;
  });
  for (const row of filled.filledRows.filter((item) => item.appended)) {
    sheetRows.push(row.values);
  }
  const sheets: ExcelSheet[] = template.sheets.map((sheet) =>
    sheet.name === template.sheetName
      ? { name: sheet.name, rows: sheetRows }
      : sheet);
  if (!sheets.some((sheet) => sheet.name === template.sheetName)) {
    sheets.unshift({ name: template.sheetName, rows: sheetRows });
  }
  const buffer = await writeExcelSheets(sheets);
  const filename = `rdm-${scope.subject.code}-${scope.classRow.name}.xlsx`
    .replace(/[^a-zA-Z0-9.-]+/g, '-');
  // Simpan salinan hasil ekspor agar operator bisa mengunduh ulang dari
  // antrean ekspor tanpa mengekspor ulang.
  const stored = await storeUpload(db, user, upload.dataDir, {
    originalName: filename, extension: '.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    data: buffer,
  }, { institutionId: scope.institutionId, unitId: scope.unitId });
  const exportId = await recordRdmExport(db, user, {
    scope, templateId: template.id, mappingId: filled.mapping.id,
    kind: 'template', filename, fileId: stored.id,
    rowCount: filled.filledRows.length,
  });
  await auditGrade(db, user, scope, 'export_rdm', 'rdm_export', exportId, null, {
    templateId: template.id, mappingId: filled.mapping.id, filename,
    matched: filled.matchReport.matched,
    appStudentsNotInTemplate: filled.matchReport.appStudentsNotInTemplate.length,
    templateRowsNotInApp: filled.matchReport.templateRowsNotInApp.length,
    warnings: filled.warnings,
  });
  return {
    buffer,
    contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    filename, exportId,
  };
}

/** Ekspor bawaan per mapel: rekap buku nilai, BUKAN format resmi RDM. */
export async function exportRdmDefault(
  db: Db, user: CurrentUser, url: URL,
): Promise<{ buffer: Buffer; contentType: string; filename: string; exportId: string }> {
  assertRdmRole(user);
  const file = await exportGradebookDefault(db, user, url);
  const classId = str(url.searchParams.get('classId'));
  const subjectId = str(url.searchParams.get('subjectId'));
  const scope = await resolveGradeScope(
    db, user, classId, subjectId, url.searchParams.get('semesterId'), 'read',
  );
  const collected = await collectFinalGrades(db, scope);
  const exportId = await recordRdmExport(db, user, {
    scope, templateId: null, mappingId: null, kind: 'default',
    filename: file.filename, fileId: null, rowCount: collected.students.length,
  });
  return { ...file, exportId };
}

/* ---------- Antrean ekspor (guru -> operator) ---------- */

const EXPORT_SELECT = `re.id, re.unit_id AS "unitId", re.class_id AS "classId",
  c.name AS "className", re.subject_id AS "subjectId",
  s.code AS "subjectCode", s.name AS "subjectName",
  re.semester_id AS "semesterId", re.template_id AS "templateId",
  t.name AS "templateName", re.mapping_id AS "mappingId", re.kind,
  re.filename, re.file_id AS "fileId", re.row_count AS "rowCount",
  re.status, re.note, re.created_by AS "createdBy",
  creator.display_name AS "createdByName",
  re.marked_by AS "markedBy", marker.display_name AS "markedByName",
  re.marked_at AS "markedAt", re.created_at AS "createdAt",
  re.updated_at AS "updatedAt"`;

const EXPORT_FROM = `FROM rdm_exports re
  LEFT JOIN classes c ON c.id = re.class_id
  LEFT JOIN subjects s ON s.id = re.subject_id
  LEFT JOIN rdm_templates t ON t.id = re.template_id
  LEFT JOIN users creator ON creator.id = re.created_by
  LEFT JOIN users marker ON marker.id = re.marked_by`;

export async function listRdmExports(db: Db, user: CurrentUser, url: URL) {
  assertRdmRole(user);
  const semester = await resolveSemesterFromUrl(db, user, url);
  const unitId = str(url.searchParams.get('unitId'));
  const status = nullableStr(url.searchParams.get('status'));
  if (status && status !== 'belum_diunggah' && status !== 'sudah_diunggah') {
    throw new ApiError(400, 'validation', 'status harus belum_diunggah atau sudah_diunggah.');
  }
  const params: unknown[] = [];
  const conditions: string[] = [];
  if (unitId) {
    await assertRdmReadUnit(db, user, unitId);
    params.push(unitId);
    conditions.push(`re.unit_id = $${params.length}`);
  } else if (isAdmin(user) || isReadOnlyStaff(user)) {
    const visible = await visibleUnitIds(db, user);
    if (visible !== null) {
      if (visible.length === 0) return { data: [] };
      params.push(visible);
      conditions.push(`re.unit_id = ANY($${params.length}::uuid[])`);
    }
  } else {
    // Guru melihat ekspornya sendiri dan ekspor mapel/rombel yang diajar.
    const teacherId = await requireTeacherId(db, user);
    params.push(user.id, teacherId);
    conditions.push(`(re.created_by = $${params.length - 1} OR EXISTS (
      SELECT 1 FROM teaching_assignments ta
       WHERE ta.class_id = re.class_id AND ta.subject_id = re.subject_id
         AND ta.teacher_id = $${params.length}
      UNION SELECT 1 FROM classes hc
       WHERE hc.id = re.class_id AND hc.homeroom_teacher_id = $${params.length}
    ))`);
  }
  if (status) {
    params.push(status);
    conditions.push(`re.status = $${params.length}`);
  }
  const classId = nullableStr(url.searchParams.get('classId'));
  if (classId) {
    params.push(classId);
    conditions.push(`re.class_id = $${params.length}`);
  }
  const subjectId = nullableStr(url.searchParams.get('subjectId'));
  if (subjectId) {
    params.push(subjectId);
    conditions.push(`re.subject_id = $${params.length}`);
  }
  if (semester) {
    params.push(semester.id);
    conditions.push(`re.semester_id = $${params.length}`);
  }
  const result = await db.query(
    `SELECT ${EXPORT_SELECT} ${EXPORT_FROM}
     ${conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''}
     ORDER BY re.created_at DESC LIMIT 200`,
    params,
  );
  return { data: result.rows };
}

async function exportOrThrow(db: Db, exportId: string) {
  if (!isUuid(exportId)) {
    throw new ApiError(404, 'not_found', 'Catatan ekspor RDM tidak ditemukan.');
  }
  const result = await db.query(
    `SELECT ${EXPORT_SELECT} ${EXPORT_FROM} WHERE re.id = $1`,
    [exportId],
  );
  if (!result.rows[0]) {
    throw new ApiError(404, 'not_found', 'Catatan ekspor RDM tidak ditemukan.');
  }
  return result.rows[0] as Record<string, unknown>;
}

async function assertCanAccessExport(
  db: Db, user: CurrentUser, row: Record<string, unknown>, mode: 'read' | 'mark',
): Promise<void> {
  assertRdmRole(user);
  if (isAdmin(user)) {
    await assertStaffUnitVisible(db, user, row.unitId as string);
    return;
  }
  if (isReadOnlyStaff(user)) {
    await assertStaffUnitVisible(db, user, row.unitId as string);
    if (mode === 'mark') {
      throw new ApiError(
        403, 'forbidden',
        'Kepala/wakil kurikulum hanya bisa melihat antrean ekspor; penandaan oleh operator/admin atau guru pengekspor.',
      );
    }
    return;
  }
  // Guru pengekspor, guru pengampu mapel+rombel itu, atau wali kelasnya.
  if (row.createdBy === user.id) return;
  const teacherId = await teacherIdOf(db, user);
  if (teacherId && row.classId && row.subjectId) {
    const allowed = await db.query(
      `SELECT 1 FROM teaching_assignments
        WHERE class_id = $1 AND subject_id = $2 AND teacher_id = $3
       UNION SELECT 1 FROM classes WHERE id = $1 AND homeroom_teacher_id = $3`,
      [row.classId, row.subjectId, teacherId],
    );
    if (allowed.rows.length > 0) return;
  }
  throw new ApiError(403, 'forbidden', 'Catatan ekspor ini di luar cakupan Anda.');
}

export async function markRdmExport(
  db: Db, user: CurrentUser, exportId: string, body: Record<string, unknown>,
) {
  const row = await exportOrThrow(db, exportId);
  await assertCanAccessExport(db, user, row, 'mark');
  const status = str(body.status);
  if (status !== 'belum_diunggah' && status !== 'sudah_diunggah') {
    throw new ApiError(
      400, 'validation', 'status harus belum_diunggah atau sudah_diunggah.',
      { status: 'belum_diunggah | sudah_diunggah' },
    );
  }
  const note = body.note === undefined
    ? (row.note as string | null)
    : nullableStr(body.note)?.slice(0, 500) ?? null;
  await db.query(
    `UPDATE rdm_exports SET status = $1, note = $2,
            marked_by = $3, marked_at = now(), updated_at = now()
     WHERE id = $4`,
    [status, note, user.id, exportId],
  );
  return exportOrThrow(db, exportId);
}

/** Unduh ulang berkas hasil ekspor template dari antrean. */
export async function downloadRdmExport(
  db: Db, user: CurrentUser, exportId: string, dataDir: string,
): Promise<{ buffer: Buffer; contentType: string; filename: string }> {
  const row = await exportOrThrow(db, exportId);
  await assertCanAccessExport(db, user, row, 'read');
  if (!row.fileId) {
    throw new ApiError(
      404, 'not_found',
      'Berkas ekspor ini tidak disimpan (ekspor bawaan). Ekspor ulang untuk mendapat berkasnya.',
    );
  }
  // Hak unduh berkas ekspor mengikuti hak antrean di atas, bukan hak
  // entitas pembelajaran; baca langsung dari penyimpanan terdaftar.
  const file = await db.query<{ relative_path: string; mime_type: string }>(
    'SELECT relative_path, mime_type FROM files WHERE id = $1',
    [row.fileId],
  );
  if (!file.rows[0]) throw new ApiError(404, 'not_found', 'Berkas ekspor tidak ditemukan.');
  const absolute = path.resolve(dataDir, ...file.rows[0].relative_path.split('/'));
  if (!isPathInside(dataDir, absolute)) {
    throw new ApiError(403, 'forbidden', 'Akses ditolak.');
  }
  let buffer: Buffer;
  try {
    buffer = await fs.promises.readFile(absolute);
  } catch {
    throw new ApiError(404, 'not_found', 'Berkas ekspor sudah tidak ada di server.');
  }
  return {
    buffer,
    contentType: file.rows[0].mime_type,
    filename: row.filename as string,
  };
}

/** Template contoh FIKTIF untuk mencoba pemetaan; bukan format resmi RDM. */
export async function exampleRdmTemplate(
  user: CurrentUser,
): Promise<{ buffer: Buffer; contentType: string; filename: string }> {
  assertRdmRole(user);
  const buffer = await writeExcelSheets([
    {
      name: 'Nilai Contoh',
      rows: [
        ['CONTOH FIKTIF — BUKAN FORMAT RESMI RDM', null, null, null, null, null],
        ['nisn', 'nama', 'rombel', 'nilai_akhir', 'predikat', 'deskripsi'],
        ['0000000003', 'Siswa Contoh Tiga', '7A', null, null, null],
        ['0000000004', 'Siswa Contoh Empat', '7A', null, null, null],
      ],
    },
    {
      name: 'Petunjuk',
      rows: [
        ['Template contoh fiktif untuk mencoba pemetaan kolom.'],
        ['Template sungguhan minta dari operator RDM madrasah Anda; formatnya berubah per semester.'],
        ['Aplikasi ini kompatibel template RDM: mengisi berkas template, lalu operator mengunggah dan memverifikasinya sendiri ke instalasi RDM madrasah.'],
      ],
    },
  ]);
  return {
    buffer,
    contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    filename: 'template-rdm-contoh-fiktif.xlsx',
  };
}
