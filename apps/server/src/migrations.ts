import crypto from 'node:crypto';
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
  let locked = false;
  try {
    await client.query('SELECT pg_advisory_lock(hashtext($1))', [
      'madrasah-open-migrations',
    ]);
    locked = true;
    await client.query(
      `CREATE TABLE IF NOT EXISTS schema_migrations (
         name TEXT PRIMARY KEY,
         applied_at TIMESTAMPTZ NOT NULL DEFAULT now(),
         checksum TEXT
       )`,
    );
    await client.query(
      'ALTER TABLE schema_migrations ADD COLUMN IF NOT EXISTS checksum TEXT',
    );
    const done = new Map<string, string | null>(
      (
        await client.query<{ name: string; checksum: string | null }>(
          'SELECT name, checksum FROM schema_migrations',
        )
      ).rows.map((row) => [row.name, row.checksum]),
    );
    for (const file of listMigrationFiles(migrationsDir)) {
      const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
      const checksum = crypto.createHash('sha256').update(sql).digest('hex');
      if (done.has(file)) {
        const recorded = done.get(file);
        if (recorded && recorded !== checksum) {
          throw new Error(
            `Migrasi ${file} berubah setelah diterapkan. Buat migrasi baru, jangan ubah migrasi lama.`,
          );
        }
        if (!recorded) {
          await client.query(
            'UPDATE schema_migrations SET checksum = $1 WHERE name = $2',
            [checksum, file],
          );
        }
        continue;
      }
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query(
          'INSERT INTO schema_migrations (name, checksum) VALUES ($1, $2)',
          [file, checksum],
        );
        await client.query('COMMIT');
        applied.push(file);
      } catch (error) {
        await client.query('ROLLBACK');
        throw new Error(`Migrasi ${file} gagal: ${(error as Error).message}`);
      }
    }
    return applied;
  } finally {
    if (locked) {
      await client
        .query('SELECT pg_advisory_unlock(hashtext($1))', ['madrasah-open-migrations'])
        .catch(() => undefined);
    }
    client.release();
  }
}
