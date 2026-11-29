import { mkdir } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { Pool } from 'pg';

type Value = string | null;
export type Query = <T>(statement: string, values?: Value[]) => Promise<T[]>;
type Operation<T> = (query: Query) => Promise<T>;
export type SchedulerDatabase = {
  prefix: string;
  read<T>(operation: Operation<T>): Promise<T>;
  write<T>(operation: Operation<T>): Promise<T>;
  health: Record<string, string>;
};

const localSchema = `
  CREATE TABLE IF NOT EXISTS workspaces (
    id TEXT PRIMARY KEY, data TEXT NOT NULL, revision TEXT NOT NULL, updated TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS runs (
    id TEXT PRIMARY KEY, workspace TEXT NOT NULL REFERENCES workspaces(id), input_hash TEXT NOT NULL,
    snapshot TEXT NOT NULL, result TEXT NOT NULL, status TEXT NOT NULL, created TEXT NOT NULL,
    reviewer TEXT, published TEXT);
  CREATE UNIQUE INDEX IF NOT EXISTS one_published ON runs(workspace) WHERE status='published';
  CREATE INDEX IF NOT EXISTS runs_by_workspace ON runs(workspace, created DESC);
`;

export function sqliteSchedulerDatabase(file: string): SchedulerDatabase {
  let initialized: Promise<void> | undefined;
  let pending = Promise.resolve();
  async function connect<T>(operation: Operation<T>, write: boolean): Promise<T> {
    const { DatabaseSync } = await import('node:sqlite');
    initialized ??= mkdir(dirname(file), { recursive: true }).then(() => {
      const database = new DatabaseSync(file);
      try {
        database.exec('PRAGMA busy_timeout=5000');
        database.exec(localSchema);
      } finally { database.close(); }
    }).catch(error => {
      initialized = undefined;
      throw error;
    });
    await initialized;
    const database = new DatabaseSync(file);
    try {
      database.exec('PRAGMA busy_timeout=5000');
      if (write) database.exec('BEGIN IMMEDIATE');
      const query: Query = async <R>(sql: string, values: Value[] = []) => {
        const params = Object.fromEntries(values.map((value, index) => [String(index + 1), value]));
        return database.prepare(sql).all(params) as R[];
      };
      try {
        const result = await operation(query);
        if (write) database.exec('COMMIT');
        return result;
      } catch (error) {
        if (write && database.isTransaction) database.exec('ROLLBACK');
        throw error;
      }
    } finally { database.close(); }
  }
  function dispatch<T>(operation: Operation<T>, write: boolean): Promise<T> {
    const result = pending.then(() => connect(operation, write));
    pending = result.then(() => {}, () => {});
    return result;
  }
  return { prefix: '', read: operation => dispatch(operation, false), write: operation => dispatch(operation, true), health: {} };
}

export function postgresSchedulerDatabase(pool: Pick<Pool, 'connect' | 'query'>, project: string): SchedulerDatabase {
  return {
    prefix: 'sncs_scheduler.',
    health: { storage: 'supabase', project },
    async read(operation) {
      return operation(async (sql, values) => (await pool.query(sql, values)).rows);
    },
    async write(operation) {
      const client = await pool.connect();
      let damaged = false;
      try {
        await client.query('BEGIN');
        await client.query('SET LOCAL statement_timeout=15000');
        // Match the existing scheduler's lock during edits and publication transitions.
        await client.query('SELECT pg_advisory_xact_lock(1936614259, 1)');
        const result = await operation(async (sql, values) => (await client.query(sql, values)).rows);
        await client.query('COMMIT');
        return result;
      } catch (error) {
        try { await client.query('ROLLBACK'); }
        catch { damaged = true; }
        throw error;
      } finally { client.release(damaged); }
    },
  };
}

export function schedulerStorage(env: NodeJS.ProcessEnv) {
  const mode = env.SCHEDULER_STORAGE || (env.NODE_ENV === 'production' ? 'postgres' : 'sqlite');
  if (mode === 'sqlite') return { mode, file: resolve(env.SCHEDULER_DB || 'services/scheduler/.local/scheduler.sqlite3') } as const;
  if (mode !== 'postgres' || !env.DATABASE_URL) return;
  try {
    const auth = new URL(env.SUPABASE_URL || env.VITE_SUPABASE_URL || '');
    const ref = /^([a-z0-9]+)\.supabase\.co$/.exec(auth.hostname)?.[1];
    const project = env.SCHEDULER_PROJECT_REF || ref;
    const connection = new URL(env.DATABASE_URL);
    if (!project || ref && project !== ref || !['postgres:', 'postgresql:'].includes(connection.protocol)) return;
    const direct = connection.hostname === `db.${project}.supabase.co`;
    const pooler = connection.hostname.endsWith('.pooler.supabase.com') && connection.username === `postgres.${project}`;
    if (!direct && !pooler) return;
    // TLS verification is set explicitly; a connection-string option cannot override it.
    for (const key of [...connection.searchParams.keys()]) {
      if (key.startsWith('ssl') || key === 'options') connection.searchParams.delete(key);
    }
    return { mode, connection, project } as const;
  } catch {
    return;
  }
}

export function createSchedulerDatabase(config: NonNullable<ReturnType<typeof schedulerStorage>>, env: NodeJS.ProcessEnv) {
  if (config.mode === 'sqlite') return sqliteSchedulerDatabase(config.file);
  const ca = env.DATABASE_SSL_CA || readFileSync(resolve('services/scheduler/certs/supabase-root-2021.crt'), 'utf8');
  const pool = new Pool({
    connectionString: config.connection.toString(), ssl: { ca, rejectUnauthorized: true },
    max: 2, connectionTimeoutMillis: 10_000, query_timeout: 20_000,
    idleTimeoutMillis: 10_000, allowExitOnIdle: true,
  });
  pool.on('error', () => console.error('Scheduler database idle connection failed'));
  return postgresSchedulerDatabase(pool, config.project);
}
