// One connection pool to the Neon database this app shares with Fire Counsel.
// Every query of a request travels over the pool, so a page with many exams
// still counts as one outgoing connection on Cloudflare Workers.
import { Pool } from '@neondatabase/serverless';

export type SqlTagFn = (strings: TemplateStringsArray, ...params: unknown[]) => Promise<Record<string, any>[]>;

export interface DatabaseClient {
  query(text: string, values?: unknown[]): Promise<{ rows: Record<string, any>[]; rowCount?: number | null }>;
  release?(): void;
}

/** The subset of a pg Pool that the shared Fire Counsel modules use. */
export interface DatabasePool extends DatabaseClient {
  connect(): Promise<DatabaseClient>;
}

export interface DatabaseDriver {
  sql: SqlTagFn;
  pool: DatabasePool;
  end(): Promise<void>;
}

export function driverFromPool(pool: DatabasePool, end: () => Promise<void>): DatabaseDriver {
  const sql: SqlTagFn = async (strings, ...params) => {
    const text = strings.reduce((out, part, i) => out + (i ? `$${i}` : '') + part, '');
    return (await pool.query(text, params)).rows;
  };
  return { sql, pool, end };
}

/** Returns null when no database is set (local preview with sample data). */
export function createNeonDriver(databaseUrl?: string, label = 'Fire Counsel'): DatabaseDriver | null {
  const url = databaseUrl?.trim();
  if (!url) return null;
  if (!/^postgres(ql)?:\/\//.test(url) || !new URL(url).hostname.endsWith('.neon.tech')) {
    throw new Error(`The ${label} database URL must be a Neon connection string.`);
  }
  const pool = new Pool({ connectionString: url, max: 4 });
  // An idle connection closed by Neon must not stop the Node server.
  pool.on('error', (error: Error) => console.error('Database connection closed:', error.message));
  return driverFromPool(pool as unknown as DatabasePool, () => pool.end());
}
