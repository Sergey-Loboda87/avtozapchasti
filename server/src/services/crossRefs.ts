/**
 * Справочник кроссов OEM-номеров: связи «оригинальный номер ↔ аналог/замена».
 *
 * Заполняется менеджером в рабочем месте подбора: OEM-номер из каталога → поиск
 * аналогов во внешних каталогах → сохранение связки. По этим связям поиск по OEM
 * находит товары нашей базы, даже если самого номера в прайсах нет.
 */
import type { Queryable } from '../db.js';
import { HttpError } from '../errors.js';
import { normalizeOemNumber } from './oemRefs.js';

function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, '\\$&');
}

export type CrossRefRelation = 'analog' | 'supersedes' | 'superseded_by';

export const CROSS_REF_RELATIONS: CrossRefRelation[] = ['analog', 'supersedes', 'superseded_by'];

export interface CrossRefInfo {
  id: number;
  oemNumber: string;
  oemNorm: string;
  crossNumber: string;
  crossNorm: string;
  crossBrand: string | null;
  crossArticle: string | null;
  relation: CrossRefRelation;
  productId: number | null;
  productArticle: string | null;
  productName: string | null;
  note: string | null;
  createdBy: string | null;
  createdAt: string;
}

export interface CrossrefListResult {
  items: CrossRefInfo[];
  total: number;
  page: number;
  limit: number;
  pages: number;
}

export interface CrossRefInput {
  oemNumber?: unknown;
  crossNumber?: unknown;
  crossBrand?: unknown;
  crossArticle?: unknown;
  relation?: unknown;
  productId?: unknown;
  note?: unknown;
}

export interface ValidatedCrossRef {
  oemNumber: string;
  oemNorm: string;
  crossNumber: string;
  crossNorm: string;
  crossBrand: string | null;
  crossArticle: string | null;
  relation: CrossRefRelation;
  productId: number | null;
  note: string | null;
}

const NUMBER_RE = /^[A-Z0-9][A-Z0-9\-/. ]*$/;

function cleanNumber(raw: unknown): string {
  return String(raw ?? '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, ' ');
}

function cleanText(raw: unknown, max: number): string | null {
  const s = String(raw ?? '').trim();
  return s ? s.slice(0, max) : null;
}

/** Проверка и нормализация данных формы кросса. */
export function validateCrossRefInput(input: CrossRefInput): { value?: ValidatedCrossRef; errors: string[] } {
  const errors: string[] = [];
  const oemNumber = cleanNumber(input.oemNumber);
  const crossNumber = cleanNumber(input.crossNumber);
  const oemNorm = normalizeOemNumber(oemNumber);
  const crossNorm = normalizeOemNumber(crossNumber);

  if (oemNumber.length < 4 || oemNorm.length < 4) {
    errors.push('Укажите OEM-номер (не менее 4 букв и цифр)');
  } else if (oemNumber.length > 64 || !NUMBER_RE.test(oemNumber)) {
    errors.push('OEM-номер содержит недопустимые символы или слишком длинный');
  }
  if (crossNumber.length < 4 || crossNorm.length < 4) {
    errors.push('Укажите кросс-номер / аналог (не менее 4 букв и цифр)');
  } else if (crossNumber.length > 64 || !NUMBER_RE.test(crossNumber)) {
    errors.push('Кросс-номер содержит недопустимые символы или слишком длинный');
  }
  if (oemNorm.length >= 4 && oemNorm === crossNorm) {
    errors.push('OEM-номер и кросс-номер совпадают');
  }

  const relation = (String(input.relation ?? 'analog').trim() || 'analog') as CrossRefRelation;
  if (!CROSS_REF_RELATIONS.includes(relation)) errors.push('Некорректный тип связи');

  let productId: number | null = null;
  const rawProduct = input.productId;
  if (rawProduct !== undefined && rawProduct !== null && rawProduct !== '') {
    const n = Number(rawProduct);
    if (!Number.isInteger(n) || n <= 0) errors.push('Некорректный id товара');
    else productId = n;
  }

  if (errors.length) return { errors };
  return {
    errors,
    value: {
      oemNumber,
      oemNorm,
      crossNumber,
      crossNorm,
      crossBrand: cleanText(input.crossBrand, 150),
      crossArticle: cleanText(input.crossArticle, 150),
      relation,
      productId,
      note: cleanText(input.note, 300),
    },
  };
}

const CROSS_REF_SELECT = `
  SELECT c.id, c.oem_number AS "oemNumber", c.oem_norm AS "oemNorm",
         c.cross_number AS "crossNumber", c.cross_norm AS "crossNorm",
         c.cross_brand AS "crossBrand", c.cross_article AS "crossArticle",
         c.relation, c.product_id AS "productId",
         p.article AS "productArticle", p.name AS "productName",
         c.note, c.created_by AS "createdBy", c.created_at AS "createdAt"
  FROM oem_cross_refs c
  LEFT JOIN products p ON p.id = c.product_id
`;

function mapCrossRef(r: any): CrossRefInfo {
  return {
    id: r.id,
    oemNumber: r.oemNumber,
    oemNorm: r.oemNorm,
    crossNumber: r.crossNumber,
    crossNorm: r.crossNorm,
    crossBrand: r.crossBrand ?? null,
    crossArticle: r.crossArticle ?? null,
    relation: r.relation,
    productId: r.productId ?? null,
    productArticle: r.productArticle ?? null,
    productName: r.productName ?? null,
    note: r.note ?? null,
    createdBy: r.createdBy ?? null,
    createdAt: r.createdAt instanceof Date ? r.createdAt.toISOString() : r.createdAt,
  };
}

/** Все кроссы, в которых участвует номер (как оригинальный, так и кросс-номер). */
export async function getCrossRefsForNumber(db: Queryable, normalized: string): Promise<CrossRefInfo[]> {
  if (!normalized) return [];
  const res = await db.query(
    `${CROSS_REF_SELECT}
     WHERE c.oem_norm = $1 OR c.cross_norm = $1
     ORDER BY c.created_at DESC, c.id DESC`,
    [normalized],
  );
  return res.rows.map(mapCrossRef);
}

/** Список сохранённых кроссов с поиском по номерам, бренду и артикулу. */
export async function listCrossRefs(
  db: Queryable,
  opts: { q?: string; page?: number; limit?: number } = {},
): Promise<CrossrefListResult> {
  const page = Math.max(1, Math.floor(opts.page ?? 1) || 1);
  const limit = Math.min(200, Math.max(1, Math.floor(opts.limit ?? 50) || 50));
  const raw = String(opts.q ?? '').trim();
  const params: unknown[] = [];
  const where: string[] = [];
  if (raw) {
    const like = `%${escapeLike(raw)}%`;
    params.push(like);
    const pLike = `$${params.length}`;
    const norm = normalizeOemNumber(raw);
    const clauses = [
      `c.oem_number ILIKE ${pLike} ESCAPE '\\'`,
      `c.cross_number ILIKE ${pLike} ESCAPE '\\'`,
      `COALESCE(c.cross_brand, '') ILIKE ${pLike} ESCAPE '\\'`,
      `COALESCE(c.cross_article, '') ILIKE ${pLike} ESCAPE '\\'`,
    ];
    if (norm.length >= 2) {
      params.push(`%${escapeLike(norm)}%`);
      const pNorm = `$${params.length}`;
      clauses.push(`c.oem_norm LIKE ${pNorm} ESCAPE '\\'`, `c.cross_norm LIKE ${pNorm} ESCAPE '\\'`);
    }
    where.push(`(${clauses.join(' OR ')})`);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const totalRes = await db.query<{ c: number }>(
    `SELECT COUNT(*)::int AS c FROM oem_cross_refs c ${whereSql}`,
    params,
  );
  const total = totalRes.rows[0]?.c ?? 0;
  const offset = (page - 1) * limit;
  const itemsRes = await db.query(
    `${CROSS_REF_SELECT} ${whereSql}
     ORDER BY c.created_at DESC, c.id DESC
     LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, limit, offset],
  );
  return {
    items: itemsRes.rows.map(mapCrossRef),
    total,
    page,
    limit,
    pages: Math.max(1, Math.ceil(total / limit)),
  };
}

/** Сохранить связь OEM ↔ аналог. Дубликат пары с тем же типом — 409. */
export async function createCrossRef(
  db: Queryable,
  input: CrossRefInput,
  createdBy: string | null,
): Promise<CrossRefInfo> {
  const { value, errors } = validateCrossRefInput(input);
  if (!value) throw new HttpError(400, errors.join('; '), undefined, 'INVALID_CROSS_REF');

  if (value.productId !== null) {
    const product = await db.query('SELECT 1 FROM products WHERE id = $1', [value.productId]);
    if (!product.rows.length) throw new HttpError(400, 'Товар для привязки не найден', undefined, 'PRODUCT_NOT_FOUND');
  }

  const inserted = await db.query<{ id: number }>(
    `INSERT INTO oem_cross_refs
       (oem_number, oem_norm, cross_number, cross_norm, cross_brand, cross_article, relation, product_id, note, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     ON CONFLICT (oem_norm, cross_norm, relation) DO NOTHING
     RETURNING id`,
    [
      value.oemNumber,
      value.oemNorm,
      value.crossNumber,
      value.crossNorm,
      value.crossBrand,
      value.crossArticle,
      value.relation,
      value.productId,
      value.note,
      createdBy,
    ],
  );
  const id = inserted.rows[0]?.id;
  if (!id) {
    throw new HttpError(409, 'Такая связь уже сохранена', undefined, 'CROSS_REF_EXISTS');
  }
  const res = await db.query(`${CROSS_REF_SELECT} WHERE c.id = $1`, [id]);
  return mapCrossRef(res.rows[0]);
}

export async function deleteCrossRef(db: Queryable, id: number): Promise<boolean> {
  const res = await db.query('DELETE FROM oem_cross_refs WHERE id = $1', [id]);
  return res.rowCount > 0;
}
