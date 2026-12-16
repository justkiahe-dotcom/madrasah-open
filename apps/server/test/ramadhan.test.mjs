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
const MA = '20000000-0000-4000-8000-000000000003';
const CLASS_MTS = '70000000-0000-4000-8000-000000000002';
const TEACHER_SITI = '60000000-0000-4000-8000-000000000001';
const TEACHER_AHMAD = '60000000-0000-4000-8000-000000000002';
const TEACHER_FATIMAH = '60000000-0000-4000-8000-000000000003';
const STUDENT_TIGA = '80000000-0000-4000-8000-000000000003';
const STUDENT_EMPAT = '80000000-0000-4000-8000-000000000004';
const GUARDIAN_1 = '90000000-0000-4000-8000-000000000001';
const GUARDIAN_2 = '90000000-0000-4000-8000-000000000002';
const SEED_PROGRAM_MTS = 'a2000000-0000-4000-8000-000000000001';

let db;
let server;
let baseUrl;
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

before(async () => {
  const pglite = new PGlite();
  const migrationFiles = fs.readdirSync(path.join(serverDir, 'migrations'))
    .filter((name) => /^\d+_.+\.sql$/.test(name)).sort();
  assert.ok(migrationFiles.includes('0007_ramadhan.sql'));
  for (const file of migrationFiles) {
    await pglite.exec(fs.readFileSync(path.join(serverDir, 'migrations', file), 'utf8'));
  }
  // Migrasi 0007 idempoten bila dijalankan ulang manual (termasuk
  // penggantian constraint jenis notifikasi).
  await pglite.exec(fs.readFileSync(
    path.join(serverDir, 'migrations', '0007_ramadhan.sql'), 'utf8',
  ));
  const seed = fs.readFileSync(path.join(serverDir, 'seed.sql'), 'utf8');
  await pglite.exec(seed);
  await pglite.exec(seed); // seed ulang tidak menggandakan contoh Ramadhan
  db = pgliteAdapter(pglite);

  const counts = await db.query(
    `SELECT (SELECT count(*)::int FROM ramadhan_programs) AS programs,
            (SELECT count(*)::int FROM ramadhan_journals) AS journals,
            (SELECT count(*)::int FROM ramadhan_tadarus_groups) AS groups`,
  );
  assert.deepEqual(counts.rows[0], { programs: 2, journals: 5, groups: 1 });

  const hash = await hashPassword('kata-sandi-uji-123');
  await db.query(
    `INSERT INTO users (id, institution_id, unit_id, username, password_hash, display_name, role) VALUES
     ('40000000-0000-4000-8000-000000000070', $1, $2, 'kepala.mts', $3, 'Kepala MTs', 'principal'),
     ('40000000-0000-4000-8000-000000000071', $1, NULL, 'guru.siti', $3, 'Siti Contoh', 'teacher'),
     ('40000000-0000-4000-8000-000000000072', $1, NULL, 'guru.ahmad', $3, 'Ahmad Contoh', 'teacher'),
     ('40000000-0000-4000-8000-000000000073', $1, NULL, 'guru.fatimah', $3, 'Fatimah Contoh', 'teacher'),
     ('40000000-0000-4000-8000-000000000074', $1, NULL, 'ortu.satu', $3, 'Orang Tua Contoh Satu', 'guardian'),
     ('40000000-0000-4000-8000-000000000075', $1, NULL, 'ortu.dua', $3, 'Orang Tua Contoh Dua', 'guardian'),
     ('40000000-0000-4000-8000-000000000076', $1, $2, 'siswa.tiga', $3, 'Siswa Contoh Tiga', 'student'),
     ('40000000-0000-4000-8000-000000000077', $1, $2, 'siswa.empat', $3, 'Siswa Contoh Empat', 'student'),
     ('40000000-0000-4000-8000-000000000078', $1, $2, 'bendahara.mts', $3, 'Bendahara MTs', 'treasurer')`,
    [INSTITUTION, MTS, hash],
  );
  await db.query('UPDATE teachers SET user_id = $1 WHERE id = $2',
    ['40000000-0000-4000-8000-000000000071', TEACHER_SITI]);
  await db.query('UPDATE teachers SET user_id = $1 WHERE id = $2',
    ['40000000-0000-4000-8000-000000000072', TEACHER_AHMAD]);
  await db.query('UPDATE teachers SET user_id = $1 WHERE id = $2',
    ['40000000-0000-4000-8000-000000000073', TEACHER_FATIMAH]);
  await db.query('UPDATE guardians SET user_id = $1 WHERE id = $2',
    ['40000000-0000-4000-8000-000000000074', GUARDIAN_1]);
  await db.query('UPDATE guardians SET user_id = $1 WHERE id = $2',
    ['40000000-0000-4000-8000-000000000075', GUARDIAN_2]);
  await db.query('UPDATE students SET user_id = $1 WHERE id = $2',
    ['40000000-0000-4000-8000-000000000076', STUDENT_TIGA]);
  await db.query('UPDATE students SET user_id = $1 WHERE id = $2',
    ['40000000-0000-4000-8000-000000000077', STUDENT_EMPAT]);

  const webDist = fs.mkdtempSync(path.join(os.tmpdir(), 'lms-madrasah-web-'));
  fs.writeFileSync(path.join(webDist, 'index.html'), '<h1>LMS Madrasah</h1>');
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lms-madrasah-data-'));
  server = createApp(
    {
      host: '127.0.0.1', port: 0, databaseUrl: null, webDist,
      sessionTtlDays: 7, cookieSecure: false, dataDir,
      maxUploadBytes: 5 * 1024 * 1024,
      notificationSecret: 'rahasia-tes-ramadhan-123456',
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
    kepala: 'kepala.mts', siti: 'guru.siti', ahmad: 'guru.ahmad',
    fatimah: 'guru.fatimah', ortu: 'ortu.satu', ortuDua: 'ortu.dua',
    tiga: 'siswa.tiga', empat: 'siswa.empat', bendahara: 'bendahara.mts',
  })) {
    cookies[key] = await login(username, 'kata-sandi-uji-123');
  }
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
});

test('daftar program ter-scope role; bendahara ditolak', async () => {
  const admin = await get('/api/ramadhan/programs', cookies.admin);
  assert.equal(admin.res.status, 200, JSON.stringify(admin.body));
  assert.equal(admin.body.programs.length, 2);
  const mts = admin.body.programs.find((p) => p.id === SEED_PROGRAM_MTS);
  assert.equal(mts.unitLevel, 'MTs');
  assert.equal(mts.hijriYear, 1448);
  assert.equal(mts.phases.length, 4);

  // Orang tua satu: anak di MI dan MTs, bukan MA.
  const ortu = await get('/api/ramadhan/programs', cookies.ortu);
  assert.deepEqual(
    ortu.body.programs.map((p) => p.unitLevel).sort(), ['MI', 'MTs'],
  );
  const siswa = await get('/api/ramadhan/programs', cookies.tiga);
  assert.deepEqual(siswa.body.programs.map((p) => p.unitLevel), ['MTs']);
  const bendahara = await get('/api/ramadhan/programs', cookies.bendahara);
  assert.equal(bendahara.res.status, 403);
  const guruLainUnit = await get(
    `/api/ramadhan/programs?unitId=${MTS}`, cookies.siti,
  );
  assert.equal(guruLainUnit.res.status, 403);
});

test('templat MA ada i\'tikaf, MI tanpa i\'tikaf, keduanya ada jalur alternatif', async () => {
  const ma = await api('/api/ramadhan/programs', jsonOptions('POST', {
    unitId: MA, hijriYear: 1448, title: 'Ramadhan 1448 H MA (Tes)',
    startDate: '2027-02-18', endDate: '2027-03-20', status: 'active',
    applyTemplate: true,
    phases: [{
      kind: 'madrasah', label: 'Kegiatan di madrasah',
      startDate: '2027-02-22', endDate: '2027-03-12',
    }],
  }, cookies.admin));
  assert.equal(ma.res.status, 201, JSON.stringify(ma.body));
  assert.equal(ma.body.templateCreated, 8);
  const maDetail = await get(
    `/api/ramadhan/programs/${ma.body.program.id}`, cookies.admin,
  );
  assert.ok(maDetail.body.events.some((e) => e.kind === 'itikaf'));
  assert.ok(maDetail.body.events.some(
    (e) => e.audience === 'alternatif' && e.kind === 'alternatif',
  ));
  assert.equal(maDetail.body.participants.islami, 2);

  const mi = await api('/api/ramadhan/programs', jsonOptions('POST', {
    unitId: MI, hijriYear: 1449, title: 'Ramadhan 1449 H MI (Tes)',
    startDate: '2028-02-07', endDate: '2028-03-07', status: 'active',
    applyTemplate: true,
  }, cookies.admin));
  assert.equal(mi.res.status, 201, JSON.stringify(mi.body));
  const miDetail = await get(
    `/api/ramadhan/programs/${mi.body.program.id}`, cookies.admin,
  );
  assert.ok(!miDetail.body.events.some((e) => e.kind === 'itikaf'));
  assert.ok(miDetail.body.events.some((e) => e.title.includes('Pesantren kilat MI')));
  assert.ok(miDetail.body.events.some((e) => e.audience === 'alternatif'));
  // Tanpa fase madrasah, agenda mulai dari startDate program.
  assert.ok(miDetail.body.events.some((e) => e.eventDate === '2028-02-07'));

  // Guru dan kepala tidak bisa membuat program.
  for (const cookie of [cookies.ahmad, cookies.kepala, cookies.bendahara]) {
    const denied = await api('/api/ramadhan/programs', jsonOptions('POST', {
      unitId: MTS, hijriYear: 1450, title: 'Tidak boleh',
      startDate: '2029-01-01', endDate: '2029-01-30',
    }, cookie));
    assert.equal(denied.res.status, 403);
  }
});

test('program MTs tes + templat idempoten + absensi bulk dan rekap', async () => {
  const created = await api('/api/ramadhan/programs', jsonOptions('POST', {
    unitId: MTS, hijriYear: 1449, title: 'Ramadhan 1449 H MTs (Tes)',
    startDate: '2028-02-07', endDate: '2028-03-07', status: 'active',
    verificationMode: 'guardian',
    phases: [
      { kind: 'mandiri', label: 'Mandiri di rumah', startDate: '2028-02-07', endDate: '2028-02-09' },
      { kind: 'madrasah', label: 'Di madrasah', startDate: '2028-02-14', endDate: '2028-03-03' },
      { kind: 'libur', label: 'Libur Idulfitri', startDate: '2028-03-06', endDate: '2028-03-14' },
    ],
  }, cookies.admin));
  assert.equal(created.res.status, 201, JSON.stringify(created.body));
  state.programId = created.body.program.id;
  assert.equal(created.body.program.phases.length, 3);

  const applied = await api(
    `/api/ramadhan/programs/${state.programId}/apply-template`,
    jsonOptions('POST', {}, cookies.admin),
  );
  assert.equal(applied.body.created, 8);
  const reapplied = await api(
    `/api/ramadhan/programs/${state.programId}/apply-template`,
    jsonOptions('POST', {}, cookies.admin),
  );
  assert.equal(reapplied.body.created, 0, 'templat tidak menggandakan agenda');

  const detail = await get(`/api/ramadhan/programs/${state.programId}`, cookies.admin);
  state.dhuha = detail.body.events.find((e) => e.kind === 'dhuha');
  state.lomba = detail.body.events.find((e) => e.kind === 'lomba');
  assert.equal(state.dhuha.eventDate, '2028-02-14');
  assert.equal(detail.body.participants.total, 2);

  const roster = await get(
    `/api/ramadhan/events/${state.dhuha.id}/attendance`, cookies.admin,
  );
  assert.deepEqual(
    roster.body.roster.map((r) => r.studentId).sort(),
    [STUDENT_TIGA, STUDENT_EMPAT].sort(),
  );
  // Roster bukan untuk siswa/orang tua/guru unit lain.
  for (const cookie of [cookies.tiga, cookies.ortu, cookies.siti, cookies.bendahara]) {
    const denied = await get(
      `/api/ramadhan/events/${state.dhuha.id}/attendance`, cookie,
    );
    assert.equal(denied.res.status, 403);
  }
  // Guru unit boleh membaca roster, tetapi menulis hanya PJ/wali/admin.
  const fatimahRead = await get(
    `/api/ramadhan/events/${state.dhuha.id}/attendance`, cookies.fatimah,
  );
  assert.equal(fatimahRead.res.status, 200);
  const fatimahWrite = await api(
    `/api/ramadhan/events/${state.dhuha.id}/attendance`,
    jsonOptions('PUT', {
      records: [{ studentId: STUDENT_TIGA, status: 'hadir' }],
    }, cookies.fatimah),
  );
  assert.equal(fatimahWrite.res.status, 403);

  // Wali rombel 7A? Agenda tanpa rombel: wali tidak otomatis berhak;
  // admin yang mengisi di sini, lalu pengisian ulang idempoten.
  const saved = await api(
    `/api/ramadhan/events/${state.dhuha.id}/attendance`,
    jsonOptions('PUT', {
      records: [
        { studentId: STUDENT_TIGA, status: 'hadir' },
        { studentId: STUDENT_EMPAT, status: 'berhalangan' },
      ],
    }, cookies.admin),
  );
  assert.equal(saved.res.status, 200, JSON.stringify(saved.body));
  assert.equal(saved.body.saved, 2);
  const savedAgain = await api(
    `/api/ramadhan/events/${state.dhuha.id}/attendance`,
    jsonOptions('PUT', {
      records: [{ studentId: STUDENT_TIGA, status: 'hadir' }],
    }, cookies.admin),
  );
  assert.equal(savedAgain.res.status, 200);
  const outside = await api(
    `/api/ramadhan/events/${state.dhuha.id}/attendance`,
    jsonOptions('PUT', {
      records: [{
        studentId: '80000000-0000-4000-8000-000000000001', status: 'hadir',
      }],
    }, cookies.admin),
  );
  assert.equal(outside.res.status, 400, 'siswa MI di luar roster MTs ditolak');
});

test('jurnal: guard privasi ketat dan berhalangan tanpa alasan', async () => {
  const put = await api('/api/ramadhan/journal', jsonOptions('PUT', {
    programId: state.programId, studentId: STUDENT_TIGA,
    journalDate: '2028-02-14', fasting: 'penuh',
    prayers: { subuh: 'jamaah', dzuhur: 'jamaah', maghrib: 'sendiri' },
    tarawih: 'jamaah', tarawihRakaat: 11,
    kultumTheme: 'Keutamaan puasa', tadarusSurah: 'Al-Baqarah',
    tadarusAyat: '1-29', sedekah: true, helpParents: true,
  }, cookies.tiga));
  assert.equal(put.res.status, 200, JSON.stringify(put.body));
  assert.equal(put.body.entry.filledByRole, 'student');
  assert.equal(put.body.entry.track, 'islami');

  const journalUrl =
    `/api/ramadhan/journal?programId=${state.programId}&studentId=${STUDENT_TIGA}`;
  for (const [label, cookie] of Object.entries({
    ortuSendiri: cookies.ortu, wali: cookies.ahmad, kepala: cookies.kepala,
  })) {
    const ok = await get(journalUrl, cookie);
    assert.equal(ok.res.status, 200, label);
    assert.equal(ok.body.entries.length, 1);
    assert.equal(ok.body.student.track, 'islami');
  }
  for (const [label, cookie] of Object.entries({
    ortuLain: cookies.ortuDua, siswaLain: cookies.empat,
    guruBukanWali: cookies.siti, guruUnitBukanWaliMentor: cookies.fatimah,
    bendahara: cookies.bendahara,
  })) {
    const denied = await get(journalUrl, cookie);
    assert.equal(denied.res.status, 403, label);
  }
  // Kepala read-only: bisa lihat, tidak bisa menulis jurnal.
  const kepalaWrite = await api('/api/ramadhan/journal', jsonOptions('PUT', {
    programId: state.programId, studentId: STUDENT_TIGA,
    journalDate: '2028-02-15', fasting: 'penuh',
  }, cookies.kepala));
  assert.equal(kepalaWrite.res.status, 403);
  // Tanggal di luar rentang program ditolak.
  const outside = await api('/api/ramadhan/journal', jsonOptions('PUT', {
    programId: state.programId, studentId: STUDENT_TIGA,
    journalDate: '2028-04-01', fasting: 'penuh',
  }, cookies.tiga));
  assert.equal(outside.res.status, 400);

  // Berhalangan tersimpan tanpa catatan/alasan apa pun.
  const berhalangan = await api('/api/ramadhan/journal', jsonOptions('PUT', {
    programId: state.programId, studentId: STUDENT_EMPAT,
    journalDate: '2028-02-14', fasting: 'berhalangan',
    prayers: { subuh: 'berhalangan' }, tarawih: 'berhalangan',
    helpParents: true, kebaikan: 'Membantu orang tua.',
  }, cookies.admin));
  assert.equal(berhalangan.res.status, 200, JSON.stringify(berhalangan.body));
  assert.equal(berhalangan.body.entry.fasting, 'berhalangan');
});

test('verifikasi pekanan orang tua; orang tua lain ditolak', async () => {
  const verify = await api('/api/ramadhan/journal/verify', jsonOptions('POST', {
    programId: state.programId, studentId: STUDENT_TIGA,
    weekStart: '2028-02-14', note: 'Sudah saya lihat.',
  }, cookies.ortu));
  assert.equal(verify.res.status, 200, JSON.stringify(verify.body));
  const again = await api('/api/ramadhan/journal/verify', jsonOptions('POST', {
    programId: state.programId, studentId: STUDENT_TIGA, weekStart: '2028-02-14',
  }, cookies.ortu));
  assert.equal(again.res.status, 200, 'verifikasi ulang pekan sama idempoten');

  for (const cookie of [cookies.ortuDua, cookies.tiga, cookies.ahmad, cookies.bendahara]) {
    const denied = await api('/api/ramadhan/journal/verify', jsonOptions('POST', {
      programId: state.programId, studentId: STUDENT_TIGA, weekStart: '2028-02-21',
    }, cookie));
    assert.equal(denied.res.status, 403);
  }

  const journal = await get(
    `/api/ramadhan/journal?programId=${state.programId}&studentId=${STUDENT_TIGA}`,
    cookies.ortu,
  );
  assert.equal(journal.body.verifications.length, 1);

  // Jurnal satu rombel untuk wali; orang tua ditolak.
  const classJournal = await get(
    `/api/ramadhan/journal/class?programId=${state.programId}` +
    `&classId=${CLASS_MTS}&date=2028-02-14`,
    cookies.ahmad,
  );
  assert.equal(classJournal.res.status, 200, JSON.stringify(classJournal.body));
  assert.equal(classJournal.body.students.length, 2);
  const tigaRow = classJournal.body.students
    .find((s) => s.studentId === STUDENT_TIGA);
  assert.equal(tigaRow.entry.fasting, 'penuh');
  assert.equal(tigaRow.verifiedThisWeek, true);
  const ortuClass = await get(
    `/api/ramadhan/journal/class?programId=${state.programId}` +
    `&classId=${CLASS_MTS}&date=2028-02-14`,
    cookies.ortu,
  );
  assert.equal(ortuClass.res.status, 403);
});

test('jalur alternatif: peserta, roster sasaran, jurnal kebaikan', async () => {
  const set = await api('/api/ramadhan/participants', jsonOptions('PUT', {
    programId: state.programId, studentId: STUDENT_EMPAT, track: 'alternatif',
  }, cookies.admin));
  assert.equal(set.res.status, 200, JSON.stringify(set.body));
  // Wali rombel boleh mengatur jalur siswanya; guru lain tidak.
  const waliSet = await api('/api/ramadhan/participants', jsonOptions('PUT', {
    programId: state.programId, studentId: STUDENT_TIGA, track: 'islami',
  }, cookies.ahmad));
  assert.equal(waliSet.res.status, 200);
  const guruLainSet = await api('/api/ramadhan/participants', jsonOptions('PUT', {
    programId: state.programId, studentId: STUDENT_TIGA, track: 'alternatif',
  }, cookies.siti));
  assert.equal(guruLainSet.res.status, 403);

  const alternatifEvent = await api('/api/ramadhan/events', jsonOptions('POST', {
    programId: state.programId, kind: 'alternatif',
    title: 'Bimbingan rohani & jurnal kebaikan (Tes)',
    eventDate: '2028-02-15', audience: 'alternatif',
  }, cookies.admin));
  assert.equal(alternatifEvent.res.status, 201, JSON.stringify(alternatifEvent.body));
  const alternatifRoster = await get(
    `/api/ramadhan/events/${alternatifEvent.body.event.id}/attendance`,
    cookies.admin,
  );
  assert.deepEqual(
    alternatifRoster.body.roster.map((r) => r.studentId), [STUDENT_EMPAT],
  );
  const muslimRoster = await get(
    `/api/ramadhan/events/${state.dhuha.id}/attendance`, cookies.admin,
  );
  assert.deepEqual(
    muslimRoster.body.roster.map((r) => r.studentId), [STUDENT_TIGA],
    'agenda muslim tidak lagi memuat peserta jalur alternatif',
  );

  const journal = await api('/api/ramadhan/journal', jsonOptions('PUT', {
    programId: state.programId, studentId: STUDENT_EMPAT,
    journalDate: '2028-02-15', kebaikan: 'Membantu teman belajar.',
    refleksi: 'Bersyukur hari ini.', helpParents: true,
  }, cookies.admin));
  assert.equal(journal.res.status, 200, JSON.stringify(journal.body));
  assert.equal(journal.body.entry.track, 'alternatif');
  assert.equal(journal.body.entry.fasting, null);
});

test('kelompok tadarus, capaian, dan akses mentor ke jurnal', async () => {
  const group = await api('/api/ramadhan/groups', jsonOptions('POST', {
    programId: state.programId, classId: CLASS_MTS,
    name: 'Halaqah Tes 7A', mentorTeacherId: TEACHER_FATIMAH,
    targetLabel: 'Khatam juz 1-2', targetJuzFrom: 1, targetJuzTo: 2,
    studentIds: [STUDENT_TIGA, STUDENT_EMPAT],
  }, cookies.fatimah));
  assert.equal(group.res.status, 201, JSON.stringify(group.body));
  state.groupId = group.body.group.id;

  const recordGroup = await api(
    `/api/ramadhan/groups/${state.groupId}/records`,
    jsonOptions('POST', {
      recordDate: '2028-02-14', juz: 1, pageFrom: 1, pageTo: 5,
      surah: 'Al-Baqarah', ayatFrom: 1, ayatTo: 29,
    }, cookies.fatimah),
  );
  assert.equal(recordGroup.res.status, 201, JSON.stringify(recordGroup.body));
  const recordPersonal = await api(
    `/api/ramadhan/groups/${state.groupId}/records`,
    jsonOptions('POST', {
      studentId: STUDENT_TIGA, recordDate: '2028-02-15', juz: 1,
      pageFrom: 6, pageTo: 8, surah: 'Al-Baqarah', ayatFrom: 30, ayatTo: 48,
    }, cookies.fatimah),
  );
  assert.equal(recordPersonal.res.status, 201);

  const detail = await get(`/api/ramadhan/groups/${state.groupId}`, cookies.ortu);
  assert.equal(detail.res.status, 200, 'orang tua anggota boleh melihat kelompok anaknya');
  assert.equal(detail.body.members.length, 2);
  assert.equal(detail.body.records.length, 2);
  const ortuLain = await get(`/api/ramadhan/groups/${state.groupId}`, cookies.ortuDua);
  assert.equal(ortuLain.res.status, 403);

  // Mentor kini boleh membaca jurnal anggota kelompoknya.
  const mentorJournal = await get(
    `/api/ramadhan/journal?programId=${state.programId}&studentId=${STUDENT_TIGA}`,
    cookies.fatimah,
  );
  assert.equal(mentorJournal.res.status, 200);

  const removed = await api(
    `/api/ramadhan/groups/${state.groupId}/members/${STUDENT_EMPAT}`,
    { method: 'DELETE', headers: { Cookie: cookies.fatimah } },
  );
  assert.equal(removed.res.status, 200);
  const readded = await api(
    `/api/ramadhan/groups/${state.groupId}/members`,
    jsonOptions('POST', { studentIds: [STUDENT_EMPAT] }, cookies.fatimah),
  );
  assert.equal(readded.body.added, 1);
});

test('rekap deskriptif tanpa skor/peringkat; ekspor CSV dan XLSX', async () => {
  const recap = await get(
    `/api/ramadhan/recap?programId=${state.programId}`, cookies.admin,
  );
  assert.equal(recap.res.status, 200, JSON.stringify(recap.body));
  assert.equal(recap.body.rows.length, 2);
  // Urut nama dalam rombel, bukan urutan capaian.
  assert.deepEqual(
    recap.body.rows.map((r) => r.fullName),
    ['Siswa Contoh Empat', 'Siswa Contoh Tiga'],
  );
  const tiga = recap.body.rows.find((r) => r.studentId === STUDENT_TIGA);
  const empat = recap.body.rows.find((r) => r.studentId === STUDENT_EMPAT);
  assert.equal(tiga.hadir, 1);
  assert.equal(tiga.puasaPenuh, 1);
  assert.equal(tiga.tarawihCount, 1);
  assert.equal(tiga.verifiedWeeks, 1);
  assert.ok(tiga.tadarusEntries >= 2);
  assert.equal(empat.track, 'alternatif');
  assert.equal(empat.berhalanganPuasa, 1);
  assert.equal(empat.journalFilled, 2);
  for (const row of recap.body.rows) {
    for (const forbiddenField of ['score', 'skor', 'rank', 'peringkat', 'points']) {
      assert.ok(!(forbiddenField in row), `rekap tidak boleh punya ${forbiddenField}`);
    }
  }

  // Siswa hanya melihat baris dirinya; classId diabaikan.
  const siswaRecap = await get(
    `/api/ramadhan/recap?programId=${state.programId}&classId=${CLASS_MTS}`,
    cookies.tiga,
  );
  assert.deepEqual(
    siswaRecap.body.rows.map((r) => r.studentId), [STUDENT_TIGA],
  );
  const bendaharaRecap = await get(
    `/api/ramadhan/recap?programId=${state.programId}`, cookies.bendahara,
  );
  assert.equal(bendaharaRecap.res.status, 403);

  const csv = await get(
    `/api/ramadhan/recap/export?programId=${state.programId}&format=csv`,
    cookies.admin,
  );
  assert.equal(csv.res.status, 200);
  assert.match(csv.res.headers.get('content-type'), /text\/csv/);
  assert.match(csv.res.headers.get('content-disposition'), /rekap-ramadhan-1449-mts\.csv/);
  assert.ok(csv.text.includes('nama,rombel,jalur,total_agenda'));
  assert.ok(csv.text.includes('Siswa Contoh Tiga'));
  assert.ok(!/skor|peringkat/i.test(csv.text));

  const xlsx = await get(
    `/api/ramadhan/recap/export?programId=${state.programId}&format=xlsx`,
    cookies.admin,
  );
  assert.equal(xlsx.res.status, 200);
  assert.equal(xlsx.buffer.subarray(0, 2).toString(), 'PK');

  const attendanceCsv = await get(
    `/api/ramadhan/attendance/export?programId=${state.programId}&format=csv`,
    cookies.admin,
  );
  assert.equal(attendanceCsv.res.status, 200);
  assert.ok(attendanceCsv.text.includes('tanggal,agenda,jenis'));
  assert.ok(attendanceCsv.text.includes('Dhuha berjamaah'));
  const siswaExport = await get(
    `/api/ramadhan/attendance/export?programId=${state.programId}&format=csv`,
    cookies.tiga,
  );
  assert.equal(siswaExport.res.status, 403);

  const certificate = await get(
    `/api/ramadhan/certificate?programId=${state.programId}&studentId=${STUDENT_TIGA}`,
    cookies.ortu,
  );
  assert.equal(certificate.res.status, 200, JSON.stringify(certificate.body));
  assert.match(certificate.body.institutionName, /Madrasah Contoh/);
  assert.equal(certificate.body.recap.studentId, STUDENT_TIGA);
  const certificateDenied = await get(
    `/api/ramadhan/certificate?programId=${state.programId}&studentId=${STUDENT_TIGA}`,
    cookies.ortuDua,
  );
  assert.equal(certificateDenied.res.status, 403);
});

test('notify agenda mengantre WhatsApp kind ramadhan anti-duplikat', async () => {
  const first = await api(
    `/api/ramadhan/events/${state.lomba.id}/notify`,
    jsonOptions('POST', {}, cookies.admin),
  );
  assert.equal(first.res.status, 200, JSON.stringify(first.body));
  // Roster lomba (sasaran semua): Tiga (orang tua satu) + Empat (tanpa orang tua).
  assert.equal(first.body.queued, 1);
  const second = await api(
    `/api/ramadhan/events/${state.lomba.id}/notify`,
    jsonOptions('POST', {}, cookies.admin),
  );
  assert.equal(second.body.queued, 0, 'panggilan kedua tidak menggandakan pesan');
  assert.ok(second.body.skipped >= 1);

  const outbox = await db.query(
    `SELECT kind, title, body, dedupe_key FROM notification_outbox
     WHERE kind = 'ramadhan'`,
  );
  assert.equal(outbox.rows.length, 1);
  assert.match(outbox.rows[0].body, /Lomba Ramadhan/);
  assert.match(outbox.rows[0].dedupe_key, /^ramadhan:event:/);

  // Jenis ramadhan muncul di preferensi orang tua dan bisa dimatikan.
  const prefs = await get('/api/notifications/preferences', cookies.ortu);
  assert.equal(prefs.res.status, 200, JSON.stringify(prefs.body));
  assert.ok(prefs.body.data.some(
    (p) => p.kind === 'ramadhan' && p.label === 'Pengingat agenda Ramadhan',
  ));
});

test('ubah/hapus program dan versi aplikasi 1.2.0', async () => {
  const updated = await api(
    `/api/ramadhan/programs/${state.programId}`,
    jsonOptions('PUT', { status: 'closed', hijriOffset: 1 }, cookies.admin),
  );
  assert.equal(updated.res.status, 200, JSON.stringify(updated.body));
  assert.equal(updated.body.program.status, 'closed');
  assert.equal(updated.body.program.hijriOffset, 1);
  assert.equal(updated.body.program.phases.length, 3, 'fase tidak hilang saat tidak dikirim');

  const dummy = await api('/api/ramadhan/programs', jsonOptions('POST', {
    unitId: MI, hijriYear: 1450, title: 'Program sementara (Tes)',
    startDate: '2029-01-01', endDate: '2029-01-30',
  }, cookies.admin));
  assert.equal(dummy.res.status, 201);
  const deleted = await api(
    `/api/ramadhan/programs/${dummy.body.program.id}`,
    { method: 'DELETE', headers: { Cookie: cookies.admin } },
  );
  assert.equal(deleted.res.status, 200);

  const info = await get('/api/info');
  assert.equal(info.body.version, '1.2.0');
});

test('zakat/infak: catat penerimaan-penyaluran, ringkasan, guard, ekspor', async () => {
  const created = await api(
    `/api/ramadhan/programs/${SEED_PROGRAM_MTS}/zakat`,
    jsonOptions('POST', {
      direction: 'penerimaan', kind: 'zakat_fitrah',
      partyName: 'Keluarga Contoh', studentId: STUDENT_TIGA,
      amountRupiah: 150000, quantity: 2.5, quantityUnit: 'kg',
      paymentMethod: 'beras', transactionDate: '2027-03-10',
      note: 'Contoh fiktif untuk pengujian.',
    }, cookies.admin),
  );
  assert.equal(created.res.status, 201, JSON.stringify(created.body));
  const entryId = created.body.data.id;
  assert.equal(created.body.data.studentName, 'Siswa Contoh Tiga');

  const distributed = await api(
    `/api/ramadhan/programs/${SEED_PROGRAM_MTS}/zakat`,
    jsonOptions('POST', {
      direction: 'penyaluran', kind: 'zakat_fitrah',
      partyName: 'Penerima Contoh', amountRupiah: 50000,
      quantity: 2.5, quantityUnit: 'kg', paymentMethod: 'beras',
      transactionDate: '2027-03-11',
    }, cookies.admin),
  );
  assert.equal(distributed.res.status, 201, JSON.stringify(distributed.body));

  const list = await get(
    `/api/ramadhan/programs/${SEED_PROGRAM_MTS}/zakat`, cookies.kepala,
  );
  assert.equal(list.res.status, 200, JSON.stringify(list.body));
  assert.equal(list.body.summary.penerimaanRupiah, 150000);
  assert.equal(list.body.summary.penyaluranRupiah, 50000);
  assert.equal(list.body.summary.saldoRupiah, 100000);
  assert.equal(list.body.summary.quantities.kg.saldo, 0);

  for (const cookie of [cookies.siti, cookies.tiga, cookies.ortu, cookies.bendahara]) {
    const denied = await get(
      `/api/ramadhan/programs/${SEED_PROGRAM_MTS}/zakat`, cookie,
    );
    assert.equal(denied.res.status, 403);
  }
  const leaderWrite = await api(
    `/api/ramadhan/zakat/${entryId}`,
    jsonOptions('PUT', {
      direction: 'penerimaan', kind: 'infak', partyName: 'Diubah Kepala',
      amountRupiah: 1, transactionDate: '2027-03-10',
    }, cookies.kepala),
  );
  assert.equal(leaderWrite.res.status, 403);

  const exported = await get(
    `/api/ramadhan/programs/${SEED_PROGRAM_MTS}/zakat/export?format=csv`,
    cookies.kepala,
  );
  assert.equal(exported.res.status, 200);
  assert.match(exported.text, /Keluarga Contoh/);
  assert.match(exported.text, /Penerima Contoh/);
});
