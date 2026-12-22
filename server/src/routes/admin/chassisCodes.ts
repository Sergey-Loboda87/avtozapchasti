import { Router } from 'express';
import type { Db } from '../../db.js';
import { HttpError } from '../../errors.js';
import { authRequired, requireRole } from '../../middleware/auth.js';
import { cleanText } from '../../services/applicability.js';
import {
  deleteChassisCode,
  getChassisById,
  listChassisCodes,
  upsertChassisCode,
  validateChassisInput,
} from '../../services/chassisCodes.js';

/**
 * Управление справочником кодов кузова (frame / chassis number).
 * Поиск и просмотр — admin и manager; добавление/удаление — admin и manager (контентная операция).
 */
export function createAdminChassisCodesRouter(db: Db): Router {
  const router = Router();
  router.use(authRequired, requireRole('admin', 'manager'));

  router.get('/chassis-codes', async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q : undefined;
    const page = Math.max(1, Math.floor(Number(req.query.page)) || 1);
    const limit = Math.min(200, Math.max(1, Math.floor(Number(req.query.limit)) || 50));
    res.json(await listChassisCodes(db, { q, page, limit }));
  });

  router.post('/chassis-codes', async (req, res) => {
    const body = req.body ?? {};
    const v = validateChassisInput(body);
    const errors = [...v.errors];
    const makeName = cleanText(body.makeName).slice(0, 100);
    const modelName = cleanText(body.modelName).slice(0, 150);
    if (!makeName) errors.push('Укажите марку');
    if (!modelName) errors.push('Укажите модель');
    if (errors.length) throw new HttpError(400, errors.join('; '));

    const exists = (
      await db.query('SELECT id FROM car_chassis_codes WHERE lower(code) = lower($1) AND lower(make_name) = lower($2)', [
        v.code,
        makeName,
      ])
    ).rows[0];
    if (exists) throw new HttpError(409, `Код кузова ${v.code} для марки ${makeName} уже есть в справочнике`);

    const created = await db.tx((tx) =>
      upsertChassisCode(tx, {
        code: v.code,
        makeName,
        modelName,
        generation: cleanText(body.generation) || null,
        variant: cleanText(body.variant) || null,
        yearFrom: v.yearFrom,
        yearTo: v.yearTo,
        aliases: v.aliases,
        confidence: 'manual',
        source: 'Вручную (админка)',
        sourceUrl: null,
        license: null,
      }),
    );
    res.status(201).json(await getChassisById(db, created.id));
  });

  router.delete('/chassis-codes/:id', async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, 'Некорректный id кода кузова');
    const ok = await deleteChassisCode(db, id);
    if (!ok) throw new HttpError(404, 'Код кузова не найден');
    res.status(204).end();
  });

  return router;
}
