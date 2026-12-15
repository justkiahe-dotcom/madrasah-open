import fs from 'node:fs';
import path from 'node:path';
import type { Pool } from 'pg';

// Berkas migrasi ada di apps/server/migrations, di luar dist/.
// Saat jalan dari dist/, naik satu tingkat. Saat pengujian memakai folder lain,
// pemanggil bisa memberikan migrationsDir secara eksplisit.
export function defaultMigrationsDir(): string {
  return path.resolve(__dirname, '..', 'migrations');
}

export function listMigrationFiles(migrationsDir: string): string[] {
  return fs
    .readdirSync(migrationsDir)
    .filter((name) => /^\d+_.+\.sql$/.test(name))
    .sort();
}

/**
 * Menjalankan migrasi yang belum pernah dijalankan, urut nomor, masing-masing
 * dalam transaksinya sendiri. Aman dijalankan ulang setiap server start.
 */
export async function runMigrations(
  pool: Pool,
  migrationsDir: string = defaultMigrationsDir(),
): Promise<string[]> {
  const client = await pool.connect();
  const applied: string[] = [];
  try {
    await client.query(
      `CREATE TABLE IF NOT EXISTS schema_migrations (
         name TEXT PRIMARY KEY,
         applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
       )`,
    );
    const done = new Set<string>(
      (await client.query<{ name: string }>('SELECT name FROM schema_migrations')).rows.map(
        (row) => row.name,
      ),
    );
    for (const file of listMigrationFiles(migrationsDir)) {
      if (done.has(file)) continue;
      const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
        await client.query('COMMIT');
        applied.push(file);
      } catch (error) {
        await client.query('ROLLBACK');
        throw new Error(`Migrasi ${file} gagal: ${(error as Error).message}`);
      }
    }
    return applied;
  } finally {
    client.release();
  }
}
