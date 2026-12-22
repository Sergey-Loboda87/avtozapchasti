import { describe, expect, it } from 'vitest';
import { extractOemFromArticle } from '../src/services/oemNumber.js';

describe('extractOemFromArticle — OEM-номер из артикула вида «НОМЕР (БРЕНД)»', () => {
  it('извлекает номер перед брендом в скобках', () => {
    expect(extractOemFromArticle('LB82-34-156B (KISHI)')).toBe('LB82-34-156B');
    expect(extractOemFromArticle('T09RV1EMZ (RBI)')).toBe('T09RV1EMZ');
    expect(extractOemFromArticle('MR297932 (KISHI) (ПОДШИПНИК)')).toBe('MR297932');
    expect(extractOemFromArticle('11210-1M900 (RBI)')).toBe('11210-1M900');
    expect(extractOemFromArticle('7PK1930 (NICKOMBOОРИГИНАЛ)')).toBe('7PK1930');
    expect(extractOemFromArticle('A-855 (S)')).toBe('A-855');
  });

  it('списки кросс-номеров через / и \\ — берётся первый номер', () => {
    expect(extractOemFromArticle('12371-74341 (RBI)/12371-74470')).toBe('12371-74341');
    expect(extractOemFromArticle('20414-AG040 / 20414-FG020 / 20414-AG010 (KISHI)')).toBe('20414-AG040');
    expect(extractOemFromArticle('48755-52010\\48755-0D070 (KISHI)')).toBe('48755-52010');
    expect(extractOemFromArticle('11350-41B00/50Y00 (RBI)')).toBe('11350-41B00');
  });

  it('учитывает букву стороны L/R перед скобкой, регистр и лишние пробелы', () => {
    expect(extractOemFromArticle('06510-SWW-305 L (KISHI)')).toBe('06510-SWW-305');
    expect(extractOemFromArticle('  lb82-34-156b   (kish) ')).toBe('LB82-34-156B');
    expect(extractOemFromArticle('LB82-34-156B\t(KISH)')).toBe('LB82-34-156B');
  });

  it('не извлекает внутренние числовые коды поставщиков и неоднозначные записи', () => {
    expect(extractOemFromArticle('341375 (R) (AS)')).toBeNull(); // только цифры
    expect(extractOemFromArticle('30874887 (KISHI)')).toBeNull();
    expect(extractOemFromArticle('2910A065 MR132701 (KISHI)')).toBeNull(); // два токена подряд
    expect(extractOemFromArticle('TCM-04465')).toBeNull(); // нет скобок
    expect(extractOemFromArticle('UNI-FILTER-1')).toBeNull();
    expect(extractOemFromArticle('')).toBeNull();
    expect(extractOemFromArticle(null)).toBeNull();
    expect(extractOemFromArticle('ABCDEFGHIJKLMNOPQRSTUVWXYZ12345 (X)')).toBeNull(); // токен длиннее 30
  });
});
