import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from './config';
import { closePool, getPool } from './db';
import { runMigrations } from './migrations';

async function main(): Promise<void> {
  const config = loadConfig();
  if (!config.databaseUrl) {
    console.error('DATABASE_URL belum diatur. Seed tidak bisa dijalankan.');
    process.exit(1);
  }
  const pool = getPool(config.databaseUrl);
  await runMigrations(pool);
  const seedFile = path.resolve(__dirname, '..', 'seed.sql');
  const sql = fs.readFileSync(seedFile, 'utf8');
  await pool.query(sql);
  console.log('Data contoh fiktif dimasukkan (baris yang sudah ada dilewati).');
  console.log(
    'Akun admin demo: username "admin", kata sandi "admin-demo-123" — WAJIB diganti/dihapus sebelum dipakai sungguhan.',
  );
  await closePool();
}

main().catch(async (error) => {
  console.error('Seed gagal:', error);
  await closePool();
  process.exit(1);
});
