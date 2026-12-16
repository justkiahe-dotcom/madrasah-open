import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createApp } = require('../dist/app');

// Pemasangan manual tanpa build frontend (keluhan "FE nya belum ke build")
// harus mendapat arahan jelas, bukan 404 membingungkan.
test('frontend belum ter-build memberi arahan Docker/build yang jelas', async () => {
  const webDist = fs.mkdtempSync(path.join(os.tmpdir(), 'lms-madrasah-kosong-'));
  const server = createApp(
    {
      host: '127.0.0.1',
      port: 0,
      databaseUrl: null,
      webDist,
      sessionTtlDays: 7,
      cookieSecure: false,
    },
    { db: null },
  );
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/`);
    assert.equal(res.status, 503);
    const body = await res.json();
    assert.equal(body.error.code, 'web_not_built');
    assert.match(body.error.message, /belum ter-build/);
    assert.match(body.error.message, /docker compose pull/);
    assert.match(body.error.message, /npm run build/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(webDist, { recursive: true, force: true });
  }
});
