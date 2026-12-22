/**
 * Импорт справочника кодов кузова (frame / chassis number) из открытого реестра
 * JDM Imports 101 (лицензия CC BY 4.0, см. data-sources/README.md).
 *
 * Запуск при остановленном сервере (PGlite использует файловую БД в одном процессе):
 *   npx tsx scripts/import-chassis-codes.ts [путь-к-json]
 *
 * По умолчанию читает data-sources/jdm-chassis-codes.json. Повторный запуск делает upsert
 * по паре (код, марка) и обновляет поколения/годы/алиасы.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createDb, migrate } from '../src/db.js';
import { upsertChassisCode } from '../src/services/chassisCodes.js';

const file = path.resolve(process.argv[2] ?? path.join('data-sources', 'jdm-chassis-codes.json'));
if (!fs.existsSync(file)) {
  console.error('Файл не найден:', file);
  process.exit(1);
}
const payload = JSON.parse(fs.readFileSync(file, 'utf8'));
const rows: any[] = Array.isArray(payload.rows) ? payload.rows : [];
if (!rows.length) {
  console.error('В файле нет массива rows');
  process.exit(1);
}

const db = await createDb();
await migrate(db);

const stats = { processed: 0, created: 0, updated: 0, skipped: 0 };
const sourceName = `${payload.name || 'JDM Imports 101'}${payload.version ? ` (${payload.version})` : ''}`;
const license = typeof payload.license === 'string' ? payload.license : 'CC-BY-4.0';
const sourceUrl = 'https://jdmimports101.com/chassis-codes/';

await db.tx(async (tx) => {
  for (const r of rows) {
    const code = String(r.code ?? '').trim().toUpperCase();
    const makeName = String(r.make ?? '').trim();
    const modelName = String(r.model ?? '').trim();
    if (!code || !makeName || !modelName) {
      stats.skipped++;
      continue;
    }
    const res = await upsertChassisCode(tx, {
      code,
      makeName,
      modelName,
      generation: r.generation ?? null,
      variant: r.variant ?? null,
      yearFrom: r.start?.year ?? null,
      yearTo: r.end?.year ?? null,
      aliases: Array.isArray(r.aliases) ? r.aliases : [],
      confidence: r.confidence ?? null,
      source: sourceName,
      sourceUrl,
      license,
    });
    stats.processed++;
    if (res.created) stats.created++;
    else stats.updated++;
  }
});

console.log(`Импорт кодов кузова завершён: обработано ${stats.processed}, создано ${stats.created}, обновлено ${stats.updated}, пропущено ${stats.skipped}`);
console.log(`Источник: ${sourceName}, лицензия ${license}, ${sourceUrl}`);
await db.close();
