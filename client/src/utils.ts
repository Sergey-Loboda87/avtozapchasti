import type { CategoryNode, ModInfo } from './types';

export function formatPrice(value: number): string {
  return new Intl.NumberFormat('ru-RU', {
    style: 'currency',
    currency: 'RUB',
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(value);
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('ru-RU');
}

export function formatFileSize(bytes: number): string {
  if (!bytes) return '0 Б';
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} КБ`;
  return `${(bytes / 1024 / 1024).toFixed(2)} МБ`;
}

export function yearsLabel(mod: Pick<ModInfo, 'yearFrom' | 'yearTo'>): string {
  const { yearFrom, yearTo } = mod;
  if (yearFrom !== null && yearTo !== null) return yearFrom === yearTo ? `${yearFrom}` : `${yearFrom}–${yearTo}`;
  if (yearFrom !== null) return `${yearFrom}+`;
  if (yearTo !== null) return `до ${yearTo}`;
  return 'все годы';
}

/** Короткая подпись модификации для выпадающих списков: «Camry · 2018–2022 · 2.5 · AT» */
export function modLabel(mod: ModInfo): string {
  const parts = [mod.modelName, yearsLabel(mod), mod.engine ?? 'любой двигатель', mod.transmission ?? 'любая КПП'];
  if (mod.otherSpecs) parts.push(mod.otherSpecs);
  return parts.join(' · ');
}

/** Полная подпись: «Toyota Camry · 2018–2022 · 2.5 · AT» */
export function modFullLabel(mod: ModInfo): string {
  return `${mod.makeName} ${modLabel(mod)}`;
}

export interface FlatCategory {
  id: number;
  name: string;
  depth: number;
  path: string;
  productCount: number;
}

export function flattenCategories(tree: CategoryNode[], depth = 0, prefix = ''): FlatCategory[] {
  const out: FlatCategory[] = [];
  for (const node of tree) {
    const path = prefix ? `${prefix} / ${node.name}` : node.name;
    out.push({ id: node.id, name: node.name, depth, path, productCount: node.productCount ?? 0 });
    out.push(...flattenCategories(node.children, depth + 1, path));
  }
  return out;
}

// --------------------------- Валидация VIN на клиенте -----------------------

export interface VinCheck {
  valid: boolean;
  normalized: string;
  error?: string;
}

export function validateVinClient(input: string): VinCheck {
  const normalized = input.trim().toUpperCase().replace(/[\s-]/g, '');
  if (!normalized) return { valid: false, normalized, error: 'Введите VIN-код' };
  if (normalized.length !== 17) {
    return { valid: false, normalized, error: `VIN должен содержать ровно 17 символов (сейчас ${normalized.length})` };
  }
  const bad = [...new Set([...normalized].filter((ch) => !/[A-HJ-NPR-Z0-9]/.test(ch)))];
  if (bad.length) {
    const forbidden = bad.filter((ch) => /[IOQ]/.test(ch));
    if (forbidden.length) {
      return { valid: false, normalized, error: `Недопустимые символы: ${forbidden.join(', ')} (буквы I, O, Q в VIN не используются)` };
    }
    return { valid: false, normalized, error: `Только латинские буквы и цифры. Лишние символы: ${bad.join(' ')}` };
  }
  return { valid: true, normalized };
}

export interface VehicleIdCheck {
  valid: boolean;
  /** Нормализованная строка для отправки на сервер */
  normalized: string;
  kind: 'vin' | 'frame';
  error?: string;
}

/** Проверка «VIN (17 символов) или номер кузова (frame)» на клиенте. */
export function validateVehicleIdClient(input: string): VehicleIdCheck {
  const raw = input
    .trim()
    .toUpperCase()
    .replace(/[‐‑‒–—−]/g, '-')
    .replace(/\s+/g, '');
  if (!raw) return { valid: false, normalized: '', kind: 'vin', error: 'Введите VIN или номер кузова' };
  const compact = raw.replace(/-/g, '');
  if (compact.length === 17 && (!raw.includes('-') || validateVinClient(compact).valid)) {
    const chk = validateVinClient(compact);
    return { valid: chk.valid, normalized: chk.normalized, kind: 'vin', error: chk.error };
  }
  if (!/^[A-Z0-9-]+$/.test(raw)) {
    return {
      valid: false,
      normalized: raw,
      kind: 'frame',
      error: /[А-ЯЁ]/.test(raw)
        ? 'Допустимы только латинские буквы, цифры и дефис (проверьте раскладку клавиатуры)'
        : 'Допустимы только латинские буквы, цифры и дефис',
    };
  }
  if (/^-|-$|--/.test(raw)) {
    return { valid: false, normalized: raw, kind: 'frame', error: 'Лишние дефисы в номере кузова. Пример: NZE141-6012345' };
  }
  const codeOk = (x: string) => /^[A-Z0-9]{2,12}$/.test(x);
  const parts = raw.split('-').filter(Boolean);
  if (parts.length === 1 && codeOk(parts[0]) && /[A-Z]/.test(parts[0])) {
    return { valid: true, normalized: parts[0], kind: 'frame' };
  }
  if (parts.length === 2) {
    const [a, b] = parts;
    if (codeOk(a) && /^\d{1,8}$/.test(b)) return { valid: true, normalized: a + '-' + b, kind: 'frame' };
    if (/^[A-Z]{1,4}$/.test(a) && codeOk(b)) return { valid: true, normalized: a + '-' + b, kind: 'frame' };
  }
  if (parts.length === 3) {
    const [a, b, c] = parts;
    if (/^[A-Z0-9]{1,4}$/.test(a) && codeOk(b) && /^\d{1,8}$/.test(c)) return { valid: true, normalized: a + '-' + b + '-' + c, kind: 'frame' };
  }
  return {
    valid: false,
    normalized: raw,
    kind: 'frame',
    error: 'Не удалось разобрать номер кузова. Пример: NZE141-6012345 или DBA-NZE141-6012345',
  };
}

export function plural(n: number, one: string, few: string, many: string): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}
