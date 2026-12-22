import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../src/db.js';
import { extractOemNumbers, normalizeOemNumber, syncOemRefsForProducts } from '../src/services/oemRefs.js';
import { getProductDetail, searchProductsByOem } from '../src/services/catalog.js';
import { runImport } from '../src/services/importer.js';
import { BASE_HEADER, createTestDb, makeXlsx } from './helpers.js';

describe('извлечение OEM-/кросс-номеров из текста', () => {
  it('распознаёт номера Toyota/Nissan/Subaru/Honda/Mitsubishi/Mazda/Isuzu', () => {
    expect(extractOemNumbers('12361-21100 / 12361-0D230 (NAKAM)')).toEqual(
      expect.arrayContaining(['12361-21100', '12361-0D230']),
    );
    expect(extractOemNumbers('AAMSB1004/20201-AC110 SUB FORESTER')).toContain('20201-AC110');
    expect(extractOemNumbers('NAB-245/55152-8J000/-AR000')).toContain('55152-8J000');
    expect(extractOemNumbers('SAB-009/51460-SDA-A01/50820-S5A-A06')).toEqual(
      expect.arrayContaining(['51460-SDA-A01', '50820-S5A-A06']),
    );
    expect(extractOemNumbers('MR316262/MN103402 подушка')).toEqual(expect.arrayContaining(['MR316262', 'MN103402']));
    expect(extractOemNumbers('MZAB-086/S083-34-430 MAZDA')).toContain('S083-34-430');
    expect(extractOemNumbers('LINKS GA2A-34-170A')).toContain('GA2A-34-170A');
    expect(extractOemNumbers('8-94242-683-0 / 90368-34039')).toEqual(expect.arrayContaining(['8-94242-683-0', '90368-34039']));
    // компактная запись без дефисов (Subaru/Honda)
    expect(extractOemNumbers('Стойки WIND, WATCH 20310FC000 675046')).toEqual(
      expect.arrayContaining(['20310FC000']),
    );
    expect(extractOemNumbers('Стойки 20360FA000 / 20360FA010')).toEqual(
      expect.arrayContaining(['20360FA000', '20360FA010']),
    );
    expect(extractOemNumbers('51306S87A01')).toContain('51306S87A01');
    expect(extractOemNumbers('675046 334189')).toEqual([]); // чисто числовые коды — не OEM
  });

  it('разворачивает сокращённые продолжения через «/» и не цепляет слова', () => {
    const nums = extractOemNumbers('12361-15180/11180/11181/15170/15171 /4/5/A#/EFE COROLLA');
    expect(nums).toEqual(
      expect.arrayContaining(['12361-15180', '12361-11180', '12361-11181', '12361-15170', '12361-15171']),
    );
    expect(nums).toHaveLength(5);
    // после «/» идёт слово CELICA (6 букв) — это не продолжение номера
    expect(extractOemNumbers('48820-24010/ CELICA ZZT23#')).toEqual(['48820-24010']);
    // после «/» идёт полный второй номер (с дефисом) — не продолжение первого
    expect(extractOemNumbers('12361-21100 / 12361-0D230 (NAKAM)')).toEqual(
      expect.arrayContaining(['12361-21100', '12361-0D230']),
    );
    expect(extractOemNumbers('12361-21100 / 12361-0D230 (NAKAM)')).not.toContain('12361-12361');
    // артикулы брендов и диапазоны годов не являются OEM-номерами
    expect(extractOemNumbers('TAB-476 NM-011 COROLLA 99-03 (96-02)')).toEqual([]);
  });

  it('нормализует номер без разделителей', () => {
    expect(normalizeOemNumber(' 12371-46020 ')).toBe('1237146020');
    expect(normalizeOemNumber('51460 sda a01')).toBe('51460SDAA01');
  });
});

describe('поиск товаров по OEM-номеру из каталога', () => {
  let db: Db;

  beforeEach(async () => {
    db = await createTestDb();
    const report = await runImport(
      db,
      makeXlsx([
        BASE_HEADER,
        [
          '12361-21100/0D230 (678)',
          'Подушка двигателя 678 2ZRFE/ZRE14# 06~ COROLLA, кронштейн 12361-15180/11180/11181',
          '678',
          1500,
          5,
          'Подушки',
        ],
        ['SAB-009 (KISHI)', 'Сайлентблок SAB-009/51460-SDA-A01/50820-S5A-A06', 'KISHIMOTO', 900, 3, 'Сайлентблоки'],
        ['NN-100', 'Свечи зажигания без OEM', 'Denso', 500, 10, 'Зажигание'],
      ]),
      { mode: 'apply', fileName: 'oem.xlsx' },
    );
    expect(report.status).toBe('completed');
  });

  afterEach(async () => {
    await db.close();
  });

  it('импорт создаёт OEM-/кросс-номера, включая сокращённые списки', async () => {
    const rows = await db.query("SELECT oem_number, oem_number_norm, source FROM product_oem_refs ORDER BY oem_number");
    const nums = rows.rows.map((r) => r.oem_number);
    expect(nums).toEqual(
      expect.arrayContaining(['12361-21100', '12361-0D230', '12361-11180', '51460-SDA-A01', '50820-S5A-A06']),
    );
    expect(nums).not.toContain('12361-COROL');
  });

  it('находит товар по OEM-номеру с дефисами и без, по кросс-номеру и по части номера', async () => {
    const exact = await searchProductsByOem(db, '12361-21100');
    expect(exact.total).toBe(1);
    expect(exact.items[0].article).toBe('12361-21100/0D230 (678)');
    expect(exact.items[0].match).toMatchObject({ source: 'oem', oemNumber: '12361-21100' });
    expect(exact.items[0].match.oemNumbers).toContain('12361-21100');

    const noDashes = await searchProductsByOem(db, '12361 0d230');
    expect(noDashes.items.map((p) => p.article)).toEqual(['12361-21100/0D230 (678)']);
    expect(noDashes.items[0].match.oemNumber).toBe('12361-0D230');

    const expanded = await searchProductsByOem(db, '12361-11180');
    expect(expanded.items.map((p) => p.article)).toEqual(['12361-21100/0D230 (678)']);

    const cross = await searchProductsByOem(db, '51460sdaa01');
    expect(cross.items.map((p) => p.article)).toEqual(['SAB-009 (KISHI)']);

    const partial = await searchProductsByOem(db, '11181');
    expect(partial.items.map((p) => p.article)).toEqual(['12361-21100/0D230 (678)']);

    const none = await searchProductsByOem(db, '99999-00000');
    expect(none.total).toBe(0);
    expect(none.items).toEqual([]);
  });

  it('слишком короткий запрос → ошибка INVALID_OEM', async () => {
    await expect(searchProductsByOem(db, '12')).rejects.toMatchObject({ status: 400, code: 'INVALID_OEM' });
  });

  it('карточка товара содержит OEM- и кросс-номера', async () => {
    const p = (await db.query("SELECT id FROM products WHERE article = 'SAB-009 (KISHI)'")).rows[0];
    const detail = await getProductDetail(db, p.id);
    expect(detail?.oemNumbers.map((o) => o.oemNumber)).toEqual(
      expect.arrayContaining(['51460-SDA-A01', '50820-S5A-A06']),
    );
  });

  it('повторная синхронизация обновляет ссылки без дублей', async () => {
    const id = (await db.query("SELECT id FROM products WHERE article = 'NN-100'")).rows[0].id;
    expect(await syncOemRefsForProducts(db, [id])).toBe(0);
    await db.query("UPDATE products SET name = 'Свечи с OEM 90919-01253' WHERE id = $1", [id]);
    expect(await syncOemRefsForProducts(db, [id])).toBe(1);
    const found = await searchProductsByOem(db, '90919-01253');
    expect(found.items.map((p) => p.article)).toEqual(['NN-100']);
  });
});
