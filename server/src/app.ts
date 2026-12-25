import fs from 'node:fs';
import path from 'node:path';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { config } from './config.js';
import type { Db } from './db.js';
import { logger } from './logger.js';
import { errorHandler, notFoundHandler } from './middleware/error.js';
import { createAdminDirectoriesRouter } from './routes/admin/directories.js';
import { createImportRouter } from './routes/admin/import.js';
import { createAdminProductsRouter } from './routes/admin/products.js';
import { createCategoryImagesRouter } from './routes/admin/categoryImages.js';
import { createAdminChassisCodesRouter } from './routes/admin/chassisCodes.js';
import { createAdminCrossRefsRouter } from './routes/admin/crossRefs.js';
import { createAuthRouter } from './routes/auth.js';
import { createCatalogRouter } from './routes/catalog.js';
import { createOrdersRouter } from './routes/orders.js';

export function createApp(db: Db): express.Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:', 'https:', 'http:'],
          connectSrc: ["'self'"],
          fontSrc: ["'self'", 'data:'],
          workerSrc: ["'self'"],
          manifestSrc: ["'self'"],
          objectSrc: ["'none'"],
          frameAncestors: ["'self'"],
        },
      },
      crossOriginEmbedderPolicy: false,
    }),
  );

  if (config.corsOrigin) {
    app.use(cors({ origin: config.corsOrigin.split(',').map((s) => s.trim()).filter(Boolean) }));
  } else if (!config.isProd) {
    app.use(cors());
  }

  app.use(express.json({ limit: '1mb' }));

  // Простое HTTP-логирование API-запросов
  app.use('/api', (req, res, next) => {
    const started = Date.now();
    res.on('finish', () => {
      if (req.path === '/health') return;
      logger.info('http', {
        method: req.method,
        path: req.originalUrl,
        status: res.statusCode,
        ms: Date.now() - started,
        user: req.user?.username ?? null,
      });
    });
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, db: db.kind });
  });

  app.use('/api/auth', createAuthRouter(db));
  app.use('/api', createCatalogRouter(db));
  app.use('/api', createOrdersRouter(db));
  app.use('/api/admin', createImportRouter(db));
  app.use('/api/admin', createCategoryImagesRouter(db));
  app.use('/api/admin', createAdminChassisCodesRouter(db));
  app.use('/api/admin', createAdminCrossRefsRouter(db));
  app.use('/api/admin', createAdminProductsRouter(db));
  app.use('/api/admin', createAdminDirectoriesRouter(db));

  // Публичные загрузки (изображения групп товаров): storage/public -> /uploads/...
  fs.mkdirSync(config.publicDir, { recursive: true });
  app.use(
    '/uploads',
    express.static(config.publicDir, {
      fallthrough: true,
      maxAge: '30d',
      immutable: true,
    }),
  );

  // Раздача собранного фронтенда (production) + SPA-fallback
  const indexHtml = path.join(config.clientDist, 'index.html');
  if (fs.existsSync(indexHtml)) {
    app.use(
      express.static(config.clientDist, {
        index: false,
        setHeaders: (res, filePath) => {
          if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          } else if (filePath.endsWith('sw.js') || filePath.endsWith('manifest.webmanifest') || filePath.endsWith('index.html')) {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      }),
    );
    app.use((req, res, next) => {
      if (req.method !== 'GET' || req.path.startsWith('/api') || req.path.startsWith('/uploads')) return next();
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(indexHtml);
    });
  }

  app.use('/api', notFoundHandler);
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
