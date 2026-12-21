import type { NextFunction, Request, Response } from 'express';
import { HttpError } from '../errors.js';

interface Bucket {
  count: number;
  resetAt: number;
}

/** Простой in-memory ограничитель частоты запросов (защита от перебора паролей и спама заказами). */
export function rateLimit(opts: { windowMs: number; max: number; message?: string }) {
  const buckets = new Map<string, Bucket>();

  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now();
    const key = `${req.ip ?? 'unknown'}:${req.baseUrl}${req.path}`;
    let b = buckets.get(key);
    if (!b || b.resetAt <= now) {
      b = { count: 0, resetAt: now + opts.windowMs };
      buckets.set(key, b);
    }
    b.count++;
    if (buckets.size > 5000) {
      for (const [k, v] of buckets) if (v.resetAt <= now) buckets.delete(k);
    }
    if (b.count > opts.max) {
      res.setHeader('Retry-After', String(Math.ceil((b.resetAt - now) / 1000)));
      return next(new HttpError(429, opts.message ?? 'Слишком много запросов. Попробуйте позже.'));
    }
    next();
  };
}
