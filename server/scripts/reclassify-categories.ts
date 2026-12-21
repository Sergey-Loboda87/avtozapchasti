/**
 * Переклассификация товаров, ранее попавших в категорию «Без категории»:
 * вид запчасти определяется по наименованию и бренду (services/partType.ts),
 * товары переносятся в соответствующие категории-виды, пустая категория удаляется.
 *
 * Запуск при остановленном сервере (PGlite использует файловую БД в одном процессе):
 *   npx tsx scripts/reclassify-categories.ts
 */
import { createDb, migrate } from '../src/db.js';
import { classifyPartType, UNCLASSIFIED_TYPE } from '../src/services/partType.js';

const OLD_CATEGORY_NAMES = ['без категории'];

const db = await createDb();
await migrate(db);

const oldCats = (
  await db.query<{ id: number; name: string }>('SELECT id, name FROM categories WHERE lower(name) = ANY($1::text[])', [
    OLD_CATEGORY_NAMES,
  ])
).rows;

if (!oldCats.length) {
  console.log('Категорий «Без категории» нет — переклассифицировать нечего.');
  await db.close();
  process.exit(0);
}

const oldIds = oldCats.map((c) => c.id);
const products = (
  await db.query<{ id: number; name: string; brand: string }>(
    `SELECT p.id, p.name, b.name AS brand
     FROM products p JOIN brands b ON b.id = p.brand_id
     WHERE p.category_id = ANY($1::int[])`,
    [oldIds],
  )
).rows;

console.log(`Найдено товаров в категории «${oldCats[0].name}»: ${products.length}`);

if (products.length) {
  const byType = new Map<string, number[]>();
  for (const p of products) {
    const type = classifyPartType(p.name, p.brand) || UNCLASSIFIED_TYPE;
    const list = byType.get(type) ?? [];
    list.push(p.id);
    byType.set(type, list);
  }

  await db.tx(async (tx) => {
    for (const [type, ids] of byType) {
      let cat = (
        await tx.query<{ id: number }>('SELECT id FROM categories WHERE parent_id IS NULL AND lower(name) = lower($1)', [type])
      ).rows[0];
      if (!cat) {
        cat = (
          await tx.query<{ id: number }>('INSERT INTO categories (name, parent_id) VALUES ($1, NULL) RETURNING id', [type])
        ).rows[0];
      }
      for (let i = 0; i < ids.length; i += 1000) {
        await tx.query('UPDATE products SET category_id = $1, updated_at = now() WHERE id = ANY($2::int[])', [
          cat.id,
          ids.slice(i, i + 1000),
        ]);
      }
    }
    await tx.query('DELETE FROM categories WHERE id = ANY($1::int[])', [oldIds]);
  });

  console.log(`Товары распределены по видам (${byType.size}):`);
  for (const [type, ids] of [...byType.entries()].sort((a, b) => b[1].length - a[1].length)) {
    console.log(`  ${String(ids.length).padStart(6)}  ${type}`);
  }
} else {
  await db.query('DELETE FROM categories WHERE id = ANY($1::int[])', [oldIds]);
  console.log('Пустая категория «Без категории» удалена.');
}

await db.close();
