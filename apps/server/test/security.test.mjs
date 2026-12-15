import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { PGlite } from '@electric-sql/pglite';

const require = createRequire(import.meta.url);
const { isSecureRequest, verifyPassword } = require('../dist/auth');
const { parseCsv, toCsv } = require('../dist/csv');
const { parseMultipart } = require('../dist/files');
const { clientIp } = require('../dist/http');
const { createStudent, updateUnit } = require('../dist/master');
const { isPathInside } = require('../dist/paths');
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

async function freshDb() {
  const pglite = new PGlite();
  const files = fs
    .readdirSync(path.join(serverDir, 'migrations'))
    .filter((name) => /^\d+_.+\.sql$/.test(name))
    .sort();
  for (const file of files) {
    await pglite.exec(fs.readFileSync(path.join(serverDir, 'migrations', file), 'utf8'));
  }
  return { pglite, db: adapter(pglite) };
}

test('header proxy hanya dipercaya bila TRUST_PROXY aktif', () => {
  const req = {
    headers: {
      'x-forwarded-for': '203.0.113.10, 10.0.0.1',
      'x-forwarded-proto': 'https',
    },
    socket: { remoteAddress: '127.0.0.1' },
  };
  assert.equal(clientIp(req), '127.0.0.1');
  assert.equal(clientIp(req, true), '203.0.113.10');
  assert.equal(isSecureRequest(req, false), false);
  assert.equal(isSecureRequest(req, false, true), true);
});

test('path sibling berawalan sama tidak dianggap di dalam folder', () => {
  assert.equal(isPathInside('/srv/data', '/srv/data/uploads/a.pdf'), true);
  assert.equal(isPathInside('/srv/data', '/srv/data-evil/a.pdf'), false);
  assert.equal(isPathInside('/srv/data', '/srv/data/../secret.txt'), false);
});

test('CSV menetralkan formula injection', () => {
  const csv = toCsv(['nama'], [['=HYPERLINK("https://example.invalid")'], ['+SUM(1,2)'], ['Biasa']]);
  assert.match(csv, /'=HYPERLINK/);
  assert.match(csv, /'\+SUM/);
  assert.match(csv, /Biasa/);
});

test('batas kompleksitas multipart dan CSV ditegakkan', () => {
  const boundary = 'batas-uji';
  const parts = Array.from({ length: 51 }, (_, i) =>
    `--${boundary}\r\nContent-Disposition: form-data; name="f${i}"\r\n\r\nx\r\n`,
  ).join('') + `--${boundary}--\r\n`;
  assert.throws(
    () => parseMultipart(Buffer.from(parts), `multipart/form-data; boundary=${boundary}`),
    /terlalu banyak bagian/,
  );
  assert.throws(() => parseCsv('a,'.repeat(201)), /terlalu besar atau terlalu kompleks/);
  assert.throws(() => parseCsv('x'.repeat(20001)), /terlalu besar atau terlalu kompleks/);
});

test('setup pertama membuat admin produksi dan tidak bisa diulang', async () => {
  const { pglite, db } = await freshDb();
  const result = await createInitialSetup(db, {
    institutionName: 'Yayasan Uji',
    unitLevel: 'MTs',
    unitName: 'MTs Uji',
    unitCode: 'MTS',
    adminUsername: 'admin.uji',
    adminDisplayName: 'Admin Uji',
    adminPassword: 'kata-sandi-admin-uji',
  });
  assert.ok(result.institutionId);
  const user = await db.query(
    'SELECT role, must_change_password, password_hash FROM users WHERE id = $1',
    [result.adminUserId],
  );
  assert.equal(user.rows[0].role, 'madrasah_admin');
  assert.equal(user.rows[0].must_change_password, false);
  assert.equal(await verifyPassword('kata-sandi-admin-uji', user.rows[0].password_hash), true);
  assert.equal(Number((await db.query('SELECT count(*) FROM subjects')).rows[0].count), 10);
  await assert.rejects(
    createInitialSetup(db, {
      institutionName: 'Yayasan Kedua',
      unitLevel: 'MI',
      unitName: 'MI Kedua',
      unitCode: 'MI',
      adminUsername: 'admin.kedua',
      adminDisplayName: 'Admin Kedua',
      adminPassword: 'kata-sandi-admin-kedua',
    }),
    /Setup pertama sudah dilakukan/,
  );
  await pglite.close();
});

test('admin lembaga tidak bisa mengubah unit atau membuat siswa di lembaga lain', async () => {
  const { pglite, db } = await freshDb();
  const setup = await createInitialSetup(db, {
    institutionName: 'Yayasan Satu',
    unitLevel: 'MTs',
    unitName: 'MTs Satu',
    unitCode: 'MTS',
    adminUsername: 'admin.satu',
    adminDisplayName: 'Admin Satu',
    adminPassword: 'kata-sandi-admin-satu',
  });
  const otherInstitution = await db.query(
    "INSERT INTO institutions (name) VALUES ('Yayasan Lain') RETURNING id",
  );
  const otherUnit = await db.query(
    `INSERT INTO units (institution_id, level, name, code)
     VALUES ($1, 'MA', 'MA Lain', 'MA') RETURNING id`,
    [otherInstitution.rows[0].id],
  );
  const admin = {
    id: setup.adminUserId,
    institutionId: setup.institutionId,
    unitId: null,
    username: 'admin.satu',
    displayName: 'Admin Satu',
    role: 'madrasah_admin',
    mustChangePassword: false,
    sessionId: '00000000-0000-4000-8000-000000000001',
  };
  await assert.rejects(
    updateUnit(db, admin, otherUnit.rows[0].id, { name: 'Diubah Paksa' }),
    /di luar cakupan|tidak ditemukan/,
  );
  await assert.rejects(
    createStudent(db, admin, { fullName: 'Siswa Lintas', unitId: otherUnit.rows[0].id }),
    /di luar cakupan|di luar lembaga/,
  );
  await pglite.close();
});
