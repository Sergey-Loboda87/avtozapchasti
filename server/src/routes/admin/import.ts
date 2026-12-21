import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import { config } from '../../config.js';
import type { Db } from '../../db.js';
import { HttpError } from '../../errors.js';
import { authRequired, requireRole } from '../../middleware/auth.js';
import { runImport } from '../../services/importer.js';
import { buildReportCsv, buildReportWorkbook, reportFileName } from '../../services/report.js';
import type { ImportReport } from '../../types.js';

const ALLOWED_EXT = ['.xlsx', '.xls'];
const ALLOWED_MIME = new Set([
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel',
  'application/octet-stream',
  'application/zip',
  'application/x-zip-compressed',
]);

/** Восстановление имени файла (UTF-8 или Windows-1251), если multer/busboy декодировал байты как latin1. */
export function decodeOriginalName(name: string): string {
  let out = name;
  if (/[\u0080-\u00ff]/.test(name)) {
    // Имя пришло как latin1-строка из байтов заголовка multipart-запроса.
    const bytes = Buffer.from(name, 'latin1');
    const decoded = bytes.toString('utf8');
    if (!decoded.includes('\uFFFD')) {
      // Байты были в UTF-8 (браузеры)
      out = decoded;
    } else {
      // Байты были в Windows-1251 (например, curl/старые клиенты Windows)
      try {
        const cp1251 = new TextDecoder('windows-1251').decode(bytes);
        if (cp1251 && !cp1251.includes('\uFFFD')) out = cp1251;
      } catch {
        /* кодировка недоступна — оставляем как есть */
      }
    }
  }
  // Только базовое имя, без управляющих символов
  out = out.replace(/[\\/]/g, '_').replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return out.slice(0, 255) || 'file.xlsx';
}

/** Проверка сигнатуры файла (magic bytes), а не только расширения/MIME. */
export function looksLikeExcel(buf: Buffer): boolean {
  if (buf.length < 8) return false;
  const zip = buf[0] === 0x50 && buf[1] === 0x4b && (buf[2] === 0x03 || buf[2] === 0x05 || buf[2] === 0x07);
  const ole = buf[0] === 0xd0 && buf[1] === 0xcf && buf[2] === 0x11 && buf[3] === 0xe0 && buf[4] === 0xa1 && buf[5] === 0xb1 && buf[6] === 0x1a && buf[7] === 0xe1;
  return zip || ole;
}

export function createImportRouter(db: Db): Router {
  fs.mkdirSync(config.tmpDir, { recursive: true });
  fs.mkdirSync(config.uploadDir, { recursive: true });

  const upload = multer({
    storage: multer.diskStorage({
      destination: (_req, _file, cb) => cb(null, config.tmpDir),
      filename: (_req, file, cb) => {
        const ext = path.extname(decodeOriginalName(file.originalname)).toLowerCase();
        cb(null, `${Date.now()}-${crypto.randomBytes(8).toString('hex')}${ALLOWED_EXT.includes(ext) ? ext : '.bin'}`);
      },
    }),
    limits: { fileSize: config.maxUploadMb * 1024 * 1024, files: 1, fields: 10 },
    fileFilter: (_req, file, cb) => {
      const ext = path.extname(decodeOriginalName(file.originalname)).toLowerCase();
      if (!ALLOWED_EXT.includes(ext)) {
        cb(new HttpError(400, 'Допустимы только файлы Excel (.xlsx, .xls)'));
        return;
      }
      if (!ALLOWED_MIME.has(file.mimetype)) {
        cb(new HttpError(400, `Недопустимый тип файла: ${file.mimetype}. Загрузите .xlsx или .xls`));
        return;
      }
      cb(null, true);
    },
  });

  const router = Router();

  // Загрузка и применение импорта — только администратор
  router.post('/import', authRequired, requireRole('admin'), upload.single('file'), async (req, res) => {
    const file = req.file;
    const cleanup = async (p?: string) => {
      if (p) await fsp.unlink(p).catch(() => undefined);
    };
    if (!file) throw new HttpError(400, 'Файл не передан (ожидается поле «file»)');

    try {
      const mode = String(req.body?.mode ?? 'dry_run');
      if (mode !== 'dry_run' && mode !== 'apply') {
        throw new HttpError(400, 'Некорректный режим импорта (допустимо: dry_run или apply)');
      }
      const allowPartial = req.body?.allowPartial === 'true' || req.body?.allowPartial === '1' || req.body?.allowPartial === true;
      const fileName = decodeOriginalName(file.originalname);

      const buffer = await fsp.readFile(file.path);
      if (!looksLikeExcel(buffer)) {
        throw new HttpError(400, 'Содержимое файла не является документом Excel (.xlsx/.xls). Проверьте файл и повторите загрузку.');
      }

      // Переносим файл из временной папки в защищённое хранилище (не отдаётся статикой)
      const storedName = `${Date.now()}-${crypto.randomBytes(8).toString('hex')}${path.extname(fileName).toLowerCase() || '.xlsx'}`;
      const storedPath = path.join(config.uploadDir, storedName);
      try {
        await fsp.rename(file.path, storedPath);
      } catch {
        await fsp.copyFile(file.path, storedPath);
        await cleanup(file.path);
      }

      const report = await runImport(db, buffer, {
        mode,
        allowPartial,
        fileName,
        fileSize: file.size,
        storedFile: path.basename(storedPath),
        user: req.user ? { id: req.user.id, username: req.user.username } : null,
      });
      res.json(report);
    } catch (err) {
      await cleanup(file.path);
      throw err;
    }
  });

  // Просмотр журнала импортов доступен также менеджеру
  router.use('/import/logs', authRequired, requireRole('admin', 'manager'));

  router.get('/import/logs', async (req, res) => {
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
    const logs = await db.query(
      `SELECT id, username, file_name AS "fileName", file_size AS "fileSize", mode, status,
              total_rows AS "totalRows", valid_rows AS "validRows", created_count AS "createdCount",
              updated_count AS "updatedCount", error_count AS "errorCount", conflict_count AS "conflictCount",
              duration_ms AS "durationMs", created_at AS "createdAt"
       FROM import_logs ORDER BY id DESC LIMIT $1`,
      [limit],
    );
    res.json({ items: logs.rows });
  });

  router.get('/import/logs/:id', async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, 'Некорректный id импорта');
    const row = (
      await db.query(
        `SELECT id, username, file_name AS "fileName", file_size AS "fileSize", mode, status, duration_ms AS "durationMs",
                created_at AS "createdAt", report
         FROM import_logs WHERE id = $1`,
        [id],
      )
    ).rows[0];
    if (!row) throw new HttpError(404, 'Запись импорта не найдена');
    const report: ImportReport = { ...(row.report as ImportReport), id: row.id };
    res.json({ id: row.id, username: row.username, fileName: row.fileName, createdAt: row.createdAt, report });
  });

  router.get('/import/logs/:id/report', async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, 'Некорректный id импорта');
    const format = String(req.query.format ?? 'xlsx').toLowerCase();
    if (format !== 'xlsx' && format !== 'csv') throw new HttpError(400, 'Формат отчёта: xlsx или csv');
    const row = (await db.query('SELECT id, report FROM import_logs WHERE id = $1', [id])).rows[0];
    if (!row) throw new HttpError(404, 'Запись импорта не найдена');
    const report: ImportReport = { ...(row.report as ImportReport), id: row.id };
    const name = reportFileName(report, format);
    res.setHeader('Content-Disposition', `attachment; filename="import-report-${id}.${format}"; filename*=UTF-8''${encodeURIComponent(name)}`);
    res.setHeader('Cache-Control', 'no-store');
    if (format === 'xlsx') {
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.send(buildReportWorkbook(report));
    } else {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.send(buildReportCsv(report));
    }
  });

  return router;
}
