import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../src/db.js';
import { ensureCatalogCategoryTree, autoCategoryPath } from '../src/services/categoryTaxonomy.js';
import { listCategoryTree } from '../src/services/catalog.js';
import { runImport } from '../src/services/importer.js';
import { BASE_HEADER, createTestDb, makeXlsx } from './helpers.js';

let db: Db;

beforeEach(async () => {
  db = await createTestDb();
});

afterEach(async () => {
  await db.close();
});

async function importRows(rows: unknown[][]): Promise<void> {
  const report = await runImport(db, makeXlsx(rows), { mode: 'apply', fileName: 'parts.xlsx' });
  if (report.status !== 'completed') throw new Error('Импорт не выполнен: ' + JSON.stringify(report.errors));
}

describe('иерархия категорий каталога (как на сайте-примере)', () => {
  it('autoCategoryPath раскладывает вид запчасти по разделам', () => {
    expect(autoCategoryPath('Амортизаторы и стойки')).toEqual(['Автозапчасти', 'Подвеска', 'Амортизаторы и стойки']);
    expect(autoCategoryPath('Подшипники')).toEqual(['Автозапчасти', 'Трансмиссия', 'Подшипники']);
    expect(autoCategoryPath('Щётки стеклоочистителя')).toEqual(['Автозапчасти', 'Кузов', 'Щётки стеклоочистителя']);
    expect(autoCategoryPath('Прочие запчасти')).toEqual(['Автозапчасти', 'Прочие запчасти']);
    expect(autoCategoryPath('Неизвестный вид')).toEqual(['Автозапчасти', 'Прочие запчасти', 'Неизвестный вид']);
  });

  it('переносит существующие плоские категории в дерево «Автозапчасти → раздел → вид» идемпотентно', async () => {
    // Старые плоские категории (как в БД до обновления): часть — корневые, часть — с подкатегорией
    await importRows([
      BASE_HEADER,
      ['A-1', 'Амортизатор передний', 'KYB', 1000, 1, 'Амортизаторы и стойки'],
      ['B-1', 'Подшипник ступицы', 'NSK', 500, 2, 'Подшипники'],
      ['C-1', 'Щётка стеклоочистителя', 'Denso', 300, 3, 'Щётки стеклоочистителя'],
      ['D-1', 'Колодка тормозная', 'TRW', 800, 4, 'Тормозная система/Колодки'],
    ]);

    const first = await ensureCatalogCategoryTree(db);
    expect(first.created).toBeGreaterThan(0);
    expect(first.moved).toBeGreaterThanOrEqual(3);

    const tree = await listCategoryTree(db);
    expect(tree.map((n) => n.name)).toEqual(['Автозапчасти']);
    const root = tree[0];
    expect(root.productCount).toBe(4);
    const groupNames = root.children.map((c) => c.name);
    expect(groupNames).toEqual(expect.arrayContaining(['Подвеска', 'Трансмиссия', 'Тормозная система', 'Кузов']));

    const suspension = root.children.find((c) => c.name === 'Подвеска')!;
    expect(suspension.children.map((c) => c.name)).toEqual(['Амортизаторы и стойки']);
    expect(suspension.productCount).toBe(1);

    const brakes = root.children.find((c) => c.name === 'Тормозная система')!;
    // старый раздел «Тормозная система» переиспользован как группа, подкатегория «Колодки» осталась в нём
    expect(brakes.children.map((c) => c.name)).toEqual(['Колодки']);
    expect(brakes.productCount).toBe(1);

    const transmission = root.children.find((c) => c.name === 'Трансмиссия')!;
    expect(transmission.children.map((c) => c.name)).toEqual(['Подшипники']);
    expect(transmission.productCount).toBe(1);

    // Повторный запуск ничего не меняет
    const second = await ensureCatalogCategoryTree(db);
    expect(second).toEqual({ created: 0, moved: 0 });
  });

  it('импорт без колонки category сразу создаёт товары в дереве категорий', async () => {
    await importRows([
      ['article', 'name', 'brand', 'price', 'stock'],
      ['KYB-1', 'Амортизатор передний', 'KYB', 1000, 1],
      ['NSK-1', 'Подшипник ступицы', 'NSK', 500, 2],
    ]);
    const tree = await listCategoryTree(db);
    expect(tree).toHaveLength(1);
    expect(tree[0].name).toBe('Автозапчасти');
    const suspension = tree[0].children.find((c) => c.name === 'Подвеска')!;
    expect(suspension.children.map((c) => c.name)).toEqual(['Амортизаторы и стойки']);
    expect(suspension.productCount).toBe(1);
    const transmission = tree[0].children.find((c) => c.name === 'Трансмиссия')!;
    expect(transmission.children.map((c) => c.name)).toEqual(['Подшипники']);
  });
});
