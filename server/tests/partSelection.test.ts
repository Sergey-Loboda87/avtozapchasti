import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../src/db.js';
import { runImport } from '../src/services/importer.js';
import { searchProductsByPart, selectByVin } from '../src/services/selection.js';
import { suggestPartNames } from '../src/services/catalog.js';
import { upsertChassisCode } from '../src/services/chassisCodes.js';
import { BASE_HEADER, createTestDb, makeXlsx } from './helpers.js';

let db: Db;

beforeEach(async () => {
  db = await createTestDb();
  await db.tx(async (tx) => {
    await upsertChassisCode(tx, {
      code: 'NZE141', makeName: 'Toyota', modelName: 'Corolla Axio', generation: 'E150', variant: '1.5',
      yearFrom: 2006, yearTo: 2012, aliases: [], confidence: 'manual', source: 'test', sourceUrl: null, license: null,
    });
  });
  const report = await runImport(
    db,
    makeXlsx([
      BASE_HEADER,
      ['12361-21100 / 12361-0D230 (NAKAM)', 'Подушка двигателя NAKAMOTO 1NZFE/NZE141 06~ COROLLA Подушка ДВС правая', 'NAKAMOTO', 1500, 5, 'Подушки, сайлентблоки, втулки'],
      ['A2-555', 'Подушки KISHIMOTO 1NZFE/NZE141 06~ COROLLA Подушка ДВС левая 12372-21240', 'KISHIMOTO', 1400, 2, 'Подушки'],
      ['B1-777', 'Втулки стабилизатора NZE141 06~ COROLLA', 'NOK', 400, 8, 'Втулки'],
      ['04465-33470 (TRW)', 'Колодки тормозные передние NZE141 06~ COROLLA', 'TRW', 2500, 4, 'Колодки'],
      // товар без привязки к коду кузова и модели, но с маркой TY в артикуле — возможное совпадение
      ['334999 (FR) TY (WIND)', 'Стойки WIND, WATCH 48510-12345', 'WIND', 3000, 5, 'Амортизаторы и стойки'],
      ['334997 (FR) TY (WIND)', 'Стойки WIND, WATCH 48510-99999', 'WIND', 3100, 0, 'Амортизаторы и стойки'],
      // другая модель того же производителя (Camry) — не кандидат для Corolla Axio
      ['334998 (FR) TY (WIND)', 'Стойки WIND, WATCH CAMRY 2010-', 'WIND', 2900, 5, 'Амортизаторы и стойки'],
    ]),
    { mode: 'apply', fileName: 'parts.xlsx' },
  );
  if (report.status !== 'completed') throw new Error('Не удалось подготовить данные: ' + JSON.stringify(report.errors));
});

afterEach(async () => {
  await db.close();
});

describe('наименование запчасти вместе с номером кузова', () => {
  it('выводит OEM-номера деталей для подходящих товаров', async () => {
    const r = await selectByVin(db, 'NZE141-6012345', null, null, 'подушка двигателя');
    expect(r.kind).toBe('frame');
    expect(r.status).toBe('resolved');
    expect(r.part?.query).toBe('подушка двигателя');
    expect(r.part?.products.map((p) => p.article).sort()).toEqual(['12361-21100 / 12361-0D230 (NAKAM)', 'A2-555']);
    const nums = r.part!.numbers.map((n) => n.oemNumber);
    expect(nums).toEqual(expect.arrayContaining(['12361-21100', '12361-0D230', '12372-21240']));
    expect(nums).not.toContain('12361-12361');
    const hit = r.part!.numbers.find((n) => n.oemNumber.includes('12361-0D230'))!;
    expect(hit.products.map((p) => p.article)).toContain('12361-21100 / 12361-0D230 (NAKAM)');
    // подходящие товары по коду кузова не отфильтрованы в основном списке
    expect(r.products.length).toBe(4);
  });

  it('понимает падежи и сокращения (колодки, ДВС)', async () => {
    const brakes = await selectByVin(db, 'NZE141-6012345', null, null, 'колодки');
    expect(brakes.part?.products.map((p) => p.article)).toEqual(['04465-33470 (TRW)']);
    expect(brakes.part?.numbers.map((n) => n.oemNumber)).toContain('04465-33470');

    const mount = await selectByVin(db, 'NZE141-6012345', null, null, 'подушка ДВС');
    expect(mount.part?.products.length).toBe(2);

    const bushings = await selectByVin(db, 'NZE141-6012345', null, null, 'сайлентблоки');
    expect(bushings.part?.products.map((p) => p.article)).toEqual(['B1-777']);
  });

  it('если по запросу ничего нет — поясняет и предлагает OEM-поиск', async () => {
    const r = await selectByVin(db, 'NZE141-6012345', null, null, 'радиатор');
    expect(r.part?.products).toEqual([]);
    expect(r.part?.numbers).toEqual([]);
    expect(r.part?.notes.join(' ')).toContain('ничего не найдено');
    expect(r.part?.notes.join(' ')).toContain('Поиск по OEM-номеру');
    expect(r.products.length).toBe(4);
  });

  it('добирает возможные совпадения без привязки к коду кузова: марка + годы, без чужих моделей', async () => {
    const r = await selectByVin(db, 'NZE141-6012345', null, null, 'амортизаторы');
    const items = r.part?.products ?? [];
    const articles = items.map((p) => p.article);
    expect(articles).toEqual(expect.arrayContaining(['334999 (FR) TY (WIND)', '334997 (FR) TY (WIND)']));
    expect(articles).not.toContain('334998 (FR) TY (WIND)'); // Camry — другая модель
    const cand = items.find((p) => p.article === '334999 (FR) TY (WIND)')!;
    expect(cand.match.source).toBe('candidate');
    expect(r.part?.notes.join(' ')).toContain('возможные совпадения');
    expect(r.part?.numbers.map((n) => n.oemNumber)).toEqual(expect.arrayContaining(['48510-12345', '48510-99999']));
  });

  it('подсказки наименования запчасти — виды запчастей из каталога с количеством', async () => {
    const all = await suggestPartNames(db, '');
    expect(all.items.find((i) => i.name === 'Амортизаторы и стойки')?.count).toBe(3);
    const filtered = await suggestPartNames(db, 'амортизатор');
    expect(filtered.items.map((i) => i.name)).toEqual(['Амортизаторы и стойки']);
    const brakes = await suggestPartNames(db, 'колодки');
    expect(brakes.items.map((i) => i.name)).toContain('Колодки');
  });

  it('без наименования запчасти результат не содержит блок part', async () => {
    const r = await selectByVin(db, 'NZE141-6012345');
    expect(r.part).toBeUndefined();
    // но в списке товаров для кузова есть и прямые совпадения, и добор по марке/годам
    const articles = r.products.map((p) => p.article);
    expect(articles).toEqual(expect.arrayContaining(['12361-21100 / 12361-0D230 (NAKAM)', '334999 (FR) TY (WIND)']));
    expect(r.products.find((p) => p.article === '334999 (FR) TY (WIND)')?.match.source).toBe('candidate');
    expect(articles).not.toContain('334998 (FR) TY (WIND)'); // Camry — другая модель
    expect(r.notes.join(' ')).toContain('Добавлены товары');
  });

  it('поиск только по наименованию без номера кузова возвращает все товары каталога по этому наименованию', async () => {
    const struts = await searchProductsByPart(db, 'амортизаторы');
    expect(struts.total).toBe(3);
    expect(struts.items.map((p) => p.article).sort()).toEqual([
      '334997 (FR) TY (WIND)',
      '334998 (FR) TY (WIND)',
      '334999 (FR) TY (WIND)',
    ]);
    expect(struts.items.every((p) => p.match.source === 'part')).toBe(true);

    const brakes = await searchProductsByPart(db, 'колодки');
    expect(brakes.items.map((p) => p.article)).toEqual(['04465-33470 (TRW)']);

    const none = await searchProductsByPart(db, 'радиатор');
    expect(none.total).toBe(0);
    expect(none.items).toEqual([]);
  });
});
