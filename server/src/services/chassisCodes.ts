import type { Db, Queryable } from '../db.js';
import { EXTRA_CHASSIS_CODES } from '../data/extraChassisCodes.js';
import { normalizeChassisCode } from './bodyNumber.js';

/**
 * Справочник кодов кузова (frame / chassis number).
 *
 * Хранит соответствие «код кузова → марка / модель / поколение / годы выпуска» и связывает
 * запись с нашими справочниками: cars_makes, cars_models и «модификацией поколения» в cars_mods
 * (чтобы товары могли иметь применимость к поколению через обычную таблицу применимости).
 */

export interface ChassisCodeInfo {
  id: number;
  code: string;
  makeName: string;
  modelName: string;
  generation: string | null;
  variant: string | null;
  yearFrom: number | null;
  yearTo: number | null;
  aliases: string[];
  confidence: string | null;
  source: string | null;
  sourceUrl: string | null;
  license: string | null;
  makeId: number | null;
  modelId: number | null;
  modId: number | null;
}

export const CHASSIS_CODE_SELECT = `
  SELECT id, code, make_name AS "makeName", model_name AS "modelName", generation, variant,
         year_from AS "yearFrom", year_to AS "yearTo", aliases, confidence, source,
         source_url AS "sourceUrl", license, make_id AS "makeId", model_id AS "modelId", mod_id AS "modId"
  FROM car_chassis_codes
`;

export function mapChassisRow(r: any): ChassisCodeInfo {
  let aliases: string[] = [];
  if (Array.isArray(r.aliases)) aliases = r.aliases.map(String);
  else if (typeof r.aliases === 'string') {
    try {
      const parsed = JSON.parse(r.aliases);
      if (Array.isArray(parsed)) aliases = parsed.map(String);
    } catch {
      aliases = [];
    }
  }
  return {
    id: r.id,
    code: r.code,
    makeName: r.makeName,
    modelName: r.modelName,
    generation: r.generation,
    variant: r.variant,
    yearFrom: r.yearFrom,
    yearTo: r.yearTo,
    aliases,
    confidence: r.confidence,
    source: r.source,
    sourceUrl: r.sourceUrl,
    license: r.license,
    makeId: r.makeId,
    modelId: r.modelId,
    modId: r.modId,
  };
}

/** «Модификация поколения» в cars_mods: пометка «Код кузова <CODE>» + годы выпуска. */
export function generationModSpec(code: string): string {
  return `Код кузова ${code}`.slice(0, 255);
}

export async function ensureMakeModelMod(
  tx: Queryable,
  input: { makeName: string; modelName: string; yearFrom: number | null; yearTo: number | null; code: string },
): Promise<{ makeId: number; modelId: number; modId: number }> {
  const makeName = input.makeName.trim();
  const modelName = input.modelName.trim();

  let make = (await tx.query<{ id: number }>('SELECT id FROM cars_makes WHERE lower(name) = lower($1)', [makeName])).rows[0];
  if (!make) {
    const ins = await tx.query<{ id: number }>(
      'INSERT INTO cars_makes (name) VALUES ($1) ON CONFLICT (lower(name)) DO NOTHING RETURNING id',
      [makeName],
    );
    make = ins.rows[0] ?? (await tx.query<{ id: number }>('SELECT id FROM cars_makes WHERE lower(name) = lower($1)', [makeName])).rows[0];
  }

  let model = (
    await tx.query<{ id: number }>('SELECT id FROM cars_models WHERE make_id = $1 AND lower(name) = lower($2)', [make.id, modelName])
  ).rows[0];
  if (!model) {
    const ins = await tx.query<{ id: number }>(
      'INSERT INTO cars_models (make_id, name) VALUES ($1, $2) ON CONFLICT (make_id, lower(name)) DO NOTHING RETURNING id',
      [make.id, modelName],
    );
    model =
      ins.rows[0] ??
      (await tx.query<{ id: number }>('SELECT id FROM cars_models WHERE make_id = $1 AND lower(name) = lower($2)', [make.id, modelName])).rows[0];
  }

  const spec = generationModSpec(input.code);
  let mod = (
    await tx.query<{ id: number }>(
      `SELECT id FROM cars_mods
       WHERE model_id = $1 AND lower(COALESCE(other_specs, '')) = lower($2)
         AND year_from IS NOT DISTINCT FROM $3 AND year_to IS NOT DISTINCT FROM $4
       LIMIT 1`,
      [model.id, spec, input.yearFrom, input.yearTo],
    )
  ).rows[0];
  if (!mod) {
    const ins = await tx.query<{ id: number }>(
      'INSERT INTO cars_mods (model_id, year_from, year_to, engine, transmission, other_specs) VALUES ($1, $2, $3, NULL, NULL, $4) RETURNING id',
      [model.id, input.yearFrom, input.yearTo, spec],
    );
    mod = ins.rows[0];
  }

  return { makeId: make.id, modelId: model.id, modId: mod.id };
}

export interface ChassisCodeInput {
  code: string;
  makeName: string;
  modelName: string;
  generation?: string | null;
  variant?: string | null;
  yearFrom?: number | null;
  yearTo?: number | null;
  aliases?: string[];
  confidence?: string | null;
  source?: string | null;
  sourceUrl?: string | null;
  license?: string | null;
}

function trimOrNull(s: unknown, max: number): string | null {
  if (s === null || s === undefined) return null;
  const v = String(s).trim();
  return v ? v.slice(0, max) : null;
}

export async function upsertChassisCode(
  tx: Queryable,
  input: ChassisCodeInput,
): Promise<{ id: number; created: boolean; makeId: number; modelId: number; modId: number }> {
  const code = input.code.trim().toUpperCase();
  const makeName = input.makeName.trim();
  const modelName = input.modelName.trim().slice(0, 150);
  const yearFrom = input.yearFrom ?? null;
  const yearTo = input.yearTo ?? null;
  const aliases = [...new Set((input.aliases ?? []).map((a) => String(a).trim().toUpperCase()).filter(Boolean))];

  const { makeId, modelId, modId } = await ensureMakeModelMod(tx, { makeName, modelName, yearFrom, yearTo, code });

  const existing = (
    await tx.query<{ id: number }>('SELECT id FROM car_chassis_codes WHERE lower(code) = lower($1) AND lower(make_name) = lower($2)', [
      code,
      makeName,
    ])
  ).rows[0];

  const fields = [
    trimOrNull(input.generation, 200),
    trimOrNull(input.variant, 300),
    yearFrom,
    yearTo,
    JSON.stringify(aliases),
    trimOrNull(input.confidence, 16),
    trimOrNull(input.source, 300),
    trimOrNull(input.sourceUrl, 500),
    trimOrNull(input.license, 64),
    makeId,
    modelId,
    modId,
  ];

  if (existing) {
    await tx.query(
      `UPDATE car_chassis_codes SET
         generation = $1, variant = $2, year_from = $3, year_to = $4, aliases = $5::jsonb, confidence = $6,
         source = $7, source_url = $8, license = $9, make_id = $10, model_id = $11, mod_id = $12, updated_at = now()
       WHERE id = $13`,
      [...fields, existing.id],
    );
    return { id: existing.id, created: false, makeId, modelId, modId };
  }

  const ins = await tx.query<{ id: number }>(
    `INSERT INTO car_chassis_codes
       (generation, variant, year_from, year_to, aliases, confidence, source, source_url, license, make_id, model_id, mod_id, code, make_name, model_name)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
     RETURNING id`,
    [...fields, code, makeName, modelName],
  );
  return { id: ins.rows[0].id, created: true, makeId, modelId, modId };
}

/** Поиск записей справочника по коду кузова или его алиасу (например, DBA-NZE141). */
export async function findChassisByCode(db: Queryable, tokens: string[]): Promise<ChassisCodeInfo[]> {
  const keys = [...new Set(tokens.map((t) => t.trim().toUpperCase()).filter(Boolean))].map((t) => t.toLowerCase());
  if (!keys.length) return [];
  const res = await db.query(
    `${CHASSIS_CODE_SELECT}
     WHERE lower(code) = ANY($1::text[])
        OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(aliases) a WHERE lower(a) = ANY($1::text[]))
     ORDER BY make_name, code
     LIMIT 20`,
    [keys],
  );
  return res.rows.map(mapChassisRow);
}

export async function getChassisById(db: Queryable, id: number): Promise<ChassisCodeInfo | null> {
  const res = await db.query(`${CHASSIS_CODE_SELECT} WHERE id = $1`, [id]);
  return res.rows[0] ? mapChassisRow(res.rows[0]) : null;
}

export async function countChassisCodes(db: Queryable): Promise<number> {
  return (await db.query<{ c: number }>('SELECT COUNT(*)::int AS c FROM car_chassis_codes')).rows[0].c;
}

export async function listChassisCodes(
  db: Queryable,
  opts: { q?: string; limit?: number; page?: number } = {},
): Promise<{ items: ChassisCodeInfo[]; total: number; page: number; limit: number; pages: number }> {
  const limit = Math.min(200, Math.max(1, Math.floor(opts.limit ?? 50) || 50));
  const page = Math.max(1, Math.floor(opts.page ?? 1) || 1);
  const params: unknown[] = [];
  let where = '';
  if (opts.q && opts.q.trim()) {
    params.push(`%${opts.q.trim().replace(/[\\%_]/g, '\\$&')}%`);
    const p = `$${params.length}`;
    where = `WHERE code ILIKE ${p} ESCAPE '\\' OR make_name ILIKE ${p} ESCAPE '\\' OR model_name ILIKE ${p} ESCAPE '\\'
               OR COALESCE(generation, '') ILIKE ${p} ESCAPE '\\' OR aliases::text ILIKE ${p} ESCAPE '\\'`;
  }
  const total = (await db.query<{ c: number }>(`SELECT COUNT(*)::int AS c FROM car_chassis_codes ${where}`, params)).rows[0].c;
  const rows = await db.query(
    `${CHASSIS_CODE_SELECT} ${where} ORDER BY make_name, model_name, code LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, limit, (page - 1) * limit],
  );
  return { items: rows.rows.map(mapChassisRow), total, page, limit, pages: Math.max(1, Math.ceil(total / limit)) };
}

/** Удаление записи справочника; «модификация поколения» удаляется, если на неё никто не ссылается. */
export async function deleteChassisCode(db: Db, id: number): Promise<boolean> {
  return db.tx(async (tx) => {
    const row = (await tx.query<{ id: number; mod_id: number | null }>('SELECT id, mod_id FROM car_chassis_codes WHERE id = $1', [id])).rows[0];
    if (!row) return false;
    await tx.query('DELETE FROM car_chassis_codes WHERE id = $1', [id]);
    if (row.mod_id) {
      const pca = (await tx.query<{ c: number }>('SELECT COUNT(*)::int AS c FROM product_car_applicability WHERE car_mod_id = $1', [row.mod_id])).rows[0].c;
      const otherCodes = (await tx.query<{ c: number }>('SELECT COUNT(*)::int AS c FROM car_chassis_codes WHERE mod_id = $1', [row.mod_id])).rows[0].c;
      if (pca === 0 && otherCodes === 0) await tx.query('DELETE FROM cars_mods WHERE id = $1', [row.mod_id]);
    }
    return true;
  });
}

/** Валидация ручного ввода кода кузова из админки. */
export function validateChassisInput(body: any): { code: string; yearFrom: number | null; yearTo: number | null; aliases: string[]; errors: string[] } {
  const errors: string[] = [];
  const code = normalizeChassisCode(body?.code);
  if (!code) errors.push('Укажите код кузова (2–12 латинских букв и цифр, например NZE141)');
  const toYear = (v: unknown, label: string): number | null => {
    if (v === undefined || v === null || v === '') return null;
    const n = Number(v);
    if (!Number.isInteger(n) || n < 1900 || n > 2100) {
      errors.push(`${label}: год должен быть целым числом 1900–2100`);
      return null;
    }
    return n;
  };
  const yearFrom = toYear(body?.yearFrom, 'Год с');
  const yearTo = toYear(body?.yearTo, 'Год по');
  if (yearFrom !== null && yearTo !== null && yearFrom > yearTo) errors.push('Год «с» не может быть больше года «по»');
  const rawAliases = Array.isArray(body?.aliases) ? body.aliases : typeof body?.aliases === 'string' ? body.aliases.split(/[,;\n]+/) : [];
  const aliases = rawAliases.map((a: unknown) => String(a).trim().toUpperCase()).filter(Boolean);
  if (aliases.length > 20) errors.push('Слишком много алиасов (максимум 20)');
  return { code: code ?? '', yearFrom, yearTo, aliases, errors };
}

/**
 * Идемпотентно добавляет популярные коды кузова (E11, NZE141 и т.п.), отсутствующие
 * в открытом реестре, чтобы подбор по номеру кузова определял марку/модель и каталог.
 */
export async function ensureExtraChassisCodes(db: Db): Promise<{ created: number }> {
  return db.tx(async (tx) => {
    let created = 0;
    for (const item of EXTRA_CHASSIS_CODES) {
      const res = await upsertChassisCode(tx, {
        code: item.code,
        makeName: item.makeName,
        modelName: item.modelName,
        generation: item.generation,
        variant: null,
        yearFrom: item.yearFrom,
        yearTo: item.yearTo,
        aliases: item.aliases,
        confidence: 'medium',
        source: 'project supplement (common JDM chassis codes)',
        sourceUrl: null,
        license: null,
      });
      if (res.created) created += 1;
    }
    return { created };
  });
}
