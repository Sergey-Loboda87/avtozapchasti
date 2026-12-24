import { createApp } from './app.js';
import { config } from './config.js';
import { createDb, migrate } from './db.js';
import { logger } from './logger.js';
import { seed } from './seed.js';
import { ensureCatalogCategoryTree } from './services/categoryTaxonomy.js';
import { ensureExtraChassisCodes } from './services/chassisCodes.js';

async function main() {
  const db = await createDb();
  await migrate(db);
  await seed(db);
  const extraChassis = await ensureExtraChassisCodes(db);
  if (extraChassis.created) logger.info(`chassis: добавлены популярные коды кузова — ${extraChassis.created}`);
  const taxonomy = await ensureCatalogCategoryTree(db);
  if (taxonomy.created || taxonomy.moved) {
    logger.info('categories: дерево каталога обновлено', taxonomy);
  }

  const app = createApp(db);
  const server = app.listen(config.port, () => {
    logger.info(`Сервер запущен: http://localhost:${config.port} (СУБД: ${db.kind === 'pg' ? 'PostgreSQL' : 'встроенный PGlite'})`);
    if (config.jwtSecret === 'dev-secret-change-me-in-production') {
      logger.warn('JWT_SECRET не задан — используется значение по умолчанию. Задайте JWT_SECRET в .env для production.');
    }
  });

  let stopping = false;
  const shutdown = (signal: string) => {
    if (stopping) return;
    stopping = true;
    logger.info('Остановка сервера…', { signal });
    server.close(async () => {
      await db.close().catch(() => undefined);
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 5000).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((err) => {
  logger.error('Не удалось запустить сервер', { error: err instanceof Error ? err.stack ?? err.message : String(err) });
  process.exit(1);
});
