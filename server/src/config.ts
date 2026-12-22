import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
// В dev: server/src -> server; в сборке: server/dist -> server
export const SERVER_ROOT = path.resolve(here, '..');
export const REPO_ROOT = path.resolve(SERVER_ROOT, '..');

function intEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) ? n : fallback;
}

export const config = {
  port: intEnv('PORT', 4000),
  nodeEnv: process.env.NODE_ENV ?? 'development',
  /** Если задан — используется обычный PostgreSQL. Иначе встроенный PGlite (dev). */
  databaseUrl: process.env.DATABASE_URL ?? '',
  pgliteDir: process.env.PGLITE_DIR ?? path.join(SERVER_ROOT, 'data', 'pglite'),
  jwtSecret: process.env.JWT_SECRET ?? 'dev-secret-change-me-in-production',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN ?? '12h',
  adminUsername: process.env.ADMIN_USERNAME ?? 'admin',
  adminPassword: process.env.ADMIN_PASSWORD ?? 'admin123',
  managerUsername: process.env.MANAGER_USERNAME ?? '',
  managerPassword: process.env.MANAGER_PASSWORD ?? '',
  uploadDir: process.env.UPLOAD_DIR ?? path.join(SERVER_ROOT, 'storage', 'uploads'),
  /** Публичные файлы (изображения групп товаров), раздаются статикой по /uploads */
  publicDir: process.env.PUBLIC_DIR ?? path.join(SERVER_ROOT, 'storage', 'public'),
  tmpDir: process.env.TMP_DIR ?? path.join(SERVER_ROOT, 'storage', 'tmp'),
  maxUploadMb: intEnv('MAX_UPLOAD_MB', 20),
  corsOrigin: process.env.CORS_ORIGIN ?? '',
  clientDist: process.env.CLIENT_DIST ?? path.join(REPO_ROOT, 'client', 'dist'),
  isProd: (process.env.NODE_ENV ?? 'development') === 'production',
};
