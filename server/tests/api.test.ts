import bcrypt from 'bcryptjs';
import fs from 'node:fs';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Express } from 'express';
import type { Db } from '../src/db.js';
import { BASE_HEADER, demoRows, makeXlsx } from './helpers.js';

let app: Express;
let db: Db;
let adminToken = '';
let managerToken = '';

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

async function upload(
  token: string | null,
  buffer: Buffer,
  opts: { filename?: string; mode?: string; allowPartial?: string; contentType?: string } = {},
) {
  const req = request(app).post('/api/admin/import');
  if (token) req.set('Authorization', `Bearer ${token}`);
  req.field('mode', opts.mode ?? 'dry_run');
  if (opts.allowPartial) req.field('allowPartial', opts.allowPartial);
  return req.attach('file', buffer, {
    filename: opts.filename ?? 'demo.xlsx',
    contentType: opts.contentType ?? XLSX_MIME,
  });
}

beforeAll(async () => {
  const { createDb, migrate } = await import('../src/db.js');
  const { seed } = await import('../src/seed.js');
  const { createApp } = await import('../src/app.js');
  db = await createDb({ memory: true });
  await migrate(db);
  await seed(db);
  await db.query("INSERT INTO users (username, password_hash, role) VALUES ('manager', $1, 'manager')", [
    await bcrypt.hash('manager123', 4),
  ]);
  app = createApp(db);

  const admin = await request(app).post('/api/auth/login').send({ username: 'admin', password: 'admin123' });
  adminToken = admin.body.token;
  const manager = await request(app).post('/api/auth/login').send({ username: 'manager', password: 'manager123' });
  managerToken = manager.body.token;
});

afterAll(async () => {
  await db.close();
  fs.rmSync(path.dirname(process.env.UPLOAD_DIR!), { recursive: true, force: true });
});

describe('декодирование имени загружаемого файла', () => {
  it('корректно восстанавливает UTF-8 и Windows-1251 имена, не портит ASCII', async () => {
    const { decodeOriginalName } = await import('../src/routes/admin/import.js');
    const utf8AsLatin1 = Buffer.from('Прайс декабрь.xlsx', 'utf8').toString('latin1');
    expect(decodeOriginalName(utf8AsLatin1)).toBe('Прайс декабрь.xlsx');
    const cp1251AsLatin1 = Buffer.from([0xce, 0xf1, 0xf2, 0xe0, 0xf2, 0xee, 0xea, 0x5f, 0x56, 0x32, 0x2e, 0x78, 0x6c, 0x73]).toString('latin1');
    expect(decodeOriginalName(cp1251AsLatin1)).toBe('Остаток_V2.xls');
    expect(decodeOriginalName('price-list.xlsx')).toBe('price-list.xlsx');
    expect(decodeOriginalName('../../evil\\name.xlsx')).toBe('.._.._evil_name.xlsx');
  });
});

describe('авторизация', () => {
  it('health-check', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: true, db: 'pglite' });
  });

  it('вход администратора и получение профиля', async () => {
    const bad = await request(app).post('/api/auth/login').send({ username: 'admin', password: 'wrong' });
    expect(bad.status).toBe(401);

    const ok = await request(app).post('/api/auth/login').send({ username: 'ADMIN', password: 'admin123' });
    expect(ok.status).toBe(200);
    expect(ok.body.user).toMatchObject({ username: 'admin', role: 'admin' });
    expect(ok.body.token).toBeTruthy();

    const me = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${ok.body.token}`);
    expect(me.status).toBe(200);
    expect(me.body.user.username).toBe('admin');

    expect((await request(app).get('/api/auth/me')).status).toBe(401);
    expect((await request(app).get('/api/auth/me').set('Authorization', 'Bearer garbage')).status).toBe(401);
  });
});

describe('импорт Excel через API', () => {
  it('загрузка без авторизации и менеджером запрещена', async () => {
    const buf = makeXlsx(demoRows());
    expect((await upload(null, buf)).status).toBe(401);
    expect((await upload(managerToken, buf)).status).toBe(403);
  });

  it('отклоняет не-Excel файлы: расширение, сигнатуру, пустой запрос', async () => {
    expect((await upload(adminToken, Buffer.from('plain text'), { filename: 'notes.txt', contentType: 'text/plain' })).status).toBe(400);
    const fake = await upload(adminToken, Buffer.from('это не excel, а текст'), { filename: 'fake.xlsx' });
    expect(fake.status).toBe(400);
    expect(fake.body.error).toContain('Excel');

    const noFile = await request(app).post('/api/admin/import').set('Authorization', `Bearer ${adminToken}`).field('mode', 'dry_run');
    expect(noFile.status).toBe(400);

    const badMode = await upload(adminToken, makeXlsx(demoRows()), { mode: 'drop_table' });
    expect(badMode.status).toBe(400);
  });

  it('dry run возвращает отчёт и не создаёт товары', async () => {
    const res = await upload(adminToken, makeXlsx(demoRows()), { mode: 'dry_run', filename: 'Прайс декабрь.xlsx' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      status: 'completed',
      planned: true,
      fileName: 'Прайс декабрь.xlsx',
      totals: { rows: 7, valid: 7, invalid: 0, created: 7, updated: 0, errors: 0, conflicts: 0 },
    });
    expect(res.body.id).toBeGreaterThan(0);
    expect((await request(app).get('/api/products')).body.total).toBe(0);

    // Файл сохранён в защищённой папке
    const files = fs.readdirSync(process.env.UPLOAD_DIR!);
    expect(files.length).toBe(1);
  });

  it('apply с ошибками откатывается, с allowPartial — импортирует корректные строки', async () => {
    const badRows = [
      BASE_HEADER,
      ['GOOD-1', 'Хороший товар', 'TRW', 100, 1, 'Кат'],
      ['BAD-1', 'Плохой товар', 'TRW', 'abc', 1, 'Кат'],
    ];
    const rolled = await upload(adminToken, makeXlsx(badRows), { mode: 'apply' });
    expect(rolled.status).toBe(200);
    expect(rolled.body.status).toBe('rolled_back');
    expect(rolled.body.errors[0]).toMatchObject({ row: 3, field: 'price' });
    expect((await request(app).get('/api/products')).body.total).toBe(0);

    const partial = await upload(adminToken, makeXlsx(badRows), { mode: 'apply', allowPartial: 'true' });
    expect(partial.status).toBe(200);
    expect(partial.body.status).toBe('completed');
    expect(partial.body.totals).toMatchObject({ created: 1, invalid: 1, errors: 1 });
    // удалим товар, чтобы следующие тесты работали с чистым демо-каталогом
    const prod = (await request(app).get('/api/products?q=GOOD-1')).body.items[0];
    expect((await request(app).delete(`/api/admin/products/${prod.id}`).set('Authorization', `Bearer ${adminToken}`)).status).toBe(204);
    expect((await request(app).get('/api/products')).body.total).toBe(0);
  });

  it('apply создаёт каталог, журнал и позволяет скачать отчёт', async () => {
    const res = await upload(adminToken, makeXlsx(demoRows()), { mode: 'apply', filename: 'demo.xlsx' });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('completed');
    expect(res.body.totals).toMatchObject({ created: 7, updated: 0 });
    const reportId = res.body.id;

    const logs = await request(app).get('/api/admin/import/logs').set('Authorization', `Bearer ${adminToken}`);
    expect(logs.status).toBe(200);
    expect(logs.body.items[0]).toMatchObject({ id: reportId, username: 'admin', mode: 'apply', status: 'completed', createdCount: 7 });

    // Менеджеру журнал доступен
    const logsManager = await request(app).get('/api/admin/import/logs').set('Authorization', `Bearer ${managerToken}`);
    expect(logsManager.status).toBe(200);

    const log = await request(app).get(`/api/admin/import/logs/${reportId}`).set('Authorization', `Bearer ${managerToken}`);
    expect(log.status).toBe(200);
    expect(log.body.report.totals.created).toBe(7);

    const csv = await request(app).get(`/api/admin/import/logs/${reportId}/report?format=csv`).set('Authorization', `Bearer ${adminToken}`);
    expect(csv.status).toBe(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.headers['content-disposition']).toContain('attachment');
    expect(csv.text).toContain('Сводка');
    expect(csv.text).toContain('Создано позиций');
    expect(csv.text).toContain('7');

    const xlsx = await request(app)
      .get(`/api/admin/import/logs/${reportId}/report?format=xlsx`)
      .set('Authorization', `Bearer ${adminToken}`)
      .buffer(true)
      .parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(xlsx.status).toBe(200);
    expect(xlsx.headers['content-type']).toContain('spreadsheetml');
    expect((xlsx.body as Buffer).subarray(0, 2).toString()).toBe('PK');

    // Отчёт с ошибками содержит номера строк
    const logsAll = await request(app).get('/api/admin/import/logs?limit=50').set('Authorization', `Bearer ${adminToken}`);
    const partialLog = logsAll.body.items.find((l: any) => l.status === 'completed' && l.errorCount === 1);
    expect(partialLog).toBeTruthy();
    const partialCsv = await request(app).get(`/api/admin/import/logs/${partialLog.id}/report?format=csv`).set('Authorization', `Bearer ${adminToken}`);
    expect(partialCsv.text).toContain('Ошибка');
    expect(partialCsv.text).toMatch(/Ошибка;3;price;INVALID/);
  });
});

describe('каталог и подбор', () => {
  it('список товаров: поиск, фильтры, сортировка, пагинация', async () => {
    const all = await request(app).get('/api/products');
    expect(all.status).toBe(200);
    expect(all.body.total).toBe(7);
    expect(all.body.items[0]).toHaveProperty('brandName');
    expect(all.body.items[0]).toHaveProperty('categoryName');

    const byArticle = await request(app).get('/api/products?q=tcm-04466');
    expect(byArticle.body.items.map((p: any) => p.article)).toEqual(['TCM-04466']);

    const byName = await request(app).get('/api/products?q=' + encodeURIComponent('колодки тормозные передние'));
    expect(byName.body.total).toBe(3);

    const byOem = await request(app).get('/api/products?q=58302-1RA00');
    expect(byOem.body.items.map((p: any) => p.article)).toEqual(['KIA-58302']);

    const inStock = await request(app).get('/api/products?inStock=1');
    expect(inStock.body.items.every((p: any) => p.stock > 0)).toBe(true);
    expect(inStock.body.items.map((p: any) => p.article)).not.toContain('TCM-04460');

    const price = await request(app).get('/api/products?priceMin=1000&priceMax=4000&sort=price_asc');
    expect(price.body.items.map((p: any) => p.price)).toEqual([1200, 2200, 3100, 3900.5]);

    const brands = await request(app).get('/api/brands');
    const trw = brands.body.items.find((b: any) => b.name === 'TRW');
    const byBrand = await request(app).get(`/api/products?brandId=${trw.id}&limit=2&page=1`);
    expect(byBrand.body.total).toBe(4);
    expect(byBrand.body.items).toHaveLength(2);
    expect(byBrand.body.pages).toBe(2);

    const page2 = await request(app).get(`/api/products?brandId=${trw.id}&limit=2&page=2`);
    expect(page2.body.items).toHaveLength(2);
    expect(page2.body.items[0].id).not.toBe(byBrand.body.items[0].id);

    // Фильтр по родительской категории захватывает подкатегории
    const cats = await request(app).get('/api/categories');
    const brakes = cats.body.items.find((c: any) => c.name === 'Тормозная система');
    expect(brakes.children.map((c: any) => c.name)).toContain('Колодки');
    const byCat = await request(app).get(`/api/products?categoryId=${brakes.id}`);
    expect(byCat.body.total).toBe(5);
    // В дереве категорий есть счётчик товаров с учётом подкатегорий
    expect(brakes.productCount).toBe(5);
    expect(cats.body.items.find((c: any) => c.name === 'Фильтры').productCount).toBe(1);
  });

  it('карточка товара содержит применимость (модификации и VIN-диапазоны)', async () => {
    const list = await request(app).get('/api/products?q=TCM-04465');
    const res = await request(app).get(`/api/products/${list.body.items[0].id}`);
    expect(res.status).toBe(200);
    expect(res.body.applicability.mods).toHaveLength(2);
    expect(res.body.applicability.mods[0]).toMatchObject({ makeName: 'Toyota', modelName: 'Camry', yearFrom: 2018, yearTo: 2022 });
    expect(res.body.applicability.vinRanges).toEqual([{ id: expect.any(Number), prefix: 'JTNBE46K', prefixTo: null, priority: 10 }]);
    // При импорте без колонки image_url подставлена типовая фотография вида запчасти
    expect(res.body.imageUrl).toBe('/images/parts/brake-pads.jpg');
    expect((await request(app).get('/api/products/99999')).status).toBe(404);
  });

  it('каскадный справочник: марка → модель → модификация → товары', async () => {
    const makes = await request(app).get('/api/catalog/makes');
    const makeNames = makes.body.items.map((m: any) => m.name);
    expect(makeNames).toEqual(expect.arrayContaining(['Kia', 'Lexus', 'Toyota']));

    const toyota = makes.body.items.find((m: any) => m.name === 'Toyota');
    const models = await request(app).get(`/api/catalog/makes/${toyota.id}/models`);
    expect(models.body.items.map((m: any) => m.name)).toEqual(['Camry']);

    const camry = models.body.items[0];
    const mods = await request(app).get(`/api/catalog/models/${camry.id}/mods`);
    expect(mods.body.items).toHaveLength(3);

    const mod2020 = mods.body.items.find((m: any) => m.yearFrom === 2018 && m.engine === '2.5');
    const products = await request(app).get(`/api/selection/mods/${mod2020.id}/products`);
    expect(products.status).toBe(200);
    expect(products.body.mod.id).toBe(mod2020.id);
    expect(products.body.items.map((p: any) => p.article).sort()).toEqual(['TCM-04465', 'TCM-04466', 'TOY-RANGE']);

    const filtered = await request(app).get(`/api/selection/mods/${mod2020.id}/products?inStock=1&sort=price_desc`);
    expect(filtered.body.items.every((p: any) => p.stock > 0)).toBe(true);
    expect(filtered.body.items[0].price).toBeGreaterThanOrEqual(filtered.body.items[1].price);

    expect((await request(app).get('/api/selection/mods/99999/products')).status).toBe(404);
  });

  it('подбор по VIN через API', async () => {
    // TCM-04465: префикс JTNBE46K + Camry 2018-2022 2.5 AT → модификация определяется однозначно
    // TCM-04465: префикс JTNBE46K, но товар привязан к двум модификациям (2.5 AT и 3.5 AT) → нужен ручной выбор
    const res = await request(app).post('/api/selection/vin').send({ vin: 'JTNBE46K9K3123456' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'ambiguous', resolvedBy: null, year: 2019 });
    expect(res.body.make.name).toBe('Toyota');
    expect(res.body.resolvedMod).toBeNull();
    expect(res.body.candidates).toHaveLength(2);
    // Товар с точным VIN-префиксом возвращается сразу
    expect(res.body.products.map((p: any) => p.article)).toEqual(['TCM-04465']);
    const byVin = res.body.products[0];
    expect(byVin.match).toMatchObject({ source: 'vin', vinPrefix: 'JTNBE46K', matchedPrefix: 'JTNBE46K' });

    // Ручной выбор модификации 2.5 AT
    const mod25 = res.body.candidates.find((c: any) => c.engine === '2.5');
    const manual = await request(app).post('/api/selection/vin').send({ vin: 'JTNBE46K9K3123456', modId: mod25.id });
    expect(manual.status).toBe(200);
    expect(manual.body).toMatchObject({ status: 'resolved', resolvedBy: 'manual' });
    expect(manual.body.resolvedMod).toMatchObject({ modelName: 'Camry', yearFrom: 2018, yearTo: 2022, engine: '2.5' });
    expect(manual.body.products.map((p: any) => p.article).sort()).toEqual(['TCM-04465', 'TCM-04466', 'TOY-RANGE']);
    expect(manual.body.products.find((p: any) => p.article === 'TCM-04465').match).toMatchObject({ source: 'vin', alsoByModification: true });
    expect(manual.body.products.find((p: any) => p.article === 'TCM-04466').match.source).toBe('modification');

    // Диапазон VIN: TOY-RANGE (JTNB11HK..JTNB11HZ) привязан к Camry 2018-2022 2.5 AT → модификация определяется по товару
    const range = await request(app).post('/api/selection/vin').send({ vin: 'JTNB11HK5L1234567' });
    expect(range.status).toBe(200);
    expect(range.body).toMatchObject({ status: 'resolved', resolvedBy: 'vin_prefix', year: 2020 });
    expect(range.body.products.map((p: any) => p.article).sort()).toEqual(['TCM-04465', 'TCM-04466', 'TOY-RANGE']);
    const rangeProduct = range.body.products.find((p: any) => p.article === 'TOY-RANGE');
    expect(rangeProduct.match).toMatchObject({ source: 'vin', vinPrefix: 'JTNB11HK', vinPrefixTo: 'JTNB11HZ' });

    // Нераспознанный WMI
    const unknown = await request(app).post('/api/selection/vin').send({ vin: 'X99ABCDE9K1234567' });
    expect(unknown.body).toMatchObject({ status: 'unrecognized', products: [] });

    // Некорректный VIN
    const invalid = await request(app).post('/api/selection/vin').send({ vin: 'JTNBE46K9K312345O' });
    expect(invalid.status).toBe(400);
    expect(invalid.body.error).toContain('I, O, Q');
    expect(invalid.body.code).toBe('INVALID_VIN');
  });
});

describe('оформление заказа', () => {
  let productId = 0;
  let initialStock = 0;

  it('создаёт заказ, уменьшает остаток и доступен в админке', async () => {
    const list = await request(app).get('/api/products?q=KIA-58302');
    productId = list.body.items[0].id;
    initialStock = list.body.items[0].stock;
    const countBefore = (
      await request(app).get('/api/admin/orders/new-count').set('Authorization', `Bearer ${managerToken}`)
    ).body.count;

    const res = await request(app).post('/api/orders').send({
      customerName: 'Иван Петров',
      phone: '+7 (999) 123-45-67',
      email: 'ivan@example.com',
      comment: 'Позвонить заранее',
      items: [{ productId, quantity: 2 }, { productId, quantity: 1 }],
    });
    expect(res.status).toBe(201);
    expect(res.body.number).toMatch(/^ORD-\d{6}$/);
    expect(res.body.total).toBeCloseTo(2200 * 3, 2);
    expect(res.body.items).toHaveLength(1);
    expect(res.body.items[0]).toMatchObject({ productId, quantity: 3, price: 2200, lineTotal: 6600 });

    const after = await request(app).get(`/api/products/${productId}`);
    expect(after.body.stock).toBe(initialStock - 3);

    const orders = await request(app).get('/api/admin/orders').set('Authorization', `Bearer ${managerToken}`);
    expect(orders.status).toBe(200);
    expect(orders.body.items[0]).toMatchObject({ number: res.body.number, customerName: 'Иван Петров', total: 6600, status: 'new' });
    expect(orders.body.items[0].items).toHaveLength(1);
    expect((await request(app).get('/api/admin/orders')).status).toBe(401);

    // колокольчик: счётчик новых заказов
    const countAfter = await request(app).get('/api/admin/orders/new-count').set('Authorization', `Bearer ${managerToken}`);
    expect(countAfter.body.count).toBe(countBefore + 1);
    expect((await request(app).get('/api/admin/orders/new-count')).status).toBe(401);

    // статусы: new → assembled («Заказ собран») → issued («Заказ выдан»)
    const auth = { Authorization: `Bearer ${managerToken}` };
    const issueEarly = await request(app).patch(`/api/admin/orders/${res.body.id}/status`).set(auth).send({ status: 'issued' });
    expect(issueEarly.status).toBe(409);
    expect(issueEarly.body.error).toContain('собранным');

    const assembled = await request(app)
      .patch(`/api/admin/orders/${res.body.id}/status`)
      .set(auth)
      .send({ status: 'assembled' });
    expect(assembled.status).toBe(200);
    expect(assembled.body).toEqual({ id: res.body.id, status: 'assembled' });
    expect((await request(app).get('/api/admin/orders/new-count').set(auth)).body.count).toBe(countBefore);

    const assembledAgain = await request(app)
      .patch(`/api/admin/orders/${res.body.id}/status`)
      .set(auth)
      .send({ status: 'assembled' });
    expect(assembledAgain.status).toBe(409);

    const issued = await request(app)
      .patch(`/api/admin/orders/${res.body.id}/status`)
      .set(auth)
      .send({ status: 'issued' });
    expect(issued.status).toBe(200);
    expect(issued.body).toEqual({ id: res.body.id, status: 'issued' });

    const badStatus = await request(app)
      .patch(`/api/admin/orders/${res.body.id}/status`)
      .set(auth)
      .send({ status: 'whatever' });
    expect(badStatus.status).toBe(400);
    expect((await request(app).patch('/api/admin/orders/999999/status').set(auth).send({ status: 'assembled' })).status).toBe(404);
  });

  it('отклоняет заказ при нехватке товара и при ошибках валидации (без частичного списания)', async () => {
    const tooMany = await request(app).post('/api/orders').send({
      customerName: 'Иван',
      phone: '+79991234567',
      items: [{ productId, quantity: 99 }, { productId: 1, quantity: 1 }],
    });
    expect(tooMany.status).toBe(409);
    expect(tooMany.body.error).toContain('Недостаточно');
    // остаток не изменился
    expect((await request(app).get(`/api/products/${productId}`)).body.stock).toBe(initialStock - 3);

    const badPhone = await request(app).post('/api/orders').send({ customerName: 'Иван', phone: '123', items: [{ productId, quantity: 1 }] });
    expect(badPhone.status).toBe(400);
    const empty = await request(app).post('/api/orders').send({ customerName: 'Иван', phone: '+79991234567', items: [] });
    expect(empty.status).toBe(400);
  });
});

describe('администрирование товаров и справочников', () => {
  it('CRUD товара с применимостью', async () => {
    const brands = (await request(app).get('/api/brands')).body.items;
    const cats = (await request(app).get('/api/categories')).body.items;
    const mods = (await request(app).get('/api/catalog/models/1/mods')).body.items;

    const created = await request(app)
      .post('/api/admin/products')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({
        article: 'adm-001',
        name: 'Новый товар',
        brandId: brands[0].id,
        categoryId: cats[0].id,
        price: 1234.5,
        stock: 5,
        applicability: [
          { carModId: mods[0].id, priority: 1 },
          { vinPrefix: 'jtnbe46k', priority: 10 },
          { vinPrefix: 'JTNB11HK', vinPrefixTo: 'JTNB11HZ' },
        ],
      });
    expect(created.status).toBe(201);
    expect(created.body.article).toBe('ADM-001');
    expect(created.body.price).toBe(1234.5);
    expect(created.body.applicability.mods).toHaveLength(1);
    expect(created.body.applicability.vinRanges).toHaveLength(2);

    const dup = await request(app)
      .post('/api/admin/products')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ article: 'ADM-001', name: 'Дубль', brandId: brands[0].id, categoryId: cats[0].id, price: 1, stock: 1 });
    expect(dup.status).toBe(409);

    const updated = await request(app)
      .put(`/api/admin/products/${created.body.id}`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ price: 1500, stock: 7, applicability: [{ vinPrefix: 'JTNBE46K', priority: 5 }] });
    expect(updated.status).toBe(200);
    expect(updated.body.price).toBe(1500);
    expect(updated.body.applicability.mods).toHaveLength(0);
    expect(updated.body.applicability.vinRanges).toHaveLength(1);
    expect(updated.body.applicability.vinRanges[0].priority).toBe(5);

    const badApp = await request(app)
      .put(`/api/admin/products/${created.body.id}`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ applicability: [{ vinPrefix: 'AB' }, { carModId: 99999 }] });
    expect(badApp.status).toBe(400);

    // Менеджер не может удалять товары
    expect((await request(app).delete(`/api/admin/products/${created.body.id}`).set('Authorization', `Bearer ${managerToken}`)).status).toBe(403);
    expect((await request(app).delete(`/api/admin/products/${created.body.id}`).set('Authorization', `Bearer ${adminToken}`)).status).toBe(204);
    expect((await request(app).get(`/api/products/${created.body.id}`)).status).toBe(404);
  });

  it('справочники: создание, конфликты, защита от удаления используемых записей', async () => {
    const auth = { Authorization: `Bearer ${adminToken}` };

    const brand = await request(app).post('/api/admin/brands').set(auth).send({ name: 'Bosch' });
    expect(brand.status).toBe(201);
    expect((await request(app).post('/api/admin/brands').set(auth).send({ name: 'bosch' })).status).toBe(409);
    expect((await request(app).post('/api/admin/brands').set(managerToken ? { Authorization: `Bearer ${managerToken}` } : auth).send({ name: 'X' })).status).toBe(403);

    const cat = await request(app).post('/api/admin/categories').set(auth).send({ name: 'Двигатель' });
    const sub = await request(app).post('/api/admin/categories').set(auth).send({ name: 'Ремни', parentId: cat.body.id });
    expect(sub.status).toBe(201);
    expect(sub.body.parentId).toBe(cat.body.id);

    const make = await request(app).post('/api/admin/makes').set(auth).send({ name: 'Acme Motors' });
    expect(make.status).toBe(201);
    const model = await request(app).post('/api/admin/models').set(auth).send({ makeId: make.body.id, name: 'X5' });
    expect(model.status).toBe(201);
    const mod = await request(app).post('/api/admin/mods').set(auth).send({ modelId: model.body.id, yearFrom: 2018, yearTo: 2023, engine: '3.0d', transmission: 'at' });
    expect(mod.status).toBe(201);
    expect(mod.body).toMatchObject({ makeName: 'Acme Motors', modelName: 'X5', yearFrom: 2018, yearTo: 2023, engine: '3.0d', transmission: 'AT' });
    expect((await request(app).post('/api/admin/mods').set(auth).send({ modelId: model.body.id, yearFrom: 2018, yearTo: 2023, engine: '3.0d', transmission: 'AT' })).status).toBe(409);
    expect((await request(app).post('/api/admin/mods').set(auth).send({ modelId: model.body.id, yearFrom: 2025, yearTo: 2020 })).status).toBe(400);

    // Удаление неиспользуемых записей
    expect((await request(app).delete(`/api/admin/mods/${mod.body.id}`).set(auth)).status).toBe(204);
    expect((await request(app).delete(`/api/admin/models/${model.body.id}`).set(auth)).status).toBe(204);
    expect((await request(app).delete(`/api/admin/makes/${make.body.id}`).set(auth)).status).toBe(204);
    expect((await request(app).delete(`/api/admin/brands/${brand.body.id}`).set(auth)).status).toBe(204);

    // TRW используется в товарах — удалить нельзя
    const trw = (await request(app).get('/api/brands')).body.items.find((b: any) => b.name === 'TRW');
    const del = await request(app).delete(`/api/admin/brands/${trw.id}`).set(auth);
    expect(del.status).toBe(409);
    expect(del.body.error).toContain('используется');
  });
});

describe('изображения групп товаров (категорий)', () => {
  const PNG_1x1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
  let brakesId = 0;
  let kolodkiId = 0;
  let discCatId = 0;
  let childUrl = '';
  let parentUrl = '';

  const uploadImage = (token: string | null, id: number, buf: Buffer, filename = 'group.png', contentType = 'image/png') => {
    const req = request(app).post(`/api/admin/categories/${id}/image`);
    if (token) req.set('Authorization', `Bearer ${token}`);
    return req.attach('file', buf, { filename, contentType });
  };
  const findCats = async () => {
    const items = (await request(app).get('/api/categories')).body.items;
    const brakes = items.find((c: any) => c.name === 'Тормозная система');
    return { brakes, kolodki: brakes?.children.find((c: any) => c.name === 'Колодки') };
  };
  const productByArticle = async (article: string) => {
    const items = (await request(app).get('/api/products?q=' + encodeURIComponent(article))).body.items;
    return items.find((p: any) => p.article === article);
  };

  it('права доступа и проверка формата изображения', async () => {
    const { brakes, kolodki } = await findCats();
    expect(brakes.imageUrl).toBeNull();
    expect(kolodki.imageUrl).toBeNull();
    brakesId = brakes.id;
    kolodkiId = kolodki.id;

    expect((await uploadImage(null, kolodkiId, PNG_1x1)).status).toBe(401);
    const badExt = await uploadImage(managerToken, kolodkiId, Buffer.from('text'), 'group.txt', 'text/plain');
    expect(badExt.status).toBe(400);
    const fake = await uploadImage(managerToken, kolodkiId, Buffer.from('это не картинка'), 'group.png', 'image/png');
    expect(fake.status).toBe(400);
    expect(fake.body.error).toContain('изображением');
    expect((await uploadImage(managerToken, 999999, PNG_1x1)).status).toBe(404);
  });

  it('загрузка изображения группы применяется к товарам подгруппы', async () => {
    const res = await uploadImage(managerToken, kolodkiId, PNG_1x1);
    expect(res.status).toBe(200);
    expect(res.body.imageUrl).toMatch(/^\/uploads\/groups\/cat-\d+-.+\.png$/);
    expect(res.body.updatedProducts).toBe(5);
    childUrl = res.body.imageUrl;

    const { brakes, kolodki } = await findCats();
    expect(kolodki.imageUrl).toBe(childUrl);
    expect(brakes.imageUrl).toBeNull(); // родительская группа не затронута

    expect((await productByArticle('TCM-04465')).imageUrl).toBe(childUrl);
    expect((await productByArticle('UNI-FILTER-1')).imageUrl).toBe('/images/parts/oil-filter.jpg'); // другой вид не затронут

    const file = await request(app).get(childUrl);
    expect(file.status).toBe(200);
    expect(file.headers['content-type']).toContain('image/png');
  });

  it('повторная загрузка заменяет изображение и удаляет старый файл', async () => {
    const prevUrl = childUrl;
    const res = await uploadImage(adminToken, kolodkiId, PNG_1x1, 'new.png', 'image/png');
    expect(res.status).toBe(200);
    expect(res.body.imageUrl).not.toBe(prevUrl);
    expect(res.body.updatedProducts).toBe(5);
    expect((await request(app).get(prevUrl)).status).toBe(404);
    childUrl = res.body.imageUrl;
  });

  it('изображение родительской группы применяется к товарам без своего фото и не затирает дочернюю группу', async () => {
    // создаём подгруппу «Диски» с товаром без фото (image_url = null)
    const discCat = await request(app).post('/api/admin/categories').set('Authorization', `Bearer ${adminToken}`).send({ name: 'Диски', parentId: brakesId });
    expect(discCat.status).toBe(201);
    discCatId = discCat.body.id;
    const brands = (await request(app).get('/api/brands')).body.items;
    const discProduct = await request(app).post('/api/admin/products').set('Authorization', `Bearer ${adminToken}`).send({
      article: 'TEST-DISC-1', name: 'Тормозной диск передний', brandId: brands[0].id, categoryId: discCatId, price: 100, stock: 1,
    });
    expect(discProduct.status).toBe(201);
    expect(discProduct.body.imageUrl).toBeNull();

    const res = await uploadImage(adminToken, brakesId, PNG_1x1);
    expect(res.status).toBe(200);
    expect(res.body.updatedProducts).toBe(1); // только товар подгруппы «Диски» без фото
    parentUrl = res.body.imageUrl;

    const { brakes, kolodki } = await findCats();
    expect(brakes.imageUrl).toBe(parentUrl);
    expect(kolodki.imageUrl).toBe(childUrl);
    expect((await productByArticle('TEST-DISC-1')).imageUrl).toBe(parentUrl);
    expect((await productByArticle('TCM-04465')).imageUrl).toBe(childUrl); // собственное фото подгруппы сохранено
  });

  it('удаление: дочерняя группа возвращается к изображению родителя, затем товары — к типовым фото', async () => {
    const delChild = await request(app).delete(`/api/admin/categories/${kolodkiId}/image`).set('Authorization', `Bearer ${adminToken}`);
    expect(delChild.status).toBe(200);
    expect(delChild.body.updatedProducts).toBe(5);
    expect((await request(app).get(childUrl)).status).toBe(404);
    expect((await productByArticle('TCM-04465')).imageUrl).toBe(parentUrl); // изображение родительской группы
    expect((await findCats()).kolodki.imageUrl).toBeNull();

    const delParent = await request(app).delete(`/api/admin/categories/${brakesId}/image`).set('Authorization', `Bearer ${adminToken}`);
    expect(delParent.status).toBe(200);
    expect(delParent.body.updatedProducts).toBe(6); // 5 колодок + 1 диск
    expect((await request(app).get(parentUrl)).status).toBe(404);
    expect((await productByArticle('TCM-04465')).imageUrl).toBe('/images/parts/brake-pads.jpg');
    expect((await productByArticle('TEST-DISC-1')).imageUrl).toBe('/images/parts/brake-disc.jpg');
    const { brakes } = await findCats();
    expect(brakes.imageUrl).toBeNull();

    // повторное удаление — изображения уже нет
    expect((await request(app).delete(`/api/admin/categories/${brakesId}/image`).set('Authorization', `Bearer ${adminToken}`)).status).toBe(404);
    // убираем тестовые данные
    await request(app).delete('/api/admin/products/' + (await productByArticle('TEST-DISC-1')).id).set('Authorization', `Bearer ${adminToken}`);
    await request(app).delete('/api/admin/categories/' + discCatId).set('Authorization', `Bearer ${adminToken}`);
  });
});

describe('поиск по номеру кузова и справочник кодов кузова', () => {
  let chassisId = 0;
  let frameProductId = 0;

  it('CRUD справочника кодов кузова (admin/manager)', async () => {
    expect((await request(app).get('/api/admin/chassis-codes')).status).toBe(401);
    expect((await request(app).get('/api/admin/chassis-codes?q=TST').set('Authorization', `Bearer ${managerToken}`)).status).toBe(200);

    const bad = await request(app)
      .post('/api/admin/chassis-codes')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ code: '!!', makeName: 'TestMake', modelName: 'TestModel' });
    expect(bad.status).toBe(400);

    const created = await request(app)
      .post('/api/admin/chassis-codes')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({
        code: 'tst100-123456',
        makeName: 'TestMake',
        modelName: 'TestModel',
        generation: 'First',
        yearFrom: 2019,
        yearTo: 2023,
        aliases: 'DBA-TST100',
      });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      code: 'TST100',
      makeName: 'TestMake',
      modelName: 'TestModel',
      generation: 'First',
      yearFrom: 2019,
      yearTo: 2023,
      confidence: 'manual',
      license: null,
    });
    expect(created.body.modId).toBeGreaterThan(0);
    expect(created.body.aliases).toEqual(['DBA-TST100']);
    chassisId = created.body.id;

    const dup = await request(app)
      .post('/api/admin/chassis-codes')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ code: 'TST100', makeName: 'TestMake', modelName: 'Другое имя' });
    expect(dup.status).toBe(409);

    const list = await request(app).get('/api/admin/chassis-codes?q=TST100').set('Authorization', `Bearer ${managerToken}`);
    expect(list.status).toBe(200);
    expect(list.body.items.some((c: any) => c.id === chassisId && c.code === 'TST100')).toBe(true);
  });

  it('подбор по номеру кузова возвращает товары с применимостью по коду кузова', async () => {
    const brands = (await request(app).get('/api/brands')).body.items;
    const cats = (await request(app).get('/api/categories')).body.items;
    const created = await request(app)
      .post('/api/admin/products')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        article: 'FRAME-001',
        name: 'Товар для TST100',
        brandId: brands[0].id,
        categoryId: cats[0].id,
        price: 100,
        stock: 1,
        applicability: [{ chassisCode: 'tst100-123456', priority: 15 }],
      });
    expect(created.status).toBe(201);
    frameProductId = created.body.id;
    expect(created.body.applicability.chassisCodes).toEqual([
      { id: expect.any(Number), chassisCode: 'TST100', priority: 15, source: 'manual' },
    ]);

    // Номер кузова с серийным номером
    const r1 = await request(app).post('/api/selection/vin').send({ query: 'TST100-123456' });
    expect(r1.status).toBe(200);
    expect(r1.body).toMatchObject({ kind: 'frame', status: 'resolved', code: 'TST100', serial: '123456' });
    expect(r1.body.matched).toMatchObject({ code: 'TST100', makeName: 'TestMake', modelName: 'TestModel', generation: 'First', yearFrom: 2019, yearTo: 2023 });
    const hit = r1.body.products.find((p: any) => p.article === 'FRAME-001');
    expect(hit.match).toMatchObject({ source: 'chassis', priority: 15, chassisCode: 'TST100' });
    // ссылки на внешние онлайн-каталоги для открытия каталога по номеру кузова
    expect(r1.body.catalogs?.[0]).toMatchObject({ id: 'amayama', primary: true, url: 'https://www.amayama.com/en/find?q=TST100-123456' });
    expect(r1.body.catalogs?.map((c: any) => c.id)).toEqual(['amayama', 'arimas', 'autocompas', 'partsouq', 'jpsheet']);

    // С эмиссионным префиксом, через историческое поле vin
    const r2 = await request(app).post('/api/selection/vin').send({ vin: 'DBA-TST100-123456' });
    expect(r2.status).toBe(200);
    expect(r2.body).toMatchObject({ kind: 'frame', status: 'resolved', code: 'TST100', prefix: 'DBA' });

    // Неизвестный код
    const miss = await request(app).post('/api/selection/vin').send({ query: 'QQQ000-123456' });
    expect(miss.status).toBe(200);
    expect(miss.body.status).toBe('unrecognized');
    expect(miss.body.products).toEqual([]);
    expect(miss.body.catalogs?.[0]?.url).toBe('https://www.amayama.com/en/find?q=QQQ000-123456');

    // Некорректный формат
    const bad = await request(app).post('/api/selection/vin').send({ query: 'NO-VALID-CODE-HERE-XYZ' });
    expect(bad.status).toBe(400);
    expect(bad.body.code).toBe('INVALID_VEHICLE_ID');
  });

  it('удаление кода кузова', async () => {
    const del = await request(app).delete(`/api/admin/chassis-codes/${chassisId}`).set('Authorization', `Bearer ${adminToken}`);
    expect(del.status).toBe(204);
    const after = await request(app).post('/api/selection/vin').send({ query: 'TST100-123456' });
    expect(after.status).toBe(200);
    expect(after.body.status).toBe('unrecognized');
    expect((await request(app).delete(`/api/admin/chassis-codes/${chassisId}`).set('Authorization', `Bearer ${adminToken}`)).status).toBe(404);
    expect((await request(app).delete(`/api/admin/products/${frameProductId}`).set('Authorization', `Bearer ${adminToken}`)).status).toBe(204);
  });
});
