import { Router } from 'express';
import type { Db } from '../db.js';
import { HttpError } from '../errors.js';
import { rateLimit } from '../middleware/rateLimit.js';
import {
  getMod,
  getProductDetail,
  listBrands,
  listCategoryTree,
  listMakes,
  listModProducts,
  listModels,
  listMods,
  listProducts,
  parseProductQuery,
  requireId,
} from '../services/catalog.js';
import { selectByVin } from '../services/selection.js';

/** Публичные маршруты каталога, подбора и справочников. */
export function createCatalogRouter(db: Db): Router {
  const router = Router();

  // ------------------------------- Каталог ---------------------------------
  router.get('/products', async (req, res) => {
    res.json(await listProducts(db, parseProductQuery(req.query as Record<string, unknown>)));
  });

  router.get('/products/:id', async (req, res) => {
    const product = await getProductDetail(db, requireId(req.params.id, 'id товара'));
    if (!product) throw new HttpError(404, 'Товар не найден');
    res.json(product);
  });

  router.get('/brands', async (_req, res) => {
    res.json({ items: await listBrands(db) });
  });

  router.get('/categories', async (_req, res) => {
    res.json({ items: await listCategoryTree(db) });
  });

  // --------------------------- Справочник авто ------------------------------
  router.get('/catalog/makes', async (_req, res) => {
    res.json({ items: await listMakes(db) });
  });

  router.get('/catalog/makes/:makeId/models', async (req, res) => {
    const makeId = requireId(req.params.makeId, 'id марки');
    res.json({ items: await listModels(db, makeId) });
  });

  router.get('/catalog/models/:modelId/mods', async (req, res) => {
    const modelId = requireId(req.params.modelId, 'id модели');
    res.json({ items: await listMods(db, modelId) });
  });

  router.get('/catalog/mods/:modId', async (req, res) => {
    const mod = await getMod(db, requireId(req.params.modId, 'id модификации'));
    if (!mod) throw new HttpError(404, 'Модификация не найдена');
    res.json(mod);
  });

  // ------------------------- Подбор по модификации --------------------------
  router.get('/selection/mods/:modId/products', async (req, res) => {
    const modId = requireId(req.params.modId, 'id модификации');
    const mod = await getMod(db, modId);
    if (!mod) throw new HttpError(404, 'Модификация не найдена');
    const result = await listModProducts(db, modId, parseProductQuery(req.query as Record<string, unknown>));
    res.json({ mod, ...result });
  });

  // ----------------------------- Подбор по VIN ------------------------------
  router.post(
    '/selection/vin',
    rateLimit({ windowMs: 60 * 1000, max: 120, message: 'Слишком много запросов подбора. Подождите минуту.' }),
    async (req, res) => {
      const vin = req.body?.vin;
      let modId: number | null = null;
      if (req.body?.modId !== undefined && req.body?.modId !== null && req.body?.modId !== '') {
        modId = Number(req.body.modId);
        if (!Number.isInteger(modId) || modId <= 0) throw new HttpError(400, 'Некорректный id модификации');
      }
      res.json(await selectByVin(db, vin, modId));
    },
  );

  return router;
}
