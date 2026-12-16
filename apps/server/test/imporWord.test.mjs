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
const { zipStore, parseWordQuestions } = require('../dist/docx');

const serverDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const INSTITUTION = '10000000-0000-4000-8000-000000000001';
const MTS = '20000000-0000-4000-8000-000000000002';
const CLASS_MTS = '70000000-0000-4000-8000-000000000002';
const TEACHER_AHMAD = '60000000-0000-4000-8000-000000000002';
const TEACHER_FATIMAH = '60000000-0000-4000-8000-000000000003';
const SUBJECT_MTK = '50000000-0000-4000-8000-000000000007';
const STUDENT_MTS_1 = '80000000-0000-4000-8000-000000000003';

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

async function login(username, password) {
  const { res, body } = await api('/api/auth/login', jsonOptions('POST', { username, password }));
  assert.equal(res.status, 200, `login ${username}: ${JSON.stringify(body)}`);
  return (res.headers.get('set-cookie') ?? '').split(';')[0];
}

/* ---------- Pembuat .docx uji programatis ---------- */

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==',
  'base64',
);

function esc(value) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function para(text, { bold = false, image = false, autoNumber = false } = {}) {
  const pPr = autoNumber
    ? '<w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr>'
    : '';
  const drawing = image
    ? '<w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">' +
      '<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">' +
      '<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">' +
      '<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">' +
      '<pic:blipFill><a:blip r:embed="rId5"/></pic:blipFill></pic:pic>' +
      '</a:graphicData></a:graphic></wp:inline></w:drawing></w:r>'
    : '';
  return (
    `<w:p>${pPr}<w:r>${bold ? '<w:rPr><w:b/></w:rPr>' : ''}` +
    `<w:t xml:space="preserve">${esc(text)}</w:t></w:r>${drawing}</w:p>`
  );
}

function makeDocx(bodyXml, { withImage = false } = {}) {
  const documentXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ' +
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
    'xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math">' +
    `<w:body>${bodyXml}</w:body></w:document>`;
  const files = [
    {
      name: '[Content_Types].xml',
      data: Buffer.from(
        '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
          '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
          '<Default Extension="xml" ContentType="application/xml"/>' +
          '<Default Extension="png" ContentType="image/png"/>' +
          '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
      ),
    },
    {
      name: '_rels/.rels',
      data: Buffer.from(
        '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
          '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
      ),
    },
    { name: 'word/document.xml', data: Buffer.from(documentXml) },
    {
      name: 'word/_rels/document.xml.rels',
      data: Buffer.from(
        '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
          '<Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/gambar1.png"/></Relationships>',
      ),
    },
  ];
  if (withImage) files.push({ name: 'word/media/gambar1.png', data: PNG });
  return zipStore(files);
}

before(async () => {
  const pglite = new PGlite();
  const migrationFiles = fs
    .readdirSync(path.join(serverDir, 'migrations'))
    .filter((name) => /^\d+_.+\.sql$/.test(name))
    .sort();
  assert.ok(migrationFiles.includes('0008_topik_soal.sql'));
  for (const file of migrationFiles) {
    await pglite.exec(fs.readFileSync(path.join(serverDir, 'migrations', file), 'utf8'));
  }
  // Migrasi topik idempoten.
  await pglite.exec(
    fs.readFileSync(path.join(serverDir, 'migrations', '0008_topik_soal.sql'), 'utf8'),
  );
  await pglite.exec(fs.readFileSync(path.join(serverDir, 'seed.sql'), 'utf8'));
  db = pgliteAdapter(pglite);

  const hash = await hashPassword('kata-sandi-uji-123');
  await db.query(
    `INSERT INTO users (id, institution_id, unit_id, username, password_hash, display_name, role) VALUES
     ('40000000-0000-4000-8000-000000000022', $1, NULL, 'guru.ahmad', $3, 'Ahmad Contoh', 'teacher'),
     ('40000000-0000-4000-8000-000000000024', $1, NULL, 'guru.fatimah', $3, 'Fatimah Contoh', 'teacher'),
     ('40000000-0000-4000-8000-000000000026', $1, $2, 'siswa.tiga', $3, 'Siswa Contoh Tiga', 'student')`,
    [INSTITUTION, MTS, hash],
  );
  await db.query(
    `UPDATE teachers SET user_id = '40000000-0000-4000-8000-000000000022' WHERE id = $1`,
    [TEACHER_AHMAD],
  );
  await db.query(
    `UPDATE teachers SET user_id = '40000000-0000-4000-8000-000000000024' WHERE id = $1`,
    [TEACHER_FATIMAH],
  );
  await db.query(
    `UPDATE students SET user_id = '40000000-0000-4000-8000-000000000026' WHERE id = $1`,
    [STUDENT_MTS_1],
  );

  const webDist = fs.mkdtempSync(path.join(os.tmpdir(), 'lms-madrasah-web-'));
  fs.writeFileSync(path.join(webDist, 'index.html'), '<h1>LMS Madrasah</h1>');
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lms-madrasah-data-'));
  server = createApp(
    {
      host: '127.0.0.1',
      port: 0,
      databaseUrl: null,
      webDist,
      sessionTtlDays: 7,
      cookieSecure: false,
      dataDir,
      maxUploadBytes: 1024 * 1024,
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
  cookies.ahmad = await login('guru.ahmad', 'kata-sandi-uji-123');
  cookies.fatimah = await login('guru.fatimah', 'kata-sandi-uji-123');
  cookies.siswa = await login('siswa.tiga', 'kata-sandi-uji-123');

  const bank = await api(
    '/api/question-banks',
    jsonOptions('POST', {
      name: 'Bank Word Uji', subjectId: SUBJECT_MTK, level: 'MTs',
      unitId: MTS, visibility: 'unit',
    }, cookies.ahmad),
  );
  assert.equal(bank.res.status, 201, JSON.stringify(bank.body));
  state.bank = bank.body.data;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
});

test('templat Word bisa diunduh dan diimpor kembali semua siap', async () => {
  const template = await api('/api/question-banks/import-template?format=docx', {
    headers: { Cookie: cookies.ahmad },
  });
  assert.equal(template.res.status, 200);
  assert.equal(template.buffer.subarray(0, 2).toString(), 'PK');
  assert.match(
    template.res.headers.get('content-disposition') ?? '',
    /template-impor-soal-word\.docx/,
  );

  const preview = await api(
    `/api/question-banks/${state.bank.id}/import-word/preview?filename=template.docx`,
    {
      method: 'POST',
      headers: { Cookie: cookies.ahmad, 'Content-Type': 'application/octet-stream' },
      body: template.buffer,
    },
  );
  assert.equal(preview.res.status, 200, JSON.stringify(preview.body));
  assert.deepEqual(preview.body.summary, {
    total: 10, siap: 10, perluDicek: 0, gagal: 0, duplikat: 0,
  });
  const types = preview.body.rows.map((row) => row.question.type);
  for (const type of [
    'multiple_choice', 'multiple_response', 'true_false',
    'matching', 'short_answer', 'essay',
  ]) {
    assert.ok(types.includes(type), `tipe ${type} ada di templat`);
  }
  // Bacaan menempel ke nomor 1-2, gambar soal nomor 10 tersimpan.
  assert.match(preview.body.rows[0].question.stem, /^Bacaan:/);
  assert.match(preview.body.rows[1].question.stem, /^Bacaan:/);
  assert.ok(preview.body.rows[9].question.imageFileId);
  assert.equal(preview.body.rows[8].question.topic, 'Bilangan berpangkat');

  const confirm = await api(
    `/api/question-banks/${state.bank.id}/import-word/confirm`,
    jsonOptions('POST', {
      filename: 'template.docx',
      rows: preview.body.rows.map((row) => ({
        number: row.number, include: true, question: row.question,
      })),
    }, cookies.ahmad),
  );
  assert.equal(confirm.res.status, 200, JSON.stringify(confirm.body));
  assert.equal(confirm.body.imported, 10);
  assert.equal(confirm.body.skipped, 0);
});

test('impor Word semua tipe, gambar pilihan, OMML, rusak, duplikat, perbaiki kunci', async () => {
  const omml =
    '<w:p><w:r><w:t xml:space="preserve">9. Nilai </w:t></w:r>' +
    '<m:oMath><m:f><m:num><m:r><m:t>1</m:t></m:r></m:num>' +
    '<m:den><m:r><m:t>2</m:t></m:r></m:den></m:f>' +
    '<m:r><m:t>+</m:t></m:r>' +
    '<m:sSup><m:e><m:r><m:t>x</m:t></m:r></m:e><m:sup><m:r><m:t>2</m:t></m:r></m:sup></m:sSup>' +
    '</m:oMath><w:r><w:t xml:space="preserve"> adalah …</w:t></w:r></w:p>';
  const matchingTable =
    '<w:tbl>' +
    '<w:tr><w:tc>' + para('Shalat') + '</w:tc><w:tc>' + para('lima waktu') + '</w:tc></w:tr>' +
    '<w:tr><w:tc>' + para('Zakat') + '</w:tc><w:tc>' + para('sebagian harta') + '</w:tc></w:tr>' +
    '</w:tbl>';
  const body = [
    para('Soal Ulangan Harian (kop diabaikan)'),
    para('Bacaan untuk nomor 1-2:'),
    para('Air adalah sumber kehidupan bagi manusia dan tumbuhan.'),
    para('1. Menurut bacaan, air adalah …'),
    para('*A. Sumber kehidupan', { image: true }),
    para('B. Penghalang belajar'),
    para('C. Tidak berguna'),
    para('Topik: Lingkungan'),
    para('2. Tumbuhan membutuhkan …'),
    para('A. Air', { bold: true }),
    para('B. Plastik'),
    para('C. Kaca'),
    para('3. [PG-KOMPLEKS] Bilangan genap adalah …'),
    para('A. 1'),
    para('B. 2'),
    para('C. 3'),
    para('D. 4'),
    para('Kunci: B,D'),
    para('4. [BENAR-SALAH] Matahari terbit dari timur.'),
    para('Kunci: Benar'),
    para('5. [PENJODOHAN] Jodohkan istilah berikut.'),
    matchingTable,
    para('6. [ISIAN] Rukun Islam ada … perkara.'),
    para('Kunci: lima | 5'),
    para('7. [ESSAY] Jelaskan manfaat air bagi kehidupan.'),
    para('Poin: 5'),
    para('8. مَا هُوَ أَوَّلُ أَرْكَانِ الْإِسْلَامِ؟'),
    para('*A. الشَّهَادَةُ'),
    para('B. الصَّلَاةُ'),
    omml,
    para('A. Setengah ditambah x kuadrat', { bold: true }),
    para('B. Nol'),
    para('10. Soal rusak hanya satu pilihan …'),
    para('A. Satu-satunya'),
    para('11. Soal tanpa kunci …'),
    para('A. Pilihan satu'),
    para('B. Pilihan dua'),
    para('12. Menurut bacaan, air adalah …'),
    para('*A. Sumber kehidupan'),
    para('B. Penghalang belajar'),
    para('C. Tidak berguna'),
  ].join('');
  const docx = makeDocx(body, { withImage: true });

  const preview = await api(
    `/api/question-banks/${state.bank.id}/import-word/preview?filename=ulangan.docx`,
    {
      method: 'POST',
      headers: { Cookie: cookies.ahmad, 'Content-Type': 'application/octet-stream' },
      body: docx,
    },
  );
  assert.equal(preview.res.status, 200, JSON.stringify(preview.body));
  const rows = preview.body.rows;
  assert.equal(rows.length, 12, JSON.stringify(rows.map((r) => [r.number, r.status])));
  const byNumber = Object.fromEntries(rows.map((row) => [row.number, row]));

  assert.equal(byNumber[1].status, 'siap');
  assert.match(byNumber[1].question.stem, /Bacaan:\nAir adalah/);
  assert.equal(byNumber[1].question.topic, 'Lingkungan');
  // Gambar tertanam di pilihan A tersimpan dan terhubung.
  const optionA = byNumber[1].question.options[0];
  assert.ok(optionA.imageFileId, 'gambar pilihan A ada');
  assert.ok(optionA.image.downloadUrl);
  state.optionImageId = optionA.imageFileId;

  // Kunci dari pilihan tebal = perlu dicek.
  assert.equal(byNumber[2].status, 'perlu_dicek');
  assert.deepEqual(byNumber[2].question.correctAnswer, { optionId: 'A' });
  assert.equal(byNumber[3].question.type, 'multiple_response');
  assert.deepEqual(byNumber[3].question.correctAnswer, { optionIds: ['B', 'D'] });
  assert.equal(byNumber[4].question.type, 'true_false');
  assert.equal(byNumber[5].question.type, 'matching');
  assert.equal(byNumber[5].question.options.left.length, 2);
  assert.deepEqual(byNumber[6].question.correctAnswer, { answers: ['lima', '5'] });
  assert.equal(byNumber[7].question.type, 'essay');
  assert.equal(byNumber[7].question.points, 5);
  assert.match(byNumber[8].question.stem, /أَرْكَانِ/);
  // OMML pecahan + pangkat menjadi LaTeX yang dirender web.
  assert.match(byNumber[9].question.stem, /\$\\frac\{1\}\{2\}\+\{x\}\^\{2\}\$/);
  // Rusak = gagal, tanpa kunci = perlu dicek, salinan nomor 1 = duplikat.
  assert.equal(byNumber[10].status, 'gagal');
  assert.ok(byNumber[10].errors.length > 0);
  assert.equal(byNumber[11].status, 'perlu_dicek');
  assert.equal(byNumber[11].question.correctAnswer, null);
  // Nomor 12 bunyinya sama dengan nomor 1 tanpa bacaan? Stem nomor 1
  // berawalan Bacaan, jadi duplikat hanya bila persis sama — di sini
  // nomor 12 tidak berawalan bacaan sehingga bukan duplikat bank.
  // Duplikat terhadap bank dibuktikan di tes berikutnya.

  // Siswa tidak boleh mengunduh gambar pilihan sebelum ujian diterbitkan.
  const siswaImage = await api(`/api/files/${state.optionImageId}`, {
    headers: { Cookie: cookies.siswa },
  });
  assert.equal(siswaImage.res.status, 403);
  const guruImage = await api(`/api/files/${state.optionImageId}`, {
    headers: { Cookie: cookies.ahmad },
  });
  assert.equal(guruImage.res.status, 200);

  // Konfirmasi seperti UI: gagal dilewati, kunci nomor 11 diperbaiki guru.
  const confirmRows = rows.map((row) => {
    const question = { ...row.question };
    if (row.number === 11) question.correctAnswer = { optionId: 'B' };
    return {
      number: row.number,
      include: row.status !== 'gagal',
      question,
    };
  });
  const confirm = await api(
    `/api/question-banks/${state.bank.id}/import-word/confirm`,
    jsonOptions('POST', { filename: 'ulangan.docx', topic: 'Ulangan Harian', rows: confirmRows }, cookies.ahmad),
  );
  assert.equal(confirm.res.status, 200, JSON.stringify(confirm.body));
  assert.equal(confirm.body.imported, 11);
  assert.equal(confirm.body.skipped, 1);
  state.importedIds = confirm.body.results
    .filter((item) => item.status === 'tersimpan')
    .map((item) => item.questionId);

  const list = await api(`/api/question-banks/${state.bank.id}/questions?pageSize=100`, {
    headers: { Cookie: cookies.ahmad },
  });
  const imported = list.body.data.filter((q) => state.importedIds.includes(q.id));
  assert.equal(imported.length, 11);
  const withOptionImage = imported.find((q) =>
    Array.isArray(q.options) && q.options.some((o) => o.imageFileId === state.optionImageId),
  );
  assert.ok(withOptionImage, 'gambar pilihan tersimpan di soal bank');
  state.cbtQuestionId = withOptionImage.id;
  // Topik bawaan mengisi soal tanpa topik, topik soal 1 tidak tertimpa.
  assert.equal(imported.find((q) => q.topic === 'Lingkungan')?.topic, 'Lingkungan');
  assert.ok(imported.some((q) => q.topic === 'Ulangan Harian'));

  // Audit impor tercatat.
  const auditRows = await db.query(
    `SELECT action, after_data FROM audit_logs WHERE action = 'import_word' ORDER BY created_at DESC LIMIT 1`,
  );
  assert.equal(auditRows.rows.length, 1);
});

test('duplikat terhadap bank terdeteksi dan bisa dilewati atau tetap disimpan', async () => {
  const body = [
    para('1. Menurut bacaan, air adalah …'),
    para('*A. Sumber kehidupan'),
    para('B. Penghalang belajar'),
    para('C. Tidak berguna'),
    para('2. Soal yang benar-benar baru …'),
    para('*A. Ya'),
    para('B. Tidak'),
  ].join('');
  // Nomor 1 di berkas ini stemnya sama dengan soal nomor 12 hasil impor
  // sebelumnya (tanpa bacaan) sehingga terdeteksi duplikat.
  const preview = await api(
    `/api/question-banks/${state.bank.id}/import-word/preview?filename=duplikat.docx`,
    {
      method: 'POST',
      headers: { Cookie: cookies.ahmad, 'Content-Type': 'application/octet-stream' },
      body: makeDocx(body),
    },
  );
  assert.equal(preview.res.status, 200, JSON.stringify(preview.body));
  assert.equal(preview.body.rows[0].duplicate, true);
  assert.equal(preview.body.rows[0].status, 'perlu_dicek');
  assert.equal(preview.body.rows[1].duplicate, false);
  assert.equal(preview.body.summary.duplikat, 1);

  // Lewati duplikat (bawaan UI), simpan yang baru.
  const confirm = await api(
    `/api/question-banks/${state.bank.id}/import-word/confirm`,
    jsonOptions('POST', {
      filename: 'duplikat.docx',
      rows: preview.body.rows.map((row) => ({
        number: row.number,
        include: !row.duplicate && row.status !== 'gagal',
        question: row.question,
      })),
    }, cookies.ahmad),
  );
  assert.equal(confirm.body.imported, 1);
  assert.equal(confirm.body.skipped, 1);
});

test('berkas bukan docx, .doc lama, zip rusak, dan guard role ditolak jelas', async () => {
  const notDocx = await api(
    `/api/question-banks/${state.bank.id}/import-word/preview?filename=soal.docx`,
    {
      method: 'POST',
      headers: { Cookie: cookies.ahmad, 'Content-Type': 'application/octet-stream' },
      body: Buffer.from('ini bukan dokumen word'),
    },
  );
  assert.equal(notDocx.res.status, 400);
  assert.match(notDocx.body.error.message, /bukan dokumen Word/);

  const oldDoc = await api(
    `/api/question-banks/${state.bank.id}/import-word/preview?filename=soal.doc`,
    {
      method: 'POST',
      headers: { Cookie: cookies.ahmad, 'Content-Type': 'application/octet-stream' },
      body: Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]),
    },
  );
  assert.equal(oldDoc.res.status, 400);
  assert.match(oldDoc.body.error.message, /\.doc lama/);

  const noQuestions = await api(
    `/api/question-banks/${state.bank.id}/import-word/preview?filename=kosong.docx`,
    {
      method: 'POST',
      headers: { Cookie: cookies.ahmad, 'Content-Type': 'application/octet-stream' },
      body: makeDocx(para('Hanya judul tanpa soal bernomor')),
    },
  );
  assert.equal(noQuestions.res.status, 400);
  assert.match(noQuestions.body.error.message, /Tidak ada soal bernomor/);

  // Path traversal di dalam zip ditolak.
  const evil = zipStore([
    { name: '../jahat.xml', data: Buffer.from('<x/>') },
    { name: 'word/document.xml', data: Buffer.from('<w:document/>') },
  ]);
  assert.throws(() => parseWordQuestions(evil, 'jahat.docx'), /tidak aman/);

  // Guru seunit bukan pemilik bank tidak boleh impor; siswa juga tidak.
  const fatimah = await api(
    `/api/question-banks/${state.bank.id}/import-word/preview?filename=soal.docx`,
    {
      method: 'POST',
      headers: { Cookie: cookies.fatimah, 'Content-Type': 'application/octet-stream' },
      body: makeDocx(para('1. Soal selundupan') + para('*A. Ya') + para('B. Tidak')),
    },
  );
  assert.equal(fatimah.res.status, 403);
  const siswa = await api(
    `/api/question-banks/${state.bank.id}/import-word/preview?filename=soal.docx`,
    {
      method: 'POST',
      headers: { Cookie: cookies.siswa, 'Content-Type': 'application/octet-stream' },
      body: makeDocx(para('1. Soal siswa') + para('*A. Ya') + para('B. Tidak')),
    },
  );
  assert.equal(siswa.res.status, 403);
});

test('soal hasil impor Word bisa dipakai CBT sampai dinilai', async () => {
  const now = Date.now();
  const created = await api(
    '/api/exams',
    jsonOptions('POST', {
      title: 'Ujian Hasil Impor Word',
      subjectId: SUBJECT_MTK,
      classIds: [CLASS_MTS],
      startsAt: new Date(now - 3600_000).toISOString(),
      endsAt: new Date(now + 2 * 3600_000).toISOString(),
      durationMinutes: 30,
      shuffleQuestions: false,
      shuffleOptions: false,
      showResult: 'immediate',
      questionIds: [state.cbtQuestionId],
    }, cookies.ahmad),
  );
  assert.equal(created.res.status, 201, JSON.stringify(created.body));
  const published = await api(`/api/exams/${created.body.data.id}/publish`, {
    method: 'POST',
    headers: { Cookie: cookies.ahmad },
  });
  assert.equal(published.res.status, 200, JSON.stringify(published.body));

  const entered = await api(
    `/api/exams/${created.body.data.id}/enter`,
    jsonOptions('POST', { token: published.body.data.token }, cookies.siswa),
  );
  assert.equal(entered.res.status, 200, JSON.stringify(entered.body));
  assert.equal(entered.body.questions.length, 1);
  const question = entered.body.questions[0];
  // Gambar pilihan ikut snapshot dan bisa diunduh siswa rombel ujian.
  assert.ok(question.options.some((o) => o.imageFileId === state.optionImageId));
  const image = await api(`/api/files/${state.optionImageId}`, {
    headers: { Cookie: cookies.siswa },
  });
  assert.equal(image.res.status, 200);

  const autosave = await api(
    `/api/exam-sessions/${entered.body.session.id}/answers/${question.id}`,
    jsonOptions('PUT', { answer: { optionId: 'A' } }, cookies.siswa),
  );
  assert.equal(autosave.res.status, 200, JSON.stringify(autosave.body));
  const submitted = await api(
    `/api/exam-sessions/${entered.body.session.id}/submit`,
    { method: 'POST', headers: { Cookie: cookies.siswa } },
  );
  assert.equal(submitted.res.status, 200, JSON.stringify(submitted.body));
  assert.equal(submitted.body.scorePoints, submitted.body.maxPoints);
});

test('versi aplikasi 1.2.1', async () => {
  const info = await api('/api/info');
  assert.equal(info.body.version, '1.2.1');
});
