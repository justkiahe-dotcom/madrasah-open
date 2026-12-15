import {
  audit,
  requireRole,
  resolveInstitutionId,
  type CurrentUser,
  type Role,
} from './auth';
import type { Db } from './db';
import { ApiError } from './http';
import { resolveSemesterFromUrl, type SemesterInfo } from './semester';

export const ADMIN_ROLES: Role[] = ['system_admin', 'madrasah_admin'];
export const READ_MASTER_ROLES: Role[] = [
  'system_admin',
  'madrasah_admin',
  'principal',
  'vice_curriculum',
  'teacher',
  'student',
  'guardian',
  'treasurer',
];

export interface PageParams {
  page: number;
  pageSize: number;
  offset: number;
}

export function pageParams(url: URL): PageParams {
  const page = Math.max(1, Number(url.searchParams.get('page') ?? 1) || 1);
  const pageSize = Math.min(
    100,
    Math.max(1, Number(url.searchParams.get('pageSize') ?? 25) || 25),
  );
  return { page, pageSize, offset: (page - 1) * pageSize };
}

export function paged<T>(data: T[], total: number, params: PageParams) {
  return { data, page: params.page, pageSize: params.pageSize, total };
}

export function str(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

export function nullableStr(value: unknown): string | null {
  const text = str(value);
  return text === '' ? null : text;
}

export function requiredStr(
  value: unknown,
  field: string,
  label: string,
): string {
  const text = str(value);
  if (!text) {
    throw new ApiError(400, 'validation', `${label} wajib diisi.`, {
      [field]: 'Wajib diisi.',
    });
  }
  return text;
}

export function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

export function friendlyDbError(error: unknown): unknown {
  const message = error instanceof Error ? error.message : String(error);
  if (/idx_students_nisn|students_nisn/.test(message)) {
    return new ApiError(409, 'conflict', 'NISN sudah dipakai siswa lain.');
  }
  if (/idx_students_nis_per_unit/.test(message)) {
    return new ApiError(409, 'conflict', 'NIS sudah dipakai siswa lain di unit ini.');
  }
  if (/subjects_institution_id_code_key|subjects.*code/.test(message)) {
    return new ApiError(409, 'conflict', 'Kode mata pelajaran sudah dipakai.');
  }
  if (/classes_unit_id_academic_year_id_name_key/.test(message)) {
    return new ApiError(409, 'conflict', 'Nama rombel sudah ada di unit dan tahun ajaran ini.');
  }
  if (/units_institution_id_code_key/.test(message)) {
    return new ApiError(409, 'conflict', 'Kode unit sudah dipakai.');
  }
  if (/duplicate key|unique/i.test(message)) {
    return new ApiError(409, 'conflict', 'Data yang sama sudah ada.');
  }
  if (/foreign key/i.test(message)) {
    return new ApiError(400, 'validation', 'Data terkait tidak ditemukan.');
  }
  return error;
}

export async function institutionOrThrow(
  db: Db,
  user: CurrentUser,
): Promise<string> {
  const institutionId = await resolveInstitutionId(db, user);
  if (!institutionId) {
    throw new ApiError(
      409,
      'setup_required',
      'Lembaga belum dibuat. Jalankan data contoh atau buat lembaga terlebih dahulu.',
    );
  }
  return institutionId;
}

/**
 * Unit yang boleh dilihat pengguna. null berarti semua unit di lembaga.
 * Guru: unit tempat mengajar/wali kelas. Siswa: unitnya. Orang tua: unit anak.
 */
export async function visibleUnitIds(
  db: Db,
  user: CurrentUser,
): Promise<string[] | null> {
  if (user.role === 'system_admin') return null;
  if (
    ['madrasah_admin', 'principal', 'vice_curriculum', 'treasurer'].includes(user.role)
  ) {
    if (user.unitId) return [user.unitId];
    if (!user.institutionId) return [];
    const result = await db.query<{ id: string }>(
      'SELECT id FROM units WHERE institution_id = $1',
      [user.institutionId],
    );
    return result.rows.map((row) => row.id);
  }
  if (user.role === 'teacher') {
    const result = await db.query<{ unit_id: string }>(
      `SELECT DISTINCT unit_id FROM (
         SELECT tu.unit_id FROM teacher_units tu
           JOIN teachers t ON t.id = tu.teacher_id WHERE t.user_id = $1
         UNION
         SELECT c.unit_id FROM classes c
           JOIN teachers t ON t.id = c.homeroom_teacher_id WHERE t.user_id = $1
         UNION
         SELECT c.unit_id FROM teaching_assignments ta
           JOIN classes c ON c.id = ta.class_id
           JOIN teachers t ON t.id = ta.teacher_id WHERE t.user_id = $1
       ) scoped`,
      [user.id],
    );
    return result.rows.map((row) => row.unit_id);
  }
  if (user.role === 'student') {
    const result = await db.query<{ unit_id: string }>(
      'SELECT unit_id FROM students WHERE user_id = $1',
      [user.id],
    );
    return result.rows.map((row) => row.unit_id);
  }
  // guardian
  const result = await db.query<{ unit_id: string }>(
    `SELECT DISTINCT s.unit_id FROM students s
     JOIN student_guardians sg ON sg.student_id = s.id
     JOIN guardians g ON g.id = sg.guardian_id
     WHERE g.user_id = $1`,
    [user.id],
  );
  return result.rows.map((row) => row.unit_id);
}

export async function assertUnitInInstitution(
  db: Db,
  institutionId: string,
  unitId: string,
): Promise<void> {
  if (!isUuid(unitId)) {
    throw new ApiError(400, 'validation', 'Unit tidak ditemukan.');
  }
  const result = await db.query(
    'SELECT id FROM units WHERE id = $1 AND institution_id = $2',
    [unitId, institutionId],
  );
  if (!result.rows[0]) {
    throw new ApiError(403, 'forbidden', 'Unit ini di luar lembaga Anda.');
  }
}

export function assertUnitVisible(
  visible: string[] | null,
  unitId: string,
): void {
  if (visible !== null && !visible.includes(unitId)) {
    throw new ApiError(403, 'forbidden', 'Unit ini di luar cakupan Anda.');
  }
}

/** Kondisi SQL pembatas siswa sesuai peran. Mengembalikan potongan WHERE + params. */
export function studentScope(
  user: CurrentUser,
  visible: string[] | null,
  alias = 's',
  startIndex: number,
): { sql: string; params: unknown[] } {
  if (user.role === 'student') {
    return { sql: `${alias}.user_id = $${startIndex}`, params: [user.id] };
  }
  if (user.role === 'guardian') {
    return {
      sql: `EXISTS (SELECT 1 FROM student_guardians sg
              JOIN guardians g ON g.id = sg.guardian_id
              WHERE sg.student_id = ${alias}.id AND g.user_id = $${startIndex})`,
      params: [user.id],
    };
  }
  if (user.role === 'teacher') {
    return {
      sql: `EXISTS (SELECT 1 FROM class_students cs
              JOIN classes c ON c.id = cs.class_id
              LEFT JOIN teaching_assignments ta ON ta.class_id = c.id
              JOIN teachers t ON t.user_id = $${startIndex}
              WHERE cs.student_id = ${alias}.id AND cs.status = 'active'
                AND (c.homeroom_teacher_id = t.id OR ta.teacher_id = t.id))`,
      params: [user.id],
    };
  }
  if (visible !== null) {
    if (visible.length === 0) return { sql: 'FALSE', params: [] };
    return { sql: `${alias}.unit_id = ANY($${startIndex}::uuid[])`, params: [visible] };
  }
  return { sql: 'TRUE', params: [] };
}

const UNIT_COLUMNS = `id, institution_id AS "institutionId", level, name, code, npsn,
  nsm, address, is_active AS "isActive", created_at AS "createdAt", updated_at AS "updatedAt"`;

/** NSM 12 digit, NPSN 8 digit; kosong boleh, terisi harus persis formatnya. */
function validUnitIdentity(
  value: unknown, digits: number, field: string, label: string,
): string | null {
  const text = nullableStr(value);
  if (text === null) return null;
  if (!new RegExp(`^\\d{${digits}}$`).test(text)) {
    throw new ApiError(
      400, 'validation',
      `${label} harus tepat ${digits} digit angka.`,
      { [field]: `Tepat ${digits} digit angka.` },
    );
  }
  return text;
}

export async function listUnits(db: Db, user: CurrentUser) {
  const institutionId = await resolveInstitutionId(db, user);
  if (!institutionId) return { institution: null, units: [] };
  const visible = await visibleUnitIds(db, user);
  const institution = await db.query(
    'SELECT id, name, address, phone, email FROM institutions WHERE id = $1',
    [institutionId],
  );
  const units = await db.query(
    `SELECT ${UNIT_COLUMNS} FROM units
     WHERE institution_id = $1
       AND ($2::uuid[] IS NULL OR id = ANY($2::uuid[]))
     ORDER BY CASE level WHEN 'MI' THEN 1 WHEN 'MTs' THEN 2 ELSE 3 END, name`,
    [institutionId, visible],
  );
  return { institution: institution.rows[0] ?? null, units: units.rows };
}

export async function updateUnit(
  db: Db,
  user: CurrentUser,
  unitId: string,
  body: Record<string, unknown>,
) {
  requireRole(user, ADMIN_ROLES);
  const institutionId = await institutionOrThrow(db, user);
  assertUnitVisible(await visibleUnitIds(db, user), unitId);
  const before = await db.query<Record<string, unknown>>(
    `SELECT ${UNIT_COLUMNS} FROM units WHERE id = $1 AND institution_id = $2`,
    [unitId, institutionId],
  );
  if (!before.rows[0]) throw new ApiError(404, 'not_found', 'Unit tidak ditemukan.');
  const name = requiredStr(body.name ?? before.rows[0].name, 'name', 'Nama unit');
  const code = requiredStr(body.code ?? before.rows[0].code, 'code', 'Kode unit');
  const npsn = validUnitIdentity(
    body.npsn === undefined ? before.rows[0].npsn : body.npsn, 8, 'npsn', 'NPSN',
  );
  const nsm = validUnitIdentity(
    body.nsm === undefined ? before.rows[0].nsm : body.nsm, 12, 'nsm', 'NSM',
  );
  try {
    const result = await db.query(
      `UPDATE units SET name = $1, code = $2, npsn = $3, nsm = $4, address = $5,
              is_active = $6, updated_at = now()
       WHERE id = $7 AND institution_id = $8 RETURNING ${UNIT_COLUMNS}`,
      [
        name,
        code,
        npsn,
        nsm,
        body.address === undefined
          ? (before.rows[0].address as string | null)
          : nullableStr(body.address),
        body.isActive === undefined ? before.rows[0].isActive : Boolean(body.isActive),
        unitId,
        institutionId,
      ],
    );
    await audit(db, user, 'update', 'unit', unitId, before.rows[0], result.rows[0], unitId);
    return result.rows[0];
  } catch (error) {
    throw friendlyDbError(error);
  }
}

export async function dashboard(db: Db, user: CurrentUser, url: URL) {
  // semesterId (bila ada) divalidasi dulu: semester lembaga lain -> 404.
  const semester = await resolveSemesterFromUrl(db, user, url);
  const { institution, units } = await listUnits(db, user);
  const requested = url.searchParams.get('unitId');
  const unit =
    (units as Array<Record<string, unknown>>).find((item) => item.id === requested) ??
    units[0] ??
    null;
  if (!unit) {
    return {
      institution,
      units,
      unit: null,
      stats: { students: 0, teachers: 0, classes: 0, subjects: 0 },
      empty: true,
      ...(semester ? { selectedSemester: semester, semesterId: semester.id } : {}),
    };
  }
  if (semester) {
    const stats = await semesterDashboardStats(db, user, unit, semester);
    return {
      institution,
      units,
      unit,
      stats,
      empty: stats.students === 0 && stats.teachers === 0 && stats.classes === 0,
      selectedSemester: semester,
      semesterId: semester.id,
    };
  }
  const visible = await visibleUnitIds(db, user);
  const scope = studentScope(user, visible, 's', 2);
  const students = await db.query<{ count: string }>(
    `SELECT count(*) FROM students s WHERE s.unit_id = $1 AND s.status = 'active' AND ${scope.sql}`,
    [unit.id, ...scope.params],
  );
  const teachers = await db.query<{ count: string }>(
    `SELECT count(DISTINCT t.id) FROM teachers t
     JOIN teacher_units tu ON tu.teacher_id = t.id
     WHERE tu.unit_id = $1 AND t.is_active`,
    [unit.id],
  );
  const classes = await db.query<{ count: string }>(
    `SELECT count(*) FROM classes c
     JOIN academic_years ay ON ay.id = c.academic_year_id AND ay.is_active
     WHERE c.unit_id = $1`,
    [unit.id],
  );
  const subjects = await db.query<{ count: string }>(
    `SELECT count(*) FROM subjects
     WHERE institution_id = $1 AND is_active AND $2 = ANY(levels)`,
    [(institution as { id: string }).id, unit.level],
  );
  const stats = {
    students: Number(students.rows[0].count),
    teachers: Number(teachers.rows[0].count),
    classes: Number(classes.rows[0].count),
    subjects: Number(subjects.rows[0].count),
  };
  return {
    institution,
    units,
    unit,
    stats,
    empty: stats.students === 0 && stats.teachers === 0 && stats.classes === 0,
  };
}

/**
 * Hitungan dashboard untuk semester terpilih: rombel tahun ajaran semester
 * itu di unit ini, siswa anggotanya (termasuk yang sudah moved karena
 * promosi), guru yang mengajar/wali di rombel itu, dan mapel yang diajar
 * pada semester itu. Cakupan peran sama seperti dashboard biasa.
 */
async function semesterDashboardStats(
  db: Db,
  user: CurrentUser,
  unit: Record<string, unknown>,
  semester: SemesterInfo,
) {
  const unitId = String(unit.id);
  const yearId = semester.academicYearId;
  let studentWhere = 'TRUE';
  const studentParams: unknown[] = [unitId, yearId];
  if (user.role === 'student') {
    studentParams.push(user.id);
    studentWhere = `s.user_id = $${studentParams.length}`;
  } else if (user.role === 'guardian') {
    studentParams.push(user.id);
    studentWhere = `EXISTS (SELECT 1 FROM student_guardians sg
      JOIN guardians g ON g.id = sg.guardian_id
      WHERE sg.student_id = s.id AND g.user_id = $${studentParams.length})`;
  } else if (user.role === 'teacher') {
    studentParams.push(user.id);
    studentWhere = `EXISTS (SELECT 1 FROM teachers t
      WHERE t.user_id = $${studentParams.length}
        AND (c.homeroom_teacher_id = t.id
             OR EXISTS (SELECT 1 FROM teaching_assignments ta
                        WHERE ta.class_id = c.id AND ta.teacher_id = t.id)))`;
  }
  const students = await db.query<{ count: string }>(
    `SELECT count(DISTINCT s.id) FROM students s
     JOIN class_students cs ON cs.student_id = s.id
     JOIN classes c ON c.id = cs.class_id
     WHERE c.unit_id = $1 AND c.academic_year_id = $2 AND ${studentWhere}`,
    studentParams,
  );
  const teachers = await db.query<{ count: string }>(
    `SELECT count(DISTINCT teacher_id) FROM (
       SELECT ta.teacher_id FROM teaching_assignments ta
       JOIN classes c ON c.id = ta.class_id
       WHERE c.unit_id = $1 AND c.academic_year_id = $2
       UNION
       SELECT homeroom_teacher_id FROM classes
       WHERE unit_id = $1 AND academic_year_id = $2
         AND homeroom_teacher_id IS NOT NULL
       UNION
       SELECT teacher_id FROM schedule_slots
       WHERE unit_id = $1 AND semester_id = $3
     ) scoped`,
    [unitId, yearId, semester.id],
  );
  const classes = await db.query<{ count: string }>(
    `SELECT count(*) FROM classes
     WHERE unit_id = $1 AND academic_year_id = $2`,
    [unitId, yearId],
  );
  const subjects = await db.query<{ count: string }>(
    `SELECT count(DISTINCT subject_id) FROM (
       SELECT ta.subject_id FROM teaching_assignments ta
       JOIN classes c ON c.id = ta.class_id
       WHERE c.unit_id = $1 AND c.academic_year_id = $2
       UNION
       SELECT subject_id FROM schedule_slots
       WHERE unit_id = $1 AND semester_id = $3
     ) scoped`,
    [unitId, yearId, semester.id],
  );
  return {
    students: Number(students.rows[0].count),
    teachers: Number(teachers.rows[0].count),
    classes: Number(classes.rows[0].count),
    subjects: Number(subjects.rows[0].count),
  };
}

/* ---------------- Siswa ---------------- */

const STUDENT_SELECT = `
  s.id, s.unit_id AS "unitId", u.name AS "unitName", u.level AS "unitLevel",
  s.user_id AS "userId", s.full_name AS "fullName", s.nisn, s.nis,
  to_char(s.birth_date, 'YYYY-MM-DD') AS "birthDate", s.gender, s.address, s.status,
  c.id AS "classId", c.name AS "className",
  g.full_name AS "guardianName", g.phone_whatsapp AS "guardianWhatsapp",
  s.created_at AS "createdAt", s.updated_at AS "updatedAt"`;
const STUDENT_FROM = `
  FROM students s
  JOIN units u ON u.id = s.unit_id
  LEFT JOIN class_students cs ON cs.student_id = s.id AND cs.status = 'active'
  LEFT JOIN classes c ON c.id = cs.class_id
  LEFT JOIN student_guardians sg ON sg.student_id = s.id AND sg.is_primary
  LEFT JOIN guardians g ON g.id = sg.guardian_id`;

export async function listStudents(db: Db, user: CurrentUser, url: URL) {
  requireRole(user, READ_MASTER_ROLES);
  const institutionId = await institutionOrThrow(db, user);
  const visible = await visibleUnitIds(db, user);
  const params: unknown[] = [institutionId];
  const where: string[] = ['u.institution_id = $1'];
  const scope = studentScope(user, visible, 's', params.length + 1);
  where.push(scope.sql);
  params.push(...scope.params);

  const unitId = url.searchParams.get('unitId');
  if (unitId) {
    assertUnitVisible(visible, unitId);
    params.push(unitId);
    where.push(`s.unit_id = $${params.length}`);
  }
  const classId = url.searchParams.get('classId');
  if (classId) {
    params.push(classId);
    where.push(`c.id = $${params.length}`);
  }
  const status = url.searchParams.get('status');
  if (status) {
    params.push(status);
    where.push(`s.status = $${params.length}`);
  }
  const q = url.searchParams.get('q')?.trim();
  if (q) {
    params.push(`%${q}%`);
    where.push(
      `(s.full_name ILIKE $${params.length} OR s.nisn ILIKE $${params.length} OR s.nis ILIKE $${params.length})`,
    );
  }
  const paging = pageParams(url);
  const total = await db.query<{ count: string }>(
    `SELECT count(DISTINCT s.id) ${STUDENT_FROM} WHERE ${where.join(' AND ')}`,
    params,
  );
  const ids = await db.query<{ id: string }>(
    `SELECT s.id ${STUDENT_FROM} WHERE ${where.join(' AND ')}
     GROUP BY s.id, s.full_name ORDER BY s.full_name, s.id
     LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, paging.pageSize, paging.offset],
  );
  if (ids.rows.length === 0) return paged([], Number(total.rows[0].count), paging);
  const rows = await db.query(
    `SELECT ${STUDENT_SELECT} ${STUDENT_FROM}
     WHERE s.id = ANY($1::uuid[]) ORDER BY s.full_name`,
    [ids.rows.map((row) => row.id)],
  );
  // Satu siswa bisa punya beberapa baris gabungan; ambil yang pertama per siswa.
  const seen = new Set<string>();
  const data = (rows.rows as Array<Record<string, unknown>>).filter((row) => {
    const id = String(row.id);
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
  return paged(data, Number(total.rows[0].count), paging);
}

async function upsertGuardian(
  db: Db,
  institutionId: string,
  studentId: string,
  guardianName: string | null,
  guardianWhatsapp: string | null,
): Promise<void> {
  if (!guardianName && !guardianWhatsapp) return;
  const existing = await db.query<{ guardian_id: string }>(
    `SELECT guardian_id FROM student_guardians
     WHERE student_id = $1 AND is_primary LIMIT 1`,
    [studentId],
  );
  if (existing.rows[0]) {
    await db.query(
      `UPDATE guardians SET full_name = COALESCE($1, full_name),
              phone_whatsapp = COALESCE($2, phone_whatsapp), updated_at = now()
       WHERE id = $3`,
      [guardianName, guardianWhatsapp, existing.rows[0].guardian_id],
    );
    return;
  }
  let guardianId: string;
  const byPhone = guardianWhatsapp
    ? await db.query<{ id: string }>(
        `SELECT id FROM guardians
         WHERE institution_id = $1 AND phone_whatsapp = $2 LIMIT 1`,
        [institutionId, guardianWhatsapp],
      )
    : { rows: [] as Array<{ id: string }> };
  if (byPhone.rows[0]) {
    guardianId = byPhone.rows[0].id;
  } else {
    const created = await db.query<{ id: string }>(
      `INSERT INTO guardians (institution_id, full_name, phone_whatsapp)
       VALUES ($1, $2, $3) RETURNING id`,
      [institutionId, guardianName ?? 'Orang Tua/Wali', guardianWhatsapp],
    );
    guardianId = created.rows[0].id;
  }
  await db.query(
    `INSERT INTO student_guardians (student_id, guardian_id, relationship, is_primary)
     VALUES ($1, $2, 'orang_tua', TRUE)
     ON CONFLICT (student_id, guardian_id) DO UPDATE SET is_primary = TRUE`,
    [studentId, guardianId],
  );
}

async function setStudentClass(
  db: Db,
  studentId: string,
  unitId: string,
  classId: string | null,
): Promise<void> {
  if (!classId) return;
  const klass = await db.query<{ unit_id: string }>(
    'SELECT unit_id FROM classes WHERE id = $1',
    [classId],
  );
  if (!klass.rows[0]) throw new ApiError(400, 'validation', 'Rombel tidak ditemukan.');
  if (klass.rows[0].unit_id !== unitId) {
    throw new ApiError(400, 'validation', 'Rombel bukan milik unit siswa ini.');
  }
  await db.query(
    `UPDATE class_students SET status = 'moved', left_at = CURRENT_DATE
     WHERE student_id = $1 AND status = 'active' AND class_id <> $2`,
    [studentId, classId],
  );
  await db.query(
    `INSERT INTO class_students (class_id, student_id, status)
     VALUES ($1, $2, 'active')
     ON CONFLICT (class_id, student_id)
     DO UPDATE SET status = 'active', left_at = NULL`,
    [classId, studentId],
  );
}

function studentPayload(body: Record<string, unknown>) {
  const status = str(body.status) || 'active';
  if (!['active', 'graduated', 'transferred', 'dropped'].includes(status)) {
    throw new ApiError(400, 'validation', 'Status siswa tidak valid.');
  }
  const gender = nullableStr(body.gender);
  if (gender && !['L', 'P'].includes(gender)) {
    throw new ApiError(400, 'validation', 'Jenis kelamin harus L atau P.');
  }
  const birthDate = nullableStr(body.birthDate);
  if (birthDate && !/^\d{4}-\d{2}-\d{2}$/.test(birthDate)) {
    throw new ApiError(400, 'validation', 'Tanggal lahir harus format YYYY-MM-DD.');
  }
  const nisn = nullableStr(body.nisn);
  if (nisn && !/^\d{6,20}$/.test(nisn)) {
    throw new ApiError(400, 'validation', 'NISN harus berupa angka.');
  }
  return {
    fullName: requiredStr(body.fullName, 'fullName', 'Nama siswa'),
    unitId: requiredStr(body.unitId, 'unitId', 'Unit'),
    nisn,
    nis: nullableStr(body.nis),
    birthDate,
    gender,
    address: nullableStr(body.address),
    status,
    classId: nullableStr(body.classId),
    guardianName: nullableStr(body.guardianName),
    guardianWhatsapp: nullableStr(body.guardianWhatsapp),
  };
}

export async function getStudent(db: Db, user: CurrentUser, id: string) {
  const visible = await visibleUnitIds(db, user);
  const scope = studentScope(user, visible, 's', 2);
  const result = await db.query(
    `SELECT ${STUDENT_SELECT} ${STUDENT_FROM} WHERE s.id = $1 AND ${scope.sql} LIMIT 1`,
    [id, ...scope.params],
  );
  if (!result.rows[0]) throw new ApiError(404, 'not_found', 'Siswa tidak ditemukan.');
  return result.rows[0];
}

export async function createStudent(
  db: Db,
  user: CurrentUser,
  body: Record<string, unknown>,
) {
  requireRole(user, ADMIN_ROLES);
  const institutionId = await institutionOrThrow(db, user);
  const data = studentPayload(body);
  const visible = await visibleUnitIds(db, user);
  assertUnitVisible(visible, data.unitId);
  await assertUnitInInstitution(db, institutionId, data.unitId);
  try {
    const created = await db.transaction(async (tx) => {
      const result = await tx.query<{ id: string }>(
        `INSERT INTO students (unit_id, full_name, nisn, nis, birth_date, gender, address, status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
        [
          data.unitId, data.fullName, data.nisn, data.nis, data.birthDate,
          data.gender, data.address, data.status,
        ],
      );
      await setStudentClass(tx, result.rows[0].id, data.unitId, data.classId);
      await upsertGuardian(tx, institutionId, result.rows[0].id, data.guardianName, data.guardianWhatsapp);
      return result.rows[0].id;
    });
    const student = await getStudent(db, user, created);
    await audit(db, user, 'create', 'student', created, null, student, data.unitId);
    return student;
  } catch (error) {
    throw friendlyDbError(error);
  }
}

export async function updateStudent(
  db: Db,
  user: CurrentUser,
  id: string,
  body: Record<string, unknown>,
) {
  requireRole(user, ADMIN_ROLES);
  const institutionId = await institutionOrThrow(db, user);
  const before = (await getStudent(db, user, id)) as Record<string, unknown>;
  const data = studentPayload({ ...before, ...body });
  const visible = await visibleUnitIds(db, user);
  assertUnitVisible(visible, data.unitId);
  await assertUnitInInstitution(db, institutionId, data.unitId);
  try {
    await db.transaction(async (tx) => {
      await tx.query(
        `UPDATE students SET unit_id=$1, full_name=$2, nisn=$3, nis=$4,
                birth_date=$5, gender=$6, address=$7, status=$8, updated_at=now()
         WHERE id=$9`,
        [
          data.unitId, data.fullName, data.nisn, data.nis, data.birthDate,
          data.gender, data.address, data.status, id,
        ],
      );
      await setStudentClass(tx, id, data.unitId, data.classId);
      await upsertGuardian(tx, institutionId, id, data.guardianName, data.guardianWhatsapp);
    });
    const student = await getStudent(db, user, id);
    await audit(db, user, 'update', 'student', id, before, student, data.unitId);
    return student;
  } catch (error) {
    throw friendlyDbError(error);
  }
}

/* ---------------- Guru ---------------- */

const TEACHER_SELECT = `
  t.id, t.institution_id AS "institutionId", t.user_id AS "userId",
  t.full_name AS "fullName", t.nip, t.nuptk, t.phone_whatsapp AS "phoneWhatsapp",
  t.email, t.employment_status AS "employmentStatus", t.is_active AS "isActive",
  COALESCE(array_agg(DISTINCT tu.unit_id) FILTER (WHERE tu.unit_id IS NOT NULL), '{}') AS "unitIds",
  COALESCE(string_agg(DISTINCT u.name, ', '), '') AS "unitNames"`;
const TEACHER_FROM = `
  FROM teachers t
  LEFT JOIN teacher_units tu ON tu.teacher_id = t.id
  LEFT JOIN units u ON u.id = tu.unit_id`;

export async function listTeachers(db: Db, user: CurrentUser, url: URL) {
  requireRole(user, READ_MASTER_ROLES);
  const institutionId = await institutionOrThrow(db, user);
  const visible = await visibleUnitIds(db, user);
  const params: unknown[] = [institutionId];
  const where = ['t.institution_id = $1'];
  if (visible !== null) {
    if (visible.length === 0) where.push('FALSE');
    else {
      params.push(visible);
      where.push(`tu.unit_id = ANY($${params.length}::uuid[])`);
    }
  }
  const unitId = url.searchParams.get('unitId');
  if (unitId) {
    assertUnitVisible(visible, unitId);
    params.push(unitId);
    where.push(`tu.unit_id = $${params.length}`);
  }
  const q = url.searchParams.get('q')?.trim();
  if (q) {
    params.push(`%${q}%`);
    where.push(
      `(t.full_name ILIKE $${params.length} OR t.nip ILIKE $${params.length} OR t.nuptk ILIKE $${params.length})`,
    );
  }
  const paging = pageParams(url);
  const total = await db.query<{ count: string }>(
    `SELECT count(DISTINCT t.id) ${TEACHER_FROM} WHERE ${where.join(' AND ')}`,
    params,
  );
  const rows = await db.query(
    `SELECT ${TEACHER_SELECT} ${TEACHER_FROM} WHERE ${where.join(' AND ')}
     GROUP BY t.id ORDER BY t.full_name
     LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, paging.pageSize, paging.offset],
  );
  return paged(rows.rows, Number(total.rows[0].count), paging);
}

async function setTeacherUnits(db: Db, teacherId: string, unitIds: string[]) {
  await db.query('DELETE FROM teacher_units WHERE teacher_id = $1', [teacherId]);
  for (const [index, unitId] of unitIds.entries()) {
    await db.query(
      `INSERT INTO teacher_units (teacher_id, unit_id, is_primary)
       VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
      [teacherId, unitId, index === 0],
    );
  }
}

function teacherPayload(body: Record<string, unknown>) {
  const unitIds = Array.isArray(body.unitIds)
    ? body.unitIds.filter((value): value is string => typeof value === 'string' && isUuid(value))
    : [];
  return {
    fullName: requiredStr(body.fullName, 'fullName', 'Nama guru'),
    nip: nullableStr(body.nip),
    nuptk: nullableStr(body.nuptk),
    phoneWhatsapp: nullableStr(body.phoneWhatsapp),
    email: nullableStr(body.email),
    employmentStatus: nullableStr(body.employmentStatus),
    isActive: body.isActive === undefined ? true : Boolean(body.isActive),
    unitIds,
  };
}

export async function getTeacher(db: Db, user: CurrentUser, id: string) {
  const url = new URL('http://localhost/api/teachers?pageSize=100');
  const list = await listTeachers(db, user, url);
  const found = (list.data as Array<Record<string, unknown>>).find((row) => row.id === id);
  if (found) return found;
  // Guru tanpa unit tidak muncul di daftar terfilter unit; admin tetap boleh melihat.
  if (ADMIN_ROLES.includes(user.role)) {
    const institutionId = await institutionOrThrow(db, user);
    const result = await db.query(
      `SELECT ${TEACHER_SELECT} ${TEACHER_FROM}
       WHERE t.id = $1 AND t.institution_id = $2 GROUP BY t.id`,
      [id, institutionId],
    );
    if (result.rows[0]) return result.rows[0];
  }
  throw new ApiError(404, 'not_found', 'Guru tidak ditemukan.');
}

export async function createTeacher(
  db: Db,
  user: CurrentUser,
  body: Record<string, unknown>,
) {
  requireRole(user, ADMIN_ROLES);
  const institutionId = await institutionOrThrow(db, user);
  const data = teacherPayload(body);
  const visible = await visibleUnitIds(db, user);
  data.unitIds.forEach((unitId) => assertUnitVisible(visible, unitId));
  for (const unitId of data.unitIds) {
    await assertUnitInInstitution(db, institutionId, unitId);
  }
  try {
    const id = await db.transaction(async (tx) => {
      const result = await tx.query<{ id: string }>(
        `INSERT INTO teachers (institution_id, full_name, nip, nuptk, phone_whatsapp, email, employment_status, is_active)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
        [
          institutionId, data.fullName, data.nip, data.nuptk, data.phoneWhatsapp,
          data.email, data.employmentStatus, data.isActive,
        ],
      );
      await setTeacherUnits(tx, result.rows[0].id, data.unitIds);
      return result.rows[0].id;
    });
    const teacher = await getTeacher(db, user, id);
    await audit(db, user, 'create', 'teacher', id, null, teacher, data.unitIds[0] ?? null);
    return teacher;
  } catch (error) {
    throw friendlyDbError(error);
  }
}

export async function updateTeacher(
  db: Db,
  user: CurrentUser,
  id: string,
  body: Record<string, unknown>,
) {
  requireRole(user, ADMIN_ROLES);
  const institutionId = await institutionOrThrow(db, user);
  const before = (await getTeacher(db, user, id)) as Record<string, unknown>;
  const data = teacherPayload({ ...before, ...body });
  const visible = await visibleUnitIds(db, user);
  data.unitIds.forEach((unitId) => assertUnitVisible(visible, unitId));
  for (const unitId of data.unitIds) {
    await assertUnitInInstitution(db, institutionId, unitId);
  }
  try {
    await db.transaction(async (tx) => {
      await tx.query(
        `UPDATE teachers SET full_name=$1, nip=$2, nuptk=$3, phone_whatsapp=$4,
                email=$5, employment_status=$6, is_active=$7, updated_at=now()
         WHERE id=$8 AND institution_id=$9`,
        [
          data.fullName, data.nip, data.nuptk, data.phoneWhatsapp, data.email,
          data.employmentStatus, data.isActive, id, institutionId,
        ],
      );
      if (Array.isArray(body.unitIds)) await setTeacherUnits(tx, id, data.unitIds);
    });
    const teacher = await getTeacher(db, user, id);
    await audit(db, user, 'update', 'teacher', id, before, teacher, data.unitIds[0] ?? null);
    return teacher;
  } catch (error) {
    throw friendlyDbError(error);
  }
}

/* ---------------- Rombel ---------------- */

function classSelect(countHistoricalMembers = false): string {
  // Melihat tahun ajaran/semester lampau: anggota yang sudah moved karena
  // promosi tetap dihitung, agar rombel lama tidak tampak kosong.
  const memberStatus = countHistoricalMembers
    ? `cs.status IN ('active', 'moved')`
    : `cs.status = 'active'`;
  return `
  c.id, c.unit_id AS "unitId", u.name AS "unitName", u.level AS "unitLevel",
  c.academic_year_id AS "academicYearId", ay.name AS "academicYearName",
  c.name, c.grade_level AS "gradeLevel",
  c.homeroom_teacher_id AS "homeroomTeacherId", t.full_name AS "homeroomTeacherName",
  c.capacity,
  (SELECT count(*) FROM class_students cs WHERE cs.class_id = c.id AND ${memberStatus})::int AS "studentCount"`;
}
const CLASS_SELECT = classSelect();
const CLASS_FROM = `
  FROM classes c
  JOIN units u ON u.id = c.unit_id
  JOIN academic_years ay ON ay.id = c.academic_year_id
  LEFT JOIN teachers t ON t.id = c.homeroom_teacher_id`;

export async function listClasses(db: Db, user: CurrentUser, url: URL) {
  requireRole(user, READ_MASTER_ROLES);
  const institutionId = await institutionOrThrow(db, user);
  const visible = await visibleUnitIds(db, user);
  const params: unknown[] = [institutionId];
  const where = ['u.institution_id = $1'];
  if (visible !== null) {
    if (visible.length === 0) where.push('FALSE');
    else {
      params.push(visible);
      where.push(`c.unit_id = ANY($${params.length}::uuid[])`);
    }
  }
  const unitId = url.searchParams.get('unitId');
  if (unitId) {
    assertUnitVisible(visible, unitId);
    params.push(unitId);
    where.push(`c.unit_id = $${params.length}`);
  }
  // Filter tahun ajaran langsung, dan/atau semester terpilih (rombel tahun
  // ajaran semester itu). Keduanya ada -> irisan keduanya.
  const academicYearId = url.searchParams.get('academicYearId');
  if (academicYearId) {
    if (!isUuid(academicYearId)) {
      throw new ApiError(404, 'not_found', 'Tahun ajaran tidak ditemukan.');
    }
    const year = await db.query(
      'SELECT id FROM academic_years WHERE id = $1 AND institution_id = $2',
      [academicYearId, institutionId],
    );
    if (!year.rows[0]) {
      throw new ApiError(404, 'not_found', 'Tahun ajaran tidak ditemukan.');
    }
    params.push(academicYearId);
    where.push(`c.academic_year_id = $${params.length}`);
  }
  const semester = await resolveSemesterFromUrl(db, user, url);
  if (semester) {
    params.push(semester.academicYearId);
    where.push(`c.academic_year_id = $${params.length}`);
  }
  const q = url.searchParams.get('q')?.trim();
  if (q) {
    params.push(`%${q}%`);
    where.push(`c.name ILIKE $${params.length}`);
  }
  const paging = pageParams(url);
  const total = await db.query<{ count: string }>(
    `SELECT count(*) ${CLASS_FROM} WHERE ${where.join(' AND ')}`,
    params,
  );
  const rows = await db.query(
    `SELECT ${classSelect(Boolean(academicYearId || semester))} ${CLASS_FROM}
     WHERE ${where.join(' AND ')}
     ORDER BY u.level, c.grade_level, c.name
     LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, paging.pageSize, paging.offset],
  );
  return paged(rows.rows, Number(total.rows[0].count), paging);
}

const GRADE_RANGES: Record<string, [number, number]> = {
  MI: [1, 6],
  MTs: [7, 9],
  MA: [10, 12],
};

async function classPayload(
  db: Db,
  institutionId: string,
  body: Record<string, unknown>,
) {
  const unitId = requiredStr(body.unitId, 'unitId', 'Unit');
  const unit = await db.query<{ level: string }>(
    'SELECT level FROM units WHERE id = $1 AND institution_id = $2',
    [unitId, institutionId],
  );
  if (!unit.rows[0]) throw new ApiError(400, 'validation', 'Unit tidak ditemukan.');
  const gradeLevel = Number(body.gradeLevel);
  const [min, max] = GRADE_RANGES[unit.rows[0].level];
  if (!Number.isInteger(gradeLevel) || gradeLevel < min || gradeLevel > max) {
    throw new ApiError(
      400,
      'validation',
      `Tingkat kelas ${unit.rows[0].level} harus antara ${min} dan ${max}.`,
    );
  }
  let academicYearId = nullableStr(body.academicYearId);
  if (!academicYearId) {
    const active = await db.query<{ id: string }>(
      `SELECT id FROM academic_years
       WHERE institution_id = $1 AND is_active LIMIT 1`,
      [institutionId],
    );
    academicYearId = active.rows[0]?.id ?? null;
  }
  if (!academicYearId) {
    throw new ApiError(409, 'setup_required', 'Tahun ajaran aktif belum diatur.');
  }
  const academicYear = await db.query(
    'SELECT id FROM academic_years WHERE id = $1 AND institution_id = $2',
    [academicYearId, institutionId],
  );
  if (!academicYear.rows[0]) {
    throw new ApiError(400, 'validation', 'Tahun ajaran tidak ditemukan di lembaga ini.');
  }
  const homeroomTeacherId = nullableStr(body.homeroomTeacherId);
  if (homeroomTeacherId) {
    const teacher = await db.query(
      'SELECT id FROM teachers WHERE id = $1 AND institution_id = $2',
      [homeroomTeacherId, institutionId],
    );
    if (!teacher.rows[0]) {
      throw new ApiError(400, 'validation', 'Wali kelas tidak ditemukan di lembaga ini.');
    }
  }
  const capacity = body.capacity === '' || body.capacity == null ? null : Number(body.capacity);
  if (capacity !== null && (!Number.isInteger(capacity) || capacity <= 0)) {
    throw new ApiError(400, 'validation', 'Kapasitas rombel harus angka positif.');
  }
  return {
    unitId,
    academicYearId,
    name: requiredStr(body.name, 'name', 'Nama rombel'),
    gradeLevel,
    homeroomTeacherId,
    capacity,
  };
}

export async function getClass(db: Db, user: CurrentUser, id: string) {
  const visible = await visibleUnitIds(db, user);
  const result = await db.query(
    `SELECT ${CLASS_SELECT} ${CLASS_FROM} WHERE c.id = $1`,
    [id],
  );
  const row = result.rows[0] as Record<string, unknown> | undefined;
  if (!row) throw new ApiError(404, 'not_found', 'Rombel tidak ditemukan.');
  assertUnitVisible(visible, String(row.unitId));
  return row;
}

export async function createClass(
  db: Db,
  user: CurrentUser,
  body: Record<string, unknown>,
) {
  requireRole(user, [...ADMIN_ROLES, 'vice_curriculum']);
  const institutionId = await institutionOrThrow(db, user);
  const data = await classPayload(db, institutionId, body);
  assertUnitVisible(await visibleUnitIds(db, user), data.unitId);
  try {
    const result = await db.query<{ id: string }>(
      `INSERT INTO classes (unit_id, academic_year_id, name, grade_level, homeroom_teacher_id, capacity)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [
        data.unitId, data.academicYearId, data.name, data.gradeLevel,
        data.homeroomTeacherId, data.capacity,
      ],
    );
    const klass = await getClass(db, user, result.rows[0].id);
    await audit(db, user, 'create', 'class', result.rows[0].id, null, klass, data.unitId);
    return klass;
  } catch (error) {
    throw friendlyDbError(error);
  }
}

export async function updateClass(
  db: Db,
  user: CurrentUser,
  id: string,
  body: Record<string, unknown>,
) {
  requireRole(user, [...ADMIN_ROLES, 'vice_curriculum']);
  const institutionId = await institutionOrThrow(db, user);
  const before = (await getClass(db, user, id)) as Record<string, unknown>;
  const data = await classPayload(db, institutionId, { ...before, ...body });
  assertUnitVisible(await visibleUnitIds(db, user), data.unitId);
  try {
    await db.query(
      `UPDATE classes SET unit_id=$1, academic_year_id=$2, name=$3, grade_level=$4,
              homeroom_teacher_id=$5, capacity=$6, updated_at=now() WHERE id=$7`,
      [
        data.unitId, data.academicYearId, data.name, data.gradeLevel,
        data.homeroomTeacherId, data.capacity, id,
      ],
    );
    const klass = await getClass(db, user, id);
    await audit(db, user, 'update', 'class', id, before, klass, data.unitId);
    return klass;
  } catch (error) {
    throw friendlyDbError(error);
  }
}

/* ---------------- Mata pelajaran ---------------- */

const SUBJECT_SELECT = `
  id, institution_id AS "institutionId", code, name, category, levels,
  is_active AS "isActive", created_at AS "createdAt", updated_at AS "updatedAt"`;

export async function listSubjects(db: Db, user: CurrentUser, url: URL) {
  requireRole(user, READ_MASTER_ROLES);
  const institutionId = await institutionOrThrow(db, user);
  const params: unknown[] = [institutionId];
  const where = ['institution_id = $1'];
  const category = url.searchParams.get('category');
  if (category) {
    params.push(category);
    where.push(`category = $${params.length}`);
  }
  const level = url.searchParams.get('level');
  if (level) {
    params.push(level);
    where.push(`$${params.length} = ANY(levels)`);
  }
  const q = url.searchParams.get('q')?.trim();
  if (q) {
    params.push(`%${q}%`);
    where.push(`(name ILIKE $${params.length} OR code ILIKE $${params.length})`);
  }
  const paging = pageParams(url);
  const total = await db.query<{ count: string }>(
    `SELECT count(*) FROM subjects WHERE ${where.join(' AND ')}`,
    params,
  );
  const rows = await db.query(
    `SELECT ${SUBJECT_SELECT} FROM subjects WHERE ${where.join(' AND ')}
     ORDER BY CASE category WHEN 'pai' THEN 1 WHEN 'general' THEN 2 ELSE 3 END, name
     LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, paging.pageSize, paging.offset],
  );
  return paged(rows.rows, Number(total.rows[0].count), paging);
}

function subjectPayload(body: Record<string, unknown>) {
  const category = str(body.category) || 'general';
  if (!['pai', 'general', 'local', 'program'].includes(category)) {
    throw new ApiError(400, 'validation', 'Kategori mata pelajaran tidak valid.');
  }
  const levels = Array.isArray(body.levels)
    ? body.levels.filter((value) => ['MI', 'MTs', 'MA'].includes(String(value)))
    : ['MI', 'MTs', 'MA'];
  if (levels.length === 0) {
    throw new ApiError(400, 'validation', 'Pilih minimal satu jenjang.');
  }
  return {
    code: requiredStr(body.code, 'code', 'Kode mata pelajaran').toUpperCase(),
    name: requiredStr(body.name, 'name', 'Nama mata pelajaran'),
    category,
    levels,
    isActive: body.isActive === undefined ? true : Boolean(body.isActive),
  };
}

export async function createSubject(
  db: Db,
  user: CurrentUser,
  body: Record<string, unknown>,
) {
  requireRole(user, [...ADMIN_ROLES, 'vice_curriculum']);
  const institutionId = await institutionOrThrow(db, user);
  const data = subjectPayload(body);
  try {
    const result = await db.query(
      `INSERT INTO subjects (institution_id, code, name, category, levels, is_active)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING ${SUBJECT_SELECT}`,
      [institutionId, data.code, data.name, data.category, data.levels, data.isActive],
    );
    await audit(db, user, 'create', 'subject', String((result.rows[0] as { id: string }).id), null, result.rows[0]);
    return result.rows[0];
  } catch (error) {
    throw friendlyDbError(error);
  }
}

export async function updateSubject(
  db: Db,
  user: CurrentUser,
  id: string,
  body: Record<string, unknown>,
) {
  requireRole(user, [...ADMIN_ROLES, 'vice_curriculum']);
  const institutionId = await institutionOrThrow(db, user);
  const before = await db.query<Record<string, unknown>>(
    `SELECT ${SUBJECT_SELECT} FROM subjects WHERE id = $1 AND institution_id = $2`,
    [id, institutionId],
  );
  if (!before.rows[0]) {
    throw new ApiError(404, 'not_found', 'Mata pelajaran tidak ditemukan.');
  }
  const data = subjectPayload({ ...before.rows[0], ...body });
  try {
    const result = await db.query(
      `UPDATE subjects SET code=$1, name=$2, category=$3, levels=$4,
              is_active=$5, updated_at=now() WHERE id=$6
       RETURNING ${SUBJECT_SELECT}`,
      [data.code, data.name, data.category, data.levels, data.isActive, id],
    );
    await audit(db, user, 'update', 'subject', id, before.rows[0], result.rows[0]);
    return result.rows[0];
  } catch (error) {
    throw friendlyDbError(error);
  }
}
