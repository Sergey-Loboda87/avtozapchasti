import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../src/db.js';
import { runImport } from '../src/services/importer.js';
import { selectByVin } from '../src/services/selection.js';
import { upsertChassisCode } from '../src/services/chassisCodes.js';
import { BASE_HEADER, createTestDb, makeXlsx } from './helpers.js';

let db: Db;

const HEADER = [...BASE_HEADER, 'car_codes'];

beforeEach(async () => {
  db = await createTestDb();
  await db.tx(async (tx) => {
    await upsertChassisCode(tx, {
      code: 'JZA80', makeName: 'Toyota', modelName: 'Supra', generation: 'A80', variant: '3.0 TT',
      yearFrom: 1993, yearTo: 2002, aliases: ['GF-JZA80', 'E-JZA80'], confidence: 'high',
      source: 'JDM chassis code register (test)', sourceUrl: 'https://jdmimports101.com/chassis-codes/', license: 'CC-BY-4.0',
    });
    await upsertChassisCode(tx, {
      code: 'BNR34', makeName: 'Nissan', modelName: 'Skyline GT-R', generation: 'R34 GT-R', variant: '2.6 TT',
      yearFrom: 1999, yearTo: 2002, aliases: [], confidence: 'high',
      source: 'JDM chassis code register (test)', sourceUrl: 'https://jdmimports101.com/chassis-codes/', license: 'CC-BY-4.0',
    });
  });
  const report = await runImport(
    db,
    makeXlsx([
      HEADER,
      ['SUPRA-1', 'Прокладка ГБЦ Supra', 'TRW', 1000, 5, 'Прокладки и уплотнения', 'GF-JZA80-0012345'],
      ['SKY-1', 'Фильтр масляный Skyline', 'MANN', 500, 3, 'Фильтры', 'BNR34, bnr35'],
    ]),
    { mode: 'apply', fileName: 'jdm.xlsx' },
  );
  if (report.status !== 'completed') throw new Error('Не удалось подготовить данные: ' + JSON.stringify(report.errors));
});

afterEach(async () => {
  await db.close();
});

const articles = (res: { products: { article: string }[] }) => res.products.map((p) => p.article);

describe('подбор по номеру кузова (frame number)', () => {
  it('находит код кузова в справочнике и возвращает точные совпадения «по коду кузова»', async () => {
    const r = await selectByVin(db, 'GF-JZA80-0012345');
    expect(r.kind).toBe('frame');
    expect(r.status).toBe('resolved');
    expect(r.code).toBe('JZA80');
    expect(r.serial).toBe('0012345');
    expect(r.prefix).toBe('GF');
    expect(r.vin).toBe('JZA80-0012345');
    expect(r.matched).toMatchObject({ code: 'JZA80', makeName: 'Toyota', modelName: 'Supra', generation: 'A80', yearFrom: 1993, yearTo: 2002 });
    expect(r.make).toMatchObject({ name: 'Toyota' });
    expect(r.year).toBe(1993);
    expect(r.resolvedMod).toMatchObject({ makeName: 'Toyota', modelName: 'Supra', yearFrom: 1993, yearTo: 2002, otherSpecs: 'Код кузова JZA80' });

    expect(articles(r)).toEqual(['SUPRA-1']);
    const p = r.products[0];
    expect(p.match).toMatchObject({ source: 'chassis', priority: 12, chassisCode: 'JZA80' });
    expect(r.notes.join(' ')).toContain('Toyota Supra');
    expect(r.notes.join(' ')).toContain('CC-BY-4.0');
    // ссылки на внешние онлайн-каталоги (открыть каталог по номеру кузова)
    expect(r.catalogs?.map((c) => c.id)).toEqual(['amayama', 'arimas', 'autocompas', 'partsouq', 'jpsheet']);
    expect(r.catalogs?.[0]).toMatchObject({
      id: 'amayama',
      primary: true,
      url: 'https://www.amayama.com/en/find?q=JZA80-0012345',
    });
  });

  it('принимает номер в разном регистре/с пробелами и только код', async () => {
    const lower = await selectByVin(db, '  bnr34 - 001234 ');
    expect(lower.status).toBe('resolved');
    expect(lower.matched?.code).toBe('BNR34');
    expect(articles(lower)).toEqual(['SKY-1']);
    expect(lower.products[0].match.source).toBe('chassis');

    const codeOnly = await selectByVin(db, 'BNR34');
    expect(codeOnly.status).toBe('resolved');
    expect(codeOnly.serial).toBeNull();
    expect(articles(codeOnly)).toEqual(['SKY-1']);
  });

  it('подсказывает разрядность серии, если она нетипична для марки', async () => {
    const r = await selectByVin(db, 'JZA80-001234'); // у Toyota обычно 7 цифр
    expect(r.status).toBe('resolved');
    expect(r.notes.join(' ')).toContain('обычно содержит 7 цифр');
  });

  it('товары поколения («модификация поколения») подключаются как «по модификации»', async () => {
    const before = await selectByVin(db, 'BNR34-001234');
    const genModId = before.matched!.modId!;
    // отдельный товар, привязанный к модификации поколения (не к коду кузова)
    const prod = (await db.query("SELECT id FROM products WHERE article = 'SKY-MOD'")).rows[0];
    expect(prod).toBeUndefined();
    await runImport(db, makeXlsx([BASE_HEADER, ['SKY-MOD', 'Колодки Skyline', 'TRW', 900, 2, 'Колодки']]), { mode: 'apply', fileName: 'extra.xlsx' });
    const skyMod = (await db.query("SELECT id FROM products WHERE article = 'SKY-MOD'")).rows[0];
    await db.query('INSERT INTO product_car_applicability (product_id, car_mod_id, priority) VALUES ($1, $2, 0)', [skyMod.id, genModId]);

    const r = await selectByVin(db, 'BNR34-001234');
    expect(articles(r).sort()).toEqual(['SKY-1', 'SKY-MOD']);
    expect(r.products.find((p) => p.article === 'SKY-1')!.match.source).toBe('chassis'); // точное — выше
    const modProduct = r.products.find((p) => p.article === 'SKY-MOD')!;
    expect(modProduct.match).toMatchObject({ source: 'modification' });
    expect(modProduct.match.mod?.otherSpecs).toBe('Код кузова BNR34');
  });

  it('неизвестный код кузова → unrecognized с пояснением', async () => {
    const r = await selectByVin(db, 'ZZZ999-123456');
    expect(r.kind).toBe('frame');
    expect(r.status).toBe('unrecognized');
    expect(r.matched).toBeNull();
    expect(r.products).toEqual([]);
    expect(r.notes.join(' ')).toContain('не найден в справочнике');
    expect(r.notes.join(' ')).toContain('ZZZ999');
    // даже для неизвестного нам кода каталог можно открыть во внешнем онлайн-каталоге
    expect(r.catalogs?.[0]?.url).toBe('https://www.amayama.com/en/find?q=ZZZ999-123456');
  });

  it('некорректный номер кузова → ошибка 400 INVALID_VEHICLE_ID', async () => {
    await expect(selectByVin(db, 'A--B')).rejects.toMatchObject({ status: 400, code: 'INVALID_VEHICLE_ID' });
    await expect(selectByVin(db, 'ABCDEFGHIJKLMN-123456')).rejects.toMatchObject({ status: 400, code: 'INVALID_VEHICLE_ID' });
    await expect(selectByVin(db, '123456')).rejects.toMatchObject({ status: 400 });
  });

  it('17-символьный VIN по-прежнему обрабатывается VIN-путём (kind = vin)', async () => {
    const ok = await selectByVin(db, 'JTNBE46K9K3123456'); // валидный формат, справочник пуст
    expect(ok.kind).toBe('vin');
    expect(ok.catalogs?.map((c) => c.id)).toEqual(['amayama', 'arimas', 'autocompas', 'partsouq']);
    expect(ok.catalogs?.[0]?.url).toBe('https://www.amayama.com/en/find?q=JTNBE46K9K3123456');
    expect(ok.status).toBe('unrecognized');
    await expect(selectByVin(db, 'JTNBE46K9K312345O')).rejects.toMatchObject({ status: 400, code: 'INVALID_VIN' });
  });

  it('одинаковый код у двух марок → ambiguous со списком candidates (chassisCandidates)', async () => {
    await db.tx((tx) =>
      upsertChassisCode(tx, {
        code: 'JZA80', makeName: 'Toyota Motor', modelName: 'Supra (копия)', yearFrom: 1993, yearTo: 2002,
        aliases: [], confidence: 'manual', source: 'Вручную (админка)', sourceUrl: null, license: null,
      }),
    );
    const r = await selectByVin(db, 'JZA80-0012345');
    expect(r.status).toBe('ambiguous');
    expect(r.chassisCandidates?.map((c) => c.makeName).sort()).toEqual(['Toyota', 'Toyota Motor']);
    expect(r.matched).toBeNull();
    // после выбора конкретной записи справочника подбор работает
    const chosen = r.chassisCandidates!.find((c) => c.makeName === 'Toyota')!;
    const resolved = await selectByVin(db, 'JZA80-0012345', null, chosen.id);
    expect(resolved.status).toBe('resolved');
    expect(articles(resolved)).toEqual(['SUPRA-1']);
  });
});
