import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { PGlite } from '@electric-sql/pglite';

const require = createRequire(import.meta.url);
const {
  createAccount,
  listAccounts,
  resetAccountPassword,
  revokeAccountSessions,
  updateAccount,
} = require('../dist/accounts');
const { verifyPassword } = require('../dist/auth');
const { createInitialSetup } = require('../dist/setup');

const serverDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function adapter(pglite) {
  const db = {
    async query(text, params = []) {
      const result = await pglite.query(text, params);
      return { rows: result.rows, rowCount: result.affectedRows ?? result.rows.length };
    },
    async transaction(fn) {
      await pglite.query('BEGIN');
      try {
        const result = await fn(db);
        await pglite.query('COMMIT');
        return result;
      } catch (error) {
        await pglite.query('ROLLBACK');
        throw error;
      }
    },
  };
  return db;
}

test('admin mengelola akun guru, reset kata sandi, nonaktifkan, dan cabut sesi', async () => {
  const pglite = new PGlite();
  const files = fs
    .readdirSync(path.join(serverDir, 'migrations'))
    .filter((name) => /^\d+_.+\.sql$/.test(name))
    .sort();
  for (const file of files) {
    await pglite.exec(fs.readFileSync(path.join(serverDir, 'migrations', file), 'utf8'));
  }
  const db = adapter(pglite);
  const setup = await createInitialSetup(db, {
    institutionName: 'Yayasan Akun',
    unitLevel: 'MTs',
    unitName: 'MTs Akun',
    unitCode: 'MTS',
    adminUsername: 'admin.akun',
    adminDisplayName: 'Admin Akun',
    adminPassword: 'kata-sandi-admin-akun',
  });
  const admin = {
    id: setup.adminUserId,
    institutionId: setup.institutionId,
    unitId: null,
    username: 'admin.akun',
    displayName: 'Admin Akun',
    role: 'madrasah_admin',
    mustChangePassword: false,
    sessionId: '00000000-0000-4000-8000-000000000001',
  };
  const teacher = await db.query(
    `INSERT INTO teachers (institution_id, full_name)
     VALUES ($1, 'Guru Akun') RETURNING id`,
    [setup.institutionId],
  );

  const created = await createAccount(db, admin, {
    username: 'guru.akun',
    displayName: 'Guru Akun',
    role: 'teacher',
    teacherId: teacher.rows[0].id,
  });
  assert.equal(created.role, 'teacher');
  assert.equal(created.teacherId, teacher.rows[0].id);
  assert.ok(created.temporaryPassword.length >= 12);
  assert.equal(created.mustChangePassword, true);

  const listed = await listAccounts(
    db,
    admin,
    new URL('http://localhost/api/master/accounts?role=teacher&q=guru'),
  );
  assert.equal(listed.total, 1);
  assert.equal(listed.data[0].username, 'guru.akun');

  await db.query(
    `INSERT INTO sessions (user_id, token_hash, expires_at)
     VALUES ($1, 'hash-uji', now() + interval '1 day')`,
    [created.id],
  );
  const reset = await resetAccountPassword(db, admin, created.id, {});
  assert.ok(reset.temporaryPassword);
  const stored = await db.query('SELECT password_hash FROM users WHERE id = $1', [created.id]);
  assert.equal(await verifyPassword(reset.temporaryPassword, stored.rows[0].password_hash), true);
  assert.equal(reset.activeSessions, 0);

  await db.query(
    `INSERT INTO sessions (user_id, token_hash, expires_at)
     VALUES ($1, 'hash-uji-2', now() + interval '1 day')`,
    [created.id],
  );
  const revoked = await revokeAccountSessions(db, admin, created.id);
  assert.equal(revoked.revokedSessions, 1);
  assert.equal(revoked.activeSessions, 0);

  const disabled = await updateAccount(db, admin, created.id, { isActive: false });
  assert.equal(disabled.isActive, false);

  await assert.rejects(
    createAccount(db, admin, {
      username: 'admin.sistem',
      displayName: 'Admin Sistem',
      role: 'system_admin',
      password: 'kata-sandi-admin-sistem',
    }),
    /Peran akun tidak valid/,
  );
  await assert.rejects(
    updateAccount(db, admin, admin.id, { isActive: false }),
    /Akun sendiri tidak bisa dinonaktifkan/,
  );

  const audit = await db.query(
    `SELECT action FROM audit_logs WHERE entity_type = 'user' ORDER BY created_at`,
  );
  assert.ok(audit.rows.some((row) => row.action === 'create_account'));
  assert.ok(audit.rows.some((row) => row.action === 'reset_account_password'));
  assert.ok(audit.rows.some((row) => row.action === 'revoke_account_sessions'));
  await pglite.close();
});
