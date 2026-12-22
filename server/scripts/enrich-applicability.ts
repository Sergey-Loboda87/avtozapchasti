/**
 * Автоопределение применимости товаров по коду кузова из наименований.
 *
 * Сканирует названия всех товаров, извлекает коды кузова (явные: JZA80, NZE141, ZZT23#;
 * и по модели с годами выпуска: «CELICA 99-03» → коды Celica T230 из справочника
 * car_chassis_codes) и сохраняет привязки в product_car_applicability с source='derived'.
 * Повторный запуск пересчитывает производные привязки (ручные и импортные не затрагиваются).
 *
 * Запуск при остановленном сервере (PGlite — файловая БД в одном процессе):
 *   npx tsx scripts/enrich-applicability.ts [--dry-run]
 */
import { createDb, migrate } from '../src/db.js';
import { deriveAllApplicability } from '../src/services/nameApplicability.js';

const dryRun = process.argv.includes('--dry-run');
const db = await createDb();
await migrate(db);

const started = Date.now();
const stats = await deriveAllApplicability(db, { dryRun });
const seconds = ((Date.now() - started) / 1000).toFixed(1);

if (dryRun) {
  console.log(
    `[dry-run] Товаров просмотрено: ${stats.productsScanned}, с найденной применимостью: ${stats.productsMatched}, ` +
      `будет создано привязок: ${stats.rowsCreated} (уникальных кодов/шаблонов: ${stats.distinctCodes}), ${seconds} с.`,
  );
} else {
  console.log(
    `Готово: товаров просмотрено ${stats.productsScanned}, с применимостью ${stats.productsMatched}; ` +
      `удалено старых производных записей ${stats.rowsDeleted}, создано ${stats.rowsCreated} ` +
      `(уникальных кодов/шаблонов: ${stats.distinctCodes}), ${seconds} с.`,
  );
}
await db.close();
