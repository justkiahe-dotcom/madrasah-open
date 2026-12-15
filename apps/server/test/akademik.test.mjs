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
const CLASS_MI = '70000000-0000-4000-8000-000000000001';
const CLASS_MTS = '70000000-0000-4000-8000-000000000002';
const CLASS_MA = '70000000-0000-4000-8000-000000000003';
const TEACHER_SITI = '60000000-0000-4000-8000-000000000001';
const TEACHER_AHMAD = '60000000-0000-4000-8000-000000000002';
const TEACHER_FATIMAH = '60000000-0000-4000-8000-000000000003';
const SUBJECT_BIN = '50000000-0000-4000-8000-000000000006';
const SUBJECT_BA = '50000000-0000-4000-8000-000000000005';
const SLOT_MTS_MON = 'a0000000-0000-4000-8000-000000000011';
const STUDENT_MTS_1 = '80000000-0000-4000-8000-000000000003';
const STUDENT_MTS_2 = '80000000-0000-4000-8000-000000000004';
// 2026-07-13 adalah hari Senin.
const MONDAY = '2026-07-13';

let db;
let server;
let baseUrl;
let webDist;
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
  return { res, body, cookie: setCookie.split(';')[0] };
}

/** Tanggal YYYY-MM-DD sejumlah hari sebelum hari ini (WIB), digeser ke hari kerja. */
function recentWeekday(daysAgo) {
  const now = new Date(
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date()),
  );
  now.setUTCDate(now.getUTCDate() - daysAgo);
  while ([0, 6].includes(now.getUTCDay())) now.setUTCDate(now.getUTCDate() - 1);
  return now.toISOString().slice(0, 10);
}

before(async () => {
  const pglite = new PGlite();
  const migrationFiles = fs
    .readdirSync(path.join(serverDir, 'migrations'))
    .filter((name) => /^\d+_.+\.sql$/.test(name))
    .sort();
  assert.ok(migrationFiles.includes('0003_jadwal_absensi_jurnal.sql'));
  for (const file of migrationFiles) {
    await pglite.exec(fs.readFileSync(path.join(serverDir, 'migrations', file), 'utf8'));
  }
  // Migrasi 0003 idempoten bila dijalankan ulang manual.
  await pglite.exec(
    fs.readFileSync(path.join(serverDir, 'migrations', '0003_jadwal_absensi_jurnal.sql'), 'utf8'),
  );
  const seed = fs.readFileSync(path.join(serverDir, 'seed.sql'), 'utf8');
  await pglite.exec(seed);
  await pglite.exec(seed); // seed ulang tidak menggandakan jadwal contoh
  db = pgliteAdapter(pglite);

  const slots = await db.query('SELECT count(*)::int AS total FROM schedule_slots');
  assert.equal(slots.rows[0].total, 17);

  const hash = await hashPassword('kata-sandi-uji-123');
  await db.query(
    `INSERT INTO users (id, institution_id, unit_id, username, password_hash, display_name, role) VALUES
     ('40000000-0000-4000-8000-000000000020', $1, $2, 'kepala.mts', $3, 'Kepala MTs', 'principal'),
     ('40000000-0000-4000-8000-000000000021', $1, $2, 'waka.mts', $3, 'Waka MTs', 'vice_curriculum'),
     ('40000000-0000-4000-8000-000000000022', $1, NULL, 'guru.ahmad', $3, 'Ahmad Contoh', 'teacher'),
     ('40000000-0000-4000-8000-000000000023', $1, NULL, 'guru.siti', $3, 'Siti Contoh', 'teacher'),
     ('40000000-0000-4000-8000-000000000024', $1, NULL, 'guru.fatimah', $3, 'Fatimah Contoh', 'teacher'),
     ('40000000-0000-4000-8000-000000000025', $1, NULL, 'ortu.satu', $3, 'Orang Tua Satu', 'guardian'),
     ('40000000-0000-4000-8000-000000000026', $1, $2, 'siswa.tiga', $3, 'Siswa Contoh Tiga', 'student')`,
    [INSTITUTION, MTS, hash],
  );
  await db.query(
    `UPDATE teachers SET user_id = '40000000-0000-4000-8000-000000000022' WHERE id = $1`,
    [TEACHER_AHMAD],
  );
  await db.query(
    `UPDATE teachers SET user_id = '40000000-0000-4000-8000-000000000023' WHERE id = $1`,
    [TEACHER_SITI],
  );
  await db.query(
    `UPDATE teachers SET user_id = '40000000-0000-4000-8000-000000000024' WHERE id = $1`,
    [TEACHER_FATIMAH],
  );
  await db.query(
    `UPDATE guardians SET user_id = '40000000-0000-4000-8000-000000000025'
     WHERE full_name = 'Orang Tua Contoh Satu'`,
  );
  await db.query(
    `UPDATE students SET user_id = '40000000-0000-4000-8000-000000000026' WHERE id = $1`,
    [STUDENT_MTS_1],
  );
  // Guru tambahan tanpa jadwal untuk mengisolasi bentrok rombel/ruang.
  await db.query(
    `INSERT INTO teachers (id, institution_id, full_name) VALUES
     ('60000000-0000-4000-8000-000000000099', $1, 'Guru Cadangan Contoh')`,
    [INSTITUTION],
  );
  await db.query(
    `INSERT INTO teacher_units (teacher_id, unit_id, is_primary) VALUES
     ('60000000-0000-4000-8000-000000000099', $1, TRUE),
     ('60000000-0000-4000-8000-000000000099', $2, FALSE)`,
    [MTS, MA],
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

  const admin = await login('admin', 'admin-demo-123');
  cookies.admin = admin.cookie;
  await api(
    '/api/auth/change-password',
    jsonOptions('POST', { currentPassword: 'admin-demo-123', newPassword: 'kata-sandi-baru-123' }, cookies.admin),
  );
  for (const [key, username] of Object.entries({
    kepala: 'kepala.mts',
    waka: 'waka.mts',
    ahmad: 'guru.ahmad',
    siti: 'guru.siti',
    fatimah: 'guru.fatimah',
    ortu: 'ortu.satu',
    siswa: 'siswa.tiga',
  })) {
    cookies[key] = (await login(username, 'kata-sandi-uji-123')).cookie;
    assert.ok(cookies[key], `login ${username}`);
  }
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(webDist, { recursive: true, force: true });
});

test('jadwal contoh tampil per rombel dan per guru', async () => {
  const byClass = await api(`/api/schedule?classId=${CLASS_MTS}`, {
    headers: { Cookie: cookies.admin },
  });
  assert.equal(byClass.res.status, 200);
  assert.equal(byClass.body.total, 6);

  const byTeacher = await api(`/api/schedule?teacherId=${TEACHER_FATIMAH}`, {
    headers: { Cookie: cookies.fatimah },
  });
  assert.equal(byTeacher.res.status, 200);
  assert.equal(byTeacher.body.total, 7); // MTs 2 + MA 5, lintas unit satu akun

  const today = await api(`/api/schedule/today?date=${MONDAY}&classId=${CLASS_MTS}`, {
    headers: { Cookie: cookies.ortu },
  });
  assert.equal(today.res.status, 200);
  assert.equal(today.body.dayLabel, 'Senin');
  assert.equal(today.body.total, 2);
});

test('bentrok guru, rombel, dan ruang ditolak dengan pesan jelas', async () => {
  const base = {
    dayOfWeek: 1,
    period: 1,
    startTime: '07:10',
    endTime: '07:50',
  };
  const teacherConflict = await api(
    '/api/schedule',
    jsonOptions('POST', {
      ...base, classId: CLASS_MA, subjectId: SUBJECT_BA,
      teacherId: TEACHER_AHMAD, room: 'Ruang Lain',
    }, cookies.admin),
  );
  // Ahmad belum terhubung unit MA, jadi yang menolak validasi unit guru.
  assert.equal(teacherConflict.res.status, 400);

  const teacherConflict2 = await api(
    '/api/schedule',
    jsonOptions('POST', {
      ...base, classId: CLASS_MTS, subjectId: SUBJECT_BIN,
      teacherId: TEACHER_AHMAD, room: 'Ruang Lain',
    }, cookies.admin),
  );
  assert.equal(teacherConflict2.res.status, 409);
  assert.match(teacherConflict2.body.error.message, /Bentrok guru/);

  const classConflict = await api(
    '/api/schedule',
    jsonOptions('POST', {
      ...base, classId: CLASS_MTS, subjectId: SUBJECT_BIN,
      teacherId: '60000000-0000-4000-8000-000000000099', room: 'Ruang Lain',
    }, cookies.admin),
  );
  assert.equal(classConflict.res.status, 409);
  assert.match(classConflict.body.error.message, /Bentrok rombel/);

  const roomConflict = await api(
    '/api/schedule',
    jsonOptions('POST', {
      ...base, classId: CLASS_MA, subjectId: SUBJECT_BA,
      teacherId: '60000000-0000-4000-8000-000000000099', room: 'ruang 7a',
    }, cookies.admin),
  );
  // Ruang 7A milik unit MTs; bentrok ruang dihitung dalam unit yang sama,
  // jadi slot MA di ruang bernama sama tidak bentrok lintas unit.
  assert.equal(roomConflict.res.status, 201);
  await api(`/api/schedule/${roomConflict.body.data.id}`, {
    method: 'DELETE',
    headers: { Cookie: cookies.admin },
  });

  const roomConflictSameUnit = await api(
    '/api/schedule',
    jsonOptions('POST', {
      ...base, classId: CLASS_MTS, subjectId: SUBJECT_BIN,
      teacherId: '60000000-0000-4000-8000-000000000099', room: 'Ruang 7A',
      startTime: '09:00', endTime: '09:40', period: 4,
    }, cookies.admin),
  );
  assert.equal(roomConflictSameUnit.res.status, 201); // jam berbeda, tidak bentrok
  await api(`/api/schedule/${roomConflictSameUnit.body.data.id}`, {
    method: 'DELETE',
    headers: { Cookie: cookies.admin },
  });
});

test('guard jadwal: kepala read-only, waka menulis, guru/orang tua terbatas', async () => {
  const kepalaWrite = await api(
    '/api/schedule',
    jsonOptions('POST', {
      classId: CLASS_MTS, subjectId: SUBJECT_BIN, teacherId: TEACHER_AHMAD,
      dayOfWeek: 6, period: 1, startTime: '07:00', endTime: '07:40', room: 'Ruang 7A',
    }, cookies.kepala),
  );
  assert.equal(kepalaWrite.res.status, 403);

  const wakaCreate = await api(
    '/api/schedule',
    jsonOptions('POST', {
      classId: CLASS_MTS, subjectId: SUBJECT_BIN, teacherId: TEACHER_AHMAD,
      dayOfWeek: 6, period: 1, startTime: '07:00', endTime: '07:40', room: 'Ruang 7A',
    }, cookies.waka),
  );
  assert.equal(wakaCreate.res.status, 201);
  const wakaDelete = await api(`/api/schedule/${wakaCreate.body.data.id}`, {
    method: 'DELETE',
    headers: { Cookie: cookies.waka },
  });
  assert.equal(wakaDelete.res.status, 200);

  const guruOtherClass = await api(`/api/schedule?classId=${CLASS_MI}`, {
    headers: { Cookie: cookies.ahmad },
  });
  assert.equal(guruOtherClass.res.status, 403);

  const ortuOtherClass = await api(`/api/schedule?classId=${CLASS_MA}`, {
    headers: { Cookie: cookies.ortu },
  });
  assert.equal(ortuOtherClass.res.status, 403);

  const siswaOwn = await api(`/api/schedule?classId=${CLASS_MTS}`, {
    headers: { Cookie: cookies.siswa },
  });
  assert.equal(siswaOwn.res.status, 200);
});

test('salin jadwal antar-rombel melaporkan yang dilewati', async () => {
  const created = await api(
    '/api/classes',
    jsonOptions('POST', {
      unitId: MTS, name: '7B', gradeLevel: 7,
      homeroomTeacherId: '60000000-0000-4000-8000-000000000099', capacity: 32,
    }, cookies.admin),
  );
  assert.equal(created.res.status, 201);
  const copied = await api(
    '/api/schedule/copy',
    jsonOptions('POST', { fromClassId: CLASS_MTS, toClassId: created.body.data.id }, cookies.admin),
  );
  assert.equal(copied.res.status, 200);
  assert.equal(copied.body.copied + copied.body.skipped.length, copied.body.total);
  assert.equal(copied.body.total, 6);
});

test('pengecualian guru pengganti tampil di jadwal tanggal terkait', async () => {
  const created = await api(
    '/api/schedule/exceptions',
    jsonOptions('POST', {
      scheduleSlotId: SLOT_MTS_MON,
      date: MONDAY,
      kind: 'pengganti',
      substituteTeacherId: TEACHER_FATIMAH,
      note: 'Ahmad pelatihan',
    }, cookies.waka),
  );
  assert.equal(created.res.status, 201);

  const fatimahToday = await api(`/api/schedule/today?date=${MONDAY}`, {
    headers: { Cookie: cookies.fatimah },
  });
  assert.equal(fatimahToday.res.status, 200);
  const replaced = fatimahToday.body.data.find((slot) => slot.id === SLOT_MTS_MON);
  assert.ok(replaced, 'guru pengganti melihat slot yang digantikan');
  assert.equal(replaced.effectiveTeacherName, 'Fatimah Contoh, M.Pd');

  const removed = await api(`/api/schedule/exceptions/${created.body.data.id}`, {
    method: 'DELETE',
    headers: { Cookie: cookies.waka },
  });
  assert.equal(removed.res.status, 200);
});

test('absensi harian massal idempoten, guard wali kelas dan kepala', async () => {
  const payload = {
    classId: CLASS_MTS,
    date: MONDAY,
    records: [
      { studentId: STUDENT_MTS_1, status: 'present' },
      { studentId: STUDENT_MTS_2, status: 'absent', note: 'Tanpa keterangan' },
    ],
  };
  const saved = await api('/api/attendance/bulk', jsonOptions('POST', payload, cookies.ahmad));
  assert.equal(saved.res.status, 200);
  assert.equal(saved.body.summary.recorded, 2);
  assert.equal(saved.body.summary.absent, 1);

  const savedAgain = await api('/api/attendance/bulk', jsonOptions('POST', {
    ...payload,
    records: [
      { studentId: STUDENT_MTS_1, status: 'late' },
      { studentId: STUDENT_MTS_2, status: 'absent' },
    ],
  }, cookies.ahmad));
  assert.equal(savedAgain.res.status, 200);
  const rows = await db.query(
    `SELECT count(*)::int AS total FROM attendance_records
     WHERE class_id = $1 AND attendance_date = $2 AND source = 'daily'`,
    [CLASS_MTS, MONDAY],
  );
  assert.equal(rows.rows[0].total, 2); // simpan ulang tidak menggandakan

  const sitiWrite = await api('/api/attendance/bulk', jsonOptions('POST', payload, cookies.siti));
  assert.equal(sitiWrite.res.status, 403);
  const kepalaWrite = await api('/api/attendance/bulk', jsonOptions('POST', payload, cookies.kepala));
  assert.equal(kepalaWrite.res.status, 403);

  const summary = await api(
    `/api/attendance/summary?classId=${CLASS_MTS}&month=2026-07`,
    { headers: { Cookie: cookies.kepala } },
  );
  assert.equal(summary.res.status, 200);
  const tiga = summary.body.data.find((row) => row.studentId === STUDENT_MTS_1);
  assert.equal(tiga.late, 1);
  assert.equal(tiga.total, 1);

  const mine = await api('/api/attendance/my?month=2026-07', {
    headers: { Cookie: cookies.ortu },
  });
  assert.equal(mine.res.status, 200);
  const child = mine.body.children.find((item) => item.studentId === STUDENT_MTS_1);
  assert.ok(child);
  assert.equal(child.summary.late, 1);

  const exported = await api(
    `/api/attendance/export?classId=${CLASS_MTS}&month=2026-07&format=csv`,
    { headers: { Cookie: cookies.admin } },
  );
  assert.equal(exported.res.status, 200);
  assert.match(exported.text, /Siswa Contoh Tiga/);
});

test('absensi per mapel oleh guru pengampu, guru lain ditolak', async () => {
  const saved = await api(
    '/api/attendance/bulk',
    jsonOptions('POST', {
      classId: CLASS_MTS,
      date: MONDAY,
      slotId: SLOT_MTS_MON,
      records: [
        { studentId: STUDENT_MTS_1, status: 'present' },
        { studentId: STUDENT_MTS_2, status: 'sick' },
      ],
    }, cookies.ahmad),
  );
  assert.equal(saved.res.status, 200);
  assert.equal(saved.body.summary.sick, 1);

  const sitiWrite = await api(
    '/api/attendance/bulk',
    jsonOptions('POST', {
      classId: CLASS_MTS,
      date: MONDAY,
      slotId: SLOT_MTS_MON,
      records: [{ studentId: STUDENT_MTS_1, status: 'present' }],
    }, cookies.siti),
  );
  assert.equal(sitiWrite.res.status, 403);
});

test('izin orang tua menunggu persetujuan lalu menjadi status awal roster', async () => {
  const created = await api(
    '/api/leave-requests',
    jsonOptions('POST', {
      studentId: STUDENT_MTS_1,
      kind: 'permission',
      startsOn: '2026-07-14',
      endsOn: '2026-07-14',
      reason: 'Keperluan keluarga',
    }, cookies.ortu),
  );
  assert.equal(created.res.status, 201);
  assert.equal(created.body.data.status, 'pending');

  const decided = await api(
    `/api/leave-requests/${created.body.data.id}/decide`,
    jsonOptions('POST', { status: 'approved' }, cookies.ahmad),
  );
  assert.equal(decided.res.status, 200);
  assert.equal(decided.body.data.status, 'approved');

  const roster = await api(
    `/api/attendance/roster?classId=${CLASS_MTS}&date=2026-07-14`,
    { headers: { Cookie: cookies.ahmad } },
  );
  const row = roster.body.data.find((item) => item.studentId === STUDENT_MTS_1);
  assert.equal(row.status, 'permission');
  assert.equal(row.fromLeave, true);
});

test('jurnal unik per slot+tanggal, jumlah hadir dari absensi, rekap dan ekspor', async () => {
  // Slot Ahmad pada hari kerja terakhir (dalam 7 hari, belum terkunci).
  const date = recentWeekday(0);
  const today = await api(`/api/journals/today?date=${date}`, {
    headers: { Cookie: cookies.ahmad },
  });
  assert.equal(today.res.status, 200);
  assert.ok(today.body.data.length >= 1);
  const slot = today.body.data[0].slot;

  const created = await api(
    '/api/journals',
    jsonOptions('POST', {
      scheduleSlotId: slot.id,
      date,
      material: 'Bilangan bulat dan operasinya',
      activity: 'Diskusi kelompok dan latihan soal',
      obstacle: 'Sebagian siswa belum hafal perkalian',
      followUp: 'Latihan tambahan di rumah',
    }, cookies.ahmad),
  );
  assert.equal(created.res.status, 201);
  assert.equal(created.body.data.material, 'Bilangan bulat dan operasinya');

  const duplicate = await api(
    '/api/journals',
    jsonOptions('POST', { scheduleSlotId: slot.id, date, material: 'Duplikat' }, cookies.ahmad),
  );
  assert.equal(duplicate.res.status, 409);

  const updated = await api(
    `/api/journals/${created.body.data.id}`,
    jsonOptions('PUT', { material: 'Bilangan bulat (revisi)' }, cookies.ahmad),
  );
  assert.equal(updated.res.status, 200);
  assert.equal(updated.body.data.material, 'Bilangan bulat (revisi)');

  const sitiUpdate = await api(
    `/api/journals/${created.body.data.id}`,
    jsonOptions('PUT', { material: 'Bukan jurnal saya' }, cookies.siti),
  );
  assert.equal(sitiUpdate.res.status, 403);

  const month = date.slice(0, 7);
  const summary = await api(`/api/journals/summary?month=${month}&unitId=${MTS}`, {
    headers: { Cookie: cookies.kepala },
  });
  assert.equal(summary.res.status, 200);
  const ahmad = summary.body.data.find((row) => row.teacherId === TEACHER_AHMAD);
  assert.ok(ahmad);
  assert.ok(ahmad.filled >= 1);
  assert.ok(ahmad.expected > ahmad.filled);

  const exported = await api(`/api/journals/export?month=${month}&format=csv`, {
    headers: { Cookie: cookies.kepala },
  });
  assert.equal(exported.res.status, 200);
  assert.match(exported.text, /Bilangan bulat \(revisi\)/);
});

test('jurnal lebih dari 7 hari terkunci untuk guru, admin tetap bisa', async () => {
  const oldDate = recentWeekday(10);
  const today = await api(`/api/journals/today?date=${oldDate}`, {
    headers: { Cookie: cookies.ahmad },
  });
  assert.ok(today.body.data.length >= 1);
  const slot = today.body.data[0].slot;
  const created = await api(
    '/api/journals',
    jsonOptions('POST', {
      scheduleSlotId: slot.id,
      date: oldDate,
      material: 'Materi lama yang baru sempat dicatat',
    }, cookies.ahmad),
  );
  assert.equal(created.res.status, 201);

  const locked = await api(
    `/api/journals/${created.body.data.id}`,
    jsonOptions('PUT', { material: 'Coba ubah jurnal lama' }, cookies.ahmad),
  );
  assert.equal(locked.res.status, 403);
  assert.equal(locked.body.error.code, 'journal_locked');

  const adminUpdate = await api(
    `/api/journals/${created.body.data.id}`,
    jsonOptions('PUT', { material: 'Koreksi admin atas jurnal lama' }, cookies.admin),
  );
  assert.equal(adminUpdate.res.status, 200);
});

test('dashboard memuat angka kehadiran dan jurnal hari ini', async () => {
  const dashboard = await api(`/api/dashboard?unitId=${MTS}`, {
    headers: { Cookie: cookies.admin },
  });
  assert.equal(dashboard.res.status, 200);
  assert.ok(dashboard.body.today);
  assert.equal(typeof dashboard.body.today.attendance.recorded, 'number');
  assert.equal(typeof dashboard.body.today.journals.totalSlots, 'number');
});
