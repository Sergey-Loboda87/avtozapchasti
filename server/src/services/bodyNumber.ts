/**
 * Номер кузова (frame / chassis number) японских автомобилей внутреннего рынка.
 *
 * Формат на табличке: [эмиссионный префикс-]КОД_КУЗОВА[-СЕРИЙНЫЙ_НОМЕР], например:
 *   NZE141-6012345, DBA-NZE141-6012345, BNR34-001234, GF-JZA80-0012345, E-JZA80, MXPH10-2088412.
 * Эмиссионный префикс (DBA, ABA, GF, E …) не является частью кода кузова и отбрасывается.
 * Серийный номер для подбора запчастей не используется (кроме отображения и проверки разрядности).
 */

/** Типичная разрядность серийного номера по маркам (справочно, для мягкой проверки ввода). */
export const FRAME_SERIAL_LENGTHS: Readonly<Record<string, number>> = {
  toyota: 7,
  nissan: 6,
  mazda: 5,
  mitsubishi: 7,
  honda: 7,
  suzuki: 6,
  subaru: 6,
  isuzu: 7,
  daihatsu: 7,
};

/** Эмиссионные/сертификационные префиксы, встречающиеся перед кодом кузова. */
const EMISSION_PREFIXES = new Set([
  'E', 'GF', 'TA', 'LA', 'KH', 'SJ', 'KD', 'GH', 'S', 'P', 'T', 'X', 'N', 'C', 'J', 'Y', 'G', 'M', 'L',
  'ABA', 'DBA', 'DAA', 'CBA', '3BA', '6AA', '5BA', '5AA', '4BA', '3DA', '2BA', '5DA', '7BA', '8BA',
]);

export interface ParsedFrameNumber {
  /** Код кузова без префикса и серийного номера: NZE141, BNR34, JZA80 */
  code: string;
  /** Серийный номер (только цифры) или null, если введён только код */
  serial: string | null;
  /** Эмиссионный префикс (DBA, GF, E …) или null */
  prefix: string | null;
  /** Нормализованная запись: КОД[-СЕРИЯ] */
  normalized: string;
}

export type FrameParseResult = { ok: true; value: ParsedFrameNumber } | { ok: false; error: string };

const CODE_RE = /^[A-Z0-9]{2,12}$/;

/** Нормализация строки: верхний регистр, без пробелов, разные виды дефисов → '-'. */
export function normalizeVehicleIdText(input: unknown): string {
  return String(input ?? '')
    .replace(/[\u3000\s]+/g, '')
    .replace(/[‐‑‒–—−]/g, '-')
    .replace(/^['"]+|['"]+$/g, '')
    .toUpperCase();
}

function isDigits(s: string): boolean {
  return /^\d+$/.test(s);
}

/** Разбор номера кузова (frame number). */
export function parseFrameNumber(input: unknown): FrameParseResult {
  const s = normalizeVehicleIdText(input);
  if (!s) return { ok: false, error: 'Введите VIN или номер кузова' };
  if (!/^[A-Z0-9-]+$/.test(s)) {
    return { ok: false, error: 'Номер кузова может содержать только латинские буквы, цифры и дефис' };
  }
  if (/^-|-$|--/.test(s)) {
    return { ok: false, error: 'Номер кузова указан с ошибкой: лишние дефисы. Пример: NZE141-6012345 или DBA-NZE141-6012345' };
  }
  const parts = s.split('-').filter(Boolean);
  if (parts.length === 0 || parts.length > 3) {
    return { ok: false, error: 'Не удалось разобрать номер кузова. Пример: NZE141-6012345 или DBA-NZE141-6012345' };
  }

  let prefix: string | null = null;
  let code: string;
  let serial: string | null = null;

  if (parts.length === 1) {
    code = parts[0];
  } else if (parts.length === 2) {
    const [a, b] = parts;
    if (isDigits(b) && b.length <= 8) {
      code = a;
      serial = b;
    } else if (EMISSION_PREFIXES.has(a) && CODE_RE.test(b)) {
      prefix = a;
      code = b;
    } else {
      return { ok: false, error: 'Не удалось разобрать номер кузова. Пример: NZE141-6012345 или DBA-NZE141-6012345' };
    }
  } else {
    const [a, b, c] = parts;
    if (EMISSION_PREFIXES.has(a) && CODE_RE.test(b) && isDigits(c) && c.length <= 8) {
      prefix = a;
      code = b;
      serial = c;
    } else {
      return { ok: false, error: 'Не удалось разобрать номер кузова. Пример: NZE141-6012345 или DBA-NZE141-6012345' };
    }
  }

  if (!CODE_RE.test(code)) {
    return { ok: false, error: `Код кузова «${code}» должен состоять из 2–12 латинских букв и цифр` };
  }
  if (!/[A-Z]/.test(code) && !serial) {
    return { ok: false, error: 'Не удалось разобрать номер кузова: укажите код (буквы и цифры) и серийный номер' };
  }

  const normalized = serial ? `${code}-${serial}` : code;
  return { ok: true, value: { code, serial, prefix, normalized } };
}

/** Канонический код кузова для хранения в применимости товара (NZE141, BNR34…). */
export function normalizeChassisCode(input: unknown): string | null {
  const parsed = parseFrameNumber(input);
  if (!parsed.ok) return null;
  return parsed.value.code;
}

/** Подсказка о разрядности серийного номера для марки (если известна). */
export function serialLengthHint(makeName: string | null | undefined, serial: string | null | undefined): string | null {
  if (!makeName || !serial) return null;
  const expected = FRAME_SERIAL_LENGTHS[makeName.trim().toLowerCase()];
  if (!expected || serial.length === expected) return null;
  return `Для марки ${makeName} серийный номер обычно содержит ${expected} цифр (введено ${serial.length}) — проверьте номер кузова.`;
}
