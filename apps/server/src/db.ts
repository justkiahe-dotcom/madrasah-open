import { Pool, type PoolClient } from 'pg';

export interface QueryResult<T = Record<string, unknown>> {
  rows: T[];
  rowCount?: number | null;
}

/** Antarmuka database minimal agar API bisa diuji dengan PGlite. */
export interface Db {
  query<T = Record<string, unknown>>(
    text: string,
    params?: unknown[],
  ): Promise<QueryResult<T>>;
  transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T>;
}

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

class PgDb implements Db {
  constructor(private readonly client: Pool | PoolClient) {}

  async query<T = Record<string, unknown>>(
    text: string,
    params: unknown[] = [],
  ): Promise<QueryResult<T>> {
    const result = await this.client.query(text, params as never[]);
    return { rows: result.rows as T[], rowCount: result.rowCount };
  }

  async transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T> {
    if (!(this.client instanceof Pool)) {
      return fn(this);
    }
    const client = await this.client.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(new PgDb(client));
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
}

export function createPgDb(databaseUrl: string): Db {
  return new PgDb(getPool(databaseUrl));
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
