import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../src/db.js';
import { parseWorkbook, runImport } from '../src/services/importer.js';
import { BASE_HEADER, FULL_HEADER, createTestDb, demoRows, makeXlsx } from './helpers.js';

let db: Db;

beforeEach(async () => {
  db = await createTestDb();
});

afterEach(async () => {
  await db.close();
});

const count = async (table: string) => (await db.query<{ c: number }>(`SELECT COUNT(*)::int AS c FROM ${table}`)).rows[0].c;

describe('parseWorkbook', () => {
  it('разбирает корректный файл со всеми колонками', () => {
    const r = parseWorkbook(makeXlsx(demoRows()));
    expect(r.critical).toEqual([]);
    expect(r.errors).toEqual([]);
    expect(r.conflicts).toEqual([]);
    expect(r.totalRows).toBe(7);
    expect(r.rows).toHaveLength(7);
    expect(r.applicabilityColumns).toEqual(['car_makes', 'car_models', 'car_mods', 'vin_ranges']);

    const first = r.rows[0];
    expect(first).toMatchObject({
      row: 2,
      article: 'TCM-04465',
      name: 'Колодки тормозные передние',
      brand: 'TRW',
      price: 4500,
      stock: 12,
      oemNumber: '04465-33470',
      categoryPath: ['Тормозная система', 'Колодки'],
    });
    expect(first.mods).toHaveLength(2);
    expect(first.mods[0]).toEqual({
      make: 'Toyota', model: 'Camry', yearFrom: 2018, yearTo: 2022, engine: '2.5', transmission: 'AT', otherSpecs: null,
    });
    expect(first.vinRanges).toEqual([{ prefix: 'JTNBE46K', prefixTo: null }]);
  });

  it('поддерживает .xls и русские заголовки', () => {
    const buf = makeXlsx(
      [
        ['Артикул', 'Наименование', 'Производитель', 'Цена', 'Остаток', 'Категория'],
        ['A-1', 'Фильтр', 'MANN', '1 250,50', '3', 'Фильтры'],
      ],
      'xls',
    );
    const r = parseWorkbook(buf);
    expect(r.critical).toEqual([]);
    expect(r.errors).toEqual([]);
    expect(r.rows[0]).toMatchObject({ article: 'A-1', price: 1250.5, stock: 3, categoryPath: ['Фильтры'] });
  });

  it('критическая ошибка: нет обязательных колонок', () => {
    const r = parseWorkbook(makeXlsx([['article', 'name', 'price'], ['A-1', 'Товар', 100]]));
    expect(r.critical).toHaveLength(1);
    expect(r.critical[0].code).toBe('MISSING_COLUMNS');
    expect(r.critical[0].message).toContain('brand');
    expect(r.critical[0].message).toContain('stock');
    // category теперь необязательна — её отсутствие не критично
    expect(r.critical[0].message).toContain('отсутствуют обязательные колонки: brand, stock');
  });

  it('критическая ошибка: пустой файл и файл без данных', () => {
    expect(parseWorkbook(makeXlsx([[]])).critical[0].code).toBe('FILE_EMPTY');
    expect(parseWorkbook(makeXlsx([BASE_HEADER])).critical[0].code).toBe('NO_DATA');
    expect(parseWorkbook(Buffer.from('это не excel')).critical[0].code).toBe('FILE_UNREADABLE');
  });

  it('накапливает ошибки строк с номерами строк Excel', () => {
    const buf = makeXlsx([
      BASE_HEADER,
      ['OK-1', 'Товар 1', 'TRW', 100, 1, 'Категория'], // строка 2 — ок
      ['BAD-PRICE', 'Товар 2', 'TRW', 'дорого', 1, 'Категория'], // строка 3
      ['', 'Без артикула', 'TRW', 10, 1, 'Категория'], // строка 4
      ['BAD-STOCK', 'Товар 4', 'TRW', 10, 1.5, 'Категория'], // строка 5
      ['OK-2', 'Товар 5', 'TRW', 200, 2, 'Категория'], // строка 6 — ок
    ]);
    const r = parseWorkbook(buf);
    expect(r.totalRows).toBe(5);
    expect(r.rows.map((x) => x.article)).toEqual(['OK-1', 'OK-2']);
    expect(r.invalidRows).toBe(3);
    const byRow = Object.fromEntries(r.errors.map((e) => [e.row, e]));
    expect(r.errors).toHaveLength(3);
    expect(byRow[3]).toMatchObject({ field: 'price', code: 'INVALID' });
    expect(byRow[4]).toMatchObject({ field: 'article', code: 'REQUIRED' });
    expect(byRow[5]).toMatchObject({ field: 'stock', code: 'INVALID' });
  });

  it('ошибки в колонках применимости привязываются к строке', () => {
    const buf = makeXlsx([
      [...BASE_HEADER, 'car_mods', 'vin_ranges'],
      ['A-1', 'Товар', 'TRW', 100, 1, 'Кат', 'Toyota:Camry:2020:2.5:AT', 'JTNBE46K'],
      ['A-2', 'Товар', 'TRW', 100, 1, 'Кат', '', 'JTNBE46'],
    ]);
    const r = parseWorkbook(buf);
    expect(r.rows.map((x) => x.article)).toEqual(['A-1']);
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0]).toMatchObject({ row: 3, field: 'vin_ranges', code: 'APPLICABILITY' });
  });

  it('дубли артикула: используется последняя строка, конфликт фиксируется', () => {
    const buf = makeXlsx([
      BASE_HEADER,
      ['DUP-1', 'Старое имя', 'TRW', 100, 1, 'Кат'], // 2
      ['OTHER', 'Другой', 'TRW', 50, 1, 'Кат'], // 3
      ['DUP-1', 'Новое имя', 'TRW', 250, 5, 'Кат'], // 4
    ]);
    const r = parseWorkbook(buf);
    expect(r.rows.map((x) => x.article)).toEqual(['OTHER', 'DUP-1']);
    const dup = r.rows.find((x) => x.article === 'DUP-1')!;
    expect(dup.name).toBe('Новое имя');
    expect(dup.price).toBe(250);
    expect(r.conflicts).toEqual([
      {
        article: 'DUP-1',
        rows: [2, 4],
        usedRow: 4,
        message: 'Артикул «DUP-1» встречается в строках 2, 4 — использована последняя строка (4)',
      },
    ]);
  });

  it('отрицательный остаток: строка импортируется с остатком 0 и предупреждением', async () => {
    const buf = makeXlsx([
      BASE_HEADER,
      ['NEG-1', 'Товар с пересортом', 'TRW', 100, -3, 'Категория'],
    ]);
    const parsed = parseWorkbook(buf);
    expect(parsed.errors).toEqual([]);
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0].stock).toBe(0);
    expect(parsed.warnings).toHaveLength(1);
    expect(parsed.warnings[0]).toMatchObject({ row: 2, field: 'stock', code: 'NEGATIVE_CLAMPED', value: '-3' });
    expect(parsed.warnings[0].message).toContain('-3');

    const report = await runImport(db, buf, { mode: 'apply', fileName: 'neg.xlsx' });
    expect(report.status).toBe('completed');
    expect(report.totals).toMatchObject({ created: 1, warnings: 1, errors: 0 });
    expect(report.warnings).toHaveLength(1);
    const row = (await db.query("SELECT stock FROM products WHERE article = 'NEG-1'")).rows[0];
    expect(row.stock).toBe(0);
  });

  it('формат выгрузки 1С: шапка отчёта, заголовки не в первой строке, «Розничная», без category, строка «Итого:»', async () => {
    const longArticle = 'E3735 (344279)/(344355)/(554125)/(344317)/(344298)/(444132)/(445069)/(554099)/(344420) (F) IS 91-15'; // > 64, <= 150
    const buf = makeXlsx([
      [null, null, 'ОСТАТОК ТМЦ', null, null, null],
      [null, null, 'на 21.09.26', null, null, null],
      [null, null, 'по Основной склад', null, null, null],
      ['Артикул', 'Бренд', 'Наименование', 'Ед. изм.', 'Остаток', 'Розничная'],
      [null, null, null, null, null, null],
      ['T09RV1EMZ (RBI)', 'FEBEST', 'Картриджи к подушкам двигателя', 'шт.', 2, 280],
      [longArticle, 'KYB', 'Артикул длиннее 64 символов', 'шт.', 4, 1600],
      ['MR297932 (KISHI) (ПОДШИПНИК)', 'KISHI', 'Подшипник с кириллицей в артикуле', 'компл.', 1, 300],
      [null, null, 'Итого:', null, 7, 2180],
    ]);
    const parsed = parseWorkbook(buf);
    expect(parsed.critical).toEqual([]);
    expect(parsed.errors).toEqual([]);
    expect(parsed.totalRows).toBe(3); // строка «Итого:» пропущена
    expect(parsed.rows.map((r) => r.row)).toEqual([6, 7, 8]);
    // Колонки category нет — вид запчасти определяется автоматически по наименованию и бренду
    expect(parsed.rows.map((r) => r.categoryPath.join('/'))).toEqual([
      'Картриджи подушек двигателя',
      'Прочие запчасти',
      'Подшипники',
    ]);
    expect(parsed.rows[0].price).toBe(280);
    expect(parsed.rows[1].article).toBe(longArticle.toUpperCase());
    expect(parsed.rows[2].article).toBe('MR297932 (KISHI) (ПОДШИПНИК)');
    expect(parsed.notes.join(' ')).toContain('вид запчасти');
    expect(parsed.notes.join(' ')).toContain('итоговых строк');

    const report = await runImport(db, buf, { mode: 'apply', fileName: 'Остаток_V2.xls' });
    expect(report.status).toBe('completed');
    expect(report.totals).toMatchObject({ rows: 3, valid: 3, created: 3, errors: 0, warnings: 0 });
    expect(report.notes.join(' ')).toContain('вид запчасти');

    const products = await db.query(
      "SELECT p.article, p.price::float8 AS price, p.stock, c.name AS category FROM products p JOIN categories c ON c.id = p.category_id ORDER BY p.article",
    );
    expect(products.rows).toHaveLength(3);
    const catByArticle = Object.fromEntries(products.rows.map((r) => [r.article, r.category]));
    expect(catByArticle['T09RV1EMZ (RBI)']).toBe('Картриджи подушек двигателя');
    expect(catByArticle[longArticle.toUpperCase()]).toBe('Прочие запчасти');
    expect(catByArticle['MR297932 (KISHI) (ПОДШИПНИК)']).toBe('Подшипники');
    const imgByArticle = Object.fromEntries((await db.query('SELECT article, image_url FROM products')).rows.map((r) => [r.article, r.image_url]));
    expect(imgByArticle['T09RV1EMZ (RBI)']).toBe('/images/parts/engine-mount.jpg');
    expect(imgByArticle[longArticle.toUpperCase()]).toBe('/images/parts/spare-parts.jpg');
    expect(imgByArticle['MR297932 (KISHI) (ПОДШИПНИК)']).toBe('/images/parts/ball-bearing.jpg');
    const kyb = products.rows.find((r) => r.article === longArticle.toUpperCase());
    expect(kyb).toMatchObject({ price: 1600, stock: 4 });
  });

  it('пустые строки пропускаются и не сдвигают нумерацию', () => {
    const buf = makeXlsx([
      BASE_HEADER,
      [],
      ['A-1', 'Товар', 'TRW', 'abc', 1, 'Кат'],
    ]);
    const r = parseWorkbook(buf);
    expect(r.totalRows).toBe(1);
    expect(r.errors[0].row).toBe(3);
  });
});

describe('runImport: dry run', () => {
  it('считает план и не изменяет товары, но пишет журнал', async () => {
    const report = await runImport(db, makeXlsx(demoRows()), {
      mode: 'dry_run',
      fileName: 'demo.xlsx',
      user: { id: null as any, username: 'admin' },
    });
    expect(report.status).toBe('completed');
    expect(report.planned).toBe(true);
    expect(report.totals).toMatchObject({ rows: 7, valid: 7, invalid: 0, created: 7, updated: 0, errors: 0, conflicts: 0 });
    expect(report.id).toBeGreaterThan(0);

    // Каталог не тронут
    expect(await count('products')).toBe(0);
    expect(await count('brands')).toBe(0);
    expect(await count('cars_makes')).toBe(0);

    // Журнал импорта записан
    const logs = await db.query('SELECT mode, status, total_rows, created_count, report FROM import_logs');
    expect(logs.rows).toHaveLength(1);
    expect(logs.rows[0]).toMatchObject({ mode: 'dry_run', status: 'completed', total_rows: 7, created_count: 7 });
    expect(logs.rows[0].report).toMatchObject({ mode: 'dry_run', status: 'completed', fileName: 'demo.xlsx' });
  });

  it('показывает обновление существующих артикулов', async () => {
    await runImport(db, makeXlsx(demoRows()), { mode: 'apply', fileName: 'demo.xlsx' });
    const rows = demoRows();
    // меняем цену одного товара и добавляем новый
    (rows[1] as unknown[])[3] = 4999;
    rows.push(['NEW-1', 'Новый товар', 'TRW', 100, 1, 'Фильтры']);
    const report = await runImport(db, makeXlsx(rows), { mode: 'dry_run', fileName: 'demo2.xlsx' });
    expect(report.totals).toMatchObject({ created: 1, updated: 7, valid: 8 });
    const price = (await db.query("SELECT price::float8 AS price FROM products WHERE article = 'TCM-04465'")).rows[0].price;
    expect(price).toBe(4500); // dry run ничего не изменил
  });
});

describe('runImport: apply', () => {
  it('создаёт товары, справочники и применимость', async () => {
    await db.query("INSERT INTO users (id, username, password_hash, role) VALUES (1, 'admin', 'x', 'admin')");
    const report = await runImport(db, makeXlsx(demoRows()), {
      mode: 'apply',
      fileName: 'demo.xlsx',
      storedFile: 'stored.xlsx',
      user: { id: 1, username: 'admin' },
    });
    expect(report.status).toBe('completed');
    expect(report.totals).toMatchObject({ created: 7, updated: 0, errors: 0, conflicts: 0 });

    expect(await count('products')).toBe(7);
    expect(await count('brands')).toBe(4); // TRW, Sangsin, MANN, Denso
    expect(await count('categories')).toBe(4); // Тормозная система, 2 подкатегории? см. ниже
    expect(await count('cars_makes')).toBe(3); // Toyota, Kia, Lexus
    expect(await count('cars_models')).toBe(3); // Camry, Rio, ES
    // Camry: 2018-2022 2.5 AT, 2018-2022 3.5 AT, 2015-2017 2.0 AT = 3; Rio: 1.6 AT, 1.6 MT = 2; ES: 1 = 1 → 6
    expect(await count('cars_mods')).toBe(6);

    // Категория «Тормозная система» → подкатегории «Колодки»
    const cats = await db.query<{ id: number; name: string; parent_id: number | null }>('SELECT id, name, parent_id FROM categories ORDER BY name');
    expect(cats.rows.map((c) => c.name).sort()).toEqual(['Зажигание', 'Колодки', 'Тормозная система', 'Фильтры'].sort());
    const pad = cats.rows.find((c) => c.name === 'Колодки')!;
    const parent = cats.rows.find((c) => c.id === pad.parent_id)!;
    expect(parent.name).toBe('Тормозная система');

    // Применимость TCM-04465: 2 модификации + 1 VIN-префикс
    const app = await db.query(
      `SELECT a.car_mod_id AS "carModId", a.vin_prefix AS "vinPrefix", a.priority
       FROM product_car_applicability a JOIN products p ON p.id = a.product_id
       WHERE p.article = 'TCM-04465' ORDER BY a.priority`,
    );
    expect(app.rows).toHaveLength(3);
    expect(app.rows.filter((r) => r.carModId !== null)).toHaveLength(2);
    const vin = app.rows.find((r) => r.vinPrefix)!;
    expect(vin).toMatchObject({ vinPrefix: 'JTNBE46K', carModId: null, priority: 10 });

    // Типовые фотографии видов запчастей проставляются автоматически
    const imgRows = await db.query("SELECT article, image_url FROM products WHERE article IN ('TCM-04465','UNI-FILTER-1') ORDER BY article");
    expect(Object.fromEntries(imgRows.rows.map((r) => [r.article, r.image_url]))).toEqual({
      'TCM-04465': '/images/parts/brake-pads.jpg',
      'UNI-FILTER-1': '/images/parts/oil-filter.jpg',
    });

    // Товар без применимости
    const noApp = await db.query(
      `SELECT COUNT(*)::int AS c FROM product_car_applicability a JOIN products p ON p.id = a.product_id WHERE p.article = 'UNI-FILTER-1'`,
    );
    expect(noApp.rows[0].c).toBe(0);

    // Диапазон VIN сохранён
    const range = (await db.query("SELECT vin_prefix, vin_prefix_to FROM product_car_applicability WHERE vin_prefix = 'JTNB11HK'")).rows[0];
    expect(range).toEqual({ vin_prefix: 'JTNB11HK', vin_prefix_to: 'JTNB11HZ' });

    // Журнал
    const log = (await db.query('SELECT username, file_name, stored_file, mode, status, created_count FROM import_logs')).rows[0];
    expect(log).toMatchObject({ username: 'admin', file_name: 'demo.xlsx', stored_file: 'stored.xlsx', mode: 'apply', status: 'completed', created_count: 7 });
  });

  it('повторный импорт обновляет товары, а не дублирует, и заменяет применимость', async () => {
    await runImport(db, makeXlsx(demoRows()), { mode: 'apply', fileName: 'demo.xlsx' });

    const rows = demoRows();
    // TCM-04465: новая цена/остаток и только одна модификация (без VIN)
    const r1 = rows[1] as unknown[];
    r1[3] = 5000;
    r1[4] = 3;
    r1[10] = 'Toyota:Camry:2018-2022:2.5:AT';
    r1[11] = '';
    const report = await runImport(db, makeXlsx(rows), { mode: 'apply', fileName: 'demo-v2.xlsx' });
    expect(report.totals).toMatchObject({ created: 0, updated: 7 });

    expect(await count('products')).toBe(7);
    const p = (await db.query("SELECT price::float8 AS price, stock FROM products WHERE article = 'TCM-04465'")).rows[0];
    expect(p).toEqual({ price: 5000, stock: 3 });
    const app = await db.query(
      `SELECT COUNT(*)::int AS c FROM product_car_applicability a JOIN products p ON p.id = a.product_id WHERE p.article = 'TCM-04465'`,
    );
    expect(app.rows[0].c).toBe(1);
  });

  it('не затирает описание/OEM, если этих колонок нет в файле', async () => {
    await runImport(db, makeXlsx(demoRows()), { mode: 'apply', fileName: 'demo.xlsx' });
    const buf = makeXlsx([
      BASE_HEADER,
      ['TCM-04465', 'Колодки (новое имя)', 'TRW', 4600, 10, 'Тормозная система/Колодки'],
    ]);
    const report = await runImport(db, buf, { mode: 'apply', fileName: 'short.xlsx' });
    expect(report.status).toBe('completed');
    const p = (await db.query("SELECT name, description, oem_number, price::float8 AS price FROM products WHERE article = 'TCM-04465'")).rows[0];
    expect(p).toEqual({ name: 'Колодки (новое имя)', description: 'Передние тормозные колодки', oem_number: '04465-33470', price: 4600 });
    // колонок применимости в файле нет → применимость сохранилась
    const app = await db.query(
      `SELECT COUNT(*)::int AS c FROM product_car_applicability a JOIN products p ON p.id = a.product_id WHERE p.article = 'TCM-04465'`,
    );
    expect(app.rows[0].c).toBe(3);
  });

  it('apply с ошибками в строках откатывается целиком (если не разрешён частичный импорт)', async () => {
    const buf = makeXlsx([
      BASE_HEADER,
      ['GOOD-1', 'Хороший', 'TRW', 100, 1, 'Кат'],
      ['BAD-1', 'Плохой', 'TRW', -10, 1, 'Кат'],
    ]);
    const report = await runImport(db, buf, { mode: 'apply', fileName: 'bad.xlsx' });
    expect(report.status).toBe('rolled_back');
    expect(report.totals).toMatchObject({ created: 0, updated: 0, valid: 1, invalid: 1, errors: 1 });
    expect(report.errors[0]).toMatchObject({ row: 3, field: 'price' });
    expect(await count('products')).toBe(0);
    expect(await count('brands')).toBe(0);
    const log = (await db.query('SELECT status, created_count FROM import_logs ORDER BY id DESC LIMIT 1')).rows[0];
    expect(log).toEqual({ status: 'rolled_back', created_count: 0 });
  });

  it('allowPartial импортирует только корректные строки', async () => {
    const buf = makeXlsx([
      BASE_HEADER,
      ['GOOD-1', 'Хороший', 'TRW', 100, 1, 'Кат'],
      ['BAD-1', 'Плохой', 'TRW', -10, 1, 'Кат'],
    ]);
    const report = await runImport(db, buf, { mode: 'apply', fileName: 'bad.xlsx', allowPartial: true });
    expect(report.status).toBe('completed');
    expect(report.totals).toMatchObject({ created: 1, updated: 0, valid: 1, invalid: 1, errors: 1 });
    expect(report.message).toContain('частично');
    expect(await count('products')).toBe(1);
  });

  it('критическая ошибка в БД откатывает всю транзакцию', async () => {
    await db.exec(`
      CREATE OR REPLACE FUNCTION fail_on_boom() RETURNS trigger AS $$
      BEGIN
        IF NEW.article = 'BOOM-2' THEN RAISE EXCEPTION 'искусственная ошибка'; END IF;
        RETURN NEW;
      END; $$ LANGUAGE plpgsql;
      CREATE TRIGGER trg_fail_boom BEFORE INSERT ON products FOR EACH ROW EXECUTE FUNCTION fail_on_boom();
    `);
    const buf = makeXlsx([
      BASE_HEADER,
      ['GOOD-1', 'Хороший', 'TRW', 100, 1, 'Кат'],
      ['BOOM-2', 'Ломает транзакцию', 'TRW', 100, 1, 'Кат'],
    ]);
    const report = await runImport(db, buf, { mode: 'apply', fileName: 'boom.xlsx' });
    expect(report.status).toBe('failed');
    expect(report.totals).toMatchObject({ created: 0, updated: 0 });
    expect(report.errors.some((e) => e.code === 'TRANSACTION_FAILED')).toBe(true);
    expect(await count('products')).toBe(0);
    expect(await count('brands')).toBe(0);
    expect(await count('cars_makes')).toBe(0);
    const log = (await db.query('SELECT status FROM import_logs ORDER BY id DESC LIMIT 1')).rows[0];
    expect(log.status).toBe('failed');
  });

  it('обрабатывает большой файл (1200 строк) батчами', async () => {
    const rows: unknown[][] = [FULL_HEADER];
    const makes = ['Toyota', 'Kia', 'Hyundai'];
    for (let i = 0; i < 1200; i++) {
      const make = makes[i % makes.length];
      rows.push([
        `ART-${String(i).padStart(5, '0')}`,
        `Товар №${i}`,
        i % 2 ? 'TRW' : 'MANN',
        100 + (i % 50),
        i % 7,
        i % 3 ? 'Фильтры' : 'Тормозная система/Колодки',
        '',
        `OEM-${i}`,
        make,
        'ModelA',
        `${make}:ModelA:2015-${2020 + (i % 4)}:2.${i % 5}:${i % 2 ? 'AT' : 'MT'}`,
        i % 10 === 0 ? 'JTNBE46K' : '',
      ]);
    }
    const t0 = Date.now();
    const report = await runImport(db, makeXlsx(rows), { mode: 'apply', fileName: 'big.xlsx' });
    const elapsed = Date.now() - t0;
    expect(report.status).toBe('completed');
    expect(report.totals).toMatchObject({ rows: 1200, valid: 1200, created: 1200, errors: 0 });
    expect(await count('products')).toBe(1200);
    const appCount = await count('product_car_applicability');
    expect(appCount).toBe(1200 + 120); // по одной модификации + VIN у каждой 10-й
    // 10 000 строк с такой скоростью укладываются с большим запасом в лимит 2–3 минуты
    expect(elapsed).toBeLessThan(60000);

    const dry = await runImport(db, makeXlsx(rows), { mode: 'dry_run', fileName: 'big.xlsx' });
    expect(dry.totals).toMatchObject({ created: 0, updated: 1200 });
  });
});

describe('runImport: изображения групп товаров', () => {
  it('применяет изображение группы по иерархии и не затирает собственную ссылку из файла', async () => {
    const groupImg = '/uploads/groups/cat-test.png';
    await runImport(db, makeXlsx([BASE_HEADER, ['BASE-1', 'Колодки тормозные', 'TRW', 100, 1, 'Тормозная система/Колодки']]), { mode: 'apply', fileName: 'base.xlsx' });
    // изображение загружено для родительской группы «Тормозная система»
    await db.query("UPDATE categories SET image_url = $1 WHERE name = 'Тормозная система'", [groupImg]);

    const report = await runImport(db, makeXlsx([
      [...BASE_HEADER, 'image_url'],
      ['GRP-1', 'Колодки тормозные передние', 'TRW', 100, 1, 'Тормозная система/Колодки', ''],
      ['OWN-1', 'Колодки тормозные задние', 'TRW', 100, 1, 'Тормозная система/Колодки', 'https://cdn.example.com/own.jpg'],
      ['OTHER-1', 'Фильтр масляный', 'MANN', 50, 1, 'Фильтры', ''],
    ]), { mode: 'apply', fileName: 'group.xlsx' });
    expect(report.status).toBe('completed');
    const r1 = await db.query("SELECT article, image_url FROM products WHERE article IN ('GRP-1','OWN-1','OTHER-1') ORDER BY article");
    expect(Object.fromEntries(r1.rows.map((r) => [r.article, r.image_url]))).toEqual({
      'GRP-1': groupImg,
      'OWN-1': 'https://cdn.example.com/own.jpg',
      'OTHER-1': '/images/parts/oil-filter.jpg',
    });

    // файл без колонки image_url: новая позиция тоже получает изображение родительской группы
    const report2 = await runImport(db, makeXlsx([BASE_HEADER, ['GRP-2', 'Колодки тормозные', 'TRW', 100, 1, 'Тормозная система/Колодки']]), { mode: 'apply', fileName: 'group2.xlsx' });
    expect(report2.status).toBe('completed');
    const p2 = (await db.query("SELECT image_url FROM products WHERE article = 'GRP-2'")).rows[0];
    expect(p2.image_url).toBe(groupImg);
  });
});

describe('runImport: коды кузова (car_codes)', () => {
  it('ошибки в колонке car_codes привязываются к строке', () => {
    const buf = makeXlsx([
      [...BASE_HEADER, 'car_codes'],
      ['OK-1', 'Товар', 'TRW', 100, 1, 'Кат', 'NZE141-6012345, DBA-ZRE172'],
      ['BAD-1', 'Товар', 'TRW', 100, 1, 'Кат', '123456'],
      ['BAD-2', 'Товар', 'TRW', 100, 1, 'Кат', 'ДЕ3FS-12345'],
      ['BAD-3', 'Товар', 'TRW', 100, 1, 'Кат', 'JZA80--B'],
    ]);
    const r = parseWorkbook(buf);
    expect(r.rows.map((x) => x.article)).toEqual(['OK-1']);
    expect(r.rows[0].chassisCodes).toEqual(['NZE141', 'ZRE172']);
    expect(r.errors).toHaveLength(3);
    expect(r.errors.map((e) => e.row)).toEqual([3, 4, 5]);
    expect(r.errors.every((e) => e.field === 'car_codes' && e.code === 'APPLICABILITY')).toBe(true);
  });
});

describe('runImport: OEM-номер из артикула', () => {
  it('заполняет oem_number из артикула «НОМЕР (БРЕНД)», если колонка oem_number не задана или пустая', async () => {
    // без колонки oem_number
    const r1 = parseWorkbook(makeXlsx([
      BASE_HEADER,
      ['LB82-34-156B (KISHI)', 'Втулка стабилизатора', 'KISHIMOTO', 145, 8, 'Втулки'],
      ['341375 (R) (AS)', 'Втулка (внутренний код)', 'AS', 100, 1, 'Втулки'],
    ]));
    expect(r1.rows.find((r) => r.article === 'LB82-34-156B (KISHI)')!.oemNumber).toBe('LB82-34-156B');
    expect(r1.rows.find((r) => r.article === '341375 (R) (AS)')!.oemNumber).toBeNull();

    // колонка есть: явное значение приоритетнее, пустая ячейка — извлечение из артикула
    const r2 = parseWorkbook(makeXlsx([
      [...BASE_HEADER, 'oem_number'],
      ['12371-74341 (RBI)/12371-74470', 'Подушка двигателя', 'RBI', 500, 2, 'Втулки', ''],
      ['T09RV1EMZ (RBI)', 'Картридж', 'FEBEST', 280, 2, 'Втулки', '99999-00000'],
    ]));
    expect(r2.rows.find((r) => r.article === '12371-74341 (RBI)/12371-74470')!.oemNumber).toBe('12371-74341');
    expect(r2.rows.find((r) => r.article === 'T09RV1EMZ (RBI)')!.oemNumber).toBe('99999-00000');

    // apply: значение сохраняется в БД, а повторный импорт без колонки oem_number его не затирает
    const report = await runImport(db, makeXlsx([
      BASE_HEADER,
      ['LB82-34-156B (KISHI)', 'Втулка стабилизатора', 'KISHIMOTO', 145, 8, 'Втулки'],
    ]), { mode: 'apply', fileName: 'oem.xlsx' });
    expect(report.status).toBe('completed');
    const row = (await db.query("SELECT oem_number FROM products WHERE article = 'LB82-34-156B (KISHI)'")).rows[0];
    expect(row.oem_number).toBe('LB82-34-156B');
    expect((await db.query("SELECT COUNT(*)::int AS c FROM products WHERE oem_number = 'LB82-34-156B'")).rows[0].c).toBe(1);
  });
});
