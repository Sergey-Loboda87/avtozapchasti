import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Express } from 'express';
import type { Db } from '../src/db.js';
import { runImport } from '../src/services/importer.js';
import { upsertChassisCode } from '../src/services/chassisCodes.js';
import { unifiedSearch } from '../src/services/unifiedSearch.js';
import { BASE_HEADER, createTestDb, makeXlsx } from './helpers.js';

let db: Db;
let app: Express;

const rows: unknown[][] = [
  BASE_HEADER,
  ['12361-21100 / 12361-0D230 (NAKAM)', 'Подушка двигателя NAKAMOTO 1NZFE/NZE141 06~ COROLLA', 'NAKAMOTO', 1500, 5, 'Подушки'],
  ['12361-21100/0D230 (678)', 'Подушка двигателя 678 2ZRFE/ZRE14# 06~ COROLLA', '678', 1360, 1, 'Подушки'],
  ['A2-555', 'Подушки KISHIMOTO 1NZFE/NZE141 06~ COROLLA Подушка ДВС левая 12372-21240', 'KISHIMOTO', 1400, 2, 'Подушки'],
  ['04465-33470 (TRW)', 'Колодки тормозные передние NZE141 06~ COROLLA', 'TRW', 2500, 4, 'Колодки'],
  ['334189 (FR) SU (WIND)', 'Стойки WIND, WATCH 20310FC000 675046 (6ЖW)', 'WIND', 3240, 1, 'Амортизаторы и стойки'],
  ['12361-54111/54110 (NOK)', 'Подушка двигателя NOK', 'NOK', 260, 1, 'Подушки'],
  ['12361-54111/54110 (678)', 'Подушка двигателя 678', '678', 500, 2, 'Подушки'],
];

beforeAll(async () => {
  const { createApp } = await import('../src/app.js');
  db = await createTestDb();
  await db.tx(async (tx) => {
    await upsertChassisCode(tx, {
      code: 'NZE141', makeName: 'Toyota', modelName: 'Corolla Axio', generation: 'E150', variant: '1.5',
      yearFrom: 2006, yearTo: 2012, aliases: [], confidence: 'manual', source: 'test', sourceUrl: null, license: null,
    });
  });
  const report = await runImport(db, makeXlsx(rows), { mode: 'apply', fileName: 'parts.xlsx' });
  if (report.status !== 'completed') throw new Error('Не удалось подготовить данные: ' + JSON.stringify(report.errors));
  app = createApp(db);
});

afterAll(async () => {
  await db.close();
});

describe('единый поиск: номер кузова и VIN', () => {
  it('находит автомобиль по номеру кузова и выводит подходящие товары', async () => {
    const r = await unifiedSearch(db, { q: 'NZE141-6012345', limit: 2 });
    expect(r.kind).toBe('vehicle');
    expect(r.normalized).toBe('NZE141-6012345');
    expect(r.vehicle?.kind).toBe('frame');
    expect(r.vehicle?.status).toBe('resolved');
    expect(r.vehicle?.title).toContain('Toyota Corolla Axio');
    expect(r.vehicle?.selectionUrl).toBe('/?q=NZE141-6012345');
    expect(r.totalAll).toBeGreaterThanOrEqual(4);
    expect(r.total).toBe(r.totalAll);
    expect(r.items.length).toBe(2);
    expect(r.pages).toBeGreaterThan(1);
    expect(r.items.every((i) => i.matchType === 'vehicle')).toBe(true);
    expect(r.brands.length).toBeGreaterThan(1);
  });

  it('номер кузова с эмиссионным префиксом не путается с 17-символьным VIN', async () => {
    const r = await unifiedSearch(db, { q: 'DBA-NZE141-6012345' });
    expect(r.kind).toBe('vehicle');
    expect(r.normalized).toBe('NZE141-6012345');
    expect(r.vehicle?.status).toBe('resolved');
    const articles = r.items.map((i) => i.article);
    expect(articles).toContain('12361-21100 / 12361-0D230 (NAKAM)');
  });

  it('фильтрует товары по брендам (группам товаров)', async () => {
    const all = await unifiedSearch(db, { q: 'NZE141-6012345', limit: 60 });
    const nakam = all.brands.find((b) => b.name === 'NAKAMOTO');
    expect(nakam).toBeTruthy();
    const filtered = await unifiedSearch(db, { q: 'NZE141-6012345', brands: [nakam!.id], limit: 60 });
    expect(filtered.total).toBe(nakam!.count);
    expect(filtered.totalAll).toBe(all.totalAll);
    expect(filtered.items.every((i) => i.brandId === nakam!.id)).toBe(true);
    // фасеты брендов не зависят от выбранного фильтра
    expect(filtered.brands.length).toBe(all.brands.length);
  });

  it('код кузова без серийного номера, если он есть в справочнике', async () => {
    const r = await unifiedSearch(db, { q: 'NZE141', limit: 5 });
    expect(r.kind).toBe('vehicle');
    expect(r.vehicle?.status).toBe('resolved');
  });

  it('уточняет подбор по автомобилю наименованием запчасти (в одном запросе)', async () => {
    const r = await unifiedSearch(db, { q: 'NZE141-6012345', part: 'подушка двигателя', limit: 60 });
    expect(r.kind).toBe('vehicle');
    expect(r.part).toBe('подушка двигателя');
    const articles = r.items.map((i) => i.article);
    expect(articles.sort()).toEqual([
      '12361-21100 / 12361-0D230 (NAKAM)',
      '12361-21100/0D230 (678)',
      'A2-555',
    ]);
    // колодки не попали в отфильтрованный результат
    expect(articles).not.toContain('04465-33470 (TRW)');
  });

  it('фильтрует товары для автомобиля по категории и отдаёт счётчики категорий для дерева', async () => {
    const all = await unifiedSearch(db, { q: 'NZE141-6012345', limit: 60 });
    const podushki = (await db.query<{ id: number }>("SELECT id FROM categories WHERE lower(name) = 'подушки'")).rows[0];
    expect(all.categoryCounts[String(podushki.id)]).toBe(3);
    expect(Object.values(all.categoryCounts).reduce((s, n) => s + n, 0)).toBe(all.totalAll);

    const r = await unifiedSearch(db, { q: 'NZE141-6012345', categoryId: podushki.id, limit: 60 });
    expect(r.total).toBe(3);
    expect(r.totalAll).toBe(all.totalAll);
    expect(r.items.every((i) => i.categoryId === podushki.id)).toBe(true);
    // дерево категорий не зависит от выбранной категории
    expect(r.categoryCounts).toEqual(all.categoryCounts);
  });

  it('отдаёт схемы узлов каталога для найденного автомобиля', async () => {
    const r = await unifiedSearch(db, { q: 'NZE141-6012345', limit: 60 });
    expect(r.schemes.length).toBeGreaterThan(0);
    expect(r.schemes.reduce((s, x) => s + x.count, 0)).toBe(r.totalAll);
    const podushki = r.schemes.find((s) => s.name === 'Подушки');
    expect(podushki?.count).toBe(3);
    expect(podushki?.categoryId).toBeTypeOf('number');
  });

  it('режим каталога (catalog=1) трактует номер кузова с буквенным кодом как автомобиль', async () => {
    const asPart = await unifiedSearch(db, { q: 'XYZ-12345' });
    expect(asPart.kind).toBe('part');
    const asVehicle = await unifiedSearch(db, { q: 'XYZ-12345', catalog: true });
    expect(asVehicle.kind).toBe('vehicle');
    expect(asVehicle.vehicle?.kind).toBe('frame');
    expect(asVehicle.vehicle?.catalogs.length).toBeGreaterThan(0);
  });

  it('если наименование не совпало — поясняет это и не показывает лишние товары', async () => {
    const r = await unifiedSearch(db, { q: 'NZE141-6012345', part: 'радиатор', limit: 60 });
    expect(r.kind).toBe('vehicle');
    expect(r.total).toBe(0);
    expect(r.vehicle?.notes.join(' ')).toContain('ничего не найдено');
  });
});

describe('единый поиск: номер детали и аналоги', () => {
  it('ищет по OEM-номеру (из наименования) — точное совпадение', async () => {
    const r = await unifiedSearch(db, { q: '20310FC000' });
    expect(r.kind).toBe('part');
    expect(r.normalized).toBe('20310FC000');
    expect(r.total).toBe(1);
    expect(r.items[0].article).toBe('334189 (FR) SU (WIND)');
    expect(r.items[0].matchType).toBe('exact');
    expect(r.items[0].matchedNumbers).toContain('20310FC000');
  });

  it('ищет по артикулу (начало номера)', async () => {
    const r = await unifiedSearch(db, { q: '334189' });
    expect(r.kind).toBe('part');
    expect(r.total).toBe(1);
    expect(r.items[0].article).toBe('334189 (FR) SU (WIND)');
    expect(r.items[0].matchType).toBe('prefix');
  });

  it('показывает аналоги — товары с тем же OEM/кросс-номером', async () => {
    const r = await unifiedSearch(db, { q: '12361-54111' });
    expect(r.kind).toBe('part');
    expect(r.total).toBe(2);
    expect(r.items.map((i) => i.article).sort()).toEqual(['12361-54111/54110 (678)', '12361-54111/54110 (NOK)']);
    for (const item of r.items) {
      expect(item.matchType).toBe('exact');
      expect(item.analogCount).toBe(1);
      expect(item.analogs[0].article).not.toBe(item.article);
      expect(item.analogs[0].matchedNumber).toBe('12361-54111');
    }
  });

  it('фильтр по бренду применяется и к основным результатам, и к аналогам', async () => {
    const all = await unifiedSearch(db, { q: '12361-54111' });
    const nok = all.brands.find((b) => b.name === 'NOK')!;
    const r = await unifiedSearch(db, { q: '12361-54111', brands: [nok.id] });
    expect(r.total).toBe(1);
    expect(r.items[0].brandName).toBe('NOK');
    expect(r.totalAll).toBe(2);
  });

  it('вхождение номера внутрь OEM попадает в «частичные совпадения» и даёт подсказку', async () => {
    const r = await unifiedSearch(db, { q: '54111' });
    expect(r.kind).toBe('part');
    expect(r.total).toBe(0);
    expect(r.partial.total).toBe(2);
    expect(r.partial.items.every((i) => i.matchType === 'partial')).toBe(true);
    expect(r.suggestions.map((s) => s.value)).toContain('12361-54111');
  });

  it('нормализует номер без дефисов/пробелов', async () => {
    const r = await unifiedSearch(db, { q: '12361 54111' });
    expect(r.kind).toBe('part');
    expect(r.total).toBe(2);
  });

  it('фильтрует результаты по номеру по наименованию запчасти', async () => {
    const r = await unifiedSearch(db, { q: '12361-54111', part: 'NOK' });
    expect(r.kind).toBe('part');
    expect(r.total).toBe(1);
    expect(r.items[0].brandName).toBe('NOK');
    expect(r.part).toBe('NOK');
  });
});

describe('единый поиск: наименование и валидация', () => {
  it('ищет по наименованию запчасти', async () => {
    const r = await unifiedSearch(db, { q: 'колодки' });
    expect(r.kind).toBe('text');
    expect(r.total).toBe(1);
    expect(r.items[0].article).toBe('04465-33470 (TRW)');
    expect(r.items[0].matchType).toBe('text');
  });

  it('ищет по одному наименованию, если основное поле пустое', async () => {
    const r = await unifiedSearch(db, { q: '', part: 'колодки' });
    expect(r.kind).toBe('text');
    expect(r.query).toBe('колодки');
    expect(r.total).toBe(1);
    expect(r.items[0].article).toBe('04465-33470 (TRW)');
  });

  it('отклоняет пустой и слишком короткий запрос', async () => {
    await expect(unifiedSearch(db, { q: '   ' })).rejects.toMatchObject({ code: 'INVALID_QUERY' });
    await expect(unifiedSearch(db, { q: 'A' })).rejects.toMatchObject({ code: 'INVALID_QUERY' });
    await expect(unifiedSearch(db, { q: '12' })).rejects.toMatchObject({ code: 'INVALID_QUERY' });
  });
});

describe('GET /api/search', () => {
  it('возвращает результат поиска по номеру детали', async () => {
    const res = await request(app).get('/api/search').query({ q: '20310FC000' });
    expect(res.status).toBe(200);
    expect(res.body.kind).toBe('part');
    expect(res.body.total).toBe(1);
    expect(res.body.items[0].article).toBe('334189 (FR) SU (WIND)');
  });

  it('возвращает результат поиска по номеру кузова', async () => {
    const res = await request(app).get('/api/search').query({ q: 'NZE141-6012345', limit: 3, page: 2 });
    expect(res.status).toBe(200);
    expect(res.body.kind).toBe('vehicle');
    expect(res.body.page).toBe(2);
    expect(res.body.items.length).toBeLessThanOrEqual(3);
    expect(res.body.vehicle.status).toBe('resolved');
  });

  it('принимает фильтр brands и сообщает об ошибке для пустого запроса', async () => {
    const all = await request(app).get('/api/search').query({ q: '12361-54111' });
    const brandId = all.body.brands[0].id;
    const filtered = await request(app).get('/api/search').query({ q: '12361-54111', brands: String(brandId) });
    expect(filtered.status).toBe(200);
    expect(filtered.body.items.every((i: any) => i.brandId === brandId)).toBe(true);

    const bad = await request(app).get('/api/search').query({ q: '' });
    expect(bad.status).toBe(400);
    expect(bad.body.code).toBe('INVALID_QUERY');
  });

  it('принимает наименование запчасти (part) вместе с номером кузова и отдельно', async () => {
    const vehicle = await request(app)
      .get('/api/search')
      .query({ q: 'NZE141-6012345', part: 'колодки' });
    expect(vehicle.status).toBe(200);
    expect(vehicle.body.kind).toBe('vehicle');
    expect(vehicle.body.items.map((i: any) => i.article)).toEqual(['04465-33470 (TRW)']);

    const onlyPart = await request(app).get('/api/search').query({ part: 'колодки' });
    expect(onlyPart.status).toBe(200);
    expect(onlyPart.body.kind).toBe('text');
    expect(onlyPart.body.total).toBe(1);
  });

  it('принимает фильтр по категории (category) и возвращает categoryCounts', async () => {
    const podushki = (await db.query<{ id: number }>("SELECT id FROM categories WHERE lower(name) = 'подушки'")).rows[0];
    const res = await request(app).get('/api/search').query({ q: 'NZE141-6012345', category: podushki.id });
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(3);
    expect(res.body.items.every((i: any) => i.categoryId === podushki.id)).toBe(true);
    expect(res.body.categoryCounts[String(podushki.id)]).toBe(3);
    expect(Array.isArray(res.body.schemes)).toBe(true);
  });

  it('принимает параметр catalog=1 для поля «Каталоги»', async () => {
    const res = await request(app).get('/api/search').query({ q: 'XYZ-12345', catalog: '1' });
    expect(res.status).toBe(200);
    expect(res.body.kind).toBe('vehicle');
    expect(res.body.vehicle.kind).toBe('frame');
  });
});
