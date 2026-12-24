import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../src/db.js';
import { ensureExtraChassisCodes } from '../src/services/chassisCodes.js';
import { selectByVin } from '../src/services/selection.js';
import { createTestDb } from './helpers.js';

let db: Db;

beforeEach(async () => {
  db = await createTestDb();
});

afterEach(async () => {
  await db.close();
});

describe('дополнительные популярные коды кузова', () => {
  it('E11 определяется как Nissan Note и каталог открывается для модели', async () => {
    const first = await ensureExtraChassisCodes(db);
    expect(first.created).toBeGreaterThan(0);
    const second = await ensureExtraChassisCodes(db);
    expect(second.created).toBe(0);

    const row = (
      await db.query<{ code: string; makeName: string; modelName: string; yearFrom: number; yearTo: number }>(
        `SELECT code, make_name AS "makeName", model_name AS "modelName", year_from AS "yearFrom", year_to AS "yearTo"
         FROM car_chassis_codes WHERE code = 'E11'`,
      )
    ).rows[0];
    expect(row).toMatchObject({ code: 'E11', makeName: 'Nissan', modelName: 'Note', yearFrom: 2005, yearTo: 2012 });

    // Код без серийного номера и полный номер кузова находят Nissan Note
    const byCode = await selectByVin(db, 'E11');
    expect(byCode.kind).toBe('frame');
    expect(byCode.status).toBe('resolved');
    expect(byCode.matched?.makeName).toBe('Nissan');
    expect(byCode.matched?.modelName).toBe('Note');
    expect(byCode.catalogs?.find((c) => c.id === 'arimas')?.url).toContain('/catalog/nissan/?frame=E11');

    const byFrame = await selectByVin(db, 'E11-123456');
    expect(byFrame.kind).toBe('frame');
    expect(byFrame.status).toBe('resolved');
    expect(byFrame.matched?.modelName).toBe('Note');
  });

  it('поддержаны и другие массовые коды (NZE141, ZVW30, GE8)', async () => {
    await ensureExtraChassisCodes(db);
    const codes = (
      await db.query<{ code: string; modelName: string }>(
        "SELECT code, model_name AS \"modelName\" FROM car_chassis_codes WHERE code IN ('NZE141','ZVW30','GE8') ORDER BY code",
      )
    ).rows;
    expect(codes.map((c) => c.code)).toEqual(['GE8', 'NZE141', 'ZVW30']);
    const nze = await selectByVin(db, 'NZE141-6012345');
    expect(nze.matched?.modelName).toBe('Corolla Axio');
  });
});
