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
  searchProductsByOem,
  suggestPartNames,
} from '../services/catalog.js';
import { searchProductsByPart, selectByVin } from '../services/selection.js';
import { unifiedSearch } from '../services/unifiedSearch.js';

function optionalPositiveId(v: unknown, what: string): number | null {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw new HttpError(400, `Некорректный ${what}`);
  return n;
}

/** Публичные маршруты каталога, подбора и справочников. */
export function createCatalogRouter(db: Db): Router {
  const router = Router();

  // ------------------- Единый поиск (номер детали / кузов / VIN) -------------
  // В стиле онлайн-каталога: одна строка — артикул/OEM, VIN, номер кузова или название.
  router.get(
    '/search',
    rateLimit({ windowMs: 60 * 1000, max: 180, message: 'Слишком много запросов поиска. Подождите минуту.' }),
    async (req, res) => {
      const q = typeof req.query.q === 'string' ? req.query.q : '';
      const part = typeof req.query.part === 'string' ? req.query.part : '';
      const catalog = req.query.catalog === '1' || req.query.catalog === 'true';
      const brandsRaw = typeof req.query.brands === 'string' ? req.query.brands : '';
      const brands = brandsRaw
        .split(',')
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isInteger(n) && n > 0);
      const page = typeof req.query.page === 'string' ? Number(req.query.page) : undefined;
      const limit = typeof req.query.limit === 'string' ? Number(req.query.limit) : undefined;
      res.json(
        await unifiedSearch(db, {
          q,
          part,
          brands,
          categoryId: optionalPositiveId(req.query.category, 'id категории'),
          catalog,
          page: Number.isFinite(page) ? page : undefined,
          limit: Number.isFinite(limit) ? limit : undefined,
          modId: optionalPositiveId(req.query.mod, 'id модификации'),
          chassisId: optionalPositiveId(req.query.chassis, 'id кода кузова'),
        }),
      );
    },
  );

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
      // Принимаем «vin» (историческое имя) или «query»: VIN (17 символов) либо номер кузова (NZE141-6012345)
      const vin = req.body?.vin ?? req.body?.query;
      let modId: number | null = null;
      if (req.body?.modId !== undefined && req.body?.modId !== null && req.body?.modId !== '') {
        modId = Number(req.body.modId);
        if (!Number.isInteger(modId) || modId <= 0) throw new HttpError(400, 'Некорректный id модификации');
      }
      let chassisId: number | null = null;
      if (req.body?.chassisId !== undefined && req.body?.chassisId !== null && req.body?.chassisId !== '') {
        chassisId = Number(req.body.chassisId);
        if (!Number.isInteger(chassisId) || chassisId <= 0) throw new HttpError(400, 'Некорректный id кода кузова');
      }
      // наименование запчасти рядом с номером кузова/VIN: выводим OEM-номера подходящих товаров
      const rawPart = req.body?.part ?? req.body?.partName ?? req.body?.partQuery;
      let part: string | null = null;
      if (rawPart !== undefined && rawPart !== null) {
        part = String(rawPart).trim();
        if (part.length > 120) throw new HttpError(400, 'Наименование запчасти длиннее 120 символов', undefined, 'INVALID_PART');
      }
      res.json(await selectByVin(db, vin, modId, chassisId, part));
    },
  );

  // ----------------- Подсказки наименования запчасти из каталога --------------
  router.get('/selection/part-suggest', async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    res.json(await suggestPartNames(db, q));
  });

  // --------------- Поиск только по наименованию запчасти (без номера) -----------
  router.get(
    '/selection/part',
    rateLimit({ windowMs: 60 * 1000, max: 120, message: 'Слишком много запросов поиска. Подождите минуту.' }),
    async (req, res) => {
      const q = typeof req.query.q === 'string' ? req.query.q : '';
      res.json(await searchProductsByPart(db, q));
    },
  );

  // --------------------- Подбор по OEM-номеру из каталога ---------------------
  // Шаг регламента: номер кузова → каталог производителя → OEM-номер → поиск товаров и аналогов.
  router.get(
    '/selection/oem',
    rateLimit({ windowMs: 60 * 1000, max: 120, message: 'Слишком много запросов поиска. Подождите минуту.' }),
    async (req, res) => {
      const q = typeof req.query.q === 'string' ? req.query.q : '';
      res.json(await searchProductsByOem(db, q));
    },
  );

  return router;
}
