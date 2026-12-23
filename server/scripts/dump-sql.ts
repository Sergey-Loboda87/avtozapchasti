/**
 * Выгрузка всей БД магазина в SQL-файл (для переноса/резервной копии).
 * Работает и с встроенной PGlite, и с PostgreSQL (DATABASE_URL): создаёт INSERT-ы по всем таблицам
 * в порядке внешних ключей, очищает целевые таблицы (TRUNCATE ... CASCADE) и выставляет последовательности.
 *
 * Запуск при остановленном сервере (для PGlite):
 *   npx tsx scripts/dump-sql.ts > dump.sql
 *   gzip -c dump.sql > dump.sql.gz
 *
 * Восстановление в PostgreSQL:
 *   psql "postgresql://user:pass@host:5432/dbname" -v ON_ERROR_STOP=1 -f schema.sql
 *   gunzip -c dump.sql.gz | psql "postgresql://user:pass@host:5432/dbname" -v ON_ERROR_STOP=1
 */
import { createDb } from '../src/db.js';

function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

function sqlLiteral(value: unknown, dataType: string): string {
  if (value === null || value === undefined) return 'NULL';
  if (dataType === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (dataType === 'json' || dataType === 'jsonb') {
    const text = typeof value === 'string' ? value : JSON.stringify(value);
    return `'${text.replace(/'/g, "''")}'::${dataType}`;
  }
  if (value instanceof Date) return `'${value.toISOString()}'`;
  if (typeof value === 'number' || typeof value === 'bigint') return String(value);
  if (Array.isArray(value)) {
    // массив текстовых/числовых значений -> ARRAY[...]
    return `ARRAY[${value.map((v) => sqlLiteral(v, typeof v === 'number' ? 'numeric' : 'text')).join(', ')}]`;
  }
  if (typeof value === 'object') {
    return `'${JSON.stringify(value).replace(/'/g, "''")}'`;
  }
  return `'${String(value).replace(/'/g, "''")}'`;
}

const db = await createDb();
const out = process.stdout;

const tablesRes = await db.query<{ table_name: string }>(
  `SELECT table_name FROM information_schema.tables
   WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name`,
);
const tables = tablesRes.rows.map((r) => r.table_name);

// Порядок вставки по внешним ключам
const fkRes = await db.query<{ child: string; parent: string }>(
  `SELECT tc.table_name AS child, ccu.table_name AS parent
   FROM information_schema.table_constraints tc
   JOIN information_schema.constraint_column_usage ccu
     ON ccu.constraint_name = tc.constraint_name AND ccu.table_schema = tc.table_schema
   WHERE tc.constraint_type = 'FOREIGN KEY' AND tc.table_schema = 'public'`,
);
const deps = new Map<string, Set<string>>(tables.map((t) => [t, new Set()]));
for (const r of fkRes.rows) {
  if (r.child !== r.parent && deps.has(r.child) && r.parent) deps.get(r.child)!.add(r.parent);
}
const ordered: string[] = [];
const visited = new Set<string>();
function visit(t: string, stack: Set<string>) {
  if (visited.has(t) || stack.has(t)) return;
  stack.add(t);
  for (const dep of deps.get(t) ?? []) visit(dep, stack);
  stack.delete(t);
  visited.add(t);
  ordered.push(t);
}
for (const t of tables) visit(t, new Set());

out.write('SET client_encoding = \'UTF8\';\n');
out.write('SET standard_conforming_strings = on;\n');
out.write('BEGIN;\n');
out.write(`TRUNCATE ${ordered.map(quoteIdent).join(', ')} RESTART IDENTITY CASCADE;\n\n`);

for (const table of ordered) {
  const colsRes = await db.query<{ column_name: string; data_type: string }>(
    `SELECT column_name, data_type FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = $1 ORDER BY ordinal_position`,
    [table],
  );
  const cols = colsRes.rows;
  const colList = cols.map((c) => quoteIdent(c.column_name)).join(', ');
  const rowsRes = await db.query(`SELECT * FROM ${quoteIdent(table)}`);
  const rows = rowsRes.rows;
  if (!rows.length) continue;
  out.write(`-- ${table}: ${rows.length} строк\n`);
  const batchSize = 200;
  for (let i = 0; i < rows.length; i += batchSize) {
    const part = rows.slice(i, i + batchSize);
    const tuples = part.map(
      (row) => `(${cols.map((c) => sqlLiteral(row[c.column_name], c.data_type)).join(', ')})`,
    );
    out.write(`INSERT INTO ${quoteIdent(table)} (${colList}) VALUES\n${tuples.join(',\n')};\n`);
  }
  out.write('\n');
}

// Последовательности (SERIAL и отдельные, как order_number_seq)
try {
  const seqs = await db.query<{ sequencename: string; last_value: string | number | null }>(
    `SELECT sequencename, last_value FROM pg_sequences WHERE schemaname = 'public'`,
  );
  out.write('-- последовательности\n');
  for (const s of seqs.rows) {
    if (s.last_value === null || s.last_value === undefined) continue;
    out.write(`SELECT setval('${s.sequencename.replace(/'/g, "''")}', ${s.last_value}, true);\n`);
  }
} catch {
  // pg_sequences недоступна — пропускаем
}

out.write('\nCOMMIT;\n');
await db.close();
