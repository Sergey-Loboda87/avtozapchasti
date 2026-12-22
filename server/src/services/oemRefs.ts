/**
 * OEM- и кросс-номера товаров для поиска детали по OEM-номеру из оригинального каталога.
 *
 * В прайсах OEM-номера и аналоги встречаются не только в поле oem_number/артикула, но и в
 * наименовании: «12361-21100 / 12361-0D230», «SAB-009/51460-SDA-A01», «D651-34-300»,
 * «MR316457», «8-94242-683-0». Сервис извлекает номера японских форматов, нормализует их
 * (без разделителей) и сохраняет в product_oem_refs для поиска без учёта дефисов/пробелов.
 */
import type { Queryable } from '../db.js';

/** Нормализованная форма номера: верхний регистр, только A-Z0-9. */
export function normalizeOemNumber(input: unknown): string {
  return String(input ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

const RE_HONDA_3 = /\b\d{5}-[0-9A-Z]{3}-[0-9A-Z]{3}\b/g; // 51306-S87-A01, 51460-SDA-A01
const RE_FIVE_FIVE = /\b(\d{5})-([0-9A-Z]{5})\b/g; // 12371-46020, 54618-JF00D, 20201-AC110
const RE_COMPACT = /\b\d{5}[A-Z0-9]{4,6}\b/g; // 20310FC000, 20360FA000, 51306S87A01 (без дефисов)
const RE_CONTINUATION = /^((?:\s*\/\s*[0-9A-Z]{5}(?![0-9A-Z-]))+)/; // /11180/11181/15170/15171
const RE_MAZDA = /\b[A-Z0-9]{4}-\d{2}-\d{3}[A-Z]?\b/g; // B323-34-170A, S083-34-430, GA2A-33-047
const RE_MITSUBISHI = /\b(?:MR|MB|MN|MD|MU|MF)\d{6}\b/g; // MR316457, MB608585
const RE_ISUZU = /\b\d-\d{5}-\d{3}-\d\b/g; // 8-94242-683-0

function addNumber(out: Set<string>, raw: string): void {
  const value = raw.trim().toUpperCase();
  const norm = normalizeOemNumber(value);
  if (norm.length < 6 || norm.length > 32) return;
  if (!/[A-Z]/.test(norm) && !/\d{4}/.test(norm)) return;
  out.add(value);
}

/** Извлечь OEM-/кросс-номера японских форматов из текста (артикул, название, описание). */
export function extractOemNumbers(text: unknown): string[] {
  const s = String(text ?? '').toUpperCase();
  if (!s) return [];
  const out = new Set<string>();

  for (const m of s.matchAll(RE_HONDA_3)) addNumber(out, m[0]);

  for (const m of s.matchAll(RE_FIVE_FIVE)) {
    const head = `${m[1]}-${m[2]}`;
    addNumber(out, head);
    // сокращённые продолжения через «/»: 12361-15180/11180/11181 → 12361-11180, 12361-11181
    const rest = s.slice((m.index ?? 0) + m[0].length);
    const cont = rest.match(RE_CONTINUATION);
    if (cont) {
      for (const tok of cont[1].split('/')) {
        const t = tok.trim();
        if (t.length === 5 && /\d/.test(t)) addNumber(out, `${m[1]}-${t}`);
      }
    }
  }

  for (const m of s.matchAll(RE_MAZDA)) {
    const first = m[0].slice(0, 4);
    if (!/[A-Z]/.test(first)) continue; // «1234-34-567» — не Mazda-формат
    addNumber(out, m[0]);
  }

  for (const m of s.matchAll(RE_MITSUBISHI)) addNumber(out, m[0]);
  for (const m of s.matchAll(RE_ISUZU)) addNumber(out, m[0]);

  // компактная запись без дефисов (часто у Subaru/Honda): нужна хотя бы одна буква,
  // чтобы не принимать за OEM длинные числовые коды
  for (const m of s.matchAll(RE_COMPACT)) {
    if (/[A-Z]/.test(m[0])) addNumber(out, m[0]);
  }

  return [...out];
}

interface ProductRow {
  id: number;
  article: string;
  name: string;
  description: string | null;
  oem_number: string | null;
}

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/**
 * Пересчитать OEM-/кросс-номера для указанных товаров (полная замена записей).
 * Возвращает количество вставленных ссылок.
 */
export async function syncOemRefsForProducts(tx: Queryable, productIds: number[]): Promise<number> {
  if (!productIds.length) return 0;
  let inserted = 0;
  for (const part of chunk([...new Set(productIds)], 500)) {
    const products = (
      await tx.query<ProductRow>(
        'SELECT id, article, name, description, oem_number FROM products WHERE id = ANY($1::int[])',
        [part],
      )
    ).rows;
    if (!products.length) continue;

    await tx.query('DELETE FROM product_oem_refs WHERE product_id = ANY($1::int[])', [part]);

    const tuples: [number, string, string, string][] = [];
    for (const p of products) {
      const map = new Map<string, { display: string; source: string }>();
      const put = (source: string, values: string[]) => {
        for (const v of values) {
          const norm = normalizeOemNumber(v);
          if (norm.length < 6 || norm.length > 32) continue;
          if (!map.has(norm)) map.set(norm, { display: v.toUpperCase(), source });
        }
      };
      if (p.oem_number) put('oem', [p.oem_number.trim()]);
      put('article', extractOemNumbers(p.article));
      put('name', extractOemNumbers(p.name));
      if (p.description) put('description', extractOemNumbers(p.description));
      for (const [norm, v] of map) tuples.push([p.id, v.display, norm, v.source]);
    }

    for (const part2 of chunk(tuples, 1000)) {
      const values: string[] = [];
      const params: unknown[] = [];
      let n = 1;
      for (const t of part2) {
        values.push(`($${n++}, $${n++}, $${n++}, $${n++})`);
        params.push(...t);
      }
      const res = await tx.query(
        `INSERT INTO product_oem_refs (product_id, oem_number, oem_number_norm, source)
         VALUES ${values.join(', ')}
         ON CONFLICT DO NOTHING`,
        params,
      );
      inserted += res.rowCount;
    }
  }
  return inserted;
}
