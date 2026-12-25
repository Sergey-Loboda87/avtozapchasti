import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import type { Db } from '../src/db.js';
import { signToken } from '../src/middleware/auth.js';
import { searchProductsByOem } from '../src/services/catalog.js';
import { createCrossRef, deleteCrossRef, getCrossRefsForNumber, listCrossRefs, validateCrossRefInput } from '../src/services/crossRefs.js';
import { runImport } from '../src/services/importer.js';
import { unifiedSearch } from '../src/services/unifiedSearch.js';
import { BASE_HEADER, createTestDb, makeXlsx } from './helpers.js';

const HEADER = [...BASE_HEADER, 'oem_number'];

describe('кроссы OEM-номеров в поиске и рабочем месте менеджера', () => {
  let db: Db;

  beforeEach(async () => {
    db = await createTestDb();
    const report = await runImport(
      db,
      makeXlsx([
        HEADER,
        ['TCM-04465', 'Колодки тормозные передние', 'TRW', 4500, 12, 'Тормозная система/Колодки', '04465-33470'],
        ['NN-100', 'Свечи зажигания без OEM', 'Denso', 500, 10, 'Зажигание', ''],
        ['SAB-009', 'Сайлентблок', 'KISHIMOTO', 900, 3, 'Сайлентблоки', '51460-SDA-A01'],
      ]),
      { mode: 'apply', fileName: 'cross.xlsx' },
    );
    expect(report.status).toBe('completed');
  });

  afterEach(async () => {
    await db.close();
  });

  it('сохранённый кросс позволяет найти товар по OEM-номеру из каталога (searchProductsByOem)', async () => {
    const created = await createCrossRef(
      db,
      { oemNumber: '04465-33471', crossNumber: '04465-33470', relation: 'supersedes', note: 'замена' },
      'manager',
    );
    expect(created).toMatchObject({
      oemNumber: '04465-33471',
      oemNorm: '0446533471',
      crossNumber: '04465-33470',
      crossNorm: '0446533470',
      relation: 'supersedes',
      createdBy: 'manager',
    });

    const viaCross = await searchProductsByOem(db, '04465-33471');
    expect(viaCross.total).toBe(1);
    expect(viaCross.items[0].article).toBe('TCM-04465');
    expect(viaCross.items[0].match).toMatchObject({ source: 'oem', crossNumber: '04465-33470' });
    expect(viaCross.crossRefs.map((c) => c.id)).toEqual([created.id]);

    // обратное направление: поиск по номеру аналога видит связь, но не дублирует товар
    const direct = await searchProductsByOem(db, '04465-33470');
    expect(direct.total).toBe(1);
    expect(direct.items[0].match.crossNumber).toBeNull();
    expect(direct.crossRefs.map((c) => c.id)).toEqual([created.id]);
  });

  it('единый поиск находит товар по OEM-номеру через сохранённый кросс', async () => {
    await createCrossRef(db, { oemNumber: '04465-33471', crossNumber: '04465-33470' }, 'manager');

    const r = await unifiedSearch(db, { q: '04465-33471' });
    expect(r.kind).toBe('part');
    expect(r.total).toBe(1);
    expect(r.items[0].article).toBe('TCM-04465');
    expect(r.items[0].matchType).toBe('exact');
    expect(r.items[0].matchedNumbers).toContain('04465-33470');
  });

  it('привязка кросса к товару без OEM-номера позволяет найти его по обоим номерам', async () => {
    const product = (await db.query("SELECT id FROM products WHERE article = 'NN-100'")).rows[0];
    await createCrossRef(
      db,
      { oemNumber: '12345-67890', crossNumber: 'NN-100', productId: product.id, crossBrand: 'Denso' },
      'manager',
    );

    const byOem = await searchProductsByOem(db, '12345-67890');
    expect(byOem.items.map((p) => p.article)).toEqual(['NN-100']);
    expect(byOem.items[0].match.crossNumber).toBe('NN-100');

    const byAnalogue = await searchProductsByOem(db, 'NN-100');
    expect(byAnalogue.items.map((p) => p.article)).toEqual(['NN-100']);

    const unified = await unifiedSearch(db, { q: '12345-67890' });
    expect(unified.total).toBe(1);
    expect(unified.items[0].article).toBe('NN-100');
  });

  it('удаление кросса возвращает поиск к прежнему результату', async () => {
    const created = await createCrossRef(db, { oemNumber: '04465-33471', crossNumber: '04465-33470' }, 'manager');
    expect((await searchProductsByOem(db, '04465-33471')).total).toBe(1);

    expect(await deleteCrossRef(db, created.id)).toBe(true);
    expect((await searchProductsByOem(db, '04465-33471')).total).toBe(0);
    expect((await unifiedSearch(db, { q: '04465-33471' })).total).toBe(0);
    expect(await deleteCrossRef(db, created.id)).toBe(false);
  });

  it('валидация и дубликаты', async () => {
    expect(validateCrossRefInput({ oemNumber: '12', crossNumber: '04465-33470' }).errors.join(' ')).toContain('OEM-номер');
    expect(validateCrossRefInput({ oemNumber: '04465 33470', crossNumber: '04465-33470' }).errors.join(' ')).toContain('совпадают');
    expect(validateCrossRefInput({ oemNumber: '04465-33471', crossNumber: '04465-33470', relation: 'x' }).errors.join(' ')).toContain('тип связи');

    await expect(createCrossRef(db, { oemNumber: '12', crossNumber: '04465-33470' }, 'manager')).rejects.toMatchObject({
      status: 400,
      code: 'INVALID_CROSS_REF',
    });
    await expect(
      createCrossRef(db, { oemNumber: '04465-33471', crossNumber: '04465-33470', productId: 999999 }, 'manager'),
    ).rejects.toMatchObject({ status: 400, code: 'PRODUCT_NOT_FOUND' });

    await createCrossRef(db, { oemNumber: '04465-33471', crossNumber: '04465-33470' }, 'manager');
    await expect(
      createCrossRef(db, { oemNumber: '0446533471', crossNumber: '04465 33470' }, 'manager'),
    ).rejects.toMatchObject({ status: 409, code: 'CROSS_REF_EXISTS' });
  });

  it('список кроссов: поиск по номеру, бренду и артикулу', async () => {
    await createCrossRef(
      db,
      { oemNumber: '04465-33471', crossNumber: 'GDB-1234', crossBrand: 'TRW', crossArticle: 'GDB-1234' },
      'manager',
    );
    await createCrossRef(db, { oemNumber: '12345-67890', crossNumber: 'W712/75', crossBrand: 'MANN' }, 'manager');

    expect((await listCrossRefs(db, { q: '04465' })).items.map((c) => c.crossNumber)).toEqual(['GDB-1234']);
    expect((await listCrossRefs(db, { q: 'gdb1234' })).items.map((c) => c.oemNumber)).toEqual(['04465-33471']);
    expect((await listCrossRefs(db, { q: 'mann' })).items.map((c) => c.crossNumber)).toEqual(['W712/75']);
    expect((await listCrossRefs(db)).total).toBe(2);
    expect((await getCrossRefsForNumber(db, 'GDB1234')).length).toBe(1);
  });

  it('HTTP API: доступ только с токеном, создание, список, удаление', async () => {
    const app = createApp(db);
    const token = signToken({ id: 1, username: 'manager', role: 'manager' });
    const auth = { Authorization: `Bearer ${token}` };

    expect((await request(app).get('/api/admin/cross-refs')).status).toBe(401);
    expect(
      (await request(app).post('/api/admin/cross-refs').send({ oemNumber: '04465-33471', crossNumber: '04465-33470' })).status,
    ).toBe(401);

    const bad = await request(app).post('/api/admin/cross-refs').set(auth).send({ oemNumber: '1', crossNumber: '2' });
    expect(bad.status).toBe(400);

    const created = await request(app)
      .post('/api/admin/cross-refs')
      .set(auth)
      .send({ oemNumber: '04465-33471', crossNumber: '04465-33470', note: 'проверено' });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ oemNumber: '04465-33471', createdBy: 'manager' });

    const list = await request(app).get('/api/admin/cross-refs?q=33471').set(auth);
    expect(list.status).toBe(200);
    expect(list.body.total).toBe(1);
    expect(list.body.items[0].id).toBe(created.body.id);

    const dup = await request(app)
      .post('/api/admin/cross-refs')
      .set(auth)
      .send({ oemNumber: '04465-33471', crossNumber: '04465-33470' });
    expect(dup.status).toBe(409);

    const del = await request(app).delete(`/api/admin/cross-refs/${created.body.id}`).set(auth);
    expect(del.status).toBe(204);
    expect((await request(app).delete(`/api/admin/cross-refs/${created.body.id}`).set(auth)).status).toBe(404);
  });
});
