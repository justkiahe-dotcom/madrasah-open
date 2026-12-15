import { audit, type CurrentUser } from './auth';
import { validDate } from './akademik';
import { toCsv } from './csv';
import type { Db } from './db';
import { writeExcel } from './excel';
import { ApiError } from './http';
import {
  friendlyDbError,
  isUuid,
  nullableStr,
  requiredStr,
  str,
  visibleUnitIds,
} from './master';
import {
  effectiveTemplates,
  enqueueNotification,
  formatTanggalId,
  loadSettings,
  renderTemplate,
} from './notifications';
import {
  activeClassesOfStudents,
  assertStaffUnitVisible,
  guardianStudentIds,
  homeroomClassIds,
  isAdmin,
  isReadOnlyStaff,
  linkedStudentIds,
  studentIdOf,
  teacherIdOf,
  teacherInUnit,
  unitOrThrow,
} from './scope';
import {
  overlapSemesterSql,
  resolveSemesterFromUrl,
} from './semester';

/*
 * Program Ramadhan (MI/MTs/MA satu sistem).
 *
 * - Program per unit per tahun ajaran per tahun Hijriah, dengan fase
 *   (mandiri/madrasah/libur/masuk), agenda kegiatan (pesantren kilat,
 *   tadarus, kultum, dhuha/zuhur berjamaah, hafalan, buka bersama, lomba,
 *   santunan, i'tikaf, kajian), absensi kegiatan, kelompok tadarus +
 *   capaian, dan jurnal mutaba'ah harian siswa.
 * - Jalur peserta 'islami' / 'alternatif' adalah pilihan program, bukan
 *   data agama. Siswa jalur alternatif mendapat agenda bimbingan rohani
 *   & jurnal kebaikan yang setara. Tidak ada kolom agama di mana pun.
 * - Privasi jurnal ketat: siswa dirinya, orang tua anaknya, guru wali
 *   rombel / mentor tadarus siswa itu, admin/kepala/waka unitnya.
 *   Bendahara tidak punya akses Ramadhan sama sekali.
 * - 'Berhalangan' tidak pernah mewajibkan alasan dan tidak mengurangi
 *   apa pun: rekap deskriptif tanpa skor, tanpa peringkat/leaderboard.
 * - Tanpa GPS/selfie. Jurnal kertas tetap bisa dibantu input guru
 *   (filled_by_role='teacher') atau orang tua untuk anak MI.
 * - Pencatatan zakat/infak hanya untuk admin dan kepala/waka unit.
 */

const PHASE_KINDS = ['mandiri', 'madrasah', 'libur', 'masuk'];
const PROGRAM_STATUSES = ['draft', 'active', 'closed'];
const VERIFICATION_MODES = ['guardian', 'teacher', 'none'];
const TRACKS = ['islami', 'alternatif'];
const EVENT_KINDS = [
  'sanlat', 'tadarus', 'kultum', 'dhuha', 'zuhur', 'hafalan',
  'buka_bersama', 'lomba', 'santunan', 'itikaf', 'kajian',
  'alternatif', 'lainnya',
];
const AUDIENCES = ['semua', 'muslim', 'alternatif'];
const ATTENDANCE_STATUSES = ['hadir', 'izin', 'sakit', 'alpa', 'berhalangan'];
const FASTING_VALUES = ['penuh', 'setengah', 'berhalangan', 'tidak'];
const PRAYER_VALUES = ['jamaah', 'sendiri', 'berhalangan', 'tidak'];
const PRAYER_KEYS = ['subuh', 'dzuhur', 'ashar', 'maghrib', 'isya'];

/* ================= Validasi kecil ================= */

function forbidden(message: string): ApiError {
  return new ApiError(403, 'forbidden', message);
}

function validation(message: string, field?: string): ApiError {
  return new ApiError(
    400, 'validation', message, field ? { [field]: message } : undefined,
  );
}

function enumValue(
  value: unknown, allowed: string[], field: string, label: string,
  fallback?: string,
): string {
  const text = str(value);
  if (!text && fallback !== undefined) return fallback;
  if (!allowed.includes(text)) {
    throw validation(`${label} harus salah satu: ${allowed.join(', ')}.`, field);
  }
  return text;
}

function optEnum(
  value: unknown, allowed: string[], field: string, label: string,
): string | null {
  if (value === undefined || value === null || str(value) === '') return null;
  return enumValue(value, allowed, field, label);
}

function intValue(
  value: unknown, field: string, label: string,
  options: { min?: number; max?: number; fallback?: number } = {},
): number {
  if (value === undefined || value === null || value === '') {
    if (options.fallback !== undefined) return options.fallback;
    throw validation(`${label} wajib diisi.`, field);
  }
  const number = Number(value);
  if (!Number.isInteger(number)) {
    throw validation(`${label} harus bilangan bulat.`, field);
  }
  if (options.min !== undefined && number < options.min) {
    throw validation(`${label} minimal ${options.min}.`, field);
  }
  if (options.max !== undefined && number > options.max) {
    throw validation(`${label} maksimal ${options.max}.`, field);
  }
  return number;
}

function optInt(
  value: unknown, field: string, label: string,
  options: { min?: number; max?: number } = {},
): number | null {
  if (value === undefined || value === null || value === '') return null;
  return intValue(value, field, label, options);
}

function optBool(value: unknown, field: string, label: string): boolean | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'boolean') {
    throw validation(`${label} harus true atau false.`, field);
  }
  return value;
}

function optTime(value: unknown, field: string, label: string): string | null {
  const text = str(value);
  if (!text) return null;
  if (!/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(text)) {
    throw validation(`${label} harus format HH:MM.`, field);
  }
  return text.slice(0, 5);
}

function addDays(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

function daysBetween(from: string, to: string): number {
  return Math.round(
    (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000,
  );
}

/* ================= Baris & pemetaan ================= */

interface ProgramRow {
  id: string;
  institution_id: string;
  unit_id: string;
  unit_level: string;
  unit_name: string;
  academic_year_id: string;
  hijri_year: number;
  title: string;
  start_date: string;
  end_date: string;
  hijri_offset: number;
  status: string;
  verification_mode: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

const PROGRAM_SELECT = `
  p.id, p.institution_id, p.unit_id, u.level AS unit_level, u.name AS unit_name,
  p.academic_year_id, p.hijri_year, p.title,
  to_char(p.start_date, 'YYYY-MM-DD') AS start_date,
  to_char(p.end_date, 'YYYY-MM-DD') AS end_date,
  p.hijri_offset, p.status, p.verification_mode, p.created_by,
  p.created_at, p.updated_at`;

const PROGRAM_FROM = `
  FROM ramadhan_programs p JOIN units u ON u.id = p.unit_id`;

interface PhaseRow {
  id: string;
  kind: string;
  label: string;
  startDate: string;
  endDate: string;
}

async function phasesOf(db: Db, programIds: string[]): Promise<Map<string, PhaseRow[]>> {
  const map = new Map<string, PhaseRow[]>();
  if (programIds.length === 0) return map;
  const result = await db.query<PhaseRow & { program_id: string }>(
    `SELECT id, program_id, kind, label,
            to_char(start_date, 'YYYY-MM-DD') AS "startDate",
            to_char(end_date, 'YYYY-MM-DD') AS "endDate"
     FROM ramadhan_phases WHERE program_id = ANY($1::uuid[])
     ORDER BY start_date, created_at`,
    [programIds],
  );
  for (const row of result.rows) {
    const list = map.get(row.program_id) ?? [];
    list.push({
      id: row.id, kind: row.kind, label: row.label,
      startDate: row.startDate, endDate: row.endDate,
    });
    map.set(row.program_id, list);
  }
  return map;
}

function mapProgram(row: ProgramRow, phases: PhaseRow[]) {
  return {
    id: row.id,
    institutionId: row.institution_id,
    unitId: row.unit_id,
    unitLevel: row.unit_level,
    unitName: row.unit_name,
    academicYearId: row.academic_year_id,
    hijriYear: row.hijri_year,
    title: row.title,
    startDate: row.start_date,
    endDate: row.end_date,
    hijriOffset: row.hijri_offset,
    status: row.status,
    verificationMode: row.verification_mode,
    phases,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function programOrThrow(db: Db, programId: string): Promise<ProgramRow> {
  if (!isUuid(programId)) {
    throw new ApiError(404, 'not_found', 'Program Ramadhan tidak ditemukan.');
  }
  const result = await db.query<ProgramRow>(
    `SELECT ${PROGRAM_SELECT} ${PROGRAM_FROM} WHERE p.id = $1`,
    [programId],
  );
  if (!result.rows[0]) {
    throw new ApiError(404, 'not_found', 'Program Ramadhan tidak ditemukan.');
  }
  return result.rows[0];
}

async function programWithPhases(db: Db, row: ProgramRow) {
  const phases = await phasesOf(db, [row.id]);
  return mapProgram(row, phases.get(row.id) ?? []);
}

/** Unit yang boleh dilihat pengguna untuk Ramadhan; bendahara ditolak. */
async function ramadhanVisibleUnitIds(
  db: Db, user: CurrentUser,
): Promise<string[] | null> {
  if (user.role === 'treasurer') {
    throw forbidden('Bendahara tidak memiliki akses Program Ramadhan.');
  }
  return visibleUnitIds(db, user);
}

/** Boleh membaca program ini? (agenda + kelompok; jurnal lebih ketat) */
async function assertCanReadProgram(
  db: Db, user: CurrentUser, program: ProgramRow,
): Promise<void> {
  const visible = await ramadhanVisibleUnitIds(db, user);
  if (visible === null || visible.includes(program.unit_id)) return;
  throw forbidden('Program Ramadhan ini di luar cakupan Anda.');
}

async function assertAdminUnit(
  db: Db, user: CurrentUser, unitId: string,
): Promise<void> {
  if (!isAdmin(user)) {
    throw forbidden(
      isReadOnlyStaff(user)
        ? 'Peran Anda hanya bisa melihat (read-only).'
        : 'Hanya admin yang bisa mengelola program Ramadhan.',
    );
  }
  await assertStaffUnitVisible(db, user, unitId);
}

/* ================= Program ================= */

export async function listRamadhanPrograms(
  db: Db, user: CurrentUser, url: URL,
) {
  const visible = await ramadhanVisibleUnitIds(db, user);
  const semester = await resolveSemesterFromUrl(db, user, url);
  const unitId = str(url.searchParams.get('unitId'));
  const params: unknown[] = [];
  const where: string[] = [];
  if (visible !== null) {
    if (visible.length === 0) return { programs: [] };
    params.push(visible);
    where.push(`p.unit_id = ANY($${params.length}::uuid[])`);
  }
  if (unitId) {
    if (!isUuid(unitId)) throw validation('unitId tidak valid.', 'unitId');
    if (visible !== null && !visible.includes(unitId)) {
      throw forbidden('Unit ini di luar cakupan Anda.');
    }
    params.push(unitId);
    where.push(`p.unit_id = $${params.length}`);
  }
  if (user.institutionId) {
    params.push(user.institutionId);
    where.push(`p.institution_id = $${params.length}`);
  }
  if (semester) {
    params.push(semester.startsOn, semester.endsOn);
    where.push(overlapSemesterSql(
      'p.start_date', 'p.end_date', `$${params.length - 1}`, `$${params.length}`,
    ));
  }
  const result = await db.query<ProgramRow>(
    `SELECT ${PROGRAM_SELECT} ${PROGRAM_FROM}
     ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
     ORDER BY p.start_date DESC, u.level, p.title`,
    params,
  );
  const phases = await phasesOf(db, result.rows.map((row) => row.id));
  return {
    programs: result.rows.map((row) => mapProgram(row, phases.get(row.id) ?? [])),
  };
}

interface PhaseInput {
  kind: string;
  label: string;
  startDate: string;
  endDate: string;
}

function parsePhases(value: unknown): PhaseInput[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw validation('phases harus berupa array.', 'phases');
  return value.map((item, index) => {
    const phase = (item ?? {}) as Record<string, unknown>;
    const startDate = validDate(phase.startDate, `phases.${index}.startDate`, 'Tanggal mulai fase');
    const endDate = validDate(phase.endDate, `phases.${index}.endDate`, 'Tanggal selesai fase');
    if (endDate < startDate) {
      throw validation('Tanggal selesai fase tidak boleh sebelum tanggal mulai fase.', 'phases');
    }
    return {
      kind: enumValue(phase.kind, PHASE_KINDS, `phases.${index}.kind`, 'Jenis fase'),
      label: requiredStr(phase.label, `phases.${index}.label`, 'Label fase'),
      startDate,
      endDate,
    };
  });
}

async function replacePhases(
  db: Db, programId: string, phases: PhaseInput[],
): Promise<void> {
  await db.query('DELETE FROM ramadhan_phases WHERE program_id = $1', [programId]);
  for (const phase of phases) {
    await db.query(
      `INSERT INTO ramadhan_phases (program_id, kind, label, start_date, end_date)
       VALUES ($1, $2, $3, $4, $5)`,
      [programId, phase.kind, phase.label, phase.startDate, phase.endDate],
    );
  }
}

async function activeAcademicYearId(
  db: Db, institutionId: string,
): Promise<string> {
  const result = await db.query<{ id: string }>(
    `SELECT id FROM academic_years
     WHERE institution_id = $1 AND is_active ORDER BY starts_on DESC LIMIT 1`,
    [institutionId],
  );
  if (!result.rows[0]) {
    throw new ApiError(
      409, 'setup_required',
      'Tahun ajaran aktif belum diatur. Atur tahun ajaran aktif terlebih dahulu.',
    );
  }
  return result.rows[0].id;
}

export async function createRamadhanProgram(
  db: Db, user: CurrentUser, body: Record<string, unknown>,
) {
  const unitId = requiredStr(body.unitId, 'unitId', 'Unit');
  const unit = await unitOrThrow(db, unitId);
  await assertAdminUnit(db, user, unit.id);
  const academicYearId = str(body.academicYearId)
    ? requiredStr(body.academicYearId, 'academicYearId', 'Tahun ajaran')
    : await activeAcademicYearId(db, unit.institution_id);
  if (!isUuid(academicYearId)) {
    throw validation('academicYearId tidak valid.', 'academicYearId');
  }
  const year = await db.query(
    'SELECT id FROM academic_years WHERE id = $1 AND institution_id = $2',
    [academicYearId, unit.institution_id],
  );
  if (!year.rows[0]) throw validation('Tahun ajaran tidak ditemukan.', 'academicYearId');
  const startDate = validDate(body.startDate, 'startDate', 'Tanggal mulai');
  const endDate = validDate(body.endDate, 'endDate', 'Tanggal selesai');
  if (endDate < startDate) {
    throw validation('Tanggal selesai tidak boleh sebelum tanggal mulai.', 'endDate');
  }
  const phases = parsePhases(body.phases);
  let program: ProgramRow;
  try {
    program = await db.transaction(async (tx) => {
      const inserted = await tx.query<ProgramRow>(
        `INSERT INTO ramadhan_programs
           (institution_id, unit_id, academic_year_id, hijri_year, title,
            start_date, end_date, hijri_offset, status, verification_mode,
            created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
         RETURNING id`,
        [
          unit.institution_id, unit.id, academicYearId,
          intValue(body.hijriYear, 'hijriYear', 'Tahun Hijriah', { min: 1300, max: 1600 }),
          requiredStr(body.title, 'title', 'Judul program'),
          startDate, endDate,
          intValue(body.hijriOffset, 'hijriOffset', 'Penyesuaian Hijriah',
            { min: -2, max: 2, fallback: 0 }),
          enumValue(body.status, PROGRAM_STATUSES, 'status', 'Status program', 'draft'),
          enumValue(body.verificationMode, VERIFICATION_MODES,
            'verificationMode', 'Mode verifikasi jurnal', 'guardian'),
          user.id,
        ],
      );
      const id = inserted.rows[0].id;
      await replacePhases(tx, id, phases);
      return programOrThrow(tx, id);
    });
  } catch (error) {
    throw friendlyDbError(error);
  }
  await audit(db, user, 'create', 'ramadhan_program', program.id, null,
    { unitId: program.unit_id, hijriYear: program.hijri_year, title: program.title },
    program.unit_id);
  let templateCreated = 0;
  if (body.applyTemplate === true) {
    templateCreated = (await applyRamadhanTemplate(db, user, program.id)).created;
    program = await programOrThrow(db, program.id);
  }
  return {
    program: await programWithPhases(db, program),
    ...(body.applyTemplate === true ? { templateCreated } : {}),
  };
}

export async function updateRamadhanProgram(
  db: Db, user: CurrentUser, id: string, body: Record<string, unknown>,
) {
  const program = await programOrThrow(db, id);
  await assertAdminUnit(db, user, program.unit_id);
  const startDate = body.startDate !== undefined
    ? validDate(body.startDate, 'startDate', 'Tanggal mulai') : program.start_date;
  const endDate = body.endDate !== undefined
    ? validDate(body.endDate, 'endDate', 'Tanggal selesai') : program.end_date;
  if (endDate < startDate) {
    throw validation('Tanggal selesai tidak boleh sebelum tanggal mulai.', 'endDate');
  }
  const phases = body.phases !== undefined ? parsePhases(body.phases) : null;
  try {
    await db.transaction(async (tx) => {
      await tx.query(
        `UPDATE ramadhan_programs SET
           hijri_year = $2, title = $3, start_date = $4, end_date = $5,
           hijri_offset = $6, status = $7, verification_mode = $8,
           updated_at = now()
         WHERE id = $1`,
        [
          id,
          body.hijriYear !== undefined
            ? intValue(body.hijriYear, 'hijriYear', 'Tahun Hijriah', { min: 1300, max: 1600 })
            : program.hijri_year,
          body.title !== undefined
            ? requiredStr(body.title, 'title', 'Judul program') : program.title,
          startDate, endDate,
          body.hijriOffset !== undefined
            ? intValue(body.hijriOffset, 'hijriOffset', 'Penyesuaian Hijriah', { min: -2, max: 2 })
            : program.hijri_offset,
          body.status !== undefined
            ? enumValue(body.status, PROGRAM_STATUSES, 'status', 'Status program')
            : program.status,
          body.verificationMode !== undefined
            ? enumValue(body.verificationMode, VERIFICATION_MODES,
              'verificationMode', 'Mode verifikasi jurnal')
            : program.verification_mode,
        ],
      );
      if (phases) await replacePhases(tx, id, phases);
    });
  } catch (error) {
    throw friendlyDbError(error);
  }
  const updated = await programOrThrow(db, id);
  await audit(db, user, 'update', 'ramadhan_program', id,
    { title: program.title, status: program.status },
    { title: updated.title, status: updated.status }, program.unit_id);
  return { program: await programWithPhases(db, updated) };
}

export async function deleteRamadhanProgram(
  db: Db, user: CurrentUser, id: string,
) {
  const program = await programOrThrow(db, id);
  await assertAdminUnit(db, user, program.unit_id);
  await db.query('DELETE FROM ramadhan_programs WHERE id = $1', [id]);
  await audit(db, user, 'delete', 'ramadhan_program', id,
    { title: program.title, hijriYear: program.hijri_year }, null, program.unit_id);
  return { deleted: true };
}

/* ================= Templat agenda per jenjang ================= */

interface TemplateEvent {
  kind: string;
  title: string;
  dayOffset: number;
  startTime: string | null;
  endTime: string | null;
  audience: string;
  description: string;
}

/*
 * Agenda contoh satu pekan fase madrasah per jenjang. Ini contoh yang
 * bisa diubah/dihapus admin, bukan jadwal resmi: tanggal mengikuti fase
 * madrasah pertama (atau awal program), jam mengikuti kebiasaan umum
 * dan wajib disesuaikan madrasah. Kepanitiaan zakat/santunan MA hanya
 * agenda kegiatan — pencatatan zakat/infak belum ada.
 */
const TEMPLATE_EVENTS: Record<string, TemplateEvent[]> = {
  MI: [
    { kind: 'dhuha', title: 'Dhuha berjamaah', dayOffset: 0, startTime: '07:00', endTime: '07:30', audience: 'muslim', description: 'Shalat dhuha berjamaah dipimpin guru kelas (contoh templat, sesuaikan).' },
    { kind: 'tadarus', title: 'Tadarus surat pendek', dayOffset: 0, startTime: '07:30', endTime: '08:00', audience: 'muslim', description: 'Membaca surat-surat pendek bersama guru kelas (contoh templat).' },
    { kind: 'hafalan', title: 'Hafalan doa & surat pendek', dayOffset: 1, startTime: '07:30', endTime: '08:15', audience: 'muslim', description: 'Setoran hafalan doa harian dan surat pendek (contoh templat).' },
    { kind: 'kultum', title: 'Kultum guru', dayOffset: 2, startTime: '08:00', endTime: '08:30', audience: 'muslim', description: 'Kultum oleh guru dengan bahasa sederhana untuk anak MI (contoh templat).' },
    { kind: 'zuhur', title: 'Zuhur berjamaah', dayOffset: 3, startTime: '12:00', endTime: '12:30', audience: 'muslim', description: 'Shalat zuhur berjamaah bagi kelas atas MI (contoh templat).' },
    { kind: 'sanlat', title: 'Pesantren kilat MI (pendek pagi)', dayOffset: 4, startTime: '07:00', endTime: '10:00', audience: 'muslim', description: 'Pesantren kilat singkat pagi hari: praktik wudhu/shalat, kisah nabi, dan permainan edukatif (contoh templat).' },
    { kind: 'buka_bersama', title: 'Buka bersama (kelas atas/orang tua)', dayOffset: 5, startTime: '17:00', endTime: '19:00', audience: 'semua', description: 'Buka puasa bersama kelas atas MI bersama orang tua (contoh templat).' },
  ],
  MTs: [
    { kind: 'dhuha', title: 'Dhuha berjamaah', dayOffset: 0, startTime: '06:45', endTime: '07:15', audience: 'muslim', description: 'Shalat dhuha berjamaah sebelum kegiatan (contoh templat, sesuaikan).' },
    { kind: 'tadarus', title: 'Tadarus kelompok target juz', dayOffset: 0, startTime: '07:15', endTime: '08:00', audience: 'muslim', description: 'Tadarus per kelompok halaqah dengan target juz (contoh templat).' },
    { kind: 'kajian', title: 'Kajian fiqih puasa', dayOffset: 1, startTime: '08:00', endTime: '09:00', audience: 'muslim', description: 'Kajian fiqih puasa untuk remaja (contoh templat).' },
    { kind: 'kultum', title: 'Kultum siswa bergiliran', dayOffset: 2, startTime: '12:15', endTime: '12:30', audience: 'muslim', description: 'Kultum singkat siswa bergiliran setelah zuhur (contoh templat).' },
    { kind: 'zuhur', title: 'Zuhur berjamaah', dayOffset: 3, startTime: '12:00', endTime: '12:30', audience: 'muslim', description: 'Shalat zuhur berjamaah (contoh templat).' },
    { kind: 'sanlat', title: 'Pesantren kilat blok harian', dayOffset: 4, startTime: '07:00', endTime: '12:00', audience: 'muslim', description: 'Blok pesantren kilat harian MTs (contoh templat).' },
    { kind: 'lomba', title: 'Lomba Ramadhan', dayOffset: 5, startTime: '08:00', endTime: '11:00', audience: 'semua', description: 'Lomba Ramadhan antarrombel, mis. tahfidz, pidato, dan kaligrafi (contoh templat).' },
  ],
  MA: [
    { kind: 'dhuha', title: 'Dhuha berjamaah', dayOffset: 0, startTime: '06:45', endTime: '07:15', audience: 'muslim', description: 'Shalat dhuha berjamaah (contoh templat, sesuaikan).' },
    { kind: 'tadarus', title: 'Tadarus kelompok khataman', dayOffset: 0, startTime: '07:15', endTime: '08:00', audience: 'muslim', description: 'Tadarus kelompok menuju khataman (contoh templat).' },
    { kind: 'kajian', title: 'Kajian tematik', dayOffset: 1, startTime: '08:00', endTime: '09:30', audience: 'muslim', description: 'Kajian tematik Ramadhan untuk siswa MA (contoh templat).' },
    { kind: 'kultum', title: 'Kultum siswa/safari dakwah', dayOffset: 2, startTime: '19:30', endTime: '20:30', audience: 'muslim', description: 'Kultum siswa dan safari dakwah ke masjid sekitar (contoh templat).' },
    { kind: 'santunan', title: 'Kepanitiaan siswa (panitia zakat/santunan)', dayOffset: 3, startTime: '08:00', endTime: '11:00', audience: 'semua', description: 'Siswa menjadi panitia kegiatan zakat/santunan. Pencatatan penerimaan dan penyaluran dilakukan di tab Zakat & Infak (contoh templat).' },
    { kind: 'buka_bersama', title: 'Buka bersama & santunan', dayOffset: 4, startTime: '16:30', endTime: '19:30', audience: 'semua', description: 'Buka puasa bersama dan santunan (contoh templat).' },
    { kind: 'itikaf', title: "I'tikaf terbimbing (10 malam terakhir, opsional)", dayOffset: 6, startTime: '21:00', endTime: '23:00', audience: 'muslim', description: "I'tikaf terbimbing pada 10 malam terakhir, opsional dan dengan izin orang tua (contoh templat). Sesuaikan tanggalnya ke 10 malam terakhir." },
  ],
};

const ALTERNATIVE_TEMPLATE_EVENT: TemplateEvent = {
  kind: 'alternatif',
  title: 'Bimbingan rohani & jurnal kebaikan',
  dayOffset: 1,
  startTime: '08:00',
  endTime: '09:00',
  audience: 'alternatif',
  description:
    'Agenda setara untuk siswa jalur alternatif: bimbingan rohani sesuai ' +
    'keyakinannya dan pengisian jurnal kebaikan/refleksi (contoh templat).',
};

export async function applyRamadhanTemplate(
  db: Db, user: CurrentUser, programId: string,
) {
  const program = await programOrThrow(db, programId);
  await assertAdminUnit(db, user, program.unit_id);
  const phases = (await phasesOf(db, [program.id])).get(program.id) ?? [];
  const madrasahPhase = phases.find((phase) => phase.kind === 'madrasah');
  const baseDate = madrasahPhase?.startDate ?? program.start_date;
  const template = [
    ...(TEMPLATE_EVENTS[program.unit_level] ?? TEMPLATE_EVENTS.MTs),
    ALTERNATIVE_TEMPLATE_EVENT,
  ];
  let created = 0;
  await db.transaction(async (tx) => {
    for (const item of template) {
      const eventDate = addDays(baseDate, item.dayOffset);
      const existing = await tx.query(
        `SELECT id FROM ramadhan_events
         WHERE program_id = $1 AND title = $2 AND event_date = $3`,
        [program.id, item.title, eventDate],
      );
      if (existing.rows[0]) continue;
      await tx.query(
        `INSERT INTO ramadhan_events
           (program_id, kind, title, event_date, start_time, end_time,
            description, audience, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [
          program.id, item.kind, item.title, eventDate, item.startTime,
          item.endTime, item.description, item.audience, user.id,
        ],
      );
      created++;
    }
    // Peserta otomatis: semua siswa aktif unit, jalur islami. Jalur yang
    // sudah diatur admin/wali tidak ditimpa.
    await tx.query(
      `INSERT INTO ramadhan_participants (program_id, student_id, track)
       SELECT $1, s.id, 'islami' FROM students s
       WHERE s.unit_id = $2 AND s.status = 'active'
       ON CONFLICT (program_id, student_id) DO NOTHING`,
      [program.id, program.unit_id],
    );
  });
  await audit(db, user, 'apply_template', 'ramadhan_program', program.id,
    null, { created, unitLevel: program.unit_level }, program.unit_id);
  return { created };
}

/* ================= Agenda ================= */

interface EventRow {
  id: string;
  program_id: string;
  class_id: string | null;
  class_name: string | null;
  kind: string;
  title: string;
  event_date: string;
  start_time: string | null;
  end_time: string | null;
  location: string | null;
  teacher_id: string | null;
  teacher_name: string | null;
  speaker_name: string | null;
  theme: string | null;
  description: string | null;
  audience: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

const EVENT_SELECT = `
  e.id, e.program_id, e.class_id, c.name AS class_name, e.kind, e.title,
  to_char(e.event_date, 'YYYY-MM-DD') AS event_date,
  to_char(e.start_time, 'HH24:MI') AS start_time,
  to_char(e.end_time, 'HH24:MI') AS end_time,
  e.location, e.teacher_id, t.full_name AS teacher_name, e.speaker_name,
  e.theme, e.description, e.audience, e.created_by, e.created_at, e.updated_at`;
const EVENT_FROM = `
  FROM ramadhan_events e
  LEFT JOIN classes c ON c.id = e.class_id
  LEFT JOIN teachers t ON t.id = e.teacher_id`;

function mapEvent(row: EventRow) {
  return {
    id: row.id,
    programId: row.program_id,
    classId: row.class_id,
    className: row.class_name,
    kind: row.kind,
    title: row.title,
    eventDate: row.event_date,
    startTime: row.start_time,
    endTime: row.end_time,
    location: row.location,
    teacherId: row.teacher_id,
    teacherName: row.teacher_name,
    speakerName: row.speaker_name,
    theme: row.theme,
    description: row.description,
    audience: row.audience,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function eventOrThrow(db: Db, eventId: string): Promise<EventRow> {
  if (!isUuid(eventId)) {
    throw new ApiError(404, 'not_found', 'Agenda Ramadhan tidak ditemukan.');
  }
  const result = await db.query<EventRow>(
    `SELECT ${EVENT_SELECT} ${EVENT_FROM} WHERE e.id = $1`,
    [eventId],
  );
  if (!result.rows[0]) {
    throw new ApiError(404, 'not_found', 'Agenda Ramadhan tidak ditemukan.');
  }
  return result.rows[0];
}

export async function getRamadhanProgram(
  db: Db, user: CurrentUser, id: string,
) {
  const program = await programOrThrow(db, id);
  await assertCanReadProgram(db, user, program);
  const events = await db.query<EventRow>(
    `SELECT ${EVENT_SELECT} ${EVENT_FROM}
     WHERE e.program_id = $1 ORDER BY e.event_date, e.start_time NULLS LAST, e.title`,
    [id],
  );
  const groups = await db.query(
    `SELECT g.id, g.program_id AS "programId", g.class_id AS "classId",
            c.name AS "className", g.name,
            g.mentor_teacher_id AS "mentorTeacherId",
            t.full_name AS "mentorName", g.target_label AS "targetLabel",
            g.target_juz_from AS "targetJuzFrom",
            g.target_juz_to AS "targetJuzTo",
            g.target_pages AS "targetPages",
            (SELECT count(*)::int FROM ramadhan_tadarus_members m
              WHERE m.group_id = g.id) AS "memberCount",
            (SELECT count(*)::int FROM ramadhan_tadarus_records r
              WHERE r.group_id = g.id) AS "recordCount"
     FROM ramadhan_tadarus_groups g
     LEFT JOIN classes c ON c.id = g.class_id
     LEFT JOIN teachers t ON t.id = g.mentor_teacher_id
     WHERE g.program_id = $1 ORDER BY g.name`,
    [id],
  );
  const participants = await db.query<{ track: string; total: number }>(
    `SELECT track, count(*)::int AS total FROM ramadhan_participants
     WHERE program_id = $1 GROUP BY track`,
    [id],
  );
  const summary = { islami: 0, alternatif: 0, total: 0 };
  for (const row of participants.rows) {
    if (row.track === 'islami') summary.islami = row.total;
    if (row.track === 'alternatif') summary.alternatif = row.total;
    summary.total += row.total;
  }
  return {
    program: await programWithPhases(db, program),
    events: events.rows.map(mapEvent),
    groups: groups.rows,
    participants: summary,
  };
}

async function assertClassInUnit(
  db: Db, classId: string | null, unitId: string,
): Promise<void> {
  if (!classId) return;
  if (!isUuid(classId)) throw validation('classId tidak valid.', 'classId');
  const result = await db.query(
    'SELECT id FROM classes WHERE id = $1 AND unit_id = $2',
    [classId, unitId],
  );
  if (!result.rows[0]) {
    throw validation('Rombel tidak ditemukan di unit program ini.', 'classId');
  }
}

async function assertTeacherExists(
  db: Db, teacherId: string | null, field = 'teacherId',
): Promise<void> {
  if (!teacherId) return;
  if (!isUuid(teacherId)) throw validation(`${field} tidak valid.`, field);
  const result = await db.query('SELECT id FROM teachers WHERE id = $1', [teacherId]);
  if (!result.rows[0]) throw validation('Guru tidak ditemukan.', field);
}

function parseEventBody(
  body: Record<string, unknown>, existing?: EventRow,
) {
  const startTime = body.startTime !== undefined
    ? optTime(body.startTime, 'startTime', 'Jam mulai')
    : existing?.start_time ?? null;
  const endTime = body.endTime !== undefined
    ? optTime(body.endTime, 'endTime', 'Jam selesai')
    : existing?.end_time ?? null;
  if (startTime && endTime && endTime <= startTime) {
    throw validation('Jam selesai harus setelah jam mulai.', 'endTime');
  }
  return {
    classId: body.classId !== undefined
      ? nullableStr(body.classId) : existing?.class_id ?? null,
    kind: body.kind !== undefined
      ? enumValue(body.kind, EVENT_KINDS, 'kind', 'Jenis agenda')
      : existing?.kind ?? enumValue(body.kind, EVENT_KINDS, 'kind', 'Jenis agenda'),
    title: body.title !== undefined
      ? requiredStr(body.title, 'title', 'Judul agenda')
      : existing?.title ?? requiredStr(body.title, 'title', 'Judul agenda'),
    eventDate: body.eventDate !== undefined
      ? validDate(body.eventDate, 'eventDate', 'Tanggal agenda')
      : existing?.event_date ?? validDate(body.eventDate, 'eventDate', 'Tanggal agenda'),
    startTime,
    endTime,
    location: body.location !== undefined
      ? nullableStr(body.location) : existing?.location ?? null,
    teacherId: body.teacherId !== undefined
      ? nullableStr(body.teacherId) : existing?.teacher_id ?? null,
    speakerName: body.speakerName !== undefined
      ? nullableStr(body.speakerName) : existing?.speaker_name ?? null,
    theme: body.theme !== undefined
      ? nullableStr(body.theme) : existing?.theme ?? null,
    description: body.description !== undefined
      ? nullableStr(body.description) : existing?.description ?? null,
    audience: body.audience !== undefined
      ? enumValue(body.audience, AUDIENCES, 'audience', 'Sasaran agenda')
      : existing?.audience ?? 'semua',
  };
}

export async function createRamadhanEvent(
  db: Db, user: CurrentUser, body: Record<string, unknown>,
) {
  const programId = requiredStr(body.programId, 'programId', 'Program');
  const program = await programOrThrow(db, programId);
  const input = parseEventBody(body);
  if (isAdmin(user)) {
    await assertStaffUnitVisible(db, user, program.unit_id);
  } else if (user.role === 'teacher') {
    const teacherId = await teacherIdOf(db, user);
    if (!teacherId) throw forbidden('Akun guru belum terhubung ke data guru.');
    if (input.teacherId !== teacherId) {
      throw forbidden('Guru hanya bisa membuat agenda dengan dirinya sebagai penanggung jawab.');
    }
    if (!(await teacherInUnit(db, teacherId, program.unit_id))) {
      throw forbidden('Program ini di luar unit yang Anda ajar.');
    }
  } else {
    throw forbidden(
      isReadOnlyStaff(user)
        ? 'Peran Anda hanya bisa melihat (read-only).'
        : 'Peran Anda tidak diizinkan membuat agenda Ramadhan.',
    );
  }
  await assertClassInUnit(db, input.classId, program.unit_id);
  await assertTeacherExists(db, input.teacherId);
  const inserted = await db.query<{ id: string }>(
    `INSERT INTO ramadhan_events
       (program_id, class_id, kind, title, event_date, start_time, end_time,
        location, teacher_id, speaker_name, theme, description, audience,
        created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`,
    [
      program.id, input.classId, input.kind, input.title, input.eventDate,
      input.startTime, input.endTime, input.location, input.teacherId,
      input.speakerName, input.theme, input.description, input.audience,
      user.id,
    ],
  );
  return { event: mapEvent(await eventOrThrow(db, inserted.rows[0].id)) };
}

async function assertCanModifyEvent(
  db: Db, user: CurrentUser, event: EventRow, program: ProgramRow,
): Promise<void> {
  if (isAdmin(user)) {
    await assertStaffUnitVisible(db, user, program.unit_id);
    return;
  }
  if (user.role === 'teacher') {
    const teacherId = await teacherIdOf(db, user);
    if (teacherId && (event.teacher_id === teacherId || event.created_by === user.id)) {
      return;
    }
    throw forbidden('Agenda ini milik penanggung jawab lain.');
  }
  throw forbidden(
    isReadOnlyStaff(user)
      ? 'Peran Anda hanya bisa melihat (read-only).'
      : 'Peran Anda tidak diizinkan mengubah agenda Ramadhan.',
  );
}

export async function updateRamadhanEvent(
  db: Db, user: CurrentUser, id: string, body: Record<string, unknown>,
) {
  const event = await eventOrThrow(db, id);
  const program = await programOrThrow(db, event.program_id);
  await assertCanModifyEvent(db, user, event, program);
  const input = parseEventBody(body, event);
  if (user.role === 'teacher' && input.teacherId !== event.teacher_id
      && event.created_by !== user.id) {
    throw forbidden('Penanggung jawab agenda tidak bisa diganti oleh guru lain.');
  }
  await assertClassInUnit(db, input.classId, program.unit_id);
  await assertTeacherExists(db, input.teacherId);
  await db.query(
    `UPDATE ramadhan_events SET class_id = $2, kind = $3, title = $4,
       event_date = $5, start_time = $6, end_time = $7, location = $8,
       teacher_id = $9, speaker_name = $10, theme = $11, description = $12,
       audience = $13, updated_at = now()
     WHERE id = $1`,
    [
      id, input.classId, input.kind, input.title, input.eventDate,
      input.startTime, input.endTime, input.location, input.teacherId,
      input.speakerName, input.theme, input.description, input.audience,
    ],
  );
  return { event: mapEvent(await eventOrThrow(db, id)) };
}

export async function deleteRamadhanEvent(
  db: Db, user: CurrentUser, id: string,
) {
  const event = await eventOrThrow(db, id);
  const program = await programOrThrow(db, event.program_id);
  await assertCanModifyEvent(db, user, event, program);
  await db.query('DELETE FROM ramadhan_events WHERE id = $1', [id]);
  return { deleted: true };
}

/* ================= Roster & absensi kegiatan ================= */

interface RosterRow {
  studentId: string;
  fullName: string;
  classId: string | null;
  className: string | null;
  track: string;
  status: string | null;
  note: string | null;
}

/*
 * Roster agenda: siswa aktif rombel agenda, atau seluruh siswa aktif unit
 * bila agenda tanpa rombel. Sasaran menyaring jalur peserta; peserta yang
 * belum terdaftar dianggap jalur islami.
 */
async function eventRoster(
  db: Db, event: EventRow, program: ProgramRow,
): Promise<RosterRow[]> {
  const result = await db.query<RosterRow>(
    `SELECT s.id AS "studentId", s.full_name AS "fullName",
            c.id AS "classId", c.name AS "className",
            COALESCE(p.track, 'islami') AS track,
            a.status, a.note
     FROM students s
     LEFT JOIN class_students cs
       ON cs.student_id = s.id AND cs.status = 'active'
     LEFT JOIN classes c
       ON c.id = cs.class_id AND c.academic_year_id = $4
     LEFT JOIN ramadhan_participants p
       ON p.program_id = $1 AND p.student_id = s.id
     LEFT JOIN ramadhan_attendance a
       ON a.event_id = $2 AND a.student_id = s.id
     WHERE s.unit_id = $3 AND s.status = 'active'
       AND ($5::uuid IS NULL OR c.id = $5)
       AND ($6 = 'semua'
            OR ($6 = 'muslim' AND COALESCE(p.track, 'islami') = 'islami')
            OR ($6 = 'alternatif' AND p.track = 'alternatif'))
     ORDER BY c.name NULLS LAST, s.full_name`,
    [
      program.id, event.id, program.unit_id, program.academic_year_id,
      event.class_id, event.audience,
    ],
  );
  // Siswa bisa punya lebih dari satu baris rombel aktif lintas tahun;
  // ambil satu baris per siswa (yang rombelnya cocok tahun program).
  const seen = new Map<string, RosterRow>();
  for (const row of result.rows) {
    const existing = seen.get(row.studentId);
    if (!existing || (!existing.classId && row.classId)) {
      seen.set(row.studentId, row);
    }
  }
  return [...seen.values()].sort((a, b) =>
    (a.className ?? '').localeCompare(b.className ?? '')
    || a.fullName.localeCompare(b.fullName));
}

async function assertCanReadRoster(
  db: Db, user: CurrentUser, program: ProgramRow,
): Promise<void> {
  if (isAdmin(user) || isReadOnlyStaff(user)) {
    await assertStaffUnitVisible(db, user, program.unit_id);
    return;
  }
  if (user.role === 'teacher') {
    const teacherId = await teacherIdOf(db, user);
    if (teacherId && (await teacherInUnit(db, teacherId, program.unit_id))) return;
    throw forbidden('Program ini di luar unit yang Anda ajar.');
  }
  throw forbidden(
    'Roster absensi kegiatan hanya untuk admin, kepala/waka, dan guru unit ini. ' +
    'Siswa dan orang tua melihat agenda serta rekap dirinya/anaknya.',
  );
}

async function assertCanWriteAttendance(
  db: Db, user: CurrentUser, event: EventRow, program: ProgramRow,
): Promise<void> {
  if (isAdmin(user)) {
    await assertStaffUnitVisible(db, user, program.unit_id);
    return;
  }
  if (user.role === 'teacher') {
    const teacherId = await teacherIdOf(db, user);
    if (teacherId && event.teacher_id === teacherId) return;
    if (teacherId && event.class_id) {
      const homeroom = await homeroomClassIds(db, teacherId);
      if (homeroom.includes(event.class_id)) return;
    }
    throw forbidden(
      'Absensi agenda hanya bisa diisi admin, penanggung jawab agenda, atau wali rombel agenda.',
    );
  }
  throw forbidden(
    isReadOnlyStaff(user)
      ? 'Peran Anda hanya bisa melihat (read-only).'
      : 'Peran Anda tidak diizinkan mengisi absensi kegiatan.',
  );
}

export async function getRamadhanEventAttendance(
  db: Db, user: CurrentUser, eventId: string,
) {
  const event = await eventOrThrow(db, eventId);
  const program = await programOrThrow(db, event.program_id);
  await assertCanReadRoster(db, user, program);
  return {
    event: mapEvent(event),
    roster: await eventRoster(db, event, program),
  };
}

export async function saveRamadhanEventAttendance(
  db: Db, user: CurrentUser, eventId: string, body: Record<string, unknown>,
) {
  const event = await eventOrThrow(db, eventId);
  const program = await programOrThrow(db, event.program_id);
  await assertCanWriteAttendance(db, user, event, program);
  if (!Array.isArray(body.records)) {
    throw validation('records harus berupa array.', 'records');
  }
  const roster = await eventRoster(db, event, program);
  const rosterIds = new Set(roster.map((row) => row.studentId));
  const records = body.records.map((item, index) => {
    const record = (item ?? {}) as Record<string, unknown>;
    const studentId = requiredStr(record.studentId, `records.${index}.studentId`, 'Siswa');
    if (!rosterIds.has(studentId)) {
      throw validation(
        'Ada siswa di luar roster agenda ini (rombel/sasaran tidak cocok).',
        `records.${index}.studentId`,
      );
    }
    return {
      studentId,
      status: enumValue(record.status, ATTENDANCE_STATUSES,
        `records.${index}.status`, 'Status kehadiran'),
      note: nullableStr(record.note),
    };
  });
  await db.transaction(async (tx) => {
    for (const record of records) {
      await tx.query(
        `INSERT INTO ramadhan_attendance
           (event_id, student_id, status, note, recorded_by)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (event_id, student_id)
         DO UPDATE SET status = EXCLUDED.status, note = EXCLUDED.note,
                       recorded_by = EXCLUDED.recorded_by, updated_at = now()`,
        [event.id, record.studentId, record.status, record.note, user.id],
      );
    }
  });
  return {
    event: mapEvent(event),
    roster: await eventRoster(db, event, program),
    saved: records.length,
  };
}

/*
 * Pengingat WhatsApp agenda ke orang tua roster. Melewati antrean
 * notifikasi yang sama: sakelar jenis 'ramadhan', berhenti berlangganan
 * per orang tua, jam tenang, dan anti-duplikat per agenda+orang tua
 * (dedupe_key), sehingga memanggil ulang tidak menggandakan pesan.
 */
export async function notifyRamadhanEvent(
  db: Db, user: CurrentUser, eventId: string,
) {
  const event = await eventOrThrow(db, eventId);
  const program = await programOrThrow(db, event.program_id);
  if (isAdmin(user)) {
    await assertStaffUnitVisible(db, user, program.unit_id);
  } else if (user.role === 'teacher') {
    const teacherId = await teacherIdOf(db, user);
    if (!teacherId || event.teacher_id !== teacherId) {
      throw forbidden('Pengingat agenda hanya bisa dikirim admin atau penanggung jawab agenda.');
    }
  } else {
    throw forbidden('Peran Anda tidak diizinkan mengirim pengingat agenda.');
  }
  const roster = await eventRoster(db, event, program);
  const studentIds = roster.map((row) => row.studentId);
  if (studentIds.length === 0) return { queued: 0, skipped: 0 };
  const guardians = await db.query<{
    guardian_id: string;
    guardian_name: string;
    phone_whatsapp: string | null;
    student_id: string;
    student_name: string;
  }>(
    `SELECT g.id AS guardian_id, g.full_name AS guardian_name,
            g.phone_whatsapp, s.id AS student_id, s.full_name AS student_name
     FROM student_guardians sg
     JOIN guardians g ON g.id = sg.guardian_id
     JOIN students s ON s.id = sg.student_id
     WHERE sg.student_id = ANY($1::uuid[])
     ORDER BY g.full_name, s.full_name`,
    [studentIds],
  );
  const institution = await db.query<{ name: string }>(
    'SELECT name FROM institutions WHERE id = $1',
    [program.institution_id],
  );
  const settings = await loadSettings(db, program.institution_id);
  const template = effectiveTemplates(settings).ramadhan;
  const timeText = event.start_time
    ? ` pukul ${event.start_time.replace(':', '.')} WIB` : '';
  const locationText = event.location ? ` di ${event.location}` : '';
  const byGuardian = new Map<string, {
    name: string; phone: string | null; studentId: string; studentNames: string[];
  }>();
  for (const row of guardians.rows) {
    const group = byGuardian.get(row.guardian_id) ?? {
      name: row.guardian_name, phone: row.phone_whatsapp,
      studentId: row.student_id, studentNames: [],
    };
    if (!group.studentNames.includes(row.student_name)) {
      group.studentNames.push(row.student_name);
    }
    byGuardian.set(row.guardian_id, group);
  }
  let queued = 0;
  let skipped = 0;
  for (const [guardianId, group] of byGuardian) {
    const result = await enqueueNotification(db, {
      institutionId: program.institution_id,
      guardianId,
      studentId: group.studentId,
      phone: group.phone,
      kind: 'ramadhan',
      title: `Pengingat agenda Ramadhan: ${event.title}`,
      body: renderTemplate(template, {
        namaOrangTua: group.name,
        namaAnak: group.studentNames.join(' dan '),
        madrasah: institution.rows[0]?.name ?? 'Madrasah',
        judul: event.title,
        tanggal: `${formatTanggalId(event.event_date)}${timeText}`,
        isi: `${program.title}${locationText}.`,
      }),
      dedupeKey: `ramadhan:event:${event.id}:${guardianId}`,
      relatedType: 'ramadhan_event',
      relatedId: event.id,
      settings,
    });
    if (result.status === 'queued') queued++;
    else skipped++;
  }
  return { queued, skipped };
}

/* ================= Peserta & jalur ================= */

export async function setRamadhanParticipant(
  db: Db, user: CurrentUser, body: Record<string, unknown>,
) {
  const programId = requiredStr(body.programId, 'programId', 'Program');
  const studentId = requiredStr(body.studentId, 'studentId', 'Siswa');
  const track = enumValue(body.track, TRACKS, 'track', 'Jalur peserta');
  const program = await programOrThrow(db, programId);
  const student = await db.query<{ unit_id: string }>(
    'SELECT unit_id FROM students WHERE id = $1',
    [isUuid(studentId) ? studentId : '00000000-0000-0000-0000-000000000000'],
  );
  if (!student.rows[0] || student.rows[0].unit_id !== program.unit_id) {
    throw validation('Siswa tidak ditemukan di unit program ini.', 'studentId');
  }
  if (isAdmin(user)) {
    await assertStaffUnitVisible(db, user, program.unit_id);
  } else if (user.role === 'teacher') {
    const teacherId = await teacherIdOf(db, user);
    const classes = await activeClassesOfStudents(db, [studentId]);
    const homeroom = teacherId ? await homeroomClassIds(db, teacherId) : [];
    if (!classes.some((row) => homeroom.includes(row.class_id))) {
      throw forbidden('Jalur peserta hanya bisa diatur admin atau wali rombel siswa.');
    }
  } else {
    throw forbidden('Peran Anda tidak diizinkan mengatur jalur peserta.');
  }
  await db.query(
    `INSERT INTO ramadhan_participants (program_id, student_id, track)
     VALUES ($1, $2, $3)
     ON CONFLICT (program_id, student_id)
     DO UPDATE SET track = EXCLUDED.track, updated_at = now()`,
    [program.id, studentId, track],
  );
  return { programId: program.id, studentId, track };
}

/* ================= Kelompok tadarus ================= */

interface GroupRow {
  id: string;
  program_id: string;
  class_id: string | null;
  class_name: string | null;
  name: string;
  mentor_teacher_id: string | null;
  mentor_name: string | null;
  target_label: string | null;
  target_juz_from: number | null;
  target_juz_to: number | null;
  target_pages: number | null;
  created_by: string | null;
}

const GROUP_SELECT = `
  g.id, g.program_id, g.class_id, c.name AS class_name, g.name,
  g.mentor_teacher_id, t.full_name AS mentor_name, g.target_label,
  g.target_juz_from, g.target_juz_to, g.target_pages, g.created_by`;
const GROUP_FROM = `
  FROM ramadhan_tadarus_groups g
  LEFT JOIN classes c ON c.id = g.class_id
  LEFT JOIN teachers t ON t.id = g.mentor_teacher_id`;

function mapGroup(row: GroupRow) {
  return {
    id: row.id,
    programId: row.program_id,
    classId: row.class_id,
    className: row.class_name,
    name: row.name,
    mentorTeacherId: row.mentor_teacher_id,
    mentorName: row.mentor_name,
    targetLabel: row.target_label,
    targetJuzFrom: row.target_juz_from,
    targetJuzTo: row.target_juz_to,
    targetPages: row.target_pages,
  };
}

async function groupOrThrow(db: Db, groupId: string): Promise<GroupRow> {
  if (!isUuid(groupId)) {
    throw new ApiError(404, 'not_found', 'Kelompok tadarus tidak ditemukan.');
  }
  const result = await db.query<GroupRow>(
    `SELECT ${GROUP_SELECT} ${GROUP_FROM} WHERE g.id = $1`,
    [groupId],
  );
  if (!result.rows[0]) {
    throw new ApiError(404, 'not_found', 'Kelompok tadarus tidak ditemukan.');
  }
  return result.rows[0];
}

async function assertCanManageGroup(
  db: Db, user: CurrentUser, group: GroupRow, program: ProgramRow,
): Promise<void> {
  if (isAdmin(user)) {
    await assertStaffUnitVisible(db, user, program.unit_id);
    return;
  }
  if (user.role === 'teacher') {
    const teacherId = await teacherIdOf(db, user);
    if (teacherId && group.mentor_teacher_id === teacherId) return;
    throw forbidden('Kelompok tadarus ini dimentori guru lain.');
  }
  throw forbidden(
    isReadOnlyStaff(user)
      ? 'Peran Anda hanya bisa melihat (read-only).'
      : 'Peran Anda tidak diizinkan mengelola kelompok tadarus.',
  );
}

async function assertStudentsInUnit(
  db: Db, studentIds: string[], unitId: string,
): Promise<void> {
  if (studentIds.length === 0) return;
  if (studentIds.some((id) => !isUuid(id))) {
    throw validation('Ada studentId yang tidak valid.', 'studentIds');
  }
  const result = await db.query<{ id: string }>(
    `SELECT id FROM students
     WHERE id = ANY($1::uuid[]) AND unit_id = $2 AND status = 'active'`,
    [studentIds, unitId],
  );
  if (result.rows.length !== new Set(studentIds).size) {
    throw validation('Ada siswa yang tidak ditemukan di unit program ini.', 'studentIds');
  }
}

function parseStudentIds(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw validation('studentIds harus berupa array.', 'studentIds');
  return value.map((item) => requiredStr(item, 'studentIds', 'Siswa'));
}

async function addGroupMembers(
  db: Db, groupId: string, studentIds: string[],
): Promise<number> {
  let added = 0;
  for (const studentId of new Set(studentIds)) {
    const result = await db.query(
      `INSERT INTO ramadhan_tadarus_members (group_id, student_id)
       VALUES ($1, $2) ON CONFLICT (group_id, student_id) DO NOTHING
       RETURNING student_id`,
      [groupId, studentId],
    );
    if (result.rows[0]) added++;
  }
  return added;
}

function parseGroupBody(body: Record<string, unknown>, existing?: GroupRow) {
  const targetJuzFrom = body.targetJuzFrom !== undefined
    ? optInt(body.targetJuzFrom, 'targetJuzFrom', 'Target juz awal', { min: 1, max: 30 })
    : existing?.target_juz_from ?? null;
  const targetJuzTo = body.targetJuzTo !== undefined
    ? optInt(body.targetJuzTo, 'targetJuzTo', 'Target juz akhir', { min: 1, max: 30 })
    : existing?.target_juz_to ?? null;
  if (targetJuzFrom !== null && targetJuzTo !== null && targetJuzTo < targetJuzFrom) {
    throw validation('Target juz akhir tidak boleh sebelum target juz awal.', 'targetJuzTo');
  }
  return {
    classId: body.classId !== undefined
      ? nullableStr(body.classId) : existing?.class_id ?? null,
    name: body.name !== undefined
      ? requiredStr(body.name, 'name', 'Nama kelompok')
      : existing?.name ?? requiredStr(body.name, 'name', 'Nama kelompok'),
    mentorTeacherId: body.mentorTeacherId !== undefined
      ? nullableStr(body.mentorTeacherId) : existing?.mentor_teacher_id ?? null,
    targetLabel: body.targetLabel !== undefined
      ? nullableStr(body.targetLabel) : existing?.target_label ?? null,
    targetJuzFrom,
    targetJuzTo,
    targetPages: body.targetPages !== undefined
      ? optInt(body.targetPages, 'targetPages', 'Target halaman', { min: 1 })
      : existing?.target_pages ?? null,
  };
}

export async function createRamadhanGroup(
  db: Db, user: CurrentUser, body: Record<string, unknown>,
) {
  const programId = requiredStr(body.programId, 'programId', 'Program');
  const program = await programOrThrow(db, programId);
  const input = parseGroupBody(body);
  if (isAdmin(user)) {
    await assertStaffUnitVisible(db, user, program.unit_id);
  } else if (user.role === 'teacher') {
    const teacherId = await teacherIdOf(db, user);
    if (!teacherId) throw forbidden('Akun guru belum terhubung ke data guru.');
    if (input.mentorTeacherId !== teacherId) {
      throw forbidden('Guru hanya bisa membuat kelompok tadarus dengan dirinya sebagai mentor.');
    }
    if (!(await teacherInUnit(db, teacherId, program.unit_id))) {
      throw forbidden('Program ini di luar unit yang Anda ajar.');
    }
  } else {
    throw forbidden(
      isReadOnlyStaff(user)
        ? 'Peran Anda hanya bisa melihat (read-only).'
        : 'Peran Anda tidak diizinkan membuat kelompok tadarus.',
    );
  }
  await assertClassInUnit(db, input.classId, program.unit_id);
  await assertTeacherExists(db, input.mentorTeacherId, 'mentorTeacherId');
  const studentIds = parseStudentIds(body.studentIds);
  await assertStudentsInUnit(db, studentIds, program.unit_id);
  const group = await db.transaction(async (tx) => {
    const inserted = await tx.query<{ id: string }>(
      `INSERT INTO ramadhan_tadarus_groups
         (program_id, class_id, name, mentor_teacher_id, target_label,
          target_juz_from, target_juz_to, target_pages, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
      [
        program.id, input.classId, input.name, input.mentorTeacherId,
        input.targetLabel, input.targetJuzFrom, input.targetJuzTo,
        input.targetPages, user.id,
      ],
    );
    await addGroupMembers(tx, inserted.rows[0].id, studentIds);
    // Anggota kelompok otomatis peserta program (jalur tidak ditimpa).
    for (const studentId of new Set(studentIds)) {
      await tx.query(
        `INSERT INTO ramadhan_participants (program_id, student_id, track)
         VALUES ($1, $2, 'islami')
         ON CONFLICT (program_id, student_id) DO NOTHING`,
        [program.id, studentId],
      );
    }
    return groupOrThrow(tx, inserted.rows[0].id);
  });
  return { group: mapGroup(group) };
}

export async function updateRamadhanGroup(
  db: Db, user: CurrentUser, id: string, body: Record<string, unknown>,
) {
  const group = await groupOrThrow(db, id);
  const program = await programOrThrow(db, group.program_id);
  await assertCanManageGroup(db, user, group, program);
  const input = parseGroupBody(body, group);
  await assertClassInUnit(db, input.classId, program.unit_id);
  await assertTeacherExists(db, input.mentorTeacherId, 'mentorTeacherId');
  await db.query(
    `UPDATE ramadhan_tadarus_groups SET class_id = $2, name = $3,
       mentor_teacher_id = $4, target_label = $5, target_juz_from = $6,
       target_juz_to = $7, target_pages = $8, updated_at = now()
     WHERE id = $1`,
    [
      id, input.classId, input.name, input.mentorTeacherId, input.targetLabel,
      input.targetJuzFrom, input.targetJuzTo, input.targetPages,
    ],
  );
  return { group: mapGroup(await groupOrThrow(db, id)) };
}

export async function deleteRamadhanGroup(
  db: Db, user: CurrentUser, id: string,
) {
  const group = await groupOrThrow(db, id);
  const program = await programOrThrow(db, group.program_id);
  await assertCanManageGroup(db, user, group, program);
  await db.query('DELETE FROM ramadhan_tadarus_groups WHERE id = $1', [id]);
  return { deleted: true };
}

export async function getRamadhanGroup(
  db: Db, user: CurrentUser, id: string,
) {
  const group = await groupOrThrow(db, id);
  const program = await programOrThrow(db, group.program_id);
  if (user.role === 'student' || user.role === 'guardian') {
    const linked = await linkedStudentIds(db, user);
    const member = linked.length
      ? await db.query(
        `SELECT 1 FROM ramadhan_tadarus_members
         WHERE group_id = $1 AND student_id = ANY($2::uuid[])`,
        [id, linked],
      )
      : { rows: [] };
    if (!member.rows[0]) {
      throw forbidden(
        user.role === 'student'
          ? 'Kelompok tadarus ini bukan kelompok Anda.'
          : 'Kelompok tadarus ini bukan kelompok anak Anda.',
      );
    }
  } else {
    await assertCanReadRoster(db, user, program);
  }
  const members = await db.query(
    `SELECT s.id AS "studentId", s.full_name AS "fullName",
            c.name AS "className"
     FROM ramadhan_tadarus_members m
     JOIN students s ON s.id = m.student_id
     LEFT JOIN class_students cs
       ON cs.student_id = s.id AND cs.status = 'active'
     LEFT JOIN classes c
       ON c.id = cs.class_id AND c.academic_year_id = $2
     WHERE m.group_id = $1
     ORDER BY s.full_name`,
    [id, program.academic_year_id],
  );
  const records = await db.query(
    `SELECT r.id, r.group_id AS "groupId", r.student_id AS "studentId",
            s.full_name AS "studentName",
            to_char(r.record_date, 'YYYY-MM-DD') AS "recordDate",
            r.juz, r.page_from AS "pageFrom", r.page_to AS "pageTo",
            r.surah, r.ayat_from AS "ayatFrom", r.ayat_to AS "ayatTo",
            r.note, r.created_at AS "createdAt"
     FROM ramadhan_tadarus_records r
     LEFT JOIN students s ON s.id = r.student_id
     WHERE r.group_id = $1
     ORDER BY r.record_date DESC, r.created_at DESC`,
    [id],
  );
  // Satu baris per anggota meski rombel lama ikut terbaca.
  const seen = new Map<string, unknown>();
  for (const row of members.rows as Array<Record<string, unknown>>) {
    const existing = seen.get(row.studentId as string) as
      Record<string, unknown> | undefined;
    if (!existing || (!existing.className && row.className)) {
      seen.set(row.studentId as string, row);
    }
  }
  return {
    group: mapGroup(group),
    program: await programWithPhases(db, program),
    members: [...seen.values()],
    records: records.rows,
  };
}

export async function addRamadhanGroupMembers(
  db: Db, user: CurrentUser, id: string, body: Record<string, unknown>,
) {
  const group = await groupOrThrow(db, id);
  const program = await programOrThrow(db, group.program_id);
  await assertCanManageGroup(db, user, group, program);
  const studentIds = parseStudentIds(body.studentIds);
  if (studentIds.length === 0) {
    throw validation('studentIds wajib berisi minimal satu siswa.', 'studentIds');
  }
  await assertStudentsInUnit(db, studentIds, program.unit_id);
  const added = await db.transaction(async (tx) => {
    const count = await addGroupMembers(tx, id, studentIds);
    for (const studentId of new Set(studentIds)) {
      await tx.query(
        `INSERT INTO ramadhan_participants (program_id, student_id, track)
         VALUES ($1, $2, 'islami')
         ON CONFLICT (program_id, student_id) DO NOTHING`,
        [program.id, studentId],
      );
    }
    return count;
  });
  return { added };
}

export async function removeRamadhanGroupMember(
  db: Db, user: CurrentUser, id: string, studentId: string,
) {
  const group = await groupOrThrow(db, id);
  const program = await programOrThrow(db, group.program_id);
  await assertCanManageGroup(db, user, group, program);
  if (!isUuid(studentId)) {
    throw new ApiError(404, 'not_found', 'Anggota kelompok tidak ditemukan.');
  }
  const result = await db.query(
    `DELETE FROM ramadhan_tadarus_members
     WHERE group_id = $1 AND student_id = $2 RETURNING student_id`,
    [id, studentId],
  );
  if (!result.rows[0]) {
    throw new ApiError(404, 'not_found', 'Anggota kelompok tidak ditemukan.');
  }
  return { deleted: true };
}

export async function createRamadhanTadarusRecord(
  db: Db, user: CurrentUser, id: string, body: Record<string, unknown>,
) {
  const group = await groupOrThrow(db, id);
  const program = await programOrThrow(db, group.program_id);
  await assertCanManageGroup(db, user, group, program);
  const studentId = nullableStr(body.studentId);
  if (studentId) {
    if (!isUuid(studentId)) throw validation('studentId tidak valid.', 'studentId');
    const member = await db.query(
      `SELECT 1 FROM ramadhan_tadarus_members
       WHERE group_id = $1 AND student_id = $2`,
      [id, studentId],
    );
    if (!member.rows[0]) {
      throw validation('Siswa bukan anggota kelompok tadarus ini.', 'studentId');
    }
  }
  const pageFrom = optInt(body.pageFrom, 'pageFrom', 'Halaman awal', { min: 1 });
  const pageTo = optInt(body.pageTo, 'pageTo', 'Halaman akhir', { min: 1 });
  if (pageFrom !== null && pageTo !== null && pageTo < pageFrom) {
    throw validation('Halaman akhir tidak boleh sebelum halaman awal.', 'pageTo');
  }
  const ayatFrom = optInt(body.ayatFrom, 'ayatFrom', 'Ayat awal', { min: 1 });
  const ayatTo = optInt(body.ayatTo, 'ayatTo', 'Ayat akhir', { min: 1 });
  if (ayatFrom !== null && ayatTo !== null && ayatTo < ayatFrom) {
    throw validation('Ayat akhir tidak boleh sebelum ayat awal.', 'ayatTo');
  }
  const inserted = await db.query<{ id: string }>(
    `INSERT INTO ramadhan_tadarus_records
       (group_id, student_id, record_date, juz, page_from, page_to, surah,
        ayat_from, ayat_to, note, recorded_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
    [
      id, studentId,
      validDate(body.recordDate, 'recordDate', 'Tanggal capaian'),
      optInt(body.juz, 'juz', 'Juz', { min: 1, max: 30 }),
      pageFrom, pageTo, nullableStr(body.surah), ayatFrom, ayatTo,
      nullableStr(body.note), user.id,
    ],
  );
  const record = await db.query(
    `SELECT r.id, r.group_id AS "groupId", r.student_id AS "studentId",
            s.full_name AS "studentName",
            to_char(r.record_date, 'YYYY-MM-DD') AS "recordDate",
            r.juz, r.page_from AS "pageFrom", r.page_to AS "pageTo",
            r.surah, r.ayat_from AS "ayatFrom", r.ayat_to AS "ayatTo",
            r.note, r.created_at AS "createdAt"
     FROM ramadhan_tadarus_records r
     LEFT JOIN students s ON s.id = r.student_id
     WHERE r.id = $1`,
    [inserted.rows[0].id],
  );
  return { record: record.rows[0] };
}

/* ================= Jurnal mutaba'ah ================= */

interface StudentInfo {
  id: string;
  fullName: string;
  unitId: string;
  unitLevel: string;
  classId: string | null;
  className: string | null;
  track: string;
}

async function studentInfo(
  db: Db, program: ProgramRow, studentId: string,
): Promise<StudentInfo> {
  if (!isUuid(studentId)) {
    throw new ApiError(404, 'not_found', 'Siswa tidak ditemukan.');
  }
  const result = await db.query<{
    id: string; full_name: string; unit_id: string; unit_level: string;
    class_id: string | null; class_name: string | null; track: string;
  }>(
    `SELECT s.id, s.full_name, s.unit_id, u.level AS unit_level,
            c.id AS class_id, c.name AS class_name,
            COALESCE(p.track, 'islami') AS track
     FROM students s
     JOIN units u ON u.id = s.unit_id
     LEFT JOIN class_students cs
       ON cs.student_id = s.id AND cs.status = 'active'
     LEFT JOIN classes c
       ON c.id = cs.class_id AND c.academic_year_id = $2
     LEFT JOIN ramadhan_participants p
       ON p.program_id = $3 AND p.student_id = s.id
     WHERE s.id = $1
     ORDER BY c.id NULLS LAST LIMIT 1`,
    [studentId, program.academic_year_id, program.id],
  );
  const row = result.rows[0];
  if (!row) throw new ApiError(404, 'not_found', 'Siswa tidak ditemukan.');
  return {
    id: row.id, fullName: row.full_name, unitId: row.unit_id,
    unitLevel: row.unit_level, classId: row.class_id,
    className: row.class_name, track: row.track,
  };
}

/** Guru wali rombel siswa ini, atau mentor tadarus siswa di program ini. */
async function teacherGuidesStudent(
  db: Db, teacherId: string, programId: string, studentId: string,
): Promise<boolean> {
  const result = await db.query(
    `SELECT 1 FROM classes c
       JOIN class_students cs ON cs.class_id = c.id AND cs.status = 'active'
      WHERE c.homeroom_teacher_id = $1 AND cs.student_id = $3
     UNION
     SELECT 1 FROM ramadhan_tadarus_groups g
       JOIN ramadhan_tadarus_members m ON m.group_id = g.id
      WHERE g.mentor_teacher_id = $1 AND g.program_id = $2
        AND m.student_id = $3`,
    [teacherId, programId, studentId],
  );
  return result.rows.length > 0;
}

/*
 * Guard privasi jurnal (ketat): siswa dirinya; orang tua anaknya; guru
 * wali rombel siswa atau mentor tadarusnya di program ini; admin/kepala/
 * waka unit program. Bendahara dan semua pihak lain ditolak.
 */
async function assertCanAccessJournal(
  db: Db, user: CurrentUser, program: ProgramRow, student: StudentInfo,
): Promise<void> {
  if (student.unitId !== program.unit_id) {
    throw forbidden('Siswa ini bukan peserta unit program Ramadhan tersebut.');
  }
  if (isAdmin(user) || isReadOnlyStaff(user)) {
    await assertStaffUnitVisible(db, user, program.unit_id);
    return;
  }
  if (user.role === 'student') {
    if ((await studentIdOf(db, user)) === student.id) return;
    throw forbidden('Jurnal Ramadhan siswa lain tidak bisa Anda lihat.');
  }
  if (user.role === 'guardian') {
    if ((await guardianStudentIds(db, user)).includes(student.id)) return;
    throw forbidden('Jurnal Ramadhan anak orang lain tidak bisa Anda lihat.');
  }
  if (user.role === 'teacher') {
    const teacherId = await teacherIdOf(db, user);
    if (teacherId
        && (await teacherGuidesStudent(db, teacherId, program.id, student.id))) {
      return;
    }
    throw forbidden(
      'Jurnal siswa hanya bisa dilihat wali rombelnya atau mentor tadarusnya.',
    );
  }
  throw forbidden('Bendahara tidak memiliki akses jurnal Ramadhan.');
}

const JOURNAL_SELECT = `
  j.id, j.program_id AS "programId", j.student_id AS "studentId",
  to_char(j.journal_date, 'YYYY-MM-DD') AS "journalDate", j.track,
  j.fasting, j.prayers, j.tarawih, j.tarawih_rakaat AS "tarawihRakaat",
  j.kultum_theme AS "kultumTheme", j.kultum_summary AS "kultumSummary",
  j.mosque_name AS "mosqueName", j.speaker_name AS "speakerName",
  j.tadarus_surah AS "tadarusSurah", j.tadarus_ayat AS "tadarusAyat",
  j.sedekah, j.help_parents AS "helpParents", j.kebaikan, j.refleksi,
  j.filled_by_role AS "filledByRole", j.client_id AS "clientId",
  j.created_at AS "createdAt", j.updated_at AS "updatedAt"`;

export async function getRamadhanJournal(
  db: Db, user: CurrentUser, url: URL,
) {
  const programId = requiredStr(url.searchParams.get('programId'), 'programId', 'Program');
  const studentId = requiredStr(url.searchParams.get('studentId'), 'studentId', 'Siswa');
  const program = await programOrThrow(db, programId);
  const student = await studentInfo(db, program, studentId);
  await assertCanAccessJournal(db, user, program, student);
  const from = str(url.searchParams.get('from'))
    ? validDate(url.searchParams.get('from'), 'from', 'Tanggal awal')
    : program.start_date;
  const to = str(url.searchParams.get('to'))
    ? validDate(url.searchParams.get('to'), 'to', 'Tanggal akhir')
    : program.end_date;
  const entries = await db.query(
    `SELECT ${JOURNAL_SELECT} FROM ramadhan_journals j
     WHERE j.program_id = $1 AND j.student_id = $2
       AND j.journal_date BETWEEN $3 AND $4
     ORDER BY j.journal_date`,
    [program.id, student.id, from, to],
  );
  const verifications = await db.query(
    `SELECT id, program_id AS "programId", student_id AS "studentId",
            to_char(week_start, 'YYYY-MM-DD') AS "weekStart",
            verified_by AS "verifiedBy", verified_at AS "verifiedAt", note
     FROM ramadhan_journal_verifications
     WHERE program_id = $1 AND student_id = $2
     ORDER BY week_start`,
    [program.id, student.id],
  );
  return {
    program: await programWithPhases(db, program),
    student: {
      id: student.id, fullName: student.fullName,
      classId: student.classId, className: student.className,
      unitLevel: student.unitLevel, track: student.track,
    },
    entries: entries.rows,
    verifications: verifications.rows,
  };
}

function parsePrayers(value: unknown): Record<string, string> {
  if (value === undefined || value === null) return {};
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw validation('prayers harus berupa objek {subuh: "jamaah", ...}.', 'prayers');
  }
  const result: Record<string, string> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (!PRAYER_KEYS.includes(key)) {
      throw validation(`Kunci shalat tidak dikenal: ${key}.`, 'prayers');
    }
    if (item === null || item === '') continue;
    result[key] = enumValue(item, PRAYER_VALUES, `prayers.${key}`, 'Status shalat');
  }
  return result;
}

export async function saveRamadhanJournal(
  db: Db, user: CurrentUser, body: Record<string, unknown>,
) {
  const programId = requiredStr(body.programId, 'programId', 'Program');
  const studentId = requiredStr(body.studentId, 'studentId', 'Siswa');
  const program = await programOrThrow(db, programId);
  const student = await studentInfo(db, program, studentId);
  if (isReadOnlyStaff(user)) {
    throw forbidden('Peran Anda hanya bisa melihat (read-only).');
  }
  await assertCanAccessJournal(db, user, program, student);
  const journalDate = validDate(body.journalDate, 'journalDate', 'Tanggal jurnal');
  if (journalDate < program.start_date || journalDate > program.end_date) {
    throw validation(
      `Tanggal jurnal harus di dalam rentang program (${program.start_date} s.d. ${program.end_date}).`,
      'journalDate',
    );
  }
  const filledByRole = isAdmin(user) ? 'admin' : user.role;
  // Jalur mengikuti data peserta, bukan kiriman klien, agar konsisten
  // dengan roster/rekap. Field ibadah boleh kosong untuk jalur alternatif;
  // 'berhalangan' tidak pernah mewajibkan catatan/alasan.
  const values = [
    program.id, student.id, journalDate, student.track,
    optEnum(body.fasting, FASTING_VALUES, 'fasting', 'Status puasa'),
    JSON.stringify(parsePrayers(body.prayers)),
    optEnum(body.tarawih, PRAYER_VALUES, 'tarawih', 'Status tarawih'),
    optInt(body.tarawihRakaat, 'tarawihRakaat', 'Rakaat tarawih', { min: 0, max: 40 }),
    nullableStr(body.kultumTheme), nullableStr(body.kultumSummary),
    nullableStr(body.mosqueName), nullableStr(body.speakerName),
    nullableStr(body.tadarusSurah), nullableStr(body.tadarusAyat),
    optBool(body.sedekah, 'sedekah', 'Sedekah'),
    optBool(body.helpParents, 'helpParents', 'Membantu orang tua'),
    nullableStr(body.kebaikan), nullableStr(body.refleksi),
    user.id, filledByRole, nullableStr(body.clientId),
  ];
  const saved = await db.query<{ id: string }>(
    `INSERT INTO ramadhan_journals
       (program_id, student_id, journal_date, track, fasting, prayers,
        tarawih, tarawih_rakaat, kultum_theme, kultum_summary, mosque_name,
        speaker_name, tadarus_surah, tadarus_ayat, sedekah, help_parents,
        kebaikan, refleksi, filled_by, filled_by_role, client_id)
     VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,
             $17,$18,$19,$20,$21)
     ON CONFLICT (program_id, student_id, journal_date)
     DO UPDATE SET track = EXCLUDED.track, fasting = EXCLUDED.fasting,
       prayers = EXCLUDED.prayers, tarawih = EXCLUDED.tarawih,
       tarawih_rakaat = EXCLUDED.tarawih_rakaat,
       kultum_theme = EXCLUDED.kultum_theme,
       kultum_summary = EXCLUDED.kultum_summary,
       mosque_name = EXCLUDED.mosque_name,
       speaker_name = EXCLUDED.speaker_name,
       tadarus_surah = EXCLUDED.tadarus_surah,
       tadarus_ayat = EXCLUDED.tadarus_ayat, sedekah = EXCLUDED.sedekah,
       help_parents = EXCLUDED.help_parents, kebaikan = EXCLUDED.kebaikan,
       refleksi = EXCLUDED.refleksi, filled_by = EXCLUDED.filled_by,
       filled_by_role = EXCLUDED.filled_by_role,
       client_id = EXCLUDED.client_id, updated_at = now()
     RETURNING id`,
    values,
  );
  // Mengisi jurnal otomatis mendaftarkan peserta (jalur tidak ditimpa).
  await db.query(
    `INSERT INTO ramadhan_participants (program_id, student_id, track)
     VALUES ($1, $2, $3) ON CONFLICT (program_id, student_id) DO NOTHING`,
    [program.id, student.id, student.track],
  );
  const entry = await db.query(
    `SELECT ${JOURNAL_SELECT} FROM ramadhan_journals j WHERE j.id = $1`,
    [saved.rows[0].id],
  );
  return { entry: entry.rows[0] };
}

export async function getRamadhanJournalClass(
  db: Db, user: CurrentUser, url: URL,
) {
  const programId = requiredStr(url.searchParams.get('programId'), 'programId', 'Program');
  const classId = requiredStr(url.searchParams.get('classId'), 'classId', 'Rombel');
  const program = await programOrThrow(db, programId);
  if (!isUuid(classId)) throw validation('classId tidak valid.', 'classId');
  const classRow = await db.query<{ name: string; homeroom_teacher_id: string | null }>(
    'SELECT name, homeroom_teacher_id FROM classes WHERE id = $1 AND unit_id = $2',
    [classId, program.unit_id],
  );
  if (!classRow.rows[0]) {
    throw validation('Rombel tidak ditemukan di unit program ini.', 'classId');
  }
  if (isAdmin(user) || isReadOnlyStaff(user)) {
    await assertStaffUnitVisible(db, user, program.unit_id);
  } else if (user.role === 'teacher') {
    const teacherId = await teacherIdOf(db, user);
    let allowed = Boolean(
      teacherId && classRow.rows[0].homeroom_teacher_id === teacherId,
    );
    if (!allowed && teacherId) {
      const mentor = await db.query(
        `SELECT 1 FROM ramadhan_tadarus_groups g
           JOIN ramadhan_tadarus_members m ON m.group_id = g.id
           JOIN class_students cs
             ON cs.student_id = m.student_id AND cs.status = 'active'
          WHERE g.mentor_teacher_id = $1 AND g.program_id = $2
            AND cs.class_id = $3 LIMIT 1`,
        [teacherId, program.id, classId],
      );
      allowed = mentor.rows.length > 0;
    }
    if (!allowed) {
      throw forbidden(
        'Jurnal rombel hanya bisa dilihat wali rombelnya atau mentor tadarus anggotanya.',
      );
    }
  } else {
    throw forbidden('Jurnal satu rombel hanya untuk admin, kepala/waka, dan guru wali/mentor.');
  }
  const date = str(url.searchParams.get('date'))
    ? validDate(url.searchParams.get('date'), 'date', 'Tanggal')
    : program.start_date;
  // Awal pekan (Senin) dari tanggal yang diminta, untuk status verifikasi.
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  const weekStart = addDays(date, day === 0 ? -6 : 1 - day);
  const students = await db.query<{
    studentId: string; fullName: string; track: string;
    entry: Record<string, unknown> | null; verifiedThisWeek: boolean;
  }>(
    `SELECT s.id AS "studentId", s.full_name AS "fullName",
            COALESCE(p.track, 'islami') AS track,
            CASE WHEN j.id IS NULL THEN NULL ELSE jsonb_build_object(
              'id', j.id, 'journalDate', to_char(j.journal_date, 'YYYY-MM-DD'),
              'track', j.track, 'fasting', j.fasting, 'prayers', j.prayers,
              'tarawih', j.tarawih, 'tarawihRakaat', j.tarawih_rakaat,
              'kultumTheme', j.kultum_theme, 'kultumSummary', j.kultum_summary,
              'mosqueName', j.mosque_name, 'speakerName', j.speaker_name,
              'tadarusSurah', j.tadarus_surah, 'tadarusAyat', j.tadarus_ayat,
              'sedekah', j.sedekah, 'helpParents', j.help_parents,
              'kebaikan', j.kebaikan, 'refleksi', j.refleksi,
              'filledByRole', j.filled_by_role
            ) END AS entry,
            EXISTS (SELECT 1 FROM ramadhan_journal_verifications v
                     WHERE v.program_id = $1 AND v.student_id = s.id
                       AND v.week_start = $4) AS "verifiedThisWeek"
     FROM class_students cs
     JOIN students s ON s.id = cs.student_id AND s.status = 'active'
     LEFT JOIN ramadhan_participants p
       ON p.program_id = $1 AND p.student_id = s.id
     LEFT JOIN ramadhan_journals j
       ON j.program_id = $1 AND j.student_id = s.id AND j.journal_date = $3
     WHERE cs.class_id = $2 AND cs.status = 'active'
     ORDER BY s.full_name`,
    [program.id, classId, date, weekStart],
  );
  return {
    program: await programWithPhases(db, program),
    classId,
    className: classRow.rows[0].name,
    date,
    weekStart,
    students: students.rows,
  };
}

export async function verifyRamadhanJournal(
  db: Db, user: CurrentUser, body: Record<string, unknown>,
) {
  const programId = requiredStr(body.programId, 'programId', 'Program');
  const studentId = requiredStr(body.studentId, 'studentId', 'Siswa');
  const weekStart = validDate(body.weekStart, 'weekStart', 'Awal pekan');
  const program = await programOrThrow(db, programId);
  const student = await studentInfo(db, program, studentId);
  if (student.unitId !== program.unit_id) {
    throw forbidden('Siswa ini bukan peserta unit program Ramadhan tersebut.');
  }
  if (program.verification_mode === 'none' && !isAdmin(user)) {
    throw validation(
      'Program ini tidak memakai verifikasi jurnal pekanan (mode none).',
      'verificationMode',
    );
  }
  if (isAdmin(user)) {
    await assertStaffUnitVisible(db, user, program.unit_id);
  } else if (user.role === 'guardian') {
    if (!(await guardianStudentIds(db, user)).includes(student.id)) {
      throw forbidden('Verifikasi jurnal hanya bisa dilakukan orang tua anak itu sendiri.');
    }
  } else if (user.role === 'teacher' && program.verification_mode === 'teacher') {
    const teacherId = await teacherIdOf(db, user);
    if (!teacherId
        || !(await teacherGuidesStudent(db, teacherId, program.id, student.id))) {
      throw forbidden('Verifikasi jurnal hanya bisa dilakukan wali rombel atau mentor siswa itu.');
    }
  } else {
    throw forbidden(
      program.verification_mode === 'teacher'
        ? 'Verifikasi jurnal program ini dilakukan guru wali/mentor atau admin.'
        : 'Verifikasi jurnal program ini dilakukan orang tua anak itu atau admin.',
    );
  }
  const saved = await db.query(
    `INSERT INTO ramadhan_journal_verifications
       (program_id, student_id, week_start, verified_by, note)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (program_id, student_id, week_start)
     DO UPDATE SET verified_by = EXCLUDED.verified_by,
                   verified_at = now(), note = EXCLUDED.note, updated_at = now()
     RETURNING id, program_id AS "programId", student_id AS "studentId",
               to_char(week_start, 'YYYY-MM-DD') AS "weekStart",
               verified_by AS "verifiedBy", verified_at AS "verifiedAt", note`,
    [program.id, student.id, weekStart, user.id, nullableStr(body.note)],
  );
  return { verification: saved.rows[0] };
}

/* ================= Rekap (deskriptif, tanpa peringkat) ================= */

interface RecapRow {
  studentId: string;
  fullName: string;
  classId: string | null;
  className: string | null;
  track: string;
  eventsTotal: number;
  hadir: number;
  izin: number;
  sakit: number;
  alpa: number;
  berhalangan: number;
  journalDays: number;
  journalFilled: number;
  puasaPenuh: number;
  puasaSetengah: number;
  berhalanganPuasa: number;
  tarawihCount: number;
  tadarusEntries: number;
  verifiedWeeks: number;
}

async function recapRows(
  db: Db, user: CurrentUser, program: ProgramRow, classId: string | null,
): Promise<RecapRow[]> {
  // Tentukan siswa yang masuk cakupan peminta.
  let studentFilter: string[] | null = null; // null = semua siswa aktif unit
  let classFilter: string | null = classId;
  if (isAdmin(user) || isReadOnlyStaff(user)) {
    await assertStaffUnitVisible(db, user, program.unit_id);
    if (classId) await assertClassInUnit(db, classId, program.unit_id);
  } else if (user.role === 'student' || user.role === 'guardian') {
    studentFilter = await linkedStudentIds(db, user);
    classFilter = null; // classId diabaikan; hanya baris dirinya/anaknya
    if (studentFilter.length === 0) return [];
  } else if (user.role === 'teacher') {
    const teacherId = await teacherIdOf(db, user);
    if (!teacherId) throw forbidden('Akun guru belum terhubung ke data guru.');
    const homeroom = await homeroomClassIds(db, teacherId);
    const mentored = await db.query<{ student_id: string; class_id: string | null }>(
      `SELECT DISTINCT m.student_id, g.class_id
       FROM ramadhan_tadarus_groups g
       JOIN ramadhan_tadarus_members m ON m.group_id = g.id
       WHERE g.mentor_teacher_id = $1 AND g.program_id = $2`,
      [teacherId, program.id],
    );
    const mentorStudentIds = mentored.rows.map((row) => row.student_id);
    const mentorClassIds = mentored.rows
      .map((row) => row.class_id).filter((id): id is string => Boolean(id));
    const allowedClasses = new Set([...homeroom, ...mentorClassIds]);
    if (classId) {
      const memberClasses = await activeClassesOfStudents(db, mentorStudentIds);
      const classHasMentored = memberClasses.some((row) => row.class_id === classId);
      if (!allowedClasses.has(classId) && !classHasMentored) {
        throw forbidden(
          'Rekap hanya bisa dilihat untuk rombel perwalian Anda atau rombel kelompok tadarus Anda.',
        );
      }
      if (!allowedClasses.has(classId)) {
        // Rombel berisi anggota mentor saja: batasi ke anggota itu.
        studentFilter = mentorStudentIds;
      }
    } else {
      if (allowedClasses.size === 0 && mentorStudentIds.length === 0) {
        throw forbidden(
          'Anda belum menjadi wali rombel atau mentor tadarus pada program ini.',
        );
      }
      const classStudents = allowedClasses.size
        ? await db.query<{ student_id: string }>(
          `SELECT DISTINCT student_id FROM class_students
           WHERE class_id = ANY($1::uuid[]) AND status = 'active'`,
          [[...allowedClasses]],
        )
        : { rows: [] as Array<{ student_id: string }> };
      studentFilter = [
        ...new Set([
          ...mentorStudentIds,
          ...classStudents.rows.map((row) => row.student_id),
        ]),
      ];
      if (studentFilter.length === 0) return [];
    }
  } else {
    throw forbidden('Bendahara tidak memiliki akses rekap Ramadhan.');
  }

  const students = await db.query<{
    id: string; full_name: string; class_id: string | null;
    class_name: string | null; track: string;
  }>(
    `SELECT s.id, s.full_name, c.id AS class_id, c.name AS class_name,
            COALESCE(p.track, 'islami') AS track
     FROM students s
     LEFT JOIN class_students cs
       ON cs.student_id = s.id AND cs.status = 'active'
     LEFT JOIN classes c
       ON c.id = cs.class_id AND c.academic_year_id = $2
     LEFT JOIN ramadhan_participants p
       ON p.program_id = $3 AND p.student_id = s.id
     WHERE s.unit_id = $1 AND s.status = 'active'
       AND ($4::uuid[] IS NULL OR s.id = ANY($4::uuid[]))
       AND ($5::uuid IS NULL OR c.id = $5)
     ORDER BY c.name NULLS LAST, s.full_name`,
    [
      program.unit_id, program.academic_year_id, program.id,
      studentFilter, classFilter,
    ],
  );
  const seen = new Map<string, (typeof students.rows)[number]>();
  for (const row of students.rows) {
    const existing = seen.get(row.id);
    if (!existing || (!existing.class_id && row.class_id)) seen.set(row.id, row);
  }
  const population = [...seen.values()].sort((a, b) =>
    (a.class_name ?? '').localeCompare(b.class_name ?? '')
    || a.full_name.localeCompare(b.full_name));
  if (population.length === 0) return [];
  const ids = population.map((row) => row.id);

  const events = await db.query<{
    id: string; class_id: string | null; audience: string;
  }>(
    'SELECT id, class_id, audience FROM ramadhan_events WHERE program_id = $1',
    [program.id],
  );
  const attendance = await db.query<{
    student_id: string; status: string; total: number;
  }>(
    `SELECT a.student_id, a.status, count(*)::int AS total
     FROM ramadhan_attendance a
     JOIN ramadhan_events e ON e.id = a.event_id
     WHERE e.program_id = $1 AND a.student_id = ANY($2::uuid[])
     GROUP BY a.student_id, a.status`,
    [program.id, ids],
  );
  const journals = await db.query<{
    student_id: string; filled: number; penuh: number; setengah: number;
    berhalangan: number; tarawih: number;
  }>(
    `SELECT student_id, count(*)::int AS filled,
            count(*) FILTER (WHERE fasting = 'penuh')::int AS penuh,
            count(*) FILTER (WHERE fasting = 'setengah')::int AS setengah,
            count(*) FILTER (WHERE fasting = 'berhalangan')::int AS berhalangan,
            count(*) FILTER (WHERE tarawih IN ('jamaah', 'sendiri'))::int AS tarawih
     FROM ramadhan_journals
     WHERE program_id = $1 AND student_id = ANY($2::uuid[])
     GROUP BY student_id`,
    [program.id, ids],
  );
  const tadarus = await db.query<{ student_id: string; total: number }>(
    `SELECT m.student_id, count(r.id)::int AS total
     FROM ramadhan_tadarus_members m
     JOIN ramadhan_tadarus_groups g ON g.id = m.group_id
     JOIN ramadhan_tadarus_records r
       ON r.group_id = g.id
      AND (r.student_id = m.student_id OR r.student_id IS NULL)
     WHERE g.program_id = $1 AND m.student_id = ANY($2::uuid[])
     GROUP BY m.student_id`,
    [program.id, ids],
  );
  const verifications = await db.query<{ student_id: string; total: number }>(
    `SELECT student_id, count(*)::int AS total
     FROM ramadhan_journal_verifications
     WHERE program_id = $1 AND student_id = ANY($2::uuid[])
     GROUP BY student_id`,
    [program.id, ids],
  );
  const journalDays = daysBetween(program.start_date, program.end_date) + 1;
  const byStudent = <T extends { student_id: string }>(rows: T[]) =>
    new Map(rows.map((row) => [row.student_id, row]));
  const journalMap = byStudent(journals.rows);
  const tadarusMap = byStudent(tadarus.rows);
  const verificationMap = byStudent(verifications.rows);
  const attendanceMap = new Map<string, Record<string, number>>();
  for (const row of attendance.rows) {
    const entry = attendanceMap.get(row.student_id) ?? {};
    entry[row.status] = row.total;
    attendanceMap.set(row.student_id, entry);
  }

  // Urut rombel lalu nama — tidak ada peringkat/skor ibadah anak, dan
  // 'berhalangan' hanya dicatat apa adanya tanpa mengurangi apa pun.
  return population.map((student) => {
    const eventsTotal = events.rows.filter((event) =>
      (!event.class_id || event.class_id === student.class_id)
      && (event.audience === 'semua'
        || (event.audience === 'muslim' && student.track === 'islami')
        || (event.audience === 'alternatif' && student.track === 'alternatif')),
    ).length;
    const att = attendanceMap.get(student.id) ?? {};
    const journal = journalMap.get(student.id);
    return {
      studentId: student.id,
      fullName: student.full_name,
      classId: student.class_id,
      className: student.class_name,
      track: student.track,
      eventsTotal,
      hadir: att.hadir ?? 0,
      izin: att.izin ?? 0,
      sakit: att.sakit ?? 0,
      alpa: att.alpa ?? 0,
      berhalangan: att.berhalangan ?? 0,
      journalDays,
      journalFilled: journal?.filled ?? 0,
      puasaPenuh: journal?.penuh ?? 0,
      puasaSetengah: journal?.setengah ?? 0,
      berhalanganPuasa: journal?.berhalangan ?? 0,
      tarawihCount: journal?.tarawih ?? 0,
      tadarusEntries: tadarusMap.get(student.id)?.total ?? 0,
      verifiedWeeks: verificationMap.get(student.id)?.total ?? 0,
    };
  });
}

function recapTotals(rows: RecapRow[]) {
  const sum = (pick: (row: RecapRow) => number) =>
    rows.reduce((total, row) => total + pick(row), 0);
  return {
    students: rows.length,
    eventsTotal: sum((row) => row.eventsTotal),
    hadir: sum((row) => row.hadir),
    izin: sum((row) => row.izin),
    sakit: sum((row) => row.sakit),
    alpa: sum((row) => row.alpa),
    berhalangan: sum((row) => row.berhalangan),
    journalFilled: sum((row) => row.journalFilled),
    puasaPenuh: sum((row) => row.puasaPenuh),
    puasaSetengah: sum((row) => row.puasaSetengah),
    berhalanganPuasa: sum((row) => row.berhalanganPuasa),
    tarawihCount: sum((row) => row.tarawihCount),
    tadarusEntries: sum((row) => row.tadarusEntries),
    verifiedWeeks: sum((row) => row.verifiedWeeks),
  };
}

async function recapContext(db: Db, user: CurrentUser, url: URL) {
  const programId = requiredStr(url.searchParams.get('programId'), 'programId', 'Program');
  const program = await programOrThrow(db, programId);
  const classId = str(url.searchParams.get('classId')) || null;
  if (classId && !isUuid(classId)) throw validation('classId tidak valid.', 'classId');
  const rows = await recapRows(db, user, program, classId);
  return { program, rows };
}

export async function getRamadhanRecap(db: Db, user: CurrentUser, url: URL) {
  const { program, rows } = await recapContext(db, user, url);
  return {
    program: await programWithPhases(db, program),
    rows,
    totals: recapTotals(rows),
  };
}

function exportFormat(url: URL): string {
  const format = (url.searchParams.get('format') ?? 'csv').toLowerCase();
  if (!['csv', 'xlsx'].includes(format)) {
    throw validation('Format ekspor harus csv atau xlsx.', 'format');
  }
  return format;
}

async function fileResult(
  format: string, sheetName: string, filenameBase: string,
  headers: string[], rows: unknown[][],
) {
  if (format === 'xlsx') {
    return {
      buffer: await writeExcel(sheetName, headers, rows),
      contentType:
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      filename: `${filenameBase}.xlsx`,
    };
  }
  return {
    buffer: Buffer.from(toCsv(headers, rows), 'utf8'),
    contentType: 'text/csv; charset=utf-8',
    filename: `${filenameBase}.csv`,
  };
}

export async function exportRamadhanRecap(
  db: Db, user: CurrentUser, url: URL,
) {
  const format = exportFormat(url);
  const { program, rows } = await recapContext(db, user, url);
  const headers = [
    'nama', 'rombel', 'jalur', 'total_agenda', 'hadir', 'izin', 'sakit',
    'alpa', 'berhalangan', 'hari_jurnal', 'jurnal_terisi', 'puasa_penuh',
    'puasa_setengah', 'berhalangan_puasa', 'tarawih', 'capaian_tadarus',
    'pekan_terverifikasi',
  ];
  return fileResult(
    format, 'Rekap Ramadhan',
    `rekap-ramadhan-${program.hijri_year}-${program.unit_level.toLowerCase()}`,
    headers,
    rows.map((row) => [
      row.fullName, row.className ?? '', row.track, row.eventsTotal,
      row.hadir, row.izin, row.sakit, row.alpa, row.berhalangan,
      row.journalDays, row.journalFilled, row.puasaPenuh, row.puasaSetengah,
      row.berhalanganPuasa, row.tarawihCount, row.tadarusEntries,
      row.verifiedWeeks,
    ]),
  );
}

export async function exportRamadhanAttendance(
  db: Db, user: CurrentUser, url: URL,
) {
  const format = exportFormat(url);
  const programId = requiredStr(url.searchParams.get('programId'), 'programId', 'Program');
  const program = await programOrThrow(db, programId);
  let eventFilter: string[] | null = null;
  if (isAdmin(user) || isReadOnlyStaff(user)) {
    await assertStaffUnitVisible(db, user, program.unit_id);
  } else if (user.role === 'teacher') {
    const teacherId = await teacherIdOf(db, user);
    if (!teacherId) throw forbidden('Akun guru belum terhubung ke data guru.');
    const homeroom = await homeroomClassIds(db, teacherId);
    const events = await db.query<{ id: string }>(
      `SELECT id FROM ramadhan_events
       WHERE program_id = $1
         AND (teacher_id = $2 OR class_id = ANY($3::uuid[]))`,
      [program.id, teacherId, homeroom],
    );
    if (events.rows.length === 0) {
      throw forbidden(
        'Ekspor absensi hanya untuk admin, kepala/waka, penanggung jawab agenda, atau wali rombel agenda.',
      );
    }
    eventFilter = events.rows.map((row) => row.id);
  } else {
    throw forbidden('Ekspor absensi kegiatan tidak tersedia untuk peran Anda.');
  }
  const events = await db.query<EventRow>(
    `SELECT ${EVENT_SELECT} ${EVENT_FROM}
     WHERE e.program_id = $1
       AND ($2::uuid[] IS NULL OR e.id = ANY($2::uuid[]))
     ORDER BY e.event_date, e.start_time NULLS LAST, e.title`,
    [program.id, eventFilter],
  );
  const rows: unknown[][] = [];
  for (const event of events.rows) {
    const roster = await eventRoster(db, event, program);
    for (const student of roster) {
      rows.push([
        event.event_date, event.title, event.kind,
        event.class_name ?? 'Seluruh unit', student.fullName,
        student.className ?? '', student.track, student.status ?? '',
        student.note ?? '',
      ]);
    }
  }
  return fileResult(
    format, 'Absensi Ramadhan',
    `absensi-ramadhan-${program.hijri_year}-${program.unit_level.toLowerCase()}`,
    [
      'tanggal', 'agenda', 'jenis', 'rombel_agenda', 'nama', 'rombel',
      'jalur', 'status', 'catatan',
    ],
    rows,
  );
}

/*
 * Data sertifikat/piagam program untuk satu siswa. Guard sama ketatnya
 * dengan membaca jurnal siswa itu; isinya rekap deskriptif dirinya,
 * bukan peringkat.
 */
export async function getRamadhanCertificate(
  db: Db, user: CurrentUser, url: URL,
) {
  const programId = requiredStr(url.searchParams.get('programId'), 'programId', 'Program');
  const studentId = requiredStr(url.searchParams.get('studentId'), 'studentId', 'Siswa');
  const program = await programOrThrow(db, programId);
  const student = await studentInfo(db, program, studentId);
  await assertCanAccessJournal(db, user, program, student);
  const rows = await recapRows(
    db,
    // Rekap satu siswa dihitung dengan cakupan admin unit agar guru
    // wali/mentor dan orang tua mendapat baris yang sama; guard di atas
    // yang menentukan boleh/tidaknya.
    { ...user, role: 'system_admin' },
    program, null,
  );
  const institution = await db.query<{ name: string }>(
    'SELECT name FROM institutions WHERE id = $1',
    [program.institution_id],
  );
  return {
    institutionName: institution.rows[0]?.name ?? 'Madrasah',
    unit: { id: program.unit_id, level: program.unit_level, name: program.unit_name },
    program: await programWithPhases(db, program),
    student: {
      id: student.id, fullName: student.fullName,
      classId: student.classId, className: student.className,
      unitLevel: student.unitLevel, track: student.track,
    },
    recap: rows.find((row) => row.studentId === student.id) ?? null,
  };
}

/* ================= Zakat & infak ================= */

const ZAKAT_DIRECTIONS = ['penerimaan', 'penyaluran'];
const ZAKAT_KINDS = ['zakat_fitrah', 'zakat_maal', 'infak', 'sedekah'];
const ZAKAT_METHODS = ['tunai', 'transfer', 'beras', 'barang', 'lainnya'];
const ZAKAT_UNITS = ['kg', 'liter', 'paket', 'buah'];

interface ZakatRow {
  id: string;
  program_id: string;
  student_id: string | null;
  student_name: string | null;
  direction: string;
  kind: string;
  party_name: string;
  amount_rupiah: string | number;
  quantity: string | number | null;
  quantity_unit: string | null;
  payment_method: string;
  transaction_date: string;
  note: string | null;
  recorded_by: string | null;
  recorded_by_name: string | null;
  created_at: string;
  updated_at: string;
}

const ZAKAT_SELECT = `
  z.id, z.program_id, z.student_id, s.full_name AS student_name,
  z.direction, z.kind, z.party_name, z.amount_rupiah, z.quantity,
  z.quantity_unit, z.payment_method,
  to_char(z.transaction_date, 'YYYY-MM-DD') AS transaction_date,
  z.note, z.recorded_by, u.display_name AS recorded_by_name,
  z.created_at, z.updated_at`;
const ZAKAT_FROM = `
  FROM ramadhan_zakat_entries z
  LEFT JOIN students s ON s.id = z.student_id
  LEFT JOIN users u ON u.id = z.recorded_by`;

function mapZakat(row: ZakatRow) {
  return {
    id: row.id,
    programId: row.program_id,
    studentId: row.student_id,
    studentName: row.student_name,
    direction: row.direction,
    kind: row.kind,
    partyName: row.party_name,
    amountRupiah: Number(row.amount_rupiah),
    quantity: row.quantity === null ? null : Number(row.quantity),
    quantityUnit: row.quantity_unit,
    paymentMethod: row.payment_method,
    transactionDate: row.transaction_date,
    note: row.note,
    recordedBy: row.recorded_by,
    recordedByName: row.recorded_by_name,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function assertCanReadZakat(
  db: Db, user: CurrentUser, program: ProgramRow,
): Promise<void> {
  if (!isAdmin(user) && !isReadOnlyStaff(user)) {
    throw forbidden('Pencatatan zakat/infak hanya untuk admin dan kepala/waka unit terkait.');
  }
  await assertStaffUnitVisible(db, user, program.unit_id);
}

async function assertCanWriteZakat(
  db: Db, user: CurrentUser, program: ProgramRow,
): Promise<void> {
  if (!isAdmin(user)) {
    throw forbidden('Hanya admin unit terkait yang bisa mengubah pencatatan zakat/infak.');
  }
  await assertStaffUnitVisible(db, user, program.unit_id);
}

async function zakatRows(db: Db, programId: string, url?: URL) {
  const params: unknown[] = [programId];
  const where = ['z.program_id = $1'];
  const kind = str(url?.searchParams.get('kind'));
  const direction = str(url?.searchParams.get('direction'));
  const search = str(url?.searchParams.get('search'));
  if (kind) {
    if (!ZAKAT_KINDS.includes(kind)) throw validation('Jenis zakat/infak tidak valid.', 'kind');
    params.push(kind);
    where.push(`z.kind = $${params.length}`);
  }
  if (direction) {
    if (!ZAKAT_DIRECTIONS.includes(direction)) {
      throw validation('Arah transaksi tidak valid.', 'direction');
    }
    params.push(direction);
    where.push(`z.direction = $${params.length}`);
  }
  if (search) {
    params.push(`%${search.replace(/[%_\\]/g, '\\$&')}%`);
    where.push(`(z.party_name ILIKE $${params.length} OR s.full_name ILIKE $${params.length})`);
  }
  const result = await db.query<ZakatRow>(
    `SELECT ${ZAKAT_SELECT} ${ZAKAT_FROM}
     WHERE ${where.join(' AND ')}
     ORDER BY z.transaction_date DESC, z.created_at DESC`,
    params,
  );
  return result.rows.map(mapZakat);
}

function zakatSummary(rows: ReturnType<typeof mapZakat>[]) {
  const summary = {
    penerimaanRupiah: 0,
    penyaluranRupiah: 0,
    saldoRupiah: 0,
    penerimaanCount: 0,
    penyaluranCount: 0,
    byKind: {} as Record<string, { penerimaanRupiah: number; penyaluranRupiah: number; count: number }>,
    quantities: {} as Record<string, { penerimaan: number; penyaluran: number; saldo: number }>,
  };
  for (const row of rows) {
    const kind = summary.byKind[row.kind] ?? {
      penerimaanRupiah: 0, penyaluranRupiah: 0, count: 0,
    };
    kind.count += 1;
    if (row.direction === 'penerimaan') {
      summary.penerimaanRupiah += row.amountRupiah;
      summary.penerimaanCount += 1;
      kind.penerimaanRupiah += row.amountRupiah;
    } else {
      summary.penyaluranRupiah += row.amountRupiah;
      summary.penyaluranCount += 1;
      kind.penyaluranRupiah += row.amountRupiah;
    }
    summary.byKind[row.kind] = kind;
    if (row.quantity !== null && row.quantityUnit) {
      const quantity = summary.quantities[row.quantityUnit] ?? {
        penerimaan: 0, penyaluran: 0, saldo: 0,
      };
      if (row.direction === 'penerimaan') quantity.penerimaan += row.quantity;
      else quantity.penyaluran += row.quantity;
      quantity.saldo = quantity.penerimaan - quantity.penyaluran;
      summary.quantities[row.quantityUnit] = quantity;
    }
  }
  summary.saldoRupiah = summary.penerimaanRupiah - summary.penyaluranRupiah;
  return summary;
}

export async function listRamadhanZakat(
  db: Db, user: CurrentUser, programId: string, url: URL,
) {
  const program = await programOrThrow(db, programId);
  await assertCanReadZakat(db, user, program);
  const rows = await zakatRows(db, program.id, url);
  const allRows = await zakatRows(db, program.id);
  return { data: rows, summary: zakatSummary(allRows) };
}

async function zakatPayload(
  db: Db, program: ProgramRow, body: Record<string, unknown>,
) {
  const direction = enumValue(body.direction, ZAKAT_DIRECTIONS, 'direction', 'Arah transaksi');
  const kind = enumValue(body.kind, ZAKAT_KINDS, 'kind', 'Jenis');
  const partyName = requiredStr(body.partyName, 'partyName', 'Nama pemberi/penerima');
  if (partyName.length > 200) throw validation('Nama pemberi/penerima maksimal 200 karakter.', 'partyName');
  const amountRupiah = intValue(body.amountRupiah, 'amountRupiah', 'Nominal rupiah', {
    min: 0, max: 1000000000000, fallback: 0,
  });
  let quantity: number | null = null;
  if (body.quantity !== undefined && body.quantity !== null && body.quantity !== '') {
    quantity = Number(body.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 1000000) {
      throw validation('Jumlah barang harus lebih dari 0 dan maksimal 1.000.000.', 'quantity');
    }
    quantity = Math.round(quantity * 1000) / 1000;
  }
  const quantityUnit = quantity === null
    ? null
    : enumValue(body.quantityUnit, ZAKAT_UNITS, 'quantityUnit', 'Satuan barang');
  if (amountRupiah === 0 && quantity === null) {
    throw validation('Isi nominal rupiah atau jumlah barang.', 'amountRupiah');
  }
  const paymentMethod = enumValue(
    body.paymentMethod, ZAKAT_METHODS, 'paymentMethod', 'Cara pembayaran', 'tunai',
  );
  const transactionDate = validDate(body.transactionDate, 'transactionDate', 'Tanggal transaksi');
  const note = nullableStr(body.note);
  if (note && note.length > 1000) throw validation('Catatan maksimal 1.000 karakter.', 'note');
  const studentId = nullableStr(body.studentId);
  if (studentId) {
    if (!isUuid(studentId)) throw validation('studentId tidak valid.', 'studentId');
    const student = await db.query<{ id: string }>(
      'SELECT id FROM students WHERE id = $1 AND unit_id = $2',
      [studentId, program.unit_id],
    );
    if (!student.rows[0]) {
      throw validation('Siswa tidak ditemukan di unit program ini.', 'studentId');
    }
  }
  return {
    direction, kind, partyName, amountRupiah, quantity, quantityUnit,
    paymentMethod, transactionDate, note, studentId,
  };
}

async function zakatOrThrow(db: Db, id: string): Promise<ZakatRow> {
  if (!isUuid(id)) throw new ApiError(404, 'not_found', 'Catatan zakat/infak tidak ditemukan.');
  const result = await db.query<ZakatRow>(
    `SELECT ${ZAKAT_SELECT} ${ZAKAT_FROM} WHERE z.id = $1`,
    [id],
  );
  if (!result.rows[0]) {
    throw new ApiError(404, 'not_found', 'Catatan zakat/infak tidak ditemukan.');
  }
  return result.rows[0];
}

export async function createRamadhanZakat(
  db: Db, user: CurrentUser, programId: string, body: Record<string, unknown>,
) {
  const program = await programOrThrow(db, programId);
  await assertCanWriteZakat(db, user, program);
  const payload = await zakatPayload(db, program, body);
  const result = await db.query<{ id: string }>(
    `INSERT INTO ramadhan_zakat_entries
       (program_id, student_id, direction, kind, party_name, amount_rupiah,
        quantity, quantity_unit, payment_method, transaction_date, note, recorded_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
    [
      program.id, payload.studentId, payload.direction, payload.kind,
      payload.partyName, payload.amountRupiah, payload.quantity,
      payload.quantityUnit, payload.paymentMethod, payload.transactionDate,
      payload.note, user.id,
    ],
  );
  const created = mapZakat(await zakatOrThrow(db, result.rows[0].id));
  await audit(db, user, 'create', 'ramadhan_zakat', created.id, null, created, program.unit_id);
  return { data: created };
}

export async function updateRamadhanZakat(
  db: Db, user: CurrentUser, id: string, body: Record<string, unknown>,
) {
  const existing = await zakatOrThrow(db, id);
  const program = await programOrThrow(db, existing.program_id);
  await assertCanWriteZakat(db, user, program);
  const payload = await zakatPayload(db, program, body);
  await db.query(
    `UPDATE ramadhan_zakat_entries SET student_id=$1, direction=$2, kind=$3,
            party_name=$4, amount_rupiah=$5, quantity=$6, quantity_unit=$7,
            payment_method=$8, transaction_date=$9, note=$10, updated_at=now()
     WHERE id=$11`,
    [
      payload.studentId, payload.direction, payload.kind, payload.partyName,
      payload.amountRupiah, payload.quantity, payload.quantityUnit,
      payload.paymentMethod, payload.transactionDate, payload.note, id,
    ],
  );
  const updated = mapZakat(await zakatOrThrow(db, id));
  await audit(
    db, user, 'update', 'ramadhan_zakat', id, mapZakat(existing), updated, program.unit_id,
  );
  return { data: updated };
}

export async function deleteRamadhanZakat(
  db: Db, user: CurrentUser, id: string,
) {
  const existing = await zakatOrThrow(db, id);
  const program = await programOrThrow(db, existing.program_id);
  await assertCanWriteZakat(db, user, program);
  await db.query('DELETE FROM ramadhan_zakat_entries WHERE id = $1', [id]);
  await audit(
    db, user, 'delete', 'ramadhan_zakat', id, mapZakat(existing), null, program.unit_id,
  );
  return { data: { id, deleted: true } };
}

export async function exportRamadhanZakat(
  db: Db, user: CurrentUser, programId: string, url: URL,
) {
  const program = await programOrThrow(db, programId);
  await assertCanReadZakat(db, user, program);
  const rows = await zakatRows(db, program.id, url);
  return fileResult(
    exportFormat(url), 'Zakat dan Infak',
    `zakat-infak-ramadhan-${program.hijri_year}-${program.unit_level.toLowerCase()}`,
    [
      'tanggal', 'arah', 'jenis', 'nama_pemberi_penerima', 'siswa_terkait',
      'nominal_rupiah', 'jumlah_barang', 'satuan', 'cara_pembayaran',
      'catatan', 'dicatat_oleh',
    ],
    rows.map((row) => [
      row.transactionDate, row.direction, row.kind, row.partyName,
      row.studentName ?? '', row.amountRupiah, row.quantity ?? '',
      row.quantityUnit ?? '', row.paymentMethod, row.note ?? '',
      row.recordedByName ?? '',
    ]),
  );
}
