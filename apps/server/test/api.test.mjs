import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { PGlite } from '@electric-sql/pglite';

const require = createRequire(import.meta.url);
const { createApp } = require('../dist/app');
const { hashPassword } = require('../dist/auth');

const serverDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

let db;
let server;
let baseUrl;
let webDist;
let adminCookie;
const cookies = {};

function pgliteAdapter(pglite) {
  const adapter = {
    async query(text, params = []) {
      const result = await pglite.query(text, params);
      return { rows: result.rows, rowCount: result.affectedRows ?? result.rows.length };
    },
    async transaction(fn) {
      await pglite.query('BEGIN');
      try {
        const result = await fn(adapter);
        await pglite.query('COMMIT');
        return result;
      } catch (error) {
        await pglite.query('ROLLBACK');
        throw error;
      }
    },
  };
  return adapter;
}

async function api(pathname, options = {}) {
  const res = await fetch(`${baseUrl}${pathname}`, options);
  const text = await res.text();
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  return { res, body, text };
}

function jsonOptions(method, body, cookie) {
  return {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  };
}

async function login(username, password) {
  const { res, body } = await api('/api/auth/login', jsonOptions('POST', { username, password }));
  const setCookie = res.headers.get('set-cookie') ?? '';
  return { res, body, cookie: setCookie.split(';')[0], setCookie };
}

before(async () => {
  const pglite = new PGlite();
  const migrationFiles = fs
    .readdirSync(path.join(serverDir, 'migrations'))
    .filter((name) => /^\d+_.+\.sql$/.test(name))
    .sort();
  assert.ok(migrationFiles.includes('0002_auth_sessions.sql'));
  for (const file of migrationFiles) {
    await pglite.exec(fs.readFileSync(path.join(serverDir, 'migrations', file), 'utf8'));
  }
  // Migrasi 0002 idempoten bila dijalankan ulang manual.
  await pglite.exec(
    fs.readFileSync(path.join(serverDir, 'migrations', '0002_auth_sessions.sql'), 'utf8'),
  );
  await pglite.exec(fs.readFileSync(path.join(serverDir, 'seed.sql'), 'utf8'));
  db = pgliteAdapter(pglite);

  // Pengguna tambahan per role untuk uji guard dan cakupan.
  const hash = await hashPassword('kata-sandi-uji-123');
  const institution = '10000000-0000-4000-8000-000000000001';
  const mts = '20000000-0000-4000-8000-000000000002';
  await db.query(
    `INSERT INTO users (id, institution_id, unit_id, username, password_hash, display_name, role) VALUES
     ('40000000-0000-4000-8000-000000000010', $1, $2, 'kepala', $3, 'Kepala Contoh', 'principal'),
     ('40000000-0000-4000-8000-000000000011', $1, NULL, 'guru.ahmad', $3, 'Ahmad Contoh', 'teacher'),
     ('40000000-0000-4000-8000-000000000012', $1, NULL, 'ortu.satu', $3, 'Orang Tua Satu', 'guardian'),
     ('40000000-0000-4000-8000-000000000013', $1, $2, 'bendahara', $3, 'Bendahara Contoh', 'treasurer')`,
    [institution, mts, hash],
  );
  await db.query(
    `UPDATE teachers SET user_id = '40000000-0000-4000-8000-000000000011'
     WHERE full_name LIKE 'Ahmad Contoh%'`,
  );
  await db.query(
    `UPDATE guardians SET user_id = '40000000-0000-4000-8000-000000000012'
     WHERE full_name = 'Orang Tua Contoh Satu'`,
  );

  webDist = fs.mkdtempSync(path.join(os.tmpdir(), 'lms-madrasah-web-'));
  fs.writeFileSync(path.join(webDist, 'index.html'), '<h1>LMS Madrasah</h1>');
  server = createApp(
    {
      host: '127.0.0.1',
      port: 0,
      databaseUrl: null,
      webDist,
      sessionTtlDays: 7,
      cookieSecure: false,
    },
    { db },
  );
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(webDist, { recursive: true, force: true });
});

test('login gagal tidak membocorkan keberadaan nama pengguna', async () => {
  const wrongPassword = await login('admin', 'salah-total');
  assert.equal(wrongPassword.res.status, 401);
  const unknownUser = await login('tidak-ada-user-ini', 'salah-total');
  assert.equal(unknownUser.res.status, 401);
  assert.equal(wrongPassword.body.error.message, unknownUser.body.error.message);
});

test('admin demo wajib ganti kata sandi sebelum memakai API lain', async () => {
  const result = await login('admin', 'admin-demo-123');
  assert.equal(result.res.status, 200);
  assert.match(result.setCookie, /HttpOnly/);
  assert.match(result.setCookie, /SameSite=Lax/);
  assert.equal(result.body.user.mustChangePassword, true);
  adminCookie = result.cookie;

  const blocked = await api('/api/students', { headers: { Cookie: adminCookie } });
  assert.equal(blocked.res.status, 403);
  assert.equal(blocked.body.error.code, 'password_change_required');

  const changed = await api(
    '/api/auth/change-password',
    jsonOptions('POST', { currentPassword: 'admin-demo-123', newPassword: 'kata-sandi-baru-123' }, adminCookie),
  );
  assert.equal(changed.res.status, 200);
  assert.equal(changed.body.user.mustChangePassword, false);

  const me = await api('/api/auth/me', { headers: { Cookie: adminCookie } });
  assert.equal(me.res.status, 200);
  assert.equal(me.body.user.role, 'system_admin');

  const dashboard = await api('/api/dashboard', { headers: { Cookie: adminCookie } });
  assert.equal(dashboard.res.status, 200);
  assert.equal(dashboard.body.units.length, 3);
  assert.equal(dashboard.body.stats.students, 2); // unit pertama MI, data asli seed
});

test('tanpa login API data master ditolak', async () => {
  const result = await api('/api/students');
  assert.equal(result.res.status, 401);
});

test('guard role: kepala read-only, bendahara tidak bisa menulis', async () => {
  cookies.kepala = (await login('kepala', 'kata-sandi-uji-123')).cookie;
  cookies.bendahara = (await login('bendahara', 'kata-sandi-uji-123')).cookie;

  const read = await api('/api/students', { headers: { Cookie: cookies.kepala } });
  assert.equal(read.res.status, 200);
  // Kepala terikat unit MTs: hanya 2 siswa MTs.
  assert.equal(read.body.total, 2);

  const write = await api(
    '/api/students',
    jsonOptions('POST', { fullName: 'Tidak Boleh', unitId: '20000000-0000-4000-8000-000000000002' }, cookies.kepala),
  );
  assert.equal(write.res.status, 403);

  const treasurerWrite = await api(
    '/api/subjects',
    jsonOptions('POST', { code: 'XX', name: 'Tidak Boleh' }, cookies.bendahara),
  );
  assert.equal(treasurerWrite.res.status, 403);
});

test('cakupan guru hanya siswa kelasnya, orang tua hanya anaknya', async () => {
  cookies.guru = (await login('guru.ahmad', 'kata-sandi-uji-123')).cookie;
  cookies.ortu = (await login('ortu.satu', 'kata-sandi-uji-123')).cookie;

  const teacherStudents = await api('/api/students?pageSize=100', {
    headers: { Cookie: cookies.guru },
  });
  assert.equal(teacherStudents.res.status, 200);
  assert.equal(teacherStudents.body.total, 2);
  assert.ok(teacherStudents.body.data.every((s) => s.unitLevel === 'MTs'));

  const guardianStudents = await api('/api/students?pageSize=100', {
    headers: { Cookie: cookies.ortu },
  });
  assert.equal(guardianStudents.res.status, 200);
  assert.equal(guardianStudents.body.total, 2);
  assert.deepEqual(
    guardianStudents.body.data.map((s) => s.fullName).sort(),
    ['Ananda Contoh Satu', 'Siswa Contoh Tiga'],
  );
});

test('CRUD siswa dengan audit dan status, bukan hapus permanen', async () => {
  const units = await api('/api/units', { headers: { Cookie: adminCookie } });
  const mi = units.body.units.find((u) => u.level === 'MI');
  const classes = await api(`/api/classes?unitId=${mi.id}`, {
    headers: { Cookie: adminCookie },
  });
  const created = await api(
    '/api/students',
    jsonOptions('POST', {
      fullName: 'Siswa Uji CRUD',
      nisn: '0011112222',
      nis: 'MI-900',
      unitId: mi.id,
      classId: classes.body.data[0].id,
      gender: 'P',
      guardianName: 'Ibu Uji',
      guardianWhatsapp: '081200009999',
    }, adminCookie),
  );
  assert.equal(created.res.status, 201);
  assert.equal(created.body.data.className, '1A');
  assert.equal(created.body.data.guardianName, 'Ibu Uji');
  const id = created.body.data.id;

  const duplicate = await api(
    '/api/students',
    jsonOptions('POST', { fullName: 'Duplikat', nisn: '0011112222', unitId: mi.id }, adminCookie),
  );
  assert.equal(duplicate.res.status, 409);
  assert.match(duplicate.body.error.message, /NISN/);

  const updated = await api(
    `/api/students/${id}`,
    jsonOptions('PUT', { ...created.body.data, status: 'transferred' }, adminCookie),
  );
  assert.equal(updated.res.status, 200);
  assert.equal(updated.body.data.status, 'transferred');

  const deleted = await api(`/api/students/${id}`, {
    method: 'DELETE',
    headers: { Cookie: adminCookie },
  });
  assert.equal(deleted.res.status, 405);

  const auditRows = await db.query(
    `SELECT action FROM audit_logs WHERE entity_type = 'student' AND entity_id = $1 ORDER BY created_at`,
    [id],
  );
  assert.deepEqual(auditRows.rows.map((r) => r.action), ['create', 'update']);
});

test('impor CSV siswa: pratinjau, duplikat NISN, konfirmasi, akun massal', async () => {
  const csv = [
    'nama,nisn,nis,unit,rombel,jenis_kelamin,nama_orang_tua,whatsapp_orang_tua,status',
    '"Siswa Impor, Satu",0022223333,MI-901,MI,1A,L,Ayah Impor,081200008888,aktif',
    'Siswa Duplikat,0000000001,MI-902,MI,1A,P,,,aktif',
    'Siswa Rombel Salah,0022224444,MI-903,MI,9Z,L,,,aktif',
    '',
  ].join('\r\n');
  const preview = await api('/api/import/students/preview?format=csv&filename=siswa.csv', {
    method: 'POST',
    headers: { Cookie: adminCookie, 'Content-Type': 'text/csv' },
    body: `\uFEFF${csv}`,
  });
  assert.equal(preview.res.status, 200);
  assert.deepEqual(preview.body.summary, { total: 3, valid: 1, invalid: 2 });
  assert.match(preview.body.rows[1].errors.join(' '), /duplikat/i);
  assert.match(preview.body.rows[2].errors.join(' '), /Rombel/);
  assert.equal(preview.body.rows[0].data.nama, 'Siswa Impor, Satu');

  const confirm = await api(
    '/api/import/students/confirm?format=csv&filename=siswa.csv&createAccounts=1',
    {
      method: 'POST',
      headers: { Cookie: adminCookie, 'Content-Type': 'text/csv' },
      body: csv,
    },
  );
  assert.equal(confirm.res.status, 200);
  assert.equal(confirm.body.imported, 1);
  assert.equal(confirm.body.skipped, 2);
  assert.equal(confirm.body.credentials.length, 1);
  assert.equal(confirm.body.credentials[0].username, '0022223333');

  const studentLogin = await login(
    confirm.body.credentials[0].username,
    confirm.body.credentials[0].initialPassword,
  );
  assert.equal(studentLogin.res.status, 200);
  assert.equal(studentLogin.body.user.role, 'student');
  assert.equal(studentLogin.body.user.mustChangePassword, true);
});

test('template dan impor Excel guru, lalu ekspor Excel dan CSV', async () => {
  const template = await fetch(`${baseUrl}/api/import/templates/teachers?format=xlsx`, {
    headers: { Cookie: adminCookie },
  });
  assert.equal(template.status, 200);
  assert.match(template.headers.get('content-type'), /spreadsheetml/);
  const templateBuffer = Buffer.from(await template.arrayBuffer());
  assert.ok(templateBuffer.length > 1000);

  const writeXlsxFile = require('write-excel-file/node').default;
  const file = await writeXlsxFile(
    [
      ['nama', 'nip', 'nuptk', 'unit', 'whatsapp', 'email', 'status_kepegawaian'].map(
        (value) => ({ value, fontWeight: 'bold' }),
      ),
      ['Guru Impor Excel', '', '9999888877776666', 'MTs;MA', '081200007777', '', 'GTY'].map(
        (value) => ({ value, type: String }),
      ),
    ],
    { sheet: 'Guru' },
  ).toBuffer();

  const preview = await api('/api/import/teachers/preview?format=xlsx&filename=guru.xlsx', {
    method: 'POST',
    headers: { Cookie: adminCookie },
    body: file,
  });
  assert.equal(preview.res.status, 200);
  assert.deepEqual(preview.body.summary, { total: 1, valid: 1, invalid: 0 });

  const confirm = await api('/api/import/teachers/confirm?format=xlsx&filename=guru.xlsx', {
    method: 'POST',
    headers: { Cookie: adminCookie },
    body: file,
  });
  assert.equal(confirm.body.imported, 1);

  const teachers = await api('/api/teachers?q=Guru%20Impor%20Excel', {
    headers: { Cookie: adminCookie },
  });
  assert.equal(teachers.body.total, 1);
  assert.equal(teachers.body.data[0].unitIds.length, 2);

  const exportXlsx = await fetch(`${baseUrl}/api/export/students?format=xlsx`, {
    headers: { Cookie: adminCookie },
  });
  assert.equal(exportXlsx.status, 200);
  const readXlsxFile = require('read-excel-file/node').default;
  const sheets = await readXlsxFile(Buffer.from(await exportXlsx.arrayBuffer()));
  const rows = sheets[0].data;
  assert.equal(rows[0][0], 'nama');
  assert.ok(rows.length >= 8);

  const exportCsv = await api('/api/export/teachers?format=csv', {
    headers: { Cookie: adminCookie },
  });
  assert.equal(exportCsv.res.status, 200);
  assert.match(exportCsv.text, /Guru Impor Excel/);
});

test('sesi kedaluwarsa dan logout mencabut sesi', async () => {
  const session = await login('kepala', 'kata-sandi-uji-123');
  assert.equal(session.res.status, 200);
  await db.query(
    `UPDATE sessions SET expires_at = now() - interval '1 minute'
     WHERE user_id = (SELECT id FROM users WHERE username = 'kepala')`,
  );
  const expired = await api('/api/auth/me', { headers: { Cookie: session.cookie } });
  assert.equal(expired.res.status, 401);

  const again = await login('kepala', 'kata-sandi-uji-123');
  assert.equal(again.res.status, 200);
  const logout = await api('/api/auth/logout', jsonOptions('POST', undefined, again.cookie));
  assert.equal(logout.res.status, 200);
  const afterLogout = await api('/api/auth/me', { headers: { Cookie: again.cookie } });
  assert.equal(afterLogout.res.status, 401);
});

test('rate limit: lima gagal mengunci sementara, bukan permanen', async () => {
  for (let i = 0; i < 5; i++) {
    const failed = await login('bendahara', 'salah-terus');
    assert.equal(failed.res.status, 401);
  }
  const blocked = await login('bendahara', 'kata-sandi-uji-123');
  assert.equal(blocked.res.status, 429);
  // Geser catatan percobaan keluar jendela: kunci harus lepas sendiri.
  await db.query(
    `UPDATE login_attempts SET created_at = now() - interval '16 minutes'
     WHERE username_lower = 'bendahara'`,
  );
  const released = await login('bendahara', 'kata-sandi-uji-123');
  assert.equal(released.res.status, 200);
});
