/**
 * Синхронизация каталога магазина с файловой базой 1С:Предприятие 7.7 (DBF).
 *
 * Берёт из базы 1С:
 *  - номенклатуру (SC14.DBF): артикул, наименование, бренд (корневая группа);
 *  - остатки (RG23.DBF, последний период): по складу «Основной склад» (id 1) или по всем складам;
 *  - розничные цены (SC38.DBF + 1SCONST.DBF): вид цены «Розничная» (5), иначе «Розница» (2) и т. д.
 *
 * Обновляет существующие товары по артикулу (наименование, бренд, цена, остаток) и добавляет новые
 * позиции с ненулевым остатком. Фото, описания, применимость и OEM-номера существующих товаров сохраняются
 * (импорт идёт через штатный импортёр без колонок применимости/изображений).
 *
 * Запуск при остановленном сервере (PGlite — файловая БД в одном процессе):
 *   npx tsx scripts/import-1c77.ts <путь-к-папке-базы-1С> [--dry-run] [--all-items]
 *        [--warehouse=1] [--warehouses=1,3] [--all-warehouses]
 *
 * Пример:
 *   npx tsx scripts/import-1c77.ts "C:/Users/.../Проекты/База7,7/Арзамазов старый" --dry-run
 *
 * Важно: при открытой базе 1С 7.7 файлы DBF могут быть заблокированы — для регламентной синхронизации
 * лучше копировать базу (или выгружать) перед запуском.
 */
import * as XLSX from 'xlsx';
import { createDb, migrate } from '../src/db.js';
import { normalizeArticle, runImport } from '../src/services/importer.js';
import { loadOneC77Snapshot } from '../src/services/oneC77.js';

function parseArgs(argv: string[]): {
  baseDir: string;
  dryRun: boolean;
  allItems: boolean;
  warehouses: string[] | 'all';
} {
  let baseDir = process.env.ONEC77_DIR ?? '';
  let dryRun = false;
  let allItems = false;
  let warehouses: string[] | 'all' = ['1'];
  for (const arg of argv) {
    if (arg === '--dry-run') dryRun = true;
    else if (arg === '--all-items') allItems = true;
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
  return { baseDir: baseDir.trim(), dryRun, allItems, warehouses };
}

const { baseDir, dryRun, allItems, warehouses } = parseArgs(process.argv.slice(2));
if (!baseDir) {
  console.error('Укажите путь к папке файловой базы 1С 7.7 (или переменную ONEC77_DIR).');
  console.error('Пример: npx tsx scripts/import-1c77.ts "C:/.../База7,7/Арзамазов старый" --dry-run');
  process.exit(1);
}

const started = Date.now();
console.log(`База 1С 7.7: ${baseDir}`);
console.log(`Склады: ${warehouses === 'all' ? 'все' : warehouses.join(', ')}; ${allItems ? 'вся номенклатура' : 'только товары с остатком и уже существующие в магазине'}`);
console.log('Читаем DBF-таблицы…');

const snapshot = loadOneC77Snapshot(baseDir, {
  warehouses,
  allItems,
  onProgress: (msg) => console.log(' ', msg),
});

const db = await createDb();
await migrate(db);

const existing = (
  await db.query<{ article: string; brandName: string; price: number; stock: number }>(
    `SELECT p.article, b.name AS "brandName", p.price::float8 AS price, p.stock
     FROM products p JOIN brands b ON b.id = p.brand_id`,
  )
).rows;
const existingByKey = new Map<string, (typeof existing)[number]>();
for (const p of existing) existingByKey.set(normalizeArticle(p.article), p);

type OutRow = [string, string, string, number, number];
const outRows: OutRow[] = [];
let updatedCount = 0;
let newCount = 0;
for (const item of snapshot.items) {
  const key = normalizeArticle(item.article);
  const prev = existingByKey.get(key);
  const stock = snapshot.stockByItem.get(item.id) ?? 0;
  if (!allItems && stock === 0 && !prev) continue;
  if (!allItems && snapshot.stockByItem.get(item.id) === undefined && !prev) continue;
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

console.log(
  `Номенклатуры в 1С: ${snapshot.stats.totalItems} (с остатком ${snapshot.stats.itemsWithStock}, с ценой ${snapshot.stats.itemsWithPrice}); ` +
    `к синхронизации: ${outRows.length} (обновить ${updatedCount}, добавить ${newCount}); период остатков ${snapshot.period ?? '—'}.`,
);

if (!outRows.length) {
  await db.close();
  process.exit(0);
}

const wb = XLSX.utils.book_new();
const ws = XLSX.utils.aoa_to_sheet([['article', 'name', 'brand', 'price', 'stock'], ...outRows]);
XLSX.utils.book_append_sheet(wb, ws, 'Товары');
const buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
console.log(`Сформирован прайс для импорта: ${(buffer.length / 1024 / 1024).toFixed(1)} МБ`);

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
console.log(`Готово за ${((Date.now() - started) / 1000).toFixed(1)} с.`);
await db.close();
