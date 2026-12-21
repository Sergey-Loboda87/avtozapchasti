import { describe, expect, it } from 'vitest';
import { decodeVinYear, validateVin, vinPrefixes, wmiOf } from '../src/services/vin.js';

describe('validateVin', () => {
  it('принимает корректный 17-символьный VIN и нормализует регистр/пробелы', () => {
    const r = validateVin(' jtnbe46k9k3123456 ');
    expect(r.valid).toBe(true);
    expect(r.normalized).toBe('JTNBE46K9K3123456');
  });

  it('отклоняет неверную длину', () => {
    const r = validateVin('JTNBE46K9K312345');
    expect(r.valid).toBe(false);
    expect(r.error).toContain('17');
  });

  it('отклоняет буквы I, O, Q', () => {
    const r = validateVin('JTNBE46K9K312345O');
    expect(r.valid).toBe(false);
    expect(r.error).toContain('I, O, Q');
  });

  it('отклоняет кириллицу и спецсимволы', () => {
    expect(validateVin('JTNBE46K9K31234Т6').valid).toBe(false); // кириллическая Т
    expect(validateVin('JTNBE46K9K31234!6').valid).toBe(false);
    expect(validateVin('').valid).toBe(false);
    expect(validateVin(undefined).valid).toBe(false);
  });
});

describe('decodeVinYear', () => {
  it('декодирует буквенные коды года, выбирая свежую трактовку', () => {
    expect(decodeVinYear('JTNBE46K9K3123456', 2026)).toEqual({ year: 2019, candidates: [1989, 2019] });
    expect(decodeVinYear('JTNB11HK5L1234567', 2026)).toEqual({ year: 2020, candidates: [1990, 2020] });
    expect(decodeVinYear('JTNB11HK5A1234567', 2026)).toEqual({ year: 2010, candidates: [1980, 2010] });
    expect(decodeVinYear('JTNB11HK5N1234567', 2026).year).toBe(2022);
    expect(decodeVinYear('JTNB11HK5T1234567', 2026).year).toBe(2026);
  });

  it('декодирует цифровые коды года', () => {
    expect(decodeVinYear('JTNB11HK551234567', 2026).year).toBe(2005);
    expect(decodeVinYear('JTNB11HK591234567', 2026).year).toBe(2009);
  });

  it('возвращает null для невозможного кода', () => {
    expect(decodeVinYear('JTNB11HK5Z1234567', 2026).year).toBeNull(); // Z = 2029 > текущий+1
    expect(decodeVinYear('SHORT', 2026).year).toBeNull();
  });
});

describe('vinPrefixes / wmiOf', () => {
  it('строит префиксы длиной 8..11', () => {
    expect(vinPrefixes('JTNBE46K9K3123456')).toEqual(['JTNBE46K', 'JTNBE46K9', 'JTNBE46K9K', 'JTNBE46K9K3']);
    expect(wmiOf('JTNBE46K9K3123456')).toBe('JTN');
  });
});
