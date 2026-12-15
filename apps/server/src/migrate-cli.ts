import { loadConfig } from './config';
import { closePool, getPool } from './db';
import { runMigrations } from './migrations';

async function main(): Promise<void> {
  const config = loadConfig();
  if (!config.databaseUrl) {
    console.error('DATABASE_URL belum diatur. Migrasi tidak bisa dijalankan.');
    process.exit(1);
  }
  const applied = await runMigrations(getPool(config.databaseUrl));
  console.log(
    applied.length > 0
      ? `Migrasi dijalankan: ${applied.join(', ')}`
      : 'Tidak ada migrasi baru; database sudah mutakhir.',
  );
  await closePool();
}

main().catch(async (error) => {
  console.error('Migrasi gagal:', error);
  await closePool();
  process.exit(1);
});
