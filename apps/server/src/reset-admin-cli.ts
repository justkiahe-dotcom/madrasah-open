import { hashPassword, validatePassword } from './auth';
import { loadConfig } from './config';
import { closePool, createPgDb, getPool } from './db';
import { runMigrations } from './migrations';

async function main(): Promise<void> {
  const config = loadConfig();
  if (!config.databaseUrl) {
    console.error('DATABASE_URL belum diatur. Reset admin tidak bisa dijalankan.');
    process.exit(1);
  }
  const username = process.env.RESET_ADMIN_USERNAME?.trim() ?? '';
  const password = validatePassword(process.env.RESET_ADMIN_PASSWORD ?? '');
  if (!username) {
    console.error('RESET_ADMIN_USERNAME wajib diisi.');
    process.exit(1);
  }
  if (password.length < 12) {
    console.error('Kata sandi admin minimal 12 karakter.');
    process.exit(1);
  }
  await runMigrations(getPool(config.databaseUrl));
  const db = createPgDb(config.databaseUrl);
  const passwordHash = await hashPassword(password);
  const result = await db.transaction(async (tx) => {
    const admin = await tx.query<{ id: string; username: string }>(
      `SELECT id, username FROM users
       WHERE lower(username) = lower($1)
         AND role IN ('system_admin', 'madrasah_admin')
       ORDER BY institution_id NULLS FIRST
       LIMIT 1
       FOR UPDATE`,
      [username],
    );
    if (!admin.rows[0]) return null;
    await tx.query(
      `UPDATE users SET password_hash = $1, is_active = TRUE,
              must_change_password = FALSE, updated_at = now()
       WHERE id = $2`,
      [passwordHash, admin.rows[0].id],
    );
    await tx.query(
      'UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL',
      [admin.rows[0].id],
    );
    return admin.rows[0];
  });
  if (!result) {
    console.error(`Admin "${username}" tidak ditemukan.`);
    await closePool();
    process.exit(1);
  }
  console.log(
    `Kata sandi admin "${result.username}" sudah direset dan semua sesinya dicabut. ` +
      'Hapus RESET_ADMIN_PASSWORD dari lingkungan server setelah ini.',
  );
  await closePool();
}

main().catch(async (error) => {
  console.error('Reset admin gagal:', error instanceof Error ? error.message : error);
  await closePool();
  process.exit(1);
});
