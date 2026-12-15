import crypto from 'node:crypto';
import {
  hashPassword,
  requireRole,
  ROLE_LABELS,
  validatePassword,
  type CurrentUser,
  type Role,
} from './auth';
import type { Db } from './db';
import { ApiError } from './http';
import {
  ADMIN_ROLES,
  assertUnitInInstitution,
  assertUnitVisible,
  friendlyDbError,
  institutionOrThrow,
  isUuid,
  nullableStr,
  pageParams,
  paged,
  requiredStr,
  str,
  visibleUnitIds,
} from './master';

const MANAGEABLE_ROLES: Role[] = [
  'madrasah_admin',
  'principal',
  'vice_curriculum',
  'teacher',
  'student',
  'guardian',
  'treasurer',
];
const UNIT_ROLES: Role[] = ['principal', 'vice_curriculum', 'treasurer', 'student'];
const ACCOUNT_SELECT = `
  u.id, u.institution_id AS "institutionId", u.unit_id AS "unitId",
  un.name AS "unitName", u.username, u.email,
  u.display_name AS "displayName", u.role,
  u.is_active AS "isActive", u.must_change_password AS "mustChangePassword",
  u.last_login_at AS "lastLoginAt", u.created_at AS "createdAt",
  u.updated_at AS "updatedAt",
  t.id AS "teacherId", t.full_name AS "teacherName",
  s.id AS "studentId", s.full_name AS "studentName",
  g.id AS "guardianId", g.full_name AS "guardianName",
  (SELECT count(*) FROM sessions ses
    WHERE ses.user_id = u.id AND ses.revoked_at IS NULL AND ses.expires_at > now())::int
    AS "activeSessions"`;
const ACCOUNT_FROM = `
  FROM users u
  LEFT JOIN units un ON un.id = u.unit_id
  LEFT JOIN teachers t ON t.user_id = u.id
  LEFT JOIN students s ON s.user_id = u.id
  LEFT JOIN guardians g ON g.user_id = u.id`;

interface AccountRow extends Record<string, unknown> {
  id: string;
  institutionId: string | null;
  unitId: string | null;
  username: string;
  displayName: string;
  role: Role;
  isActive: boolean;
  teacherId: string | null;
  studentId: string | null;
  guardianId: string | null;
}

function temporaryPassword(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  return Array.from({ length: 14 }, () => alphabet[crypto.randomInt(alphabet.length)]).join('');
}

function validUsername(value: unknown): string {
  const username = requiredStr(value, 'username', 'Nama pengguna');
  if (!/^[A-Za-z0-9._-]{3,64}$/.test(username)) {
    throw new ApiError(
      400,
      'validation',
      'Nama pengguna harus 3-64 karakter huruf, angka, titik, garis bawah, atau strip.',
      { username: 'Format nama pengguna tidak valid.' },
    );
  }
  return username;
}

function validRole(actor: CurrentUser, value: unknown): Role {
  const role = str(value) as Role;
  const allowed = actor.role === 'system_admin' ? [...MANAGEABLE_ROLES, 'system_admin' as Role] : MANAGEABLE_ROLES;
  if (!allowed.includes(role)) {
    throw new ApiError(400, 'validation', 'Peran akun tidak valid.', {
      role: 'Peran tidak valid.',
    });
  }
  return role;
}

async function auditAccount(
  db: Db,
  actor: CurrentUser,
  institutionId: string,
  action: string,
  accountId: string,
  before: unknown,
  after: unknown,
  unitId: string | null,
): Promise<void> {
  await db.query(
    `INSERT INTO audit_logs
       (institution_id, unit_id, actor_user_id, action, entity_type, entity_id, before_data, after_data)
     VALUES ($1, $2, $3, $4, 'user', $5, $6::jsonb, $7::jsonb)`,
    [
      institutionId,
      unitId,
      actor.id,
      action,
      accountId,
      before ? JSON.stringify(before) : null,
      after ? JSON.stringify(after) : null,
    ],
  );
}

async function accountOrThrow(
  db: Db,
  actor: CurrentUser,
  institutionId: string,
  id: string,
): Promise<AccountRow> {
  if (!isUuid(id)) throw new ApiError(404, 'not_found', 'Akun tidak ditemukan.');
  const result = await db.query<AccountRow>(
    `SELECT ${ACCOUNT_SELECT} ${ACCOUNT_FROM}
     WHERE u.id = $1 AND (u.institution_id = $2 OR ($3 AND u.institution_id IS NULL))`,
    [id, institutionId, actor.role === 'system_admin'],
  );
  const account = result.rows[0];
  if (!account) throw new ApiError(404, 'not_found', 'Akun tidak ditemukan.');
  if (actor.role !== 'system_admin' && account.role === 'system_admin') {
    throw new ApiError(403, 'forbidden', 'Akun admin sistem tidak bisa diubah admin madrasah.');
  }
  if (actor.unitId && account.unitId && account.unitId !== actor.unitId) {
    throw new ApiError(403, 'forbidden', 'Akun ini di luar unit Anda.');
  }
  return account;
}

async function validateUnit(
  db: Db,
  actor: CurrentUser,
  institutionId: string,
  role: Role,
  unitIdInput: unknown,
): Promise<string | null> {
  let unitId = nullableStr(unitIdInput);
  if (actor.unitId && UNIT_ROLES.includes(role)) unitId = actor.unitId;
  if (role === 'system_admin' || role === 'guardian') return null;
  if (unitId) {
    assertUnitVisible(await visibleUnitIds(db, actor), unitId);
    await assertUnitInInstitution(db, institutionId, unitId);
  }
  return unitId;
}

async function validateLink(
  db: Db,
  institutionId: string,
  role: Role,
  body: Record<string, unknown>,
  currentUserId: string | null,
): Promise<{ teacherId: string | null; studentId: string | null; guardianId: string | null; unitId?: string }> {
  const teacherId = nullableStr(body.teacherId);
  const studentId = nullableStr(body.studentId);
  const guardianId = nullableStr(body.guardianId);
  const links = [teacherId, studentId, guardianId].filter(Boolean);
  if (links.length > 1) {
    throw new ApiError(400, 'validation', 'Akun hanya bisa ditautkan ke satu data guru, siswa, atau orang tua.');
  }
  if (teacherId) {
    if (role !== 'teacher') throw new ApiError(400, 'validation', 'Data guru hanya bisa ditautkan ke akun guru.');
    const result = await db.query<{ user_id: string | null }>(
      'SELECT user_id FROM teachers WHERE id = $1 AND institution_id = $2',
      [teacherId, institutionId],
    );
    if (!result.rows[0]) throw new ApiError(400, 'validation', 'Data guru tidak ditemukan di lembaga ini.');
    if (result.rows[0].user_id && result.rows[0].user_id !== currentUserId) {
      throw new ApiError(409, 'conflict', 'Data guru sudah terhubung ke akun lain.');
    }
  }
  if (studentId) {
    if (role !== 'student') throw new ApiError(400, 'validation', 'Data siswa hanya bisa ditautkan ke akun siswa.');
    const result = await db.query<{ user_id: string | null; unit_id: string }>(
      `SELECT s.user_id, s.unit_id FROM students s
       JOIN units u ON u.id = s.unit_id
       WHERE s.id = $1 AND u.institution_id = $2`,
      [studentId, institutionId],
    );
    if (!result.rows[0]) throw new ApiError(400, 'validation', 'Data siswa tidak ditemukan di lembaga ini.');
    if (result.rows[0].user_id && result.rows[0].user_id !== currentUserId) {
      throw new ApiError(409, 'conflict', 'Data siswa sudah terhubung ke akun lain.');
    }
    return { teacherId, studentId, guardianId, unitId: result.rows[0].unit_id };
  }
  if (guardianId) {
    if (role !== 'guardian') throw new ApiError(400, 'validation', 'Data orang tua hanya bisa ditautkan ke akun orang tua.');
    const result = await db.query<{ user_id: string | null }>(
      'SELECT user_id FROM guardians WHERE id = $1 AND institution_id = $2',
      [guardianId, institutionId],
    );
    if (!result.rows[0]) throw new ApiError(400, 'validation', 'Data orang tua tidak ditemukan di lembaga ini.');
    if (result.rows[0].user_id && result.rows[0].user_id !== currentUserId) {
      throw new ApiError(409, 'conflict', 'Data orang tua sudah terhubung ke akun lain.');
    }
  }
  return { teacherId, studentId, guardianId };
}

async function setLink(
  db: Db,
  userId: string,
  link: { teacherId: string | null; studentId: string | null; guardianId: string | null },
): Promise<void> {
  await db.query('UPDATE teachers SET user_id = NULL WHERE user_id = $1', [userId]);
  await db.query('UPDATE students SET user_id = NULL WHERE user_id = $1', [userId]);
  await db.query('UPDATE guardians SET user_id = NULL WHERE user_id = $1', [userId]);
  if (link.teacherId) await db.query('UPDATE teachers SET user_id = $1 WHERE id = $2', [userId, link.teacherId]);
  if (link.studentId) await db.query('UPDATE students SET user_id = $1 WHERE id = $2', [userId, link.studentId]);
  if (link.guardianId) await db.query('UPDATE guardians SET user_id = $1 WHERE id = $2', [userId, link.guardianId]);
}

function withRoleLabel(row: AccountRow): AccountRow {
  return { ...row, roleLabel: ROLE_LABELS[row.role] };
}

export async function listAccounts(db: Db, actor: CurrentUser, url: URL) {
  requireRole(actor, ADMIN_ROLES);
  const institutionId = await institutionOrThrow(db, actor);
  const params: unknown[] = [institutionId, actor.role === 'system_admin'];
  const where = ['(u.institution_id = $1 OR ($2 AND u.institution_id IS NULL))'];
  if (actor.unitId) {
    params.push(actor.unitId);
    where.push(`(u.unit_id = $${params.length} OR u.unit_id IS NULL)`);
  }
  const role = url.searchParams.get('role');
  if (role) {
    params.push(role);
    where.push(`u.role = $${params.length}`);
  }
  const active = url.searchParams.get('isActive');
  if (active === 'true' || active === 'false') {
    params.push(active === 'true');
    where.push(`u.is_active = $${params.length}`);
  }
  const q = url.searchParams.get('q')?.trim();
  if (q) {
    params.push(`%${q.replace(/[%_\\]/g, '\\$&')}%`);
    where.push(`(u.username ILIKE $${params.length} ESCAPE '\\' OR u.display_name ILIKE $${params.length} ESCAPE '\\')`);
  }
  const paging = pageParams(url);
  const total = await db.query<{ count: string }>(
    `SELECT count(*) FROM users u WHERE ${where.join(' AND ')}`,
    params,
  );
  const rows = await db.query<AccountRow>(
    `SELECT ${ACCOUNT_SELECT} ${ACCOUNT_FROM}
     WHERE ${where.join(' AND ')}
     ORDER BY u.is_active DESC, u.display_name, u.username
     LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, paging.pageSize, paging.offset],
  );
  return paged(rows.rows.map(withRoleLabel), Number(total.rows[0].count), paging);
}

export async function createAccount(db: Db, actor: CurrentUser, body: Record<string, unknown>) {
  requireRole(actor, ADMIN_ROLES);
  const institutionId = await institutionOrThrow(db, actor);
  const role = validRole(actor, body.role);
  const username = validUsername(body.username);
  const displayName = requiredStr(body.displayName, 'displayName', 'Nama tampil');
  const email = nullableStr(body.email);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new ApiError(400, 'validation', 'Alamat email tidak valid.', { email: 'Email tidak valid.' });
  }
  const link = await validateLink(db, institutionId, role, body, null);
  const unitId = await validateUnit(db, actor, institutionId, role, link.unitId ?? body.unitId);
  const generated = !str(body.password);
  const password = generated ? temporaryPassword() : validatePassword(body.password);
  if (['system_admin', 'madrasah_admin'].includes(role) && password.length < 12) {
    throw new ApiError(400, 'validation', 'Kata sandi admin minimal 12 karakter.');
  }
  const passwordHash = await hashPassword(password);
  try {
    const id = await db.transaction(async (tx) => {
      const result = await tx.query<{ id: string }>(
        `INSERT INTO users
           (institution_id, unit_id, username, email, password_hash, display_name, role, must_change_password)
         VALUES ($1, $2, $3, $4, $5, $6, $7, TRUE)
         RETURNING id`,
        [
          role === 'system_admin' ? null : institutionId,
          unitId,
          username,
          email,
          passwordHash,
          displayName,
          role,
        ],
      );
      await setLink(tx, result.rows[0].id, link);
      return result.rows[0].id;
    });
    const account = withRoleLabel(await accountOrThrow(db, actor, institutionId, id));
    await auditAccount(db, actor, institutionId, 'create_account', id, null, account, unitId);
    return generated ? { ...account, temporaryPassword: password } : account;
  } catch (error) {
    throw friendlyDbError(error);
  }
}

async function assertNotLastAdmin(db: Db, institutionId: string, account: AccountRow): Promise<void> {
  if (!['system_admin', 'madrasah_admin'].includes(account.role) || !account.isActive) return;
  const result = await db.query<{ count: string }>(
    `SELECT count(*) FROM users
     WHERE is_active AND role IN ('system_admin', 'madrasah_admin')
       AND (institution_id = $1 OR institution_id IS NULL) AND id <> $2`,
    [institutionId, account.id],
  );
  if (Number(result.rows[0].count) === 0) {
    throw new ApiError(409, 'last_admin', 'Akun admin aktif terakhir tidak bisa dinonaktifkan atau diturunkan perannya.');
  }
}

export async function updateAccount(
  db: Db,
  actor: CurrentUser,
  id: string,
  body: Record<string, unknown>,
) {
  requireRole(actor, ADMIN_ROLES);
  const institutionId = await institutionOrThrow(db, actor);
  const before = await accountOrThrow(db, actor, institutionId, id);
  const role = body.role === undefined ? before.role : validRole(actor, body.role);
  const displayName = requiredStr(body.displayName ?? before.displayName, 'displayName', 'Nama tampil');
  const email = body.email === undefined ? (before.email as string | null) : nullableStr(body.email);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new ApiError(400, 'validation', 'Alamat email tidak valid.', { email: 'Email tidak valid.' });
  }
  const isActive = body.isActive === undefined ? before.isActive : Boolean(body.isActive);
  if (id === actor.id && (!isActive || role !== before.role)) {
    throw new ApiError(409, 'self_account', 'Akun sendiri tidak bisa dinonaktifkan atau diubah perannya dari sini.');
  }
  if (!isActive || !['system_admin', 'madrasah_admin'].includes(role)) {
    await assertNotLastAdmin(db, institutionId, before);
  }
  const hasLinkInput = ['teacherId', 'studentId', 'guardianId'].some((key) => key in body);
  const link = hasLinkInput
    ? await validateLink(db, institutionId, role, body, id)
    : {
        teacherId: role === 'teacher' ? before.teacherId : null,
        studentId: role === 'student' ? before.studentId : null,
        guardianId: role === 'guardian' ? before.guardianId : null,
      };
  const unitId = await validateUnit(
    db,
    actor,
    institutionId,
    role,
    link.unitId ?? (body.unitId === undefined ? before.unitId : body.unitId),
  );
  try {
    await db.transaction(async (tx) => {
      await tx.query(
        `UPDATE users SET institution_id = $1, unit_id = $2, email = $3,
                display_name = $4, role = $5, is_active = $6, updated_at = now()
         WHERE id = $7`,
        [
          role === 'system_admin' ? null : institutionId,
          unitId,
          email,
          displayName,
          role,
          isActive,
          id,
        ],
      );
      await setLink(tx, id, link);
      if (!isActive) {
        await tx.query(
          'UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL',
          [id],
        );
      }
    });
    const account = withRoleLabel(await accountOrThrow(db, actor, institutionId, id));
    await auditAccount(db, actor, institutionId, 'update_account', id, before, account, unitId);
    return account;
  } catch (error) {
    throw friendlyDbError(error);
  }
}

export async function resetAccountPassword(
  db: Db,
  actor: CurrentUser,
  id: string,
  body: Record<string, unknown>,
) {
  requireRole(actor, ADMIN_ROLES);
  const institutionId = await institutionOrThrow(db, actor);
  const before = await accountOrThrow(db, actor, institutionId, id);
  const generated = !str(body.password);
  const password = generated ? temporaryPassword() : validatePassword(body.password);
  if (['system_admin', 'madrasah_admin'].includes(before.role) && password.length < 12) {
    throw new ApiError(400, 'validation', 'Kata sandi admin minimal 12 karakter.');
  }
  const passwordHash = await hashPassword(password);
  await db.transaction(async (tx) => {
    await tx.query(
      `UPDATE users SET password_hash = $1, must_change_password = TRUE, updated_at = now()
       WHERE id = $2`,
      [passwordHash, id],
    );
    await tx.query(
      'UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL',
      [id],
    );
  });
  const account = withRoleLabel(await accountOrThrow(db, actor, institutionId, id));
  await auditAccount(db, actor, institutionId, 'reset_account_password', id, before, account, before.unitId);
  return generated ? { ...account, temporaryPassword: password } : account;
}

export async function revokeAccountSessions(db: Db, actor: CurrentUser, id: string) {
  requireRole(actor, ADMIN_ROLES);
  const institutionId = await institutionOrThrow(db, actor);
  const before = await accountOrThrow(db, actor, institutionId, id);
  const result = await db.query(
    'UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL',
    [id],
  );
  const account = withRoleLabel(await accountOrThrow(db, actor, institutionId, id));
  await auditAccount(db, actor, institutionId, 'revoke_account_sessions', id, before, account, before.unitId);
  return { ...account, revokedSessions: result.rowCount ?? 0 };
}
