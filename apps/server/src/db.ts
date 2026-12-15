import { Pool } from 'pg';

let pool: Pool | null = null;

export function getPool(databaseUrl: string): Pool {
  if (!pool) {
    pool = new Pool({ connectionString: databaseUrl, max: 10 });
  }
  return pool;
}

export async function closePool(): Promise<void> {
  if (pool) {
    await pool.end();
    pool = null;
  }
}

export type DatabaseStatus = 'not_configured' | 'connected' | 'unreachable';

export async function checkDatabase(
  databaseUrl: string | null,
): Promise<DatabaseStatus> {
  if (!databaseUrl) return 'not_configured';
  try {
    const client = await Promise.race([
      getPool(databaseUrl).connect(),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('timeout')), 2000),
      ),
    ]);
    try {
      await client.query('SELECT 1');
      return 'connected';
    } finally {
      client.release();
    }
  } catch {
    return 'unreachable';
  }
}
