/**
 * Единый поиск по сайту в стиле онлайн-каталога (Росско):
 * одна строка поиска принимает номер детали (артикул / OEM / кросс-номер), VIN,
 * номер кузова (frame) или наименование запчасти.
 *
 * По номеру детали:
 *  - точные совпадения и совпадения по началу номера — основные результаты;
 *  - вхождения номера внутрь OEM/артикула — «частичные совпадения» (отдельный блок);
 *  - для каждого товара подбираются аналоги — другие товары с тем же OEM/кросс-номером;
 *  - бренды (группы товаров) отдаются для фильтра слева.
 *
 * По номеру кузова / VIN используется существующий подбор selectByVin: товары с
 * применимостью к автомобилю + возможные совпадения по марке и годам.
 */
import type { Queryable } from '../db.js';
import { HttpError } from '../errors.js';
import type { Product, SelectionProduct } from '../types.js';
import { normalizeVehicleIdText, parseFrameNumber } from './bodyNumber.js';
import type { CatalogLink } from './catalogLinks.js';
import { PRODUCT_SELECT, mapProduct, suggestPartNames } from './catalog.js';
import { normalizeOemNumber } from './oemRefs.js';
import { partTokenGroups, productHaystack, searchProductsByPart, selectByVin, type VinSelectionResult } from './selection.js';
import { CATALOG_ROOT_NAME } from './categoryTaxonomy.js';
import { validateVin } from './vin.js';

export interface SearchSuggestion {
  /** Подставляется в строку поиска */
  value: string;
  /** Пояснение (например, «SF5 — Subaru Forester») */
  label: string;
  count?: number;
}

export interface SearchAnalog {
  id: number;
  article: string;
  name: string;
  brandId: number;
  brandName: string;
  price: number;
  stock: number;
  /** Номер, общий с основным товаром */
  matchedNumber: string | null;
}

/** Схема узла каталога (раздел/вид запчасти с найденными товарами) */
export interface SearchScheme {
  categoryId: number;
  name: string;
  groupName: string;
  count: number;
  imageUrl: string | null;
}

export interface UnifiedSearchItem {
  id: number;
  article: string;
  name: string;
  brandId: number;
  brandName: string;
  categoryId: number;
  categoryName: string;
  price: number;
  stock: number;
  oemNumber: string | null;
  imageUrl: string | null;
  /** Тип совпадения: exact — точный номер, prefix — начало номера, partial — вхождение, vehicle — подбор по авто, text — по названию */
  matchType: 'exact' | 'prefix' | 'partial' | 'vehicle' | 'text';
  /** Источник подбора для автомобиля (vin / chassis / modification / candidate) */
  matchSource: string | null;
  /** OEM-/кросс-номера, по которым товар совпал с запросом */
  matchedNumbers: string[];
  /** Аналоги: другие товары каталога с тем же OEM/кросс-номером */
  analogs: SearchAnalog[];
  analogCount: number;
}

export interface UnifiedSearchVehicleCandidate {
  id: number;
  label: string;
}

export interface UnifiedSearchVehicle {
  kind: 'vin' | 'frame';
  input: string;
  status: VinSelectionResult['status'];
  makeName: string | null;
  modelName: string | null;
  generation: string | null;
  yearFrom: number | null;
  yearTo: number | null;
  code: string | null;
  serial: string | null;
  title: string;
  notes: string[];
  catalogs: CatalogLink[];
  /** Ссылка на подробный подбор по автомобилю */
  selectionUrl: string;
  /** Кандидаты, если код кузова найден у нескольких марок */
  chassisCandidates: UnifiedSearchVehicleCandidate[];
  /** Кандидаты-модификации для неоднозначного VIN */
  modCandidates: UnifiedSearchVehicleCandidate[];
}

export interface UnifiedSearchResult {
  query: string;
  kind: 'vehicle' | 'part' | 'text';
  normalized: string;
  /** Наименование запчасти — дополнительный фильтр к основному запросу */
  part: string | null;
  /** Пояснения (например, если по наименованию среди найденных товаров ничего нет) */
  notes: string[];
  page: number;
  limit: number;
  pages: number;
  /** Найдено основных результатов (с учётом фильтра по брендам) */
  total: number;
  /** Найдено основных результатов без фильтра по брендам */
  totalAll: number;
  items: UnifiedSearchItem[];
  /** Фильтр по брендам (группам товаров) */
  brands: { id: number; name: string; count: number }[];
  /** Количество найденных товаров по категориям (прямые счётчики: categoryId → count) — для дерева категорий сбоку */
  categoryCounts: Record<string, number>;
  /** Схемы узлов каталога (виды запчастей с найденными товарами) — для каталога по номеру кузова/VIN */
  schemes: SearchScheme[];
  /** Частичные совпадения (номер входит в OEM/артикул) */
  partial: { total: number; items: UnifiedSearchItem[] };
  /** «Возможно, вы имели ввиду это» */
  suggestions: SearchSuggestion[];
  vehicle?: UnifiedSearchVehicle;
}

export interface UnifiedSearchInput {
  q: string;
  /** Наименование запчасти (необязательный фильтр; если q пуст — поиск по наименованию) */
  part?: string;
  brands?: number[];
  /** Фильтр по категории каталога (включая вложенные виды запчастей) */
  categoryId?: number | null;
  /** Режим поля «Каталоги»: номер кузова/VIN трактуется как автомобиль, даже если код не в справочнике */
  catalog?: boolean;
  page?: number;
  limit?: number;
  modId?: number | null;
  chassisId?: number | null;
}

const SEARCH_PRODUCT_COLUMNS = `
  p.id, p.article, p.name,
  p.brand_id AS "brandId", b.name AS "brandName",
  p.category_id AS "categoryId", c.name AS "categoryName",
  p.price::float8 AS price, p.stock, p.description,
  p.oem_number AS "oemNumber", p.image_url AS "imageUrl",
  p.created_at AS "createdAt", p.updated_at AS "updatedAt"
`;

interface RankEntry {
  product: Product;
  rank: number;
  matchType: 'exact' | 'prefix' | 'partial';
  matchedNumbers: string[];
}

interface TextEntry {
  product: Product;
}

function matchesPartFilter(product: Product, groups: string[][]): boolean {
  if (!groups.length) return true;
  const hay = productHaystack(product);
  return groups.every((g) => g.some((alt) => hay.includes(alt)));
}

function directCategoryCounts(products: { categoryId: number }[]): Record<string, number> {
  const map: Record<string, number> = {};
  for (const p of products) {
    const key = String(p.categoryId);
    map[key] = (map[key] ?? 0) + 1;
  }
  return map;
}

/** Схемы узлов каталога: категории с найденными товарами, сгруппированные по разделам. */
async function buildSchemes(
  db: Queryable,
  products: { categoryId: number; imageUrl: string | null }[],
): Promise<SearchScheme[]> {
  if (!products.length) return [];
  const cats = (
    await db.query<{ id: number; name: string; parentName: string | null }>(
      `SELECT c.id, c.name, p.name AS "parentName"
       FROM categories c LEFT JOIN categories p ON p.id = c.parent_id`,
    )
  ).rows;
  const byId = new Map(cats.map((c) => [c.id, c]));
  const map = new Map<number, { count: number; imageUrl: string | null }>();
  for (const p of products) {
    const cur = map.get(p.categoryId);
    if (cur) cur.count += 1;
    else map.set(p.categoryId, { count: 1, imageUrl: p.imageUrl });
    if (!map.get(p.categoryId)!.imageUrl && p.imageUrl) map.get(p.categoryId)!.imageUrl = p.imageUrl;
  }
  const schemes: SearchScheme[] = [];
  for (const [categoryId, info] of map) {
    const cat = byId.get(categoryId);
    if (!cat) continue;
    let groupName = '';
    if (cat.parentName && cat.parentName !== CATALOG_ROOT_NAME) groupName = cat.parentName;
    else if (cat.parentName === CATALOG_ROOT_NAME) groupName = cat.name;
    schemes.push({
      categoryId,
      name: cat.name,
      groupName,
      count: info.count,
      imageUrl: info.imageUrl,
    });
  }
  schemes.sort(
    (a, b) =>
      a.groupName.localeCompare(b.groupName, 'ru') ||
      b.count - a.count ||
      a.name.localeCompare(b.name, 'ru'),
  );
  return schemes;
}

/** id выбранной категории и всех её подкатегорий. */
async function loadCategorySubtreeIds(db: Queryable, categoryId: number): Promise<Set<number>> {
  const res = await db.query<{ id: number }>(
    `WITH RECURSIVE sub AS (
       SELECT id FROM categories WHERE id = $1
       UNION ALL
       SELECT c.id FROM categories c JOIN sub s ON c.parent_id = s.id
     ) SELECT id FROM sub`,
    [categoryId],
  );
  return new Set(res.rows.map((r) => r.id));
}

type DetectedQuery =
  | { kind: 'vehicle'; mode: 'vin' | 'frame' }
  | { kind: 'part'; norm: string }
  | { kind: 'text' };

function rankForValue(value: string, norm: string, allowPrefix: boolean, allowContains: boolean): number | null {
  if (!value) return null;
  if (value === norm) return 0;
  if (allowPrefix && value.startsWith(norm)) return 1;
  if (allowContains && value.includes(norm)) return 2;
  return null;
}

function matchTypeOfRank(rank: number): 'exact' | 'prefix' | 'partial' {
  return rank === 0 ? 'exact' : rank === 1 ? 'prefix' : 'partial';
}

async function isKnownChassisCode(db: Queryable, code: string): Promise<boolean> {
  const reg = await db.query(
    `SELECT 1 FROM car_chassis_codes
     WHERE lower(code) = lower($1)
        OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(aliases) a WHERE lower(a) = lower($1))
     LIMIT 1`,
    [code],
  );
  if (reg.rows.length) return true;
  const pca = await db.query(
    'SELECT 1 FROM product_car_applicability WHERE lower(chassis_code) = lower($1) LIMIT 1',
    [code],
  );
  return pca.rows.length > 0;
}

async function detectQuery(db: Queryable, raw: string, forceVehicle = false): Promise<DetectedQuery> {
  if (/[А-ЯЁа-яё]/.test(raw)) return { kind: 'text' };

  const vehicleId = normalizeVehicleIdText(raw);
  const vinCheck = validateVin(raw);
  const frameTry = parseFrameNumber(raw);
  let frameLike = false;

  if (frameTry.ok) {
    const { code, serial } = frameTry.value;
    const parts = vehicleId.split('-').filter(Boolean);
    if (parts.length === 3) {
      frameLike = true;
    } else if (parts.length === 2 && serial === null) {
      // эмиссионный префикс + код (GF-SF5) либо код-код
      frameLike = await isKnownChassisCode(db, code);
    } else if (parts.length === 2 && serial !== null) {
      // Код кузова обычно вида SF5, NZE141, BNR34, FD3S; «12361-21100» — номер детали,
      // у него первая часть только из цифр и не совпадает с типичным кодом кузова.
      const typicalCode = /^[A-Z]{1,4}\d{1,5}[A-Z]?$/.test(code);
      frameLike =
        (await isKnownChassisCode(db, code)) ||
        (typicalCode && serial.length >= 5 && serial.length <= 8);
    } else if (parts.length === 1) {
      // только код кузова (SF5, NZE141) — если он есть в справочнике/применимости
      frameLike = await isKnownChassisCode(db, code);
    }
  }

  if (frameLike) return { kind: 'vehicle', mode: 'frame' };
  // Поле «Каталоги»: номер кузова с буквенным кодом считаем автомобилем, даже если код не в справочнике
  // (например, GDB-0340 или неизвестный код с серийным номером).
  if (forceVehicle && frameTry.ok && /[A-Z]/.test(frameTry.value.code)) {
    return { kind: 'vehicle', mode: 'frame' };
  }

  const norm = normalizeOemNumber(raw);
  if (vinCheck.valid && vinCheck.normalized.length === 17 && !frameTry.ok) {
    return { kind: 'vehicle', mode: 'vin' };
  }

  // латинские буквы/цифры без кириллицы — номер детали (артикул, OEM, кросс-номер)
  if (/^[A-Za-z0-9][A-Za-z0-9\-/.(),\s]*$/.test(raw)) {
    if (norm.length < 3) {
      throw new HttpError(400, 'Введите номер детали (не менее 3 символов) или название запчасти', undefined, 'INVALID_QUERY');
    }
    return { kind: 'part', norm };
  }

  return { kind: 'text' };
}

function addRankEntry(map: Map<number, RankEntry>, row: any, rank: number, matchedNumber: string | null): void {
  const product = mapProduct(row);
  const cur = map.get(product.id);
  if (!cur) {
    map.set(product.id, {
      product,
      rank,
      matchType: matchTypeOfRank(rank),
      matchedNumbers: matchedNumber ? [matchedNumber] : [],
    });
    return;
  }
  if (rank < cur.rank) {
    cur.rank = rank;
    cur.matchType = matchTypeOfRank(rank);
  }
  if (matchedNumber && !cur.matchedNumbers.includes(matchedNumber)) cur.matchedNumbers.push(matchedNumber);
}

interface PartMatches {
  primary: Map<number, RankEntry>;
  partial: Map<number, RankEntry>;
}

/** Поиск по номеру детали: OEM/кросс-номера + артикул + поле oem_number. */
async function findPartMatches(db: Queryable, norm: string): Promise<PartMatches> {
  const allowPrefix = norm.length >= 4;
  const allowContains = norm.length >= 5;

  const refConditions = ['r.oem_number_norm = $1'];
  if (allowPrefix) refConditions.push(`r.oem_number_norm LIKE $1 || '%'`);
  if (allowContains) refConditions.push(`r.oem_number_norm LIKE '%' || $1 || '%'`);

  const refRows = await db.query(
    `SELECT ${SEARCH_PRODUCT_COLUMNS},
            r.oem_number AS "matchedRef", r.oem_number_norm AS "matchedNorm"
     FROM product_oem_refs r
     JOIN products p ON p.id = r.product_id
     JOIN brands b ON b.id = p.brand_id
     JOIN categories c ON c.id = p.category_id
     WHERE ${refConditions.join(' OR ')}`,
    [norm],
  );

  const articleConditions = ['a.article_norm = $1', 'a.oem_norm = $1'];
  if (allowPrefix) articleConditions.push(`a.article_norm LIKE $1 || '%'`, `a.oem_norm LIKE $1 || '%'`);
  if (allowContains) articleConditions.push(`a.article_norm LIKE '%' || $1 || '%'`, `a.oem_norm LIKE '%' || $1 || '%'`);

  const articleRows = await db.query(
    `WITH a AS (
       SELECT p.id,
              regexp_replace(upper(p.article), '[^A-Z0-9]', '', 'g') AS article_norm,
              regexp_replace(upper(COALESCE(p.oem_number, '')), '[^A-Z0-9]', '', 'g') AS oem_norm
       FROM products p
     )
     SELECT ${SEARCH_PRODUCT_COLUMNS},
            a.article_norm AS "articleNorm", a.oem_norm AS "oemNorm"
     FROM a
     JOIN products p ON p.id = a.id
     JOIN brands b ON b.id = p.brand_id
     JOIN categories c ON c.id = p.category_id
     WHERE ${articleConditions.join(' OR ')}`,
    [norm],
  );

  // товары по сохранённым кроссам OEM ↔ аналог (и по прямой привязке кросса к товару)
  const crossRows = await db.query(
    `WITH related AS (
       SELECT cross_norm AS norm, cross_number AS display FROM oem_cross_refs WHERE oem_norm = $1 AND cross_norm <> $1
       UNION
       SELECT oem_norm AS norm, oem_number AS display FROM oem_cross_refs WHERE cross_norm = $1 AND oem_norm <> $1
     )
     SELECT ${SEARCH_PRODUCT_COLUMNS}, rel.display AS "matchedRef"
     FROM related rel
     JOIN product_oem_refs r ON r.oem_number_norm = rel.norm
     JOIN products p ON p.id = r.product_id
     JOIN brands b ON b.id = p.brand_id
     JOIN categories c ON c.id = p.category_id
     UNION
     SELECT ${SEARCH_PRODUCT_COLUMNS},
            CASE WHEN cr.oem_norm = $1 THEN cr.cross_number ELSE cr.oem_number END AS "matchedRef"
     FROM oem_cross_refs cr
     JOIN products p ON p.id = cr.product_id
     JOIN brands b ON b.id = p.brand_id
     JOIN categories c ON c.id = p.category_id
     WHERE cr.product_id IS NOT NULL AND (cr.oem_norm = $1 OR cr.cross_norm = $1)`,
    [norm],
  );

  const primary = new Map<number, RankEntry>();
  const partial = new Map<number, RankEntry>();
  const put = (map: Map<number, RankEntry>, row: any, rank: number, matchedNumber: string | null) => {
    addRankEntry(map, row, rank, matchedNumber);
  };

  for (const row of refRows.rows) {
    const refNorm = String(row.matchedNorm ?? '');
    const rank = rankForValue(refNorm, norm, allowPrefix, allowContains);
    if (rank === null) continue;
    const map = rank <= 1 ? primary : partial;
    put(map, row, rank, String(row.matchedRef ?? ''));
  }

  for (const row of articleRows.rows) {
    const articleNorm = String(row.articleNorm ?? '');
    const oemNorm = String(row.oemNorm ?? '');
    const ranks = [
      rankForValue(articleNorm, norm, allowPrefix, allowContains),
      rankForValue(oemNorm, norm, allowPrefix, allowContains),
    ].filter((r): r is number => r !== null);
    if (!ranks.length) continue;
    const rank = Math.min(...ranks);
    const map = rank <= 1 ? primary : partial;
    put(map, row, rank, null);
  }

  for (const row of crossRows.rows) {
    put(primary, row, 0, String(row.matchedRef ?? ''));
  }

  // товар, найденный и точно, и частично, остаётся только в основном списке
  for (const id of primary.keys()) partial.delete(id);

  return { primary, partial };
}

function buildBrandFacets(products: Product[]): { id: number; name: string; count: number }[] {
  const map = new Map<number, { id: number; name: string; count: number }>();
  for (const p of products) {
    const cur = map.get(p.brandId);
    if (cur) cur.count += 1;
    else map.set(p.brandId, { id: p.brandId, name: p.brandName, count: 1 });
  }
  return [...map.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'ru') || a.id - b.id);
}

function applyBrandFilter<T extends { product: Product }>(entries: T[], brandIds: Set<number>): T[] {
  if (!brandIds.size) return entries;
  return entries.filter((e) => brandIds.has(e.product.brandId));
}

async function loadAnalogs(db: Queryable, items: UnifiedSearchItem[], queryNorm: string | null): Promise<void> {
  if (!items.length) return;
  const ids = items.map((i) => i.id);
  const pairs = await db.query<{ productId: number; analogId: number; oemNumber: string; norm: string }>(
    `SELECT r1.product_id AS "productId", r2.product_id AS "analogId",
            r1.oem_number AS "oemNumber", r1.oem_number_norm AS norm
     FROM product_oem_refs r1
     JOIN product_oem_refs r2
       ON r2.oem_number_norm = r1.oem_number_norm AND r2.product_id <> r1.product_id
     WHERE r1.product_id = ANY($1::int[])`,
    [ids],
  );
  if (!pairs.rows.length) return;

  const byItem = new Map<number, Map<number, { oemNumber: string; norm: string }>>();
  const analogIds = new Set<number>();
  for (const r of pairs.rows) {
    let m = byItem.get(r.productId);
    if (!m) {
      m = new Map();
      byItem.set(r.productId, m);
    }
    const cur = m.get(r.analogId);
    if (!cur) {
      m.set(r.analogId, { oemNumber: r.oemNumber, norm: r.norm });
      analogIds.add(r.analogId);
    } else if (queryNorm && r.norm === queryNorm && cur.norm !== queryNorm) {
      cur.oemNumber = r.oemNumber;
      cur.norm = r.norm;
    }
  }
  if (!analogIds.size) return;

  const rows = await db.query(`${PRODUCT_SELECT} WHERE p.id = ANY($1::int[])`, [[...analogIds]]);
  const products = new Map(rows.rows.map((r) => [r.id, mapProduct(r)]));

  for (const item of items) {
    const m = byItem.get(item.id);
    if (!m) continue;
    const list: SearchAnalog[] = [];
    for (const [analogId, info] of m) {
      const p = products.get(analogId);
      if (!p) continue;
      list.push({
        id: p.id,
        article: p.article,
        name: p.name,
        brandId: p.brandId,
        brandName: p.brandName,
        price: p.price,
        stock: p.stock,
        matchedNumber: info.oemNumber,
      });
    }
    list.sort((a, b) => {
      if (queryNorm) {
        const qa = normalizeOemNumber(a.matchedNumber) === queryNorm ? 0 : 1;
        const qb = normalizeOemNumber(b.matchedNumber) === queryNorm ? 0 : 1;
        if (qa !== qb) return qa - qb;
      }
      const s = Number(b.stock > 0) - Number(a.stock > 0);
      if (s) return s;
      const p = a.price - b.price;
      if (p) return p;
      return a.name.localeCompare(b.name, 'ru');
    });
    item.analogCount = list.length;
    item.analogs = list.slice(0, 20);
  }
}

function sortRankEntries(entries: RankEntry[]): RankEntry[] {
  return entries.sort((a, b) => {
    if (a.rank !== b.rank) return a.rank - b.rank;
    const p = Number(b.product.stock > 0) - Number(a.product.stock > 0);
    if (p) return p;
    const pr = a.product.price - b.product.price;
    if (pr) return pr;
    return a.product.name.localeCompare(b.product.name, 'ru') || a.product.id - b.product.id;
  });
}

function entryToItem(entry: RankEntry): UnifiedSearchItem {
  const p = entry.product;
  return {
    ...p,
    matchType: entry.matchType,
    matchSource: null,
    matchedNumbers: entry.matchedNumbers,
    analogs: [],
    analogCount: 0,
  };
}

function textEntryToItem(entry: TextEntry): UnifiedSearchItem {
  const p = entry.product;
  return {
    ...p,
    matchType: 'text',
    matchSource: 'part',
    matchedNumbers: [],
    analogs: [],
    analogCount: 0,
  };
}

function selectionProductToItem(p: SelectionProduct): UnifiedSearchItem {
  const source = p.match?.source ?? null;
  return {
    id: p.id,
    article: p.article,
    name: p.name,
    brandId: p.brandId,
    brandName: p.brandName,
    categoryId: p.categoryId,
    categoryName: p.categoryName,
    price: p.price,
    stock: p.stock,
    oemNumber: p.oemNumber,
    imageUrl: p.imageUrl,
    matchType: 'vehicle',
    matchSource: source,
    matchedNumbers: Array.isArray(p.match?.oemNumbers) ? p.match.oemNumbers : [],
    analogs: [],
    analogCount: 0,
  };
}

function chassisYears(yearFrom: number | null, yearTo: number | null): string {
  if (yearFrom !== null && yearTo !== null) return yearFrom === yearTo ? `${yearFrom}` : `${yearFrom}–${yearTo}`;
  if (yearFrom !== null) return `${yearFrom}+`;
  if (yearTo !== null) return `до ${yearTo}`;
  return '';
}

function modCandidateLabel(m: { makeName: string; modelName: string; yearFrom: number | null; yearTo: number | null; engine: string | null; transmission: string | null; otherSpecs: string | null }): string {
  const parts = [`${m.makeName} ${m.modelName}`];
  const years = chassisYears(m.yearFrom, m.yearTo);
  if (years) parts.push(years);
  if (m.engine) parts.push(m.engine);
  if (m.transmission) parts.push(m.transmission);
  if (m.otherSpecs) parts.push(m.otherSpecs);
  return parts.join(' · ');
}

function buildVehicleMeta(selection: VinSelectionResult): UnifiedSearchVehicle {
  const matched = selection.matched ?? null;
  const mod = selection.resolvedMod ?? null;
  const makeName = matched?.makeName ?? mod?.makeName ?? selection.make?.name ?? null;
  const modelName = matched?.modelName ?? mod?.modelName ?? null;
  const generation = matched?.generation ?? null;
  const yearFrom = matched?.yearFrom ?? mod?.yearFrom ?? selection.year ?? null;
  const yearTo = matched?.yearTo ?? mod?.yearTo ?? null;
  const years = chassisYears(yearFrom, yearTo);
  let title = '';
  if (makeName || modelName) {
    title = [makeName, modelName].filter(Boolean).join(' ');
    if (generation) title += ` (${generation})`;
    if (years) title += `, ${years}`;
  }
  const selectionUrl = `/?q=${encodeURIComponent(selection.vin)}`;
  return {
    kind: selection.kind === 'vin' ? 'vin' : 'frame',
    input: selection.vin,
    status: selection.status,
    makeName,
    modelName,
    generation,
    yearFrom,
    yearTo,
    code: selection.code ?? null,
    serial: selection.serial ?? null,
    title,
    notes: selection.notes ?? [],
    catalogs: selection.catalogs ?? [],
    selectionUrl,
    chassisCandidates: (selection.chassisCandidates ?? []).map((c) => {
      const ys = chassisYears(c.yearFrom, c.yearTo);
      return {
        id: c.id,
        label: `${c.code} — ${c.makeName} ${c.modelName}${c.generation ? ` (${c.generation})` : ''}${ys ? `, ${ys}` : ''}`,
      };
    }),
    modCandidates: (selection.candidates ?? []).map((c) => ({ id: c.id, label: modCandidateLabel(c) })),
  };
}

/** Подсказки номеров/артикулов при отсутствии точных совпадений. */
async function suggestPartValues(
  db: Queryable,
  norm: string,
  excludedNorm: string | null,
  partialEntries: RankEntry[],
): Promise<SearchSuggestion[]> {
  const out: SearchSuggestion[] = [];
  const seen = new Set<string>();
  const add = (value: string, label?: string, count?: number) => {
    const key = normalizeOemNumber(value);
    if (!key || key === excludedNorm || seen.has(key)) return;
    seen.add(key);
    out.push({ value, label: label ?? value, count });
  };

  for (const e of partialEntries) {
    for (const n of e.matchedNumbers) add(n);
    if (out.length >= 8) break;
  }
  if (out.length >= 8) return out.slice(0, 8);

  // ближайший более короткий префикс: «20310FC99» → «20310FC…»
  for (let len = norm.length - 1; len >= 3 && out.length < 8; len--) {
    const prefix = norm.slice(0, len);
    const refs = await db.query<{ oemNumber: string; c: number }>(
      `SELECT MIN(oem_number) AS "oemNumber", COUNT(DISTINCT product_id)::int AS c
       FROM product_oem_refs
       WHERE oem_number_norm LIKE $1 || '%'
       GROUP BY oem_number_norm
       ORDER BY c DESC, oem_number_norm
       LIMIT 8`,
      [prefix],
    );
    const arts = await db.query<{ article: string }>(
      `SELECT article FROM products
       WHERE regexp_replace(upper(article), '[^A-Z0-9]', '', 'g') LIKE $1 || '%'
       ORDER BY length(article), article
       LIMIT 8`,
      [prefix],
    );
    for (const r of refs.rows) add(r.oemNumber, r.oemNumber, r.c);
    for (const r of arts.rows) add(r.article);
    if (out.length) break;
  }
  return out.slice(0, 8);
}

/** Подсказки кодов кузова для нераспознанного номера кузова (например, «SF6» → SF5). */
async function suggestChassisCodes(db: Queryable, code: string): Promise<SearchSuggestion[]> {
  const prefix = code.slice(0, Math.max(2, code.length - 1));
  const rows = await db.query<{ code: string; makeName: string; modelName: string }>(
    `SELECT code, make_name AS "makeName", model_name AS "modelName"
     FROM car_chassis_codes
     WHERE lower(code) LIKE lower($1) || '%'
     ORDER BY code
     LIMIT 8`,
    [prefix],
  );
  return rows.rows.map((r) => ({
    value: r.code,
    label: `${r.code} — ${r.makeName} ${r.modelName}`,
  }));
}

async function suggestTextValues(db: Queryable, raw: string): Promise<SearchSuggestion[]> {
  const res = await suggestPartNames(db, raw, 8);
  return res.items.map((i) => ({ value: i.name, label: i.name, count: i.count }));
}

export async function unifiedSearch(db: Queryable, input: UnifiedSearchInput): Promise<UnifiedSearchResult> {
  const rawQuery = String(input.q ?? '').trim();
  const rawPart = String(input.part ?? '').trim();
  if (rawPart.length > 120) {
    throw new HttpError(400, 'Слишком длинное наименование запчасти (максимум 120 символов)', undefined, 'INVALID_QUERY');
  }
  // Если основное поле пустое, а указано наименование запчасти — ищем по наименованию по всему каталогу.
  let query = rawQuery;
  let partFilter = rawPart;
  if (!query && partFilter) {
    query = partFilter;
    partFilter = '';
  }
  if (!query) {
    throw new HttpError(
      400,
      'Введите номер детали, OEM-номер, VIN, номер кузова или наименование запчасти',
      undefined,
      'INVALID_QUERY',
    );
  }
  if (query.length < 2) {
    throw new HttpError(400, 'Введите не менее 2 символов для поиска', undefined, 'INVALID_QUERY');
  }
  if (query.length > 120) {
    throw new HttpError(400, 'Слишком длинный поисковый запрос (максимум 120 символов)', undefined, 'INVALID_QUERY');
  }

  const page = Math.max(1, Math.floor(input.page ?? 1) || 1);
  const limit = Math.min(60, Math.max(1, Math.floor(input.limit ?? 24) || 24));
  const brandIds = new Set((input.brands ?? []).filter((n) => Number.isInteger(n) && n > 0));
  const categoryId =
    input.categoryId && Number.isInteger(input.categoryId) && input.categoryId > 0 ? input.categoryId : null;
  const categoryIds = categoryId ? await loadCategorySubtreeIds(db, categoryId) : null;
  const inCategory = (p: { categoryId: number }) => !categoryIds || categoryIds.has(p.categoryId);
  const partGroups = partFilter ? partTokenGroups(partFilter) : [];
  const partField = partFilter || null;

  const detected = await detectQuery(db, query, !!input.catalog);

  // ------------------------------ Автомобиль --------------------------------
  if (detected.kind === 'vehicle') {
    const selection = await selectByVin(db, query, input.modId ?? null, input.chassisId ?? null, partFilter || null);
    const vehicle = buildVehicleMeta(selection);
    const partNotes = selection.part?.notes ?? [];
    if (partNotes.length) vehicle.notes = [...vehicle.notes, ...partNotes];
    const baseProducts = selection.part ? selection.part.products : selection.products;
    const categoryCounts = directCategoryCounts(baseProducts);
    const schemes = await buildSchemes(db, baseProducts);
    const categoryProducts = categoryIds ? baseProducts.filter(inCategory) : baseProducts;
    const brands = buildBrandFacets(categoryProducts);

    const filtered = brandIds.size ? categoryProducts.filter((p) => brandIds.has(p.brandId)) : categoryProducts;
    const totalAll = baseProducts.length;
    const total = filtered.length;
    const pages = Math.max(1, Math.ceil(total / limit));
    const pageProducts = filtered.slice((page - 1) * limit, page * limit);
    const items = pageProducts.map(selectionProductToItem);
    await loadAnalogs(db, items, null);

    let suggestions: SearchSuggestion[] = [];
    if (selection.status === 'unrecognized' && selection.kind === 'frame' && selection.code) {
      suggestions = await suggestChassisCodes(db, selection.code);
    }

    return {
      query,
      kind: 'vehicle',
      normalized: selection.vin,
      part: partField,
      notes: partNotes,
      page,
      limit,
      pages,
      total,
      totalAll,
      items,
      brands,
      categoryCounts,
      schemes,
      partial: { total: 0, items: [] },
      suggestions,
      vehicle,
    };
  }

  // ------------------------------ Номер детали ------------------------------
  if (detected.kind === 'part') {
    const norm = detected.norm;
    const { primary, partial } = await findPartMatches(db, norm);
    const rawPrimary = [...primary.values()];
    const rawPartial = [...partial.values()];
    const basePrimary = rawPrimary.filter((e) => matchesPartFilter(e.product, partGroups));
    const basePartial = rawPartial.filter((e) => matchesPartFilter(e.product, partGroups));
    const categorySource = basePrimary.length ? basePrimary : basePartial;
    const categoryCounts = directCategoryCounts(categorySource.map((e) => e.product));

    const primaryEntries = categoryIds ? basePrimary.filter((e) => categoryIds.has(e.product.categoryId)) : basePrimary;
    const partialEntries = categoryIds ? basePartial.filter((e) => categoryIds.has(e.product.categoryId)) : basePartial;

    const facetSource = primaryEntries.length
      ? primaryEntries.map((e) => e.product)
      : partialEntries.map((e) => e.product);
    const brands = buildBrandFacets(facetSource);

    const filteredPrimary = sortRankEntries(applyBrandFilter(primaryEntries, brandIds));
    const totalAll = basePrimary.length;
    const total = filteredPrimary.length;
    const pages = Math.max(1, Math.ceil(total / limit));
    const pageEntries = filteredPrimary.slice((page - 1) * limit, page * limit);
    const items = pageEntries.map(entryToItem);

    const filteredPartial = sortRankEntries(applyBrandFilter(partialEntries, brandIds));
    const partialItems = filteredPartial.slice(0, 60).map(entryToItem);

    const notes: string[] = [];
    if (
      partField &&
      !categoryId &&
      rawPrimary.length + rawPartial.length > 0 &&
      primaryEntries.length === 0 &&
      partialEntries.length === 0
    ) {
      notes.push(`По наименованию «${partField}» среди товаров по номеру «${query}» ничего не найдено.`);
    }

    let suggestions: SearchSuggestion[] = [];
    if (rawPrimary.length === 0 && basePrimary.length === 0) {
      suggestions = await suggestPartValues(db, norm, norm, rawPartial);
    }

    await loadAnalogs(db, items, norm);
    await loadAnalogs(db, partialItems, norm);

    return {
      query,
      kind: 'part',
      normalized: norm,
      part: partField,
      notes,
      page,
      limit,
      pages,
      total,
      totalAll,
      items,
      brands,
      categoryCounts,
      schemes: [],
      partial: { total: filteredPartial.length, items: partialItems },
      suggestions,
    };
  }

  // --------------------------- Наименование запчасти -------------------------
  const partOnly = await searchProductsByPart(db, query, 2000);
  const rawText: TextEntry[] = partOnly.items.map((p) => ({ product: p }));
  const baseText = rawText.filter((e) => matchesPartFilter(e.product, partGroups));
  const categoryCounts = directCategoryCounts(baseText.map((e) => e.product));
  const textEntries = categoryIds ? baseText.filter((e) => categoryIds.has(e.product.categoryId)) : baseText;
  const brands = buildBrandFacets(textEntries.map((e) => e.product));

  const filteredText = sortTextEntries(applyBrandFilter(textEntries, brandIds));
  const totalAll = baseText.length;
  const total = filteredText.length;
  const pages = Math.max(1, Math.ceil(total / limit));
  const pageItems = filteredText.slice((page - 1) * limit, page * limit).map(textEntryToItem);

  const notes: string[] = [];
  if (partField && !categoryId && rawText.length > 0 && baseText.length === 0) {
    notes.push(`Среди товаров по запросу «${query}» нет позиций с наименованием «${partField}».`);
  }

  let suggestions: SearchSuggestion[] = [];
  if (rawText.length === 0) {
    suggestions = await suggestTextValues(db, query);
  }

  await loadAnalogs(db, pageItems, null);

  return {
    query,
    kind: 'text',
    normalized: query.toLowerCase(),
    part: partField,
    notes,
    page,
    limit,
    pages,
    total,
    totalAll,
    items: pageItems,
    brands,
    categoryCounts,
    schemes: [],
    partial: { total: 0, items: [] },
    suggestions,
  };
}

function sortTextEntries(entries: TextEntry[]): TextEntry[] {
  return entries.sort((a, b) => {
    const s = Number(b.product.stock > 0) - Number(a.product.stock > 0);
    if (s) return s;
    return a.product.name.localeCompare(b.product.name, 'ru') || a.product.id - b.product.id;
  });
}
