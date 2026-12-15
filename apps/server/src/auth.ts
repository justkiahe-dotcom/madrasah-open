import crypto from 'node:crypto';
import type http from 'node:http';
import type { Db } from './db';
import { ApiError, clientIp } from './http';

export type Role =
  | 'system_admin'
  | 'madrasah_admin'
  | 'principal'
  | 'vice_curriculum'
  | 'teacher'
  | 'student'
  | 'guardian'
  | 'treasurer';

export const ROLE_LABELS: Record<Role, string> = {
  system_admin: 'Admin Sistem',
  madrasah_admin: 'Admin Madrasah',
  principal: 'Kepala Madrasah',
  vice_curriculum: 'Wakil Kurikulum',
  teacher: 'Guru',
  student: 'Siswa',
  guardian: 'Orang Tua/Wali',
  treasurer: 'Bendahara',
};

export interface CurrentUser {
  id: string;
  institutionId: string | null;
  unitId: string | null;
  username: string;
  displayName: string;
  role: Role;
  mustChangePassword: boolean;
  sessionId: string;
}

export const SESSION_COOKIE = 'lms_session';
const MAX_FAILED_PER_USERNAME = 5;
const MAX_FAILED_PER_IP = 20;
const RATE_WINDOW_MINUTES = 15;

// Format hash sama dengan seed: scrypt$salt-base64(16 byte)$hash-base64(64 byte),
// parameter scrypt bawaan Node (N=16384, r=8, p=1).
export function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16);
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, 64, (error, key) => {
      if (error) reject(error);
      else resolve(`scrypt$${salt.toString('base64')}$${key.toString('base64')}`);
    });
  });
}

export function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return Promise.resolve(false);
  const salt = Buffer.from(parts[1], 'base64');
  const expected = Buffer.from(parts[2], 'base64');
  if (salt.length === 0 || expected.length === 0) return Promise.resolve(false);
  return new Promise((resolve) => {
    crypto.scrypt(password, salt, expected.length, (error, key) => {
      if (error) resolve(false);
      else resolve(key.length === expected.length && crypto.timingSafeEqual(key, expected));
    });
  });
}

export function validatePassword(password: unknown): string {
  if (typeof password !== 'string' || password.length < 8) {
    throw new ApiError(400, 'validation', 'Kata sandi minimal 8 karakter.', {
      password: 'Minimal 8 karakter.',
    });
  }
  if (password.length > 200) {
    throw new ApiError(400, 'validation', 'Kata sandi terlalu panjang.');
  }
  return password;
}

function tokenHash(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function sessionCookie(
  token: string,
  ttlDays: number,
  secure: boolean,
): string {
  const maxAge = Math.round(ttlDays * 24 * 60 * 60);
  return [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAge}`,
    secure ? 'Secure' : '',
  ]
    .filter(Boolean)
    .join('; ');
}

export function clearedSessionCookie(secure: boolean): string {
  return [
    `${SESSION_COOKIE}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
    secure ? 'Secure' : '',
  ]
    .filter(Boolean)
    .join('; ');
}

function cookieValue(req: http.IncomingMessage, name: string): string | null {
  const header = req.headers.cookie;
  if (!header) return null;
  for (const part of header.split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) {
      try {
        return decodeURIComponent(rest.join('='));
      } catch {
        return rest.join('=');
      }
    }
  }
  return null;
}

export function isSecureRequest(
  req: http.IncomingMessage,
  configSecure: boolean,
  trustProxy = false,
): boolean {
  if (configSecure) return true;
  if (!trustProxy) return false;
  const proto = req.headers['x-forwarded-proto'];
  return typeof proto === 'string' && proto.split(',')[0].trim() === 'https';
}

interface UserRow {
  id: string;
  institution_id: string | null;
  unit_id: string | null;
  username: string;
  display_name: string;
  role: Role;
  must_change_password: boolean;
  password_hash: string;
  is_active: boolean;
}

function toCurrentUser(row: UserRow, sessionId: string): CurrentUser {
  return {
    id: row.id,
    institutionId: row.institution_id,
    unitId: row.unit_id,
    username: row.username,
    displayName: row.display_name,
    role: row.role,
    mustChangePassword: row.must_change_password,
    sessionId,
  };
}

export function publicUser(user: CurrentUser): Record<string, unknown> {
  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    role: user.role,
    roleLabel: ROLE_LABELS[user.role],
    institutionId: user.institutionId,
    unitId: user.unitId,
    mustChangePassword: user.mustChangePassword,
  };
}

async function assertNotRateLimited(
  db: Db,
  usernameLower: string,
  ip: string,
): Promise<void> {
  const result = await db.query<{ by_username: string; by_ip: string }>(
    `SELECT
       count(*) FILTER (WHERE username_lower = $1) AS by_username,
       count(*) FILTER (WHERE ip_address = $2) AS by_ip
     FROM login_attempts
     WHERE success = FALSE
       AND created_at > now() - ($3 || ' minutes')::interval`,
    [usernameLower, ip, String(RATE_WINDOW_MINUTES)],
  );
  const byUsername = Number(result.rows[0]?.by_username ?? 0);
  const byIp = Number(result.rows[0]?.by_ip ?? 0);
  if (byUsername >= MAX_FAILED_PER_USERNAME || byIp >= MAX_FAILED_PER_IP) {
    throw new ApiError(
      429,
      'too_many_attempts',
      'Terlalu banyak percobaan masuk yang gagal. Tunggu 15 menit lalu coba lagi.',
    );
  }
}

export async function login(
  db: Db,
  req: http.IncomingMessage,
  usernameInput: unknown,
  passwordInput: unknown,
  ttlDays: number,
  trustProxy = false,
): Promise<{ user: CurrentUser; token: string }> {
  const username = typeof usernameInput === 'string' ? usernameInput.trim() : '';
  const password = typeof passwordInput === 'string' ? passwordInput : '';
  if (!username || !password) {
    throw new ApiError(400, 'validation', 'Nama pengguna dan kata sandi wajib diisi.');
  }
  const ip = clientIp(req, trustProxy);
  const usernameLower = username.toLowerCase();
  await assertNotRateLimited(db, usernameLower, ip);

  const result = await db.query<UserRow>(
    `SELECT id, institution_id, unit_id, username, display_name, role,
            must_change_password, password_hash, is_active
     FROM users WHERE lower(username) = $1
     ORDER BY institution_id NULLS FIRST LIMIT 1`,
    [usernameLower],
  );
  const row = result.rows[0];
  // Verifikasi tetap dijalankan terhadap hash dummy bila pengguna tidak ada,
  // agar waktu respons tidak membocorkan keberadaan nama pengguna.
  const dummyHash =
    'scrypt$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==';
  const passwordOk = await verifyPassword(password, row?.password_hash ?? dummyHash);
  const ok = Boolean(row && row.is_active && passwordOk);

  await db.query(
    'INSERT INTO login_attempts (username_lower, ip_address, success) VALUES ($1, $2, $3)',
    [usernameLower, ip, ok],
  );
  if (!ok || !row) {
    throw new ApiError(401, 'invalid_credentials', 'Nama pengguna atau kata sandi salah.');
  }

  const token = crypto.randomBytes(32).toString('base64url');
  const session = await db.query<{ id: string }>(
    `INSERT INTO sessions (user_id, token_hash, expires_at, ip_address, user_agent)
     VALUES ($1, $2, now() + ($3 || ' days')::interval, $4, $5)
     RETURNING id`,
    [row.id, tokenHash(token), String(ttlDays), ip, req.headers['user-agent'] ?? null],
  );
  await db.query('UPDATE users SET last_login_at = now() WHERE id = $1', [row.id]);
  return { user: toCurrentUser(row, session.rows[0].id), token };
}

export async function currentUser(
  db: Db,
  req: http.IncomingMessage,
): Promise<CurrentUser | null> {
  const token = cookieValue(req, SESSION_COOKIE);
  if (!token) return null;
  const result = await db.query<UserRow & { session_id: string; last_seen_at: string }>(
    `SELECT u.id, u.institution_id, u.unit_id, u.username, u.display_name,
            u.role, u.must_change_password, u.password_hash, u.is_active,
            s.id AS session_id, s.last_seen_at
     FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now()`,
    [tokenHash(token)],
  );
  const row = result.rows[0];
  if (!row || !row.is_active) return null;
  if (Date.now() - new Date(row.last_seen_at).getTime() > 5 * 60 * 1000) {
    await db.query(
      `UPDATE sessions SET last_seen_at = now()
       WHERE id = $1 AND last_seen_at < now() - interval '5 minutes'`,
      [row.session_id],
    );
  }
  return toCurrentUser(row, row.session_id);
}

export async function requireUser(
  db: Db,
  req: http.IncomingMessage,
  options: { allowMustChangePassword?: boolean } = {},
): Promise<CurrentUser> {
  const user = await currentUser(db, req);
  if (!user) {
    throw new ApiError(401, 'unauthorized', 'Silakan masuk terlebih dahulu.');
  }
  if (user.mustChangePassword && !options.allowMustChangePassword) {
    throw new ApiError(
      403,
      'password_change_required',
      'Kata sandi awal wajib diganti sebelum melanjutkan.',
    );
  }
  return user;
}

export function requireRole(user: CurrentUser, roles: Role[]): void {
  if (!roles.includes(user.role)) {
    throw new ApiError(403, 'forbidden', 'Peran Anda tidak diizinkan melakukan tindakan ini.');
  }
}

export async function logout(db: Db, user: CurrentUser): Promise<void> {
  await db.query('UPDATE sessions SET revoked_at = now() WHERE id = $1', [
    user.sessionId,
  ]);
}

export async function changePassword(
  db: Db,
  user: CurrentUser,
  currentPasswordInput: unknown,
  newPasswordInput: unknown,
): Promise<void> {
  const currentPassword =
    typeof currentPasswordInput === 'string' ? currentPasswordInput : '';
  const newPassword = validatePassword(newPasswordInput);
  if (newPassword === currentPassword) {
    throw new ApiError(400, 'validation', 'Kata sandi baru harus berbeda dari kata sandi lama.');
  }
  const result = await db.query<{ password_hash: string }>(
    'SELECT password_hash FROM users WHERE id = $1',
    [user.id],
  );
  const ok = await verifyPassword(currentPassword, result.rows[0]?.password_hash ?? '');
  if (!ok) {
    throw new ApiError(401, 'invalid_credentials', 'Kata sandi saat ini salah.');
  }
  const hash = await hashPassword(newPassword);
  await db.transaction(async (tx) => {
    await tx.query(
      `UPDATE users SET password_hash = $1, must_change_password = FALSE,
              updated_at = now() WHERE id = $2`,
      [hash, user.id],
    );
    // Cabut sesi lain; sesi yang sedang dipakai tetap hidup.
    await tx.query(
      `UPDATE sessions SET revoked_at = now()
       WHERE user_id = $1 AND id <> $2 AND revoked_at IS NULL`,
      [user.id, user.sessionId],
    );
    await tx.query(
      `INSERT INTO audit_logs (institution_id, unit_id, actor_user_id, action, entity_type, entity_id)
       VALUES ($1, $2, $3::uuid, 'change_password', 'user', $3::text)`,
      [user.institutionId, user.unitId, user.id],
    );
  });
}

/** Lembaga efektif: milik pengguna, atau satu-satunya lembaga di instalasi. */
export async function resolveInstitutionId(
  db: Db,
  user: CurrentUser,
): Promise<string | null> {
  if (user.institutionId) return user.institutionId;
  const result = await db.query<{ id: string }>(
    'SELECT id FROM institutions ORDER BY created_at LIMIT 2',
  );
  return result.rows.length === 1 ? result.rows[0].id : null;
}

export async function audit(
  db: Db,
  user: CurrentUser,
  action: string,
  entityType: string,
  entityId: string | null,
  before: unknown,
  after: unknown,
  unitId: string | null = user.unitId,
): Promise<void> {
  await db.query(
    `INSERT INTO audit_logs
       (institution_id, unit_id, actor_user_id, action, entity_type, entity_id, before_data, after_data)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb)`,
    [
      user.institutionId,
      unitId,
      user.id,
      action,
      entityType,
      entityId,
      before === null || before === undefined ? null : JSON.stringify(before),
      after === null || after === undefined ? null : JSON.stringify(after),
    ],
  );
}
