import { Router } from 'express';
import type { Db, Queryable } from '../../db.js';
import { HttpError } from '../../errors.js';
import { authRequired, requireRole } from '../../middleware/auth.js';
import { cleanText } from '../../services/applicability.js';
import { syncOemRefsForProducts } from '../../services/oemRefs.js';
import { getProductDetail, requireId } from '../../services/catalog.js';
import { normalizeArticle } from '../../services/importer.js';
import { normalizeChassisCode } from '../../services/bodyNumber.js';

export interface ApplicabilityRowInput {
  carModId?: number | string | null;
  vinPrefix?: string | null;
  vinPrefixTo?: string | null;
  chassisCode?: string | null;
  priority?: number | string | null;
}

const VIN_PREFIX_RE = /^[A-HJ-NPR-Z0-9]{3,11}$/;

/** Валидация и нормализация строк применимости для ручного редактирования. */
export async function normalizeApplicabilityRows(
  tx: Queryable,
  raw: unknown,
): Promise<{ carModId: number | null; vinPrefix: string | null; vinPrefixTo: string | null; chassisCode: string | null; priority: number }[]> {
  if (!Array.isArray(raw)) throw new HttpError(400, 'applicability должен быть массивом');
  if (raw.length > 500) throw new HttpError(400, 'Слишком много строк применимости (максимум 500)');
  const errors: string[] = [];
  const out: { carModId: number | null; vinPrefix: string | null; vinPrefixTo: string | null; chassisCode: string | null; priority: number }[] = [];
  const seen = new Set<string>();

  for (let i = 0; i < raw.length; i++) {
    const r = (raw[i] ?? {}) as ApplicabilityRowInput;
    const label = `Строка применимости №${i + 1}`;
    let carModId: number | null = null;
    let vinPrefix: string | null = null;
    let vinPrefixTo: string | null = null;
    let chassisCode: string | null = null;
    let priority = 0;

    if (r.priority !== undefined && r.priority !== null && r.priority !== '') {
      priority = Number(r.priority);
      if (!Number.isInteger(priority) || priority < -1000 || priority > 1000) {
        errors.push(`${label}: приоритет должен быть целым числом от -1000 до 1000`);
        continue;
      }
    }
    if (r.carModId !== undefined && r.carModId !== null && r.carModId !== '') {
      carModId = Number(r.carModId);
      if (!Number.isInteger(carModId) || carModId <= 0) {
        errors.push(`${label}: некорректный id модификации`);
        continue;
      }
    }
    if (r.vinPrefix !== undefined && r.vinPrefix !== null && String(r.vinPrefix).trim() !== '') {
      vinPrefix = String(r.vinPrefix).trim().toUpperCase().replace(/\s+/g, '');
      if (!VIN_PREFIX_RE.test(vinPrefix)) {
        errors.push(`${label}: VIN-префикс «${vinPrefix}» должен состоять из 3–11 символов (A-Z, 0-9, без I, O, Q)`);
        continue;
      }
      if (r.vinPrefixTo !== undefined && r.vinPrefixTo !== null && String(r.vinPrefixTo).trim() !== '') {
        vinPrefixTo = String(r.vinPrefixTo).trim().toUpperCase().replace(/\s+/g, '');
        if (!VIN_PREFIX_RE.test(vinPrefixTo) || vinPrefixTo.length !== vinPrefix.length) {
          errors.push(`${label}: конец диапазона должен быть той же длины, что и начало (${vinPrefix.length} символов)`);
          continue;
        }
        if (vinPrefixTo < vinPrefix) {
          errors.push(`${label}: начало диапазона больше конца`);
          continue;
        }
      }
    }
    if (r.chassisCode !== undefined && r.chassisCode !== null && String(r.chassisCode).trim() !== '') {
      chassisCode = normalizeChassisCode(r.chassisCode);
      if (!chassisCode) {
        errors.push(`${label}: некорректный код кузова «${String(r.chassisCode)}» (например NZE141 или BNR34)`);
        continue;
      }
    }
    if (carModId === null && vinPrefix === null && chassisCode === null) {
      errors.push(`${label}: укажите модификацию, VIN-префикс или код кузова`);
      continue;
    }
    const key = `${carModId ?? ''}|${vinPrefix ?? ''}|${vinPrefixTo ?? ''}|${chassisCode ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ carModId, vinPrefix, vinPrefixTo, chassisCode, priority });
  }
  if (errors.length) throw new HttpError(400, errors.join('; '));

  // Проверяем существование модификаций
  const modIds = [...new Set(out.filter((r) => r.carModId).map((r) => r.carModId!))];
  if (modIds.length) {
    const res = await tx.query<{ id: number }>('SELECT id FROM cars_mods WHERE id = ANY($1::int[])', [modIds]);
    const found = new Set(res.rows.map((r) => r.id));
    const missing = modIds.filter((id) => !found.has(id));
    if (missing.length) throw new HttpError(400, `Модификации не найдены: ${missing.join(', ')}`);
  }
  return out;
}

async function replaceApplicability(tx: Queryable, productId: number, rows: Awaited<ReturnType<typeof normalizeApplicabilityRows>>) {
  // производные записи (source='derived', автоопределение по названию) не трогаем — их пересчитывает отдельный скрипт/импорт
  await tx.query("DELETE FROM product_car_applicability WHERE product_id = $1 AND source <> 'derived'", [productId]);
  for (const r of rows) {
    await tx.query(
      'INSERT INTO product_car_applicability (product_id, car_mod_id, vin_prefix, vin_prefix_to, priority, chassis_code) VALUES ($1, $2, $3, $4, $5, $6)',
      [productId, r.carModId, r.vinPrefix, r.vinPrefixTo, r.priority, r.chassisCode],
    );
  }
}

interface ProductFields {
  article?: string;
  name?: string;
  brand_id?: number;
  category_id?: number;
  price?: number;
  stock?: number;
  description?: string | null;
  oem_number?: string | null;
  image_url?: string | null;
}

async function validateProductBody(tx: Queryable, body: any, partial: boolean): Promise<ProductFields> {
  const errors: string[] = [];
  const out: ProductFields = {};
  const has = (k: string) => body && Object.prototype.hasOwnProperty.call(body, k) && body[k] !== undefined;

  if (!partial || has('article')) {
    const article = normalizeArticle(body?.article);
    if (!article) errors.push('Укажите артикул');
    else if (article.length > 150) errors.push('Артикул длиннее 150 символов');
    else out.article = article;
  }
  if (!partial || has('name')) {
    const name = cleanText(body?.name);
    if (!name) errors.push('Укажите наименование');
    else if (name.length > 255) errors.push('Наименование длиннее 255 символов');
    else out.name = name;
  }
  if (!partial || has('brandId')) {
    const brandId = Number(body?.brandId);
    if (!Number.isInteger(brandId) || brandId <= 0) errors.push('Выберите производителя');
    else {
      const r = await tx.query('SELECT 1 FROM brands WHERE id = $1', [brandId]);
      if (!r.rows.length) errors.push('Производитель не найден');
      else out.brand_id = brandId;
    }
  }
  if (!partial || has('categoryId')) {
    const categoryId = Number(body?.categoryId);
    if (!Number.isInteger(categoryId) || categoryId <= 0) errors.push('Выберите категорию');
    else {
      const r = await tx.query('SELECT 1 FROM categories WHERE id = $1', [categoryId]);
      if (!r.rows.length) errors.push('Категория не найдена');
      else out.category_id = categoryId;
    }
  }
  if (!partial || has('price')) {
    const price = Number(body?.price);
    if (body?.price === '' || body?.price === null || !Number.isFinite(price)) errors.push('Укажите цену числом');
    else if (price < 0 || price > 99_999_999.99) errors.push('Цена должна быть от 0 до 99 999 999.99');
    else out.price = Math.round(price * 100) / 100;
  }
  if (!partial || has('stock')) {
    const stock = Number(body?.stock);
    if (body?.stock === '' || body?.stock === null || !Number.isInteger(stock)) errors.push('Остаток должен быть целым числом');
    else if (stock < 0 || stock > 2_000_000_000) errors.push('Остаток должен быть от 0 до 2 000 000 000');
    else out.stock = stock;
  }
  if (has('description')) {
    const d = body.description === null ? '' : String(body.description).trim();
    if (d.length > 10000) errors.push('Описание длиннее 10000 символов');
    else out.description = d || null;
  }
  if (has('oemNumber')) {
    const o = cleanText(body.oemNumber);
    if (o.length > 120) errors.push('OEM-номер длиннее 120 символов');
    else out.oem_number = o || null;
  }
  if (has('imageUrl')) {
    const u = String(body.imageUrl ?? '').trim();
    if (u.length > 500) errors.push('Ссылка на изображение длиннее 500 символов');
    else if (u && !/^(https?:\/\/|\/)/i.test(u)) errors.push('Ссылка на изображение должна начинаться с http(s):// или /');
    else out.image_url = u || null;
  }
  if (errors.length) throw new HttpError(400, errors.join('; '));
  return out;
}

export function createAdminProductsRouter(db: Db): Router {
  const router = Router();
  router.use(authRequired, requireRole('admin', 'manager'));

  router.post('/products', async (req, res) => {
    const body = req.body ?? {};
    const product = await db.tx(async (tx) => {
      const f = await validateProductBody(tx, body, false);
      const ins = await tx.query<{ id: number }>(
        `INSERT INTO products (article, name, brand_id, category_id, price, stock, description, oem_number, image_url)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
        [f.article, f.name, f.brand_id, f.category_id, f.price, f.stock, f.description ?? null, f.oem_number ?? null, f.image_url ?? null],
      ).catch((err: any) => {
        if (err?.code === '23505') throw new HttpError(409, `Товар с артикулом «${f.article}» уже существует`);
        throw err;
      });
      const id = ins.rows[0].id;
      if (body.applicability !== undefined) {
        const rows = await normalizeApplicabilityRows(tx, body.applicability);
        await replaceApplicability(tx, id, rows);
      }
      await syncOemRefsForProducts(tx, [id]);
      return getProductDetail(tx, id);
    });
    res.status(201).json(product);
  });

  router.put('/products/:id', async (req, res) => {
    const id = requireId(req.params.id, 'id товара');
    const body = req.body ?? {};
    const product = await db.tx(async (tx) => {
      const exists = await tx.query('SELECT 1 FROM products WHERE id = $1', [id]);
      if (!exists.rows.length) throw new HttpError(404, 'Товар не найден');
      const f = await validateProductBody(tx, body, true);
      const keys = Object.keys(f) as (keyof ProductFields)[];
      if (!keys.length && body.applicability === undefined) throw new HttpError(400, 'Нет полей для обновления');
      if (keys.length) {
        const sets = keys.map((k, i) => `${k} = $${i + 1}`);
        await tx.query(`UPDATE products SET ${sets.join(', ')}, updated_at = now() WHERE id = $${keys.length + 1}`, [
          ...keys.map((k) => f[k]),
          id,
        ]).catch((err: any) => {
          if (err?.code === '23505') throw new HttpError(409, `Товар с артикулом «${f.article}» уже существует`);
          throw err;
        });
      }
      if (body.applicability !== undefined) {
        const rows = await normalizeApplicabilityRows(tx, body.applicability);
        await replaceApplicability(tx, id, rows);
      }
      await syncOemRefsForProducts(tx, [id]);
      return getProductDetail(tx, id);
    });
    res.json(product);
  });

  router.delete('/products/:id', authRequired, requireRole('admin'), async (req, res) => {
    const id = requireId(req.params.id, 'id товара');
    const del = await db.query('DELETE FROM products WHERE id = $1', [id]);
    if (!del.rowCount) throw new HttpError(404, 'Товар не найден');
    res.status(204).end();
  });

  return router;
}
