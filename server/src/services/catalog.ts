import type { Db, Queryable } from '../db.js';
import { HttpError } from '../errors.js';
import type { ModInfo, Product } from '../types.js';

export const PRODUCT_SELECT = `
  SELECT p.id, p.article, p.name,
         p.brand_id AS "brandId", b.name AS "brandName",
         p.category_id AS "categoryId", c.name AS "categoryName",
         p.price::float8 AS price, p.stock, p.description,
         p.oem_number AS "oemNumber", p.image_url AS "imageUrl",
         p.created_at AS "createdAt", p.updated_at AS "updatedAt"
  FROM products p
  JOIN brands b ON b.id = p.brand_id
  JOIN categories c ON c.id = p.category_id
`;

export function mapProduct(r: any): Product {
  return {
    id: r.id,
    article: r.article,
    name: r.name,
    brandId: r.brandId,
    brandName: r.brandName,
    categoryId: r.categoryId,
    categoryName: r.categoryName,
    price: Number(r.price),
    stock: r.stock,
    description: r.description,
    oemNumber: r.oemNumber,
    imageUrl: r.imageUrl,
    createdAt: r.createdAt instanceof Date ? r.createdAt.toISOString() : r.createdAt,
    updatedAt: r.updatedAt instanceof Date ? r.updatedAt.toISOString() : r.updatedAt,
  };
}

export const MOD_SELECT = `
  SELECT m.id, mo.make_id AS "makeId", mk.name AS "makeName",
         m.model_id AS "modelId", mo.name AS "modelName",
         m.year_from AS "yearFrom", m.year_to AS "yearTo",
         m.engine, m.transmission, m.other_specs AS "otherSpecs"
  FROM cars_mods m
  JOIN cars_models mo ON mo.id = m.model_id
  JOIN cars_makes mk ON mk.id = mo.make_id
`;

export interface ProductQuery {
  q?: string;
  categoryId?: number | null;
  brandId?: number | null;
  priceMin?: number | null;
  priceMax?: number | null;
  inStock?: boolean;
  sort?: string;
  page?: number;
  limit?: number;
}

export function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, '\\$&');
}

export function buildProductFilters(q: ProductQuery, params: unknown[]): string[] {
  const where: string[] = [];
  const add = (v: unknown): string => {
    params.push(v);
    return `$${params.length}`;
  };
  if (q.q && q.q.trim()) {
    const p = add(`%${escapeLike(q.q.trim())}%`);
    where.push(`(p.article ILIKE ${p} ESCAPE '\\' OR p.name ILIKE ${p} ESCAPE '\\' OR COALESCE(p.oem_number, '') ILIKE ${p} ESCAPE '\\')`);
  }
  if (q.categoryId) {
    const p = add(q.categoryId);
    where.push(`p.category_id IN (
      WITH RECURSIVE sub AS (
        SELECT id FROM categories WHERE id = ${p}
        UNION ALL
        SELECT c.id FROM categories c JOIN sub s ON c.parent_id = s.id
      ) SELECT id FROM sub)`);
  }
  if (q.brandId) where.push(`p.brand_id = ${add(q.brandId)}`);
  if (q.priceMin !== null && q.priceMin !== undefined) where.push(`p.price >= ${add(q.priceMin)}`);
  if (q.priceMax !== null && q.priceMax !== undefined) where.push(`p.price <= ${add(q.priceMax)}`);
  if (q.inStock) where.push('p.stock > 0');
  return where;
}

function orderBy(sort?: string): string {
  switch (sort) {
    case 'name_desc':
      return 'p.name DESC';
    case 'price_asc':
      return 'p.price ASC, p.name ASC';
    case 'price_desc':
      return 'p.price DESC, p.name ASC';
    case 'new':
      return 'p.created_at DESC, p.id DESC';
    case 'stock':
      return '(p.stock > 0) DESC, p.stock DESC, p.name ASC';
    case 'name':
      return 'p.name ASC';
    default:
      return '(p.stock > 0) DESC, p.name ASC';
  }
}

export async function listProducts(
  db: Queryable,
  q: ProductQuery,
): Promise<{ items: Product[]; total: number; page: number; limit: number; pages: number }> {
  const page = Math.max(1, Math.floor(q.page ?? 1) || 1);
  const limit = Math.min(100, Math.max(1, Math.floor(q.limit ?? 24) || 24));
  const params: unknown[] = [];
  const where = buildProductFilters(q, params);
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const countRes = await db.query<{ total: number }>(
    `SELECT COUNT(*)::int AS total FROM products p ${whereSql}`,
    params,
  );
  const total = countRes.rows[0]?.total ?? 0;

  const limitP = params.length + 1;
  const offsetP = params.length + 2;
  const rows = await db.query(
    `${PRODUCT_SELECT} ${whereSql} ORDER BY ${orderBy(q.sort)} LIMIT $${limitP} OFFSET $${offsetP}`,
    [...params, limit, (page - 1) * limit],
  );
  return { items: rows.rows.map(mapProduct), total, page, limit, pages: Math.max(1, Math.ceil(total / limit)) };
}

export interface ProductDetail extends Product {
  applicability: {
    mods: (ModInfo & { applicabilityId: number; priority: number })[];
    vinRanges: { id: number; prefix: string; prefixTo: string | null; priority: number }[];
  };
}

export async function getProductDetail(db: Queryable, id: number): Promise<ProductDetail | null> {
  const res = await db.query(`${PRODUCT_SELECT} WHERE p.id = $1`, [id]);
  if (!res.rows.length) return null;
  const product = mapProduct(res.rows[0]);

  const modRows = await db.query(
    `SELECT a.id AS "applicabilityId", a.priority, m.id, mo.make_id AS "makeId", mk.name AS "makeName",
            m.model_id AS "modelId", mo.name AS "modelName", m.year_from AS "yearFrom", m.year_to AS "yearTo",
            m.engine, m.transmission, m.other_specs AS "otherSpecs"
     FROM product_car_applicability a
     JOIN cars_mods m ON m.id = a.car_mod_id
     JOIN cars_models mo ON mo.id = m.model_id
     JOIN cars_makes mk ON mk.id = mo.make_id
     WHERE a.product_id = $1 AND a.car_mod_id IS NOT NULL
     ORDER BY mk.name, mo.name, m.year_from NULLS FIRST, m.year_to NULLS FIRST, m.engine NULLS FIRST`,
    [id],
  );
  const vinRows = await db.query(
    `SELECT id, vin_prefix AS prefix, vin_prefix_to AS "prefixTo", priority
     FROM product_car_applicability
     WHERE product_id = $1 AND vin_prefix IS NOT NULL
     ORDER BY vin_prefix, vin_prefix_to`,
    [id],
  );

  return {
    ...product,
    applicability: {
      mods: modRows.rows.map((r) => ({
        applicabilityId: r.applicabilityId,
        priority: r.priority,
        id: r.id,
        makeId: r.makeId,
        makeName: r.makeName,
        modelId: r.modelId,
        modelName: r.modelName,
        yearFrom: r.yearFrom,
        yearTo: r.yearTo,
        engine: r.engine,
        transmission: r.transmission,
        otherSpecs: r.otherSpecs,
      })),
      vinRanges: vinRows.rows.map((r) => ({ id: r.id, prefix: r.prefix, prefixTo: r.prefixTo, priority: r.priority })),
    },
  };
}

/** Товары, подходящие к модификации (подбор по марке/модели). */
export async function listModProducts(
  db: Queryable,
  modId: number,
  q: ProductQuery,
): Promise<{ items: Product[]; total: number }> {
  const params: unknown[] = [modId];
  // Товары, привязанные к «универсальной» модификации модели (все годы/двигатели), подходят к любой её модификации
  const modFamily = `(a.car_mod_id = $1 OR a.car_mod_id IN (
      SELECT w.id FROM cars_mods w
      WHERE w.model_id = (SELECT model_id FROM cars_mods WHERE id = $1)
        AND w.year_from IS NULL AND w.year_to IS NULL AND w.engine IS NULL AND w.transmission IS NULL AND w.other_specs IS NULL))`;
  const where = [modFamily, ...buildProductFilters(q, params)];
  const whereSql = `WHERE ${where.join(' AND ')}`;
  const countRes = await db.query<{ total: number }>(
    `SELECT COUNT(DISTINCT p.id)::int AS total
     FROM products p JOIN product_car_applicability a ON a.product_id = p.id ${whereSql}`,
    params,
  );
  const rows = await db.query(
    `SELECT DISTINCT ON (p.id) p.id, p.article, p.name,
        p.brand_id AS "brandId", b.name AS "brandName",
        p.category_id AS "categoryId", c.name AS "categoryName",
        p.price::float8 AS price, p.stock, p.description,
        p.oem_number AS "oemNumber", p.image_url AS "imageUrl",
        p.created_at AS "createdAt", p.updated_at AS "updatedAt"
     FROM products p
     JOIN product_car_applicability a ON a.product_id = p.id
     JOIN brands b ON b.id = p.brand_id
     JOIN categories c ON c.id = p.category_id
     ${whereSql}
     ORDER BY p.id, p.name`,
    params,
  );
  // Сортировка результата в памяти (набор для одной модификации обычно невелик)
  const items = rows.rows.map(mapProduct);
  const sort = q.sort ?? 'default';
  items.sort((x, y) => {
    switch (sort) {
      case 'price_asc':
        return x.price - y.price || x.name.localeCompare(y.name, 'ru');
      case 'price_desc':
        return y.price - x.price || x.name.localeCompare(y.name, 'ru');
      case 'name':
        return x.name.localeCompare(y.name, 'ru');
      case 'new':
        return String(y.createdAt).localeCompare(String(x.createdAt));
      case 'stock':
        return Number(y.stock > 0) - Number(x.stock > 0) || y.stock - x.stock || x.name.localeCompare(y.name, 'ru');
      default:
        return Number(y.stock > 0) - Number(x.stock > 0) || x.name.localeCompare(y.name, 'ru');
    }
  });
  return { items, total: countRes.rows[0]?.total ?? 0 };
}

// ------------------------------ Справочники --------------------------------

export async function listMakes(db: Queryable) {
  const res = await db.query<{ id: number; name: string }>('SELECT id, name FROM cars_makes ORDER BY name');
  return res.rows;
}

export async function listModels(db: Queryable, makeId: number) {
  const res = await db.query<{ id: number; name: string }>(
    'SELECT id, name FROM cars_models WHERE make_id = $1 ORDER BY name',
    [makeId],
  );
  return res.rows;
}

export async function listMods(db: Queryable, modelId: number): Promise<ModInfo[]> {
  const res = await db.query(`${MOD_SELECT} WHERE m.model_id = $1
    ORDER BY m.year_from NULLS FIRST, m.year_to NULLS FIRST, m.engine NULLS FIRST, m.transmission NULLS FIRST, m.id`, [modelId]);
  return res.rows as ModInfo[];
}

export async function getMod(db: Queryable, modId: number): Promise<ModInfo | null> {
  const res = await db.query(`${MOD_SELECT} WHERE m.id = $1`, [modId]);
  return (res.rows[0] as ModInfo) ?? null;
}

export async function listBrands(db: Queryable) {
  const res = await db.query<{ id: number; name: string }>('SELECT id, name FROM brands ORDER BY name');
  return res.rows;
}

export interface CategoryNode {
  id: number;
  name: string;
  parentId: number | null;
  /** Количество товаров в категории с учётом подкатегорий */
  productCount: number;
  children: CategoryNode[];
}

export async function listCategoryTree(db: Queryable): Promise<CategoryNode[]> {
  const res = await db.query<{ id: number; name: string; parent_id: number | null }>(
    'SELECT id, name, parent_id FROM categories ORDER BY name',
  );
  const map = new Map<number, CategoryNode>();
  for (const r of res.rows) map.set(r.id, { id: r.id, name: r.name, parentId: r.parent_id, productCount: 0, children: [] });
  const roots: CategoryNode[] = [];
  for (const node of map.values()) {
    if (node.parentId && map.has(node.parentId)) map.get(node.parentId)!.children.push(node);
    else roots.push(node);
  }
  // Количество товаров: суммируем по категории и всем её подкатегориям
  const countRes = await db.query<{ category_id: number; c: number }>(
    'SELECT category_id, COUNT(*)::int AS c FROM products GROUP BY category_id',
  );
  const direct = new Map<number, number>(countRes.rows.map((r) => [r.category_id, r.c]));
  const sum = (node: CategoryNode): number => {
    let total = direct.get(node.id) ?? 0;
    for (const child of node.children) total += sum(child);
    node.productCount = total;
    return total;
  };
  roots.forEach(sum);
  return roots;
}

export function parseProductQuery(query: Record<string, unknown>): ProductQuery {
  const num = (v: unknown): number | null => {
    if (v === undefined || v === null || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };
  return {
    q: typeof query.q === 'string' ? query.q : undefined,
    categoryId: num(query.categoryId),
    brandId: num(query.brandId),
    priceMin: num(query.priceMin),
    priceMax: num(query.priceMax),
    inStock: query.inStock === '1' || query.inStock === 'true',
    sort: typeof query.sort === 'string' ? query.sort : undefined,
    page: num(query.page) ?? 1,
    limit: num(query.limit) ?? 24,
  };
}

export function requireId(raw: unknown, what = 'идентификатор'): number {
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) throw new HttpError(400, `Некорректный ${what}`);
  return n;
}
