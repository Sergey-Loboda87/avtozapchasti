import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../src/db.js';
import {
  buildLearnedHints,
  createNameApplicabilityExtractor,
  deriveAllApplicability,
  type RegisterModelRow,
} from '../src/services/nameApplicability.js';
import { runImport } from '../src/services/importer.js';
import { selectByVin } from '../src/services/selection.js';
import { upsertChassisCode } from '../src/services/chassisCodes.js';
import { BASE_HEADER, createTestDb, makeXlsx } from './helpers.js';

const REGISTER: RegisterModelRow[] = [
  { code: 'JZA80', modelName: 'Supra', generation: 'A80', yearFrom: 1993, yearTo: 2002 },
  { code: 'ZZT230', modelName: 'Celica', generation: 'T230 (7th generation)', yearFrom: 1999, yearTo: 2006 },
  { code: 'ZZT231', modelName: 'Celica', generation: 'T230 (7th generation)', yearFrom: 1999, yearTo: 2006 },
  { code: 'ST205', modelName: 'Celica', generation: 'T200 (6th generation)', yearFrom: 1994, yearTo: 1999 },
  { code: 'BNR34', modelName: 'Skyline GT-R', generation: 'R34 GT-R (5th-generation GT-R)', yearFrom: 1999, yearTo: 2002 },
  { code: 'ER34', modelName: 'Skyline', generation: 'R34 (10th generation)', yearFrom: 1998, yearTo: 2002 },
  { code: 'GXE10', modelName: 'Altezza', generation: 'XE10 (1st generation sedan)', yearFrom: 1998, yearTo: 2005 },
  { code: 'SXE10', modelName: 'Altezza', generation: 'XE10 (1st generation sedan)', yearFrom: 1998, yearTo: 2005 },
  { code: 'GDB', modelName: 'Impreza', generation: 'GD/GG (2nd generation)', yearFrom: 2000, yearTo: 2007 },
  { code: 'SH5', modelName: 'Forester', generation: 'SH (3rd generation)', yearFrom: 2007, yearTo: 2012 },
  { code: 'SF5', modelName: 'Forester', generation: 'SF (1st generation)', yearFrom: 1997, yearTo: 2002 },
  { code: 'LN40', modelName: 'Hilux', generation: '3rd generation (N30/N40)', yearFrom: 1978, yearTo: null },
];

const extractor = createNameApplicabilityExtractor(REGISTER);

describe('извлечение применимости по коду кузова из названия товара', () => {
  it('находит явные коды кузова (в т.ч. списки через / и ,)', () => {
    const codes = extractor.extractExplicit(
      'Подушки KISHIMOTO 1GFE/GXE10,GX110,GS171 98-04~ ALTEZZA,MARK2,VEROSSA,CROWN',
    );
    expect(codes).toContain('GXE10');
    expect(codes).not.toContain('1GFE'); // код двигателя
  });

  it('раскрывает шаблоны с # по справочнику и сохраняет неизвестные шаблоны', () => {
    const known = extractor.extractExplicit('Подушки KISHIMOTO 1ZZFE,2ZZGE/ZZT23# 99~ CELICA');
    expect(known).toEqual(expect.arrayContaining(['ZZT230', 'ZZT231']));
    expect(known).not.toContain('ZZT23#');

    const unknown = extractor.extractExplicit('Подушки 3S#,4SFE/ST20#/SXA1# 93-95 CELICA RAV4');
    expect(unknown).toContain('ST205');
    expect(unknown).toContain('SXA1#');
    expect(unknown).not.toContain('3S');
    expect(unknown).not.toContain('4SFE');
    expect(unknown).not.toContain('RAV4'); // модель, не код кузова
  });

  it('разворачивает сокращённые списки кодов (RZN18#/16#, JZS147,149, RA1/2/CD3/4/5/6)', () => {
    const codes = extractor.extractExplicit(
      'Подушки 1GRFE/GRN215/GRJ12# HILUX SURF/PRADO 05-08~ RZN18#/16# RZJ9#',
    );
    expect(codes).toEqual(expect.arrayContaining(['GRN215', 'GRJ12#', 'RZN18#', 'RZN16#', 'RZJ9#']));

    const codes2 = extractor.extractExplicit('Подушки 2JZGE/JZS147,149 CROWN,ARISTO');
    expect(codes2).toEqual(expect.arrayContaining(['JZS147', 'JZS149']));

    const codes3 = extractor.extractExplicit('Подушки 94-97/ODYSSEY/ACCORD RA1/2/CD3/4/5/6/F22B');
    expect(codes3).toEqual(expect.arrayContaining(['RA1', 'RA2', 'CD3', 'CD4', 'CD5', 'CD6']));
    expect(codes3).not.toContain('F22B');
  });

  it('не путает коды кузова с кодами двигателей, OEM-номерами и служебными пометками', () => {
    expect(extractor.extractExplicit('Подушки HONDA K20A K24A L15A H22A H23A')).toEqual([]);
    expect(extractor.extractExplicit('Подушки NISSAN SR20DET SR18DE TD27TI QD32 RB25DET VQ35DE')).toEqual([]);
    expect(extractor.extractExplicit('Подушки TOYOTA 1JZGE 2JZGE 1ZZFE 2ZZGE 1GFE 2AZFE 4G63 4D56T')).toEqual([]);
    expect(extractor.extractExplicit('САЙЛЕНТБЛОКИ 51306-S87-A01 / 51391-TA0-A01 50820-S5A-A06')).toEqual([]);
    expect(extractor.extractExplicit('ПОДУШКИ KISHIMOTO NIS ATLAS ED33/FD35/SD25/TD27 (11) (12WWЖ)')).toEqual([]);
    expect(extractor.extractExplicit('Подушки TOYOTA LAND CRUISER PRADO 120 RAV4 06-08 IS250 RX350')).toEqual([]);
  });

  it('распознаёт код кузова в дефисном токене и код, не входящий в справочник', () => {
    expect(extractor.extractExplicit('Прокладка GF-JZA80-0012345')).toEqual(['JZA80']);
    expect(extractor.extractExplicit('Подушки KISHIMOTO 1NZFE/NZE141 06~ COROLLA')).toEqual(['NZE141']);
    expect(extractor.extractExplicit('Подушки KISHIMOTO 2JZGE/JCE10 01~ ALTEZZA')).toContain('JCE10');
  });
});

describe('привязка по модели и годам выпуска', () => {
  it('сопоставляет модель и диапазон лет с записями справочника без ложных поколений', () => {
    const celica = extractor.extractByModelYear('Подушки KISHIMOTO 2ZZGE/ZZT231/6F CELICA 99-03');
    expect(celica).toEqual(expect.arrayContaining(['ZZT230', 'ZZT231']));
    expect(celica).not.toContain('ST205'); // пересечение только 1999 год из 5 лет

    const supra = extractor.extractByModelYear('САЙЛЕНТБЛОКИ KISHIMOTO TAB-476 ARISTO 91-97,SUPRA 93-02');
    expect(supra).toContain('JZA80');
    expect(extractor.extractByModelYear('GMB SUPRA (82-94)')).toEqual([]); // слишком давно для JZA80
  });

  it('уточняет поколение по токену из названия', () => {
    const skyline = extractor.extractByModelYear('САЙЛЕНТБЛОКИ KISHIMOTO NAB-128 SKYLINE R34 99-02');
    expect(skyline.sort()).toEqual(['BNR34', 'ER34']);

    const altezza = extractor.extractByModelYear('САЙЛЕНТБЛОКИ KISHIMOTO TAB-123 ALTEZZA 98-05');
    expect(altezza.sort()).toEqual(['GXE10', 'SXE10']);
  });

  it('обрабатывает открытые диапазоны «с года» и записи без года окончания выпуска', () => {
    expect(extractor.extractByModelYear('ОПОРА СТОЙКИ SUBARU FORESTER 07-')).toEqual(['SH5']);
    expect(extractor.extractByModelYear('Подушки TOYOTA HILUX 11-')).toEqual([]);
    expect(extractor.extractByModelYear('ОПОРА СТОЙКИ SUBARU FORESTER 96-02')).toEqual(['SF5']);
  });

  it('не привязывает товар по модели без годов выпуска', () => {
    expect(extractor.extractByModelYear('Подушки SUPRA')).toEqual([]);
    expect(extractor.extractByModelYear('Фильтр масляный CELICA')).toEqual([]);
  });

  it('объединяет явные коды и привязку по модели', () => {
    const all = extractor.extract('Подушки 2JZGE/JZA80 SUPRA 93~');
    expect(all).toContain('JZA80');
    expect(new Set(all).size).toBe(all.length);
  });

  it('изучает связки «код кузова ↔ модель ↔ годы» по названиям товаров', () => {
    const hints = buildLearnedHints(
      [
        'Подушка двигателя 1NZFE/NZE141 06~ COROLLA CVFC,MTM',
        'Подушка двигателя 2ZRFE/ZRE14# 06~ COROLLA',
        'Подушка 2ZRFE,1NZFE/ZRE142,NZE141 06-08 COROLLA,PREMIO/ALLION',
        'Линки 48820-24010/ CELICA ZZT23# (99-06) TOYOTA SOARER JZZ3#/UZZ3# (91-00) SUPRA JZA80 1993-2002',
      ],
      REGISTER,
    );
    const nze = hints.find((h) => h.code === 'NZE141' && h.modelName === 'COROLLA');
    expect(nze).toMatchObject({ yearFrom: 2006, yearTo: 2012 }); // «06~» → 2006–2012
    expect(hints.find((h) => h.code === 'ZRE14#' && h.modelName === 'COROLLA')).toBeTruthy();
    expect(hints.find((h) => h.code === 'ZZT230' && h.modelName === 'SOARER')).toBeUndefined(); // разные годы — не учим

    const withHints = createNameApplicabilityExtractor(REGISTER, hints);
    const codes = withHints.extractByModelYear('Тормозные колодки COROLLA 07-');
    expect(codes).toEqual(expect.arrayContaining(['NZE141', 'ZRE14#']));
    expect(codes).not.toContain('JZA80');
  });
});

describe('автоприменимость в подборе по номеру кузова', () => {
  let db: Db;

  const seedRegister = async () => {
    await db.tx(async (tx) => {
      for (const r of REGISTER) {
        await upsertChassisCode(tx, {
          code: r.code,
          makeName: r.code.startsWith('BNR') || r.code === 'ER34' ? 'Nissan' : r.modelName === 'Celica' || r.modelName === 'Supra' || r.modelName === 'Altezza' || r.modelName === 'Hilux' ? 'Toyota' : r.modelName === 'Forester' || r.modelName === 'Impreza' ? 'Subaru' : 'Toyota',
          modelName: r.modelName,
          generation: r.generation,
          variant: null,
          yearFrom: r.yearFrom,
          yearTo: r.yearTo,
          aliases: [],
          confidence: 'high',
          source: 'test',
          sourceUrl: null,
          license: null,
        });
      }
    });
  };

  beforeEach(async () => {
    db = await createTestDb();
  });

  afterEach(async () => {
    await db.close();
  });

  it('импорт товаров без колонок применимости создаёт производные привязки, и подбор их находит', async () => {
    await seedRegister();
    const report = await runImport(
      db,
      makeXlsx([
        BASE_HEADER,
        ['SUPRA-NAME', 'Подушка двигателя 2JZGE/JZA80 SUPRA 93~ ATM', 'NAKAMOTO', 1500, 4, 'Подушки'],
        ['CELICA-NAME', 'Подушки 1ZZFE,2ZZGE/ZZT23# 99~ CELICA', 'KISHIMOTO', 2000, 6, 'Подушки'],
        ['COROLLA-NAME', 'Подушка ДВС 1NZFE/NZE141 06~ COROLLA', 'KISHIMOTO', 1800, 3, 'Подушки'],
        ['PLAIN', 'Фильтр масляный универсальный', 'MANN', 700, 10, 'Фильтры'],
      ]),
      { mode: 'apply', fileName: 'names.xlsx' },
    );
    expect(report.status).toBe('completed');

    const derived = await db.query(
      `SELECT p.article, a.chassis_code AS code, a.source, a.priority
       FROM product_car_applicability a JOIN products p ON p.id = a.product_id
       WHERE a.source = 'derived' ORDER BY p.article, a.chassis_code`,
    );
    expect(derived.rows).toEqual(
      expect.arrayContaining([
        { article: 'SUPRA-NAME', code: 'JZA80', source: 'derived', priority: 0 },
        { article: 'CELICA-NAME', code: 'ZZT230', source: 'derived', priority: 0 },
        { article: 'CELICA-NAME', code: 'ZZT231', source: 'derived', priority: 0 },
        { article: 'COROLLA-NAME', code: 'NZE141', source: 'derived', priority: 0 },
      ]),
    );
    expect(derived.rows.some((r) => r.article === 'PLAIN')).toBe(false);

    // код из справочника + производная применимость
    const supra = await selectByVin(db, 'JZA80-0012345');
    expect(supra.status).toBe('resolved');
    expect(supra.products.map((p) => p.article)).toContain('SUPRA-NAME');
    expect(supra.products.find((p) => p.article === 'SUPRA-NAME')!.match).toMatchObject({ source: 'chassis', chassisCode: 'JZA80' });

    // шаблон ZZT23# срабатывает для ZZT231
    const celica = await selectByVin(db, 'ZZT231-0012345');
    expect(celica.status).toBe('resolved');
    expect(celica.products.map((p) => p.article)).toEqual(['CELICA-NAME']);

    // кода нет в справочнике, но товары с такой применимостью находятся
    const corolla = await selectByVin(db, 'NZE141-6012345');
    expect(corolla.kind).toBe('frame');
    expect(corolla.status).toBe('unrecognized');
    expect(corolla.matched).toBeNull();
    expect(corolla.products.map((p) => p.article)).toEqual(['COROLLA-NAME']);
    expect(corolla.products[0].match).toMatchObject({ source: 'chassis', chassisCode: 'NZE141' });
    expect(corolla.notes.join(' ')).toContain('с применимостью по коду кузова');
    expect(corolla.catalogs?.[0]?.url).toBe('https://www.amayama.com/en/find?q=NZE141-6012345');

    // повторный пересчёт идемпотентен
    const again = await deriveAllApplicability(db);
    expect(again.productsScanned).toBe(4);
    expect(again.productsMatched).toBe(3);
    const total = await db.query("SELECT COUNT(*)::int AS c FROM product_car_applicability WHERE source = 'derived'");
    expect(total.rows[0].c).toBe(4);
  });

  it('пересчёт не удаляет ручные записи и не дублирует совпадающий код', async () => {
    await seedRegister();
    await runImport(
      db,
      makeXlsx([BASE_HEADER, ['P1', 'Подушка 2JZGE/JZA80 SUPRA 93~', 'NAKAMOTO', 1000, 1, 'Подушки']]),
      { mode: 'apply', fileName: 'p1.xlsx' },
    );
    const prod = (await db.query("SELECT id FROM products WHERE article = 'P1'")).rows[0];
    await db.query("DELETE FROM product_car_applicability WHERE product_id = $1 AND source = 'derived'", [prod.id]);
    await db.query(
      "INSERT INTO product_car_applicability (product_id, chassis_code, priority, source) VALUES ($1, 'JZA80', 12, 'manual')",
      [prod.id],
    );
    const stats = await deriveAllApplicability(db);
    expect(stats.rowsCreated).toBe(0); // производная запись с тем же кодом уже есть — конфликт пропущен
    const rows = await db.query(
      "SELECT source, priority FROM product_car_applicability WHERE product_id = $1 AND chassis_code = 'JZA80'",
      [prod.id],
    );
    expect(rows.rows).toEqual([{ source: 'manual', priority: 12 }]);
  });
});
