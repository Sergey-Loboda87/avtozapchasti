import * as XLSX from 'xlsx';
import type { Db, Queryable } from '../db.js';
import { logger } from '../logger.js';
import type {
  ImportConflict,
  ImportReport,
  ImportRowError,
  ModSpec,
  ParsedRow,
  VinRange,
} from '../types.js';
import {
  cleanText,
  nameKey,
  parseApplicability,
  parseYearToken,
  isYearToken,
} from './applicability.js';
import { classifyPartType, UNCLASSIFIED_TYPE } from './partType.js';
import { autoCategoryPath } from './categoryTaxonomy.js';
import { typicalImageForType } from './partTypeImages.js';
import { parseFrameNumber } from './bodyNumber.js';
import { extractOemFromArticle } from './oemNumber.js';
import { deriveApplicabilityForProducts } from './nameApplicability.js';
import { syncOemRefsForProducts } from './oemRefs.js';

export const MAX_ARTICLE_LENGTH = 150;
/** Категория по умолчанию для товаров, вид которых не удалось определить */
export const DEFAULT_CATEGORY = UNCLASSIFIED_TYPE;
/** Обязательные колонки; category может отсутствовать — тогда вид запчасти определяется автоматически по наименованию и бренду */
export const REQUIRED_COLUMNS = ['article', 'name', 'brand', 'price', 'stock', 'category'] as const;
export const APPLICABILITY_COLUMNS = ['car_makes', 'car_models', 'car_mods', 'vin_ranges', 'car_codes'] as const;
export const OPTIONAL_COLUMNS = [
  'description',
  'oem_number',
  'image_url',
  'priority',
  ...APPLICABILITY_COLUMNS,
] as const;

/** Русские и альтернативные названия колонок -> канонические имена */
const HEADER_ALIASES: Record<string, string> = {
  артикул: 'article',
  код: 'article',
  наименование: 'name',
  название: 'name',
  товар: 'name',
  бренд: 'brand',
  производитель: 'brand',
  цена: 'price',
  стоимость: 'price',
  розничная: 'price',
  розничная_цена: 'price',
  цена_розничная: 'price',
  розн_цена: 'price',
  розн: 'price',
  розничная_цена_руб: 'price',
  остаток: 'stock',
  количество: 'stock',
  кол: 'stock',
  категория: 'category',
  раздел: 'category',
  описание: 'description',
  oem: 'oem_number',
  oem_номер: 'oem_number',
  oem_number: 'oem_number',
  номер_oem: 'oem_number',
  фото: 'image_url',
  изображение: 'image_url',
  image_url: 'image_url',
  приоритет: 'priority',
  priority: 'priority',
  марки: 'car_makes',
  марка_авто: 'car_makes',
  car_makes: 'car_makes',
  модели: 'car_models',
  модель_авто: 'car_models',
  car_models: 'car_models',
  модификации: 'car_mods',
  car_mods: 'car_mods',
  vin: 'vin_ranges',
  vin_диапазоны: 'vin_ranges',
  vin_ranges: 'vin_ranges',
  car_codes: 'car_codes',
  коды_кузова: 'car_codes',
  код_кузова: 'car_codes',
  номера_кузова: 'car_codes',
  chassis_codes: 'car_codes',
  body_codes: 'car_codes',
};

export function normalizeArticle(input: unknown): string {
  return cleanText(input).toUpperCase();
}

function cellText(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return Number.isInteger(v) ? v.toFixed(0) : String(v);
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v);
}

function parsePrice(v: unknown): { value: number | null; error?: string } {
  if (v === null || v === undefined || v === '') return { value: null, error: 'цена не указана' };
  let n: number;
  if (typeof v === 'number') {
    n = v;
  } else {
    const s = String(v).replace(/[\s\u00a0]+/g, '').replace(',', '.');
    if (!/^-?\d+(\.\d+)?$/.test(s)) return { value: null, error: `«${String(v)}» не является числом` };
    n = Number(s);
  }
  if (!Number.isFinite(n)) return { value: null, error: `«${String(v)}» не является числом` };
  if (n < 0) return { value: null, error: 'цена не может быть отрицательной' };
  if (n > 99_999_999.99) return { value: null, error: 'цена слишком большая (максимум 99 999 999.99)' };
  return { value: Math.round(n * 100) / 100 };
}

function parseStock(v: unknown): { value: number | null; error?: string; warning?: string } {
  if (v === null || v === undefined || v === '') return { value: null, error: 'остаток не указан' };
  let n: number;
  if (typeof v === 'number') {
    n = v;
  } else {
    const s = String(v).replace(/[\s\u00a0]+/g, '').replace(',', '.');
    if (!/^-?\d+(\.\d+)?$/.test(s)) return { value: null, error: `«${String(v)}» не является числом` };
    n = Number(s);
  }
  if (!Number.isFinite(n)) return { value: null, error: `«${String(v)}» не является числом` };
  if (!Number.isInteger(n)) return { value: null, error: 'остаток должен быть целым числом' };
  // Отрицательный остаток (пересорт) не блокирует импорт: товар получает 0, в отчёт пишется предупреждение
  if (n < 0) return { value: 0, warning: `отрицательный остаток (${n}) принят как 0` };
  if (n > 2_000_000_000) return { value: null, error: 'остаток слишком большой' };
  return { value: n };
}

export interface ParseFileResult {
  /** Ошибки уровня файла (пустой файл, нет обязательных колонок, не читается) */
  critical: ImportRowError[];
  rows: ParsedRow[];
  errors: ImportRowError[];
  warnings: ImportRowError[];
  notes: string[];
  conflicts: ImportConflict[];
  totalRows: number;
  /** Количество строк, не прошедших валидацию */
  invalidRows: number;
  /** Какие из колонок применимости присутствуют в заголовке файла */
  applicabilityColumns: string[];
  presentColumns: Set<string>;
  /** Была ли в файле колонка category (если нет — вид запчасти определяется классификатором) */
  hasCategoryColumn: boolean;
}

interface Occurrence {
  row: number;
  parsed: ParsedRow | null;
  errors: ImportRowError[];
}

const KNOWN_HEADER_FIELDS = new Set<string>([...REQUIRED_COLUMNS, ...OPTIONAL_COLUMNS]);

function mapHeaderRow(row: unknown[]): Map<string, number> {
  const map = new Map<string, number>();
  for (let c = 0; c < row.length; c++) {
    const norm = cellText(row[c]).trim().toLowerCase().replace(/[\s-]+/g, '_').replace(/[^a-z0-9_а-яё]/g, '');
    if (!norm) continue;
    const canonical = HEADER_ALIASES[norm] ?? norm;
    if (!map.has(canonical)) map.set(canonical, c);
  }
  return map;
}

/**
 * Разбор и валидация Excel-файла. Не обращается к БД.
 * Номера строк в отчёте соответствуют номерам строк в Excel (1-based, заголовок — строка 1).
 */
export function parseWorkbook(buffer: Buffer, opts: { currentYear?: number } = {}): ParseFileResult {
  const empty: ParseFileResult = {
    critical: [],
    rows: [],
    errors: [],
    warnings: [],
    notes: [],
    conflicts: [],
    totalRows: 0,
    invalidRows: 0,
    applicabilityColumns: [],
    presentColumns: new Set(),
    hasCategoryColumn: true,
  };

  // Проверяем сигнатуру файла: .xlsx — это ZIP (PK), .xls — OLE2 (D0 CF 11 E0)
  const isZip = buffer.length >= 4 && buffer[0] === 0x50 && buffer[1] === 0x4b && (buffer[2] === 0x03 || buffer[2] === 0x05 || buffer[2] === 0x07);
  const isOle = buffer.length >= 8 && buffer[0] === 0xd0 && buffer[1] === 0xcf && buffer[2] === 0x11 && buffer[3] === 0xe0 && buffer[4] === 0xa1 && buffer[5] === 0xb1 && buffer[6] === 0x1a && buffer[7] === 0xe1;
  if (!isZip && !isOle) {
    return { ...empty, critical: [{ row: null, code: 'FILE_UNREADABLE', message: 'Не удалось прочитать файл: это не корректный документ Excel (.xlsx/.xls)' }] };
  }
  let wb: XLSX.WorkBook;
  try {
    // Старые .xls (BIFF) из российских учётных систем часто в Windows-1251 — задаём кодовую страницу явно
    wb = XLSX.read(buffer, { type: 'buffer', cellDates: false, ...(isOle ? { codepage: 1251 } : {}) });
  } catch {
    return { ...empty, critical: [{ row: null, code: 'FILE_UNREADABLE', message: 'Не удалось прочитать файл: это не корректный документ Excel (.xlsx/.xls)' }] };
  }
  const sheetName = wb.SheetNames[0];
  const ws = sheetName ? wb.Sheets[sheetName] : undefined;
  if (!ws) {
    return { ...empty, critical: [{ row: null, code: 'FILE_EMPTY', message: 'Книга Excel не содержит листов' }] };
  }

  const aoa = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: true, defval: null, blankrows: true });
  const isRowEmpty = (r: unknown[] | undefined) => !r || r.every((c) => cellText(c).trim() === '');

  // Строка заголовков ищется среди первых 50 строк файла: отчёты часто содержат шапку/название перед таблицей.
  // Выбирается строка с максимальным числом распознанных колонок (минимум 2).
  let headerIdx = -1;
  let bestScore = 0;
  let colIndex = new Map<string, number>();
  for (let i = 0; i < Math.min(aoa.length, 50); i++) {
    const r = aoa[i];
    if (isRowEmpty(r)) continue;
    const mapped = mapHeaderRow(r as unknown[]);
    let score = 0;
    for (const key of mapped.keys()) if (KNOWN_HEADER_FIELDS.has(key)) score++;
    if (score > bestScore) {
      bestScore = score;
      headerIdx = i;
      colIndex = mapped;
    }
  }
  if (headerIdx === -1 || bestScore < 2) {
    // не нашли правдоподобный заголовок — берём первую непустую строку, чтобы выдать понятную ошибку
    headerIdx = -1;
    for (let i = 0; i < Math.min(aoa.length, 20); i++) {
      if (!isRowEmpty(aoa[i])) {
        headerIdx = i;
        break;
      }
    }
    if (headerIdx === -1) {
      return { ...empty, critical: [{ row: null, code: 'FILE_EMPTY', message: 'Файл пуст: не найдена строка заголовков' }] };
    }
    colIndex = mapHeaderRow((aoa[headerIdx] ?? []) as unknown[]);
  }

  const notes: string[] = [];
  const hasCategoryColumn = colIndex.has('category');
  const missing = REQUIRED_COLUMNS.filter((c) => !colIndex.has(c) && c !== 'category');
  if (missing.length) {
    return {
      ...empty,
      critical: [
        {
          row: headerIdx + 1,
          code: 'MISSING_COLUMNS',
          message: `В заголовке файла (строка ${headerIdx + 1}) отсутствуют обязательные колонки: ${missing.join(', ')}. Обязательные колонки: ${REQUIRED_COLUMNS.join(', ')}`,
        },
      ],
    };
  }
  if (!hasCategoryColumn) {
    notes.push('Колонка «category» отсутствует в файле — вид запчасти определён автоматически по наименованию и бренду (группировка каталога по видам запчастей).');
  }

  const presentColumns = new Set(colIndex.keys());
  const applicabilityColumns = APPLICABILITY_COLUMNS.filter((c) => presentColumns.has(c));

  const get = (row: unknown[], field: string): unknown => {
    const c = colIndex.get(field);
    return c === undefined ? undefined : row[c];
  };

  const occurrences = new Map<string, Occurrence[]>();
  const unkeyedErrors: ImportRowError[] = [];
  const allWarnings: ImportRowError[] = [];
  let totalRows = 0;
  let invalidRows = 0;
  let footerRows = 0;

  for (let i = headerIdx + 1; i < aoa.length; i++) {
    const raw = aoa[i];
    if (isRowEmpty(raw)) continue;
    const row = raw as unknown[];
    const excelRow = i + 1;
    // Итоговые строки отчётов («Итого:», «Всего» и т.п.) без артикула пропускаем
    if (!normalizeArticle(cellText(get(row, 'article'))) && /^(итого|всего|итог)(?=$|[\s:.,;\-–—])/i.test(cleanText(cellText(get(row, 'name'))))) {
      footerRows++;
      continue;
    }
    totalRows++;
    const errs: ImportRowError[] = [];
    const pushErr = (field: string, code: string, message: string, value?: unknown) => {
      errs.push({ row: excelRow, field, code, message, value: value === undefined ? undefined : cellText(value).slice(0, 120) });
    };
    const pushWarn = (field: string, code: string, message: string, value?: unknown) => {
      allWarnings.push({ row: excelRow, field, code, message, value: value === undefined ? undefined : cellText(value).slice(0, 120) });
    };

    // --- обязательные поля ---
    const article = normalizeArticle(cellText(get(row, 'article')));
    if (!article) pushErr('article', 'REQUIRED', 'Не указан артикул');
    else if (article.length > MAX_ARTICLE_LENGTH) pushErr('article', 'TOO_LONG', `Артикул длиннее ${MAX_ARTICLE_LENGTH} символов`, article);

    const name = cleanText(cellText(get(row, 'name')));
    if (!name) pushErr('name', 'REQUIRED', 'Не указано наименование');
    else if (name.length > 255) pushErr('name', 'TOO_LONG', 'Наименование длиннее 255 символов');

    const brand = cleanText(cellText(get(row, 'brand')));
    if (!brand) pushErr('brand', 'REQUIRED', 'Не указан производитель (brand)');
    else if (brand.length > 150) pushErr('brand', 'TOO_LONG', 'Название производителя длиннее 150 символов');

    const categoryRaw = cleanText(cellText(get(row, 'category')));
    let categoryPath: string[] = [];
    if (!categoryRaw) {
      if (hasCategoryColumn) pushErr('category', 'REQUIRED', 'Не указана категория');
      else categoryPath = [classifyPartType(name, brand) || UNCLASSIFIED_TYPE];
    } else {
      categoryPath = categoryRaw
        .split(/\s*[\\/>]\s*/)
        .map((s) => cleanText(s))
        .filter(Boolean);
      if (!categoryPath.length) pushErr('category', 'REQUIRED', 'Не указана категория');
      else if (categoryPath.length > 3) pushErr('category', 'TOO_DEEP', 'Слишком глубокий путь категории (максимум 3 уровня)');
      else if (categoryPath.some((p) => p.length > 150)) pushErr('category', 'TOO_LONG', 'Название категории длиннее 150 символов');
    }

    const priceRaw = get(row, 'price');
    const price = parsePrice(priceRaw);
    if (price.error) pushErr('price', 'INVALID', `Некорректная цена: ${price.error}`, priceRaw);

    const stockRaw = get(row, 'stock');
    const stock = parseStock(stockRaw);
    if (stock.error) pushErr('stock', 'INVALID', `Некорректный остаток: ${stock.error}`, stockRaw);
    else if (stock.warning) pushWarn('stock', 'NEGATIVE_CLAMPED', `Остаток скорректирован: ${stock.warning}`, stockRaw);

    // --- опциональные поля ---
    let description: string | null = null;
    if (presentColumns.has('description')) {
      const d = cellText(get(row, 'description')).trim();
      if (d.length > 10000) pushErr('description', 'TOO_LONG', 'Описание длиннее 10000 символов');
      description = d || null;
    }

    let oemNumber: string | null = null;
    if (presentColumns.has('oem_number')) {
      const o = cleanText(cellText(get(row, 'oem_number')));
      if (o.length > 120) pushErr('oem_number', 'TOO_LONG', 'OEM-номер длиннее 120 символов');
      oemNumber = o || null;
    }
    // OEM-номер не задан (нет колонки или пустая ячейка) — извлекаем из артикула вида «НОМЕР (БРЕНД)»
    if (!oemNumber) oemNumber = extractOemFromArticle(article);

    let imageUrl: string | null = null;
    if (presentColumns.has('image_url')) {
      const u = cellText(get(row, 'image_url')).trim();
      if (u && u.length > 500) pushErr('image_url', 'TOO_LONG', 'Ссылка на изображение длиннее 500 символов');
      else if (u && !/^(https?:\/\/|\/)/i.test(u)) pushErr('image_url', 'INVALID', 'Ссылка на изображение должна начинаться с http(s):// или /', u);
      imageUrl = u || null;
    }
    const ownImage = !!imageUrl;
    // Если своей ссылки на фото нет — подставляем типовую фотографию вида запчасти
    // (изображение, загруженное для группы товаров в админке, применяется при записи в БД)
    if (!imageUrl) imageUrl = typicalImageForType(classifyPartType(name, brand));

    let priority: number | null = null;
    if (presentColumns.has('priority')) {
      const pRaw = get(row, 'priority');
      const pText = cellText(pRaw).trim();
      if (pText !== '') {
        const p = Number(pText);
        if (!Number.isInteger(p) || p < -1000 || p > 1000) pushErr('priority', 'INVALID', 'Приоритет должен быть целым числом от -1000 до 1000', pRaw);
        else priority = p;
      }
    }

    // --- применимость ---
    let mods: ModSpec[] = [];
    let models: { make: string; model: string }[] = [];
    let vinRanges: VinRange[] = [];
    let chassisCodes: string[] = [];
    if (applicabilityColumns.length) {
      const parsed = parseApplicability(
        {
          makes: cellText(get(row, 'car_makes')),
          models: cellText(get(row, 'car_models')),
          mods: cellText(get(row, 'car_mods')),
          vinRanges: cellText(get(row, 'vin_ranges')),
        },
        { currentYear: opts.currentYear },
      );
      for (const issue of parsed.errors) pushErr(issue.field, 'APPLICABILITY', issue.message);
      mods = parsed.mods;
      models = parsed.models;
      vinRanges = parsed.vinRanges;
    }

    // --- коды кузова (car_codes): NZE141, ZRE142, DBA-NZE141 … ---
    if (applicabilityColumns.includes('car_codes')) {
      const rawCodes = cellText(get(row, 'car_codes'));
      for (const token of rawCodes.split(/[,;\n\r]+/).map((t) => cleanText(t)).filter(Boolean)) {
        const parsedCode = parseFrameNumber(token);
        if (!parsedCode.ok) pushErr('car_codes', 'APPLICABILITY', 'Некорректный код кузова «' + token + '»: ' + parsedCode.error);
        else if (!chassisCodes.includes(parsedCode.value.code)) chassisCodes.push(parsedCode.value.code);
      }
    }

    const parsedRow: ParsedRow | null =
      errs.length === 0
        ? {
            row: excelRow,
            article,
            name,
            brand,
            categoryPath,
            price: price.value!,
            stock: stock.value!,
            description,
            oemNumber,
            imageUrl,
            ownImage,
            mods,
            models,
            vinRanges,
            chassisCodes,
            priority,
          }
        : null;

    if (!article) {
      // строку нельзя привязать к артикулу — ошибки не перекрываются дублями
      unkeyedErrors.push(...errs);
    } else {
      const list = occurrences.get(article) ?? [];
      list.push({ row: excelRow, parsed: parsedRow, errors: errs });
      occurrences.set(article, list);
    }
  }

  if (totalRows === 0) {
    return { ...empty, critical: [{ row: null, code: 'NO_DATA', message: 'Файл не содержит строк с данными (после заголовка нет заполненных строк)' }] };
  }

  const rows: ParsedRow[] = [];
  const errors: ImportRowError[] = [...unkeyedErrors];
  const conflicts: ImportConflict[] = [];

  for (const [article, list] of occurrences) {
    const last = list[list.length - 1];
    if (list.length > 1) {
      conflicts.push({
        article,
        rows: list.map((o) => o.row),
        usedRow: last.row,
        message: `Артикул «${article}» встречается в строках ${list.map((o) => o.row).join(', ')} — использована последняя строка (${last.row})`,
      });
    }
    if (last.errors.length) {
      errors.push(...last.errors);
      invalidRows++;
    } else if (last.parsed) rows.push(last.parsed);
  }

  errors.sort((a, b) => (a.row ?? 0) - (b.row ?? 0));
  rows.sort((a, b) => a.row - b.row);

  invalidRows += new Set(unkeyedErrors.map((e) => e.row)).size;
  // предупреждения оставляем только для строк, которые реально импортируются
  const importedRows = new Set(rows.map((r) => r.row));
  const warnings = allWarnings.filter((w) => w.row !== null && importedRows.has(w.row)).sort((a, b) => (a.row ?? 0) - (b.row ?? 0));
  if (footerRows > 0) notes.push(`Пропущено итоговых строк (без артикула): ${footerRows}.`);
  return { critical: [], rows, errors, warnings, notes, conflicts, totalRows, invalidRows, applicabilityColumns, presentColumns, hasCategoryColumn };
}

// ---------------------------------------------------------------------------
// Применение импорта к БД
// ---------------------------------------------------------------------------

function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

function modKey(
  modelId: number,
  spec: { yearFrom: number | null; yearTo: number | null; engine: string | null; transmission: string | null; otherSpecs: string | null },
): string {
  return [
    modelId,
    spec.yearFrom ?? '',
    spec.yearTo ?? '',
    nameKey(spec.engine ?? ''),
    nameKey(spec.transmission ?? ''),
    nameKey(spec.otherSpecs ?? ''),
  ].join('|');
}

interface Dicts {
  brands: Map<string, number>;
  categories: Map<string, number>;
  /** Изображения групп товаров: category_id -> image_url (загружено из админки) */
  categoryImages: Map<number, string | null>;
  /** Родительские категории: category_id -> parent_id */
  categoryParent: Map<number, number | null>;
  makes: Map<string, number>;
  models: Map<string, number>;
  mods: Map<string, number>;
}

async function loadDicts(tx: Queryable): Promise<Dicts> {
  const [brands, categories, makes, models, mods] = await Promise.all([
    tx.query<{ id: number; name: string }>('SELECT id, name FROM brands'),
    tx.query<{ id: number; name: string; parent_id: number | null; image_url: string | null }>('SELECT id, name, parent_id, image_url FROM categories'),
    tx.query<{ id: number; name: string }>('SELECT id, name FROM cars_makes'),
    tx.query<{ id: number; make_id: number; name: string }>('SELECT id, make_id, name FROM cars_models'),
    tx.query<{
      id: number;
      model_id: number;
      year_from: number | null;
      year_to: number | null;
      engine: string | null;
      transmission: string | null;
      other_specs: string | null;
    }>('SELECT id, model_id, year_from, year_to, engine, transmission, other_specs FROM cars_mods'),
  ]);
  const d: Dicts = {
    brands: new Map(brands.rows.map((r) => [nameKey(r.name), r.id])),
    categories: new Map(categories.rows.map((r) => [`${r.parent_id ?? 0}:${nameKey(r.name)}`, r.id])),
    categoryImages: new Map(categories.rows.map((r) => [r.id, r.image_url ?? null])),
    categoryParent: new Map(categories.rows.map((r) => [r.id, r.parent_id ?? null])),
    makes: new Map(makes.rows.map((r) => [nameKey(r.name), r.id])),
    models: new Map(models.rows.map((r) => [`${r.make_id}:${nameKey(r.name)}`, r.id])),
    mods: new Map(
      mods.rows.map((r) => [
        modKey(r.model_id, {
          yearFrom: r.year_from,
          yearTo: r.year_to,
          engine: r.engine,
          transmission: r.transmission,
          otherSpecs: r.other_specs,
        }),
        r.id,
      ]),
    ),
  };
  return d;
}

async function ensureBrand(tx: Queryable, d: Dicts, name: string): Promise<number> {
  const key = nameKey(name);
  const cached = d.brands.get(key);
  if (cached) return cached;
  const ins = await tx.query<{ id: number }>(
    'INSERT INTO brands (name) VALUES ($1) ON CONFLICT (lower(name)) DO NOTHING RETURNING id',
    [name],
  );
  const id = ins.rows[0]?.id ?? (await tx.query<{ id: number }>('SELECT id FROM brands WHERE lower(name) = lower($1)', [name])).rows[0].id;
  d.brands.set(key, id);
  return id;
}

async function ensureCategory(tx: Queryable, d: Dicts, parentId: number | null, part: string): Promise<number> {
  const key = `${parentId ?? 0}:${nameKey(part)}`;
  const cached = d.categories.get(key);
  if (cached !== undefined) return cached;
  const ins = await tx.query<{ id: number }>(
    'INSERT INTO categories (name, parent_id) VALUES ($1, $2) ON CONFLICT (COALESCE(parent_id, 0), lower(name)) DO NOTHING RETURNING id',
    [part, parentId],
  );
  let newId = ins.rows[0]?.id;
  if (newId === undefined) {
    const res = await tx.query<{ id: number }>(
      'SELECT id FROM categories WHERE COALESCE(parent_id, 0) = $1 AND lower(name) = lower($2)',
      [parentId ?? 0, part],
    );
    newId = res.rows[0].id;
  }
  d.categories.set(key, newId);
  d.categoryImages.set(newId, null);
  d.categoryParent.set(newId, parentId);
  return newId;
}

async function ensureCategoryPath(tx: Queryable, d: Dicts, path: string[]): Promise<number> {
  let parentId: number | null = null;
  for (const part of path) {
    parentId = await ensureCategory(tx, d, parentId, part);
  }
  return parentId as number;
}

async function ensureMake(tx: Queryable, d: Dicts, name: string): Promise<number> {
  const key = nameKey(name);
  const cached = d.makes.get(key);
  if (cached) return cached;
  const ins = await tx.query<{ id: number }>(
    'INSERT INTO cars_makes (name) VALUES ($1) ON CONFLICT (lower(name)) DO NOTHING RETURNING id',
    [name],
  );
  const id = ins.rows[0]?.id ?? (await tx.query<{ id: number }>('SELECT id FROM cars_makes WHERE lower(name) = lower($1)', [name])).rows[0].id;
  d.makes.set(key, id);
  return id;
}

async function ensureModel(tx: Queryable, d: Dicts, makeName: string, modelName: string): Promise<number> {
  const makeId = await ensureMake(tx, d, makeName);
  const key = `${makeId}:${nameKey(modelName)}`;
  const cached = d.models.get(key);
  if (cached) return cached;
  const ins = await tx.query<{ id: number }>(
    'INSERT INTO cars_models (make_id, name) VALUES ($1, $2) ON CONFLICT (make_id, lower(name)) DO NOTHING RETURNING id',
    [makeId, modelName],
  );
  const id =
    ins.rows[0]?.id ??
    (
      await tx.query<{ id: number }>('SELECT id FROM cars_models WHERE make_id = $1 AND lower(name) = lower($2)', [
        makeId,
        modelName,
      ])
    ).rows[0].id;
  d.models.set(key, id);
  return id;
}

async function ensureMod(tx: Queryable, d: Dicts, spec: ModSpec): Promise<number> {
  const modelId = await ensureModel(tx, d, spec.make, spec.model);
  const key = modKey(modelId, spec);
  const cached = d.mods.get(key);
  if (cached) return cached;
  const ins = await tx.query<{ id: number }>(
    'INSERT INTO cars_mods (model_id, year_from, year_to, engine, transmission, other_specs) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id',
    [modelId, spec.yearFrom, spec.yearTo, spec.engine, spec.transmission, spec.otherSpecs],
  );
  const id = ins.rows[0].id;
  d.mods.set(key, id);
  return id;
}

/** Изображение группы товаров с учётом иерархии: своя категория -> родительская -> ... -> null. */
function resolveCategoryImage(d: Dicts, categoryId: number): string | null {
  let cur: number | null | undefined = categoryId;
  for (let depth = 0; depth < 10 && cur; depth++) {
    const img = d.categoryImages.get(cur);
    if (img) return img;
    cur = d.categoryParent.get(cur) ?? null;
  }
  return null;
}

/** Модификации строки для привязки: явные из car_mods + «универсальные» для моделей из car_models. */
function effectiveMods(row: ParsedRow): ModSpec[] {
  const out = [...row.mods];
  const explicitModels = new Set(row.mods.map((m) => `${nameKey(m.make)}|${nameKey(m.model)}`));
  for (const m of row.models) {
    if (explicitModels.has(`${nameKey(m.make)}|${nameKey(m.model)}`)) continue;
    out.push({ make: m.make, model: m.model, yearFrom: null, yearTo: null, engine: null, transmission: null, otherSpecs: null });
  }
  return out;
}

interface ApplyResult {
  created: number;
  updated: number;
}

async function applyRows(
  tx: Queryable,
  rows: ParsedRow[],
  applicabilityColumns: string[],
  presentColumns: Set<string>,
  hasCategoryColumn: boolean,
): Promise<ApplyResult> {
  const d = await loadDicts(tx);

  // Существующие артикулы — внутри транзакции
  const existing = new Set<string>();
  for (const part of chunk(rows.map((r) => r.article), 1000)) {
    const res = await tx.query<{ article: string }>('SELECT article FROM products WHERE article = ANY($1::text[])', [part]);
    for (const r of res.rows) existing.add(r.article);
  }
  const created = rows.filter((r) => !existing.has(r.article)).length;
  const updated = rows.length - created;

  // 1. Справочники и id-шники
  const prepared: { row: ParsedRow; brandId: number; categoryId: number; modIds: number[]; imageUrl: string | null }[] = [];
  for (const row of rows) {
    const brandId = await ensureBrand(tx, d, row.brand);
    const categoryId = await ensureCategoryPath(
      tx,
      d,
      hasCategoryColumn ? row.categoryPath : autoCategoryPath(row.categoryPath[0] ?? UNCLASSIFIED_TYPE),
    );
    const modIds: number[] = [];
    if (applicabilityColumns.length) {
      for (const spec of effectiveMods(row)) modIds.push(await ensureMod(tx, d, spec));
    }
    // Если в строке нет своей ссылки на фото, а у группы товаров загружено изображение — используем его
    const categoryImage = resolveCategoryImage(d, categoryId);
    const imageUrl = !row.ownImage && categoryImage ? categoryImage : row.imageUrl;
    prepared.push({ row, brandId, categoryId, modIds, imageUrl });
  }

  // 2. Товары — батч-upsert по артикулу
  const hasDesc = presentColumns.has('description');
  const hasOem = presentColumns.has('oem_number');
  const hasImage = presentColumns.has('image_url');
  const productIds = new Map<string, number>();

  for (const part of chunk(prepared, 400)) {
    const values: string[] = [];
    const params: unknown[] = [];
    let p = 1;
    for (const item of part) {
      const { row } = item;
      values.push(`($${p++}, $${p++}, $${p++}, $${p++}, $${p++}, $${p++}, $${p++}, $${p++}, $${p++})`);
      params.push(
        row.article,
        row.name,
        item.brandId,
        item.categoryId,
        row.price,
        row.stock,
        row.description,
        row.oemNumber,
        item.imageUrl,
      );
    }
    const sql = `
      INSERT INTO products (article, name, brand_id, category_id, price, stock, description, oem_number, image_url)
      VALUES ${values.join(', ')}
      ON CONFLICT (article) DO UPDATE SET
        name = EXCLUDED.name,
        brand_id = EXCLUDED.brand_id,
        category_id = EXCLUDED.category_id,
        price = EXCLUDED.price,
        stock = EXCLUDED.stock,
        description = ${hasDesc ? 'EXCLUDED.description' : 'products.description'},
        oem_number = ${hasOem ? 'EXCLUDED.oem_number' : 'COALESCE(products.oem_number, EXCLUDED.oem_number)'},
        image_url = ${hasImage ? 'EXCLUDED.image_url' : 'products.image_url'},
        updated_at = now()
      RETURNING id, article`;
    const res = await tx.query<{ id: number; article: string }>(sql, params);
    for (const r of res.rows) productIds.set(r.article, r.id);
  }

  // 3. Применимость — полная замена для импортированных товаров
  if (applicabilityColumns.length) {
    const ids = [...productIds.values()];
    for (const part of chunk(ids, 1000)) {
      await tx.query('DELETE FROM product_car_applicability WHERE product_id = ANY($1::int[])', [part]);
    }

    const tuples: unknown[][] = [];
    const seen = new Set<string>();
    for (const item of prepared) {
      const pid = productIds.get(item.row.article)!;
      for (const modId of item.modIds) {
        const key = `${pid}|${modId}|`;
        if (seen.has(key)) continue;
        seen.add(key);
        tuples.push([pid, modId, null, null, item.row.priority ?? 0, null]);
      }
      for (const v of item.row.vinRanges) {
        const key = `${pid}||${v.prefix}|${v.prefixTo ?? ''}`;
        if (seen.has(key)) continue;
        seen.add(key);
        tuples.push([pid, null, v.prefix, v.prefixTo, item.row.priority ?? 10, null]);
      }
      for (const code of item.row.chassisCodes) {
        const key = pid + '|||' + code.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        tuples.push([pid, null, null, null, item.row.priority ?? 12, code]);
      }
    }
    for (const part of chunk(tuples, 1000)) {
      const values: string[] = [];
      const params: unknown[] = [];
      let p = 1;
      for (const t of part) {
        values.push(`($${p++}, $${p++}, $${p++}, $${p++}, $${p++}, $${p++})`);
        params.push(...t);
      }
      await tx.query(
        `INSERT INTO product_car_applicability (product_id, car_mod_id, vin_prefix, vin_prefix_to, priority, chassis_code) VALUES ${values.join(', ')}`,
        params,
      );
    }
  }

  // 4. Применимость по коду кузова из наименований товаров (source='derived').
  // Если справочник кодов кузова пуст — шаг ничего не делает.
  await deriveApplicabilityForProducts(tx, [...productIds.values()]);

  // 5. OEM- и кросс-номера из артикула/наименования/описания для поиска по OEM из каталога.
  await syncOemRefsForProducts(tx, [...productIds.values()]);

  return { created, updated };
}

export interface RunImportOptions {
  mode: 'dry_run' | 'apply';
  /** Разрешить импорт корректных строк при наличии ошибок в других строках */
  allowPartial?: boolean;
  fileName: string;
  fileSize?: number;
  storedFile?: string | null;
  user?: { id: number; username: string } | null;
  currentYear?: number;
}

async function saveLog(db: Db, report: ImportReport, storedFile: string | null, user?: { id: number; username: string } | null) {
  const res = await db.query<{ id: number }>(
    `INSERT INTO import_logs (user_id, username, file_name, stored_file, file_size, mode, status,
        total_rows, valid_rows, created_count, updated_count, error_count, conflict_count, duration_ms, report)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
     RETURNING id`,
    [
      user?.id ?? null,
      user?.username ?? null,
      report.fileName,
      storedFile,
      report.fileSize,
      report.mode,
      report.status,
      report.totals.rows,
      report.totals.valid,
      report.totals.created,
      report.totals.updated,
      report.totals.errors,
      report.totals.conflicts,
      report.durationMs,
      JSON.stringify(report),
    ],
  );
  report.id = res.rows[0].id;
}

export async function runImport(db: Db, buffer: Buffer, opts: RunImportOptions): Promise<ImportReport> {
  const started = new Date();
  const t0 = Date.now();
  const parsed = parseWorkbook(buffer, { currentYear: opts.currentYear });

  const baseReport = (): ImportReport => ({
    mode: opts.mode,
    fileName: opts.fileName,
    fileSize: opts.fileSize ?? buffer.length,
    startedAt: started.toISOString(),
    finishedAt: started.toISOString(),
    durationMs: 0,
    status: 'completed',
    totals: { rows: parsed.totalRows, valid: 0, invalid: 0, created: 0, updated: 0, skipped: 0, conflicts: parsed.conflicts.length, errors: 0, warnings: parsed.warnings.length },
    errors: [],
    warnings: parsed.warnings,
    notes: parsed.notes,
    conflicts: parsed.conflicts,
  });

  const finish = async (report: ImportReport): Promise<ImportReport> => {
    report.finishedAt = new Date().toISOString();
    report.durationMs = Date.now() - t0;
    report.totals.errors = report.errors.length;
    report.totals.warnings = report.warnings?.length ?? 0;
    report.totals.conflicts = report.conflicts.length;
    try {
      await saveLog(db, report, opts.storedFile ?? null, opts.user);
    } catch (err) {
      logger.error('importer: не удалось сохранить журнал импорта', { error: String(err) });
    }
    logger.info('importer: импорт завершён', {
      id: report.id,
      mode: report.mode,
      status: report.status,
      fileName: report.fileName,
      user: opts.user?.username ?? null,
      totals: report.totals,
      durationMs: report.durationMs,
    });
    return report;
  };

  // Критические ошибки уровня файла
  if (parsed.critical.length) {
    const report = baseReport();
    report.status = 'failed';
    report.message = parsed.critical[0].message;
    report.errors = parsed.critical;
    report.warnings = [];
    report.notes = [];
    return finish(report);
  }

  const report = baseReport();
  report.errors = parsed.errors;
  report.totals.valid = parsed.rows.length;
  report.totals.invalid = parsed.invalidRows;
  report.totals.skipped = parsed.totalRows - parsed.rows.length;

  const countExisting = async (queryable: Queryable): Promise<Set<string>> => {
    const set = new Set<string>();
    for (const part of chunk(parsed.rows.map((r) => r.article), 1000)) {
      const res = await queryable.query<{ article: string }>('SELECT article FROM products WHERE article = ANY($1::text[])', [part]);
      for (const r of res.rows) set.add(r.article);
    }
    return set;
  };

  if (opts.mode === 'dry_run') {
    const existing = await countExisting(db);
    const createdList = parsed.rows.filter((r) => !existing.has(r.article)).map((r) => r.article);
    const updatedList = parsed.rows.filter((r) => existing.has(r.article)).map((r) => r.article);
    report.planned = true;
    report.totals.created = createdList.length;
    report.totals.updated = updatedList.length;
    report.preview = { createdArticles: createdList.slice(0, 200), updatedArticles: updatedList.slice(0, 200) };
    if (report.errors.length) {
      report.message = `Пробный прогон: корректных строк ${parsed.rows.length}, с ошибками ${report.totals.invalid}. Исправьте ошибки перед применением.`;
    }
    return finish(report);
  }

  // apply
  if (report.errors.length && !opts.allowPartial) {
    report.status = 'rolled_back';
    report.message = `Импорт отменён: найдено ошибок в строках — ${report.errors.length}. Исправьте файл или включите импорт корректных строк. Изменения не применены.`;
    return finish(report);
  }

  if (parsed.rows.length === 0) {
    report.status = 'rolled_back';
    report.message = 'Нет корректных строк для импорта. Изменения не применены.';
    return finish(report);
  }

  try {
    const result = await db.tx((tx) =>
      applyRows(tx, parsed.rows, parsed.applicabilityColumns, parsed.presentColumns, parsed.hasCategoryColumn),
    );
    report.totals.created = result.created;
    report.totals.updated = result.updated;
    report.status = 'completed';
    if (report.errors.length) {
      report.message = `Импорт выполнен частично: применены корректные строки (${parsed.rows.length}), строк с ошибками пропущено — ${report.totals.invalid}.`;
    }
    return finish(report);
  } catch (err) {
    logger.error('importer: ошибка транзакции, выполнен откат', { error: err instanceof Error ? err.message : String(err) });
    report.status = 'failed';
    report.totals.created = 0;
    report.totals.updated = 0;
    report.message = 'Критическая ошибка при записи в БД — все изменения отменены (ROLLBACK).';
    report.errors.push({
      row: null,
      code: 'TRANSACTION_FAILED',
      message: err instanceof Error ? err.message : String(err),
    });
    return finish(report);
  }
}

/** Утилита для тестов и ручного парсинга года (реэкспорт). */
export { parseYearToken, isYearToken };
