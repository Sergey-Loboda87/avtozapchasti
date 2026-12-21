import { describe, expect, it } from 'vitest';
import {
  parseApplicability,
  parseModFields,
  parseVinRanges,
  parseYearToken,
} from '../src/services/applicability.js';

describe('parseVinRanges', () => {
  it('разбирает префиксы и диапазоны', () => {
    const { ranges, errors } = parseVinRanges('JTNBE46K, jtnb11hk..JTNB11HZ, XTA210990-XTA21099Z');
    expect(errors).toEqual([]);
    expect(ranges).toEqual([
      { prefix: 'JTNBE46K', prefixTo: null },
      { prefix: 'JTNB11HK', prefixTo: 'JTNB11HZ' },
      { prefix: 'XTA210990', prefixTo: 'XTA21099Z' },
    ]);
  });

  it('убирает дубли', () => {
    const { ranges } = parseVinRanges('JTNBE46K, JTNBE46K');
    expect(ranges).toHaveLength(1);
  });

  it('сообщает об ошибках: короткий префикс, запрещённые буквы, разная длина границ, перевёрнутый диапазон', () => {
    const short = parseVinRanges('JTNBE46');
    expect(short.errors[0].message).toContain('8–11');

    const badChar = parseVinRanges('JTNBE46O');
    expect(badChar.errors).toHaveLength(1);

    const diffLen = parseVinRanges('JTNBE46K..JTNB11HKX');
    expect(diffLen.errors[0].message).toContain('одинаковой длины');

    const reversed = parseVinRanges('JTNB11HZ..JTNB11HK');
    expect(reversed.errors[0].message).toContain('больше конца');
  });

  it('пустая строка — нет диапазонов и ошибок', () => {
    expect(parseVinRanges('')).toEqual({ ranges: [], errors: [] });
    expect(parseVinRanges(undefined)).toEqual({ ranges: [], errors: [] });
  });
});

describe('parseYearToken', () => {
  const cy = 2026;
  it('поддерживает все формы годов', () => {
    expect(parseYearToken('2018-2022', cy)).toEqual({ yearFrom: 2018, yearTo: 2022, error: undefined });
    expect(parseYearToken('2020', cy)).toEqual({ yearFrom: 2020, yearTo: 2020, error: undefined });
    expect(parseYearToken('2018+', cy)).toEqual({ yearFrom: 2018, yearTo: null, error: undefined });
    expect(parseYearToken('-2017', cy)).toEqual({ yearFrom: null, yearTo: 2017, error: undefined });
    expect(parseYearToken('*', cy)).toEqual({ yearFrom: null, yearTo: null, error: undefined });
    expect(parseYearToken('2018–2022', cy).yearTo).toBe(2022);
  });

  it('отклоняет некорректные годы', () => {
    expect(parseYearToken('2022-2018', cy).error).toBeTruthy();
    expect(parseYearToken('1800', cy).error).toBeTruthy();
    expect(parseYearToken('2035', cy).error).toBeTruthy();
    expect(parseYearToken('abc', cy).error).toBeTruthy();
  });
});

describe('parseApplicability', () => {
  it('разбирает полный набор колонок', () => {
    const r = parseApplicability(
      {
        makes: 'Toyota, Lexus',
        models: 'Toyota:Camry, Lexus:ES',
        mods: 'Toyota:Camry:2018-2022:2.5:AT; Toyota:Camry:2015-2017:2.0:AT:седан; Lexus:ES:2020+:2.0:CVT',
        vinRanges: 'JTNBE46K, JTNB11HK..JTNB11HZ',
      },
      { currentYear: 2026 },
    );
    expect(r.errors).toEqual([]);
    expect(r.makes).toEqual(['Toyota', 'Lexus']);
    expect(r.models).toEqual([
      { make: 'Toyota', model: 'Camry' },
      { make: 'Lexus', model: 'ES' },
    ]);
    expect(r.mods).toEqual([
      { make: 'Toyota', model: 'Camry', yearFrom: 2018, yearTo: 2022, engine: '2.5', transmission: 'AT', otherSpecs: null },
      { make: 'Toyota', model: 'Camry', yearFrom: 2015, yearTo: 2017, engine: '2.0', transmission: 'AT', otherSpecs: 'седан' },
      { make: 'Lexus', model: 'ES', yearFrom: 2020, yearTo: null, engine: '2.0', transmission: 'CVT', otherSpecs: null },
    ]);
    expect(r.vinRanges).toEqual([
      { prefix: 'JTNBE46K', prefixTo: null },
      { prefix: 'JTNB11HK', prefixTo: 'JTNB11HZ' },
    ]);
  });

  it('модель без марки допустима только при одной марке', () => {
    const ok = parseApplicability({ makes: 'Kia', models: 'Rio, Sportage' });
    expect(ok.errors).toEqual([]);
    expect(ok.models).toEqual([
      { make: 'Kia', model: 'Rio' },
      { make: 'Kia', model: 'Sportage' },
    ]);

    const bad = parseApplicability({ makes: 'Kia, Hyundai', models: 'Rio' });
    expect(bad.errors[0].message).toContain('одной марке');
    expect(bad.models).toEqual([]);

    const noMake = parseApplicability({ models: 'Rio' });
    expect(noMake.errors[0].message).toContain('не указана марка');
  });

  it('модификация без марки при нескольких марках — ошибка', () => {
    const r = parseApplicability({ makes: 'Kia, Hyundai', mods: 'Rio:2017-2023:1.6:AT' });
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0].field).toBe('car_mods');
  });

  it('звёздочка означает «любой» двигатель/КПП', () => {
    const r = parseApplicability({ mods: 'Kia:Rio:2017-2023:*:*' });
    expect(r.errors).toEqual([]);
    expect(r.mods[0]).toMatchObject({ engine: null, transmission: null });
  });

  it('марка из car_models регистрируется автоматически', () => {
    const r = parseApplicability({ models: 'Geely:Coolray' });
    expect(r.errors).toEqual([]);
    expect(r.makes).toEqual(['Geely']);
  });

  it('сообщает о нескольких ошибках сразу', () => {
    const r = parseApplicability({ mods: 'Toyota:Camry:2022-2018:2.5:AT; мусор', vinRanges: 'BAD' });
    expect(r.errors.length).toBe(3);
  });

  it('пустой ввод — без ошибок', () => {
    const r = parseApplicability({});
    expect(r).toEqual({ makes: [], models: [], mods: [], vinRanges: [], errors: [] });
  });
});

describe('parseModFields', () => {
  it('валидирует ручной ввод модификации', () => {
    const ok = parseModFields({ make: 'Toyota', model: 'Camry', yearFrom: '2018', yearTo: 2022, engine: '2.5', transmission: 'at' });
    expect(ok.errors).toEqual([]);
    expect(ok.spec).toEqual({ make: 'Toyota', model: 'Camry', yearFrom: 2018, yearTo: 2022, engine: '2.5', transmission: 'AT', otherSpecs: null });

    const bad = parseModFields({ make: '', model: '', yearFrom: 2025, yearTo: 2020 });
    expect(bad.spec).toBeNull();
    expect(bad.errors.length).toBeGreaterThanOrEqual(3);
  });
});
