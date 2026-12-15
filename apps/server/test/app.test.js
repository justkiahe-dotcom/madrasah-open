const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { createApp } = require('../dist/app');

let server;
let baseUrl;
let webDist;

before(async () => {
  webDist = fs.mkdtempSync(path.join(os.tmpdir(), 'lms-madrasah-web-'));
  fs.writeFileSync(path.join(webDist, 'index.html'), '<h1>LMS Madrasah</h1>');
  server = createApp({
    host: '127.0.0.1',
    port: 0,
    databaseUrl: null,
    webDist,
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(webDist, { recursive: true, force: true });
});

test('GET /health mengembalikan status ok', async () => {
  const res = await fetch(`${baseUrl}/health`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.status, 'ok');
  assert.equal(body.service, 'madrasah-open');
  assert.ok(body.version);
});

test('GET /api/info melaporkan database belum dikonfigurasi', async () => {
  const res = await fetch(`${baseUrl}/api/info`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.name, 'madrasah-open');
  assert.equal(body.database.status, 'not_configured');
});

test('endpoint API tak dikenal mengembalikan error JSON 404', async () => {
  const res = await fetch(`${baseUrl}/api/tidak-ada`);
  assert.equal(res.status, 404);
  const body = await res.json();
  assert.equal(body.error.code, 'not_found');
});

test('metode selain GET di /health ditolak 405', async () => {
  const res = await fetch(`${baseUrl}/health`, { method: 'POST' });
  assert.equal(res.status, 405);
});

test('halaman web disajikan dan rute SPA jatuh ke index.html', async () => {
  const root = await fetch(`${baseUrl}/`);
  assert.equal(root.status, 200);
  assert.match(await root.text(), /LMS Madrasah/);

  const spa = await fetch(`${baseUrl}/dashboard/guru`);
  assert.equal(spa.status, 200);
  assert.match(await spa.text(), /LMS Madrasah/);
});

test('path traversal keluar folder web ditolak', async () => {
  const status = await new Promise((resolve, reject) => {
    const req = http.request(
      `${baseUrl}/%2e%2e%2fsecret.txt`,
      (res) => {
        res.resume();
        res.on('end', () => resolve(res.statusCode));
      },
    );
    req.on('error', reject);
    req.end();
  });
  assert.equal(status, 403);
});
