/**
 * Автоматическое определение применимости товара по его наименованию.
 *
 * В прайсах поставщиков применимость часто указана прямо в названии:
 *   «Подушки KISHIMOTO 1GFE/GXE10,GX110,GS171 98-04~ ALTEZZA,MARK2,VEROSSA,CROWN»
 *   «Линки 48820-24010/ CELICA ZZT23# (99-06) … SUPRA JZA80 1993-2002»
 *
 * Извлекаются два вида кодов кузова:
 *  1. Явные коды/шаблоны из названия: коды справочника car_chassis_codes (в т.ч. с «#» —
 *     означает любые цифры на конце: ZZT23# → ZZT230, ZZT231), а также произвольные
 *     коды, похожие на код кузова (NZE141, ACV40, GXE10, V150 …), с отсечением
 *     кодов двигателей (K20A, SR20, TD27, 1ZZFE …), OEM-номеров и служебных пометок.
 *  2. Модель + годы выпуска: если в названии есть модель из справочника и диапазон
 *     лет (CELICA 99-03, SUPRA 93-02, SKYLINE R34 99-02), товар привязывается к
 *     записям справочника этой модели, чьи годы выпуска пересекаются с диапазоном.
 *
 * Полученные привязки сохраняются в product_car_applicability с source='derived'
 * (приоритет 0 — ниже явной применимости из прайса/админки) и используются при
 * подборе по номеру кузова наравне с остальными записями.
 */
import type { Db, Queryable } from '../db.js';

export interface RegisterModelRow {
  code: string;
  modelName: string;
  generation: string | null;
  yearFrom: number | null;
  yearTo: number | null;
}

export interface NameApplicabilityExtractor {
  /** Все коды/шаблоны применимости, извлечённые из названия. */
  extract(name: string): string[];
  /** Только явные коды/шаблоны из названия. */
  extractExplicit(name: string): string[];
  /** Только привязки по модели и годам выпуска через справочник. */
  extractByModelYear(name: string): string[];
}

// --- Правила для явных кодов -------------------------------------------------

/** Префиксы кодов двигателей, похожих по форме на код кузова (2 буквы + цифры). */
const ENGINE_PREFIXES = new Set([
  'SR', 'TD', 'QD', 'RD', 'CD', 'RB', 'CA', 'KA', 'VQ', 'VG', 'QR', 'MR', 'HR', 'YD', 'VK', 'ZD',
  'QG', 'GA', 'NA', 'EJ', 'EZ', 'FA', 'FB', 'FJ', 'VE', 'VR', 'PE', 'CG', 'LD', 'BD', 'ED', 'FD', 'SD',
]);

/** Торговые названия моделей/агрегатов, не являющиеся кодами кузова (Lexus/Infiniti и т.п.). */
const STOP_TOKENS = new Set([
  'RAV4', 'SX4', 'L200', 'SV3',
  'FX30', 'FX35', 'FX45', 'FX50', 'G20', 'G25', 'G35', 'G37', 'EX35', 'EX37', 'M35', 'M37', 'M56',
  'Q50', 'Q60', 'Q70', 'QX56', 'QX70', 'QX80', 'JX35',
  'IS200', 'IS220', 'IS250', 'IS300', 'IS350', 'GS250', 'GS300', 'GS350', 'GS430', 'GS450', 'GS460',
  'LS400', 'LS430', 'LS460', 'LS600', 'RX200', 'RX300', 'RX330', 'RX350', 'RX400', 'RX450',
  'LX450', 'LX470', 'LX570', 'GX460', 'GX470', 'ES240', 'ES250', 'ES300', 'ES330', 'ES350',
  'SC300', 'SC400', 'SC430', 'HS250', 'CT200', 'NX200', 'NX300', 'RC300', 'RC350',
  '350Z', '370Z', '180SX', '200SX', '240SX', '300ZX',
]);

const RE_ALPHA3 = /^[A-Z]{2,3}\d{1,3}[A-Z]{0,2}$/;
const RE_ALPHA1 = /^[A-Z]\d{2}$/;
const RE_ENG_SUFFIX = /(FE|GE|DE|DET|DETT|DTI|EFI|TI)$/;
const RE_SHORTHAND_DIGITS = /^\d{1,3}#?$/;
const RE_CYRILLIC_PARENS = /\([^()]*[А-ЯЁ][^()]*\)/g;

function freeFormCode(core: string): string | null {
  if (STOP_TOKENS.has(core)) return null;
  if (RE_ALPHA3.test(core)) {
    const m = core.match(/^([A-Z]+)(\d+)([A-Z]*)$/);
    const prefix = m![1];
    const digits = m![2];
    const suffix = m![3];
    // Префикс кода двигателя отсекаем у «длинных» номеров (SR20, EJ204, VG33E, FD35 …),
    // но не у коротких кодов кузова вроде FD2, CD3, GE8 (буквы + 1 цифра, без букв в конце).
    if (ENGINE_PREFIXES.has(prefix.slice(0, 2)) && (digits.length >= 2 || suffix.length > 0)) return null;
    if (RE_ENG_SUFFIX.test(core)) return null;
    return core;
  }
  if (RE_ALPHA1.test(core)) return core;
  return null;
}

/**
 * Явные коды кузова из названия. knownCodes — канонические коды справочника (верхний регистр);
 * по ним раскрываются шаблоны с «#» и распознаются коды внутри дефисных токенов (GF-JZA80).
 */
export function extractExplicitChassisCodes(name: string, knownCodes: ReadonlySet<string>): string[] {
  let text = String(name ?? '').toUpperCase();
  if (!text) return [];
  // служебные пометки в скобках с кириллицей — не применимость: (12WWЖ), (10ЖROZ)
  text = text.replace(RE_CYRILLIC_PARENS, ' ').replace(/[«»]/g, ' ');
  const found = new Set<string>();
  const chunks = text.split(/[\s()[\]{}]+/).filter(Boolean);

  for (const rawChunk of chunks) {
    const chunk = rawChunk.replace(/^[-+.]+|[-+.]+$/g, '');
    if (!chunk) continue;
    // список через «/» или «;» с сокращённой записью: RA1/2/CD3/4/5/6, JZS147,149, RZN18#/16#
    const expanded: string[] = [];
    let base: string | null = null;
    for (const part of chunk.split(/[/;,]+/).filter(Boolean)) {
      const tok = part.trim();
      if (!tok) continue;
      if (RE_SHORTHAND_DIGITS.test(tok) && base) {
        const m = base.match(/^([A-Z]+)\d+([A-Z]*)(#?)$/);
        if (m) {
          const hash = m[3] || tok.endsWith('#') ? '#' : '';
          expanded.push(m[1] + tok.replace(/#+$/, '') + m[2] + hash);
          continue;
        }
      }
      expanded.push(tok);
      base = tok;
    }

    for (let tok of expanded) {
      tok = tok.replace(/^[-+.]+|[-+.]+$/g, '');
      if (!tok) continue;
      if (tok.includes('-')) {
        // дефисный токен: берём только коды, точно совпавшие со справочником (GF-JZA80 → JZA80);
        // остальные (OEM-номера 51306-S87-A01, артикулы JPU60-011B) пропускаем
        for (const part of tok.split('-').filter(Boolean)) {
          const p = part.replace(/#+$/, '');
          if (knownCodes.has(p)) found.add(p);
        }
        continue;
      }
      const hasHash = tok.endsWith('#');
      const core = tok.replace(/#+$/g, '');
      if (!core) continue;
      if (knownCodes.has(core)) {
        found.add(core);
        continue;
      }
      if (hasHash) {
        if (core.length >= 3 && /[A-Z]/.test(core)) {
          let hit = false;
          for (const c of knownCodes) {
            if (c.startsWith(core)) {
              found.add(c);
              hit = true;
            }
          }
          if (!hit && RE_ALPHA3.test(core) && !ENGINE_PREFIXES.has(core.slice(0, 2)) && !STOP_TOKENS.has(core)) {
            found.add(`${core}#`);
          }
        }
        continue;
      }
      const ff = freeFormCode(core);
      if (ff) found.add(ff);
    }
  }
  return [...found];
}

// --- Привязка по модели и годам выпуска --------------------------------------

interface ModelTerm {
  term: string;
  rows: RegisterModelRow[];
  re: RegExp;
}

interface YearRange {
  start: number;
  end: number;
  /** Диапазон без верхней границы: «07-», «06~» */
  openEnded: boolean;
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Суффиксы-модификации в названии модели: «Skyline GT-R» → при запросе «Skyline R34» учитываем и GT-R. */
const MODEL_SUFFIXES = [
  'GT-R', 'Type R', 'Type R EURO', 'Ferio', 'Coupe', 'Evolution Wagon', 'Evolution', 'Gita', 'Majesta',
  'Crossover', 'Estate', 'Hybrid', 'Sport', 'Prado', 'RF', 'Roadster', 'Spyder', 'Wagon',
];

/**
 * Популярные модели, которых нет в реестре JDM-кодов (массовые Toyota/Nissan/Honda/Subaru…).
 * Используются только для изучения связки «код кузова ↔ модель ↔ годы» по названиям товаров.
 */
export const COMMON_MODEL_TERMS = [
  'COROLLA', 'COROLLA AXIO', 'COROLLA FIELDER', 'AXIO', 'FIELDER', 'SPRINTER', 'LEVIN', 'TRUENO', 'CARINA', 'CORONA',
  'CALDINA', 'PREMIO', 'ALLION', 'CAMRY', 'VISTA', 'RAV4', 'AURIS', 'MATRIX', 'VITZ', 'YARIS', 'BELTA', 'IST',
  'PRIUS', 'AQUA', 'AVENSIS', 'WISH', 'ISIS', 'NOAH', 'VOXY', 'NADIA', 'GAIA', 'IPSUM', 'SIENTA', 'PROBOX', 'SUCCEED',
  'TOWNACE', 'HIACE', 'DYNA', 'TOYOACE', 'HILUX', 'FORTUNER', 'LAND CRUISER', 'PRADO', 'HARRIER', 'KLUGER', 'CROWN',
  'CHASER', 'CRESTA', 'SOARER', 'ARISTO', 'CELSIO', 'CELSIOR', 'ESTIMA', 'ALPHARD', 'VELLFIRE', 'SIENNA',
  'LITEACE', 'PICNIC', 'OPA', 'WINDOM', 'BREVIS', 'PROGRES', 'VEROSSA', 'BLADE', 'RUSH', 'TERIOS', 'CAMRY', 'AVALON',
  'CIVIC', 'ACCORD', 'CR-V', 'FIT', 'JAZZ', 'CITY', 'STREAM', 'STEPWGN', 'ODYSSEY', 'FREED', 'MOBILIO', 'INSIGHT',
  'S2000', 'INTEGRA', 'LEGEND', 'PILOT', 'AIRWAVE', 'EDIX', 'FR-V', 'CROSSTOUR', 'ELEMENT', 'CAPA', 'LIFE',
  'SKYLINE', 'SILVIA', 'FAIRLADY', 'LAUREL', 'CEDRIC', 'GLORIA', 'CIMA', 'STAGEA', 'BLUEBIRD', 'SYLPHY', 'PRIMERA',
  'SUNNY', 'MARCH', 'MICRA', 'TIIDA', 'LATIO', 'NOTE', 'CUBE', 'WINGROAD', 'PULSAR', 'ALMERA', 'TEANA', 'ALTIMA',
  'MAXIMA', 'X-TRAIL', 'MURANO', 'DUALIS', 'JUKE', 'QASHQAI', 'PATROL', 'SAFARI', 'TERRANO', 'PATHFINDER', 'NAVARA',
  'SERENA', 'ELGRAND', 'PRESAGE', 'LARGO', 'LUCINO', 'CARAVAN', 'CLIPPER', 'NV200', 'LAFESTA', 'KICKS', 'SENTRA',
  'LANCER', 'OUTLANDER', 'ASX', 'RVR', 'GALANT', 'LEGNUM', 'MIRAGE', 'COLT', 'GRANDIS', 'ECLIPSE', 'PAJERO',
  'DELICA', 'CANTER', 'MINICAB', 'TOPPO', 'EK', 'LEGNUM', 'DION', 'COLT PLUS',
  'LEGACY', 'IMPREZA', 'FORESTER', 'OUTBACK', 'EXIGA', 'TREZIA', 'XV', 'WRX', 'LEVORG', 'BRZ', 'SAMBAR', 'PLEO',
  'MAZDA3', 'MAZDA6', 'MAZDA2', 'AXELA', 'ATENZA', 'DEMIO', 'PREMACY', 'MPV', 'BIANTE', 'TRIBUTE', 'CX-5', 'CX-7',
  'CAPELLA', 'CRONOS', 'FAMILIA', 'TELSTAR', 'LANTIS', 'VERISA', 'AZ-1', 'AZ-WAGON', 'SCRUM',
  'SWIFT', 'VITARA', 'ESCUDO', 'SX4', 'GRAND VITARA', 'SIDEKICK', 'WAGON R', 'ALTO', 'CARRY', 'LAPIN', 'SPLASH',
  'X-90', 'KIZASHI', 'SOLIO',
  'MOVE', 'TERIOS', 'CUORE', 'MIRA', 'COMPTE', 'ATRAI', 'HIJET', 'COPEN',
  'IS250', 'IS350', 'GS350', 'RX350', 'RX450', 'LX570', 'GX470', 'ES350', 'LS460', 'CT200', 'NX200', 'RC350',
];

const COMMON_MODEL_SET = new Set(COMMON_MODEL_TERMS);

function termRegex(term: string): RegExp {
  return new RegExp(`(?<![A-Z0-9])${escapeRegex(term).replace(/ /g, '\\s+')}(?![A-Z0-9])`, 'g');
}

function buildModelTerms(register: RegisterModelRow[]): ModelTerm[] {
  const map = new Map<string, RegisterModelRow[]>();
  const addRaw = (t: string, row: RegisterModelRow) => {
    const list = map.get(t);
    if (!list) map.set(t, [row]);
    else if (!list.includes(row)) list.push(row);
  };
  const add = (raw: string | undefined, row: RegisterModelRow) => {
    if (!raw) return;
    const t = raw.trim().toUpperCase().replace(/\s+/g, ' ');
    if (t.length < 3 || !/[A-Z]/.test(t)) return;
    addRaw(t, row);
    // «Mark II» в прайсах часто пишут «MARK2»
    const variant = t.replace(/\bIII\b/g, '3').replace(/\bII\b/g, '2');
    if (variant !== t) addRaw(variant, row);
    // «Skyline GT-R», «Civic Type R EURO», «Land Cruiser Prado» → более общий термин «Skyline»,
    // «Civic», «Land Cruiser» (уточнение поколения и годов всё равно применяется ниже)
    if (t.includes(' ')) {
      for (const suffix of MODEL_SUFFIXES) {
        if (t.endsWith(' ' + suffix)) {
          const family = t.slice(0, -(suffix.length + 1)).trim();
          if (family.length >= 4) addRaw(family, row);
        } else if (t.startsWith(suffix + ' ')) {
          // термин-словосочетание начинается с суффикса — пропускаем
        }
      }
      const firstSpace = t.indexOf(' ');
      const first = t.slice(0, firstSpace);
      const rest = t.slice(firstSpace + 1);
      if (first.length >= 4 && MODEL_SUFFIXES.some((s) => rest.startsWith(s + ' ') || rest === s)) {
        addRaw(first, row);
      }
    }
  };
  for (const row of register) {
    const model = String(row.modelName ?? '');
    if (!model) continue;
    const parens = [...model.matchAll(/\(([^)]+)\)/g)].map((m) => m[1]);
    const base = model.replace(/\([^)]*\)/g, ' ');
    for (const part of base.split('/')) add(part, row);
    for (const paren of parens) {
      for (const part of paren.split('/')) add(part.replace(/\s+to\s+\d{4}$/i, ''), row);
    }
  }
  return [...map.entries()]
    .map(([term, rows]) => ({
      term,
      rows,
      re: new RegExp(`(?<![A-Z0-9])${escapeRegex(term).replace(/ /g, '\\s+')}(?![A-Z0-9])`, 'g'),
    }))
    .sort((a, b) => b.term.length - a.term.length);
}

function toYear(tok: string): number {
  const n = parseInt(tok, 10);
  if (tok.length === 2) return n >= 80 ? 1900 + n : 2000 + n;
  return n;
}

export function extractYearRanges(segment: string): YearRange[] {
  const out: YearRange[] = [];
  const re = /(?<![0-9A-Z])(\d{2,4})\s*[-–~]\s*(\d{2,4})?(?![0-9A-Z])/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(segment))) {
    // хвост OEM-номера/артикула (S083-34-300, 12363-0V080) — не годы
    const before = segment.slice(Math.max(0, m.index - 10), m.index);
    if (/[A-Z]-$/.test(before)) continue;
    const start = toYear(m[1]);
    if (start < 1980 || start > 2026) continue;
    if (!m[2]) {
      out.push({ start, end: 2027, openEnded: true });
      continue;
    }
    let end = toYear(m[2]);
    if (end < 1980 || end > 2027) continue;
    if (end < start) end += 100;
    if (end < start || end > 2027) continue;
    out.push({ start, end, openEnded: false });
  }
  return out;
}

function rowYearRange(row: RegisterModelRow): [number, number] | null {
  if (row.yearFrom == null) return null;
  if (row.yearTo != null) return [row.yearFrom, row.yearTo];
  // год окончания неизвестен: для новых поколений считаем «по настоящее время»,
  // для старых — ограничиваем разумным сроком жизни поколения
  const end = row.yearFrom >= 2010 ? 2027 : row.yearFrom + 10;
  return [row.yearFrom, end];
}

function overlaps(years: YearRange[], rowStart: number, rowEnd: number): boolean {
  return years.some((y) => {
    if (y.openEnded) return y.start >= rowStart && y.start < rowEnd;
    const overlap = Math.min(y.end, rowEnd) - Math.max(y.start, rowStart) + 1;
    const span = y.end - y.start + 1;
    return overlap > 0 && overlap / span >= 0.6;
  });
}

function generationTokens(row: RegisterModelRow): string[] {
  return String(row.generation ?? '').toUpperCase().match(/\b[A-Z]{1,3}\d{1,4}[A-Z]?\b/g) ?? [];
}

/**
 * Изучить по названиям товаров связки «код кузова ↔ модель ↔ годы выпуска» для кодов,
 * которых нет в справочнике: «2ZRFE/ZRE14# 06~ COROLLA» → ZRE14# — COROLLA, 2006–2012;
 * «ZRE142,NZE141 06-08 COROLLA,PREMIO/ALLION» → ZRE142/NZE141 — COROLLA/PREMIO/ALLION, 2006–2008.
 * Берутся только названия с явным кодом кузова, известной моделью и одним диапазоном лет
 * (если моделей несколько), поэтому связки получаются консервативными.
 */
export function buildLearnedHints(names: string[], register: RegisterModelRow[]): RegisterModelRow[] {
  const knownCodes = new Set(register.map((r) => r.code.toUpperCase()));
  const termStrings = new Set<string>();
  for (const tr of buildModelTerms(register)) termStrings.add(tr.term);
  for (const t of COMMON_MODEL_TERMS) if (t.length >= 3 && COMMON_MODEL_SET.has(t)) termStrings.add(t);
  const detectors = [...termStrings].map((term) => ({ term, re: termRegex(term) })).sort((a, b) => b.term.length - a.term.length);

  const agg = new Map<string, { code: string; model: string; start: number; end: number }>();
  for (const rawName of names) {
    const text = String(rawName ?? '').toUpperCase();
    if (!text) continue;
    const explicit = extractExplicitChassisCodes(text, knownCodes);
    if (!explicit.length) continue;
    const years = extractYearRanges(text);
    if (!years.length) continue;

    const found: { term: string; start: number; end: number }[] = [];
    for (const d of detectors) {
      d.re.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = d.re.exec(text))) found.push({ term: d.term, start: m.index, end: m.index + m[0].length });
    }
    if (!found.length) continue;
    // самое длинное название модели важнее вложенного: «COROLLA AXIO» вместо «COROLLA»
    const longest = found.filter(
      (a) => !found.some((b) => b !== a && b.start <= a.start && b.end >= a.end && b.end - b.start > a.end - a.start),
    );
    const models = [...new Set(longest.map((f) => f.term))];
    if (!models.length) continue;
    if (models.length > 1 && years.length > 1) continue; // несколько моделей и разные годы — неоднозначно
    if (models.length > 1 && explicit.length > 4) continue;

    const normYears = years.map((y) => ({
      start: y.start,
      end: y.openEnded ? Math.min(2027, y.start + 6) : y.end,
    }));
    const yStart = Math.min(...normYears.map((y) => y.start));
    const yEnd = Math.max(...normYears.map((y) => y.end));
    if (yEnd < yStart || yEnd > 2027) continue;

    for (const code of explicit) {
      if (code.length < 3) continue;
      for (const model of models) {
        const key = `${code}|${model}`;
        const cur = agg.get(key);
        if (!cur) agg.set(key, { code, model, start: yStart, end: yEnd });
        else {
          cur.start = Math.min(cur.start, yStart);
          cur.end = Math.max(cur.end, yEnd);
        }
      }
    }
  }
  return [...agg.values()].map((a) => ({
    code: a.code,
    modelName: a.model,
    generation: null,
    yearFrom: a.start,
    yearTo: a.end,
  }));
}

/**
 * Создать экстрактор применимости по справочнику кодов кузова.
 * hints — дополнительно изученные связки «код ↔ модель ↔ годы» (buildLearnedHints);
 * их коды не добавляются в knownCodes, но участвуют в привязке по модели и годам.
 */
export function createNameApplicabilityExtractor(
  register: RegisterModelRow[],
  hints: RegisterModelRow[] = [],
): NameApplicabilityExtractor {
  const knownCodes = new Set(register.map((r) => r.code.toUpperCase()));
  const terms = buildModelTerms(hints.length ? [...register, ...hints] : register);
  const genCache = new Map<RegisterModelRow, string[]>();

  const extractByModelYear = (name: string): string[] => {
    const text = String(name ?? '').toUpperCase();
    if (!text || !terms.length) return [];
    const codes = new Set<string>();
    for (const segment of text.split(/[,;]+/)) {
      const found: { start: number; end: number; rows: RegisterModelRow[] }[] = [];
      for (const tr of terms) {
        tr.re.lastIndex = 0;
        let m: RegExpExecArray | null;
        while ((m = tr.re.exec(segment))) {
          found.push({ start: m.index, end: m.index + m[0].length, rows: tr.rows });
        }
      }
      if (!found.length) continue;
      // самое длинное название модели важнее вложенного: «Crown Majesta» вместо «Crown»
      const longest = found.filter(
        (a) => !found.some((b) => b !== a && b.start <= a.start && b.end >= a.end && b.end - b.start > a.end - a.start),
      );
      const years = extractYearRanges(segment);
      if (!years.length) continue;
      const segmentTokens = new Set(segment.split(/[^A-Z0-9]+/).filter(Boolean));
      for (const hit of longest) {
        let rows = hit.rows;
        // уточнение поколения по токену из названия: «SKYLINE R34» → поколение R34
        const byGen = rows.filter((r) => {
          let toks = genCache.get(r);
          if (!toks) {
            toks = generationTokens(r);
            genCache.set(r, toks);
          }
          return toks.some((t) => segmentTokens.has(t));
        });
        if (byGen.length) rows = byGen;
        for (const row of rows) {
          const range = rowYearRange(row);
          if (!range) continue;
          if (overlaps(years, range[0], range[1])) codes.add(row.code.toUpperCase());
        }
      }
    }
    return [...codes];
  };

  return {
    extract(name: string): string[] {
      return [...new Set([...extractExplicitChassisCodes(name, knownCodes), ...extractByModelYear(name)])];
    },
    extractExplicit(name: string): string[] {
      return extractExplicitChassisCodes(name, knownCodes);
    },
    extractByModelYear,
  };
}

// --- Применение к товарам в БД -----------------------------------------------

export interface DeriveApplicabilityResult {
  productsScanned: number;
  productsMatched: number;
  rowsCreated: number;
  rowsDeleted: number;
  distinctCodes: number;
  dryRun: boolean;
}

const DERIVED_SOURCE = 'derived';

function chunkArray<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

async function loadRegister(tx: Queryable): Promise<RegisterModelRow[]> {
  const res = await tx.query<RegisterModelRow>(
    `SELECT code, model_name AS "modelName", generation, year_from AS "yearFrom", year_to AS "yearTo"
     FROM car_chassis_codes`,
  );
  return res.rows.filter((r) => r.code && r.modelName);
}

/**
 * Пересчитать производную применимость (source='derived') по названиям товаров.
 * Если productIds заданы — только для этих товаров; иначе для всех.
 * dryRun — только посчитать статистику, ничего не менять.
 */
export async function deriveApplicabilityForProducts(
  tx: Queryable,
  productIds?: number[] | null,
  opts: { dryRun?: boolean } = {},
): Promise<DeriveApplicabilityResult> {
  const dryRun = !!opts.dryRun;
  const empty: DeriveApplicabilityResult = {
    productsScanned: 0,
    productsMatched: 0,
    rowsCreated: 0,
    rowsDeleted: 0,
    distinctCodes: 0,
    dryRun,
  };
  if (productIds && productIds.length === 0) return empty;

  const register = await loadRegister(tx);
  if (!register.length) return empty;

  const products = productIds
    ? (
        await tx.query<{ id: number; name: string }>(
          'SELECT id, name FROM products WHERE id = ANY($1::int[]) ORDER BY id',
          [productIds],
        )
      ).rows
    : (await tx.query<{ id: number; name: string }>('SELECT id, name FROM products ORDER BY id')).rows;

  // связки «код кузова ↔ модель ↔ годы» изучаем по названиям всех товаров,
  // чтобы импорт части прайса не терял уже накопленные соответствия
  const allNames = productIds
    ? (await tx.query<{ name: string }>('SELECT name FROM products')).rows.map((r) => r.name)
    : products.map((p) => p.name);
  const hints = buildLearnedHints(allNames, register);
  const extractor = createNameApplicabilityExtractor(register, hints);

  const pairs: [number, string][] = [];
  const codes = new Set<string>();
  let matchedProducts = 0;
  for (const p of products) {
    const extracted = extractor.extract(p.name);
    if (!extracted.length) continue;
    matchedProducts++;
    for (const code of extracted) {
      pairs.push([p.id, code]);
      codes.add(code);
    }
  }
  const ids = products.map((p) => p.id);

  if (dryRun) {
    return {
      productsScanned: products.length,
      productsMatched: matchedProducts,
      rowsCreated: pairs.length,
      rowsDeleted: 0,
      distinctCodes: codes.size,
      dryRun: true,
    };
  }

  let rowsDeleted = 0;
  for (const part of chunkArray(ids, 1000)) {
    const del = await tx.query(
      'DELETE FROM product_car_applicability WHERE product_id = ANY($1::int[]) AND source = $2',
      [part, DERIVED_SOURCE],
    );
    rowsDeleted += del.rowCount;
  }

  let rowsCreated = 0;
  for (const part of chunkArray(pairs, 1000)) {
    const values: string[] = [];
    const params: unknown[] = [];
    let p = 1;
    for (const [productId, code] of part) {
      values.push(`($${p++}, $${p++}, 0, '${DERIVED_SOURCE}')`);
      params.push(productId, code);
    }
    const res = await tx.query(
      `INSERT INTO product_car_applicability (product_id, chassis_code, priority, source)
       VALUES ${values.join(', ')}
       ON CONFLICT DO NOTHING`,
      params,
    );
    rowsCreated += res.rowCount;
  }

  return {
    productsScanned: products.length,
    productsMatched: matchedProducts,
    rowsCreated,
    rowsDeleted,
    distinctCodes: codes.size,
    dryRun: false,
  };
}

/** Пересчитать производную применимость по всем товарам (в транзакции). */
export async function deriveAllApplicability(db: Db, opts: { dryRun?: boolean } = {}): Promise<DeriveApplicabilityResult> {
  if (opts.dryRun) return deriveApplicabilityForProducts(db, null, { dryRun: true });
  return db.tx((tx) => deriveApplicabilityForProducts(tx, null));
}
