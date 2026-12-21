import type { NextFunction, Request, Response } from 'express';
import multer from 'multer';
import { HttpError } from '../errors.js';
import { logger } from '../logger.js';

export function notFoundHandler(_req: Request, res: Response) {
  res.status(404).json({ error: 'Ресурс не найден' });
}

export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction) {
  if (res.headersSent) return;
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message, ...(err.code ? { code: err.code } : {}), ...(err.details ? { details: err.details } : {}) });
    return;
  }
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      res.status(413).json({ error: 'Файл слишком большой: превышен допустимый размер загрузки' });
      return;
    }
    res.status(400).json({ error: `Ошибка загрузки файла: ${err.message}` });
    return;
  }
  // Ошибки парсинга JSON от express.json()
  if (err && typeof err === 'object' && 'type' in err && (err as any).type === 'entity.parse.failed') {
    res.status(400).json({ error: 'Некорректный JSON в теле запроса' });
    return;
  }
  if (err && typeof err === 'object' && 'status' in err && typeof (err as any).status === 'number' && (err as any).status < 500) {
    res.status((err as any).status).json({ error: (err as any).message || 'Ошибка запроса' });
    return;
  }
  logger.error('Необработанная ошибка', {
    method: req.method,
    path: req.originalUrl,
    error: err instanceof Error ? err.stack ?? err.message : String(err),
  });
  res.status(500).json({ error: 'Внутренняя ошибка сервера' });
}
