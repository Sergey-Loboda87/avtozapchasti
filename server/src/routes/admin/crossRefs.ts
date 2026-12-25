import { Router } from 'express';
import type { Db } from '../../db.js';
import { HttpError } from '../../errors.js';
import { authRequired, requireRole } from '../../middleware/auth.js';
import { createCrossRef, deleteCrossRef, listCrossRefs } from '../../services/crossRefs.js';

/**
 * Справочник кроссов OEM-номеров для рабочего места менеджера:
 * список с поиском, сохранение связи OEM ↔ аналог, удаление.
 * Доступно администратору и менеджеру.
 */
export function createAdminCrossRefsRouter(db: Db): Router {
  const router = Router();
  router.use(authRequired, requireRole('admin', 'manager'));

  router.get('/cross-refs', async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q : undefined;
    const page = Number(req.query.page);
    const limit = Number(req.query.limit);
    res.json(
      await listCrossRefs(db, {
        q,
        page: Number.isFinite(page) ? page : undefined,
        limit: Number.isFinite(limit) ? limit : undefined,
      }),
    );
  });

  router.post('/cross-refs', async (req, res) => {
    const created = await createCrossRef(db, req.body ?? {}, req.user?.username ?? null);
    res.status(201).json(created);
  });

  router.delete('/cross-refs/:id', async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, 'Некорректный id кросса');
    const ok = await deleteCrossRef(db, id);
    if (!ok) throw new HttpError(404, 'Кросс не найден');
    res.status(204).end();
  });

  return router;
}
