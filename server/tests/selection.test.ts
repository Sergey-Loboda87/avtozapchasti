import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '../src/db.js';
import { seed } from '../src/seed.js';
import { runImport } from '../src/services/importer.js';
import { listModProducts } from '../src/services/catalog.js';
import { selectByVin } from '../src/services/selection.js';
import { FULL_HEADER, createTestDb, makeXlsx } from './helpers.js';

let db: Db;

const rows: unknown[][] = [
  FULL_HEADER,
  ['VIN-ONLY', 'Товар: только VIN + мод 2.5 AT', 'TRW', 1000, 5, 'Кат', '', '', 'Toyota', 'Camry', 'Toyota:Camry:2018-2022:2.5:AT', 'JTNBE46K'],
  ['MOD-ONLY', 'Товар: только мод 2.5 AT', 'TRW', 2000, 3, 'Кат', '', '', 'Toyota', 'Camry', 'Toyota:Camry:2018-2022:2.5:AT', ''],
  ['OTHER-MOD', 'Товар: мод 2015-2017 2.0 AT', 'TRW', 1500, 9, 'Кат', '', '', 'Toyota', 'Camry', 'Toyota:Camry:2015-2017:2.0:AT', ''],
  ['CAMRY-ALL', 'Товар: все модификации Camry', 'MANN', 900, 1, 'Кат', '', '', 'Toyota', 'Camry', '', ''],
  ['RANGE', 'Товар: диапазон VIN', 'Denso', 1200, 0, 'Кат', '', '', 'Toyota', 'Camry', 'Toyota:Camry:2018-2022:2.5:AT', 'JTNB11HK..JTNB11HZ'],
  ['RANGE-2', 'Товар: диапазон VIN, мод 3.5 AT', 'Denso', 1300, 6, 'Кат', '', '', 'Toyota', 'Camry', 'Toyota:Camry:2018-2022:3.5:AT', 'JTNB11HK..JTNB11HZ'],
  ['RIO', 'Товар: Kia Rio', 'Sangsin', 800, 10, 'Кат', '', '', 'Kia', 'Rio', 'Kia:Rio:2017-2023:1.6:AT', ''],
  ['LEXUS', 'Товар: Lexus ES', 'TRW', 6000, 2, 'Кат', '', '', 'Lexus', 'ES', 'Lexus:ES:2018-2023:2.5:CVT', ''],
  ['MULTI', 'Товар: две модификации + VIN', 'NGK', 700, 4, 'Кат', '', '', 'Toyota', 'Camry', 'Toyota:Camry:2018-2022:2.5:AT;Toyota:Camry:2018-2022:3.5:AT', 'JTDBE46K'],
];

const VIN_CAMRY = 'JTNBE46K9K3123456'; // JTN (Toyota), 10-й символ K → 2019, точный префикс JTNBE46K
const VIN_RANGE = 'JTNB11HK5L1234567'; // попадает в диапазон JTNB11HK..JTNB11HZ, год L → 2020
const VIN_LEXUS = 'JTHBK1GG5L2123456'; // JTH (Lexus), год 2020
const VIN_MULTI = 'JTDBE46K9K3123456'; // JTD (Toyota), префикс JTDBE46K → две модификации
const VIN_UNKNOWN = 'X99ABCDE9K1234567'; // WMI X99 не в справочнике
const VIN_NO_MODELS = 'KMHDU46D98U123456'; // Hyundai есть в справочнике WMI, но моделей нет

beforeAll(async () => {
  db = await createTestDb();
  await seed(db);
  const report = await runImport(db, makeXlsx(rows), { mode: 'apply', fileName: 'selection.xlsx' });
  if (report.status !== 'completed') throw new Error('Не удалось подготовить данные: ' + JSON.stringify(report.errors));
});

afterAll(async () => {
  await db.close();
});

const articles = (res: { products: { article: string }[] }) => res.products.map((p) => p.article);

describe('selectByVin', () => {
  it('точное совпадение по VIN-префиксу однозначно определяет модификацию', async () => {
    const r = await selectByVin(db, VIN_CAMRY);
    expect(r.status).toBe('resolved');
    expect(r.resolvedBy).toBe('vin_prefix');
    expect(r.make).toEqual({ id: expect.any(Number), name: 'Toyota' });
    expect(r.year).toBe(2019);
    expect(r.resolvedMod).toMatchObject({ modelName: 'Camry', yearFrom: 2018, yearTo: 2022, engine: '2.5', transmission: 'AT' });

    // Только подходящие товары: VIN-префикс + модификация 2018-2022 2.5 AT + универсальная модификация Camry
    expect(articles(r).sort()).toEqual(['CAMRY-ALL', 'MOD-ONLY', 'MULTI', 'RANGE', 'VIN-ONLY'].sort());

    const vinOnly = r.products.find((p) => p.article === 'VIN-ONLY')!;
    expect(vinOnly.match).toMatchObject({
      source: 'vin',
      priority: 10,
      vinPrefix: 'JTNBE46K',
      vinPrefixTo: null,
      matchedPrefix: 'JTNBE46K',
      alsoByModification: true,
    });
    const modOnly = r.products.find((p) => p.article === 'MOD-ONLY')!;
    expect(modOnly.match).toMatchObject({ source: 'modification', priority: 0 });
    expect(modOnly.match.mod).toMatchObject({ makeName: 'Toyota', modelName: 'Camry' });
    // «по VIN» всегда выше «по модификации»
    expect(r.products[0].article).toBe('VIN-ONLY');
  });

  it('не включает товары других модификаций, марок и моделей', async () => {
    const r = await selectByVin(db, VIN_CAMRY);
    const list = articles(r);
    expect(list).not.toContain('OTHER-MOD'); // 2015-2017
    expect(list).not.toContain('RIO');
    expect(list).not.toContain('LEXUS');
    expect(list).not.toContain('RANGE-2'); // модификация 3.5 AT
  });

  it('VIN-диапазон + неоднозначность по WMI/году → ambiguous, затем ручной выбор модификации', async () => {
    const r = await selectByVin(db, VIN_RANGE);
    expect(r.status).toBe('ambiguous');
    expect(r.resolvedBy).toBeNull();
    expect(r.resolvedMod).toBeNull();
    expect(r.make?.name).toBe('Toyota');
    expect(r.year).toBe(2020);
    expect(r.candidates.length).toBeGreaterThan(1);
    expect(r.candidates.every((c) => c.makeName === 'Toyota')).toBe(true);
    // Товар по VIN-диапазону возвращается сразу, даже пока модификация не выбрана
    expect(articles(r).sort()).toEqual(['RANGE', 'RANGE-2']);
    const range = r.products.find((p) => p.article === 'RANGE')!;
    expect(range.match).toMatchObject({ source: 'vin', vinPrefix: 'JTNB11HK', vinPrefixTo: 'JTNB11HZ', matchedPrefix: 'JTNB11HK' });

    const mod25 = r.candidates.find((c) => c.engine === '2.5')!;
    expect(mod25).toBeTruthy();
    const manual = await selectByVin(db, VIN_RANGE, mod25.id);
    expect(manual.status).toBe('resolved');
    expect(manual.resolvedBy).toBe('manual');
    expect(manual.resolvedMod?.id).toBe(mod25.id);
    expect(articles(manual).sort()).toEqual(['CAMRY-ALL', 'MOD-ONLY', 'MULTI', 'RANGE', 'RANGE-2', 'VIN-ONLY'].sort());
    const rangeMatch = manual.products.find((p) => p.article === 'RANGE')!;
    expect(rangeMatch.match.source).toBe('vin');
    expect(rangeMatch.match.alsoByModification).toBe(true);
  });

  it('модификация определяется по WMI и году, если VIN-совпадений нет', async () => {
    const r = await selectByVin(db, VIN_LEXUS);
    expect(r.status).toBe('resolved');
    expect(r.resolvedBy).toBe('wmi_year');
    expect(r.make?.name).toBe('Lexus');
    expect(r.year).toBe(2020);
    expect(r.resolvedMod).toMatchObject({ makeName: 'Lexus', modelName: 'ES', yearFrom: 2018, yearTo: 2023 });
    expect(articles(r)).toEqual(['LEXUS']);
    expect(r.products[0].match.source).toBe('modification');
  });

  it('несколько VIN-совпадений с разными модификациями → ambiguous со списком кандидатов', async () => {
    const r = await selectByVin(db, VIN_MULTI);
    expect(r.status).toBe('ambiguous');
    expect(r.resolvedBy).toBeNull();
    expect(r.candidates).toHaveLength(2);
    expect(r.candidates.map((c) => c.engine).sort()).toEqual(['2.5', '3.5']);
    expect(articles(r)).toEqual(['MULTI']);
    expect(r.products[0].match).toMatchObject({ source: 'vin', vinPrefix: 'JTDBE46K', matchedPrefix: 'JTDBE46K' });
  });

  it('нераспознанный WMI → unrecognized без товаров', async () => {
    const r = await selectByVin(db, VIN_UNKNOWN);
    expect(r.status).toBe('unrecognized');
    expect(r.make).toBeNull();
    expect(r.candidates).toEqual([]);
    expect(r.products).toEqual([]);
    expect(r.notes.some((n) => n.includes('WMI'))).toBe(true);
  });

  it('марка известна, но подходящих модификаций нет → unrecognized', async () => {
    const r = await selectByVin(db, VIN_NO_MODELS);
    expect(r.status).toBe('unrecognized');
    expect(r.make?.name).toBe('Hyundai');
    expect(r.products).toEqual([]);
  });

  it('некорректный VIN → ошибка 400', async () => {
    await expect(selectByVin(db, 'JTNBE46K9K312345')).rejects.toMatchObject({ status: 400 });
    await expect(selectByVin(db, 'JTNBE46K9K312345O')).rejects.toMatchObject({ status: 400 });
    await expect(selectByVin(db, '')).rejects.toMatchObject({ status: 400 });
  });

  it('несуществующая модификация при ручном выборе → 404', async () => {
    await expect(selectByVin(db, VIN_RANGE, 999999)).rejects.toMatchObject({ status: 404 });
  });
});

describe('listModProducts', () => {
  it('возвращает товары модификации с фильтрами и сортировкой', async () => {
    const mod = (await db.query<{ id: number }>("SELECT id FROM cars_mods WHERE engine = '2.5' AND transmission = 'AT' AND year_from = 2018")).rows[0];
    const all = await listModProducts(db, mod.id, {});
    expect(all.items.map((p) => p.article).sort()).toEqual(['CAMRY-ALL', 'MOD-ONLY', 'MULTI', 'RANGE', 'VIN-ONLY'].sort());
    expect(all.total).toBe(5);

    const inStock = await listModProducts(db, mod.id, { inStock: true });
    expect(inStock.items.map((p) => p.article).sort()).toEqual(['CAMRY-ALL', 'MOD-ONLY', 'MULTI', 'VIN-ONLY'].sort());

    const byPrice = await listModProducts(db, mod.id, { sort: 'price_desc' });
    expect(byPrice.items.map((p) => p.price)).toEqual([2000, 1200, 1000, 900, 700]);

    const search = await listModProducts(db, mod.id, { q: 'диапазон' });
    expect(search.items.map((p) => p.article)).toEqual(['RANGE']);
  });
});
