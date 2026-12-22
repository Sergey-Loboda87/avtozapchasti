/**
 * Заполнение поля oem_number у уже загруженных товаров: OEM-номер извлекается из артикула
 * вида «НОМЕР (БРЕНД)» (см. src/services/oemNumber.ts). Затрагиваются только товары,
 * у которых oem_number ещё не заполнен.
 *
 * Запуск при остановленном сервере (PGlite — файловая БД в одном процессе):
 *   npx tsx scripts/backfill-oem-numbers.ts
 */
import { createDb, migrate } from '../src/db.js';
import { extractOemFromArticle } from '../src/services/oemNumber.js';

const db = await createDb();
await migrate(db);

const rows = (
  await db.query<{ id: number; article: string }>("SELECT id, article FROM products WHERE oem_number IS NULL OR oem_number = ''")
).rows;

const updates: { id: number; oem: string }[] = [];
for (const r of rows) {
  const oem = extractOemFromArticle(r.article);
  if (oem) updates.push({ id: r.id, oem });
}

let updated = 0;
await db.tx(async (tx) => {
  for (let i = 0; i < updates.length; i += 500) {
    const part = updates.slice(i, i + 500);
    const ids = part.map((u) => u.id);
    const oems = part.map((u) => u.oem);
    const res = await tx.query(
      `UPDATE products p SET oem_number = v.oem, updated_at = now()
       FROM (SELECT unnest($1::int[]) AS id, unnest($2::text[]) AS oem) v
       WHERE p.id = v.id AND (p.oem_number IS NULL OR p.oem_number = '')`,
      [ids, oems],
    );
    updated += res.rowCount;
  }
});

const remaining = (
  await db.query<{ c: number }>("SELECT COUNT(*)::int AS c FROM products WHERE oem_number IS NULL OR oem_number = ''")
).rows[0].c;
const total = (await db.query<{ c: number }>('SELECT COUNT(*)::int AS c FROM products')).rows[0].c;

console.log(`Товаров без OEM-номера было: ${rows.length}; извлечён OEM из артикула и заполнено: ${updated}.`);
console.log(`Без OEM-номера осталось: ${remaining} из ${total} товаров.`);
await db.close();
