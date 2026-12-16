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
const {
  checkForUpdate,
  compareVersions,
  parseBackupArchive,
  runScheduledBackupIfDue,
  zipDeflate,
} = require('../dist/system');

const serverDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const INSTITUTION = '10000000-0000-4000-8000-000000000001';
const MTS = '20000000-0000-4000-8000-000000000002';

let db;
let server;
let baseUrl;
let dataDir;
const cookies = {};
const state = {};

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
  const buffer = Buffer.from(await res.arrayBuffer());
  const text = buffer.toString('utf8');
  let body = null;
  try { body = JSON.parse(text); } catch { body = text; }
  return { res, body, text, buffer };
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

function get(pathname, cookie) {
  return api(pathname, { headers: cookie ? { Cookie: cookie } : {} });
}

async function login(username, password) {
  const { res, body } = await api(
    '/api/auth/login', jsonOptions('POST', { username, password }),
  );
  assert.equal(res.status, 200, `login ${username}: ${JSON.stringify(body)}`);
  return (res.headers.get('set-cookie') ?? '').split(';')[0];
}

function restoreForm(archive, fields = {}) {
  const form = new FormData();
  form.append('file', new Blob([archive]), 'backup.mopen-backup');
  for (const [key, value] of Object.entries(fields)) form.append(key, value);
  return form;
}

before(async () => {
  const pglite = new PGlite();
  const migrationFiles = fs.readdirSync(path.join(serverDir, 'migrations'))
    .filter((name) => /^\d+_.+\.sql$/.test(name)).sort();
  assert.ok(migrationFiles.includes('0009_backup_update_sistem.sql'));
  for (const file of migrationFiles) {
    await pglite.exec(fs.readFileSync(path.join(serverDir, 'migrations', file), 'utf8'));
  }
  // Migrasi 0009 idempoten bila dijalankan ulang manual.
  await pglite.exec(fs.readFileSync(
    path.join(serverDir, 'migrations', '0009_backup_update_sistem.sql'), 'utf8',
  ));
  await pglite.exec(fs.readFileSync(path.join(serverDir, 'seed.sql'), 'utf8'));
  db = pgliteAdapter(pglite);

  const hash = await hashPassword('kata-sandi-uji-123');
  await db.query(
    `INSERT INTO users (id, institution_id, unit_id, username, password_hash, display_name, role) VALUES
     ('40000000-0000-4000-8000-000000000061', $1, $2, 'kepala.mts', $3, 'Kepala MTs', 'principal'),
     ('40000000-0000-4000-8000-000000000062', $1, NULL, 'guru.siti', $3, 'Siti Contoh', 'teacher'),
     ('40000000-0000-4000-8000-000000000060', $1, $2, 'admin.mts', $3, 'Admin MTs', 'madrasah_admin'),
     ('40000000-0000-4000-8000-000000000063', $1, NULL, 'admin.lembaga', $3, 'Admin Lembaga', 'madrasah_admin')`,
    [INSTITUTION, MTS, hash],
  );

  const webDist = fs.mkdtempSync(path.join(os.tmpdir(), 'lms-madrasah-web-'));
  fs.writeFileSync(path.join(webDist, 'index.html'), '<h1>LMS Madrasah</h1>');
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lms-madrasah-data-'));
  // Berkas unggahan contoh yang wajib ikut backup dan kembali saat restore.
  fs.mkdirSync(path.join(dataDir, 'uploads', '2026', '12'), { recursive: true });
  fs.writeFileSync(
    path.join(dataDir, 'uploads', '2026', '12', 'materi-contoh.txt'),
    'isi materi contoh',
  );
  server = createApp(
    {
      host: '127.0.0.1', port: 0, databaseUrl: null, webDist,
      sessionTtlDays: 7, cookieSecure: false, dataDir,
      maxUploadBytes: 5 * 1024 * 1024,
      notificationSecret: 'rahasia-tes-123456',
      backupMaxBytes: 64 * 1024 * 1024,
    },
    { db },
  );
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  cookies.admin = await login('admin', 'admin-demo-123');
  await api('/api/auth/change-password', jsonOptions('POST', {
    currentPassword: 'admin-demo-123', newPassword: 'kata-sandi-baru-123',
  }, cookies.admin));
  cookies.kepala = await login('kepala.mts', 'kata-sandi-uji-123');
  cookies.guru = await login('guru.siti', 'kata-sandi-uji-123');
  cookies.adminMts = await login('admin.mts', 'kata-sandi-uji-123');
  cookies.adminLembaga = await login('admin.lembaga', 'kata-sandi-uji-123');
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
});

test('guard role: kepala hanya-lihat, admin unit ditolak, admin lembaga boleh', async () => {
  const status = await get('/api/system/status', cookies.kepala);
  assert.equal(status.res.status, 200, JSON.stringify(status.body));
  assert.equal(status.body.canManage, false);
  assert.deepEqual(status.body.history, []);
  assert.equal(status.body.version, '1.2.1');

  for (const cookie of [cookies.guru, cookies.adminMts]) {
    assert.equal((await get('/api/system/status', cookie)).res.status, 403);
    assert.equal((await get('/api/system/backups', cookie)).res.status, 403);
  }
  // Kepala tidak boleh membuat backup / restore / mengubah pengaturan.
  assert.equal(
    (await api('/api/system/backups', jsonOptions('POST', {}, cookies.kepala))).res.status,
    403,
  );
  assert.equal(
    (await api('/api/system/settings', jsonOptions('PUT', { backupEnabled: false }, cookies.kepala))).res.status,
    403,
  );
  assert.equal((await get('/api/system/status')).res.status, 401);

  // Admin pertama hasil db:setup adalah madrasah_admin tanpa unit; ia wajib
  // bisa mengelola backup instalasi produksinya sendiri.
  const lembagaStatus = await get('/api/system/status', cookies.adminLembaga);
  assert.equal(lembagaStatus.res.status, 200, JSON.stringify(lembagaStatus.body));
  assert.equal(lembagaStatus.body.canManage, true);
  assert.equal((await get('/api/system/backups', cookies.adminLembaga)).res.status, 200);
});

test('backup ditolak bila backup/restore lain sedang berjalan', async () => {
  const lockPath = path.join(dataDir, '.backup-restore.lock');
  fs.writeFileSync(lockPath, JSON.stringify({ token: 'uji', pid: 1 }));
  try {
    const blocked = await api(
      '/api/system/backups', jsonOptions('POST', {}, cookies.admin),
    );
    assert.equal(blocked.res.status, 409);
    assert.match(blocked.body.error.message, /sedang berjalan/);
  } finally {
    fs.rmSync(lockPath, { force: true });
  }
});

test('buat backup, unduh, manifest+checksum benar', async () => {
  const created = await api(
    '/api/system/backups', jsonOptions('POST', {}, cookies.admin),
  );
  assert.equal(created.res.status, 201, JSON.stringify(created.body));
  const backup = created.body.data;
  state.backupId = backup.id;
  assert.match(backup.filename, /^madrasah-open-backup-.+-[0-9a-f]{12}\.mopen-backup$/);
  assert.ok(backup.tableCount >= 30);
  assert.ok(backup.rowCount > 0);
  assert.equal(backup.fileCount, 1);
  assert.equal(backup.encrypted, false);

  const download = await get(`/api/system/backups/${backup.id}/download`, cookies.admin);
  assert.equal(download.res.status, 200);
  state.archive = download.buffer;
  const parsed = parseBackupArchive(state.archive, '');
  assert.equal(parsed.manifest.appVersion, '1.2.1');
  assert.ok(parsed.manifest.excludedTables.includes('sessions'));
  assert.ok(parsed.files.has('uploads/2026/12/materi-contoh.txt'));
  const students = parsed.dumps.find((dump) => dump.name === 'students');
  assert.ok(students.rows.length > 0);

  // Unduhan bukan publik dan bukan untuk kepala.
  assert.equal(
    (await get(`/api/system/backups/${backup.id}/download`, cookies.kepala)).res.status,
    403,
  );
  assert.equal((await get(`/api/system/backups/${backup.id}/download`)).res.status, 401);
});

test('restore tanpa konfirmasi dan checksum rusak ditolak, data utuh', async () => {
  const before = await db.query('SELECT count(*)::int AS n FROM students');
  const noConfirm = await api('/api/system/restore', {
    method: 'POST',
    headers: { Cookie: cookies.admin },
    body: restoreForm(state.archive, {}),
  });
  assert.equal(noConfirm.res.status, 400);
  assert.equal(noConfirm.body.error.code, 'restore_confirmation_required');

  const corrupted = Buffer.from(state.archive);
  corrupted[Math.floor(corrupted.length / 2)] ^= 0xff;
  const bad = await api('/api/system/restore', {
    method: 'POST',
    headers: { Cookie: cookies.admin },
    body: restoreForm(corrupted, { confirm: 'RESTORE' }),
  });
  assert.equal(bad.res.status, 400, JSON.stringify(bad.body));

  const afterCount = await db.query('SELECT count(*)::int AS n FROM students');
  assert.equal(afterCount.rows[0].n, before.rows[0].n);
});

test('arsip path traversal ditolak', () => {
  const evil = zipDeflate([
    { name: 'manifest.json', data: Buffer.from('{}') },
    { name: '../jahat.txt', data: Buffer.from('x') },
  ]);
  assert.throws(() => parseBackupArchive(evil, ''), /tidak aman/);
});

test('roundtrip: ubah data+berkas, restore, data kembali, sesi dicabut', async () => {
  await db.query(
    "UPDATE institutions SET name = 'Nama Berubah Setelah Backup' WHERE id = $1",
    [INSTITUTION],
  );
  fs.rmSync(path.join(dataDir, 'uploads', '2026', '12', 'materi-contoh.txt'));
  fs.writeFileSync(path.join(dataDir, 'uploads', 'berkas-baru.txt'), 'baru');

  const restored = await api('/api/system/restore', {
    method: 'POST',
    headers: { Cookie: cookies.admin },
    body: restoreForm(state.archive, { confirm: 'RESTORE' }),
  });
  assert.equal(restored.res.status, 200, JSON.stringify(restored.body));
  assert.ok(restored.body.data.restoredRows > 0);
  assert.equal(restored.body.data.restoredFiles, 1);
  assert.match(restored.body.data.safetyBackupFilename, /\.mopen-backup$/);

  const inst = await db.query('SELECT name FROM institutions WHERE id = $1', [INSTITUTION]);
  assert.notEqual(inst.rows[0].name, 'Nama Berubah Setelah Backup');
  assert.equal(
    fs.readFileSync(path.join(dataDir, 'uploads', '2026', '12', 'materi-contoh.txt'), 'utf8'),
    'isi materi contoh',
  );
  assert.equal(fs.existsSync(path.join(dataDir, 'uploads', 'berkas-baru.txt')), false);

  // Sesi lama dicabut: cookie admin lama tidak berlaku, masuk ulang bisa
  // dengan kata sandi dari data hasil restore (sudah diganti sebelum backup).
  assert.equal((await get('/api/auth/me', cookies.admin)).res.status, 401);
  cookies.admin = await login('admin', 'kata-sandi-baru-123');
  // Pengguna hasil restore tetap ada; kepala/guru yang dibuat sebelum
  // backup ikut kembali, login ulang mereka untuk tes berikutnya.
  cookies.kepala = await login('kepala.mts', 'kata-sandi-uji-123');
  cookies.adminLembaga = await login('admin.lembaga', 'kata-sandi-uji-123');

  const status = await get('/api/system/status', cookies.admin);
  assert.equal(status.res.status, 200);
  assert.ok(status.body.lastBackup);
  assert.ok(status.body.history.some((item) => item.kind === 'pre_restore'));
});

test('backup terenkripsi: kata sandi salah ditolak, benar bisa restore', async () => {
  const created = await api('/api/system/backups', jsonOptions('POST', {
    password: 'kata-sandi-backup-123',
  }, cookies.admin));
  assert.equal(created.res.status, 201, JSON.stringify(created.body));
  assert.equal(created.body.data.encrypted, true);
  const download = await get(
    `/api/system/backups/${created.body.data.id}/download`, cookies.admin,
  );
  assert.ok(download.buffer.subarray(0, 11).toString() === 'MOPEN-ENC-1');
  assert.throws(
    () => parseBackupArchive(download.buffer, 'salah-total'),
    /Kata sandi backup salah/,
  );
  assert.throws(() => parseBackupArchive(download.buffer, ''), /terenkripsi/);
  const parsed = parseBackupArchive(download.buffer, 'kata-sandi-backup-123');
  assert.equal(parsed.manifest.appVersion, '1.2.1');
  state.encryptedArchive = download.buffer;
});

test('pengaturan + retensi menghapus backup lama', async () => {
  const updated = await api('/api/system/settings', jsonOptions('PUT', {
    backupEnabled: true, backupTime: '01:30', backupRetention: 2,
    updateCheckEnabled: false,
  }, cookies.admin));
  assert.equal(updated.res.status, 200, JSON.stringify(updated.body));
  assert.equal(updated.body.data.backupRetention, 2);
  const invalid = await api('/api/system/settings', jsonOptions('PUT', {
    backupTime: '25:99',
  }, cookies.admin));
  assert.equal(invalid.res.status, 400);

  // Buat backup sampai melebihi retensi 2; berkas tertua harus hilang.
  for (let i = 0; i < 3; i += 1) {
    const created = await api('/api/system/backups', jsonOptions('POST', {}, cookies.admin));
    assert.equal(created.res.status, 201);
  }
  const list = await get('/api/system/backups', cookies.admin);
  const downloadable = list.body.data.filter((item) => item.downloadable);
  assert.ok(downloadable.length <= 2, `downloadable=${downloadable.length}`);
});

test('backup terjadwal: jalan saat waktunya, tidak dobel hari yang sama', async () => {
  await api('/api/system/settings', jsonOptions('PUT', {
    backupEnabled: true, backupTime: '02:00', backupRetention: 7,
  }, cookies.admin));
  const ctx = {
    dataDir,
    maxArchiveBytes: 64 * 1024 * 1024,
    // 2026-12-16 03:00 WIB = 2026-12-15 20:00 UTC
    now: () => new Date('2026-12-15T20:00:00Z'),
  };
  const first = await runScheduledBackupIfDue(db, ctx);
  assert.equal(first.ran, true, first.reason);
  const second = await runScheduledBackupIfDue(db, ctx);
  assert.equal(second.ran, false);
  const early = await runScheduledBackupIfDue(db, {
    ...ctx,
    now: () => new Date('2026-12-16T17:00:00Z'), // 2026-12-17 00:00 WIB
  });
  assert.equal(early.ran, false);
});

test('cek update mock GitHub: release, main, dan gagal jaringan jujur', async () => {
  assert.equal(compareVersions('0.10.0', '0.9.0'), 1);
  assert.equal(compareVersions('v0.9.0', '0.9.0'), 0);
  assert.equal(compareVersions('0.8.9', '0.9.0'), -1);

  const adminRow = await db.query(
    "SELECT * FROM users WHERE username = 'admin'",
  );
  const adminUser = {
    id: adminRow.rows[0].id,
    role: 'system_admin',
    institutionId: INSTITUTION,
    unitId: null,
  };
  const releaseFetch = async (url) => {
    assert.match(String(url), /releases\/latest/);
    return {
      status: 200,
      json: async () => ({
        tag_name: 'v1.3.0',
        name: 'Madrasah Open 1.3.0',
        body: 'Catatan perubahan contoh.',
        html_url: 'https://github.com/justkiahe-dotcom/madrasah-open/releases/v1.3.0',
      }),
    };
  };
  const info = await checkForUpdate(db, adminUser, {
    dataDir, maxArchiveBytes: 1024, fetchFn: releaseFetch,
  });
  assert.equal(info.status, 'ok');
  assert.equal(info.latestVersion, '1.3.0');
  assert.equal(info.updateAvailable, true);
  assert.equal(info.source, 'release');

  const mainFetch = async (url) => {
    if (String(url).includes('releases/latest')) {
      return { status: 404, json: async () => ({ message: 'Not Found' }) };
    }
    return { status: 200, json: async () => ({ version: '0.9.0' }) };
  };
  const mainInfo = await checkForUpdate(db, adminUser, {
    dataDir, maxArchiveBytes: 1024, fetchFn: mainFetch,
  });
  assert.equal(mainInfo.status, 'ok');
  assert.equal(mainInfo.source, 'main');
  assert.equal(mainInfo.updateAvailable, false);

  const failInfo = await checkForUpdate(db, adminUser, {
    dataDir,
    maxArchiveBytes: 1024,
    fetchFn: async () => { throw new Error('jaringan putus'); },
  });
  assert.equal(failInfo.status, 'failed');
  assert.match(failInfo.errorMessage, /tetap berjalan normal/);

  const status = await get('/api/system/status', cookies.admin);
  assert.equal(status.body.update.status, 'failed');
  assert.ok(status.body.updateHistory.length >= 3);
  assert.ok(status.body.updateGuide.steps.some((step) => step.includes('update.sh')));
});

test('hapus backup dan versi aplikasi 1.2.1', async () => {
  const list = await get('/api/system/backups', cookies.admin);
  const target = list.body.data.find((item) => item.downloadable);
  assert.ok(target);
  const deleted = await api(`/api/system/backups/${target.id}`, {
    method: 'DELETE',
    headers: { Cookie: cookies.admin },
  });
  assert.equal(deleted.res.status, 200);
  assert.equal(
    (await get(`/api/system/backups/${target.id}/download`, cookies.admin)).res.status,
    404,
  );
  const info = await get('/api/info');
  assert.equal(info.body.version, '1.2.1');
});

test('admin lembaga hasil setup bisa buat, unduh, atur, dan restore backup', async () => {
  const created = await api(
    '/api/system/backups', jsonOptions('POST', {}, cookies.adminLembaga),
  );
  assert.equal(created.res.status, 201, JSON.stringify(created.body));
  const download = await get(
    `/api/system/backups/${created.body.data.id}/download`, cookies.adminLembaga,
  );
  assert.equal(download.res.status, 200);
  const settings = await api('/api/system/settings', jsonOptions('PUT', {
    backupEnabled: true, backupTime: '02:00', backupRetention: 7,
    updateCheckEnabled: true,
  }, cookies.adminLembaga));
  assert.equal(settings.res.status, 200, JSON.stringify(settings.body));
  const restored = await api('/api/system/restore', {
    method: 'POST',
    headers: { Cookie: cookies.adminLembaga },
    body: restoreForm(download.buffer, { confirm: 'RESTORE' }),
  });
  assert.equal(restored.res.status, 200, JSON.stringify(restored.body));
});
