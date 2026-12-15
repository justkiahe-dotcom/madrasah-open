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
const writeXlsxFile = require('write-excel-file/node').default;
const readXlsxFile = require('read-excel-file/node').default;

const serverDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const INSTITUTION = '10000000-0000-4000-8000-000000000001';
const MI = '20000000-0000-4000-8000-000000000001';
const MTS = '20000000-0000-4000-8000-000000000002';
const CLASS_MI = '70000000-0000-4000-8000-000000000001';
const CLASS_MTS = '70000000-0000-4000-8000-000000000002';
const TEACHER_SITI = '60000000-0000-4000-8000-000000000001';
const TEACHER_AHMAD = '60000000-0000-4000-8000-000000000002';
const TEACHER_FATIMAH = '60000000-0000-4000-8000-000000000003';
const SUBJECT_FK = '50000000-0000-4000-8000-000000000003';
const SUBJECT_BA = '50000000-0000-4000-8000-000000000005';
const SUBJECT_BIN = '50000000-0000-4000-8000-000000000006';
const SUBJECT_MTK = '50000000-0000-4000-8000-000000000007';
const STUDENT_MI_1 = '80000000-0000-4000-8000-000000000001';
const STUDENT_TIGA = '80000000-0000-4000-8000-000000000003';
const STUDENT_EMPAT = '80000000-0000-4000-8000-000000000004';
const SEED_TP_COMPONENT = 'f0000000-0000-4000-8000-000000000001';
const SEED_SAS_COMPONENT = 'f0000000-0000-4000-8000-000000000003';
const SEED_RDM_TEMPLATE = 'f1000000-0000-4000-8000-000000000001';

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

function gradebookUrl(classId, subjectId) {
  return `/api/grades/gradebook?classId=${classId}&subjectId=${subjectId}`;
}

before(async () => {
  const pglite = new PGlite();
  const migrationFiles = fs.readdirSync(path.join(serverDir, 'migrations'))
    .filter((name) => /^\d+_.+\.sql$/.test(name)).sort();
  assert.ok(migrationFiles.includes('0005_buku_nilai_rdm.sql'));
  for (const file of migrationFiles) {
    await pglite.exec(fs.readFileSync(path.join(serverDir, 'migrations', file), 'utf8'));
  }
  // Migrasi 0005 idempoten bila dijalankan ulang manual.
  await pglite.exec(fs.readFileSync(
    path.join(serverDir, 'migrations', '0005_buku_nilai_rdm.sql'), 'utf8',
  ));
  const seed = fs.readFileSync(path.join(serverDir, 'seed.sql'), 'utf8');
  await pglite.exec(seed);
  await pglite.exec(seed); // seed ulang tidak menggandakan buku nilai contoh
  db = pgliteAdapter(pglite);

  const counts = await db.query(
    `SELECT (SELECT count(*)::int FROM grade_components) AS components,
            (SELECT count(*)::int FROM grade_entries) AS entries,
            (SELECT count(*)::int FROM grade_settings) AS settings,
            (SELECT count(*)::int FROM rdm_templates WHERE is_example) AS example_templates,
            (SELECT count(*)::int FROM rdm_mappings) AS mappings`,
  );
  assert.deepEqual(counts.rows[0], {
    components: 5, entries: 9, settings: 2, example_templates: 1, mappings: 1,
  });

  const hash = await hashPassword('kata-sandi-uji-123');
  await db.query(
    `INSERT INTO users (id, institution_id, unit_id, username, password_hash, display_name, role) VALUES
     ('40000000-0000-4000-8000-000000000040', $1, $2, 'admin.mts', $3, 'Admin MTs', 'madrasah_admin'),
     ('40000000-0000-4000-8000-000000000041', $1, $2, 'kepala.mts', $3, 'Kepala MTs', 'principal'),
     ('40000000-0000-4000-8000-000000000042', $1, $2, 'waka.mts', $3, 'Waka MTs', 'vice_curriculum'),
     ('40000000-0000-4000-8000-000000000043', $1, NULL, 'guru.ahmad', $3, 'Ahmad Contoh', 'teacher'),
     ('40000000-0000-4000-8000-000000000044', $1, NULL, 'guru.siti', $3, 'Siti Contoh', 'teacher'),
     ('40000000-0000-4000-8000-000000000045', $1, NULL, 'guru.fatimah', $3, 'Fatimah Contoh', 'teacher'),
     ('40000000-0000-4000-8000-000000000046', $1, NULL, 'ortu.satu', $3, 'Orang Tua Satu', 'guardian'),
     ('40000000-0000-4000-8000-000000000047', $1, $2, 'siswa.tiga', $3, 'Siswa Contoh Tiga', 'student'),
     ('40000000-0000-4000-8000-000000000048', $1, $2, 'siswa.empat', $3, 'Siswa Contoh Empat', 'student'),
     ('40000000-0000-4000-8000-000000000049', $1, $2, 'bendahara.mts', $3, 'Bendahara MTs', 'treasurer')`,
    [INSTITUTION, MTS, hash],
  );
  await db.query(`UPDATE teachers SET user_id = '40000000-0000-4000-8000-000000000043' WHERE id = $1`, [TEACHER_AHMAD]);
  await db.query(`UPDATE teachers SET user_id = '40000000-0000-4000-8000-000000000044' WHERE id = $1`, [TEACHER_SITI]);
  await db.query(`UPDATE teachers SET user_id = '40000000-0000-4000-8000-000000000045' WHERE id = $1`, [TEACHER_FATIMAH]);
  await db.query(
    `UPDATE guardians SET user_id = '40000000-0000-4000-8000-000000000046'
     WHERE full_name = 'Orang Tua Contoh Satu'`,
  );
  await db.query(`UPDATE students SET user_id = '40000000-0000-4000-8000-000000000047' WHERE id = $1`, [STUDENT_TIGA]);
  await db.query(`UPDATE students SET user_id = '40000000-0000-4000-8000-000000000048' WHERE id = $1`, [STUDENT_EMPAT]);

  const webDist = fs.mkdtempSync(path.join(os.tmpdir(), 'lms-madrasah-web-'));
  fs.writeFileSync(path.join(webDist, 'index.html'), '<h1>LMS Madrasah</h1>');
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lms-madrasah-data-'));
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
    ahmad: 'guru.ahmad', siti: 'guru.siti', fatimah: 'guru.fatimah',
    ortu: 'ortu.satu', tiga: 'siswa.tiga', empat: 'siswa.empat',
    bendahara: 'bendahara.mts',
  })) {
    cookies[key] = await login(username, 'kata-sandi-uji-123');
  }
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
});

test('buku nilai contoh: berbobot, normalisasi, KKTP, TP/SAS, draf tidak dihitung', async () => {
  const { res, body } = await get(gradebookUrl(CLASS_MTS, SUBJECT_MTK), cookies.ahmad);
  assert.equal(res.status, 200, JSON.stringify(body));
  assert.equal(body.settings.kktp, 75);
  assert.equal(body.settings.published, false);
  assert.equal(body.canWrite, true);
  const tp = body.components.find((c) => c.id === SEED_TP_COMPONENT);
  assert.equal(tp.kind, 'sumatif_tp');
  assert.match(tp.tpLabel, /TP 3\.1/);
  assert.equal(tp.kktp, 70);
  const sas = body.components.find((c) => c.id === SEED_SAS_COMPONENT);
  assert.equal(sas.kind, 'sas');
  assert.equal(sas.weight, 2);
  const tiga = body.students.find((s) => s.studentId === STUDENT_TIGA);
  const empat = body.students.find((s) => s.studentId === STUDENT_EMPAT);
  // Tiga: (80 + 90 + 85*2) / 4 = 85; kuis draf 100 tidak dihitung.
  assert.equal(tiga.finalScore, 85);
  assert.equal(tiga.predicate, 'B');
  assert.equal(tiga.belowKktp, false);
  // Empat: (60 + 70 + 55*2) / 4 = 60, di bawah KKTP 75.
  assert.equal(empat.finalScore, 60);
  assert.equal(empat.predicate, 'D');
  assert.equal(empat.belowKktp, true);
  assert.equal(empat.entries[SEED_TP_COMPONENT].belowKktp, true); // 60 < KKTP TP 70
  assert.deepEqual(body.belowKktpStudents.map((s) => s.studentId), [STUDENT_EMPAT]);
  assert.equal(body.summary.publishedComponents, 3);
  // Validasi skala: nilai di luar rentang komponen (0-100 di sini) ditolak
  // per baris, yang valid tetap tersimpan; remedial di luar 0-100 ditolak.
  const outOfRange = await api('/api/grades/entries/bulk', jsonOptions('POST', {
    componentId: SEED_TP_COMPONENT,
    items: [
      { studentId: STUDENT_TIGA, score: 101 },
      { studentId: STUDENT_EMPAT, score: -1 },
    ],
  }, cookies.ahmad));
  assert.equal(outOfRange.res.status, 200);
  assert.equal(outOfRange.body.saved, 0);
  assert.equal(outOfRange.body.errors.length, 2);
  assert.match(outOfRange.body.errors[0].message, /antara 0 dan 100/);
  const remedialOut = await api('/api/grades/remedial/bulk', jsonOptions('POST', {
    classId: CLASS_MTS, subjectId: SUBJECT_MTK,
    items: [{ studentId: STUDENT_EMPAT, remedialScore: 120 }],
  }, cookies.ahmad));
  assert.equal(remedialOut.body.saved, 0);
  assert.match(remedialOut.body.errors[0].message, /antara 0 dan 100/);
});

test('pembulatan dan kebijakan nilai kosong bisa diatur', async () => {
  // Bahasa Arab 7A (Fatimah): komponen max 30 bobot 1 + max 100 bobot 2.
  const create = async (payload) => {
    const { res, body } = await api('/api/grades/components',
      jsonOptions('POST', payload, cookies.fatimah));
    assert.equal(res.status, 201, JSON.stringify(body));
    return body.data;
  };
  const compA = await create({
    classId: CLASS_MTS, subjectId: SUBJECT_BA, name: 'Sumatif TP Kosakata',
    kind: 'sumatif_tp', tpLabel: 'TP 2.1 Kosakata (contoh)', kktp: 65,
    weight: 1, maxScore: 30, status: 'published',
  });
  const compB = await create({
    classId: CLASS_MTS, subjectId: SUBJECT_BA, name: 'SAS Bahasa Arab',
    kind: 'sas', weight: 2, maxScore: 100, status: 'published',
  });
  state.baCompA = compA.id;
  state.baCompB = compB.id;
  for (const [componentId, items] of [
    [compA.id, [
      { studentId: STUDENT_TIGA, score: 25 },
      { studentId: STUDENT_EMPAT, score: 15 },
    ]],
    [compB.id, [{ studentId: STUDENT_TIGA, score: 80 }]],
  ]) {
    const { res, body } = await api('/api/grades/entries/bulk',
      jsonOptions('POST', { componentId, items }, cookies.fatimah));
    assert.equal(res.status, 200, JSON.stringify(body));
    assert.equal(body.saved, items.length);
  }
  let book = (await get(gradebookUrl(CLASS_MTS, SUBJECT_BA), cookies.fatimah)).body;
  let tiga = book.students.find((s) => s.studentId === STUDENT_TIGA);
  let empat = book.students.find((s) => s.studentId === STUDENT_EMPAT);
  // Tiga: (25/30*100 + 80*2)/3 = 81,11 -> integer 81.
  assert.equal(tiga.finalScore, 81);
  // Empat: SAS kosong diabaikan (ignore) -> 50, ditandai belum lengkap.
  assert.equal(empat.finalScore, 50);
  assert.equal(empat.incomplete, true);

  const settings = async (payload) => {
    const { res, body } = await api('/api/grades/settings', jsonOptions('PUT', {
      classId: CLASS_MTS, subjectId: SUBJECT_BA, ...payload,
    }, cookies.fatimah));
    assert.equal(res.status, 200, JSON.stringify(body));
    return body.data;
  };
  await settings({ kktp: 70, rounding: 'one_decimal', emptyPolicy: 'ignore' });
  book = (await get(gradebookUrl(CLASS_MTS, SUBJECT_BA), cookies.fatimah)).body;
  tiga = book.students.find((s) => s.studentId === STUDENT_TIGA);
  assert.equal(tiga.finalScore, 81.1);
  await settings({ rounding: 'none', emptyPolicy: 'zero' });
  book = (await get(gradebookUrl(CLASS_MTS, SUBJECT_BA), cookies.fatimah)).body;
  tiga = book.students.find((s) => s.studentId === STUDENT_TIGA);
  empat = book.students.find((s) => s.studentId === STUDENT_EMPAT);
  assert.equal(tiga.finalScore, 81.11);
  // Empat: (50 + 0*2)/3 = 16,67 dengan kebijakan zero.
  assert.equal(empat.finalScore, 16.67);
  assert.equal(empat.incomplete, true);
  // Kembalikan ke bawaan yang masuk akal untuk tes berikutnya.
  await settings({ kktp: 70, rounding: 'integer', emptyPolicy: 'ignore' });
});

test('guard buku nilai ketat dan draf tidak bocor ke siswa/orang tua', async () => {
  // Guru lain (Siti, MI) tidak bisa membuka buku nilai MTK MTs.
  assert.equal((await get(gradebookUrl(CLASS_MTS, SUBJECT_MTK), cookies.siti)).res.status, 403);
  // Fatimah mengajar BA di 7A tetapi bukan MTK dan bukan wali 7A.
  assert.equal((await get(gradebookUrl(CLASS_MTS, SUBJECT_MTK), cookies.fatimah)).res.status, 403);
  // Ahmad wali 7A: membaca BA boleh, menulis BA tidak.
  const baBook = await get(gradebookUrl(CLASS_MTS, SUBJECT_BA), cookies.ahmad);
  assert.equal(baBook.res.status, 200);
  assert.equal(baBook.body.canWrite, false);
  assert.equal(baBook.body.isHomeroom, true);
  const writeBa = await api('/api/grades/components', jsonOptions('POST', {
    classId: CLASS_MTS, subjectId: SUBJECT_BA, name: 'Tidak boleh',
  }, cookies.ahmad));
  assert.equal(writeBa.res.status, 403);
  // Siti wali MI (guru kelas): menulis mapel lain rombelnya boleh.
  const binComp = await api('/api/grades/components', jsonOptions('POST', {
    classId: CLASS_MI, subjectId: SUBJECT_BIN, name: 'Membaca (Contoh)',
    kind: 'formatif', status: 'draft',
  }, cookies.siti));
  assert.equal(binComp.res.status, 201, JSON.stringify(binComp.body));
  // Kepala/waka read-only unit.
  assert.equal((await get(gradebookUrl(CLASS_MTS, SUBJECT_MTK), cookies.kepala)).res.status, 200);
  assert.equal((await api('/api/grades/components', jsonOptions('POST', {
    classId: CLASS_MTS, subjectId: SUBJECT_MTK, name: 'Tidak boleh',
  }, cookies.kepala))).res.status, 403);
  assert.equal((await api('/api/grades/settings', jsonOptions('PUT', {
    classId: CLASS_MTS, subjectId: SUBJECT_MTK, kktp: 80,
  }, cookies.waka))).res.status, 403);
  // Bendahara tidak ada akses sama sekali.
  assert.equal((await get(gradebookUrl(CLASS_MTS, SUBJECT_MTK), cookies.bendahara)).res.status, 403);
  assert.equal((await get('/api/grades/my', cookies.bendahara)).res.status, 403);
  assert.equal((await get(`/api/rdm/templates?unitId=${MTS}`, cookies.bendahara)).res.status, 403);
  // Siswa/orang tua tidak membuka buku nilai kelas.
  assert.equal((await get(gradebookUrl(CLASS_MTS, SUBJECT_MTK), cookies.tiga)).res.status, 403);
  assert.equal((await get(gradebookUrl(CLASS_MTS, SUBJECT_MTK), cookies.ortu)).res.status, 403);
  // Sebelum diterbitkan, nilai MTK tidak muncul di rekap siswa/orang tua.
  const myTiga = await get('/api/grades/my', cookies.tiga);
  assert.equal(myTiga.res.status, 200);
  assert.equal(myTiga.body.data[0].subjects.length, 0);
  const myOrtu = await get('/api/grades/my', cookies.ortu);
  assert.equal(myOrtu.res.status, 200);
  const childTiga = myOrtu.body.data.find((row) => row.student.studentId === STUDENT_TIGA);
  assert.equal(childTiga.subjects.length, 0);
  // Orang tua tidak bisa melihat anak orang lain.
  assert.equal((await get(`/api/grades/my?studentId=${STUDENT_EMPAT}`, cookies.ortu)).res.status, 403);
  assert.equal((await get(`/api/grades/students/${STUDENT_EMPAT}/recap`, cookies.ortu)).res.status, 403);
});

test('terbit, snapshot tidak bocor, remedial, deskripsi, kunci + audit', async () => {
  const scope = { classId: CLASS_MTS, subjectId: SUBJECT_MTK };
  const publish = await api('/api/grades/publish',
    jsonOptions('POST', scope, cookies.ahmad));
  assert.equal(publish.res.status, 200, JSON.stringify(publish.body));
  assert.equal(publish.body.data.settings.published, true);

  let my = await get('/api/grades/my', cookies.tiga);
  let mtk = my.body.data[0].subjects.find((s) => s.subjectId === SUBJECT_MTK);
  assert.equal(mtk.finalScore, 85);
  assert.equal(mtk.components.length, 3); // komponen draf tidak tampil
  assert.ok(mtk.components.every((c) => c.status === 'published'));

  // Ubah nilai sesudah terbit: siswa tetap melihat snapshot 85.
  const edit = await api('/api/grades/entries/bulk', jsonOptions('POST', {
    componentId: SEED_SAS_COMPONENT,
    items: [{ studentId: STUDENT_TIGA, score: 95 }],
  }, cookies.ahmad));
  assert.equal(edit.res.status, 200);
  my = await get('/api/grades/my', cookies.tiga);
  mtk = my.body.data[0].subjects.find((s) => s.subjectId === SUBJECT_MTK);
  assert.equal(mtk.finalScore, 85);
  const book = (await get(gradebookUrl(CLASS_MTS, SUBJECT_MTK), cookies.ahmad)).body;
  assert.equal(book.summary.snapshotStale, true);
  assert.equal(book.students.find((s) => s.studentId === STUDENT_TIGA).finalScore, 90);

  // Remedial Empat 80 -> max(60, min(80, KKTP 75)) = 75.
  const remedial = await api('/api/grades/remedial/bulk', jsonOptions('POST', {
    ...scope, items: [{ studentId: STUDENT_EMPAT, remedialScore: 80 }],
  }, cookies.ahmad));
  assert.equal(remedial.res.status, 200, JSON.stringify(remedial.body));
  assert.equal(remedial.body.data[0].finalAfterRemedial, 75);
  const myEmpat = await get('/api/grades/my', cookies.empat);
  const mtkEmpat = myEmpat.body.data[0].subjects.find((s) => s.subjectId === SUBJECT_MTK);
  assert.equal(mtkEmpat.finalScore, 75);
  assert.equal(mtkEmpat.predicate, 'C');
  assert.equal(mtkEmpat.belowKktp, false);

  // Deskripsi: usulan templat lalu simpan massal.
  const generated = await api('/api/grades/descriptions/generate',
    jsonOptions('POST', scope, cookies.ahmad));
  assert.equal(generated.res.status, 200);
  const suggestion = generated.body.data.find((row) => row.studentId === STUDENT_TIGA);
  assert.match(suggestion.suggestedDescription, /Matematika/);
  const savedDesc = await api('/api/grades/descriptions/bulk', jsonOptions('POST', {
    ...scope,
    items: generated.body.data.map((row) => ({
      studentId: row.studentId, description: row.suggestedDescription,
    })),
  }, cookies.ahmad));
  assert.equal(savedDesc.body.saved, 2);

  // Cabut terbit: siswa tidak melihat lagi; terbitkan ulang snapshot baru.
  assert.equal((await api('/api/grades/unpublish',
    jsonOptions('POST', scope, cookies.ahmad))).res.status, 200);
  my = await get('/api/grades/my', cookies.tiga);
  assert.equal(my.body.data[0].subjects.length, 0);
  assert.equal((await api('/api/grades/publish',
    jsonOptions('POST', scope, cookies.ahmad))).res.status, 200);
  my = await get('/api/grades/my', cookies.tiga);
  mtk = my.body.data[0].subjects.find((s) => s.subjectId === SUBJECT_MTK);
  assert.equal(mtk.finalScore, 90);
  assert.match(mtk.description, /Matematika/);

  // Kunci hanya admin dan wajib alasan.
  assert.equal((await api('/api/grades/lock', jsonOptions('POST', {
    ...scope, reason: 'Rapor selesai',
  }, cookies.ahmad))).res.status, 403);
  assert.equal((await api('/api/grades/lock',
    jsonOptions('POST', scope, cookies.adminMts))).res.status, 400);
  const locked = await api('/api/grades/lock', jsonOptions('POST', {
    ...scope, reason: 'Rapor semester ganjil selesai dicetak',
  }, cookies.adminMts));
  assert.equal(locked.res.status, 200, JSON.stringify(locked.body));
  assert.equal(locked.body.data.settings.locked, true);
  const editLocked = await api('/api/grades/entries/bulk', jsonOptions('POST', {
    componentId: SEED_SAS_COMPONENT,
    items: [{ studentId: STUDENT_TIGA, score: 10 }],
  }, cookies.ahmad));
  assert.equal(editLocked.res.status, 409);
  assert.equal(editLocked.body.error.code, 'locked');

  const audit = await get(
    `/api/grades/audit?classId=${CLASS_MTS}&subjectId=${SUBJECT_MTK}`,
    cookies.kepala,
  );
  assert.equal(audit.res.status, 200);
  const actions = audit.body.data.map((row) => row.action);
  for (const action of ['publish', 'update_entry', 'remedial', 'description', 'lock']) {
    assert.ok(actions.includes(action), `audit memuat ${action}`);
  }
  const lockRow = audit.body.data.find((row) => row.action === 'lock');
  assert.match(lockRow.reason, /dicetak/);
  const entryRow = audit.body.data.find((row) => row.action === 'update_entry');
  assert.equal(entryRow.oldData.score, 85);
  assert.equal(entryRow.newData.score, 95);

  const unlocked = await api('/api/grades/unlock', jsonOptions('POST', {
    ...scope, reason: 'Koreksi nilai SAS',
  }, cookies.adminMts));
  assert.equal(unlocked.res.status, 200);
  assert.equal(unlocked.body.data.settings.locked, false);
});

test('sinkronisasi tugas dan CBT tanpa dobel, override manual tidak tertimpa', async () => {
  // Tugas BA max 50 + pengumpulan ternilai, dibuat langsung di DB contoh.
  const assignmentId = 'b1000000-0000-4000-8000-000000000001';
  await db.query(
    `INSERT INTO assignments
       (id, institution_id, unit_id, subject_id, class_id, teacher_id, title,
        due_at, max_score, status)
     VALUES ($1, $2, $3, $4, $5, $6, 'Tugas Kosakata (Uji)',
             now() + interval '7 days', 50, 'published')`,
    [assignmentId, INSTITUTION, MTS, SUBJECT_BA, CLASS_MTS, TEACHER_FATIMAH],
  );
  await db.query(
    `INSERT INTO submissions (assignment_id, student_id, text, score) VALUES
     ($1, $2, 'jawaban', 40), ($1, $3, 'jawaban', 25)`,
    [assignmentId, STUDENT_TIGA, STUDENT_EMPAT],
  );
  const sources = await get(
    `/api/grades/sync-sources?classId=${CLASS_MTS}&subjectId=${SUBJECT_BA}`,
    cookies.fatimah,
  );
  assert.equal(sources.res.status, 200);
  assert.equal(sources.body.assignments[0].gradedCount, 2);
  assert.equal(sources.body.assignments[0].alreadySynced, false);

  const syncBody = {
    classId: CLASS_MTS, subjectId: SUBJECT_BA,
    source: 'assignment', sourceId: assignmentId, kind: 'tugas', weight: 1,
  };
  const first = await api('/api/grades/sync',
    jsonOptions('POST', syncBody, cookies.fatimah));
  assert.equal(first.res.status, 200, JSON.stringify(first.body));
  assert.equal(first.body.created, true);
  assert.equal(first.body.component.maxScore, 50);
  assert.equal(first.body.inserted, 2);
  state.baAssignmentComponent = first.body.component.id;

  const second = await api('/api/grades/sync',
    jsonOptions('POST', syncBody, cookies.fatimah));
  assert.equal(second.body.created, false);
  assert.equal(second.body.unchanged, 2);
  const componentCount = await db.query(
    `SELECT count(*)::int AS count FROM grade_components
     WHERE source = 'assignment' AND source_id = $1`,
    [assignmentId],
  );
  assert.equal(componentCount.rows[0].count, 1);

  // Guru mengubah manual nilai Tiga (override), sumber berubah, sinkron
  // ulang tidak menimpa override tetapi memperbarui Empat.
  const override = await api('/api/grades/entries/bulk', jsonOptions('POST', {
    componentId: state.baAssignmentComponent,
    items: [{ studentId: STUDENT_TIGA, score: 45 }],
  }, cookies.fatimah));
  assert.equal(override.body.data[0].isOverride, true);
  await db.query(
    `UPDATE submissions SET score = 30
     WHERE assignment_id = $1 AND student_id = $2`,
    [assignmentId, STUDENT_TIGA],
  );
  await db.query(
    `UPDATE submissions SET score = 35
     WHERE assignment_id = $1 AND student_id = $2`,
    [assignmentId, STUDENT_EMPAT],
  );
  const third = await api('/api/grades/sync',
    jsonOptions('POST', syncBody, cookies.fatimah));
  assert.equal(third.body.updated, 1);
  assert.equal(third.body.skippedOverride.length, 1);
  assert.equal(third.body.skippedOverride[0].studentId, STUDENT_TIGA);
  assert.equal(third.body.skippedOverride[0].score, 45);
  assert.equal(third.body.skippedOverride[0].sourceScore, 30);
  const book = (await get(gradebookUrl(CLASS_MTS, SUBJECT_BA), cookies.fatimah)).body;
  const tigaCell = book.students.find((s) => s.studentId === STUDENT_TIGA)
    .entries[state.baAssignmentComponent];
  assert.equal(tigaCell.score, 45);
  assert.equal(tigaCell.normalized, 90);
  assert.equal(tigaCell.sourceScore, 30);
  const empatCell = book.students.find((s) => s.studentId === STUDENT_EMPAT)
    .entries[state.baAssignmentComponent];
  assert.equal(empatCell.score, 35);

  // CBT: score_percent sesi submitted menjadi komponen max 100.
  const examId = 'e1000000-0000-4000-8000-000000000001';
  await db.query(
    `INSERT INTO exams
       (id, institution_id, unit_id, subject_id, teacher_id, title, status,
        starts_at, ends_at, duration_minutes)
     VALUES ($1, $2, $3, $4, $5, 'Kuis BA (Uji)', 'closed',
             now() - interval '2 hours', now() - interval '1 hour', 30)`,
    [examId, INSTITUTION, MTS, SUBJECT_BA, TEACHER_FATIMAH],
  );
  await db.query(
    'INSERT INTO exam_classes (exam_id, class_id) VALUES ($1, $2)',
    [examId, CLASS_MTS],
  );
  await db.query(
    `INSERT INTO exam_sessions
       (exam_id, student_id, status, deadline_at, submitted_at,
        score_points, max_points, score_percent, needs_manual_grading) VALUES
     ($1, $2, 'submitted', now(), now(), 22, 25, 88, FALSE),
     ($1, $3, 'submitted', now(), now(), 11, 25, 44, TRUE)`,
    [examId, STUDENT_TIGA, STUDENT_EMPAT],
  );
  const examSync = await api('/api/grades/sync', jsonOptions('POST', {
    classId: CLASS_MTS, subjectId: SUBJECT_BA,
    source: 'exam', sourceId: examId, kind: 'sumatif', weight: 1,
  }, cookies.fatimah));
  assert.equal(examSync.res.status, 200, JSON.stringify(examSync.body));
  assert.equal(examSync.body.component.maxScore, 100);
  assert.equal(examSync.body.inserted, 2);
  assert.equal(examSync.body.needsManualGrading, 1);
  const examSyncAgain = await api('/api/grades/sync', jsonOptions('POST', {
    classId: CLASS_MTS, subjectId: SUBJECT_BA,
    source: 'exam', sourceId: examId,
  }, cookies.fatimah));
  assert.equal(examSyncAgain.body.created, false);
  // Guru mapel lain tidak bisa sinkron ke buku nilai ini.
  assert.equal((await api('/api/grades/sync', jsonOptions('POST', {
    classId: CLASS_MTS, subjectId: SUBJECT_BA,
    source: 'exam', sourceId: examId,
  }, cookies.siti))).res.status, 403);
});

test('impor nilai Excel/CSV: pratinjau baris gagal, konfirmasi hanya yang valid', async () => {
  const componentId = state.baCompA; // max 30
  const csv = [
    'nisn,nis,nama,nilai,catatan',
    '0000000003,MTS-001,Siswa Contoh Tiga,28,naik',
    '0000000099,,Siswa Tidak Ada,20,',
    '0000000004,MTS-002,Siswa Contoh Empat,99,melebihi maksimum',
    '0000000003,MTS-001,Siswa Contoh Tiga,27,duplikat',
    ',,Nama Salah,10,',
  ].join('\n');
  const preview = await api(
    `/api/grades/components/${componentId}/import/preview?format=csv&filename=nilai.csv`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'text/csv', Cookie: cookies.fatimah },
      body: csv,
    },
  );
  assert.equal(preview.res.status, 200, JSON.stringify(preview.body));
  assert.deepEqual(preview.body.summary, { total: 5, valid: 1, invalid: 4 });
  assert.match(preview.body.rows[1].errors[0], /tidak ditemukan/);
  assert.match(preview.body.rows[2].errors[0], /di luar rentang/);
  assert.match(preview.body.rows[3].errors[0], /lebih dari sekali/);

  const confirm = await api(
    `/api/grades/components/${componentId}/import/confirm?format=csv&filename=nilai.csv`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'text/csv', Cookie: cookies.fatimah },
      body: csv,
    },
  );
  assert.equal(confirm.res.status, 200);
  assert.equal(confirm.body.summary.saved, 1);
  const book = (await get(gradebookUrl(CLASS_MTS, SUBJECT_BA), cookies.fatimah)).body;
  const tigaCell = book.students.find((s) => s.studentId === STUDENT_TIGA)
    .entries[componentId];
  assert.equal(tigaCell.score, 28);

  // Template impor berisi roster dan bisa diunduh guru pengampu.
  const template = await get(
    `/api/grades/import-template?format=csv&classId=${CLASS_MTS}&subjectId=${SUBJECT_BA}`,
    cookies.fatimah,
  );
  assert.equal(template.res.status, 200);
  assert.match(template.text, /nisn,nis,nama,nilai,catatan/);
  assert.match(template.text, /Siswa Contoh Tiga/);
  assert.equal((await get(
    `/api/grades/import-template?format=csv&classId=${CLASS_MTS}&subjectId=${SUBJECT_BA}`,
    cookies.bendahara,
  )).res.status, 403);
});

test('RDM: template contoh, unggah, pemetaan TP/SAS/KKTP, ekspor readback, antrean', async () => {
  // Pratinjau template contoh seed: Tiga cocok, Empat belum ada di
  // template, siswa fiktif sembilan tidak ada di aplikasi.
  const seedPreview = await get(
    `/api/rdm/preview?templateId=${SEED_RDM_TEMPLATE}&classId=${CLASS_MTS}&subjectId=${SUBJECT_MTK}`,
    cookies.ahmad,
  );
  assert.equal(seedPreview.res.status, 200, JSON.stringify(seedPreview.body));
  assert.equal(seedPreview.body.template.isExample, true);
  assert.equal(seedPreview.body.matchReport.matched, 1);
  assert.deepEqual(
    seedPreview.body.matchReport.appStudentsNotInTemplate.map((s) => s.studentId),
    [STUDENT_EMPAT],
  );
  assert.equal(seedPreview.body.matchReport.templateRowsNotInApp.length, 1);
  assert.equal(seedPreview.body.matchReport.templateRowsNotInApp[0].key, '0000000009');
  const tigaPreview = seedPreview.body.previewRows
    .find((row) => row.studentId === STUDENT_TIGA);
  // nisn, nama, rombel, TP 80, KKTP TP 70, SAS 95, akhir 90, A, deskripsi.
  assert.deepEqual(tigaPreview.values.slice(0, 8),
    ['0000000003', 'Siswa Contoh Tiga', '7A', 80, 70, 95, 90, 'A']);

  // Unggah template operator (fiktif untuk uji) dua sheet, header baris 2.
  const templateBuffer = await writeXlsxFile([
    {
      sheet: 'Nilai MTK',
      data: [
        [{ value: 'Template operator uji', type: String }],
        ['nisn', 'nama', 'tp', 'kktp', 'sas', 'akhir', 'predikat', 'catatan_tetap']
          .map((value) => ({ value, type: String })),
        [{ value: '0000000003', type: String }, { value: 'Siswa Contoh Tiga', type: String }],
        [{ value: '0000000009', type: String }, { value: 'Siswa Fiktif Sembilan', type: String }],
      ],
    },
    {
      sheet: 'Petunjuk',
      data: [[{ value: 'Sheet lain harus ikut terbawa', type: String }]],
    },
  ]).toBuffer();
  const uploadForm = (cookie) => {
    const form = new FormData();
    form.append('unitId', MTS);
    form.append('subjectId', SUBJECT_MTK);
    form.append('name', 'Template Operator Uji');
    form.append('sheetName', 'Nilai MTK');
    form.append('headerRow', '2');
    form.append('file', new Blob([templateBuffer], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }), 'template-operator.xlsx');
    return { method: 'POST', headers: { Cookie: cookie }, body: form };
  };
  // Kepala read-only dan guru mapel lain tidak bisa unggah template.
  assert.equal((await api('/api/rdm/templates', uploadForm(cookies.kepala))).res.status, 403);
  assert.equal((await api('/api/rdm/templates', uploadForm(cookies.siti))).res.status, 403);
  assert.equal((await api('/api/rdm/templates', uploadForm(cookies.bendahara))).res.status, 403);
  const uploaded = await api('/api/rdm/templates', uploadForm(cookies.ahmad));
  assert.equal(uploaded.res.status, 201, JSON.stringify(uploaded.body));
  const template = uploaded.body.data;
  assert.equal(template.sheetName, 'Nilai MTK');
  assert.equal(template.headerRow, 2);
  assert.deepEqual(template.headers,
    ['nisn', 'nama', 'tp', 'kktp', 'sas', 'akhir', 'predikat', 'catatan_tetap']);
  assert.deepEqual(template.sheets.map((s) => s.name), ['Nilai MTK', 'Petunjuk']);
  state.rdmTemplateId = template.id;

  const mapping = await api('/api/rdm/mappings', jsonOptions('PUT', {
    templateId: template.id, unitId: MTS, subjectId: SUBJECT_MTK,
    matchField: 'nisn',
    columns: [
      { index: 0, field: 'nisn' },
      { index: 1, field: 'nama' },
      { index: 2, field: `component:${SEED_TP_COMPONENT}` },
      { index: 3, field: 'kktp' },
      { index: 4, field: 'sas' },
      { index: 5, field: 'nilai_akhir' },
      { index: 6, field: 'predikat' },
      { index: 7, field: 'constant', constant: 'Semester Ganjil' },
    ],
  }, cookies.ahmad));
  assert.equal(mapping.res.status, 200, JSON.stringify(mapping.body));

  const preview = await get(
    `/api/rdm/preview?templateId=${template.id}&classId=${CLASS_MTS}&subjectId=${SUBJECT_MTK}`,
    cookies.kepala,
  );
  assert.equal(preview.res.status, 200, JSON.stringify(preview.body));
  assert.equal(preview.body.previewRows.length, 2);
  assert.equal(preview.body.matchReport.matched, 1);

  // Ekspor: berkas terbaca kembali, sheet lain utuh, baris tak cocok
  // dipertahankan, Empat ditambahkan di akhir dengan nilai remedial 75.
  const exported = await get(
    `/api/rdm/export?templateId=${template.id}&classId=${CLASS_MTS}&subjectId=${SUBJECT_MTK}`,
    cookies.ahmad,
  );
  assert.equal(exported.res.status, 200);
  const exportId = exported.res.headers.get('x-rdm-export-id');
  assert.ok(exportId);
  state.rdmExportId = exportId;
  const sheets = await readXlsxFile(exported.buffer);
  assert.deepEqual(sheets.map((s) => s.sheet), ['Nilai MTK', 'Petunjuk']);
  const rows = sheets[0].data;
  assert.equal(rows[0][0], 'Template operator uji');
  assert.deepEqual(rows[1],
    ['nisn', 'nama', 'tp', 'kktp', 'sas', 'akhir', 'predikat', 'catatan_tetap']);
  assert.deepEqual(rows[2],
    ['0000000003', 'Siswa Contoh Tiga', 80, 75, 95, 90, 'A', 'Semester Ganjil']);
  assert.equal(rows[3][0], '0000000009'); // baris template tak cocok utuh
  assert.deepEqual(rows[4].slice(0, 7),
    ['0000000004', 'Siswa Contoh Empat', 60, 75, 55, 75, 'C']);
  assert.equal(sheets[1].data[0][0], 'Sheet lain harus ikut terbawa');

  // Siswa/orang tua/bendahara tidak ekspor RDM.
  for (const cookie of [cookies.tiga, cookies.ortu, cookies.bendahara]) {
    assert.equal((await get(
      `/api/rdm/export?templateId=${template.id}&classId=${CLASS_MTS}&subjectId=${SUBJECT_MTK}`,
      cookie,
    )).res.status, 403);
  }

  // Antrean ekspor: tercatat belum_diunggah, operator menandai selesai.
  const queue = await get(`/api/rdm/exports?unitId=${MTS}`, cookies.adminMts);
  assert.equal(queue.res.status, 200);
  const record = queue.body.data.find((row) => row.id === exportId);
  assert.equal(record.status, 'belum_diunggah');
  assert.equal(record.kind, 'template');
  assert.equal(record.className, '7A');
  assert.equal(record.subjectCode, 'MTK');
  assert.ok(record.fileId);
  assert.equal((await api(`/api/rdm/exports/${exportId}`, jsonOptions('PUT', {
    status: 'sudah_diunggah', note: 'Sudah diunggah ke RDM madrasah',
  }, cookies.kepala))).res.status, 403);
  const marked = await api(`/api/rdm/exports/${exportId}`, jsonOptions('PUT', {
    status: 'sudah_diunggah', note: 'Sudah diunggah ke RDM madrasah',
  }, cookies.adminMts));
  assert.equal(marked.res.status, 200, JSON.stringify(marked.body));
  assert.equal(marked.body.data.status, 'sudah_diunggah');
  assert.ok(marked.body.data.markedAt);
  assert.equal(marked.body.data.markedByName, 'Admin MTs');
  const queueDone = await get(
    `/api/rdm/exports?unitId=${MTS}&status=sudah_diunggah`, cookies.adminMts,
  );
  assert.ok(queueDone.body.data.some((row) => row.id === exportId));
  const redownload = await get(`/api/rdm/exports/${exportId}/download`, cookies.adminMts);
  assert.equal(redownload.res.status, 200);
  assert.ok(redownload.buffer.length > 0);
  assert.equal((await get(`/api/rdm/exports/${exportId}/download`, cookies.tiga)).res.status, 403);

  // Template contoh fiktif bisa diunduh dan berlabel jelas.
  const example = await get('/api/rdm/example-template', cookies.ahmad);
  assert.equal(example.res.status, 200);
  const exampleSheets = await readXlsxFile(example.buffer);
  assert.match(String(exampleSheets[0].data[0][0]), /BUKAN FORMAT RESMI RDM/);
});

test('ekspor bawaan, leger, dan rekap siswa', async () => {
  const xlsx = await get(
    `/api/rdm/export-default?classId=${CLASS_MTS}&subjectId=${SUBJECT_MTK}&format=xlsx`,
    cookies.ahmad,
  );
  assert.equal(xlsx.res.status, 200);
  assert.ok(xlsx.res.headers.get('x-rdm-export-id'));
  const sheets = await readXlsxFile(xlsx.buffer);
  const headers = sheets[0].data[0];
  assert.ok(headers.includes('nilai_akhir'));
  assert.ok(headers.some((h) => String(h).includes('(draf)')));
  const tigaRow = sheets[0].data.find((row) => row[0] === '0000000003');
  assert.equal(tigaRow[headers.indexOf('nilai_akhir')], 90);
  const csv = await get(
    `/api/grades/export?classId=${CLASS_MTS}&subjectId=${SUBJECT_MTK}&format=csv`,
    cookies.kepala,
  );
  assert.equal(csv.res.status, 200);
  assert.match(csv.text, /nilai_akhir/);
  assert.match(csv.text, /Siswa Contoh Empat/);
  assert.equal((await get(
    `/api/grades/export?classId=${CLASS_MTS}&subjectId=${SUBJECT_MTK}&format=csv`,
    cookies.ortu,
  )).res.status, 403);

  // Leger: wali kelas dan kepala boleh, guru bukan wali tidak.
  const leger = await get(`/api/grades/leger?classId=${CLASS_MTS}`, cookies.ahmad);
  assert.equal(leger.res.status, 200, JSON.stringify(leger.body));
  const mtkSubject = leger.body.subjects.find((s) => s.id === SUBJECT_MTK);
  assert.equal(mtkSubject.published, true);
  const tigaLeger = leger.body.students.find((s) => s.studentId === STUDENT_TIGA);
  assert.equal(tigaLeger.subjects[SUBJECT_MTK].finalScore, 90);
  assert.ok(tigaLeger.average !== null);
  assert.equal((await get(`/api/grades/leger?classId=${CLASS_MTS}`, cookies.fatimah)).res.status, 403);
  assert.equal((await get(`/api/grades/leger?classId=${CLASS_MTS}`, cookies.kepala)).res.status, 200);

  // Rekap siswa: wali/admin semua mapel, orang tua hanya terbit.
  const recap = await get(`/api/grades/students/${STUDENT_TIGA}/recap`, cookies.ahmad);
  assert.equal(recap.res.status, 200);
  assert.ok(recap.body.subjects.some((s) => s.subjectId === SUBJECT_MTK));
  const recapOrtu = await get(`/api/grades/students/${STUDENT_TIGA}/recap`, cookies.ortu);
  assert.equal(recapOrtu.res.status, 200);
  assert.ok(recapOrtu.body.subjects.every((s) => s.published));
  assert.equal((await get(
    `/api/grades/students/${STUDENT_TIGA}/recap`, cookies.fatimah,
  )).res.status, 403);
});

test('NSM dan NPSN unit: validasi format dan tampil di API unit', async () => {
  const invalidNsm = await api(`/api/units/${MTS}`, jsonOptions('PUT', {
    nsm: '12345678901', // 11 digit
  }, cookies.admin));
  assert.equal(invalidNsm.res.status, 400);
  assert.match(invalidNsm.body.error.message, /NSM harus tepat 12 digit/);
  const invalidNpsn = await api(`/api/units/${MTS}`, jsonOptions('PUT', {
    npsn: '1234abcd',
  }, cookies.admin));
  assert.equal(invalidNpsn.res.status, 400);
  assert.match(invalidNpsn.body.error.message, /NPSN harus tepat 8 digit/);
  const updated = await api(`/api/units/${MTS}`, jsonOptions('PUT', {
    nsm: '121234567890', npsn: '12345678',
  }, cookies.admin));
  assert.equal(updated.res.status, 200, JSON.stringify(updated.body));
  assert.equal(updated.body.data.nsm, '121234567890');
  assert.equal(updated.body.data.npsn, '12345678');
  const units = await get('/api/units', cookies.admin);
  const mts = units.body.units.find((unit) => unit.id === MTS);
  assert.equal(mts.nsm, '121234567890');
  assert.equal(mts.npsn, '12345678');
  // Kepala tidak bisa mengubah unit.
  assert.equal((await api(`/api/units/${MTS}`, jsonOptions('PUT', {
    nsm: '121234567891',
  }, cookies.kepala))).res.status, 403);
  void MI;
  void CLASS_MI;
  void SUBJECT_FK;
  void STUDENT_MI_1;
});
