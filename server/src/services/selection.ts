import type { Db, Queryable } from '../db.js';
import { HttpError } from '../errors.js';
import type { ModInfo, SelectionMatch, SelectionProduct } from '../types.js';
import { decodeVinYear, validateVin, vinPrefixes, wmiOf } from './vin.js';
import { MOD_SELECT, getMod, mapProduct } from './catalog.js';

export interface VinSelectionResult {
  vin: string;
  valid: true;
  /** resolved — модификация определена; ambiguous — нужно выбрать из candidates; unrecognized — марка/модель не распознаны */
  status: 'resolved' | 'ambiguous' | 'unrecognized';
  resolvedBy: 'manual' | 'vin_prefix' | 'wmi_year' | null;
  make: { id: number; name: string } | null;
  year: number | null;
  yearCandidates: number[];
  resolvedMod: ModInfo | null;
  candidates: ModInfo[];
  products: SelectionProduct[];
  notes: string[];
}

interface ExactRow {
  [key: string]: any;
  id: number;
  aPriority: number;
  vin_prefix: string;
  vin_prefix_to: string | null;
  car_mod_id: number | null;
}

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

/**
 * Подбор товаров по VIN.
 *
 * 1. Валидация формата VIN.
 * 2. Точные совпадения по vin_prefix (префикс или диапазон) — применимость «по VIN».
 * 3. Если VIN-совпадения однозначно указывают модификацию — она определена;
 *    иначе модификация ищется по WMI (марке) и году выпуска (10-й символ VIN).
 * 4. Если модификация однозначна — добавляются товары, подходящие по модификации.
 *    Если вариантов несколько (или марка не распознана) — возвращаются кандидаты
 *    и статус ambiguous/unrecognized для ручного выбора на фронтенде.
 */
export async function selectByVin(db: Queryable, vinInput: unknown, manualModId?: number | null): Promise<VinSelectionResult> {
  const v = validateVin(vinInput);
  if (!v.valid) throw new HttpError(400, v.error ?? 'Некорректный VIN', undefined, 'INVALID_VIN');
  const vin = v.normalized;
  const notes: string[] = [];

  // --- 2. Точные совпадения по VIN-префиксам ---
  const prefixes = vinPrefixes(vin);
  const exactRes = await db.query<ExactRow>(
    `SELECT p.id, p.article, p.name,
            p.brand_id AS "brandId", b.name AS "brandName",
            p.category_id AS "categoryId", c.name AS "categoryName",
            p.price::float8 AS price, p.stock, p.description,
            p.oem_number AS "oemNumber", p.image_url AS "imageUrl",
            p.created_at AS "createdAt", p.updated_at AS "updatedAt",
            a.priority AS "aPriority", a.vin_prefix, a.vin_prefix_to, a.car_mod_id
     FROM product_car_applicability a
     JOIN products p ON p.id = a.product_id
     JOIN brands b ON b.id = p.brand_id
     JOIN categories c ON c.id = p.category_id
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
      if (r.car_mod_id) existing.match.mod = existing.match.mod ?? null;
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
    const modRes = await db.query(
      `SELECT a.id AS "aId", a.priority AS "aPriority", p.id, p.article, p.name,
              p.brand_id AS "brandId", b.name AS "brandName",
              p.category_id AS "categoryId", c.name AS "categoryName",
              p.price::float8 AS price, p.stock, p.description,
              p.oem_number AS "oemNumber", p.image_url AS "imageUrl",
              p.created_at AS "createdAt", p.updated_at AS "updatedAt"
       FROM product_car_applicability a
       JOIN products p ON p.id = a.product_id
       JOIN brands b ON b.id = p.brand_id
       JOIN categories c ON c.id = p.category_id
       WHERE a.car_mod_id = $1
          OR a.car_mod_id IN (
            SELECT w.id FROM cars_mods w
            WHERE w.model_id = (SELECT model_id FROM cars_mods WHERE id = $1)
              AND w.year_from IS NULL AND w.year_to IS NULL AND w.engine IS NULL AND w.transmission IS NULL AND w.other_specs IS NULL)
       ORDER BY a.priority DESC, p.name`,
      [resolvedMod.id],
    );
    for (const r of modRes.rows) {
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

  // Сортировка: сначала «по VIN», затем по приоритету, наличию и названию
  const list = [...products.values()].sort((a, b) => {
    const g = (a.match.source === 'vin' ? 0 : 1) - (b.match.source === 'vin' ? 0 : 1);
    if (g) return g;
    if (b.match.priority !== a.match.priority) return b.match.priority - a.match.priority;
    const p = (b.match.matchedPrefix?.length ?? 0) - (a.match.matchedPrefix?.length ?? 0);
    if (p) return p;
    const s = Number(b.stock > 0) - Number(a.stock > 0);
    if (s) return s;
    return a.name.localeCompare(b.name, 'ru');
  });

  const make = wmiMake ?? (resolvedMod ? { id: resolvedMod.makeId, name: resolvedMod.makeName } : manualMod ? { id: manualMod.makeId, name: manualMod.makeName } : null);

  return {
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
  };
}
