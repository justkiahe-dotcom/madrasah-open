import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { PGlite } from '@electric-sql/pglite';

const require = createRequire(import.meta.url);
const { createApp } = require('../dist/app');
const { hashPassword } = require('../dist/auth');
const {
  processOutbox,
  enqueueNotification,
  normalizePhone,
  encryptToken,
  decryptToken,
  updateNotificationSettings,
} = require('../dist/notifications');

const serverDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const INSTITUTION = '10000000-0000-4000-8000-000000000001';
const MI = '20000000-0000-4000-8000-000000000001';
const MTS = '20000000-0000-4000-8000-000000000002';
const CLASS_MI = '70000000-0000-4000-8000-000000000001';
const CLASS_MTS = '70000000-0000-4000-8000-000000000002';
const TEACHER_SITI = '60000000-0000-4000-8000-000000000001';
const TEACHER_AHMAD = '60000000-0000-4000-8000-000000000002';
const SUBJECT_MTK = '50000000-0000-4000-8000-000000000007';
const SUBJECT_FK = '50000000-0000-4000-8000-000000000003';
const STUDENT_MI_1 = '80000000-0000-4000-8000-000000000001';
const STUDENT_MI_2 = '80000000-0000-4000-8000-000000000002';
const STUDENT_TIGA = '80000000-0000-4000-8000-000000000003';
const STUDENT_EMPAT = '80000000-0000-4000-8000-000000000004';
const GUARDIAN_1 = '90000000-0000-4000-8000-000000000001';
const GUARDIAN_2 = '90000000-0000-4000-8000-000000000002';
const SECRET = 'rahasia-tes-notifikasi-123456';

let db;
let server;
let baseUrl;
let dataDir;
let gateway;
let gatewayUrl;
let gatewayMode = 'ok';
const gatewayRequests = [];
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

function todayWib() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());
}

async function outboxRows(where = '', params = []) {
  const result = await db.query(
    `SELECT * FROM notification_outbox ${where} ORDER BY created_at, dedupe_key`,
    params,
  );
  return result.rows;
}

before(async () => {
  const pglite = new PGlite();
  const migrationFiles = fs.readdirSync(path.join(serverDir, 'migrations'))
    .filter((name) => /^\d+_.+\.sql$/.test(name)).sort();
  assert.ok(migrationFiles.includes('0006_portal_pengumuman_whatsapp.sql'));
  for (const file of migrationFiles) {
    await pglite.exec(fs.readFileSync(path.join(serverDir, 'migrations', file), 'utf8'));
  }
  // Migrasi 0006 idempoten bila dijalankan ulang manual.
  await pglite.exec(fs.readFileSync(
    path.join(serverDir, 'migrations', '0006_portal_pengumuman_whatsapp.sql'), 'utf8',
  ));
  const seed = fs.readFileSync(path.join(serverDir, 'seed.sql'), 'utf8');
  await pglite.exec(seed);
  await pglite.exec(seed); // seed ulang tidak menggandakan pengumuman contoh
  db = pgliteAdapter(pglite);

  const counts = await db.query(
    'SELECT count(*)::int AS announcements FROM announcements',
  );
  assert.equal(counts.rows[0].announcements, 3);

  const hash = await hashPassword('kata-sandi-uji-123');
  await db.query(
    `INSERT INTO users (id, institution_id, unit_id, username, password_hash, display_name, role) VALUES
     ('40000000-0000-4000-8000-000000000060', $1, $2, 'admin.mts', $3, 'Admin MTs', 'madrasah_admin'),
     ('40000000-0000-4000-8000-000000000061', $1, $2, 'kepala.mts', $3, 'Kepala MTs', 'principal'),
     ('40000000-0000-4000-8000-000000000062', $1, NULL, 'guru.siti', $3, 'Siti Contoh', 'teacher'),
     ('40000000-0000-4000-8000-000000000063', $1, NULL, 'guru.ahmad', $3, 'Ahmad Contoh', 'teacher'),
     ('40000000-0000-4000-8000-000000000064', $1, NULL, 'ortu.satu', $3, 'Orang Tua Contoh Satu', 'guardian'),
     ('40000000-0000-4000-8000-000000000065', $1, $2, 'siswa.tiga', $3, 'Siswa Contoh Tiga', 'student'),
     ('40000000-0000-4000-8000-000000000066', $1, $2, 'bendahara.mts', $3, 'Bendahara MTs', 'treasurer')`,
    [INSTITUTION, MTS, hash],
  );
  await db.query('UPDATE teachers SET user_id = $1 WHERE id = $2',
    ['40000000-0000-4000-8000-000000000062', TEACHER_SITI]);
  await db.query('UPDATE teachers SET user_id = $1 WHERE id = $2',
    ['40000000-0000-4000-8000-000000000063', TEACHER_AHMAD]);
  await db.query('UPDATE guardians SET user_id = $1 WHERE id = $2',
    ['40000000-0000-4000-8000-000000000064', GUARDIAN_1]);
  await db.query('UPDATE students SET user_id = $1 WHERE id = $2',
    ['40000000-0000-4000-8000-000000000065', STUDENT_TIGA]);

  // Gateway mock HTTP lokal: mencatat bentuk request tiap provider.
  gateway = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      gatewayRequests.push({
        method: req.method,
        url: req.url,
        headers: req.headers,
        body: Buffer.concat(chunks).toString('utf8'),
      });
      if (gatewayMode === 'fail') {
        res.writeHead(500, { 'Content-Type': 'text/plain' });
        res.end('gateway sibuk');
      } else {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
      }
    });
  });
  await new Promise((resolve) => gateway.listen(0, '127.0.0.1', resolve));
  gatewayUrl = `http://127.0.0.1:${gateway.address().port}`;

  const webDist = fs.mkdtempSync(path.join(os.tmpdir(), 'lms-madrasah-web-'));
  fs.writeFileSync(path.join(webDist, 'index.html'), '<h1>LMS Madrasah</h1>');
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lms-madrasah-data-'));
  server = createApp(
    {
      host: '127.0.0.1', port: 0, databaseUrl: null, webDist,
      sessionTtlDays: 7, cookieSecure: false, dataDir,
      maxUploadBytes: 5 * 1024 * 1024,
      notificationSecret: SECRET,
    },
    { db },
  );
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  cookies.admin = await login('admin', 'admin-demo-123');
  await api('/api/auth/change-password', jsonOptions('POST', {
    currentPassword: 'admin-demo-123', newPassword: 'kata-sandi-baru-123',
  }, cookies.admin));
  for (const [key, username] of Object.entries({
    adminMts: 'admin.mts', kepala: 'kepala.mts', siti: 'guru.siti',
    ahmad: 'guru.ahmad', ortu: 'ortu.satu', tiga: 'siswa.tiga',
    bendahara: 'bendahara.mts',
  })) {
    cookies[key] = await login(username, 'kata-sandi-uji-123');
  }

  // Matikan jam tenang dulu agar tes kirim tidak bergantung jam dinding;
  // jam tenang diuji tersendiri dengan waktu suntikan.
  const quiet = await api('/api/notifications/settings', jsonOptions('PUT', {
    quietHours: { enabled: false, start: '21:00', end: '05:00' },
  }, cookies.admin));
  assert.equal(quiet.res.status, 200, JSON.stringify(quiet.body));
  assert.equal(quiet.body.data.provider, 'none');
  assert.equal(quiet.body.data.secretConfigured, true);
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  if (gateway) await new Promise((resolve) => gateway.close(resolve));
});

test('normalisasi nomor dan enkripsi token', () => {
  assert.equal(normalizePhone('0812-3456-7890'), '6281234567890');
  assert.equal(normalizePhone('+62 812 3456 7890'), '6281234567890');
  assert.equal(normalizePhone('6281234567890'), '6281234567890');
  assert.equal(normalizePhone('81234567890'), '6281234567890');
  assert.equal(normalizePhone('0211234567'), null);
  assert.equal(normalizePhone('12345'), null);
  assert.equal(normalizePhone(''), null);
  assert.equal(normalizePhone(null), null);

  const encrypted = encryptToken('token-sangat-rahasia', SECRET);
  assert.ok(!encrypted.includes('token-sangat-rahasia'));
  assert.equal(decryptToken(encrypted, SECRET), 'token-sangat-rahasia');
  assert.throws(() => decryptToken(encrypted, 'kunci-lain'));
  assert.throws(
    () => encryptToken('token', null),
    /NOTIFICATION_SECRET belum diatur/,
  );
});

test('portal orang tua: anak lintas unit, ringkasan, anak orang lain ditolak', async () => {
  const { res, body } = await get('/api/portal/children', cookies.ortu);
  assert.equal(res.status, 200, JSON.stringify(body));
  assert.equal(body.guardian.id, GUARDIAN_1);
  assert.equal(body.data.length, 2);
  const levels = body.data.map((child) => child.unit.level).sort();
  assert.deepEqual(levels, ['MI', 'MTs']);
  const mts = body.data.find((child) => child.studentId === STUDENT_TIGA);
  assert.equal(mts.class.name, '7A');
  assert.equal(mts.attendance.today.date, todayWib());
  assert.equal(mts.attendance.month.month, todayWib().slice(0, 7));
  assert.ok(mts.assignments.unsubmittedCount >= 1); // tugas contoh MTs
  assert.ok(mts.assignments.nearestDue);
  assert.ok(Array.isArray(mts.latestGrades));
  assert.ok(Array.isArray(mts.scheduleToday.slots));
  assert.ok(body.announcements.length >= 2);

  const detail = await get(`/api/portal/children/${STUDENT_TIGA}`, cookies.ortu);
  assert.equal(detail.res.status, 200);
  assert.ok(Array.isArray(detail.body.data.recentAttendance));
  assert.ok(Array.isArray(detail.body.data.recentLeaveRequests));

  // Anak orang tua lain (MI Dua milik guardian 2) ditolak.
  const other = await get(`/api/portal/children/${STUDENT_MI_2}`, cookies.ortu);
  assert.equal(other.res.status, 403);
  assert.match(other.body.error.message, /bukan anak Anda/);
  const missing = await get('/api/portal/children/bukan-uuid', cookies.ortu);
  assert.equal(missing.res.status, 404);
  // Siswa dan admin bukan orang tua: portal ditolak.
  assert.equal((await get('/api/portal/children', cookies.tiga)).res.status, 403);
  assert.equal((await get('/api/portal/children', cookies.admin)).res.status, 403);
});

test('pengumuman: sasaran role/unit/rombel dan guard pembuat', async () => {
  const ortuList = await get('/api/announcements', cookies.ortu);
  assert.equal(ortuList.res.status, 200);
  assert.equal(ortuList.body.total, 3); // lembaga + MTs penting + rombel MI anaknya

  const siswaList = await get('/api/announcements', cookies.tiga);
  assert.equal(siswaList.body.total, 2); // tanpa pengumuman wali kelas MI untuk orang tua
  assert.ok(siswaList.body.data.every((item) => item.classId !== CLASS_MI));

  const bendaharaList = await get('/api/announcements', cookies.bendahara);
  assert.equal(bendaharaList.body.total, 0);

  const kepalaList = await get('/api/announcements', cookies.kepala);
  assert.equal(kepalaList.body.total, 2); // lembaga + MTs, bukan MI

  // Wali kelas MI membuat untuk rombelnya: boleh.
  const sitiCreate = await api('/api/announcements', jsonOptions('POST', {
    classId: CLASS_MI,
    targetRoles: ['guardian'],
    title: 'Bekal sehat besok (uji)',
    body: 'Mohon ananda membawa bekal sehat.',
  }, cookies.siti));
  assert.equal(sitiCreate.res.status, 201, JSON.stringify(sitiCreate.body));
  assert.equal(sitiCreate.body.data.unitId, MI);
  state.sitiAnnouncement = sitiCreate.body.data.id;

  // Wali kelas untuk rombel lain / tanpa rombel: ditolak.
  const sitiOther = await api('/api/announcements', jsonOptions('POST', {
    classId: CLASS_MTS, targetRoles: ['guardian'],
    title: 'Bukan rombel saya', body: 'Isi.',
  }, cookies.siti));
  assert.equal(sitiOther.res.status, 403);
  const sitiUnit = await api('/api/announcements', jsonOptions('POST', {
    unitId: MI, targetRoles: ['guardian'],
    title: 'Unit saja', body: 'Isi.',
  }, cookies.siti));
  assert.equal(sitiUnit.res.status, 403);

  // Kepala MTs untuk unitnya boleh, untuk MI ditolak.
  const kepalaCreate = await api('/api/announcements', jsonOptions('POST', {
    targetRoles: ['teacher'],
    title: 'Rapat guru MTs (uji)', body: 'Rapat setelah jam pelajaran.',
  }, cookies.kepala));
  assert.equal(kepalaCreate.res.status, 201, JSON.stringify(kepalaCreate.body));
  assert.equal(kepalaCreate.body.data.unitId, MTS);
  const kepalaMi = await api('/api/announcements', jsonOptions('POST', {
    unitId: MI, targetRoles: ['teacher'], title: 'Bukan unit saya', body: 'Isi.',
  }, cookies.kepala));
  assert.equal(kepalaMi.res.status, 403);

  // Siswa/orang tua tidak bisa membuat.
  assert.equal((await api('/api/announcements', jsonOptions('POST', {
    title: 'Halo', body: 'Isi.',
  }, cookies.ortu))).res.status, 403);

  // Terjadwal: belum tampil untuk sasaran, tampil untuk admin.
  const future = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  const scheduled = await api('/api/announcements', jsonOptions('POST', {
    unitId: MTS, targetRoles: ['guardian'], important: true,
    title: 'Pengumuman terjadwal (uji)', body: 'Nanti saja.',
    publishAt: future,
  }, cookies.admin));
  assert.equal(scheduled.res.status, 201, JSON.stringify(scheduled.body));
  assert.equal(scheduled.body.data.isScheduled, true);
  state.scheduledAnnouncement = scheduled.body.data.id;
  const ortuAfter = await get('/api/announcements', cookies.ortu);
  assert.ok(!ortuAfter.body.data.some((item) => item.id === state.scheduledAnnouncement));
  // Belum ada antrean WhatsApp untuk yang terjadwal.
  assert.equal(
    (await outboxRows("WHERE kind = 'announcement' AND related_id = $1",
      [state.scheduledAnnouncement])).length,
    0,
  );

  // Lampiran berkas existing: sasaran bisa unduh, bukan sasaran ditolak.
  fs.mkdirSync(path.join(dataDir, 'uploads'), { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'uploads', 'lampiran-uji.txt'), 'isi lampiran uji');
  const fileId = 'f3000000-0000-4000-8000-000000000001';
  await db.query(
    `INSERT INTO files (id, institution_id, unit_id, owner_user_id, original_name,
                        stored_name, relative_path, mime_type, size_bytes)
     VALUES ($1, $2, $3, '40000000-0000-4000-8000-000000000001',
             'lampiran-uji.txt', 'lampiran-uji.txt', 'uploads/lampiran-uji.txt',
             'text/plain', 16)`,
    [fileId, INSTITUTION, MTS],
  );
  const withAttachment = await api('/api/announcements', jsonOptions('POST', {
    unitId: MTS, targetRoles: ['guardian'],
    title: 'Lampiran jadwal (uji)', body: 'Lihat lampiran.',
    attachmentFileId: fileId,
  }, cookies.admin));
  assert.equal(withAttachment.res.status, 201, JSON.stringify(withAttachment.body));
  assert.equal(withAttachment.body.data.attachment.downloadUrl, `/api/files/${fileId}`);
  const download = await get(`/api/files/${fileId}`, cookies.ortu);
  assert.equal(download.res.status, 200);
  assert.equal(download.text, 'isi lampiran uji');
  assert.equal((await get(`/api/files/${fileId}`, cookies.bendahara)).res.status, 403);

  // Ubah/hapus milik guru lain ditolak; milik sendiri boleh.
  const ahmadEdit = await api(
    `/api/announcements/${state.sitiAnnouncement}`,
    jsonOptions('PUT', { title: 'Diubah guru lain' }, cookies.ahmad),
  );
  assert.equal(ahmadEdit.res.status, 403);
  const sitiDelete = await api(
    `/api/announcements/${state.sitiAnnouncement}`,
    { method: 'DELETE', headers: { Cookie: cookies.siti } },
  );
  assert.equal(sitiDelete.res.status, 200);
});

test('absensi alpa mengantre WhatsApp; gateway belum aktif antre jujur; dedupe', async () => {
  const today = todayWib();
  const payload = {
    classId: CLASS_MTS,
    date: today,
    records: [
      { studentId: STUDENT_TIGA, status: 'absent' },
      { studentId: STUDENT_EMPAT, status: 'present' },
    ],
  };
  const saved = await api('/api/attendance/bulk', jsonOptions('POST', payload, cookies.ahmad));
  assert.equal(saved.res.status, 200, JSON.stringify(saved.body));

  let rows = await outboxRows("WHERE kind = 'attendance'");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].guardian_id, GUARDIAN_1);
  assert.equal(rows[0].phone, '6280000000201');
  assert.equal(rows[0].status, 'queued');
  assert.match(rows[0].body, /alpa/);
  assert.match(rows[0].body, /Siswa Contoh Tiga/);

  // Simpan ulang status sama: tidak ada pesan baru.
  await api('/api/attendance/bulk', jsonOptions('POST', payload, cookies.ahmad));
  rows = await outboxRows("WHERE kind = 'attendance'");
  assert.equal(rows.length, 1);

  // Gateway belum aktif: worker tidak menandai gagal, percobaan tidak dihitung.
  const summary = await processOutbox(db, undefined, { secret: SECRET });
  assert.ok(summary.skippedNoProvider >= 1);
  assert.equal(summary.sent, 0);
  rows = await outboxRows("WHERE kind = 'attendance'");
  assert.equal(rows[0].status, 'queued');
  assert.equal(rows[0].attempts, 0);

  // Perubahan status membuat kabar baru.
  await api('/api/attendance/bulk', jsonOptions('POST', {
    ...payload,
    records: [
      { studentId: STUDENT_TIGA, status: 'sick' },
      { studentId: STUDENT_EMPAT, status: 'present' },
    ],
  }, cookies.ahmad));
  rows = await outboxRows("WHERE kind = 'attendance'");
  assert.equal(rows.length, 2);
  assert.match(rows[1].body, /sakit/);

  // Dedupe langsung di modul antrean.
  const first = await enqueueNotification(db, {
    institutionId: INSTITUTION, phone: '081234567890', kind: 'test',
    title: 'Uji dedupe', body: 'Halo', dedupeKey: 'uji-dedupe-1', bypassGates: true,
  });
  const second = await enqueueNotification(db, {
    institutionId: INSTITUTION, phone: '081234567890', kind: 'test',
    title: 'Uji dedupe', body: 'Halo', dedupeKey: 'uji-dedupe-1', bypassGates: true,
  });
  assert.equal(first.status, 'queued');
  assert.equal(second.status, 'deduped');
  assert.equal((await outboxRows("WHERE dedupe_key = 'uji-dedupe-1'")).length, 1);
});

test('pengaturan gateway: token terenkripsi, masked, secret kosong ditolak', async () => {
  // Tanpa secret, penyimpanan token ditolak jelas (langsung ke modul).
  await assert.rejects(
    updateNotificationSettings(db, {
      id: '40000000-0000-4000-8000-000000000001',
      institutionId: INSTITUTION, unitId: null, username: 'admin',
      displayName: 'Admin', role: 'system_admin',
      mustChangePassword: false, sessionId: 'uji',
    }, { provider: 'webhook', baseUrl: gatewayUrl, token: 'token-apa-pun' }, null),
    /NOTIFICATION_SECRET belum diatur/,
  );

  const token = 'token-rahasia-xyz-9876';
  const put = await api('/api/notifications/settings', jsonOptions('PUT', {
    provider: 'webhook',
    baseUrl: `${gatewayUrl}/webhook`,
    token,
  }, cookies.admin));
  assert.equal(put.res.status, 200, JSON.stringify(put.body));
  assert.equal(put.body.data.hasToken, true);
  assert.equal(put.body.data.tokenMasked, '••••9876');
  assert.ok(!JSON.stringify(put.body).includes(token), 'token utuh bocor di respons PUT');

  const getSettings = await get('/api/notifications/settings', cookies.admin);
  assert.equal(getSettings.body.data.tokenMasked, '••••9876');
  assert.ok(!JSON.stringify(getSettings.body).includes(token), 'token utuh bocor di respons GET');

  const stored = await db.query(
    'SELECT token_encrypted FROM notification_settings WHERE institution_id = $1',
    [INSTITUTION],
  );
  assert.ok(stored.rows[0].token_encrypted.startsWith('v1:'));
  assert.ok(!stored.rows[0].token_encrypted.includes(token));

  // Kepala boleh melihat (masked), tidak boleh mengubah.
  assert.equal((await get('/api/notifications/settings', cookies.kepala)).res.status, 200);
  assert.equal((await api('/api/notifications/settings', jsonOptions('PUT', {
    provider: 'none',
  }, cookies.kepala))).res.status, 403);
  assert.equal((await get('/api/notifications/settings', cookies.ortu)).res.status, 403);
});

test('kirim webhook: bentuk request benar dan antrean terkirim', async () => {
  gatewayRequests.length = 0;
  const summary = await processOutbox(db, undefined, { secret: SECRET });
  assert.ok(summary.sent >= 2, JSON.stringify(summary));
  const attendance = await outboxRows("WHERE kind = 'attendance'");
  assert.ok(attendance.every((row) => row.status === 'sent' && row.sent_at));

  const request = gatewayRequests.find((item) => item.url === '/webhook');
  assert.ok(request, 'webhook tidak terpanggil');
  assert.equal(request.method, 'POST');
  assert.equal(request.headers.authorization, 'Bearer token-rahasia-xyz-9876');
  const payload = JSON.parse(request.body);
  assert.equal(payload.to, '6280000000201');
  assert.equal(payload.kind, 'attendance');
  assert.match(payload.message, /Siswa Contoh Tiga/);
  assert.ok(!request.body.includes('token-rahasia-xyz-9876'));
});

test('kirim Fonnte dan WAHA: bentuk request benar', async () => {
  const fonntePut = await api('/api/notifications/settings', jsonOptions('PUT', {
    provider: 'fonnte', baseUrl: `${gatewayUrl}/fonnte`, token: 'fonnte-token-1234',
  }, cookies.admin));
  assert.equal(fonntePut.res.status, 200, JSON.stringify(fonntePut.body));
  gatewayRequests.length = 0;
  const fonnteSend = await api('/api/notifications/test-send', jsonOptions('POST', {
    phone: '0812-3456-7890', message: 'Halo dari uji Fonnte',
  }, cookies.admin));
  assert.equal(fonnteSend.res.status, 201, JSON.stringify(fonnteSend.body));
  assert.equal(fonnteSend.body.data.status, 'sent');
  const fonnteRequest = gatewayRequests.find((item) => item.url === '/fonnte');
  assert.ok(fonnteRequest);
  assert.equal(fonnteRequest.headers.authorization, 'fonnte-token-1234');
  const form = new URLSearchParams(fonnteRequest.body);
  assert.equal(form.get('target'), '6281234567890');
  assert.equal(form.get('message'), 'Halo dari uji Fonnte');

  const wahaPut = await api('/api/notifications/settings', jsonOptions('PUT', {
    provider: 'waha', baseUrl: gatewayUrl, sessionName: 'madrasah',
    token: 'waha-key-5555',
  }, cookies.admin));
  assert.equal(wahaPut.res.status, 200, JSON.stringify(wahaPut.body));
  gatewayRequests.length = 0;
  const wahaSend = await api('/api/notifications/test-send', jsonOptions('POST', {
    phone: '+6281234567890', message: 'Halo dari uji WAHA',
  }, cookies.admin));
  assert.equal(wahaSend.res.status, 201, JSON.stringify(wahaSend.body));
  assert.equal(wahaSend.body.data.status, 'sent');
  const wahaRequest = gatewayRequests.find((item) => item.url === '/api/sendText');
  assert.ok(wahaRequest);
  assert.equal(wahaRequest.headers['x-api-key'], 'waha-key-5555');
  const payload = JSON.parse(wahaRequest.body);
  assert.equal(payload.chatId, '6281234567890@c.us');
  assert.equal(payload.text, 'Halo dari uji WAHA');
  assert.equal(payload.session, 'madrasah');
});

test('gagal kirim: retry backoff 1m/5m/30m/2j, maksimal 5, lalu retry manual', async () => {
  gatewayMode = 'fail';
  const enqueued = await enqueueNotification(db, {
    institutionId: INSTITUTION, phone: '081234567890', kind: 'test',
    title: 'Uji gagal', body: 'Pesan yang akan gagal',
    dedupeKey: 'uji-gagal-1', bypassGates: true, important: true,
  });
  assert.equal(enqueued.status, 'queued');
  const t0 = new Date();
  await db.query(
    'UPDATE notification_outbox SET next_attempt_at = $2 WHERE id = $1',
    [enqueued.id, t0],
  );
  const delays = [60_000, 5 * 60_000, 30 * 60_000, 2 * 60 * 60_000];
  let now = t0;
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    const summary = await processOutbox(db, undefined, {
      secret: SECRET, now, onlyIds: [enqueued.id], sweepAnnouncements: false,
    });
    const rows = await outboxRows('WHERE id = $1', [enqueued.id]);
    assert.equal(rows[0].attempts, attempt);
    assert.match(rows[0].last_error, /HTTP 500/);
    assert.ok(!rows[0].last_error.includes('waha-key-5555'));
    if (attempt < 5) {
      assert.equal(summary.retried, 1);
      assert.equal(rows[0].status, 'queued');
      const next = new Date(rows[0].next_attempt_at).getTime();
      assert.equal(next - now.getTime(), delays[attempt - 1]);
      // Belum waktunya: tidak diproses.
      const early = await processOutbox(db, undefined, {
        secret: SECRET, now: new Date(now.getTime() + 1000),
        onlyIds: [enqueued.id], sweepAnnouncements: false,
      });
      assert.equal(early.processed, 0);
      now = new Date(next + 1000);
    } else {
      assert.equal(summary.failed, 1);
      assert.equal(rows[0].status, 'failed');
    }
  }

  // Retry manual admin mengembalikan ke antrean; gateway pulih -> terkirim.
  const retry = await api(
    `/api/notifications/outbox/${enqueued.id}/retry`,
    jsonOptions('POST', {}, cookies.admin),
  );
  assert.equal(retry.res.status, 200, JSON.stringify(retry.body));
  assert.equal(retry.body.data.status, 'queued');
  assert.equal(retry.body.data.attempts, 0);
  gatewayMode = 'ok';
  const summary = await processOutbox(db, undefined, {
    secret: SECRET, onlyIds: [enqueued.id], sweepAnnouncements: false,
  });
  assert.equal(summary.sent, 1);
  // Sudah terkirim tidak bisa di-retry.
  const retrySent = await api(
    `/api/notifications/outbox/${enqueued.id}/retry`,
    jsonOptions('POST', {}, cookies.admin),
  );
  assert.equal(retrySent.res.status, 409);
});

test('nomor invalid gagal permanen dan tercatat', async () => {
  const enqueued = await enqueueNotification(db, {
    institutionId: INSTITUTION, phone: '12345', kind: 'test',
    title: 'Nomor salah', body: 'Halo', dedupeKey: 'uji-nomor-invalid',
    bypassGates: true,
  });
  assert.equal(enqueued.status, 'failed');
  const rows = await outboxRows("WHERE dedupe_key = 'uji-nomor-invalid'");
  assert.equal(rows[0].status, 'failed');
  assert.match(rows[0].last_error, /tidak valid/);

  const testSend = await api('/api/notifications/test-send', jsonOptions('POST', {
    phone: 'bukan-nomor',
  }, cookies.admin));
  assert.equal(testSend.res.status, 201);
  assert.equal(testSend.body.data.status, 'failed');
});

test('jam tenang menunda pesan biasa, pesan penting menembus', async () => {
  const put = await api('/api/notifications/settings', jsonOptions('PUT', {
    quietHours: { enabled: true, start: '21:00', end: '05:00' },
  }, cookies.admin));
  assert.equal(put.res.status, 200);
  // 15.00 UTC = 22.00 WIB (jam tenang). Berakhir 05.00 WIB = 22.00 UTC.
  const quietNow = new Date('2026-12-15T15:00:00.000Z');
  const deferred = await enqueueNotification(db, {
    institutionId: INSTITUTION, phone: '081234567890', kind: 'announcement',
    title: 'Biasa', body: 'Pesan biasa', dedupeKey: 'uji-jam-tenang-biasa',
    bypassGates: true, now: quietNow,
  });
  const rows = await outboxRows('WHERE id = $1', [deferred.id]);
  assert.equal(new Date(rows[0].next_attempt_at).toISOString(), '2026-12-15T22:00:00.000Z');

  const important = await enqueueNotification(db, {
    institutionId: INSTITUTION, phone: '081234567890', kind: 'announcement',
    title: 'Penting', body: 'Pesan penting', dedupeKey: 'uji-jam-tenang-penting',
    bypassGates: true, important: true, now: quietNow,
  });
  const importantRows = await outboxRows('WHERE id = $1', [important.id]);
  assert.equal(
    new Date(importantRows[0].next_attempt_at).toISOString(),
    quietNow.toISOString(),
  );

  // Worker pada jam tenang menunda baris yang sudah jatuh tempo.
  await db.query(
    'UPDATE notification_outbox SET next_attempt_at = $2 WHERE id = $1',
    [deferred.id, quietNow],
  );
  const summary = await processOutbox(db, undefined, {
    secret: SECRET, now: quietNow, onlyIds: [deferred.id],
    sweepAnnouncements: false,
  });
  assert.equal(summary.deferredQuietHours, 1);
  assert.equal(summary.sent, 0);
  const afterRows = await outboxRows('WHERE id = $1', [deferred.id]);
  assert.equal(
    new Date(afterRows[0].next_attempt_at).toISOString(),
    '2026-12-15T22:00:00.000Z',
  );

  // Kembalikan jam tenang mati untuk tes berikutnya.
  await api('/api/notifications/settings', jsonOptions('PUT', {
    quietHours: { enabled: false, start: '21:00', end: '05:00' },
  }, cookies.admin));
});

test('berhenti berlangganan dan sakelar admin dihormati; templat bisa diubah', async () => {
  const prefs = await get('/api/notifications/preferences', cookies.ortu);
  assert.equal(prefs.res.status, 200);
  assert.ok(prefs.body.data.every((item) => item.enabled));
  const putPrefs = await api('/api/notifications/preferences', jsonOptions('PUT', {
    preferences: { attendance: false },
  }, cookies.ortu));
  assert.equal(putPrefs.res.status, 200);
  assert.equal(
    putPrefs.body.data.find((item) => item.kind === 'attendance').enabled, false,
  );

  const before = (await outboxRows("WHERE kind = 'attendance'")).length;
  await api('/api/attendance/bulk', jsonOptions('POST', {
    classId: CLASS_MTS,
    date: todayWib(),
    records: [
      { studentId: STUDENT_TIGA, status: 'permission' },
      { studentId: STUDENT_EMPAT, status: 'present' },
    ],
  }, cookies.ahmad));
  assert.equal((await outboxRows("WHERE kind = 'attendance'")).length, before);

  await api('/api/notifications/preferences', jsonOptions('PUT', {
    kind: 'attendance', enabled: true,
  }, cookies.ortu));

  // Sakelar admin: jenis tugas dimatikan -> tugas baru tidak mengantre.
  await api('/api/notifications/settings', jsonOptions('PUT', {
    enabledKinds: { assignment: false },
  }, cookies.admin));
  const dueAt = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString();
  const assignmentOff = await api('/api/assignments', jsonOptions('POST', {
    classId: CLASS_MTS, subjectId: SUBJECT_MTK,
    title: 'Tugas saat notifikasi mati (uji)', dueAt, status: 'published',
  }, cookies.ahmad));
  assert.equal(assignmentOff.res.status, 201, JSON.stringify(assignmentOff.body));
  assert.equal((await outboxRows("WHERE kind = 'assignment'")).length, 0);

  await api('/api/notifications/settings', jsonOptions('PUT', {
    enabledKinds: { assignment: true },
    templates: {
      attendance: 'Halo {namaOrangTua}, {namaAnak} tercatat {status} pada {tanggal}.',
    },
  }, cookies.admin));
  const assignmentOn = await api('/api/assignments', jsonOptions('POST', {
    classId: CLASS_MTS, subjectId: SUBJECT_MTK,
    title: 'Tugas baru untuk orang tua (uji)', dueAt, status: 'published',
  }, cookies.ahmad));
  assert.equal(assignmentOn.res.status, 201, JSON.stringify(assignmentOn.body));
  const assignmentRows = await outboxRows("WHERE kind = 'assignment'");
  assert.equal(assignmentRows.length, 1);
  assert.equal(assignmentRows[0].guardian_id, GUARDIAN_1);
  assert.match(assignmentRows[0].body, /Tugas baru untuk orang tua/);

  // Templat kustom dipakai pemicu absensi berikutnya (anak MI).
  await api('/api/attendance/bulk', jsonOptions('POST', {
    classId: CLASS_MI,
    date: todayWib(),
    records: [
      { studentId: STUDENT_MI_1, status: 'absent' },
      { studentId: STUDENT_MI_2, status: 'present' },
    ],
  }, cookies.siti));
  const custom = await outboxRows(
    "WHERE kind = 'attendance' AND student_id = $1", [STUDENT_MI_1],
  );
  assert.equal(custom.length, 1);
  assert.match(custom[0].body, /^Halo Orang Tua Contoh Satu, Ananda Contoh Satu tercatat alpa/);

  // Templat dikosongkan = kembali bawaan.
  const reset = await api('/api/notifications/settings', jsonOptions('PUT', {
    templates: { attendance: '' },
  }, cookies.admin));
  assert.match(reset.body.data.templates.attendance, /Assalamu'alaikum/);
});

test('pemicu pengumuman penting, nilai terbit, dan keputusan izin', async () => {
  // Pengumuman terjadwal yang diterbitkan sekarang -> orang tua MTs dikabari.
  const publish = await api(
    `/api/announcements/${state.scheduledAnnouncement}`,
    jsonOptions('PUT', { publishAt: new Date().toISOString() }, cookies.admin),
  );
  assert.equal(publish.res.status, 200, JSON.stringify(publish.body));
  const announcementRows = await outboxRows(
    "WHERE kind = 'announcement' AND related_id = $1", [state.scheduledAnnouncement],
  );
  assert.equal(announcementRows.length, 1);
  assert.equal(announcementRows[0].guardian_id, GUARDIAN_1);
  assert.equal(announcementRows[0].important, true);

  // Pengumuman penting MI -> kedua orang tua anak MI.
  const miImportant = await api('/api/announcements', jsonOptions('POST', {
    unitId: MI, targetRoles: ['guardian'], important: true,
    title: 'Libur MI besok (uji)', body: 'MI libur besok.',
  }, cookies.admin));
  assert.equal(miImportant.res.status, 201);
  const miRows = await outboxRows(
    "WHERE kind = 'announcement' AND related_id = $1", [miImportant.body.data.id],
  );
  assert.equal(miRows.length, 2);

  // Nilai diterbitkan -> orang tua rombel.
  const publishGrades = await api('/api/grades/publish', jsonOptions('POST', {
    classId: CLASS_MTS, subjectId: SUBJECT_MTK,
  }, cookies.ahmad));
  assert.equal(publishGrades.res.status, 200, JSON.stringify(publishGrades.body));
  const gradeRows = await outboxRows("WHERE kind = 'grade_published'");
  assert.equal(gradeRows.length, 1);
  assert.equal(gradeRows[0].guardian_id, GUARDIAN_1);
  assert.match(gradeRows[0].body, /Matematika/);

  // Portal kini menampilkan nilai terbit terbaru.
  const portal = await get('/api/portal/children', cookies.ortu);
  const mts = portal.body.data.find((child) => child.studentId === STUDENT_TIGA);
  assert.ok(mts.latestGrades.some((grade) => grade.subjectName === 'Matematika'));

  // Izin diajukan orang tua lalu disetujui wali kelas -> kabar ke pengaju.
  const leave = await api('/api/leave-requests', jsonOptions('POST', {
    studentId: STUDENT_TIGA, kind: 'permission',
    startsOn: '2026-12-20', endsOn: '2026-12-20',
    reason: 'Keperluan keluarga (uji)',
  }, cookies.ortu));
  assert.equal(leave.res.status, 201, JSON.stringify(leave.body));
  const decide = await api(
    `/api/leave-requests/${leave.body.data.id}/decide`,
    jsonOptions('POST', { status: 'approved', decisionNote: 'Silakan.' }, cookies.ahmad),
  );
  assert.equal(decide.res.status, 200, JSON.stringify(decide.body));
  const leaveRows = await outboxRows("WHERE kind = 'leave_decision'");
  assert.equal(leaveRows.length, 1);
  assert.equal(leaveRows[0].guardian_id, GUARDIAN_1);
  assert.match(leaveRows[0].body, /disetujui/);
});

test('akun orang tua dibuatkan admin: username nomor WA, sandi sekali, wajib ganti', async () => {
  const list = await get('/api/master/guardians', cookies.admin);
  assert.equal(list.res.status, 200, JSON.stringify(list.body));
  const guardian2 = list.body.data.find((item) => item.id === GUARDIAN_2);
  assert.equal(guardian2.hasAccount, false);
  assert.equal(guardian2.phoneNormalized, '6280000000202');
  assert.equal(guardian2.children.length, 1);
  assert.equal((await get('/api/master/guardians', cookies.ortu)).res.status, 403);

  const created = await api(
    `/api/master/guardians/${GUARDIAN_2}/account`,
    jsonOptions('POST', {}, cookies.admin),
  );
  assert.equal(created.res.status, 201, JSON.stringify(created.body));
  assert.equal(created.body.data.username, '6280000000202');
  assert.ok(created.body.data.initialPassword.length >= 12);
  assert.equal(created.body.data.mustChangePassword, true);

  // Sudah punya akun: ditolak tanpa resetPassword.
  const again = await api(
    `/api/master/guardians/${GUARDIAN_2}/account`,
    jsonOptions('POST', {}, cookies.admin),
  );
  assert.equal(again.res.status, 409);

  // Masuk dengan sandi awal: wajib ganti sebelum portal bisa dibuka.
  const cookie2 = await login('6280000000202', created.body.data.initialPassword);
  const blocked = await get('/api/portal/children', cookie2);
  assert.equal(blocked.res.status, 403);
  assert.equal(blocked.body.error.code, 'password_change_required');
  const changed = await api('/api/auth/change-password', jsonOptions('POST', {
    currentPassword: created.body.data.initialPassword,
    newPassword: 'sandi-ortu-dua-123',
  }, cookie2));
  assert.equal(changed.res.status, 200, JSON.stringify(changed.body));
  const portal2 = await get('/api/portal/children', cookie2);
  assert.equal(portal2.res.status, 200);
  assert.equal(portal2.body.data.length, 1);
  assert.equal(portal2.body.data[0].studentId, STUDENT_MI_2);

  // Reset kata sandi oleh admin menampilkan sandi baru sekali.
  const reset = await api(
    `/api/master/guardians/${GUARDIAN_2}/account`,
    jsonOptions('POST', { resetPassword: true }, cookies.admin),
  );
  assert.equal(reset.res.status, 201);
  assert.ok(reset.body.data.initialPassword);
  assert.notEqual(reset.body.data.initialPassword, created.body.data.initialPassword);

  // Guardian tanpa nomor valid: username pilihan admin wajib.
  const noPhone = await db.query(
    `INSERT INTO guardians (institution_id, full_name, phone_whatsapp)
     VALUES ($1, 'Orang Tua Tanpa Nomor (Uji)', '123') RETURNING id`,
    [INSTITUTION],
  );
  const noPhoneId = noPhone.rows[0].id;
  const rejected = await api(
    `/api/master/guardians/${noPhoneId}/account`,
    jsonOptions('POST', {}, cookies.admin),
  );
  assert.equal(rejected.res.status, 400);
  const withUsername = await api(
    `/api/master/guardians/${noPhoneId}/account`,
    jsonOptions('POST', { username: 'ortu.tanpa.nomor' }, cookies.admin),
  );
  assert.equal(withUsername.res.status, 201, JSON.stringify(withUsername.body));
  assert.equal(withUsername.body.data.username, 'ortu.tanpa.nomor');

  // Guru tidak bisa membuatkan akun orang tua.
  assert.equal((await api(
    `/api/master/guardians/${GUARDIAN_1}/account`,
    jsonOptions('POST', { resetPassword: true }, cookies.siti),
  )).res.status, 403);
});

test('daftar antrean admin: filter, statistik, dan guard', async () => {
  const list = await get('/api/notifications/outbox?status=sent&pageSize=5', cookies.admin);
  assert.equal(list.res.status, 200, JSON.stringify(list.body));
  assert.ok(list.body.data.every((item) => item.status === 'sent'));
  assert.ok(list.body.stats.sent >= 2);
  assert.ok('queued' in list.body.stats && 'failed' in list.body.stats);

  const byKind = await get('/api/notifications/outbox?kind=attendance', cookies.kepala);
  assert.equal(byKind.res.status, 200);
  assert.ok(byKind.body.data.every((item) => item.kind === 'attendance'));

  assert.equal((await get('/api/notifications/outbox', cookies.ortu)).res.status, 403);
  assert.equal(
    (await get('/api/notifications/outbox?status=aneh', cookies.admin)).res.status, 400,
  );
});

test('versi aplikasi 0.6.0', async () => {
  const info = await get('/api/info');
  assert.equal(info.body.version, '0.6.0');
  assert.match(info.body.description, /tidak boleh dijual/);
});
