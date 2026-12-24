/**
 * Синхронизация каталога магазина с файловой базой 1С:Предприятие 7.7 (DBF).
 *
 * Берёт из базы 1С:
 *  - номенклатуру (SC14.DBF): артикул, наименование, бренд (корневая группа);
 *  - остатки (RG23.DBF, последний период): по складу «Основной склад» (id 1) или по всем складам;
 *  - розничные цены (SC38.DBF + 1SCONST.DBF): вид цены «Розничная» (5), иначе «Розница» (2) и т. д.
 *
 * Каждый запуск оставляет в каталоге только актуальные позиции 1С с ненулевым остатком:
 *  - существующие товары обновляются по артикулу (наименование, бренд, цена, остаток);
 *  - новые товары с остатком > 0 добавляются;
 *  - товары с нулевым/отрицательным остатком и отсутствующие в 1С удаляются из каталога
 *    (фото, описания, применимость и OEM-номера обновляемых товаров сохраняются).
 *
 * Запуск при остановленном сервере (PGlite — файловая БД в одном процессе):
 *   npx tsx scripts/import-1c77.ts <путь-к-папке-базы-1С> [--dry-run]
 *        [--warehouse=1] [--warehouses=1,3] [--all-warehouses] [--keep-absent]
 *
 * --keep-absent — не удалять товары, которых нет в номенклатуре 1С (например, добавленные вручную);
 *                 нулевые остатки 1С удаляются в любом случае.
 *
 * Пример:
 *   npx tsx scripts/import-1c77.ts "C:/Users/.../Проекты/База7,7/Арзамазов старый" --dry-run
 *
 * Важно: при открытой базе 1С 7.7 файлы DBF могут быть заблокированы — для регламентной синхронизации
 * лучше копировать базу (или выгружать) перед запуском.
 */
import * as XLSX from 'xlsx';
import { createDb, migrate } from '../src/db.js';
import { ensureCatalogCategoryTree } from '../src/services/categoryTaxonomy.js';
import { normalizeArticle, runImport } from '../src/services/importer.js';
import { loadOneC77Snapshot } from '../src/services/oneC77.js';

function parseArgs(argv: string[]): {
  baseDir: string;
  dryRun: boolean;
  keepAbsent: boolean;
  warehouses: string[] | 'all';
} {
  let baseDir = process.env.ONEC77_DIR ?? '';
  let dryRun = false;
  let keepAbsent = false;
  let warehouses: string[] | 'all' = ['1'];
  for (const arg of argv) {
    if (arg === '--dry-run') dryRun = true;
    else if (arg === '--keep-absent') keepAbsent = true;
    else if (arg === '--all-warehouses') warehouses = 'all';
    else if (arg.startsWith('--warehouse=')) warehouses = [arg.slice('--warehouse='.length)];
    else if (arg.startsWith('--warehouses=')) {
      warehouses = arg
        .slice('--warehouses='.length)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    } else if (arg.startsWith('--base=')) baseDir = arg.slice('--base='.length);
    else if (!arg.startsWith('--')) baseDir = arg;
  }
  return { baseDir: baseDir.trim(), dryRun, keepAbsent, warehouses };
}

const { baseDir, dryRun, keepAbsent, warehouses } = parseArgs(process.argv.slice(2));
if (!baseDir) {
  console.error('Укажите путь к папке файловой базы 1С 7.7 (или переменную ONEC77_DIR).');
  console.error('Пример: npx tsx scripts/import-1c77.ts "C:/.../База7,7/Арзамазов старый" --dry-run');
  process.exit(1);
}

const started = Date.now();
console.log(`База 1С 7.7: ${baseDir}`);
console.log(
  `Склады: ${warehouses === 'all' ? 'все' : warehouses.join(', ')}; в каталоге остаются только товары 1С с остатком > 0` +
    (keepAbsent ? ' (товары, которых нет в 1С, сохраняются)' : ', остальные товары удаляются'),
);
console.log('Читаем DBF-таблицы…');

const snapshot = loadOneC77Snapshot(baseDir, {
  warehouses,
  onProgress: (msg) => console.log(' ', msg),
});

const db = await createDb();
await migrate(db);

const existing = (
  await db.query<{ id: number; article: string; brandName: string; price: number; stock: number }>(
    `SELECT p.id, p.article, b.name AS "brandName", p.price::float8 AS price, p.stock
     FROM products p JOIN brands b ON b.id = p.brand_id`,
  )
).rows;
const existingByKey = new Map<string, (typeof existing)[number]>();
for (const p of existing) {
  const key = normalizeArticle(p.article);
  if (!existingByKey.has(key)) existingByKey.set(key, p);
}

// Актуальные позиции 1С: остаток по выбранным складам > 0
const allC1Keys = new Set(snapshot.items.map((i) => normalizeArticle(i.article)));
const activeItems = snapshot.items.filter((i) => (snapshot.stockByItem.get(i.id) ?? 0) > 0);
const activeKeys = new Set(activeItems.map((i) => normalizeArticle(i.article)));

type OutRow = [string, string, string, number, number];
const outRows: OutRow[] = [];
let updatedCount = 0;
let newCount = 0;
for (const item of activeItems) {
  const key = normalizeArticle(item.article);
  const prev = existingByKey.get(key);
  const stock = snapshot.stockByItem.get(item.id) ?? 0;
  const priceC1 = snapshot.priceByItem.get(item.id);
  const price = priceC1 !== undefined && priceC1 >= 0 ? priceC1 : prev?.price ?? 0;
  outRows.push([
    prev ? prev.article : item.article,
    item.name || item.article,
    prev ? prev.brandName : item.brand,
    Math.round(price * 100) / 100,
    stock,
  ]);
  if (prev) updatedCount++;
  else newCount++;
}

// Товары к удалению: нулевой/отрицательный остаток в 1С или отсутствуют в актуальной номенклатуре 1С
const removeIds: number[] = [];
let removeZero = 0;
let removeAbsent = 0;
for (const p of existing) {
  const key = normalizeArticle(p.article);
  if (activeKeys.has(key)) continue;
  if (keepAbsent && !allC1Keys.has(key)) continue;
  removeIds.push(p.id);
  if (allC1Keys.has(key)) removeZero++;
  else removeAbsent++;
}

console.log(
  `Номенклатуры в 1С: ${snapshot.stats.totalItems} (с остатком ${snapshot.stats.itemsWithStock}, с ценой ${snapshot.stats.itemsWithPrice}); ` +
    `актуальных к синхронизации: ${outRows.length} (обновить ${updatedCount}, добавить ${newCount}); ` +
    `период остатков ${snapshot.period ?? '—'}.`,
);
console.log(
  `К удалению из каталога: ${removeIds.length} (нулевой остаток 1С: ${removeZero}, нет в актуальной номенклатуре 1С: ${removeAbsent}).`,
);
if (removeIds.length && dryRun) {
  const sample = existing
    .filter((p) => removeIds.includes(p.id))
    .slice(0, 5)
    .map((p) => `${p.article} (остаток ${p.stock})`);
  console.log(`  примеры: ${sample.join('; ')}`);
}

if (outRows.length) {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([['article', 'name', 'brand', 'price', 'stock'], ...outRows]);
  XLSX.utils.book_append_sheet(wb, ws, 'Товары');
  const buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
  console.log(`Сформирован прайс для импорта: ${(buffer.length / 1024 / 1024).toFixed(1)} МБ`);

  if (!dryRun) {
    const taxonomy = await ensureCatalogCategoryTree(db);
    if (taxonomy.created || taxonomy.moved) {
      console.log(`Дерево категорий каталога: создано ${taxonomy.created}, перемещено ${taxonomy.moved}.`);
    }
  }

  const report = await runImport(db, buffer, {
    mode: dryRun ? 'dry_run' : 'apply',
    allowPartial: false,
    fileName: `Синхронизация 1С 7.7 (${snapshot.period ?? 'period'})`,
    fileSize: buffer.length,
    user: null,
  });
  console.log(
    `Импорт ${dryRun ? 'dry-run' : 'apply'}: статус ${report.status}, строк ${report.totals.rows}, ` +
      `создано ${report.totals.created}, обновлено ${report.totals.updated}, ошибок ${report.totals.errors}, ` +
      `предупреждений ${report.totals.warnings}.`,
  );
  if (report.errors.length) {
    console.log('Ошибки (первые 10):');
    for (const e of report.errors.slice(0, 10)) console.log(`  строка ${e.row}: ${e.field} — ${e.message} (${String(e.value ?? '')})`);
  }
  if (report.warnings.length) {
    console.log('Предупреждения (первые 5):');
    for (const w of report.warnings.slice(0, 5)) console.log(`  строка ${w.row}: ${w.message}`);
  }
  if (report.conflicts.length) {
    console.log(`Конфликты дублей артикула (${report.conflicts.length}, первые 5):`);
    for (const c of report.conflicts.slice(0, 5)) console.log(`  «${c.article}»: строки ${c.rows.join(', ')}`);
  }
  if (report.status !== 'completed') {
    console.log('Импорт не завершён успешно — удаление товаров не выполнялось.');
    await db.close();
    process.exit(1);
  }
  if (dryRun) {
    console.log(`Dry-run: товары к удалению не удалялись (${removeIds.length}).`);
  } else if (removeIds.length) {
    let deleted = 0;
    await db.tx(async (tx) => {
      for (let i = 0; i < removeIds.length; i += 1000) {
        const part = removeIds.slice(i, i + 1000);
        const res = await tx.query('DELETE FROM products WHERE id = ANY($1::int[])', [part]);
        deleted += res.rowCount;
      }
    });
    console.log(`Удалено товаров с нулевым остатком / отсутствующих в 1С: ${deleted}.`);
  }
} else if (!dryRun && removeIds.length) {
  // Актуальных товаров нет — удаляем всё, что было
  let deleted = 0;
  await db.tx(async (tx) => {
    for (let i = 0; i < removeIds.length; i += 1000) {
      const part = removeIds.slice(i, i + 1000);
      const res = await tx.query('DELETE FROM products WHERE id = ANY($1::int[])', [part]);
      deleted += res.rowCount;
    }
  });
  console.log(`Актуальных товаров с остатком нет; удалено товаров: ${deleted}.`);
}

const totalProducts = (await db.query<{ c: number }>('SELECT COUNT(*)::int AS c FROM products')).rows[0].c;
console.log(`Товаров в каталоге после синхронизации: ${totalProducts}. Готово за ${((Date.now() - started) / 1000).toFixed(1)} с.`);
await db.close();
