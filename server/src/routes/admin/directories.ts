import { Router } from 'express';
import type { Db } from '../../db.js';
import { HttpError } from '../../errors.js';
import { authRequired, requireRole } from '../../middleware/auth.js';
import { cleanText } from '../../services/applicability.js';
import { getMod, requireId } from '../../services/catalog.js';

const SIMPLE_NAME_RE = /^[\p{L}\p{N}][\p{L}\p{N} .\-_+()/]*$/u;

function validName(raw: unknown, label: string, max = 150): string {
  const name = cleanText(raw);
  if (!name) throw new HttpError(400, `Укажите название: ${label}`);
  if (name.length > max) throw new HttpError(400, `${label}: название длиннее ${max} символов`);
  if (!SIMPLE_NAME_RE.test(name)) throw new HttpError(400, `${label}: недопустимые символы в названии`);
  return name;
}

function pgCode(err: unknown): string | undefined {
  return err && typeof err === 'object' && 'code' in err ? String((err as any).code) : undefined;
}

function parseModBody(body: any) {
  const errors: string[] = [];
  const toYear = (v: unknown, label: string): number | null => {
    if (v === undefined || v === null || v === '') return null;
    const n = Number(v);
    if (!Number.isInteger(n) || n < 1900 || n > 2100) {
      errors.push(`${label}: год должен быть целым числом 1900–2100`);
      return null;
    }
    return n;
  };
  const yearFrom = toYear(body?.yearFrom, 'Год с');
  const yearTo = toYear(body?.yearTo, 'Год по');
  if (yearFrom !== null && yearTo !== null && yearFrom > yearTo) errors.push('Год «с» не может быть больше года «по»');
  const engine = cleanText(body?.engine).slice(0, 100) || null;
  const transmission = cleanText(body?.transmission).toUpperCase().slice(0, 60) || null;
  const otherSpecs = cleanText(body?.otherSpecs).slice(0, 255) || null;
  if (errors.length) throw new HttpError(400, errors.join('; '));
  return { yearFrom, yearTo, engine, transmission, otherSpecs };
}

/** Управление справочниками: бренды, категории, марки, модели, модификации. Только администратор. */
export function createAdminDirectoriesRouter(db: Db): Router {
  const router = Router();
  router.use(authRequired, requireRole('admin'));

  // ------------------------------- Бренды ----------------------------------
  router.post('/brands', async (req, res) => {
    const name = validName(req.body?.name, 'Бренд');
    try {
      const r = await db.query<{ id: number; name: string }>('INSERT INTO brands (name) VALUES ($1) RETURNING id, name', [name]);
      res.status(201).json(r.rows[0]);
    } catch (err) {
      if (pgCode(err) === '23505') throw new HttpError(409, `Бренд «${name}» уже существует`);
      throw err;
    }
  });

  router.delete('/brands/:id', async (req, res) => {
    const id = requireId(req.params.id, 'id бренда');
    const used = await db.query<{ c: number }>('SELECT COUNT(*)::int AS c FROM products WHERE brand_id = $1', [id]);
    if (used.rows[0].c > 0) throw new HttpError(409, `Бренд используется в ${used.rows[0].c} товарах и не может быть удалён`);
    const del = await db.query('DELETE FROM brands WHERE id = $1', [id]);
    if (!del.rowCount) throw new HttpError(404, 'Бренд не найден');
    res.status(204).end();
  });

  // ------------------------------ Категории --------------------------------
  router.post('/categories', async (req, res) => {
    const name = validName(req.body?.name, 'Категория');
    let parentId: number | null = null;
    if (req.body?.parentId !== undefined && req.body?.parentId !== null && req.body?.parentId !== '') {
      parentId = requireId(req.body.parentId, 'id родительской категории');
      const p = await db.query('SELECT 1 FROM categories WHERE id = $1', [parentId]);
      if (!p.rows.length) throw new HttpError(400, 'Родительская категория не найдена');
    }
    try {
      const r = await db.query<{ id: number; name: string; parent_id: number | null }>(
        'INSERT INTO categories (name, parent_id) VALUES ($1, $2) RETURNING id, name, parent_id',
        [name, parentId],
      );
      res.status(201).json({ id: r.rows[0].id, name: r.rows[0].name, parentId: r.rows[0].parent_id });
    } catch (err) {
      if (pgCode(err) === '23505') throw new HttpError(409, `Категория «${name}» уже существует на этом уровне`);
      throw err;
    }
  });

  router.delete('/categories/:id', async (req, res) => {
    const id = requireId(req.params.id, 'id категории');
    const used = await db.query<{ c: number }>('SELECT COUNT(*)::int AS c FROM products WHERE category_id = $1', [id]);
    if (used.rows[0].c > 0) throw new HttpError(409, `Категория используется в ${used.rows[0].c} товарах и не может быть удалена`);
    const del = await db.query('DELETE FROM categories WHERE id = $1', [id]);
    if (!del.rowCount) throw new HttpError(404, 'Категория не найдена');
    res.status(204).end();
  });

  // -------------------------------- Марки ----------------------------------
  router.post('/makes', async (req, res) => {
    const name = validName(req.body?.name, 'Марка', 100);
    try {
      const r = await db.query<{ id: number; name: string }>('INSERT INTO cars_makes (name) VALUES ($1) RETURNING id, name', [name]);
      res.status(201).json(r.rows[0]);
    } catch (err) {
      if (pgCode(err) === '23505') throw new HttpError(409, `Марка «${name}» уже существует`);
      throw err;
    }
  });

  router.put('/makes/:id', async (req, res) => {
    const id = requireId(req.params.id, 'id марки');
    const name = validName(req.body?.name, 'Марка', 100);
    try {
      const r = await db.query<{ id: number; name: string }>('UPDATE cars_makes SET name = $1 WHERE id = $2 RETURNING id, name', [name, id]);
      if (!r.rows.length) throw new HttpError(404, 'Марка не найдена');
      res.json(r.rows[0]);
    } catch (err) {
      if (pgCode(err) === '23505') throw new HttpError(409, `Марка «${name}» уже существует`);
      throw err;
    }
  });

  router.delete('/makes/:id', async (req, res) => {
    const id = requireId(req.params.id, 'id марки');
    const del = await db.query('DELETE FROM cars_makes WHERE id = $1', [id]);
    if (!del.rowCount) throw new HttpError(404, 'Марка не найдена');
    res.status(204).end();
  });

  // ------------------------------- Модели ----------------------------------
  router.post('/models', async (req, res) => {
    const makeId = requireId(req.body?.makeId, 'id марки');
    const name = validName(req.body?.name, 'Модель', 100);
    const make = await db.query('SELECT 1 FROM cars_makes WHERE id = $1', [makeId]);
    if (!make.rows.length) throw new HttpError(400, 'Марка не найдена');
    try {
      const r = await db.query<{ id: number; name: string; make_id: number }>(
        'INSERT INTO cars_models (make_id, name) VALUES ($1, $2) RETURNING id, name, make_id',
        [makeId, name],
      );
      res.status(201).json({ id: r.rows[0].id, name: r.rows[0].name, makeId: r.rows[0].make_id });
    } catch (err) {
      if (pgCode(err) === '23505') throw new HttpError(409, `Модель «${name}» уже существует у этой марки`);
      throw err;
    }
  });

  router.put('/models/:id', async (req, res) => {
    const id = requireId(req.params.id, 'id модели');
    const name = validName(req.body?.name, 'Модель', 100);
    try {
      const r = await db.query<{ id: number; name: string; make_id: number }>(
        'UPDATE cars_models SET name = $1 WHERE id = $2 RETURNING id, name, make_id',
        [name, id],
      );
      if (!r.rows.length) throw new HttpError(404, 'Модель не найдена');
      res.json({ id: r.rows[0].id, name: r.rows[0].name, makeId: r.rows[0].make_id });
    } catch (err) {
      if (pgCode(err) === '23505') throw new HttpError(409, `Модель «${name}» уже существует у этой марки`);
      throw err;
    }
  });

  router.delete('/models/:id', async (req, res) => {
    const id = requireId(req.params.id, 'id модели');
    const del = await db.query('DELETE FROM cars_models WHERE id = $1', [id]);
    if (!del.rowCount) throw new HttpError(404, 'Модель не найдена');
    res.status(204).end();
  });

  // ----------------------------- Модификации -------------------------------
  router.post('/mods', async (req, res) => {
    const modelId = requireId(req.body?.modelId, 'id модели');
    const model = await db.query('SELECT 1 FROM cars_models WHERE id = $1', [modelId]);
    if (!model.rows.length) throw new HttpError(400, 'Модель не найдена');
    const m = parseModBody(req.body);
    try {
      const ins = await db.query<{ id: number }>(
        'INSERT INTO cars_mods (model_id, year_from, year_to, engine, transmission, other_specs) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id',
        [modelId, m.yearFrom, m.yearTo, m.engine, m.transmission, m.otherSpecs],
      );
      res.status(201).json(await getMod(db, ins.rows[0].id));
    } catch (err) {
      if (pgCode(err) === '23505') throw new HttpError(409, 'Такая модификация уже существует у этой модели');
      throw err;
    }
  });

  router.put('/mods/:id', async (req, res) => {
    const id = requireId(req.params.id, 'id модификации');
    const m = parseModBody(req.body);
    try {
      const upd = await db.query(
        'UPDATE cars_mods SET year_from = $1, year_to = $2, engine = $3, transmission = $4, other_specs = $5 WHERE id = $6',
        [m.yearFrom, m.yearTo, m.engine, m.transmission, m.otherSpecs, id],
      );
      if (!upd.rowCount) throw new HttpError(404, 'Модификация не найдена');
      res.json(await getMod(db, id));
    } catch (err) {
      if (pgCode(err) === '23505') throw new HttpError(409, 'Такая модификация уже существует у этой модели');
      throw err;
    }
  });

  router.delete('/mods/:id', async (req, res) => {
    const id = requireId(req.params.id, 'id модификации');
    const del = await db.query('DELETE FROM cars_mods WHERE id = $1', [id]);
    if (!del.rowCount) throw new HttpError(404, 'Модификация не найдена');
    res.status(204).end();
  });

  return router;
}
