#!/usr/bin/env node
/**
 * Uji beban sederhana tanpa dependensi tambahan.
 *
 * Contoh lokal:
 *   npm run load:test -- --url http://127.0.0.1:3000 --requests 500 --concurrency 50
 *
 * Bawaan hanya menguji endpoint publik /health, /ready, dan /api/info.
 * Ini mengukur jalur HTTP + kesiapan database, BUKAN kapasitas CBT penuh:
 * login ratusan siswa, autosave, dan submit harus diuji terpisah di server
 * dan jaringan yang mirip produksi sebelum menjanjikan angka kapasitas.
 *
 * Target bukan localhost ditolak kecuali operator menambahkan
 * --saya-paham-ini-produksi. Jangan uji beban server orang lain.
 */

function arg(name, fallback) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

const base = new URL(arg('--url', 'http://127.0.0.1:3000'));
const total = Number(arg('--requests', '300'));
const concurrency = Number(arg('--concurrency', '30'));
const paths = arg('--paths', '/health,/ready,/api/info')
  .split(',').map((path) => path.trim()).filter(Boolean);
const allowRemote = process.argv.includes('--saya-paham-ini-produksi');
const localHosts = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

if (!Number.isInteger(total) || total < 1 || total > 100000) {
  console.error('--requests harus bilangan bulat 1..100000');
  process.exit(2);
}
if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 1000) {
  console.error('--concurrency harus bilangan bulat 1..1000');
  process.exit(2);
}
if (!localHosts.has(base.hostname) && !allowRemote) {
  console.error(
    'Target bukan localhost. Tambahkan --saya-paham-ini-produksi hanya '
    + 'bila ini server Anda dan Anda siap dengan bebannya.',
  );
  process.exit(2);
}
if (paths.length === 0 || paths.some((path) => !path.startsWith('/'))) {
  console.error('--paths harus daftar path diawali /, dipisah koma.');
  process.exit(2);
}

let next = 0;
const durations = [];
const statuses = new Map();
let errors = 0;

async function worker() {
  while (true) {
    const index = next;
    next += 1;
    if (index >= total) return;
    const url = new URL(paths[index % paths.length], base);
    const started = performance.now();
    try {
      const response = await fetch(url, {
        headers: { 'user-agent': 'madrasah-open-load-test' },
        signal: AbortSignal.timeout(30000),
      });
      await response.arrayBuffer();
      statuses.set(response.status, (statuses.get(response.status) ?? 0) + 1);
      if (!response.ok) errors += 1;
    } catch {
      errors += 1;
      statuses.set('gagal-jaringan', (statuses.get('gagal-jaringan') ?? 0) + 1);
    } finally {
      durations.push(performance.now() - started);
    }
  }
}

function percentile(sorted, fraction) {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.ceil(sorted.length * fraction) - 1);
  return sorted[Math.max(0, index)];
}

console.log(`Target: ${base.origin}`);
console.log(`Path: ${paths.join(', ')}`);
console.log(`Permintaan: ${total}, bersamaan: ${concurrency}`);
const started = performance.now();
await Promise.all(Array.from({ length: Math.min(concurrency, total) }, worker));
const elapsedSeconds = (performance.now() - started) / 1000;
const sorted = durations.sort((a, b) => a - b);

console.log(`Selesai dalam ${elapsedSeconds.toFixed(2)} detik`);
console.log(`Kecepatan: ${(total / elapsedSeconds).toFixed(1)} permintaan/detik`);
console.log(`Galat: ${errors}/${total}`);
console.log(`Status: ${[...statuses.entries()].map(([k, v]) => `${k}=${v}`).join(', ')}`);
console.log(
  `Waktu respons ms: p50=${percentile(sorted, 0.5).toFixed(1)} `
  + `p95=${percentile(sorted, 0.95).toFixed(1)} `
  + `p99=${percentile(sorted, 0.99).toFixed(1)} `
  + `maks=${(sorted.at(-1) ?? 0).toFixed(1)}`,
);
console.log(
  'Catatan: hasil endpoint publik ini bukan bukti kapasitas CBT ratusan siswa.',
);
process.exit(errors > 0 ? 1 : 0);
