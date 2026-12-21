import type { ModSpec, VinRange } from '../types.js';

/**
 * Разбор колонок применимости из Excel (и ручного ввода в админке).
 *
 * Формат колонок:
 *  car_makes  — марки через запятую:            "Toyota, Lexus"
 *  car_models — модели:                         "Toyota:Camry, Lexus:ES"
 *               либо просто "Camry", если марка одна
 *  car_mods   — модификации через ";" :
 *               "[Make:]Model:Years[:Engine[:Transmission[:Other]]]"
 *               Years: "2018-2022" | "2020" | "2018+" | "-2017" | "*"
 *               Engine/Transmission: "*" или пусто = любая
 *               пример: "Toyota:Camry:2018-2022:2.5:AT; Camry:2015-2017:2.0:AT"
 *  vin_ranges — VIN-префиксы (8–11 символов) и диапазоны через запятую:
 *               "JTNBE46K, JTNB11HK..JTNB11HZ"
 */

export interface ApplicabilityInput {
  makes?: string;
  models?: string;
  mods?: string;
  vinRanges?: string;
}

export interface ApplicabilityIssue {
  field: 'car_makes' | 'car_models' | 'car_mods' | 'vin_ranges';
  message: string;
}

export interface ParsedApplicability {
  /** Марки, упомянутые в любом из полей (для создания в справочнике) */
  makes: string[];
  /** Модели из car_models без явных модификаций */
  models: { make: string; model: string }[];
  /** Полные модификации из car_mods */
  mods: ModSpec[];
  vinRanges: VinRange[];
  errors: ApplicabilityIssue[];
}

const VIN_CHARS = 'A-HJ-NPR-Z0-9';
const VIN_PREFIX_RE = new RegExp(`^[${VIN_CHARS}]{3,11}$`);
const NAME_RE = /^[\p{L}\p{N}][\p{L}\p{N} .\-_+()/]*$/u;

export function cleanText(v: unknown): string {
  return String(v ?? '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function nameKey(s: string): string {
  return cleanText(s).toLowerCase();
}

function splitList(raw: string | undefined): string[] {
  return String(raw ?? '')
    .split(/[,;\n\r]+/)
    .map((s) => cleanText(s))
    .filter(Boolean);
}

function splitMods(raw: string | undefined): string[] {
  return String(raw ?? '')
    .split(/[;\n\r]+/)
    .map((s) => cleanText(s))
    .filter(Boolean);
}

function validateName(value: string, field: string, label: string, issues: ApplicabilityIssue[]): boolean {
  if (value.length > 100) {
    issues.push({ field: field as any, message: `${label} «${value.slice(0, 30)}…» длиннее 100 символов` });
    return false;
  }
  if (!NAME_RE.test(value)) {
    issues.push({ field: field as any, message: `${label} «${value}» содержит недопустимые символы` });
    return false;
  }
  return true;
}

// ------------------------------ vin_ranges ---------------------------------

export function isVinPrefixLike(token: string): boolean {
  return new RegExp(`^[${VIN_CHARS}]{6,11}$`).test(token);
}

export function parseVinRanges(
  raw: string | undefined,
  opts: { minLen?: number; field?: ApplicabilityIssue['field'] } = {},
): { ranges: VinRange[]; errors: ApplicabilityIssue[] } {
  const minLen = opts.minLen ?? 8;
  const field = opts.field ?? 'vin_ranges';
  const errors: ApplicabilityIssue[] = [];
  const ranges: VinRange[] = [];
  const seen = new Set<string>();
  const tokens = String(raw ?? '')
    .split(/[,;\n\r]+/)
    .map((s) => cleanText(s).toUpperCase().replace(/\s+/g, ''))
    .filter(Boolean);

  for (const token of tokens) {
    const parts = token.includes('..') ? token.split('..') : token.split('-');
    if (parts.length > 2 || parts.some((p) => !p)) {
      errors.push({ field, message: `Некорректный VIN-диапазон «${token}»` });
      continue;
    }
    const [from, to] = parts;
    if (!VIN_PREFIX_RE.test(from) || from.length < minLen) {
      errors.push({
        field,
        message: `VIN-префикс «${from}» должен состоять из ${minLen}–11 символов (латинские буквы и цифры, без I, O, Q)`,
      });
      continue;
    }
    if (to !== undefined) {
      if (!VIN_PREFIX_RE.test(to) || to.length < minLen) {
        errors.push({ field, message: `Конец VIN-диапазона «${to}» имеет недопустимый формат` });
        continue;
      }
      if (to.length !== from.length) {
        errors.push({ field, message: `Границы VIN-диапазона «${token}» должны быть одинаковой длины` });
        continue;
      }
      if (from > to) {
        errors.push({ field, message: `Начало VIN-диапазона больше конца: «${token}»` });
        continue;
      }
    }
    const key = `${from}|${to ?? ''}`;
    if (!seen.has(key)) {
      seen.add(key);
      ranges.push({ prefix: from, prefixTo: to ?? null });
    }
  }
  return { ranges, errors };
}

// -------------------------------- car_mods ---------------------------------

const YEAR_TOKEN_RE = /^(?:\*|(\d{4})|(\d{4})\s*[-–]\s*(\d{4})|(\d{4})\s*\+|-\s*(\d{4}))$/;

export function isYearToken(token: string): boolean {
  return YEAR_TOKEN_RE.test(cleanText(token));
}

export function parseYearToken(token: string, currentYear = new Date().getFullYear()): {
  yearFrom: number | null;
  yearTo: number | null;
  error?: string;
} {
  const t = cleanText(token);
  const m = YEAR_TOKEN_RE.exec(t);
  if (!m) return { yearFrom: null, yearTo: null, error: `некорректный формат годов «${t}» (примеры: 2018-2022, 2020, 2018+, -2017, *)` };
  if (t === '*') return { yearFrom: null, yearTo: null };

  let from: number | null;
  let to: number | null;
  if (m[1]) {
    from = to = Number(m[1]);
  } else if (m[2] && m[3]) {
    from = Number(m[2]);
    to = Number(m[3]);
  } else if (m[4]) {
    from = Number(m[4]);
    to = null;
  } else {
    from = null;
    to = Number(m[5]);
  }
  const min = 1900;
  const max = currentYear + 2;
  for (const y of [from, to]) {
    if (y !== null && (y < min || y > max)) {
      return { yearFrom: from, yearTo: to, error: `год ${y} вне допустимого диапазона ${min}–${max}` };
    }
  }
  if (from !== null && to !== null && from > to) {
    return { yearFrom: from, yearTo: to, error: `год начала больше года окончания в «${t}»` };
  }
  return { yearFrom: from, yearTo: to };
}

export function parseApplicability(
  input: ApplicabilityInput,
  opts: { currentYear?: number; vinMinLen?: number } = {},
): ParsedApplicability {
  const currentYear = opts.currentYear ?? new Date().getFullYear();
  const errors: ApplicabilityIssue[] = [];

  // 1. Марки
  const makes: string[] = [];
  const makeSeen = new Set<string>();
  const addMake = (name: string, field: ApplicabilityIssue['field']): boolean => {
    const key = nameKey(name);
    if (makeSeen.has(key)) return true;
    if (!validateName(name, field, 'Марка', errors)) return false;
    makeSeen.add(key);
    makes.push(name);
    return true;
  };
  for (const make of splitList(input.makes)) addMake(make, 'car_makes');

  // 2. Модели
  const models: { make: string; model: string }[] = [];
  const modelSeen = new Set<string>();
  const addModel = (make: string, model: string, field: ApplicabilityIssue['field']): boolean => {
    const key = `${nameKey(make)}|${nameKey(model)}`;
    if (modelSeen.has(key)) return true;
    if (!validateName(model, field, 'Модель', errors)) return false;
    modelSeen.add(key);
    models.push({ make, model });
    return true;
  };

  const resolveMakeForPlain = (field: ApplicabilityIssue['field']): string | null => {
    if (makes.length === 1) return makes[0];
    errors.push({
      field,
      message:
        makes.length === 0
          ? 'не указана марка: добавьте колонку car_makes или пишите модель в формате «Марка:Модель»'
          : 'модель без марки допустима только при одной марке в car_makes; используйте формат «Марка:Модель»',
    });
    return null;
  };

  for (const token of splitList(input.models)) {
    const parts = token.split(':').map((s) => cleanText(s));
    if (parts.length === 2) {
      const [make, model] = parts;
      if (!make || !model) {
        errors.push({ field: 'car_models', message: `Некорректная запись модели «${token}»` });
        continue;
      }
      // Марка из car_models может быть не объявлена в car_makes — регистрируем её
      if (!makeSeen.has(nameKey(make))) addMake(make, 'car_models');
      const canonicalMake = makes.find((m) => nameKey(m) === nameKey(make));
      if (canonicalMake) addModel(canonicalMake, model, 'car_models');
    } else if (parts.length === 1) {
      const make = resolveMakeForPlain('car_models');
      if (make && validateName(token, 'car_models', 'Модель', errors)) addModel(make, token, 'car_models');
    } else {
      errors.push({ field: 'car_models', message: `Некорректная запись модели «${token}» (ожидается «Марка:Модель» или «Модель»)` });
    }
  }

  // 3. Модификации
  const mods: ModSpec[] = [];
  const modSeen = new Set<string>();
  for (const entry of splitMods(input.mods)) {
    const parts = entry.split(':').map((s) => cleanText(s));
    let make: string | null = null;
    let model: string;
    let yearsToken: string;
    let rest: string[];

    if (parts.length >= 3 && isYearToken(parts[2])) {
      make = parts[0];
      model = parts[1];
      yearsToken = parts[2];
      rest = parts.slice(3);
    } else if (parts.length >= 2 && isYearToken(parts[1])) {
      model = parts[0];
      yearsToken = parts[1];
      rest = parts.slice(2);
      make = makes.length === 1 ? makes[0] : null;
      if (!make) {
        errors.push({
          field: 'car_mods',
          message: `модификация «${entry}»: укажите марку («Марка:Модель:Годы:…») или оставьте одну марку в car_makes`,
        });
        continue;
      }
    } else {
      errors.push({
        field: 'car_mods',
        message: `некорректная запись модификации «${entry}» (формат: «Марка:Модель:2018-2022:2.5:AT»)`,
      });
      continue;
    }

    if (rest.length > 3) {
      errors.push({ field: 'car_mods', message: `модификация «${entry}»: слишком много полей` });
      continue;
    }
    if (!make || !model) {
      errors.push({ field: 'car_mods', message: `модификация «${entry}»: не указана марка или модель` });
      continue;
    }
    const makeOk = validateName(make, 'car_mods', 'Марка', errors);
    const modelOk = validateName(model, 'car_mods', 'Модель', errors);
    if (!makeOk || !modelOk) continue;

    const years = parseYearToken(yearsToken, currentYear);
    if (years.error) {
      errors.push({ field: 'car_mods', message: `модификация «${entry}»: ${years.error}` });
      continue;
    }

    const opt = (v: string | undefined, max: number, label: string): string | null | undefined => {
      const val = cleanText(v ?? '');
      if (!val || val === '*') return null;
      if (val.length > max) {
        errors.push({ field: 'car_mods', message: `модификация «${entry}»: ${label} длиннее ${max} символов` });
        return undefined;
      }
      return val;
    };
    const engine = opt(rest[0], 100, 'двигатель');
    const transmissionRaw = opt(rest[1], 60, 'КПП');
    const other = opt(rest[2], 255, 'прочие характеристики');
    if (engine === undefined || transmissionRaw === undefined || other === undefined) continue;
    const transmission = transmissionRaw ? transmissionRaw.toUpperCase() : null;

    // Регистрируем марку/модель
    if (!makeSeen.has(nameKey(make))) addMake(make, 'car_mods');
    const canonicalMake = makes.find((m) => nameKey(m) === nameKey(make))!;
    addModel(canonicalMake, model, 'car_mods');
    const canonicalModel = models.find(
      (m) => nameKey(m.make) === nameKey(canonicalMake) && nameKey(m.model) === nameKey(model),
    )!.model;

    const spec: ModSpec = {
      make: canonicalMake,
      model: canonicalModel,
      yearFrom: years.yearFrom,
      yearTo: years.yearTo,
      engine,
      transmission,
      otherSpecs: other,
    };
    const key = [
      nameKey(spec.make),
      nameKey(spec.model),
      spec.yearFrom ?? '',
      spec.yearTo ?? '',
      nameKey(spec.engine ?? ''),
      nameKey(spec.transmission ?? ''),
      nameKey(spec.otherSpecs ?? ''),
    ].join('|');
    if (!modSeen.has(key)) {
      modSeen.add(key);
      mods.push(spec);
    }
  }

  // 4. VIN-диапазоны
  const vin = parseVinRanges(input.vinRanges, { minLen: opts.vinMinLen ?? 8 });
  errors.push(...vin.errors);

  return { makes, models, mods, vinRanges: vin.ranges, errors };
}

/** Проверка ручного ввода одной модификации (админка). */
export function parseModFields(input: {
  make?: string;
  model?: string;
  yearFrom?: unknown;
  yearTo?: unknown;
  engine?: unknown;
  transmission?: unknown;
  otherSpecs?: unknown;
}): { spec: ModSpec | null; errors: string[] } {
  const errors: string[] = [];
  const make = cleanText(input.make);
  const model = cleanText(input.model);
  if (!make || !NAME_RE.test(make)) errors.push('Укажите корректное название марки');
  if (!model || !NAME_RE.test(model)) errors.push('Укажите корректное название модели');
  const toYear = (v: unknown, label: string): number | null => {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    if (!Number.isInteger(n) || n < 1900 || n > 2100) {
      errors.push(`${label}: год должен быть целым числом 1900–2100`);
      return null;
    }
    return n;
  };
  const yearFrom = toYear(input.yearFrom, 'Год с');
  const yearTo = toYear(input.yearTo, 'Год по');
  if (yearFrom !== null && yearTo !== null && yearFrom > yearTo) errors.push('Год «с» больше года «по»');
  const engine = cleanText(input.engine) || null;
  const transmission = cleanText(input.transmission).toUpperCase() || null;
  const otherSpecs = cleanText(input.otherSpecs) || null;
  if (engine && engine.length > 100) errors.push('Двигатель длиннее 100 символов');
  if (transmission && transmission.length > 60) errors.push('КПП длиннее 60 символов');
  if (otherSpecs && otherSpecs.length > 255) errors.push('Прочие характеристики длиннее 255 символов');
  if (errors.length) return { spec: null, errors };
  return { spec: { make, model, yearFrom, yearTo, engine, transmission, otherSpecs }, errors };
}
