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
const { seededShuffle } = require('../dist/cbt');
const { parseMultipart } = require('../dist/files');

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
const SUBJECT_FK = '50000000-0000-4000-8000-000000000003';
const SUBJECT_BA = '50000000-0000-4000-8000-000000000005';
const SUBJECT_MTK = '50000000-0000-4000-8000-000000000007';
const STUDENT_MI_1 = '80000000-0000-4000-8000-000000000001';
const STUDENT_MTS_1 = '80000000-0000-4000-8000-000000000003';
const STUDENT_MTS_2 = '80000000-0000-4000-8000-000000000004';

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
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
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

function formOptions(method, fields, file, cookie) {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields ?? {})) {
    form.append(key, typeof value === 'object' ? JSON.stringify(value) : String(value));
  }
  if (file) {
    form.append('file', new Blob([file.data], { type: file.type }), file.name);
  }
  return { method, headers: cookie ? { Cookie: cookie } : {}, body: form };
}

async function login(username, password) {
  const { res, body } = await api('/api/auth/login', jsonOptions('POST', { username, password }));
  assert.equal(res.status, 200, `login ${username}: ${JSON.stringify(body)}`);
  return (res.headers.get('set-cookie') ?? '').split(';')[0];
}

const PDF = Buffer.concat([
  Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nstream\n'),
  Buffer.from([0x00, 0x01, 0x02, 0x0d, 0x0a]),
  Buffer.from('--bukan-boundary\r\nisi biner pdf contoh\nendstream\n%%EOF'),
]);
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from('gambar-contoh'),
]);

function windowAroundNow() {
  const now = Date.now();
  return {
    startsAt: new Date(now - 60 * 60 * 1000).toISOString(),
    endsAt: new Date(now + 2 * 60 * 60 * 1000).toISOString(),
  };
}

before(async () => {
  const pglite = new PGlite();
  const migrationFiles = fs
    .readdirSync(path.join(serverDir, 'migrations'))
    .filter((name) => /^\d+_.+\.sql$/.test(name))
    .sort();
  assert.ok(migrationFiles.includes('0004_materi_tugas_bank_soal_cbt.sql'));
  for (const file of migrationFiles) {
    await pglite.exec(fs.readFileSync(path.join(serverDir, 'migrations', file), 'utf8'));
  }
  // Migrasi 0004 idempoten bila dijalankan ulang manual.
  await pglite.exec(
    fs.readFileSync(
      path.join(serverDir, 'migrations', '0004_materi_tugas_bank_soal_cbt.sql'),
      'utf8',
    ),
  );
  const seed = fs.readFileSync(path.join(serverDir, 'seed.sql'), 'utf8');
  await pglite.exec(seed);
  await pglite.exec(seed); // seed ulang tidak menggandakan contoh pembelajaran
  db = pgliteAdapter(pglite);

  const counts = await db.query(
    `SELECT (SELECT count(*)::int FROM materials) AS materials,
            (SELECT count(*)::int FROM assignments) AS assignments,
            (SELECT count(*)::int FROM question_banks) AS banks,
            (SELECT count(*)::int FROM questions) AS questions,
            (SELECT count(*)::int FROM exams WHERE status = 'draft') AS draft_exams,
            (SELECT count(*)::int FROM exam_questions) AS exam_questions`,
  );
  assert.deepEqual(counts.rows[0], {
    materials: 3,
    assignments: 2,
    banks: 2,
    questions: 8,
    draft_exams: 1,
    exam_questions: 6,
  });

  const hash = await hashPassword('kata-sandi-uji-123');
  await db.query(
    `INSERT INTO users (id, institution_id, unit_id, username, password_hash, display_name, role) VALUES
     ('40000000-0000-4000-8000-000000000020', $1, $2, 'kepala.mts', $5, 'Kepala MTs', 'principal'),
     ('40000000-0000-4000-8000-000000000021', $1, $2, 'waka.mts', $5, 'Waka MTs', 'vice_curriculum'),
     ('40000000-0000-4000-8000-000000000022', $1, NULL, 'guru.ahmad', $5, 'Ahmad Contoh', 'teacher'),
     ('40000000-0000-4000-8000-000000000023', $1, NULL, 'guru.siti', $5, 'Siti Contoh', 'teacher'),
     ('40000000-0000-4000-8000-000000000024', $1, NULL, 'guru.fatimah', $5, 'Fatimah Contoh', 'teacher'),
     ('40000000-0000-4000-8000-000000000025', $1, NULL, 'ortu.satu', $5, 'Orang Tua Satu', 'guardian'),
     ('40000000-0000-4000-8000-000000000026', $1, $2, 'siswa.tiga', $5, 'Siswa Contoh Tiga', 'student'),
     ('40000000-0000-4000-8000-000000000027', $1, $3, 'siswa.satu', $5, 'Ananda Contoh Satu', 'student'),
     ('40000000-0000-4000-8000-000000000028', $1, $2, 'siswa.empat', $5, 'Siswa Contoh Empat', 'student'),
     ('40000000-0000-4000-8000-000000000029', $1, $4, 'siswa.lima', $5, 'Santri Contoh Lima', 'student'),
     ('40000000-0000-4000-8000-000000000030', $1, $2, 'bendahara.mts', $5, 'Bendahara MTs', 'treasurer')`,
    [INSTITUTION, MTS, MI, MA, hash],
  );
  await db.query(`UPDATE teachers SET user_id = '40000000-0000-4000-8000-000000000022' WHERE id = $1`, [TEACHER_AHMAD]);
  await db.query(`UPDATE teachers SET user_id = '40000000-0000-4000-8000-000000000023' WHERE id = $1`, [TEACHER_SITI]);
  await db.query(`UPDATE teachers SET user_id = '40000000-0000-4000-8000-000000000024' WHERE id = $1`, [TEACHER_FATIMAH]);
  await db.query(
    `UPDATE guardians SET user_id = '40000000-0000-4000-8000-000000000025'
     WHERE full_name = 'Orang Tua Contoh Satu'`,
  );
  await db.query(`UPDATE students SET user_id = '40000000-0000-4000-8000-000000000026' WHERE id = $1`, [STUDENT_MTS_1]);
  await db.query(`UPDATE students SET user_id = '40000000-0000-4000-8000-000000000027' WHERE id = $1`, [STUDENT_MI_1]);
  await db.query(`UPDATE students SET user_id = '40000000-0000-4000-8000-000000000028' WHERE id = $1`, [STUDENT_MTS_2]);
  await db.query(
    `UPDATE students SET user_id = '40000000-0000-4000-8000-000000000029'
     WHERE id = '80000000-0000-4000-8000-000000000005'`,
  );

  const webDist = fs.mkdtempSync(path.join(os.tmpdir(), 'lms-madrasah-web-'));
  fs.writeFileSync(path.join(webDist, 'index.html'), '<h1>LMS Madrasah</h1>');
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lms-madrasah-data-'));
  server = createApp(
    {
      host: '127.0.0.1',
      port: 0,
      databaseUrl: null,
      webDist,
      sessionTtlDays: 7,
      cookieSecure: false,
      dataDir,
      maxUploadBytes: 64 * 1024,
    },
    { db },
  );
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  cookies.admin = await login('admin', 'admin-demo-123');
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
    siswaMts: 'siswa.tiga',
    siswaMts2: 'siswa.empat',
    siswaMi: 'siswa.satu',
    siswaMa: 'siswa.lima',
    bendahara: 'bendahara.mts',
  })) {
    cookies[key] = await login(username, 'kata-sandi-uji-123');
  }
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  if (dataDir) fs.rmSync(dataDir, { recursive: true, force: true });
});

test('parser multipart aman biner dan acak deterministik per seed', () => {
  const boundary = '----ujiBoundary123';
  const body = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="judul"\r\n\r\nHalo\r\n` +
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="a.pdf"\r\n` +
        'Content-Type: application/pdf\r\n\r\n',
    ),
    PDF,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  const parsed = parseMultipart(body, `multipart/form-data; boundary=${boundary}`);
  assert.equal(parsed.fields.judul, 'Halo');
  assert.equal(parsed.files.length, 1);
  assert.ok(parsed.files[0].data.equals(PDF));

  const items = Array.from({ length: 20 }, (_, i) => i);
  assert.deepEqual(seededShuffle(items, 'sesi-a'), seededShuffle(items, 'sesi-a'));
  assert.notDeepEqual(seededShuffle(items, 'sesi-a'), seededShuffle(items, 'sesi-b'));
  assert.deepEqual([...seededShuffle(items, 'sesi-a')].sort((a, b) => a - b), items);
});

test('materi: guard per role, unggah file, unduh terautorisasi', async () => {
  // Guru MI membuat materi berkas untuk rombelnya (multipart).
  const created = await api(
    '/api/materials',
    formOptions(
      'POST',
      {
        title: 'Modul Fikih Bab Wudhu',
        subjectId: SUBJECT_FK,
        classId: CLASS_MI,
        kind: 'file',
        status: 'published',
      },
      { name: 'modul-wudhu.pdf', type: 'application/pdf', data: PDF },
      cookies.siti,
    ),
  );
  assert.equal(created.res.status, 201, JSON.stringify(created.body));
  state.material = created.body.data;
  assert.equal(state.material.file.originalName, 'modul-wudhu.pdf');
  assert.ok(state.material.file.downloadUrl.startsWith('/api/files/'));

  // Siswa rombelnya + orang tua bisa membaca; siswa unit lain tidak.
  const siswaList = await api('/api/materials', { headers: { Cookie: cookies.siswaMi } });
  assert.ok(siswaList.body.data.some((row) => row.id === state.material.id));
  const ortuList = await api('/api/materials', { headers: { Cookie: cookies.ortu } });
  assert.ok(ortuList.body.data.some((row) => row.id === state.material.id));
  const siswaLain = await api(`/api/materials/${state.material.id}`, {
    headers: { Cookie: cookies.siswaMts },
  });
  assert.equal(siswaLain.res.status, 403);

  // Unduhan: yang berhak dapat isi persis, yang tidak ditolak, tanpa login 401.
  const download = await api(state.material.file.downloadUrl, {
    headers: { Cookie: cookies.siswaMi },
  });
  assert.equal(download.res.status, 200);
  assert.ok(download.buffer.equals(PDF));
  const denied = await api(state.material.file.downloadUrl, {
    headers: { Cookie: cookies.siswaMts },
  });
  assert.equal(denied.res.status, 403);
  const anon = await api(state.material.file.downloadUrl);
  assert.equal(anon.res.status, 401);
  // Folder uploads tidak disajikan statis.
  const staticTry = await api('/uploads/2026/12/apa.pdf', {
    headers: { Cookie: cookies.admin },
  });
  assert.notEqual(staticTry.res.status, 200);

  // Guru unit lain tidak bisa membuat materi MI; kepala read-only; bendahara nol.
  const guruLain = await api(
    '/api/materials',
    jsonOptions('POST', {
      title: 'Selundupan', subjectId: SUBJECT_FK, classId: CLASS_MI,
      kind: 'text', body: 'isi',
    }, cookies.ahmad),
  );
  assert.equal(guruLain.res.status, 403);
  const kepalaBuat = await api(
    '/api/materials',
    jsonOptions('POST', {
      title: 'Kepala', subjectId: SUBJECT_FK, classId: CLASS_MTS,
      kind: 'text', body: 'isi',
    }, cookies.kepala),
  );
  assert.equal(kepalaBuat.res.status, 403);
  const kepalaBaca = await api('/api/materials', { headers: { Cookie: cookies.kepala } });
  assert.equal(kepalaBaca.res.status, 200);
  assert.ok(kepalaBaca.body.data.every((row) => row.unitId === MTS));
  const bendahara = await api('/api/materials', { headers: { Cookie: cookies.bendahara } });
  assert.equal(bendahara.res.status, 403);

  // Draf tidak terlihat siswa; guru lain tidak bisa menghapus materi orang.
  const draft = await api(
    '/api/materials',
    jsonOptions('POST', {
      title: 'Draf Siti', subjectId: SUBJECT_FK, classId: CLASS_MI,
      kind: 'text', body: 'belum terbit', status: 'draft',
    }, cookies.siti),
  );
  assert.equal(draft.res.status, 201);
  const draftSiswa = await api(`/api/materials/${draft.body.data.id}`, {
    headers: { Cookie: cookies.siswaMi },
  });
  assert.equal(draftSiswa.res.status, 403);
  const hapusOrang = await api(`/api/materials/${state.material.id}`, {
    method: 'DELETE',
    headers: { Cookie: cookies.fatimah },
  });
  assert.equal(hapusOrang.res.status, 403);

  // Materi tingkat (grade_level) dan unit dari seed terlihat siswa terkait.
  const mtsList = await api('/api/materials?subjectId=' + SUBJECT_BA, {
    headers: { Cookie: cookies.siswaMts },
  });
  assert.ok(mtsList.body.data.some((row) => row.gradeLevel === 7));
  const maList = await api('/api/materials', { headers: { Cookie: cookies.siswaMa } });
  assert.ok(maList.body.data.some((row) => row.unitId === MA && row.classId === null));
});

test('unggahan: tipe ditolak, magic bytes, ukuran, path traversal, hapus ikut berkas', async () => {
  const exe = await api(
    '/api/files',
    formOptions('POST', {}, { name: 'jahat.exe', type: 'application/octet-stream', data: Buffer.from('MZ') }, cookies.siti),
  );
  assert.equal(exe.res.status, 400);
  const palsu = await api(
    '/api/files',
    formOptions('POST', {}, { name: 'foto.png', type: 'image/png', data: PDF }, cookies.siti),
  );
  assert.equal(palsu.res.status, 400);
  const besar = await api(
    '/api/files',
    formOptions('POST', {}, { name: 'besar.txt', type: 'text/plain', data: Buffer.alloc(70 * 1024, 0x61) }, cookies.siti),
  );
  assert.equal(besar.res.status, 413);

  // Nama berkas traversal dibersihkan; nama simpan acak di dalam dataDir.
  const traversal = await api(
    '/api/files',
    formOptions('POST', {}, { name: '../../evil.pdf', type: 'application/pdf', data: PDF }, cookies.siti),
  );
  assert.equal(traversal.res.status, 201, JSON.stringify(traversal.body));
  assert.equal(traversal.body.data.originalName, 'evil.pdf');
  const row = await db.query('SELECT relative_path FROM files WHERE id = $1', [
    traversal.body.data.id,
  ]);
  assert.ok(row.rows[0].relative_path.startsWith('uploads/'));
  assert.ok(!row.rows[0].relative_path.includes('evil'));
  const absolute = path.join(dataDir, row.rows[0].relative_path);
  assert.ok(fs.existsSync(absolute));

  // Berkas yang masih dirujuk materi tidak bisa dihapus langsung...
  const referenced = await api(`/api/files/${state.material.file.id}`, {
    method: 'DELETE',
    headers: { Cookie: cookies.siti },
  });
  assert.equal(referenced.res.status, 409);
  // ...tetapi menghapus materi ikut menghapus berkasnya dari disk + DB.
  const materialFile = await db.query('SELECT relative_path FROM files WHERE id = $1', [
    state.material.file.id,
  ]);
  const materialAbsolute = path.join(dataDir, materialFile.rows[0].relative_path);
  assert.ok(fs.existsSync(materialAbsolute));
  const deleted = await api(`/api/materials/${state.material.id}`, {
    method: 'DELETE',
    headers: { Cookie: cookies.siti },
  });
  assert.equal(deleted.res.status, 200);
  assert.ok(!fs.existsSync(materialAbsolute));
  const gone = await db.query('SELECT id FROM files WHERE id = $1', [state.material.file.id]);
  assert.equal(gone.rows.length, 0);

  // Unggahan generik lalu ditempel lewat fileId; berkas orang lain ditolak.
  const milikAhmad = await api(
    '/api/assignments',
    jsonOptions('POST', {
      title: 'Tempel berkas orang', subjectId: SUBJECT_MTK, classId: CLASS_MTS,
      dueAt: new Date(Date.now() + 86400000).toISOString(),
      attachmentFileId: traversal.body.data.id,
    }, cookies.ahmad),
  );
  assert.equal(milikAhmad.res.status, 403);
});

test('tugas: buat, kumpul, revisi, nilai individual + massal', async () => {
  const created = await api(
    '/api/assignments',
    formOptions(
      'POST',
      {
        title: 'Latihan Bilangan Bulat',
        instructions: 'Kerjakan dan kumpulkan.',
        subjectId: SUBJECT_MTK,
        classId: CLASS_MTS,
        dueAt: new Date(Date.now() + 2 * 86400000).toISOString(),
        maxScore: 100,
      },
      { name: 'soal-latihan.pdf', type: 'application/pdf', data: PDF },
      cookies.ahmad,
    ),
  );
  assert.equal(created.res.status, 201, JSON.stringify(created.body));
  state.assignment = created.body.data;
  assert.ok(state.assignment.attachment.downloadUrl);

  // Guru lain di luar mapel/rombel tidak bisa membuat tugas rombel ini.
  const guruLain = await api(
    '/api/assignments',
    jsonOptions('POST', {
      title: 'Bukan kelas saya', subjectId: SUBJECT_MTK, classId: CLASS_MTS,
      dueAt: new Date(Date.now() + 86400000).toISOString(),
    }, cookies.siti),
  );
  assert.equal(guruLain.res.status, 403);

  // Siswa mengumpulkan teks, lalu revisi dengan foto.
  const submit1 = await api(
    `/api/assignments/${state.assignment.id}/submissions`,
    jsonOptions('POST', { text: 'Jawaban pertama' }, cookies.siswaMts),
  );
  assert.equal(submit1.res.status, 201, JSON.stringify(submit1.body));
  assert.equal(submit1.body.data.status, 'submitted');
  assert.equal(submit1.body.data.isLate, false);
  const revise = await api(
    `/api/assignments/${state.assignment.id}/submissions`,
    formOptions('POST', { text: 'Jawaban revisi' },
      { name: 'foto-jawaban.png', type: 'image/png', data: PNG }, cookies.siswaMts),
  );
  assert.equal(revise.res.status, 201);
  assert.equal(revise.body.data.id, submit1.body.data.id);
  assert.equal(revise.body.data.text, 'Jawaban revisi');
  assert.ok(revise.body.data.file.downloadUrl);
  state.submission = revise.body.data;

  // Siswa unit lain + orang tua (MTs bukan MI) tidak bisa mengumpulkan.
  const siswaLain = await api(
    `/api/assignments/${state.assignment.id}/submissions`,
    jsonOptions('POST', { text: 'ikut' }, cookies.siswaMi),
  );
  assert.equal(siswaLain.res.status, 403);
  const ortuMts = await api(
    `/api/assignments/${state.assignment.id}/submissions`,
    jsonOptions('POST', { text: 'dibantu', studentId: STUDENT_MTS_1 }, cookies.ortu),
  );
  assert.equal(ortuMts.res.status, 403);

  // Siswa kedua mengumpulkan; daftar guru memuat roster + status.
  const submit2 = await api(
    `/api/assignments/${state.assignment.id}/submissions`,
    jsonOptions('POST', { text: 'Jawaban empat' }, cookies.siswaMts2),
  );
  assert.equal(submit2.res.status, 201);
  const roster = await api(`/api/assignments/${state.assignment.id}/submissions`, {
    headers: { Cookie: cookies.ahmad },
  });
  assert.equal(roster.res.status, 200);
  assert.equal(roster.body.summary.students, 2);
  assert.equal(roster.body.summary.submitted, 2);
  assert.ok(roster.body.data.every((row) => row.status === 'submitted'));

  // Nilai melebihi maksimal ditolak; kepala tidak bisa menilai.
  const terlalu = await api(
    `/api/assignments/${state.assignment.id}/submissions/${state.submission.id}/grade`,
    jsonOptions('PUT', { score: 150 }, cookies.ahmad),
  );
  assert.equal(terlalu.res.status, 400);
  const kepalaNilai = await api(
    `/api/assignments/${state.assignment.id}/submissions/${state.submission.id}/grade`,
    jsonOptions('PUT', { score: 90 }, cookies.kepala),
  );
  assert.equal(kepalaNilai.res.status, 403);

  const graded = await api(
    `/api/assignments/${state.assignment.id}/submissions/${state.submission.id}/grade`,
    jsonOptions('PUT', { score: 88, feedback: 'Bagus, periksa nomor 3.' }, cookies.ahmad),
  );
  assert.equal(graded.res.status, 200);
  assert.equal(graded.body.data.status, 'graded');
  assert.equal(graded.body.data.score, 88);

  const bulk = await api(
    `/api/assignments/${state.assignment.id}/submissions/grade-bulk`,
    jsonOptions('POST', {
      items: [{ submissionId: submit2.body.data.id, score: 75, feedback: 'Cukup.' }],
    }, cookies.ahmad),
  );
  assert.equal(bulk.res.status, 200);
  assert.equal(bulk.body.graded, 1);

  // Siswa + orang tua melihat nilai dan umpan balik.
  const mine = await api(`/api/assignments/${state.assignment.id}`, {
    headers: { Cookie: cookies.siswaMts },
  });
  assert.equal(mine.body.data.myStatus, 'graded');
  assert.equal(mine.body.data.mySubmission.score, 88);
  assert.match(mine.body.data.mySubmission.feedback, /Bagus/);
  const ortuView = await api(`/api/assignments/${state.assignment.id}`, {
    headers: { Cookie: cookies.ortu },
  });
  assert.equal(ortuView.body.data.mySubmission.score, 88);

  // Revisi setelah dinilai (sebelum tenggat) mengosongkan nilai lama.
  const revise2 = await api(
    `/api/assignments/${state.assignment.id}/submissions`,
    jsonOptions('POST', { text: 'Revisi setelah dinilai' }, cookies.siswaMts),
  );
  assert.equal(revise2.body.data.score, null);
  assert.equal(revise2.body.data.status, 'submitted');
});

test('tugas MI: orang tua membantu kumpul, terlambat, allow_late', async () => {
  const past = new Date(Date.now() - 3600000).toISOString();
  const lateTask = await api(
    '/api/assignments',
    jsonOptions('POST', {
      title: 'Tugas MI Lewat Tenggat', subjectId: SUBJECT_FK, classId: CLASS_MI,
      dueAt: past, allowLate: true, maxScore: 10,
    }, cookies.siti),
  );
  assert.equal(lateTask.res.status, 201, JSON.stringify(lateTask.body));

  const helped = await api(
    `/api/assignments/${lateTask.body.data.id}/submissions`,
    formOptions('POST', { studentId: STUDENT_MI_1, text: 'Dibantu ibu' },
      { name: 'foto-tugas.png', type: 'image/png', data: PNG }, cookies.ortu),
  );
  assert.equal(helped.res.status, 201, JSON.stringify(helped.body));
  assert.equal(helped.body.data.submittedByRole, 'guardian');
  assert.equal(helped.body.data.isLate, true);
  assert.equal(helped.body.data.status, 'late');

  // Anak orang lain tidak bisa dikumpulkan atas namanya.
  const bukanAnak = await api(
    `/api/assignments/${lateTask.body.data.id}/submissions`,
    jsonOptions('POST', { studentId: STUDENT_MTS_2, text: 'x' }, cookies.ortu),
  );
  assert.equal(bukanAnak.res.status, 403);

  // allow_late=false: lewat tenggat ditolak jelas.
  const strictTask = await api(
    '/api/assignments',
    jsonOptions('POST', {
      title: 'Tugas MI Ketat', subjectId: SUBJECT_FK, classId: CLASS_MI,
      dueAt: past, allowLate: false,
    }, cookies.siti),
  );
  const rejected = await api(
    `/api/assignments/${strictTask.body.data.id}/submissions`,
    jsonOptions('POST', { text: 'terlambat' }, cookies.siswaMi),
  );
  assert.equal(rejected.res.status, 409);
});

test('bank soal: guard, semua tipe, validasi kunci, teks Arab utuh', async () => {
  const bank = await api(
    '/api/question-banks',
    jsonOptions('POST', {
      name: 'Bank MTK Uji', subjectId: SUBJECT_MTK, level: 'MTs',
      unitId: MTS, visibility: 'unit',
    }, cookies.ahmad),
  );
  assert.equal(bank.res.status, 201, JSON.stringify(bank.body));
  state.bank = bank.body.data;

  // Guru seunit boleh membaca bank bersama, tidak boleh mengisi soal orang.
  const fatimahBaca = await api(`/api/question-banks/${state.bank.id}`, {
    headers: { Cookie: cookies.fatimah },
  });
  assert.equal(fatimahBaca.res.status, 200);
  const fatimahIsi = await api(
    `/api/question-banks/${state.bank.id}/questions`,
    jsonOptions('POST', {
      type: 'essay', stem: 'Soal selundupan',
    }, cookies.fatimah),
  );
  assert.equal(fatimahIsi.res.status, 403);
  // Guru unit lain dan siswa tidak bisa membaca bank.
  const sitiBaca = await api(`/api/question-banks/${state.bank.id}`, {
    headers: { Cookie: cookies.siti },
  });
  assert.equal(sitiBaca.res.status, 403);
  const siswaBaca = await api('/api/question-banks', {
    headers: { Cookie: cookies.siswaMts },
  });
  assert.equal(siswaBaca.res.status, 403);

  const arabicStem = 'مَا هُوَ أَوَّلُ أَرْكَانِ الْإِسْلَامِ؟';
  const questions = [
    {
      type: 'multiple_choice', stem: arabicStem, points: 1, difficulty: 'mudah',
      options: [
        { id: 'A', text: 'الشَّهَادَةُ' }, { id: 'B', text: 'الصَّلَاةُ' },
        { id: 'C', text: 'الزَّكَاةُ' }, { id: 'D', text: 'الصَّوْمُ' },
      ],
      correctAnswer: { optionId: 'A' }, explanation: 'Syahadat pertama.',
    },
    {
      type: 'multiple_response', stem: 'Rukun wudhu adalah …', points: 2,
      options: [
        { id: 'A', text: 'Membasuh wajah' }, { id: 'B', text: 'Membasuh telinga' },
        { id: 'C', text: 'Membasuh tangan' }, { id: 'D', text: 'Berkumur' },
      ],
      correctAnswer: { optionIds: ['A', 'C'] },
    },
    {
      type: 'true_false', stem: 'Puasa Ramadhan wajib bagi yang mampu.', points: 1,
      correctAnswer: { value: true },
    },
    {
      type: 'matching', stem: 'Jodohkan istilah.', points: 3,
      options: {
        left: [
          { id: 'L1', text: 'Shalat' }, { id: 'L2', text: 'Zakat' }, { id: 'L3', text: 'Haji' },
        ],
        right: [
          { id: 'R3', text: 'Ke Baitullah' }, { id: 'R2', text: 'Sebagian harta' },
          { id: 'R1', text: 'Lima waktu' },
        ],
      },
      correctAnswer: { pairs: { L1: 'R1', L2: 'R2', L3: 'R3' } },
    },
    {
      type: 'short_answer', stem: 'Shalat wajib ada … waktu.', points: 1,
      correctAnswer: { answers: ['lima', '5'] },
    },
    {
      type: 'essay', stem: 'Jelaskan hikmah puasa.', points: 5,
    },
  ];
  state.questions = [];
  for (const question of questions) {
    const created = await api(
      `/api/question-banks/${state.bank.id}/questions`,
      jsonOptions('POST', question, cookies.ahmad),
    );
    assert.equal(created.res.status, 201, JSON.stringify(created.body));
    state.questions.push(created.body.data);
  }
  assert.equal(state.questions[0].stem, arabicStem);

  // Kunci tidak valid ditolak per tipe.
  for (const invalid of [
    { type: 'multiple_choice', stem: 'x', options: [{ id: 'A', text: 'a' }, { id: 'B', text: 'b' }], correctAnswer: { optionId: 'Z' } },
    { type: 'multiple_response', stem: 'x', options: [{ id: 'A', text: 'a' }, { id: 'B', text: 'b' }], correctAnswer: { optionIds: [] } },
    { type: 'true_false', stem: 'x', correctAnswer: { value: 'benar' } },
    { type: 'short_answer', stem: 'x', correctAnswer: { answers: [] } },
    { type: 'matching', stem: 'x', options: { left: [{ id: 'L1', text: 'a' }, { id: 'L2', text: 'b' }], right: [{ id: 'R1', text: 'c' }, { id: 'R2', text: 'd' }] }, correctAnswer: { pairs: { L1: 'R1', L2: 'R1' } } },
  ]) {
    const rejected = await api(
      `/api/question-banks/${state.bank.id}/questions`,
      jsonOptions('POST', invalid, cookies.ahmad),
    );
    assert.equal(rejected.res.status, 400, JSON.stringify(invalid));
  }
});

test('impor soal Excel/CSV: template, pratinjau gagal, konfirmasi, ekspor', async () => {
  const templateCsv = await api('/api/question-banks/import-template?format=csv', {
    headers: { Cookie: cookies.ahmad },
  });
  assert.equal(templateCsv.res.status, 200);
  assert.match(templateCsv.text, /tipe,soal,opsi/);
  const templateXlsx = await api('/api/question-banks/import-template?format=xlsx', {
    headers: { Cookie: cookies.ahmad },
  });
  assert.equal(templateXlsx.buffer.subarray(0, 2).toString(), 'PK');

  const csv = [
    'tipe,soal,opsi,jawaban_benar,pembahasan,tingkat_kesulitan,poin',
    'pilihan_ganda,"2 + 2 = …","3|4|5",B,,mudah,1',
    'isian_singkat,"Ibu kota Indonesia adalah …",,Jakarta,,mudah,1',
    'tipe_aneh,Soal rusak,,, ,mudah,1',
    'pilihan_ganda,Kunci rusak,"a|b",Z,,mudah,1',
  ].join('\n');
  const preview = await api(
    `/api/question-banks/${state.bank.id}/import/preview?format=csv&filename=soal.csv`,
    {
      method: 'POST',
      headers: { Cookie: cookies.ahmad, 'Content-Type': 'text/csv' },
      body: csv,
    },
  );
  assert.equal(preview.res.status, 200, JSON.stringify(preview.body));
  assert.deepEqual(preview.body.summary, { total: 4, valid: 2, invalid: 2 });
  assert.ok(preview.body.rows[2].errors.length > 0);

  const confirm = await api(
    `/api/question-banks/${state.bank.id}/import/confirm?format=csv&filename=soal.csv`,
    {
      method: 'POST',
      headers: { Cookie: cookies.ahmad, 'Content-Type': 'text/csv' },
      body: csv,
    },
  );
  assert.equal(confirm.body.imported, 2);
  assert.equal(confirm.body.skipped, 2);

  const exportCsv = await api(`/api/question-banks/${state.bank.id}/export?format=csv`, {
    headers: { Cookie: cookies.ahmad },
  });
  assert.equal(exportCsv.res.status, 200);
  assert.match(exportCsv.text, /2 \+ 2/);
  const exportXlsx = await api(`/api/question-banks/${state.bank.id}/export?format=xlsx`, {
    headers: { Cookie: cookies.ahmad },
  });
  assert.equal(exportXlsx.buffer.subarray(0, 2).toString(), 'PK');

  // Ekspor Excel bisa diimpor kembali ke bank baru (pratinjau semua valid).
  const bankBaru = await api(
    '/api/question-banks',
    jsonOptions('POST', {
      name: 'Bank Hasil Impor', subjectId: SUBJECT_MTK, level: 'MTs',
      unitId: MTS, visibility: 'private',
    }, cookies.ahmad),
  );
  const reimport = await api(
    `/api/question-banks/${bankBaru.body.data.id}/import/preview?format=xlsx&filename=bank.xlsx`,
    {
      method: 'POST',
      headers: {
        Cookie: cookies.ahmad,
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      },
      body: exportXlsx.buffer,
    },
  );
  assert.equal(reimport.res.status, 200, JSON.stringify(reimport.body));
  assert.equal(reimport.body.summary.invalid, 0, JSON.stringify(reimport.body.rows));
  assert.ok(reimport.body.summary.valid >= 8);
});

test('CBT: susun manual+acak, snapshot terkunci, token dan jendela waktu', async () => {
  const manualIds = state.questions.map((question) => question.id);
  const created = await api(
    '/api/exams',
    jsonOptions('POST', {
      title: 'Ujian Fikih Uji',
      subjectId: SUBJECT_MTK,
      classIds: [CLASS_MTS],
      ...windowAroundNow(),
      durationMinutes: 60,
      shuffleQuestions: true,
      shuffleOptions: true,
      showResult: 'immediate',
      questionIds: manualIds,
    }, cookies.ahmad),
  );
  assert.equal(created.res.status, 201, JSON.stringify(created.body));
  state.exam = created.body.data;
  assert.equal(state.exam.status, 'draft');
  assert.equal(state.exam.questionCount, 6);
  assert.equal(state.exam.token, null);

  // Draf belum bisa dimasuki; soal yang dipakai terkunci, duplikat bebas edit.
  const enterDraft = await api(
    `/api/exams/${state.exam.id}/enter`,
    jsonOptions('POST', { token: 'ABC123' }, cookies.siswaMts),
  );
  assert.equal(enterDraft.res.status, 409);
  const editLocked = await api(
    `/api/questions/${manualIds[0]}`,
    jsonOptions('PUT', { stem: 'Diubah setelah dipakai' }, cookies.ahmad),
  );
  assert.equal(editLocked.res.status, 409);
  assert.match(editLocked.body.error.message, /terkunci/);
  const duplicate = await api(
    `/api/questions/${manualIds[0]}/duplicate`,
    jsonOptions('POST', {}, cookies.ahmad),
  );
  assert.equal(duplicate.res.status, 201);
  const editDuplicate = await api(
    `/api/questions/${duplicate.body.data.id}`,
    jsonOptions('PUT', { stem: 'Versi baru bebas edit' }, cookies.ahmad),
  );
  assert.equal(editDuplicate.res.status, 200);

  const published = await api(`/api/exams/${state.exam.id}/publish`, {
    method: 'POST',
    headers: { Cookie: cookies.ahmad },
  });
  assert.equal(published.res.status, 200, JSON.stringify(published.body));
  state.exam = published.body.data;
  assert.ok(state.exam.token);

  const changePublished = await api(`/api/exams/${state.exam.id}`, jsonOptions('PUT', {
    subjectId: SUBJECT_MTK, title: state.exam.title,
    startsAt: state.exam.startsAt, endsAt: state.exam.endsAt,
    durationMinutes: state.exam.durationMinutes,
    shuffleQuestions: false, shuffleOptions: true, showResult: 'never',
  }, cookies.ahmad));
  assert.equal(changePublished.res.status, 409);
  assert.match(changePublished.body.error.message, /sudah diterbitkan/);

  // Daftar ujian siswa tidak membocorkan token.
  const siswaList = await api('/api/exams', { headers: { Cookie: cookies.siswaMts } });
  const listed = siswaList.body.data.find((row) => row.id === state.exam.id);
  assert.ok(listed);
  assert.equal(listed.token, undefined);

  const wrongToken = await api(
    `/api/exams/${state.exam.id}/enter`,
    jsonOptions('POST', { token: 'SALAH1' }, cookies.siswaMts),
  );
  assert.equal(wrongToken.res.status, 403);

  // Token bisa diganti guru; token lama langsung tidak berlaku.
  const oldToken = state.exam.token;
  const regenerated = await api(`/api/exams/${state.exam.id}/token`, {
    method: 'POST',
    headers: { Cookie: cookies.ahmad },
  });
  assert.equal(regenerated.res.status, 200);
  assert.notEqual(regenerated.body.data.token, oldToken);
  state.exam = regenerated.body.data;
  const enterOldToken = await api(
    `/api/exams/${state.exam.id}/enter`,
    jsonOptions('POST', { token: oldToken }, cookies.siswaMts),
  );
  assert.equal(enterOldToken.res.status, 403);
  const siswaLain = await api(
    `/api/exams/${state.exam.id}/enter`,
    jsonOptions('POST', { token: state.exam.token }, cookies.siswaMi),
  );
  assert.equal(siswaLain.res.status, 403);

  // Ujian di luar jendela (belum mulai) ditolak walau token benar.
  const future = await api(
    '/api/exams',
    jsonOptions('POST', {
      title: 'Ujian Besok', subjectId: SUBJECT_MTK, classIds: [CLASS_MTS],
      startsAt: new Date(Date.now() + 86400000).toISOString(),
      endsAt: new Date(Date.now() + 2 * 86400000).toISOString(),
      durationMinutes: 30, questionIds: [duplicate.body.data.id],
    }, cookies.ahmad),
  );
  const futurePublished = await api(`/api/exams/${future.body.data.id}/publish`, {
    method: 'POST',
    headers: { Cookie: cookies.ahmad },
  });
  const enterFuture = await api(
    `/api/exams/${future.body.data.id}/enter`,
    jsonOptions('POST', { token: futurePublished.body.data.token }, cookies.siswaMts),
  );
  assert.equal(enterFuture.res.status, 409);

  // Pilihan acak N dari bank bekerja dan kekurangan soal ditolak jelas.
  const randomExam = await api(
    '/api/exams',
    jsonOptions('POST', {
      title: 'Ujian Acak Uji', subjectId: SUBJECT_MTK, classIds: [CLASS_MTS],
      ...windowAroundNow(), durationMinutes: 30,
      random: { bankId: state.bank.id, count: 3, type: 'multiple_choice' },
    }, cookies.ahmad),
  );
  // Hanya 2 PG di bank (1 manual + 1 impor) + duplikat = 3 tersedia.
  assert.equal(randomExam.res.status, 201, JSON.stringify(randomExam.body));
  assert.equal(randomExam.body.data.questionCount, 3);
  const randomTooMany = await api(
    '/api/exams',
    jsonOptions('POST', {
      title: 'Ujian Acak Berlebih', subjectId: SUBJECT_MTK, classIds: [CLASS_MTS],
      ...windowAroundNow(), durationMinutes: 30,
      random: { bankId: state.bank.id, count: 99 },
    }, cookies.ahmad),
  );
  assert.equal(randomTooMany.res.status, 400);
});

test('CBT: kerjakan, autosave, lanjut sesi, koreksi semua tipe, essay manual', async () => {
  const entered = await api(
    `/api/exams/${state.exam.id}/enter`,
    jsonOptions('POST', { token: state.exam.token.toLowerCase() }, cookies.siswaMts),
  );
  assert.equal(entered.res.status, 200, JSON.stringify(entered.body));
  state.session = entered.body.session;
  const questions = entered.body.questions;
  assert.equal(questions.length, 6);
  // Kunci dan pembahasan tidak terkirim ke siswa.
  const serialized = JSON.stringify(entered.body);
  assert.ok(!serialized.includes('correctAnswer'));
  assert.ok(!serialized.includes('Syahadat pertama'));

  // Urutan acak adalah permutasi dan sama saat lanjut sesi (refresh).
  const resumed = await api(`/api/exams/${state.exam.id}/my-session`, {
    headers: { Cookie: cookies.siswaMts },
  });
  assert.deepEqual(
    resumed.body.questions.map((q) => q.id),
    questions.map((q) => q.id),
  );
  assert.deepEqual(
    resumed.body.questions.map((q) => JSON.stringify(q.options)),
    questions.map((q) => JSON.stringify(q.options)),
  );

  const byType = Object.fromEntries(questions.map((q) => [q.type, q]));
  const answers = {
    multiple_choice: { optionId: 'A' }, // benar penuh: 1
    multiple_response: { optionIds: ['A'] }, // parsial (1-0)/2 x 2 = 1
    true_false: { value: true }, // 1
    matching: { pairs: { L1: 'R1', L2: 'R2', L3: 'R2' } }, // 2/3 x 3 = 2
    short_answer: { text: '  LIMA!! ' }, // normalisasi: 1
    essay: { text: 'Puasa melatih kesabaran dan empati.' }, // manual
  };
  for (const [type, answer] of Object.entries(answers)) {
    const saved = await api(
      `/api/exam-sessions/${state.session.id}/answers/${byType[type].id}`,
      jsonOptions('PUT', { answer }, cookies.siswaMts),
    );
    assert.equal(saved.res.status, 200, `${type}: ${JSON.stringify(saved.body)}`);
  }
  // Autosave sesi orang lain ditolak.
  const autosaveOrang = await api(
    `/api/exam-sessions/${state.session.id}/answers/${byType.essay.id}`,
    jsonOptions('PUT', { answer: { text: 'curang' } }, cookies.siswaMts2),
  );
  assert.equal(autosaveOrang.res.status, 403);

  // Kejadian keluar tab dicatat.
  const event = await api(
    `/api/exam-sessions/${state.session.id}/events`,
    jsonOptions('POST', { kind: 'visibility_hidden' }, cookies.siswaMts),
  );
  assert.equal(event.res.status, 200);

  const submitted = await api(`/api/exam-sessions/${state.session.id}/submit`, {
    method: 'POST',
    headers: { Cookie: cookies.siswaMts },
  });
  assert.equal(submitted.res.status, 200, JSON.stringify(submitted.body));
  assert.equal(submitted.body.resultVisible, true);
  assert.equal(submitted.body.needsManualGrading, true);
  // Objektif: 1+1+1+2+1 = 6 dari 13 sebelum essay dinilai.
  assert.equal(submitted.body.scorePoints, 6);
  assert.equal(submitted.body.maxPoints, 13);
  const resultByType = Object.fromEntries(
    submitted.body.questions.map((q) => [q.type, q]),
  );
  assert.equal(resultByType.multiple_response.score, 1);
  assert.equal(resultByType.matching.score, 2);
  assert.equal(resultByType.short_answer.isCorrect, true);
  assert.ok(resultByType.multiple_choice.correctAnswer);

  // Masuk lagi setelah kumpul ditolak.
  const reenter = await api(
    `/api/exams/${state.exam.id}/enter`,
    jsonOptions('POST', { token: state.exam.token }, cookies.siswaMts),
  );
  assert.equal(reenter.res.status, 409);

  // Rekap guru, analisis butir, kejadian, ekspor.
  const results = await api(`/api/exams/${state.exam.id}/results`, {
    headers: { Cookie: cookies.ahmad },
  });
  assert.equal(results.res.status, 200);
  const mine = results.body.data.find((row) => row.studentId === STUDENT_MTS_1);
  assert.equal(mine.status, 'submitted');
  assert.equal(mine.suspiciousEventCount, 1);
  assert.equal(mine.needsManualGrading, true);
  const kepalaResults = await api(`/api/exams/${state.exam.id}/results`, {
    headers: { Cookie: cookies.kepala },
  });
  assert.equal(kepalaResults.res.status, 200);
  const bendaharaResults = await api(`/api/exams/${state.exam.id}/results`, {
    headers: { Cookie: cookies.bendahara },
  });
  assert.equal(bendaharaResults.res.status, 403);

  const analysis = await api(`/api/exams/${state.exam.id}/analysis`, {
    headers: { Cookie: cookies.ahmad },
  });
  assert.equal(analysis.body.data.length, 6);
  const mcAnalysis = analysis.body.data.find((row) => row.type === 'multiple_choice');
  assert.equal(mcAnalysis.percentCorrect, 100);
  const mrAnalysis = analysis.body.data.find((row) => row.type === 'multiple_response');
  assert.equal(mrAnalysis.percentCorrect, 0); // parsial, bukan benar penuh
  assert.equal(mrAnalysis.averageScore, 1);

  const events = await api(`/api/exams/${state.exam.id}/events`, {
    headers: { Cookie: cookies.ahmad },
  });
  assert.equal(events.body.data.length, 1);
  assert.equal(events.body.data[0].kind, 'visibility_hidden');

  // Nilai essay: total menjadi 10/13 = 76,92.
  const essayQuestion = byType.essay;
  const graded = await api(
    `/api/exam-sessions/${state.session.id}/answers/${essayQuestion.id}/grade`,
    jsonOptions('PUT', { score: 4, feedback: 'Argumentasi baik.' }, cookies.ahmad),
  );
  assert.equal(graded.res.status, 200, JSON.stringify(graded.body));
  assert.equal(graded.body.data.scorePoints, 10);
  assert.equal(graded.body.data.scorePercent, 76.92);
  assert.equal(graded.body.data.needsManualGrading, false);

  const exportCsv = await api(`/api/exams/${state.exam.id}/export?format=csv`, {
    headers: { Cookie: cookies.ahmad },
  });
  assert.match(exportCsv.text, /76\.92/);
  const exportXlsx = await api(`/api/exams/${state.exam.id}/export?format=xlsx`, {
    headers: { Cookie: cookies.ahmad },
  });
  assert.equal(exportXlsx.buffer.subarray(0, 2).toString(), 'PK');
});

test('CBT: kebijakan hasil after_close dan never ditegakkan', async () => {
  async function smallExam(showResult) {
    const created = await api(
      '/api/exams',
      jsonOptions('POST', {
        title: `Ujian ${showResult}`, subjectId: SUBJECT_MTK, classIds: [CLASS_MTS],
        ...windowAroundNow(), durationMinutes: 30, showResult,
        questionIds: [state.questions[2].id],
      }, cookies.ahmad),
    );
    const published = await api(`/api/exams/${created.body.data.id}/publish`, {
      method: 'POST',
      headers: { Cookie: cookies.ahmad },
    });
    return published.body.data;
  }

  const afterClose = await smallExam('after_close');
  const entered = await api(
    `/api/exams/${afterClose.id}/enter`,
    jsonOptions('POST', { token: afterClose.token }, cookies.siswaMts2),
  );
  const questionId = entered.body.questions[0].id;
  await api(
    `/api/exam-sessions/${entered.body.session.id}/answers/${questionId}`,
    jsonOptions('PUT', { answer: { value: true } }, cookies.siswaMts2),
  );
  const submitted = await api(`/api/exam-sessions/${entered.body.session.id}/submit`, {
    method: 'POST',
    headers: { Cookie: cookies.siswaMts2 },
  });
  assert.equal(submitted.body.resultVisible, false);
  assert.equal(submitted.body.scorePercent, undefined);
  assert.ok(!JSON.stringify(submitted.body).includes('correctAnswer'));

  await api(`/api/exams/${afterClose.id}/close`, {
    method: 'POST',
    headers: { Cookie: cookies.ahmad },
  });
  const after = await api(`/api/exams/${afterClose.id}/my-result`, {
    headers: { Cookie: cookies.siswaMts2 },
  });
  assert.equal(after.body.resultVisible, true);
  assert.equal(after.body.scorePercent, 100);

  const never = await smallExam('never');
  const enteredNever = await api(
    `/api/exams/${never.id}/enter`,
    jsonOptions('POST', { token: never.token }, cookies.siswaMts2),
  );
  await api(
    `/api/exam-sessions/${enteredNever.body.session.id}/answers/${enteredNever.body.questions[0].id}`,
    jsonOptions('PUT', { answer: { value: false } }, cookies.siswaMts2),
  );
  await api(`/api/exam-sessions/${enteredNever.body.session.id}/submit`, {
    method: 'POST',
    headers: { Cookie: cookies.siswaMts2 },
  });
  await api(`/api/exams/${never.id}/close`, {
    method: 'POST',
    headers: { Cookie: cookies.ahmad },
  });
  const neverResult = await api(`/api/exams/${never.id}/my-result`, {
    headers: { Cookie: cookies.siswaMts2 },
  });
  assert.equal(neverResult.body.resultVisible, false);
  assert.equal(neverResult.body.scorePercent, undefined);
  // Orang tua tetap bisa melihat status anaknya tanpa nilai bocor.
  const ortuResult = await api(`/api/exams/${never.id}/my-result?studentId=${STUDENT_MTS_1}`, {
    headers: { Cookie: cookies.ortu },
  });
  assert.equal(ortuResult.res.status, 200);
});

test('CBT: waktu habis menutup sesi di server, jawaban tersimpan dinilai', async () => {
  const created = await api(
    '/api/exams',
    jsonOptions('POST', {
      title: 'Ujian Singkat', subjectId: SUBJECT_MTK, classIds: [CLASS_MTS],
      ...windowAroundNow(), durationMinutes: 1, showResult: 'immediate',
      questionIds: [state.questions[2].id],
    }, cookies.ahmad),
  );
  const published = await api(`/api/exams/${created.body.data.id}/publish`, {
    method: 'POST',
    headers: { Cookie: cookies.ahmad },
  });
  const entered = await api(
    `/api/exams/${created.body.data.id}/enter`,
    jsonOptions('POST', { token: published.body.data.token }, cookies.siswaMts2),
  );
  assert.equal(entered.res.status, 200);
  const sessionId = entered.body.session.id;
  const questionId = entered.body.questions[0].id;
  const saved = await api(
    `/api/exam-sessions/${sessionId}/answers/${questionId}`,
    jsonOptions('PUT', { answer: { value: true } }, cookies.siswaMts2),
  );
  assert.equal(saved.res.status, 200);

  // Majukan jam server secara paksa: deadline lewat.
  await db.query(
    `UPDATE exam_sessions SET deadline_at = now() - interval '1 minute' WHERE id = $1`,
    [sessionId],
  );
  const lateSave = await api(
    `/api/exam-sessions/${sessionId}/answers/${questionId}`,
    jsonOptions('PUT', { answer: { value: false } }, cookies.siswaMts2),
  );
  assert.equal(lateSave.res.status, 409);
  assert.equal(lateSave.body.error.code, 'time_expired');

  const result = await api(`/api/exams/${created.body.data.id}/my-result`, {
    headers: { Cookie: cookies.siswaMts2 },
  });
  assert.equal(result.body.session.status, 'expired');
  assert.equal(result.body.scorePercent, 100); // jawaban tersimpan tetap dinilai
});

test('gambar soal: unduhan mengikuti hak bank dan ujian', async () => {
  const created = await api(
    `/api/question-banks/${state.bank.id}/questions`,
    formOptions(
      'POST',
      {
        type: 'multiple_choice',
        stem: 'Perhatikan gambar berikut.',
        options: [
          { id: 'A', text: 'Satu' },
          { id: 'B', text: 'Dua' },
        ],
        correctAnswer: { optionId: 'A' },
      },
      { name: 'gambar-soal.png', type: 'image/png', data: PNG },
      cookies.ahmad,
    ),
  );
  assert.equal(created.res.status, 201, JSON.stringify(created.body));
  const imageUrl = created.body.data.image.downloadUrl;
  assert.ok(imageUrl);

  // Siswa tidak bisa mengunduh gambar bank soal sebelum ujian diterbitkan.
  const siswaBank = await api(imageUrl, { headers: { Cookie: cookies.siswaMts } });
  assert.equal(siswaBank.res.status, 403);
  const guruBank = await api(imageUrl, { headers: { Cookie: cookies.ahmad } });
  assert.equal(guruBank.res.status, 200);

  const exam = await api(
    '/api/exams',
    jsonOptions('POST', {
      title: 'Ujian Bergambar', subjectId: SUBJECT_MTK, classIds: [CLASS_MTS],
      ...windowAroundNow(), durationMinutes: 30,
      questionIds: [created.body.data.id],
    }, cookies.ahmad),
  );
  const siswaDraft = await api(imageUrl, { headers: { Cookie: cookies.siswaMts } });
  assert.equal(siswaDraft.res.status, 403);
  await api(`/api/exams/${exam.body.data.id}/publish`, {
    method: 'POST',
    headers: { Cookie: cookies.ahmad },
  });
  const siswaUjian = await api(imageUrl, { headers: { Cookie: cookies.siswaMts } });
  assert.equal(siswaUjian.res.status, 200);
  assert.ok(siswaUjian.buffer.equals(PNG));
  const siswaLain = await api(imageUrl, { headers: { Cookie: cookies.siswaMi } });
  assert.equal(siswaLain.res.status, 403);
});
