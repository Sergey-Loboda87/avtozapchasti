import type { Db, Queryable } from '../db.js';
import { HttpError } from '../errors.js';
import type { ModInfo, SelectionMatch, SelectionProduct } from '../types.js';
import { decodeVinYear, validateVin, vinPrefixes, wmiOf } from './vin.js';
import { MOD_SELECT, PRODUCT_SELECT, getMod, mapProduct } from './catalog.js';
import { parseFrameNumber, serialLengthHint } from './bodyNumber.js';
import { countChassisCodes, findChassisByCode, getChassisById, type ChassisCodeInfo } from './chassisCodes.js';
import { buildCatalogLinks, type CatalogLink } from './catalogLinks.js';
import { normalizeOemNumber } from './oemRefs.js';
import { COMMON_MODEL_TERMS, extractYearRanges } from './nameApplicability.js';

export interface PartNumberHit {
  oemNumber: string;
  products: { id: number; article: string; name: string; brandName: string; price: number; stock: number }[];
}

export interface PartSearchResult {
  query: string;
  tokens: string[];
  products: SelectionProduct[];
  numbers: PartNumberHit[];
  notes: string[];
}

export interface VinSelectionResult {
  /** vin — поиск по 17-символьному VIN; frame — по номеру кузова (коду кузова + серийному номеру) */
  kind: 'vin' | 'frame';
  /** Для VIN — нормализованный VIN; для frame — нормализованный номер «КОД-СЕРИЯ» */
  vin: string;
  valid: true;
  /** resolved — модификация/автомобиль определены; ambiguous — нужно выбрать из candidates / chassisCandidates; unrecognized — не распознаны */
  status: 'resolved' | 'ambiguous' | 'unrecognized';
  resolvedBy: 'manual' | 'vin_prefix' | 'wmi_year' | null;
  make: { id: number; name: string } | null;
  year: number | null;
  yearCandidates: number[];
  resolvedMod: ModInfo | null;
  /** Кандидаты-модификации (для VIN) */
  candidates: ModInfo[];
  products: SelectionProduct[];
  notes: string[];
  /** Поля поиска по номеру кузова */
  code?: string;
  serial?: string | null;
  prefix?: string | null;
  matched?: ChassisCodeInfo | null;
  chassisCandidates?: ChassisCodeInfo[];
  /** Ссылки на внешние онлайн-каталоги запчастей для этого автомобиля (Amayama, PartSouq …) */
  catalogs?: CatalogLink[];
  /** Результат по наименованию запчасти, если оно введено вместе с номером кузова/VIN */
  part?: PartSearchResult;
}

interface ExactRow {
  [key: string]: any;
  id: number;
  aPriority: number;
  vin_prefix: string;
  vin_prefix_to: string | null;
  car_mod_id: number | null;
}

const PRODUCT_MATCH_JOIN = `
  FROM product_car_applicability a
  JOIN products p ON p.id = a.product_id
  JOIN brands b ON b.id = p.brand_id
  JOIN categories c ON c.id = p.category_id
`;

const PRODUCT_MATCH_COLUMNS = `
  p.id, p.article, p.name,
  p.brand_id AS "brandId", b.name AS "brandName",
  p.category_id AS "categoryId", c.name AS "categoryName",
  p.price::float8 AS price, p.stock, p.description,
  p.oem_number AS "oemNumber", p.image_url AS "imageUrl",
  p.created_at AS "createdAt", p.updated_at AS "updatedAt"
`;

async function loadModsByIds(db: Queryable, ids: number[]): Promise<ModInfo[]> {
  if (!ids.length) return [];
  const res = await db.query<ModInfo>(`${MOD_SELECT} WHERE m.id = ANY($1::int[])
    ORDER BY mk.name, mo.name, m.year_from NULLS FIRST, m.year_to NULLS FIRST, m.engine NULLS FIRST, m.transmission NULLS FIRST`, [ids]);
  return res.rows;
}

async function loadMakeByWmi(db: Queryable, wmi: string): Promise<{ id: number; name: string } | null> {
  const res = await db.query<{ id: number; name: string }>(
    `SELECT mk.id, mk.name FROM vin_wmi w JOIN cars_makes mk ON mk.id = w.make_id WHERE w.wmi = $1`,
    [wmi],
  );
  return res.rows[0] ?? null;
}

async function loadMakeMods(db: Queryable, makeId: number, year: number | null): Promise<ModInfo[]> {
  const params: unknown[] = [makeId];
  let yearSql = '';
  if (year !== null) {
    params.push(year);
    yearSql = ` AND (m.year_from IS NULL OR m.year_from <= $2) AND (m.year_to IS NULL OR m.year_to >= $2)`;
  }
  const res = await db.query<ModInfo>(
    `${MOD_SELECT} WHERE mo.make_id = $1 ${yearSql}
     ORDER BY mo.name, m.year_from NULLS FIRST, m.year_to NULLS FIRST, m.engine NULLS FIRST, m.transmission NULLS FIRST, m.id`,
    params,
  );
  return res.rows;
}

/** Товары, привязанные к модификации (включая «универсальную» модификацию модели). */
async function loadModProducts(db: Queryable, modId: number): Promise<any[]> {
  const res = await db.query(
    `SELECT a.id AS "aId", a.priority AS "aPriority", ${PRODUCT_MATCH_COLUMNS}
     ${PRODUCT_MATCH_JOIN}
     WHERE a.car_mod_id = $1
        OR a.car_mod_id IN (
          SELECT w.id FROM cars_mods w
          WHERE w.model_id = (SELECT model_id FROM cars_mods WHERE id = $1)
            AND w.year_from IS NULL AND w.year_to IS NULL AND w.engine IS NULL AND w.transmission IS NULL AND w.other_specs IS NULL)
     ORDER BY a.priority DESC, p.name`,
    [modId],
  );
  return res.rows;
}

/**
 * Товары с применимостью по коду кузова (точное совпадение или шаблон с «#»:
 * ZZT23# подходит для ZZT230, ZZT231 …).
 */
async function loadChassisExactProducts(db: Queryable, code: string): Promise<any[]> {
  const res = await db.query(
    `SELECT a.id AS "aId", a.priority AS "aPriority", a.chassis_code AS "chassisCode", ${PRODUCT_MATCH_COLUMNS}
     ${PRODUCT_MATCH_JOIN}
     WHERE lower($1) LIKE replace(lower(a.chassis_code), '#', '%')
     ORDER BY a.priority DESC, p.name`,
    [code],
  );
  return res.rows;
}

function sortSelectionProducts(products: Map<number, SelectionProduct>): SelectionProduct[] {
  return [...products.values()].sort((a, b) => {
    // сначала точные совпадения (VIN / код кузова), затем «по модификации»
    const g = (a.match.source === 'modification' ? 1 : 0) - (b.match.source === 'modification' ? 1 : 0);
    if (g) return g;
    if (b.match.priority !== a.match.priority) return b.match.priority - a.match.priority;
    const p = (b.match.matchedPrefix?.length ?? 0) - (a.match.matchedPrefix?.length ?? 0);
    if (p) return p;
    const s = Number(b.stock > 0) - Number(a.stock > 0);
    if (s) return s;
    return a.name.localeCompare(b.name, 'ru');
  });
}

/**
 * Подбор запчастей по VIN (17 символов) или по номеру кузова (frame / chassis number).
 *
 * VIN:
 * 1. Валидация формата.
 * 2. Точные совпадения по vin_prefix (префикс или диапазон) — применимость «по VIN».
 * 3. Иначе модификация ищется по WMI (марке) и году выпуска (10-й символ VIN).
 *
 * Номер кузова (JDM): «[префикс-]КОД[-СЕРИЯ]», например NZE141-6012345 или DBA-NZE141-6012345.
 * 1. Код кузова ищется в справочнике car_chassis_codes (JDM Imports 101, ручные записи админки).
 * 2. Точные совпадения по применимости товара (chassis_code) — «по коду кузова».
 * 3. Товары «по модификации» — через «модификацию поколения» (cars_mods, создаётся для кода кузова).
 */
export async function selectByVin(
  db: Queryable,
  vinInput: unknown,
  manualModId?: number | null,
  manualChassisId?: number | null,
  partQuery?: string | null,
): Promise<VinSelectionResult> {
  const raw = String(vinInput ?? '').trim();
  const compact = raw.toUpperCase().replace(/[\s-]/g, '');
  // Номер кузова с эмиссионным префиксом (DBA-NZE141-6012345) после удаления дефисов
  // тоже имеет 17 символов — не принимаем его за VIN.
  const frameTry = raw.includes('-') ? parseFrameNumber(raw) : null;
  const looksLikeVin =
    compact.length === 17 && (!raw.includes('-') || validateVin(compact).valid) && !frameTry?.ok;
  const result = looksLikeVin
    ? await selectVin17(db, vinInput, manualModId)
    : await selectFrame(db, raw, manualChassisId, manualModId);
  const part = String(partQuery ?? '').trim();
  if (part) {
    result.part = await findPartInSelection(db, result, part);
  } else if (result.kind === 'frame') {
    // наименование не задано — показываем все товары для номера кузова:
    // прямые совпадения + добор по марке/годам по всему каталогу
    const directIds = new Set(result.products.map((p) => p.id));
    const candidates = await findCandidateProducts(db, result, null, directIds);
    if (candidates.length) {
      result.products = [...result.products, ...candidates];
      result.notes.push(
        `Добавлены товары, подходящие по марке и годам выпуска (${candidates.length}): модель в наименовании не указана — сверьте применимость по OEM-номеру в каталоге.`,
      );
    }
  }
  return result;
}

// --- Поиск запчасти по наименованию среди подходящих к автомобилю товаров ---

const PART_STOP_WORDS = new Set([
  'для', 'на', 'и', 'в', 'с', 'под', 'от', 'до', 'из', 'по', 'или', 'а', 'к', 'у', 'о', 'не', 'во', 'со',
  'новый', 'новая', 'новое', 'новые', 'original', 'оригинал', 'оригинальный', 'авто', 'автомобиля', 'автомобиль',
  'запчасть', 'запчасти', 'деталь', 'детали', 'шт',
]);

/** Группы синонимов/сокращений, встречающихся в прайсах («подушка двигателя» ↔ «подушка ДВС»). */
const PART_SYNONYMS: string[][] = [
  ['двигател', 'двиг', 'двс', 'motor'],
  ['подушк', 'опор двигател', 'опор двс', 'mount'],
  ['амортизатор', 'аморт'],
  ['сайлентблок', 'сайлент', 'сайленблок', 'сайлен', 'втулк', 'bushing'],
  ['втулк', 'сайлентблок', 'сайлент', 'сайлен', 'сайленблок'],
  ['колодк', 'колодоч'],
  ['фильтр', 'filter'],
  ['ремен', 'ремн', 'belt'],
  ['ролик', 'roller'],
  ['прокладк', 'уплотнител'],
  ['подшипник', 'подшипн'],
  ['ступиц', 'ступичн'],
  ['свеч', 'spark'],
  ['линк', 'стойк стабилизатор', 'стойк стаб'],
  ['рычаг'],
  ['радиатор'],
  ['насос', 'pump'],
  ['стекл', 'стекло'],
  ['бампер'],
  ['фар', 'фонар'],
  ['зеркал'],
  ['сцеплен'],
  ['генератор', 'alternator'],
  ['стартер'],
  ['катушк'],
  ['датчик'],
  ['трос'],
  ['шрус', 'гранат'],
  ['полуос', 'привод'],
  ['крестовин'],
  ['кардан'],
  ['редуктор'],
  ['раздатк'],
  ['рулев', 'рейк'],
  ['наконечник'],
  ['шаров'],
  ['тяг'],
  ['опор'],
  ['передн', 'перед'],
  ['задн', 'зад'],
  ['лев'],
  ['прав'],
  ['верхн', 'верх'],
  ['нижн', 'ниж'],
];

function stemRu(word: string): string {
  const w0 = word.toLowerCase().replace(/ё/g, 'е');
  if (w0.length <= 4) return w0;
  const w = w0.replace(/(ами|ями|ого|его|ому|ему|ыми|ими|ой|ей|ый|ий|ая|яя|ое|ее|ые|ие|ую|юю|ов|ев|ам|ям|ах|ях|ом|ем|а|я|ы|и|о|е|у|ю|ь)$/, '');
  return w.length >= 3 ? w : w0;
}

export function partTokenGroups(query: string): string[][] {
  const words = query.toLowerCase().replace(/ё/g, 'е').split(/[^a-zа-я0-9]+/i).filter(Boolean);
  const groups: string[][] = [];
  const seen = new Set<string>();
  for (const w of words) {
    if (PART_STOP_WORDS.has(w)) continue;
    const stem = stemRu(w);
    if (!stem || seen.has(stem)) continue;
    seen.add(stem);
    let group = [stem];
    for (const syn of PART_SYNONYMS) {
      if (syn.some((s) => s === stem || s.startsWith(stem) || stem.startsWith(s))) {
        group = [...new Set([stem, ...syn])];
        break;
      }
    }
    groups.push(group);
  }
  return groups;
}

function usableCategoryName(categoryName: string | null | undefined): string {
  const c = String(categoryName ?? '');
  // общие группы прайса через запятую («Подушки, сайлентблоки, втулки, чашки 678») не используем
  return c.includes(',') ? '' : c;
}

export function productHaystack(p: { name: string; categoryName: string; article: string; oemNumber: string | null }): string {
  // бренд не используем: в прайсе это часто общие группы; категория — вид запчасти
  // из классификатора («Амортизаторы и стойки», «Подушки двигателя»)
  return [p.name, usableCategoryName(p.categoryName), p.article, p.oemNumber ?? '']
    .join(' ')
    .toLowerCase()
    .replace(/ё/g, 'е');
}

const MAKE_MARKERS: [RegExp, string[]][] = [
  [/toyota|lexus/, ['TY', 'TOY', 'TOYOTA', 'LEXUS']],
  [/nissan|infiniti/, ['NS', 'NIS', 'NISSAN', 'INF']],
  [/honda/, ['HO', 'HON', 'HONDA']],
  [/mitsubishi/, ['MB', 'MMC', 'MITSUBISHI']],
  [/subaru/, ['SU', 'SUB', 'SUBARU', 'SB']],
  [/mazda/, ['MZ', 'MAZDA']],
  [/suzuki/, ['SZ', 'SUZ', 'SUZUKI']],
  [/daihatsu/, ['DK', 'DAI', 'DAIHATSU']],
  [/isuzu/, ['IS', 'ISUZU']],
];

function makeMarkersFor(makeName: string | null | undefined): string[] {
  const m = String(makeName ?? '').toLowerCase();
  return MAKE_MARKERS.find(([re]) => re.test(m))?.[1] ?? [];
}

interface VehicleProfile {
  modelTerms: string[];
  markers: string[];
  otherModels: string[];
  yearFrom: number | null;
  yearTo: number | null;
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Проверка вхождения названия модели в текст (границы по латинице/цифрам). */
function termInText(term: string, upperText: string, tokens: Set<string>): boolean {
  if (/^[A-Z0-9]+$/.test(term)) return tokens.has(term);
  const re = new RegExp(`(?<![A-Z0-9])${escapeRe(term).replace(/ /g, '\\s+')}(?![A-Z0-9])`);
  return re.test(upperText);
}

async function getVehicleProfile(db: Queryable, selection: VinSelectionResult): Promise<VehicleProfile | null> {
  let makeName: string | null = null;
  let modelName: string | null = null;
  let yearFrom: number | null = null;
  let yearTo: number | null = null;
  if (selection.matched) {
    makeName = selection.matched.makeName;
    modelName = selection.matched.modelName;
    yearFrom = selection.matched.yearFrom ?? null;
    yearTo = selection.matched.yearTo ?? (yearFrom != null ? (yearFrom >= 2010 ? 2027 : yearFrom + 10) : null);
  } else if (selection.kind === 'vin' && selection.resolvedMod) {
    makeName = selection.resolvedMod.makeName;
    modelName = selection.resolvedMod.modelName;
    yearFrom = selection.resolvedMod.yearFrom ?? null;
    yearTo = selection.resolvedMod.yearTo ?? (yearFrom != null ? (yearFrom >= 2010 ? 2027 : yearFrom + 10) : null);
  }
  const markers = makeMarkersFor(makeName);
  if (!makeName || !markers.length) return null;
  const modelTerms = String(modelName ?? '')
    .replace(/\([^)]*\)/g, ' ')
    .split('/')
    .map((s) => s.trim().toUpperCase())
    .filter((s) => s.length >= 3);
  if (!modelTerms.length) return null;

  // модели того же производителя из справочника кодов кузова + общий словарь
  let registerModels: string[] = [];
  const makeKey = makeName.toLowerCase().split(/\s+/)[0];
  const reg = await db.query<{ modelName: string }>(
    'SELECT DISTINCT model_name AS "modelName" FROM car_chassis_codes WHERE lower(make_name) LIKE $1',
    [`%${makeKey}%`],
  );
  registerModels = reg.rows.map((r) => String(r.modelName).toUpperCase());
  const others = new Set<string>();
  for (const raw of [...COMMON_MODEL_TERMS, ...registerModels]) {
    for (const part of raw.replace(/\([^)]*\)/g, ' ').split('/')) {
      const t = part.trim().toUpperCase();
      if (t.length >= 3) others.add(t);
    }
  }
  const otherModels = [...others].filter(
    (t) => !modelTerms.some((c) => c === t || c.includes(t) || t.includes(c)),
  );
  return { modelTerms, markers, otherModels, yearFrom, yearTo };
}

/**
 * Универсальный добор товаров по наименованию запчасти, когда в прайсе нет явной привязки
 * к коду кузова (например, стойки WIND/WATCH с артикулом «334189 (FR) SU (WIND)» и OEM
 * 20310FC000, где модель не указана). Кандидат берётся, если:
 *  - товар относится к подходящему виду запчасти (категория/название);
 *  - указана марка автомобиля (SU, TY, NS …) или модель;
 *  - не указана другая модель того же производителя;
 *  - диапазон годов (если указан) пересекается с годами выпуска автомобиля.
 */
async function findCandidateProducts(
  db: Queryable,
  selection: VinSelectionResult,
  groups: string[][] | null,
  excludeIds: Set<number>,
  maxCandidates = 1500,
): Promise<SelectionProduct[]> {
  const profile = await getVehicleProfile(db, selection);
  if (!profile) return [];

  const cats = groups ? (await db.query<{ id: number; name: string }>('SELECT id, name FROM categories')).rows : [];
  const catIds = groups
    ? cats
        .filter((c) => {
          if (usableCategoryName(c.name) === '') return false;
          const hay = c.name.toLowerCase().replace(/ё/g, 'е');
          return groups.every((g) => g.some((alt) => hay.includes(alt)));
        })
        .map((c) => c.id)
    : [];
  const rows = catIds.length
    ? (await db.query(`${PRODUCT_SELECT} WHERE p.category_id = ANY($1::int[])`, [catIds])).rows
    : (await db.query(`${PRODUCT_SELECT}`)).rows;

  const candidates: SelectionProduct[] = [];
  for (const r of rows) {
    if (excludeIds.has(r.id)) continue;
    const p = mapProduct(r);
    if (groups) {
      const hay = [p.name, usableCategoryName(p.categoryName), p.article, p.oemNumber ?? '']
        .join(' ')
        .toLowerCase()
        .replace(/ё/g, 'е');
      if (!groups.every((g) => g.some((alt) => hay.includes(alt)))) continue;
    }

    const textUpper = `${p.name} ${p.article}`.toUpperCase();
    const tokens = new Set(textUpper.split(/[^A-Z0-9]+/).filter(Boolean));
    const modelMentioned = profile.modelTerms.some((t) => termInText(t, textUpper, tokens));
    if (!modelMentioned) {
      if (!profile.markers.some((m) => tokens.has(m))) continue;
      if (profile.otherModels.some((t) => termInText(t, textUpper, tokens))) continue;
    }
    const ranges = extractYearRanges(textUpper);
    if (ranges.length) {
      const yf = profile.yearFrom ?? 1980;
      const yt = profile.yearTo ?? 2027;
      if (!ranges.some((r) => Math.min(r.end, yt) >= Math.max(r.start, yf))) continue;
    }
    const yearTyped = ranges.length ? 0 : 1;
    const cand: SelectionProduct = {
      ...p,
      match: { source: 'candidate', priority: 0 },
    };
    (cand as any).__yearTyped = yearTyped;
    candidates.push(cand);
  }
  candidates.sort((a, b) => {
    const ya = (a as any).__yearTyped as number;
    const yb = (b as any).__yearTyped as number;
    if (ya !== yb) return ya - yb;
    const s = Number(b.stock > 0) - Number(a.stock > 0);
    if (s) return s;
    return a.name.localeCompare(b.name, 'ru');
  });
  const limited = candidates.slice(0, maxCandidates).map(({ ...p }) => {
    delete (p as any).__yearTyped;
    return p;
  });
  return limited;
}

export interface PartOnlySearchResult {
  query: string;
  tokens: string[];
  total: number;
  items: SelectionProduct[];
}

/** Поиск по наименованию запчасти без номера кузова/VIN — по всему каталогу. */
export async function searchProductsByPart(db: Queryable, rawQuery: string, limit = 2000): Promise<PartOnlySearchResult> {
  const query = String(rawQuery ?? '').trim();
  const groups = partTokenGroups(query);
  const tokens = groups.map((g) => g[0]);
  if (!groups.length) return { query, tokens, total: 0, items: [] };

  const rows = (await db.query(`${PRODUCT_SELECT}`)).rows;
  const items: SelectionProduct[] = [];
  for (const r of rows) {
    const p = mapProduct(r);
    const hay = productHaystack(p);
    if (!groups.every((g) => g.some((alt) => hay.includes(alt)))) continue;
    items.push({ ...p, match: { source: 'part', priority: 0 } });
  }
  items.sort((a, b) => Number(b.stock > 0) - Number(a.stock > 0) || a.name.localeCompare(b.name, 'ru'));
  return { query, tokens, total: items.length, items: items.slice(0, limit) };
}

async function findPartInSelection(db: Queryable, selection: VinSelectionResult, partQuery: string): Promise<PartSearchResult> {
  const groups = partTokenGroups(partQuery);
  const tokens = groups.map((g) => g[0]);
  const notes: string[] = [];
  if (!groups.length) {
    return { query: partQuery, tokens, products: [], numbers: [], notes: ['Укажите наименование запчасти, например «подушка двигателя» или «колодки».'] };
  }
  const direct = selection.products.filter((p) => {
    const hay = productHaystack(p);
    return groups.every((g) => g.some((alt) => hay.includes(alt)));
  });
  const directIds = new Set(direct.map((p) => p.id));
  const candidates = await findCandidateProducts(db, selection, groups, directIds);
  const products = [...direct, ...candidates];

  if (!products.length) {
    const where = selection.matched
      ? `к автомобилю ${selection.matched.makeName} ${selection.matched.modelName}${selection.code ? ` (код ${selection.code})` : ''}`
      : selection.code
        ? `по коду кузова ${selection.code}`
        : `к VIN ${selection.vin}`;
    notes.push(
      `Среди товаров, подходящих ${where}, по запросу «${partQuery}» ничего не найдено. Откройте каталог производителя (кнопки выше), найдите OEM-номер детали по схеме узла и введите его в поле «Поиск по OEM-номеру».`,
    );
    return { query: partQuery, tokens, products: [], numbers: [], notes };
  }
  if (candidates.length) {
    notes.push(
      `Добавлены возможные совпадения по марке и годам выпуска (${candidates.length}): модель в наименовании не указана — сверьте применимость по OEM-номеру в каталоге.`,
    );
  }

  const ids = products.map((p) => p.id);
  const productById = new Map(products.map((p) => [p.id, p]));
  const refs = await db.query<{ productId: number; oemNumber: string; source: string }>(
    `SELECT product_id AS "productId", oem_number AS "oemNumber", source
     FROM product_oem_refs
     WHERE product_id = ANY($1::int[])
     ORDER BY CASE source WHEN 'oem' THEN 0 WHEN 'article' THEN 1 WHEN 'name' THEN 2 ELSE 3 END, oem_number`,
    [ids],
  );
  const rankOf = (source: string) => (source === 'oem' ? 0 : source === 'article' ? 1 : source === 'name' ? 2 : 3);
  const map = new Map<string, { oemNumber: string; rank: number; productIds: Set<number> }>();
  const add = (oem: string, source: string, productId: number) => {
    const norm = normalizeOemNumber(oem);
    if (norm.length < 5) return;
    const cur = map.get(norm);
    if (!cur) map.set(norm, { oemNumber: oem.toUpperCase(), rank: rankOf(source), productIds: new Set([productId]) });
    else {
      cur.rank = Math.min(cur.rank, rankOf(source));
      cur.productIds.add(productId);
    }
  };
  for (const r of refs.rows) add(r.oemNumber, r.source, r.productId);
  for (const p of products) if (p.oemNumber) add(p.oemNumber, 'oem', p.id);

  const numbers: PartNumberHit[] = [...map.values()]
    .sort((a, b) => a.rank - b.rank || b.productIds.size - a.productIds.size || a.oemNumber.localeCompare(b.oemNumber))
    .slice(0, 100)
    .map((e) => ({
      oemNumber: e.oemNumber,
      products: [...e.productIds]
        .map((id) => productById.get(id)!)
        .map((p) => ({ id: p.id, article: p.article, name: p.name, brandName: p.brandName, price: p.price, stock: p.stock })),
    }));

  if (!numbers.length) {
    notes.push(`Товары по запросу «${partQuery}» найдены, но OEM-/кросс-номера у них не указаны — уточните номер в каталоге производителя.`);
  }
  return { query: partQuery, tokens, products, numbers, notes };
}

async function selectVin17(db: Queryable, vinInput: unknown, manualModId?: number | null): Promise<VinSelectionResult> {
  const v = validateVin(vinInput);
  if (!v.valid) throw new HttpError(400, v.error ?? 'Некорректный VIN', undefined, 'INVALID_VIN');
  const vin = v.normalized;
  const notes: string[] = [];

  // --- 2. Точные совпадения по VIN-префиксам ---
  const prefixes = vinPrefixes(vin);
  const exactRes = await db.query<ExactRow>(
    `SELECT a.priority AS "aPriority", a.vin_prefix, a.vin_prefix_to, a.car_mod_id, ${PRODUCT_MATCH_COLUMNS}
     ${PRODUCT_MATCH_JOIN}
     WHERE a.vin_prefix IS NOT NULL
       AND (a.vin_prefix = ANY($1::text[])
            OR (a.vin_prefix_to IS NOT NULL AND LEFT($2, LENGTH(a.vin_prefix)) BETWEEN a.vin_prefix AND a.vin_prefix_to))
     ORDER BY a.priority DESC, LENGTH(a.vin_prefix) DESC, p.name`,
    [prefixes, vin],
  );

  const products = new Map<number, SelectionProduct>();
  const exactModIds = new Set<number>();
  for (const r of exactRes.rows) {
    if (r.car_mod_id) exactModIds.add(r.car_mod_id);
    const matchedPrefix = vin.slice(0, r.vin_prefix.length);
    const existing = products.get(r.id);
    if (existing) {
      // у одного товара может быть несколько подходящих VIN-диапазонов — оставляем лучший
      if (r.aPriority > existing.match.priority) {
        existing.match.priority = r.aPriority;
        existing.match.vinPrefix = r.vin_prefix;
        existing.match.vinPrefixTo = r.vin_prefix_to;
        existing.match.matchedPrefix = matchedPrefix;
      }
      continue;
    }
    const product = mapProduct(r);
    const match: SelectionMatch = {
      source: 'vin',
      priority: r.aPriority,
      vinPrefix: r.vin_prefix,
      vinPrefixTo: r.vin_prefix_to,
      matchedPrefix,
      mod: null,
    };
    products.set(r.id, { ...product, match });
  }
  if (products.size) {
    notes.push(`Найдено товаров с применимостью по VIN-префиксу: ${products.size}`);
  }

  // --- 3. Определение модификации ---
  const wmi = wmiOf(vin);
  const wmiMake = await loadMakeByWmi(db, wmi);
  const yearInfo = decodeVinYear(vin);
  const year = yearInfo.year;

  // Модификации, к которым привязаны товары, найденные по VIN-префиксу, — кандидаты на определение модификации
  if (products.size) {
    const linked = await db.query<{ car_mod_id: number }>(
      'SELECT DISTINCT car_mod_id FROM product_car_applicability WHERE product_id = ANY($1::int[]) AND car_mod_id IS NOT NULL',
      [[...products.keys()]],
    );
    for (const row of linked.rows) exactModIds.add(row.car_mod_id);
  }
  const refMods = await loadModsByIds(db, [...exactModIds]);

  let wmiCandidates: ModInfo[] = [];
  if (wmiMake) {
    if (year !== null) {
      wmiCandidates = await loadMakeMods(db, wmiMake.id, year);
      if (!wmiCandidates.length) {
        wmiCandidates = await loadMakeMods(db, wmiMake.id, null);
        if (wmiCandidates.length) {
          notes.push(`Год выпуска по VIN (${year}) не совпал ни с одной модификацией марки ${wmiMake.name} — показаны все модификации.`);
        }
      }
    } else {
      wmiCandidates = await loadMakeMods(db, wmiMake.id, null);
    }
  } else {
    notes.push(`Марка по WMI «${wmi}» не распознана.`);
  }
  if (year !== null) notes.push(`Год выпуска по 10-му символу VIN: ${year}`);

  let status: VinSelectionResult['status'];
  let resolvedBy: VinSelectionResult['resolvedBy'] = null;
  let resolvedMod: ModInfo | null = null;
  let candidates: ModInfo[] = [];
  let manualMod: ModInfo | null = null;

  if (manualModId) {
    manualMod = await getMod(db, manualModId);
    if (!manualMod) throw new HttpError(404, 'Выбранная модификация не найдена');
    resolvedMod = manualMod;
    resolvedBy = 'manual';
    status = 'resolved';
    candidates = wmiCandidates.length ? wmiCandidates : refMods;
    if (!candidates.some((m) => m.id === manualMod!.id)) candidates = [manualMod, ...candidates];
  } else if (refMods.length === 1) {
    resolvedMod = refMods[0];
    resolvedBy = 'vin_prefix';
    status = 'resolved';
    candidates = refMods;
  } else if (refMods.length > 1) {
    status = 'ambiguous';
    candidates = refMods;
  } else if (wmiCandidates.length === 1) {
    resolvedMod = wmiCandidates[0];
    resolvedBy = 'wmi_year';
    status = 'resolved';
    candidates = wmiCandidates;
  } else if (wmiCandidates.length > 1) {
    status = 'ambiguous';
    candidates = wmiCandidates;
  } else {
    status = 'unrecognized';
    candidates = [];
  }

  // --- 4. Товары по модификации ---
  if (resolvedMod) {
    const modRows = await loadModProducts(db, resolvedMod.id);
    for (const r of modRows) {
      const existing = products.get(r.id);
      if (existing) {
        existing.match.alsoByModification = true;
        continue;
      }
      products.set(r.id, {
        ...mapProduct(r),
        match: { source: 'modification', priority: r.aPriority, mod: resolvedMod },
      });
    }
  }

  const list = sortSelectionProducts(products);
  const make = wmiMake ?? (resolvedMod ? { id: resolvedMod.makeId, name: resolvedMod.makeName } : manualMod ? { id: manualMod.makeId, name: manualMod.makeName } : null);

  return {
    kind: 'vin',
    vin,
    valid: true,
    status,
    resolvedBy,
    make,
    year,
    yearCandidates: yearInfo.candidates,
    resolvedMod,
    candidates,
    products: list,
    notes,
    catalogs: buildCatalogLinks({ kind: 'vin', query: vin, makeName: make?.name ?? null }),
  };
}

function formatChassisYears(c: ChassisCodeInfo): string {
  if (c.yearFrom !== null && c.yearTo !== null) return c.yearFrom === c.yearTo ? `${c.yearFrom}` : `${c.yearFrom}–${c.yearTo}`;
  if (c.yearFrom !== null) return `${c.yearFrom}+`;
  if (c.yearTo !== null) return `до ${c.yearTo}`;
  return 'годы неизвестны';
}

async function selectFrame(
  db: Queryable,
  rawInput: string,
  manualChassisId?: number | null,
  manualModId?: number | null,
): Promise<VinSelectionResult> {
  const parsed = parseFrameNumber(rawInput);
  if (!parsed.ok) {
    throw new HttpError(
      400,
      `${parsed.error}. VIN — 17 символов; номер кузова — код и серийный номер через дефис, например NZE141-6012345.`,
      undefined,
      'INVALID_VEHICLE_ID',
    );
  }
  const { code, serial, prefix, normalized } = parsed.value;
  const notes: string[] = [];

  const tokens = [code, normalized, prefix ? `${prefix}-${code}` : ''].filter(Boolean);
  let matches = await findChassisByCode(db, tokens);
  if (manualChassisId) {
    const chosen = await getChassisById(db, manualChassisId);
    if (!chosen) throw new HttpError(404, 'Выбранный код кузова не найден');
    matches = [chosen];
  }

  const base = {
    kind: 'frame' as const,
    vin: serial ? `${code}-${serial}` : code,
    valid: true as const,
    code,
    serial,
    prefix,
    // каталог ищется по каноническому номеру без эмиссионного префикса
    catalogs: buildCatalogLinks({ kind: 'frame', query: normalized, code, serial }),
  };

  // Код кузова не найден в справочнике
  if (!matches.length) {
    const total = await countChassisCodes(db);
    notes.push(
      `Код кузова «${code}» не найден в справочнике (загружено кодов: ${total}). Проверьте номер кузова или выберите автомобиль вручную.`,
    );
    if (!/[A-Z]/.test(code)) notes.push('Код кузова обычно состоит из букв и цифр, например NZE141.');
    // Применимость товаров может быть указана для кода, которого нет в справочнике
    // (например, он определён из названий товаров) — показываем такие товары.
    const products = new Map<number, SelectionProduct>();
    for (const r of await loadChassisExactProducts(db, code)) {
      if (products.has(r.id)) continue;
      products.set(r.id, {
        ...mapProduct(r),
        match: { source: 'chassis', priority: r.aPriority, chassisCode: r.chassisCode },
      });
    }
    if (products.size) {
      notes.push(`В каталоге найдены товары с применимостью по коду кузова «${code}»: ${products.size}.`);
    }
    return {
      ...base,
      status: 'unrecognized',
      resolvedBy: null,
      make: null,
      year: null,
      yearCandidates: [],
      resolvedMod: null,
      candidates: [],
      chassisCandidates: [],
      matched: null,
      products: sortSelectionProducts(products),
      notes,
    };
  }

  // Один и тот же код у нескольких марок — предлагаем выбрать
  if (matches.length > 1) {
    notes.push(`Код кузова «${code}» найден у нескольких марок — выберите автомобиль.`);
    const products = new Map<number, SelectionProduct>();
    for (const r of await loadChassisExactProducts(db, code)) {
      if (products.has(r.id)) continue;
      products.set(r.id, {
        ...mapProduct(r),
        match: { source: 'chassis', priority: r.aPriority, chassisCode: r.chassisCode },
      });
    }
    return {
      ...base,
      status: 'ambiguous',
      resolvedBy: null,
      make: null,
      year: null,
      yearCandidates: [],
      resolvedMod: null,
      candidates: [],
      chassisCandidates: matches,
      matched: null,
      products: sortSelectionProducts(products),
      notes,
    };
  }

  const matched = matches[0];
  const hint = serialLengthHint(matched.makeName, serial);
  if (hint) notes.push(hint);

  let resolvedMod: ModInfo | null = null;
  if (matched.modId) resolvedMod = await getMod(db, matched.modId);
  let manualMod = false;
  if (manualModId) {
    const mm = await getMod(db, manualModId);
    if (!mm) throw new HttpError(404, 'Выбранная модификация не найдена');
    resolvedMod = mm;
    manualMod = true;
  }

  const products = new Map<number, SelectionProduct>();

  // Точные совпадения по коду кузова — применимость «по коду кузова»
  for (const r of await loadChassisExactProducts(db, code)) {
    const existing = products.get(r.id);
    if (existing) {
      if (r.aPriority > existing.match.priority) existing.match.priority = r.aPriority;
      continue;
    }
    products.set(r.id, {
      ...mapProduct(r),
      match: { source: 'chassis', priority: r.aPriority, chassisCode: r.chassisCode },
    });
  }

  // Товары по модификации поколения (или выбранной вручную)
  if (resolvedMod) {
    for (const r of await loadModProducts(db, resolvedMod.id)) {
      const existing = products.get(r.id);
      if (existing) {
        existing.match.alsoByModification = true;
        continue;
      }
      products.set(r.id, {
        ...mapProduct(r),
        match: { source: 'modification', priority: r.aPriority, mod: resolvedMod },
      });
    }
  }

  const gen = matched.generation ? `, ${matched.generation}` : '';
  notes.push(
    `Код кузова ${code}${serial ? '-' + serial : ''}: ${matched.makeName} ${matched.modelName}${gen}, ${formatChassisYears(matched)}.`,
  );
  if (matched.source) notes.push(`Источник данных о коде кузова: ${matched.source}${matched.license ? ` (${matched.license})` : ''}.`);

  const make = matched.makeId ? { id: matched.makeId, name: matched.makeName } : null;

  return {
    ...base,
    status: 'resolved',
    resolvedBy: manualMod ? 'manual' : null,
    make,
    year: matched.yearFrom,
    yearCandidates: [],
    resolvedMod,
    candidates: resolvedMod ? [resolvedMod] : [],
    chassisCandidates: [],
    matched,
    products: sortSelectionProducts(products),
    notes,
    catalogs: buildCatalogLinks({ kind: 'frame', query: normalized, code, serial, makeName: matched.makeName }),
  };
}
