/**
 * Построение справочника OEM-/кросс-номеров товаров (product_oem_refs).
 *
 * Из полей oem_number, артикула, наименования и описания извлекаются номера японских
 * форматов (12371-46020, 51306-S87-A01, D651-34-300, MR316457, 8-94242-683-0 и т. п.,
 * включая сокращённые списки через «/») и сохраняются в нормализованном виде. По ним
 * работает поиск по OEM-номеру из оригинального каталога (регламент подбора по номеру
 * кузова: frame → каталог → OEM → товар/аналоги).
 *
 * Запуск при остановленном сервере (PGlite — файловая БД в одном процессе):
 *   npx tsx scripts/build-oem-refs.ts
 */
import { createDb, migrate } from '../src/db.js';
import { syncOemRefsForProducts } from '../src/services/oemRefs.js';

const db = await createDb();
await migrate(db);

const ids = (await db.query<{ id: number }>('SELECT id FROM products ORDER BY id')).rows.map((r) => r.id);
const started = Date.now();
let inserted = 0;
await db.tx(async (tx) => {
  for (let i = 0; i < ids.length; i += 1000) {
    inserted += await syncOemRefsForProducts(tx, ids.slice(i, i + 1000));
  }
});

const stats = (
  await db.query<{ products: number; refs: number; unique_numbers: number }>(
    `SELECT COUNT(DISTINCT product_id)::int AS products, COUNT(*)::int AS refs, COUNT(DISTINCT oem_number_norm)::int AS unique_numbers
     FROM product_oem_refs`,
  )
).rows[0];
const seconds = ((Date.now() - started) / 1000).toFixed(1);

console.log(
  `Готово: товаров обработано ${ids.length}, вставлено OEM-/кросс-номеров ${inserted}, ${seconds} с. ` +
    `В справочнике: товаров ${stats.products}, номеров ${stats.refs} (уникальных ${stats.unique_numbers}).`,
);
await db.close();
