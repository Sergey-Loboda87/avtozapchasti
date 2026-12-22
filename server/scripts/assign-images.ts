/**
 * Назначение типовых фотографий уже загруженной номенклатуре:
 * вид запчасти определяется по наименованию и бренду (services/partType.ts),
 * товару проставляется /images/parts/<slug>.jpg (services/partTypeImages.ts).
 *
 * Запуск при остановленном сервере (PGlite — файловая БД в одном процессе):
 *   npx tsx scripts/assign-images.ts
 */
import { createDb, migrate } from '../src/db.js';
import { classifyPartType } from '../src/services/partType.js';
import { typicalImageForType } from '../src/services/partTypeImages.js';

const db = await createDb();
await migrate(db);

const rows = (
  await db.query<{ id: number; name: string; brand: string; category_id: number; image_url: string | null }>(
    `SELECT p.id, p.name, b.name AS brand, p.category_id, p.image_url
     FROM products p JOIN brands b ON b.id = p.brand_id`,
  )
).rows;

// Изображения групп товаров (с учётом иерархии категорий)
const cats = (
  await db.query<{ id: number; parent_id: number | null; image_url: string | null }>('SELECT id, parent_id, image_url FROM categories')
).rows;
const catImage = new Map(cats.map((c) => [c.id, c.image_url]));
const catParent = new Map(cats.map((c) => [c.id, c.parent_id]));
function groupImage(categoryId: number): string | null {
  let cur: number | null | undefined = categoryId;
  for (let depth = 0; depth < 10 && cur; depth++) {
    const img = catImage.get(cur);
    if (img) return img;
    cur = catParent.get(cur) ?? null;
  }
  return null;
}

const byImage = new Map<string, number[]>();
const noImageTypes = new Map<string, number>();
for (const r of rows) {
  const type = classifyPartType(r.name, r.brand);
  const img = groupImage(r.category_id) ?? typicalImageForType(type);
  if (!img) {
    noImageTypes.set(type, (noImageTypes.get(type) ?? 0) + 1);
    continue;
  }
  const list = byImage.get(img) ?? [];
  list.push(r.id);
  byImage.set(img, list);
}

let updated = 0;
await db.tx(async (tx) => {
  for (const [img, ids] of byImage) {
    for (let i = 0; i < ids.length; i += 1000) {
      const res = await tx.query(
        'UPDATE products SET image_url = $1, updated_at = now() WHERE id = ANY($2::int[]) AND image_url IS DISTINCT FROM $1',
        [img, ids.slice(i, i + 1000)],
      );
      updated += res.rowCount;
    }
  }
});

console.log(`Всего товаров: ${rows.length}, проставлено/обновлено фото: ${updated}`);
console.log(`Фотографий (файлов): ${byImage.size}`);
for (const [img, ids] of [...byImage.entries()].sort((a, b) => b[1].length - a[1].length)) {
  console.log(`  ${String(ids.length).padStart(6)}  ${img}`);
}
if (noImageTypes.size) {
  console.log('Без типовой фотографии:', [...noImageTypes.entries()].map(([t, c]) => `${t} (${c})`).join(', '));
}

await db.close();
