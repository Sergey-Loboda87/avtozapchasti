import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Pool, type PoolClient } from 'pg';
import { PGlite } from '@electric-sql/pglite';
import { config } from './config.js';
import { logger } from './logger.js';

export interface QueryResult<T = any> {
  rows: T[];
  rowCount: number;
}

export interface Queryable {
  query<T = any>(text: string, params?: unknown[]): Promise<QueryResult<T>>;
}

export interface Db extends Queryable {
  /** Тип СУБД: 'pg' — обычный PostgreSQL, 'pglite' — встроенный PostgreSQL (WASM). */
  kind: 'pg' | 'pglite';
  /** Выполнить fn внутри транзакции. При исключении — ROLLBACK. */
  tx<T>(fn: (tx: Queryable) => Promise<T>): Promise<T>;
  /** Выполнить несколько SQL-инструкций подряд (для миграций). */
  exec(sql: string): Promise<void>;
  close(): Promise<void>;
}

function mapPgResult<T>(res: { rows: unknown[]; rowCount: number | null }): QueryResult<T> {
  return { rows: res.rows as T[], rowCount: res.rowCount ?? res.rows.length };
}

class PgDb implements Db {
  kind = 'pg' as const;
  private pool: Pool;

  constructor(connectionString: string) {
    this.pool = new Pool({ connectionString, max: 10 });
  }

  async query<T = any>(text: string, params?: unknown[]): Promise<QueryResult<T>> {
    return mapPgResult<T>(await this.pool.query(text, params as any[]));
  }

  async tx<T>(fn: (tx: Queryable) => Promise<T>): Promise<T> {
    const client: PoolClient = await this.pool.connect();
    const tx: Queryable = {
      query: async <R = any>(text: string, params?: unknown[]) =>
        mapPgResult<R>(await client.query(text, params as any[])),
    };
    try {
      await client.query('BEGIN');
      const result = await fn(tx);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  async exec(sql: string): Promise<void> {
    await this.pool.query(sql);
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}

/**
 * Встроенный PostgreSQL (WASM) для локального запуска и тестов.
 * Одно соединение, поэтому все операции сериализуются через очередь,
 * чтобы запросы других клиентов не попадали внутрь чужой транзакции.
 */
class PGliteDb implements Db {
  kind = 'pglite' as const;
  private raw: PGlite;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(dataDir?: string) {
    this.raw = dataDir ? new PGlite(dataDir) : new PGlite();
  }

  private runExclusive<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.queue.then(fn, fn);
    this.queue = next.catch(() => undefined);
    return next;
  }

  private static wrap<T>(res: { rows: T[]; affectedRows?: number }): QueryResult<T> {
    return { rows: res.rows, rowCount: res.affectedRows ?? res.rows.length };
  }

  async query<T = any>(text: string, params?: unknown[]): Promise<QueryResult<T>> {
    return this.runExclusive(async () => {
      const res = await this.raw.query<T>(text, params);
      return PGliteDb.wrap(res);
    });
  }

  async tx<T>(fn: (tx: Queryable) => Promise<T>): Promise<T> {
    return this.runExclusive(async () => {
      await this.raw.query('BEGIN');
      const tx: Queryable = {
        query: async <R = any>(text: string, params?: unknown[]) =>
          PGliteDb.wrap(await this.raw.query<R>(text, params)),
      };
      try {
        const result = await fn(tx);
        await this.raw.query('COMMIT');
        return result;
      } catch (err) {
        await this.raw.query('ROLLBACK').catch(() => undefined);
        throw err;
      }
    });
  }

  async exec(sql: string): Promise<void> {
    return this.runExclusive(async () => {
      await this.raw.exec(sql);
    });
  }

  async close(): Promise<void> {
    await this.runExclusive(async () => {
      await this.raw.close();
    });
  }
}

export async function createDb(opts?: { memory?: boolean; dataDir?: string }): Promise<Db> {
  if (opts?.memory) {
    return new PGliteDb();
  }
  if (config.databaseUrl) {
    logger.info('db: используется PostgreSQL (DATABASE_URL)');
    return new PgDb(config.databaseUrl);
  }
  const dir = opts?.dataDir ?? config.pgliteDir;
  fs.mkdirSync(dir, { recursive: true });
  logger.info('db: DATABASE_URL не задан — используется встроенный PGlite', { dir });
  return new PGliteDb(dir);
}

let cachedSchema: string | null = null;

export function loadSchemaSql(): string {
  if (!cachedSchema) {
    const here = path.dirname(fileURLToPath(import.meta.url));
    // src/db.ts -> ../sql/schema.sql ; dist/db.js -> ../sql/schema.sql
    const schemaPath = path.resolve(here, '..', 'sql', 'schema.sql');
    cachedSchema = fs.readFileSync(schemaPath, 'utf8');
  }
  return cachedSchema;
}

export async function migrate(db: Db): Promise<void> {
  await db.exec(loadSchemaSql());
}
