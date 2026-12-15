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
const YEAR_SEED = '30000000-0000-4000-8000-000000000001';
const SEM_GANJIL = '31000000-0000-4000-8000-000000000001';
const SEM_GENAP = '31000000-0000-4000-8000-000000000002';
const CLASS_MTS = '70000000-0000-4000-8000-000000000002';
const TEACHER_AHMAD = '60000000-0000-4000-8000-000000000002';
const SUBJECT_MTK = '50000000-0000-4000-8000-000000000007';
const STUDENT_MTS = '80000000-0000-4000-8000-000000000003';
const SLOT_MTS_MON = 'a0000000-0000-4000-8000-000000000011';

let db;
let server;
let baseUrl;
let webDist;
const cookies = {};
let year2027;
let year2028;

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

function jsonOptions(method, body, cookie, headers = {}) {
  return {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(cookie ? { Cookie: cookie } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  };
}

async function login(username, password) {
  const { res, body } = await api(
    '/api/auth/login', jsonOptions('POST', { username, password }),
  );
  assert.equal(res.status, 200, JSON.stringify(body));
  return (res.headers.get('set-cookie') ?? '').split(';')[0];
}

const get = (pathname, cookie) => api(pathname, { headers: { Cookie: cookie } });

before(async () => {
  const pglite = new PGlite();
  const migrationFiles = fs
    .readdirSync(path.join(serverDir, 'migrations'))
    .filter((name) => /^\d+_.+\.sql$/.test(name))
    .sort();
  assert.ok(migrationFiles.includes('0010_semester.sql'));
  for (const file of migrationFiles) {
    await pglite.exec(fs.readFileSync(path.join(serverDir, 'migrations', file), 'utf8'));
  }
  // Migrasi 0010 idempoten bila dijalankan ulang manual.
  await pglite.exec(
    fs.readFileSync(path.join(serverDir, 'migrations', '0010_semester.sql'), 'utf8'),
  );
  await pglite.exec(fs.readFileSync(path.join(serverDir, 'seed.sql'), 'utf8'));
  db = pgliteAdapter(pglite);

  const hash = await hashPassword('kata-sandi-uji-123');
  await db.query(
    `INSERT INTO users (id, institution_id, unit_id, username, password_hash, display_name, role) VALUES
     ('40000000-0000-4000-8000-000000000120', $1, NULL, 'admin.semester', $2, 'Admin Semester', 'madrasah_admin'),
     ('40000000-0000-4000-8000-000000000121', NULL, NULL, 'sistem.semester', $2, 'Admin Sistem', 'system_admin'),
     ('40000000-0000-4000-8000-000000000122', $1, $3, 'bendahara.semester', $2, 'Bendahara', 'treasurer'),
     ('40000000-0000-4000-8000-000000000123', $1, NULL, 'guru.semester', $2, 'Ahmad Contoh', 'teacher'),
     ('40000000-0000-4000-8000-000000000124', $1, NULL, 'ortu.semester', $2, 'Orang Tua Satu', 'guardian'),
     ('40000000-0000-4000-8000-000000000125', $1, $3, 'siswa.semester', $2, 'Siswa Contoh Tiga', 'student')`,
    [INSTITUTION, hash, MTS],
  );
  await db.query(
    `UPDATE teachers SET user_id = '40000000-0000-4000-8000-000000000123' WHERE id = $1`,
    [TEACHER_AHMAD],
  );
  await db.query(
    `UPDATE guardians SET user_id = '40000000-0000-4000-8000-000000000124'
     WHERE id = '90000000-0000-4000-8000-000000000001'`,
  );
  await db.query(
    `UPDATE students SET user_id = '40000000-0000-4000-8000-000000000125' WHERE id = $1`,
    [STUDENT_MTS],
  );

  // Data dua semester: absensi, jurnal, materi, tugas, ujian, nilai akhir.
  await db.query(
    `INSERT INTO attendance_records
       (unit_id, class_id, student_id, attendance_date, source, status)
     VALUES ($1, $2, $3, '2026-08-03', 'daily', 'present'),
            ($1, $2, $3, '2027-02-01', 'daily', 'sick')`,
    [MTS, CLASS_MTS, STUDENT_MTS],
  );
  await db.query(
    `INSERT INTO teaching_journals
       (unit_id, teacher_id, schedule_slot_id, class_id, subject_id, journal_date, material)
     VALUES ($1, $2, $3, $4, $5, '2026-08-03', 'Jurnal Ganjil Uji'),
            ($1, $2, $3, $4, $5, '2027-02-01', 'Jurnal Genap Uji')`,
    [MTS, TEACHER_AHMAD, SLOT_MTS_MON, CLASS_MTS, SUBJECT_MTK],
  );
  await db.query(
    `INSERT INTO materials
       (institution_id, unit_id, subject_id, class_id, teacher_id, title, kind, body, status, created_at)
     VALUES ($1, $2, $3, $4, $5, 'Materi Ganjil Uji', 'text', 'isi', 'published', '2026-08-03T02:00:00Z'),
            ($1, $2, $3, $4, $5, 'Materi Genap Uji', 'text', 'isi', 'published', '2027-02-01T02:00:00Z')`,
    [INSTITUTION, MTS, SUBJECT_MTK, CLASS_MTS, TEACHER_AHMAD],
  );
  await db.query(
    `INSERT INTO assignments
       (institution_id, unit_id, subject_id, class_id, teacher_id, title, due_at, status)
     VALUES ($1, $2, $3, $4, $5, 'Tugas Ganjil Uji', '2026-08-10T16:59:00Z', 'published'),
            ($1, $2, $3, $4, $5, 'Tugas Genap Uji', '2027-02-10T16:59:00Z', 'published')`,
    [INSTITUTION, MTS, SUBJECT_MTK, CLASS_MTS, TEACHER_AHMAD],
  );
  const exams = await db.query(
    `INSERT INTO exams
       (institution_id, unit_id, subject_id, teacher_id, title, status, starts_at, ends_at)
     VALUES ($1, $2, $3, $4, 'Ujian Ganjil Uji', 'published', '2026-09-01T00:00:00Z', '2026-09-01T02:00:00Z'),
            ($1, $2, $3, $4, 'Ujian Genap Uji', 'published', '2027-03-01T00:00:00Z', '2027-03-01T02:00:00Z')
     RETURNING id`,
    [INSTITUTION, MTS, SUBJECT_MTK, TEACHER_AHMAD],
  );
  for (const exam of exams.rows) {
    await db.query(
      'INSERT INTO exam_classes (exam_id, class_id) VALUES ($1, $2)',
      [exam.id, CLASS_MTS],
    );
  }
  await db.query(
    `INSERT INTO final_grades
       (institution_id, unit_id, class_id, subject_id, semester_id, student_id,
        final_score, predicate, published)
     VALUES ($1, $2, $3, $4, $5, $6, 88, 'B', TRUE),
            ($1, $2, $3, $4, $7, $6, 91, 'A', TRUE)`,
    [INSTITUTION, MTS, CLASS_MTS, SUBJECT_MTK, SEM_GANJIL, STUDENT_MTS, SEM_GENAP],
  );

  webDist = fs.mkdtempSync(path.join(os.tmpdir(), 'madrasah-semester-web-'));
  server = createApp(
    {
      port: 0,
      databaseUrl: null,
      webDist,
      cookieSecure: false,
      sessionTtlDays: 7,
      trustProxy: false,
      dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'madrasah-semester-data-')),
      maxUploadBytes: 20 * 1024 * 1024,
    },
    { db },
  );
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
  cookies.admin = await login('admin.semester', 'kata-sandi-uji-123');
  cookies.sistem = await login('sistem.semester', 'kata-sandi-uji-123');
  cookies.bendahara = await login('bendahara.semester', 'kata-sandi-uji-123');
  cookies.guru = await login('guru.semester', 'kata-sandi-uji-123');
  cookies.ortu = await login('ortu.semester', 'kata-sandi-uji-123');
  cookies.siswa = await login('siswa.semester', 'kata-sandi-uji-123');
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(webDist, { recursive: true, force: true });
});

test('daftar semester: semua peran login, bentuk kontrak, admin sistem tanpa lembaga', async () => {
  for (const cookie of [cookies.admin, cookies.bendahara, cookies.guru, cookies.siswa, cookies.sistem]) {
    const { res, body } = await get('/api/semesters', cookie);
    assert.equal(res.status, 200, JSON.stringify(body));
    assert.equal(body.activeSemesterId, SEM_GANJIL);
    const ganjil = body.data.find((item) => item.id === SEM_GANJIL);
    assert.deepEqual(
      Object.keys(ganjil).sort(),
      [
        'academicYearId', 'academicYearIsActive', 'academicYearName', 'endsOn',
        'id', 'isActive', 'isUnlocked', 'label', 'name', 'startsOn',
      ],
    );
    assert.equal(ganjil.isActive, true);
    assert.equal(ganjil.isUnlocked, false);
    assert.equal(ganjil.academicYearName, '2026/2027');
    assert.match(ganjil.label, /Ganjil/);
  }
  const anon = await api('/api/semesters');
  assert.equal(anon.res.status, 401);
});

test('buat tahun ajaran: validasi, duplikat, tumpang tindih, peran', async () => {
  const payload = {
    name: '2027/2028',
    startsOn: '2027-07-12',
    endsOn: '2028-06-17',
    ganjilStartsOn: '2027-07-12',
    ganjilEndsOn: '2027-12-18',
    genapStartsOn: '2028-01-03',
    genapEndsOn: '2028-06-17',
  };
  const forbidden = await api(
    '/api/semesters/academic-years', jsonOptions('POST', payload, cookies.guru),
  );
  assert.equal(forbidden.res.status, 403);

  const badDate = await api(
    '/api/semesters/academic-years',
    jsonOptions('POST', { ...payload, name: 'X', startsOn: '2027-02-31' }, cookies.admin),
  );
  assert.equal(badDate.res.status, 400);
  const badOrder = await api(
    '/api/semesters/academic-years',
    jsonOptions('POST', { ...payload, name: 'X', genapStartsOn: '2027-12-01' }, cookies.admin),
  );
  assert.equal(badOrder.res.status, 400);
  const overlap = await api(
    '/api/semesters/academic-years',
    jsonOptions('POST', {
      name: 'Tumpang', startsOn: '2027-01-01', endsOn: '2027-12-31',
      ganjilStartsOn: '2027-01-01', ganjilEndsOn: '2027-06-30',
      genapStartsOn: '2027-07-01', genapEndsOn: '2027-12-31',
    }, cookies.admin),
  );
  assert.equal(overlap.res.status, 409);

  const created = await api(
    '/api/semesters/academic-years', jsonOptions('POST', payload, cookies.admin),
  );
  assert.equal(created.res.status, 201, JSON.stringify(created.body));
  year2027 = created.body.data.id;
  assert.equal(created.body.data.isActive, false);
  assert.equal(created.body.data.semesters.length, 2);
  assert.ok(created.body.data.semesters.every((item) => !item.isActive && !item.isUnlocked));

  const duplicate = await api(
    '/api/semesters/academic-years', jsonOptions('POST', payload, cookies.admin),
  );
  assert.equal(duplicate.res.status, 409);

  const created2028 = await api(
    '/api/semesters/academic-years',
    jsonOptions('POST', {
      name: '2028/2029', startsOn: '2028-07-10', endsOn: '2029-06-16',
      ganjilStartsOn: '2028-07-10', ganjilEndsOn: '2028-12-16',
      genapStartsOn: '2029-01-02', genapEndsOn: '2029-06-16',
    }, cookies.admin),
  );
  assert.equal(created2028.res.status, 201, JSON.stringify(created2028.body));
  year2028 = created2028.body.data.id;

  // Tahun ajaran baru tidak mengubah semester aktif.
  const list = await get('/api/semesters', cookies.admin);
  assert.equal(list.body.activeSemesterId, SEM_GANJIL);
  assert.equal(list.body.data.length, 8); // seed 2 tahun ajaran (4) + 2027/2028 + 2028/2029
});

test('guard tulis semester terkunci dan pengecualiannya', async () => {
  const subject = {
    code: 'SEM-UJI', name: 'Mapel Uji Semester', category: 'local',
    levels: ['MTs'],
  };
  const locked = await api(
    '/api/subjects',
    jsonOptions('POST', subject, cookies.admin, {
      'x-selected-semester-id': SEM_GENAP,
    }),
  );
  assert.equal(locked.res.status, 403);
  assert.equal(locked.body.error.code, 'semester_locked');
  assert.match(locked.body.error.message, /semester aktif/);
  assert.match(locked.body.error.message, /membuka kunci/);

  const unknown = await api(
    '/api/subjects',
    jsonOptions('POST', subject, cookies.admin, {
      'x-selected-semester-id': '99999999-0000-4000-8000-000000000099',
    }),
  );
  assert.equal(unknown.res.status, 404);

  // Preferensi notifikasi pribadi tetap boleh saat semester terkunci.
  const prefs = await api(
    '/api/notifications/preferences',
    jsonOptions('PUT', { preferences: { attendance: true } }, cookies.ortu, {
      'x-selected-semester-id': SEM_GENAP,
    }),
  );
  assert.equal(prefs.res.status, 200, JSON.stringify(prefs.body));

  // Bukan admin tidak bisa membuka kunci.
  const guruUnlock = await api(
    `/api/semesters/${SEM_GENAP}/unlock`,
    jsonOptions('POST', { unlocked: true }, cookies.guru),
  );
  assert.equal(guruUnlock.res.status, 403);
  const badUnlock = await api(
    `/api/semesters/${SEM_GENAP}/unlock`,
    jsonOptions('POST', { unlocked: 'ya' }, cookies.admin),
  );
  assert.equal(badUnlock.res.status, 400);

  const unlock = await api(
    `/api/semesters/${SEM_GENAP}/unlock`,
    jsonOptions('POST', { unlocked: true }, cookies.admin),
  );
  assert.equal(unlock.res.status, 200);
  assert.equal(unlock.body.data.isUnlocked, true);

  const allowed = await api(
    '/api/subjects',
    jsonOptions('POST', subject, cookies.admin, {
      'x-selected-semester-id': SEM_GENAP,
    }),
  );
  assert.equal(allowed.res.status, 201, JSON.stringify(allowed.body));

  const relock = await api(
    `/api/semesters/${SEM_GENAP}/unlock`,
    jsonOptions('POST', { unlocked: false }, cookies.admin),
  );
  assert.equal(relock.body.data.isUnlocked, false);

  // Header semester aktif dan tanpa header sama-sama lolos guard.
  const activeHeader = await api(
    '/api/subjects',
    jsonOptions('POST', { ...subject, code: 'SEM-UJI-2' }, cookies.admin, {
      'x-selected-semester-id': SEM_GANJIL,
    }),
  );
  assert.equal(activeHeader.res.status, 201);
});

test('filter baca semesterId pada daftar utama', async () => {
  const scheduleGanjil = await get(
    `/api/schedule?classId=${CLASS_MTS}&semesterId=${SEM_GANJIL}`, cookies.admin,
  );
  assert.ok(scheduleGanjil.body.total > 0);
  const scheduleGenap = await get(
    `/api/schedule?classId=${CLASS_MTS}&semesterId=${SEM_GENAP}`, cookies.admin,
  );
  assert.equal(scheduleGenap.body.total, 0);
  const scheduleUnknown = await get(
    '/api/schedule?semesterId=99999999-0000-4000-8000-000000000099', cookies.admin,
  );
  assert.equal(scheduleUnknown.res.status, 404);

  const summaryGanjil = await get(
    `/api/attendance/summary?classId=${CLASS_MTS}&semesterId=${SEM_GANJIL}`, cookies.admin,
  );
  assert.equal(summaryGanjil.body.month, null);
  assert.equal(summaryGanjil.body.data[0].present, 1);
  const summaryGenap = await get(
    `/api/attendance/summary?classId=${CLASS_MTS}&semesterId=${SEM_GENAP}`, cookies.admin,
  );
  assert.equal(summaryGenap.body.data[0].sick, 1);
  const rosterOutside = await get(
    `/api/attendance/roster?classId=${CLASS_MTS}&date=2027-02-01&semesterId=${SEM_GANJIL}`,
    cookies.admin,
  );
  assert.equal(rosterOutside.body.data.length, 0);
  const rosterInside = await get(
    `/api/attendance/roster?classId=${CLASS_MTS}&date=2027-02-01&semesterId=${SEM_GENAP}`,
    cookies.admin,
  );
  assert.ok(rosterInside.body.data.length > 0);

  const myGenap = await get(
    `/api/attendance/my?semesterId=${SEM_GENAP}`, cookies.ortu,
  );
  const child = myGenap.body.children.find((item) => item.studentId === STUDENT_MTS);
  assert.equal(child.records.length, 1);
  assert.equal(child.records[0].status, 'sick');

  const journals = await get(
    `/api/journals?semesterId=${SEM_GENAP}`, cookies.admin,
  );
  assert.ok(journals.body.data.every((item) => item.material !== 'Jurnal Ganjil Uji'));
  assert.ok(journals.body.data.some((item) => item.material === 'Jurnal Genap Uji'));
  const journalSummary = await get(
    `/api/journals/summary?semesterId=${SEM_GANJIL}`, cookies.admin,
  );
  assert.equal(journalSummary.body.month, null);
  assert.ok(journalSummary.body.data.some((item) => item.filled >= 1));

  for (const [pathName, ganjilTitle, genapTitle] of [
    ['/api/materials', 'Materi Ganjil Uji', 'Materi Genap Uji'],
    ['/api/assignments', 'Tugas Ganjil Uji', 'Tugas Genap Uji'],
    ['/api/exams', 'Ujian Ganjil Uji', 'Ujian Genap Uji'],
  ]) {
    const ganjil = await get(`${pathName}?semesterId=${SEM_GANJIL}&pageSize=100`, cookies.admin);
    const titles = ganjil.body.data.map((item) => item.title);
    assert.ok(titles.includes(ganjilTitle), `${pathName} ganjil: ${titles}`);
    assert.ok(!titles.includes(genapTitle), `${pathName} ganjil bocor genap`);
    const genap = await get(`${pathName}?semesterId=${SEM_GENAP}&pageSize=100`, cookies.admin);
    const genapTitles = genap.body.data.map((item) => item.title);
    assert.ok(genapTitles.includes(genapTitle), `${pathName} genap: ${genapTitles}`);
    assert.ok(!genapTitles.includes(ganjilTitle), `${pathName} genap bocor ganjil`);
  }

  const classesYear = await get(
    `/api/classes?academicYearId=${YEAR_SEED}&pageSize=100`, cookies.admin,
  );
  assert.equal(classesYear.body.total, 3);
  const classesSemester = await get(
    `/api/classes?semesterId=${SEM_GENAP}&pageSize=100`, cookies.admin,
  );
  assert.equal(classesSemester.body.total, 3);
  const classesEmptyYear = await get(
    `/api/classes?academicYearId=${year2027}&pageSize=100`, cookies.admin,
  );
  assert.equal(classesEmptyYear.body.total, 0);

  const dashboard = await get(
    `/api/dashboard?unitId=${MTS}&semesterId=${SEM_GANJIL}`, cookies.admin,
  );
  assert.equal(dashboard.body.selectedSemester.id, SEM_GANJIL);
  assert.equal(dashboard.body.stats.classes, 1);
  assert.equal(dashboard.body.stats.students, 2);
  assert.ok(dashboard.body.today.attendance.recorded >= 1);

  // Ramadhan contoh Feb-Mar 2027 beririsan Genap, tidak dengan Ganjil.
  const ramadhanGanjil = await get(
    `/api/ramadhan/programs?semesterId=${SEM_GANJIL}`, cookies.admin,
  );
  assert.equal(ramadhanGanjil.body.programs.length, 0);
  const ramadhanGenap = await get(
    `/api/ramadhan/programs?semesterId=${SEM_GENAP}`, cookies.admin,
  );
  assert.ok(ramadhanGenap.body.programs.length >= 1);

  // Portal: nilai, absensi, tugas, jadwal mengikuti semester terpilih.
  const portal = await get(
    `/api/portal/children/${STUDENT_MTS}?semesterId=${SEM_GENAP}`, cookies.ortu,
  );
  assert.equal(portal.res.status, 200, JSON.stringify(portal.body));
  assert.equal(portal.body.selectedSemester.id, SEM_GENAP);
  assert.ok(portal.body.data.latestGrades.every((item) => item.semesterName === 'Genap'));
  assert.equal(portal.body.data.attendance.month.sick, 1);
  assert.ok(
    portal.body.data.assignments.unsubmitted.every(
      (item) => item.title !== 'Tugas Ganjil Uji',
    ),
  );
  assert.equal(portal.body.data.scheduleToday.slots.length, 0);

  // Nilai saya per semester.
  const myGrades = await get(
    `/api/grades/my?semesterId=${SEM_GENAP}`, cookies.siswa,
  );
  assert.equal(myGrades.res.status, 200, JSON.stringify(myGrades.body));
  assert.equal(myGrades.body.data[0].semesterId, SEM_GENAP);
});

test('aktivasi semester memindah aktif tanpa mengubah data lama', async () => {
  const guruActivate = await api(
    `/api/semesters/${SEM_GENAP}/activate`,
    jsonOptions('POST', {}, cookies.guru),
  );
  assert.equal(guruActivate.res.status, 403);

  const classesBefore = await db.query('SELECT count(*)::int AS total FROM classes');
  const activate = await api(
    `/api/semesters/${SEM_GENAP}/activate`,
    jsonOptions('POST', {}, cookies.admin),
  );
  assert.equal(activate.res.status, 200, JSON.stringify(activate.body));
  assert.equal(activate.body.activeSemesterId, SEM_GENAP);
  assert.equal(activate.body.data.isActive, true);
  assert.equal(activate.body.data.academicYearIsActive, true);

  const list = await get('/api/semesters', cookies.admin);
  assert.equal(list.body.activeSemesterId, SEM_GENAP);
  assert.equal(
    list.body.data.filter((item) => item.isActive && item.academicYearIsActive).length,
    1,
  );
  const classesAfter = await db.query('SELECT count(*)::int AS total FROM classes');
  assert.equal(classesAfter.rows[0].total, classesBefore.rows[0].total);

  const back = await api(
    `/api/semesters/${SEM_GANJIL}/activate`,
    jsonOptions('POST', {}, cookies.admin),
  );
  assert.equal(back.body.activeSemesterId, SEM_GANJIL);
});

test('promosi rombel massal, tingkat akhir, bentrok nama, idempoten', async () => {
  async function makeClass(unitId, yearId, name, gradeLevel) {
    const result = await db.query(
      `INSERT INTO classes (unit_id, academic_year_id, name, grade_level, homeroom_teacher_id)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [unitId, yearId, name, gradeLevel, TEACHER_AHMAD],
    );
    return result.rows[0].id;
  }
  async function makeStudent(unitId, classId, name) {
    const result = await db.query(
      'INSERT INTO students (unit_id, full_name, status) VALUES ($1, $2, $3) RETURNING id',
      [unitId, name, 'active'],
    );
    await db.query(
      'INSERT INTO class_students (class_id, student_id, status) VALUES ($1, $2, $3)',
      [classId, result.rows[0].id, 'active'],
    );
    return result.rows[0].id;
  }

  const mi6 = await makeClass(MI, year2027, '6A', 6);
  const mts9 = await makeClass(MTS, year2027, '9A', 9);
  const ma12 = await makeClass(MA, year2027, '12A', 12);
  const mts7a = await makeClass(MTS, year2027, '7A', 7);
  const mts7b = await makeClass(MTS, year2027, '7B', 7);
  const mts7d = await makeClass(MTS, year2027, '7D', 7);
  // Rombel tujuan 8B sudah dibuat admin (dipakai ulang); 8D bentrok tingkat.
  const existing8b = await makeClass(MTS, year2028, '8B', 8);
  await makeClass(MTS, year2028, '8D', 9);

  const studentMi6 = await makeStudent(MI, mi6, 'Siswa Promosi MI6');
  const studentMts9 = await makeStudent(MTS, mts9, 'Siswa Promosi MTs9');
  const studentMa12 = await makeStudent(MA, ma12, 'Siswa Promosi MA12');
  const student7a = await makeStudent(MTS, mts7a, 'Siswa Promosi 7A');
  const student7b = await makeStudent(MTS, mts7b, 'Siswa Promosi 7B');
  const student7d = await makeStudent(MTS, mts7d, 'Siswa Promosi 7D');
  await db.query(
    `INSERT INTO teaching_assignments (class_id, subject_id, teacher_id, weekly_hours)
     VALUES ($1, $2, $3, 4)`,
    [mts7a, SUBJECT_MTK, TEACHER_AHMAD],
  );

  const forbidden = await api(
    '/api/semesters/promote',
    jsonOptions('POST', {
      fromAcademicYearId: year2027, toAcademicYearId: year2028,
    }, cookies.guru),
  );
  assert.equal(forbidden.res.status, 403);
  const sameYear = await api(
    '/api/semesters/promote',
    jsonOptions('POST', {
      fromAcademicYearId: year2027, toAcademicYearId: year2027,
    }, cookies.admin),
  );
  assert.equal(sameYear.res.status, 400);

  const promote = await api(
    '/api/semesters/promote',
    jsonOptions('POST', {
      fromAcademicYearId: year2027, toAcademicYearId: year2028,
    }, cookies.admin),
  );
  assert.equal(promote.res.status, 200, JSON.stringify(promote.body));
  assert.deepEqual(
    {
      classesCreated: promote.body.classesCreated,
      studentsPromoted: promote.body.studentsPromoted,
      skipped: promote.body.skipped,
      graduated: promote.body.graduated,
    },
    { classesCreated: 2, studentsPromoted: 3, skipped: 2, graduated: 1 },
  );

  const target8a = await db.query(
    `SELECT id FROM classes WHERE unit_id = $1 AND academic_year_id = $2 AND name = '8A'`,
    [MTS, year2028],
  );
  assert.equal(target8a.rows.length, 1);
  const enrollment7a = await db.query(
    `SELECT class_id, status FROM class_students WHERE student_id = $1 ORDER BY joined_at, class_id`,
    [student7a],
  );
  assert.ok(enrollment7a.rows.some(
    (row) => row.class_id === mts7a && row.status === 'moved',
  ));
  assert.ok(enrollment7a.rows.some(
    (row) => row.class_id === target8a.rows[0].id && row.status === 'active',
  ));
  const assignment = await db.query(
    'SELECT teacher_id FROM teaching_assignments WHERE class_id = $1 AND subject_id = $2',
    [target8a.rows[0].id, SUBJECT_MTK],
  );
  assert.equal(assignment.rows[0].teacher_id, TEACHER_AHMAD);

  const enrollment7b = await db.query(
    `SELECT class_id FROM class_students WHERE student_id = $1 AND status = 'active'`,
    [student7b],
  );
  assert.equal(enrollment7b.rows[0].class_id, existing8b);
  const fallback7d = await db.query(
    `SELECT c.name, c.grade_level FROM class_students cs
     JOIN classes c ON c.id = cs.class_id
     WHERE cs.student_id = $1 AND cs.status = 'active'`,
    [student7d],
  );
  assert.equal(fallback7d.rows[0].name, '7D');
  assert.equal(fallback7d.rows[0].grade_level, 8);

  const statuses = await db.query(
    'SELECT id, status FROM students WHERE id = ANY($1::uuid[])',
    [[studentMi6, studentMts9, studentMa12]],
  );
  const byId = new Map(statuses.rows.map((row) => [row.id, row.status]));
  assert.equal(byId.get(studentMi6), 'active');
  assert.equal(byId.get(studentMts9), 'active');
  assert.equal(byId.get(studentMa12), 'graduated');
  const finalEnrollments = await db.query(
    `SELECT status, left_at FROM class_students
     WHERE student_id = ANY($1::uuid[])`,
    [[studentMi6, studentMts9, studentMa12]],
  );
  assert.ok(finalEnrollments.rows.every(
    (row) => row.status === 'moved' && row.left_at !== null,
  ));

  // Jalankan lagi: tidak menggandakan apa pun.
  const again = await api(
    '/api/semesters/promote',
    jsonOptions('POST', {
      fromAcademicYearId: year2027, toAcademicYearId: year2028,
    }, cookies.admin),
  );
  assert.equal(again.res.status, 200);
  assert.deepEqual(
    {
      classesCreated: again.body.classesCreated,
      studentsPromoted: again.body.studentsPromoted,
      skipped: again.body.skipped,
      graduated: again.body.graduated,
    },
    { classesCreated: 0, studentsPromoted: 0, skipped: 0, graduated: 0 },
  );
  const activeCount = await db.query(
    `SELECT count(*)::int AS total FROM class_students
     WHERE student_id = $1 AND status = 'active'`,
    [student7a],
  );
  assert.equal(activeCount.rows[0].total, 1);
});
