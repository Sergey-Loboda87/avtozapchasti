/** Работа с VIN: нормализация, валидация формата, декодирование года выпуска. */

const VIN_RE = /^[A-HJ-NPR-Z0-9]{17}$/;

export interface VinValidation {
  valid: boolean;
  /** Нормализованный VIN (верхний регистр, без пробелов/дефисов) */
  normalized: string;
  error?: string;
}

/**
 * Валидация формата VIN (ISO 3779):
 *  - ровно 17 символов;
 *  - только заглавные латинские буквы и цифры;
 *  - буквы I, O, Q запрещены (легко спутать с 1 и 0).
 */
export function validateVin(input: unknown): VinValidation {
  const normalized = String(input ?? '').trim().toUpperCase().replace(/[\s-]/g, '');
  if (!normalized) {
    return { valid: false, normalized, error: 'Введите VIN-код' };
  }
  if (normalized.length !== 17) {
    return {
      valid: false,
      normalized,
      error: `VIN должен содержать ровно 17 символов (сейчас ${normalized.length})`,
    };
  }
  const bad = [...normalized].filter((ch) => !/[A-HJ-NPR-Z0-9]/.test(ch));
  if (bad.length) {
    const forbidden = [...new Set(bad.filter((ch) => /[IOQ]/.test(ch)))];
    if (forbidden.length) {
      return {
        valid: false,
        normalized,
        error: `Недопустимые символы в VIN: ${forbidden.join(', ')} (буквы I, O, Q не используются)`,
      };
    }
    return {
      valid: false,
      normalized,
      error: `VIN может содержать только латинские буквы и цифры. Лишние символы: ${[...new Set(bad)].join(' ')}`,
    };
  }
  return { valid: true, normalized };
}

/** Коды года выпуска в 10-й позиции VIN (циклические, период 30 лет). */
const YEAR_LETTERS = 'ABCDEFGHJKLMNPRSTVWXY'; // A=0 … Y=20
const YEAR_DIGITS = '123456789'; // 1=0 … 9=8

export interface VinYearResult {
  /** Наиболее вероятный год выпуска (не позже текущего + 1) */
  year: number | null;
  /** Все допустимые трактовки кода года */
  candidates: number[];
}

export function decodeVinYear(vin: string, currentYear = new Date().getFullYear()): VinYearResult {
  if (vin.length < 10) return { year: null, candidates: [] };
  const ch = vin[9];
  const maxYear = currentYear + 1;
  const candidates: number[] = [];
  const li = YEAR_LETTERS.indexOf(ch);
  const di = YEAR_DIGITS.indexOf(ch);
  if (li >= 0) {
    // Буквенные коды: 1980..2000 и 2010..2030
    for (const base of [1980, 2010]) {
      const y = base + li;
      if (y <= maxYear) candidates.push(y);
    }
  } else if (di >= 0) {
    // Цифровые коды: 2001..2009 и 2031..2039
    for (const base of [2001, 2031]) {
      const y = base + di;
      if (y <= maxYear) candidates.push(y);
    }
  } else {
    return { year: null, candidates: [] };
  }
  // Предпочитаем самый свежий допустимый год
  const year = candidates.length ? candidates[candidates.length - 1] : null;
  return { year, candidates };
}

/** Префиксы VIN длиной 8..11 символов, по которым ищется точное совпадение с vin_prefix. */
export function vinPrefixes(vin: string): string[] {
  const out: string[] = [];
  for (let len = 8; len <= 11 && len <= vin.length; len++) out.push(vin.slice(0, len));
  return out;
}

export function wmiOf(vin: string): string {
  return vin.slice(0, 3);
}
