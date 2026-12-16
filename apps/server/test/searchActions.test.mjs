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
const INSTITUTION = '10000000-0000-4000-8000-000000000001';
const MI = '20000000-0000-4000-8000-000000000001';
const MTS = '20000000-0000-4000-8000-000000000002';
const YEAR = '30000000-0000-4000-8000-000000000001';
const SEMESTER = '31000000-0000-4000-8000-000000000001';
const SUBJECT_MTK = '50000000-0000-4000-8000-000000000007';
const SUBJECT_BA = '50000000-0000-4000-8000-000000000005';
const SUBJECT_FK = '50000000-0000-4000-8000-000000000003';
const TEACHER_SITI = '60000000-0000-4000-8000-000000000001';
const TEACHER_AHMAD = '60000000-0000-4000-8000-000000000002';
const TEACHER_FATIMAH = '60000000-0000-4000-8000-000000000003';
const CLASS_1A = '70000000-0000-4000-8000-000000000001';
const CLASS_7A = '70000000-0000-4000-8000-000000000002';
const STUDENT_SATU = '80000000-0000-4000-8000-000000000001';
const STUDENT_TIGA = '80000000-0000-4000-8000-000000000003';
const STUDENT_EMPAT = '80000000-0000-4000-8000-000000000004';
const GUARDIAN_1 = '90000000-0000-4000-8000-000000000001';
const ASSIGNMENT_MI = 'b0000000-0000-4000-8000-000000000011';
const ASSIGNMENT_MTS = 'b0000000-0000-4000-8000-000000000012';

let db;
let server;
let baseUrl;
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
  try { body = JSON.parse(text); } catch { body = text; }
  return { res, body };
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

async function search(cookie, q, unitId) {
  const params = new URLSearchParams({ q });
  if (unitId) params.set('unitId', unitId);
  const { res, body } = await get(`/api/search?${params}`, cookie);
  assert.equal(res.status, 200, `search ${q}: ${JSON.stringify(body)}`);
  return body.data;
}

async function actions(cookie, unitId) {
  const params = new URLSearchParams();
  if (unitId) params.set('unitId', unitId);
  const suffix = params.toString() ? `?${params}` : '';
  const { res, body } = await get(`/api/actions${suffix}`, cookie);
  assert.equal(res.status, 200, `actions: ${JSON.stringify(body)}`);
  return body;
}

function titles(results, type) {
  return results.filter((row) => row.type === type).map((row) => row.title);
}

function todayWib() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());
}

function dayOfWeek(date) {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return day === 0 ? 7 : day;
}

before(async () => {
  const pglite = new PGlite();
  const migrationFiles = fs.readdirSync(path.join(serverDir, 'migrations'))
    .filter((name) => /^\d+_.+\.sql$/.test(name)).sort();
  for (const file of migrationFiles) {
    await pglite.exec(fs.readFileSync(path.join(serverDir, 'migrations', file), 'utf8'));
  }
  await pglite.exec(fs.readFileSync(path.join(serverDir, 'seed.sql'), 'utf8'));
  db = pgliteAdapter(pglite);

  const hash = await hashPassword('kata-sandi-uji-123');
  await db.query(
    `INSERT INTO users (id, institution_id, unit_id, username, password_hash, display_name, role) VALUES
     ('40000000-0000-4000-8000-000000000070', $1, $2, 'admin.mts', $3, 'Admin MTs', 'madrasah_admin'),
     ('40000000-0000-4000-8000-000000000071', $1, $2, 'kepala.mts', $3, 'Kepala MTs', 'principal'),
     ('40000000-0000-4000-8000-000000000072', $1, $2, 'waka.mts', $3, 'Waka MTs', 'vice_curriculum'),
     ('40000000-0000-4000-8000-000000000073', $1, NULL, 'guru.ahmad', $3, 'Ahmad Contoh', 'teacher'),
     ('40000000-0000-4000-8000-000000000074', $1, NULL, 'guru.siti', $3, 'Siti Contoh', 'teacher'),
     ('40000000-0000-4000-8000-000000000075', $1, $2, 'siswa.tiga', $3, 'Siswa Contoh Tiga', 'student'),
     ('40000000-0000-4000-8000-000000000076', $1, NULL, 'ortu.satu', $3, 'Orang Tua Contoh Satu', 'guardian'),
     ('40000000-0000-4000-8000-000000000077', $1, $2, 'bendahara.mts', $3, 'Bendahara MTs', 'treasurer')`,
    [INSTITUTION, MTS, hash],
  );
  await db.query('UPDATE teachers SET user_id = $1 WHERE id = $2',
    ['40000000-0000-4000-8000-000000000073', TEACHER_AHMAD]);
  await db.query('UPDATE teachers SET user_id = $1 WHERE id = $2',
    ['40000000-0000-4000-8000-000000000074', TEACHER_SITI]);
  await db.query('UPDATE students SET user_id = $1 WHERE id = $2',
    ['40000000-0000-4000-8000-000000000075', STUDENT_TIGA]);
  await db.query('UPDATE guardians SET user_id = $1 WHERE id = $2',
    ['40000000-0000-4000-8000-000000000076', GUARDIAN_1]);

  const webDist = fs.mkdtempSync(path.join(os.tmpdir(), 'lms-madrasah-web-'));
  fs.writeFileSync(path.join(webDist, 'index.html'), '<h1>LMS Madrasah</h1>');
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lms-madrasah-data-'));
  server = createApp(
    {
      host: '127.0.0.1', port: 0, databaseUrl: null, webDist,
      sessionTtlDays: 7, cookieSecure: false, dataDir,
      maxUploadBytes: 5 * 1024 * 1024,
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
    adminMts: 'admin.mts', kepala: 'kepala.mts', waka: 'waka.mts',
    ahmad: 'guru.ahmad', siti: 'guru.siti', tiga: 'siswa.tiga',
    ortu: 'ortu.satu', bendahara: 'bendahara.mts',
  })) {
    cookies[key] = await login(username, 'kata-sandi-uji-123');
  }
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
});

test('search admin: siswa, guru, rombel, mapel, pengumuman + bentuk hasil', async () => {
  const siswa = await search(cookies.admin, 'Siswa Contoh');
  assert.deepEqual(titles(siswa, 'student').sort(),
    ['Siswa Contoh Empat', 'Siswa Contoh Tiga']);
  const tiga = siswa.find((row) => row.id === STUDENT_TIGA);
  assert.equal(tiga.page, 'master');
  assert.equal(tiga.unitId, MTS);
  assert.match(tiga.subtitle, /Rombel 7A/);
  assert.deepEqual(Object.keys(tiga).sort(),
    ['id', 'page', 'subtitle', 'title', 'type', 'unitId']);

  const mapel = await search(cookies.admin, 'Matematika');
  assert.ok(titles(mapel, 'subject').includes('Matematika'));

  const pengumuman = await search(cookies.admin, 'Penilaian');
  const pts = pengumuman.find((row) => row.type === 'announcement');
  assert.ok(pts, JSON.stringify(pengumuman));
  assert.match(pts.title, /Penilaian Tengah Semester/);
  assert.equal(pts.page, 'announcements');
  assert.equal(pts.unitId, MTS);

  const rombel = await search(cookies.admin, '7A');
  assert.ok(titles(rombel, 'class').includes('7A'));

  const guru = await search(cookies.admin, 'Ahmad');
  assert.ok(titles(guru, 'teacher').some((title) => title.includes('Ahmad')));

  // Admin unit hanya unitnya.
  assert.equal(titles(await search(cookies.adminMts, 'Ananda'), 'student').length, 0);
  assert.ok(titles(await search(cookies.adminMts, 'Tiga'), 'student').length >= 1);
  assert.ok(titles(await search(cookies.kepala, 'Tiga'), 'student').length >= 1);
  assert.equal(titles(await search(cookies.waka, 'Ananda'), 'student').length, 0);
});

test('search: query pendek, wildcard, dan injeksi tidak membocorkan data', async () => {
  assert.deepEqual(await search(cookies.admin, 'S'), []);
  assert.deepEqual(await search(cookies.admin, '%%'), []);
  assert.deepEqual(await search(cookies.admin, "' OR 1=1 --"), []);
  const tanpaLogin = await get('/api/search?q=Tiga');
  assert.equal(tanpaLogin.res.status, 401);
});

test('search siswa: hanya dirinya, rombelnya, mapel rombelnya, pengumuman sasaran', async () => {
  assert.ok(titles(await search(cookies.tiga, 'Tiga'), 'student')
    .includes('Siswa Contoh Tiga'));
  // Teman sekelas dan siswa unit lain tidak ditemukan.
  assert.equal(titles(await search(cookies.tiga, 'Empat'), 'student').length, 0);
  assert.equal(titles(await search(cookies.tiga, 'Ananda'), 'student').length, 0);
  assert.equal(titles(await search(cookies.tiga, 'Santri'), 'student').length, 0);
  // Rombelnya saja.
  assert.ok(titles(await search(cookies.tiga, '7A'), 'class').includes('7A'));
  assert.equal(titles(await search(cookies.tiga, '1A'), 'class').length, 0);
  assert.equal(titles(await search(cookies.tiga, '10A'), 'class').length, 0);
  // Mapel yang diajarkan di rombelnya saja (MTK + Bahasa Arab ada, Inggris tidak).
  assert.ok(titles(await search(cookies.tiga, 'Matematika'), 'subject')
    .includes('Matematika'));
  assert.ok(titles(await search(cookies.tiga, 'Bahasa Arab'), 'subject')
    .includes('Bahasa Arab'));
  assert.equal(titles(await search(cookies.tiga, 'Bahasa Inggris'), 'subject').length, 0);
  // Guru tidak dicari siswa.
  assert.equal(titles(await search(cookies.tiga, 'Ahmad'), 'teacher').length, 0);
  // Pengumuman sasaran siswa MTs ya, pengumuman wali MI tidak.
  assert.ok(titles(await search(cookies.tiga, 'Penilaian'), 'announcement').length >= 1);
  assert.equal(titles(await search(cookies.tiga, 'Buku Penghubung'), 'announcement').length, 0);
});

test('search orang tua: hanya anaknya lintas unit', async () => {
  assert.ok(titles(await search(cookies.ortu, 'Contoh Satu'), 'student')
    .includes('Ananda Contoh Satu'));
  assert.ok(titles(await search(cookies.ortu, 'Tiga'), 'student')
    .includes('Siswa Contoh Tiga'));
  assert.equal(titles(await search(cookies.ortu, 'Empat'), 'student').length, 0);
  assert.equal(titles(await search(cookies.ortu, 'Contoh Dua'), 'student').length, 0);
  assert.ok(titles(await search(cookies.ortu, '1A'), 'class').includes('1A'));
  assert.ok(titles(await search(cookies.ortu, '7A'), 'class').includes('7A'));
  assert.equal(titles(await search(cookies.ortu, '10A'), 'class').length, 0);
  assert.ok(titles(await search(cookies.ortu, 'Matematika'), 'subject')
    .includes('Matematika'));
  assert.equal(titles(await search(cookies.ortu, 'Ahmad'), 'teacher').length, 0);
  assert.ok(titles(await search(cookies.ortu, 'Buku Penghubung'), 'announcement').length >= 1);
  assert.ok(titles(await search(cookies.ortu, 'Penilaian'), 'announcement').length >= 1);
});

test('search guru terbatas pada rombel diajar/wali dan guru seunit', async () => {
  // Ahmad: wali + pengajar MTK 7A (MTs).
  assert.ok(titles(await search(cookies.ahmad, 'Tiga'), 'student').length >= 1);
  assert.ok(titles(await search(cookies.ahmad, 'Empat'), 'student').length >= 1);
  assert.equal(titles(await search(cookies.ahmad, 'Ananda'), 'student').length, 0);
  assert.equal(titles(await search(cookies.ahmad, 'Santri'), 'student').length, 0);
  assert.ok(titles(await search(cookies.ahmad, 'Fatimah'), 'teacher').length >= 1);
  assert.equal(titles(await search(cookies.ahmad, 'Siti'), 'teacher').length, 0);
  assert.ok(titles(await search(cookies.ahmad, '7A'), 'class').includes('7A'));
  assert.equal(titles(await search(cookies.ahmad, '1A'), 'class').length, 0);
  assert.ok(titles(await search(cookies.ahmad, 'Matematika'), 'subject')
    .includes('Matematika'));
  // Siti: guru kelas MI 1A.
  assert.ok(titles(await search(cookies.siti, 'Ananda'), 'student').length >= 2);
  assert.equal(titles(await search(cookies.siti, 'Tiga'), 'student').length, 0);
  assert.equal(titles(await search(cookies.siti, 'Ahmad'), 'teacher').length, 0);
});

test('search bendahara sesuai unit terlihat; unitId divalidasi', async () => {
  assert.ok(titles(await search(cookies.bendahara, 'Tiga'), 'student').length >= 1);
  assert.equal(titles(await search(cookies.bendahara, 'Ananda'), 'student').length, 0);
  assert.ok(titles(await search(cookies.bendahara, 'Matematika'), 'subject')
    .includes('Matematika'));
  // Pengumuman PTS sasarannya orang tua+siswa, bukan bendahara.
  assert.equal(titles(await search(cookies.bendahara, 'Penilaian'), 'announcement').length, 0);

  const unitLain = await get(`/api/search?q=Ananda&unitId=${MI}`, cookies.adminMts);
  assert.equal(unitLain.res.status, 403);
  const unitSiswa = await get(`/api/search?q=Ananda&unitId=${MI}`, cookies.tiga);
  assert.equal(unitSiswa.res.status, 403);
  const unitRusak = await get('/api/search?q=Tiga&unitId=bukan-uuid', cookies.admin);
  assert.equal(unitRusak.res.status, 400);
  const unitAsing = await get(
    '/api/search?q=Tiga&unitId=20000000-0000-4000-8000-000000000099', cookies.admin,
  );
  assert.equal(unitAsing.res.status, 403);
  // Filter unit mempersempit hasil admin sistem.
  assert.equal(
    titles(await search(cookies.admin, 'Ananda', MTS), 'student').length, 0,
  );
  assert.ok(
    titles(await search(cookies.admin, 'Ananda', MI), 'student').length >= 2,
  );
  const actionsUnitLain = await get(`/api/actions?unitId=${MI}`, cookies.adminMts);
  assert.equal(actionsUnitLain.res.status, 403);
});

test('actions: bentuk counts/items dan bendahara tanpa data pembelajaran', async () => {
  const body = await actions(cookies.bendahara);
  assert.deepEqual(Object.keys(body.counts).sort(),
    ['announcements', 'assignments', 'attendance', 'journal', 'notifications']);
  assert.equal(body.counts.assignments, 0);
  assert.equal(body.counts.attendance, 0);
  assert.equal(body.counts.journal, 0);
  assert.equal(body.counts.notifications, 0);
  assert.ok(body.items.every((item) => item.page === 'announcements'));
  for (const item of body.items) {
    assert.deepEqual(Object.keys(item).sort(),
      ['count', 'detail', 'id', 'kind', 'page', 'priority', 'title']);
  }
});

test('actions tugas: belum dinilai untuk guru/admin, tenggat dekat untuk siswa/orang tua', async () => {
  const base = {
    admin: (await actions(cookies.admin)).counts.assignments,
    adminMts: (await actions(cookies.adminMts)).counts.assignments,
    ahmad: (await actions(cookies.ahmad)).counts.assignments,
    siti: (await actions(cookies.siti)).counts.assignments,
    tiga: (await actions(cookies.tiga)).counts.assignments,
    ortu: (await actions(cookies.ortu)).counts.assignments,
  };
  // Satu pengumpulan MTs belum dinilai, satu sudah dinilai, satu MI belum dinilai.
  await db.query(
    `INSERT INTO submissions (assignment_id, student_id, text) VALUES ($1, $2, 'jawaban uji')`,
    [ASSIGNMENT_MTS, STUDENT_TIGA],
  );
  await db.query(
    `INSERT INTO submissions (assignment_id, student_id, text, score) VALUES ($1, $2, 'jawaban uji', 90)`,
    [ASSIGNMENT_MTS, STUDENT_EMPAT],
  );
  await db.query(
    `INSERT INTO submissions (assignment_id, student_id, text) VALUES ($1, $2, 'jawaban uji')`,
    [ASSIGNMENT_MI, STUDENT_SATU],
  );
  assert.equal((await actions(cookies.ahmad)).counts.assignments, base.ahmad + 1);
  assert.equal((await actions(cookies.siti)).counts.assignments, base.siti + 1);
  assert.equal((await actions(cookies.adminMts)).counts.assignments, base.adminMts + 1);
  assert.equal((await actions(cookies.admin)).counts.assignments, base.admin + 2);
  assert.equal((await actions(cookies.kepala)).counts.assignments, 0);
  assert.equal((await actions(cookies.waka)).counts.assignments, 0);
  assert.equal((await actions(cookies.bendahara)).counts.assignments, 0);

  // Tugas baru tenggat 2 hari untuk 7A; yang jauh dan yang draf tidak dihitung.
  const dueSoon = 'e1000000-0000-4000-8000-000000000001';
  await db.query(
    `INSERT INTO assignments
       (id, institution_id, unit_id, subject_id, class_id, teacher_id, title, due_at, status)
     VALUES
       ($1, $2, $3, $4, $5, $6, 'Latihan Uji Tenggat Dekat', now() + interval '2 days', 'published'),
       ('e1000000-0000-4000-8000-000000000002', $2, $3, $4, $5, $6, 'Latihan Uji Jauh', now() + interval '30 days', 'published'),
       ('e1000000-0000-4000-8000-000000000003', $2, $3, $4, $5, $6, 'Latihan Uji Draf', now() + interval '1 day', 'draft')`,
    [dueSoon, INSTITUTION, MTS, SUBJECT_MTK, CLASS_7A, TEACHER_AHMAD],
  );
  const siswaActions = await actions(cookies.tiga);
  assert.equal(siswaActions.counts.assignments, base.tiga + 1);
  const dueItem = siswaActions.items.find((item) => item.kind === 'assignments_due_soon');
  assert.ok(dueItem, JSON.stringify(siswaActions.items));
  assert.equal(dueItem.page, 'assignments');
  assert.match(dueItem.detail, /Latihan Uji Tenggat Dekat/);
  assert.equal((await actions(cookies.ortu)).counts.assignments, base.ortu + 1);

  // Setelah dikumpul, hitungan siswa turun dan antrean nilai guru naik.
  await db.query(
    `INSERT INTO submissions (assignment_id, student_id, text) VALUES ($1, $2, 'selesai')`,
    [dueSoon, STUDENT_TIGA],
  );
  assert.equal((await actions(cookies.tiga)).counts.assignments, base.tiga);
  assert.equal((await actions(cookies.ahmad)).counts.assignments, base.ahmad + 2);
});

test('actions izin menunggu: wali/admin/kepala saja', async () => {
  const base = {
    ahmad: (await actions(cookies.ahmad)).counts.attendance,
    siti: (await actions(cookies.siti)).counts.attendance,
    adminMts: (await actions(cookies.adminMts)).counts.attendance,
    kepala: (await actions(cookies.kepala)).counts.attendance,
    admin: (await actions(cookies.admin)).counts.attendance,
  };
  await db.query(
    `INSERT INTO leave_requests (unit_id, student_id, kind, starts_on, ends_on, reason, status)
     VALUES
       ($1, $3, 'sick', CURRENT_DATE, CURRENT_DATE, 'demam uji', 'pending'),
       ($2, $4, 'permission', CURRENT_DATE, CURRENT_DATE, 'acara keluarga uji', 'pending'),
       ($1, $5, 'sick', CURRENT_DATE, CURRENT_DATE, 'sudah diputuskan uji', 'approved')`,
    [MTS, MI, STUDENT_TIGA, STUDENT_SATU, STUDENT_EMPAT],
  );
  assert.equal((await actions(cookies.ahmad)).counts.attendance, base.ahmad + 1);
  assert.equal((await actions(cookies.siti)).counts.attendance, base.siti + 1);
  assert.equal((await actions(cookies.adminMts)).counts.attendance, base.adminMts + 1);
  assert.equal((await actions(cookies.kepala)).counts.attendance, base.kepala + 1);
  assert.equal((await actions(cookies.admin)).counts.attendance, base.admin + 2);
  assert.equal((await actions(cookies.waka)).counts.attendance, 0);
  assert.equal((await actions(cookies.bendahara)).counts.attendance, 0);
  assert.equal((await actions(cookies.tiga)).counts.attendance, 0);
  assert.equal((await actions(cookies.ortu)).counts.attendance, 0);
  const item = (await actions(cookies.ahmad)).items
    .find((row) => row.kind === 'leave_pending');
  assert.ok(item);
  assert.equal(item.page, 'attendance');
  assert.equal(item.priority, 'high');
});

test('actions jurnal hari ini: guru sendiri, admin/kepala/waka per unit', async () => {
  const date = todayWib();
  const dow = dayOfWeek(date);
  const base = {
    ahmad: (await actions(cookies.ahmad)).counts.journal,
    siti: (await actions(cookies.siti)).counts.journal,
    adminMts: (await actions(cookies.adminMts)).counts.journal,
    kepala: (await actions(cookies.kepala)).counts.journal,
    waka: (await actions(cookies.waka)).counts.journal,
  };
  const slotAhmad = 'e2000000-0000-4000-8000-000000000001';
  const slotFatimah = 'e2000000-0000-4000-8000-000000000002';
  const slotSiti = 'e2000000-0000-4000-8000-000000000003';
  await db.query(
    `INSERT INTO schedule_slots
       (id, unit_id, academic_year_id, semester_id, class_id, subject_id, teacher_id,
        day_of_week, period, start_time, end_time, room)
     VALUES
       ($1, $4, $7, $8, $9, $10, $12, $13, 15, '13:00', '13:40', 'Ruang Uji A'),
       ($2, $4, $7, $8, $9, $11, $14, $13, 16, '13:40', '14:20', 'Ruang Uji B'),
       ($3, $5, $7, $8, $6, $15, $16, $13, 15, '13:00', '13:35', 'Ruang Uji C')`,
    [
      slotAhmad, slotFatimah, slotSiti, MTS, MI, CLASS_1A, YEAR, SEMESTER,
      CLASS_7A, SUBJECT_MTK, SUBJECT_BA, TEACHER_AHMAD, dow,
      TEACHER_FATIMAH, SUBJECT_FK, TEACHER_SITI,
    ],
  );
  assert.equal((await actions(cookies.ahmad)).counts.journal, base.ahmad + 1);
  assert.equal((await actions(cookies.siti)).counts.journal, base.siti + 1);
  assert.equal((await actions(cookies.adminMts)).counts.journal, base.adminMts + 2);
  assert.equal((await actions(cookies.kepala)).counts.journal, base.kepala + 2);
  assert.equal((await actions(cookies.waka)).counts.journal, base.waka + 2);
  assert.equal((await actions(cookies.bendahara)).counts.journal, 0);
  assert.equal((await actions(cookies.tiga)).counts.journal, 0);
  assert.equal((await actions(cookies.ortu)).counts.journal, 0);

  // Jurnal Ahmad terisi -> hitungannya turun; slot Fatimah libur -> unit bersih.
  await db.query(
    `INSERT INTO teaching_journals
       (unit_id, teacher_id, schedule_slot_id, class_id, subject_id, journal_date, material)
     VALUES ($1, $2, $3, $4, $5, $6, 'Materi uji')`,
    [MTS, TEACHER_AHMAD, slotAhmad, CLASS_7A, SUBJECT_MTK, date],
  );
  assert.equal((await actions(cookies.ahmad)).counts.journal, base.ahmad);
  assert.equal((await actions(cookies.adminMts)).counts.journal, base.adminMts + 1);
  await db.query(
    `INSERT INTO schedule_exceptions (unit_id, schedule_slot_id, exception_date, kind)
     VALUES ($1, $2, $3, 'libur')`,
    [MTS, slotFatimah, date],
  );
  assert.equal((await actions(cookies.adminMts)).counts.journal, base.adminMts);
});

test('actions WhatsApp gagal: admin/kepala sesuai unit', async () => {
  const base = {
    admin: (await actions(cookies.admin)).counts.notifications,
    adminMts: (await actions(cookies.adminMts)).counts.notifications,
    adminMtsUnit: (await actions(cookies.adminMts, MTS)).counts.notifications,
    kepala: (await actions(cookies.kepala)).counts.notifications,
  };
  await db.query(
    `INSERT INTO notification_outbox
       (institution_id, student_id, phone, kind, title, body, dedupe_key, status)
     VALUES
       ($1, $2, '080000000201', 'attendance', 'Uji MTs', 'isi', 'uji-gagal-mts', 'failed'),
       ($1, $3, '080000000201', 'attendance', 'Uji MI', 'isi', 'uji-gagal-mi', 'failed'),
       ($1, NULL, '080000000201', 'test', 'Uji tanpa siswa', 'isi', 'uji-gagal-uji', 'failed'),
       ($1, $2, '080000000201', 'attendance', 'Uji terkirim', 'isi', 'uji-terkirim', 'sent')`,
    [INSTITUTION, STUDENT_TIGA, STUDENT_SATU],
  );
  assert.equal((await actions(cookies.admin)).counts.notifications, base.admin + 3);
  // Admin/kepala MTs: pesan anak MTs + pesan uji tanpa siswa (pola outbox).
  assert.equal((await actions(cookies.adminMts)).counts.notifications, base.adminMts + 2);
  assert.equal((await actions(cookies.kepala)).counts.notifications, base.kepala + 2);
  // Dengan unitId eksplisit hanya pesan terikat unit itu.
  assert.equal(
    (await actions(cookies.adminMts, MTS)).counts.notifications,
    base.adminMtsUnit + 1,
  );
  assert.equal((await actions(cookies.waka)).counts.notifications, 0);
  assert.equal((await actions(cookies.ahmad)).counts.notifications, 0);
  assert.equal((await actions(cookies.bendahara)).counts.notifications, 0);
});

test('actions pengumuman penting aktif terbaru sesuai sasaran', async () => {
  const base = {
    admin: (await actions(cookies.admin)).counts.announcements,
    adminMts: (await actions(cookies.adminMts)).counts.announcements,
    ahmad: (await actions(cookies.ahmad)).counts.announcements,
    tiga: (await actions(cookies.tiga)).counts.announcements,
    ortu: (await actions(cookies.ortu)).counts.announcements,
    bendahara: (await actions(cookies.bendahara)).counts.announcements,
  };
  await db.query(
    `INSERT INTO announcements
       (institution_id, unit_id, class_id, target_roles, title, body, important, publish_at, expires_at)
     VALUES
       ($1, $2, NULL, ARRAY['guardian','student','teacher','treasurer'],
        'Libur Penting Uji MTs', 'isi', TRUE, now(), NULL),
       ($1, $3, $4, ARRAY['guardian'],
        'Penting Uji Rombel 1A', 'isi', TRUE, now(), NULL),
       ($1, $2, NULL, ARRAY['guardian','student','teacher','treasurer'],
        'Penting Uji Terjadwal', 'isi', TRUE, now() + interval '1 day', NULL),
       ($1, $2, NULL, ARRAY['guardian','student','teacher','treasurer'],
        'Penting Uji Kedaluwarsa', 'isi', TRUE, now() - interval '2 days', now() - interval '1 day'),
       ($1, $2, NULL, ARRAY['guardian','student','teacher','treasurer'],
        'Penting Uji Lama', 'isi', TRUE, now() - interval '60 days', NULL)`,
    [INSTITUTION, MTS, MI, CLASS_1A],
  );
  assert.equal((await actions(cookies.admin)).counts.announcements, base.admin + 2);
  assert.equal((await actions(cookies.adminMts)).counts.announcements, base.adminMts + 1);
  assert.equal((await actions(cookies.ahmad)).counts.announcements, base.ahmad + 1);
  assert.equal((await actions(cookies.tiga)).counts.announcements, base.tiga + 1);
  // Orang tua: pengumuman MTs anaknya + pengumuman rombel MI anaknya.
  assert.equal((await actions(cookies.ortu)).counts.announcements, base.ortu + 2);
  const bendahara = await actions(cookies.bendahara);
  assert.equal(bendahara.counts.announcements, base.bendahara + 1);
  assert.equal(bendahara.counts.assignments, 0);
  assert.equal(bendahara.counts.attendance, 0);
  assert.equal(bendahara.counts.journal, 0);
  assert.equal(bendahara.counts.notifications, 0);
  assert.ok(bendahara.items.every((item) => item.page === 'announcements'));
  const item = bendahara.items.find((row) => row.kind === 'announcements_important');
  assert.ok(item);
  assert.match(item.detail, /Libur Penting Uji MTs/);
  // Pengumuman yang sama juga ketemu lewat pencarian bendahara (sasarannya cocok).
  assert.ok(titles(await search(cookies.bendahara, 'Libur Penting'), 'announcement')
    .includes('Libur Penting Uji MTs'));
});
