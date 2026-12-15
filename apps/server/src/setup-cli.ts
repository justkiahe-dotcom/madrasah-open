import { loadConfig } from './config';
import { closePool, createPgDb, getPool } from './db';
import { runMigrations } from './migrations';
import { createInitialSetup } from './setup';

function env(name: string): string {
  return process.env[name]?.trim() ?? '';
}

async function main(): Promise<void> {
  const config = loadConfig();
  if (!config.databaseUrl) {
    console.error('DATABASE_URL belum diatur. Setup tidak bisa dijalankan.');
    process.exit(1);
  }
  const unitLevel = env('SETUP_UNIT_LEVEL') || 'MTs';
  if (!['MI', 'MTs', 'MA'].includes(unitLevel)) {
    console.error('SETUP_UNIT_LEVEL harus MI, MTs, atau MA.');
    process.exit(1);
  }
  await runMigrations(getPool(config.databaseUrl));
  const result = await createInitialSetup(createPgDb(config.databaseUrl), {
    institutionName: env('SETUP_INSTITUTION_NAME'),
    unitLevel: unitLevel as 'MI' | 'MTs' | 'MA',
    unitName: env('SETUP_UNIT_NAME'),
    unitCode: env('SETUP_UNIT_CODE') || unitLevel,
    adminUsername: env('SETUP_ADMIN_USERNAME'),
    adminDisplayName: env('SETUP_ADMIN_NAME'),
    adminPassword: process.env.SETUP_ADMIN_PASSWORD ?? '',
    academicYearName: env('SETUP_ACADEMIC_YEAR_NAME') || undefined,
    academicYearStartsOn: env('SETUP_ACADEMIC_YEAR_STARTS_ON') || undefined,
    academicYearEndsOn: env('SETUP_ACADEMIC_YEAR_ENDS_ON') || undefined,
  });
  console.log(
    `Setup selesai. Admin "${result.adminUsername}" sudah dibuat. ` +
      'Hapus SETUP_ADMIN_PASSWORD dari lingkungan server setelah ini.',
  );
  await closePool();
}

main().catch(async (error) => {
  console.error('Setup gagal:', error instanceof Error ? error.message : error);
  await closePool();
  process.exit(1);
});
