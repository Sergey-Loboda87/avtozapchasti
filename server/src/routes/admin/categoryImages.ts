import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import { config } from '../../config.js';
import type { Db, Queryable } from '../../db.js';
import { HttpError } from '../../errors.js';
import { authRequired, requireRole } from '../../middleware/auth.js';
import { classifyPartType } from '../../services/partType.js';
import { typicalImageForType } from '../../services/partTypeImages.js';

/**
 * Изображения групп товаров (категорий / видов запчастей) из админки.
 *
 * Файлы сохраняются в server/storage/public/groups/ и раздаются по /uploads/groups/<file>
 * (PUBLIC_DIR). При загрузке изображение применяется к группе и всем её подгруппам:
 * у товаров, у которых нет собственной фотографии (типовая /images/parts/... или прежнее
 * изображение группы), image_url заменяется на загруженное. При удалении товарам возвращается
 * типовая фотография вида запчасти.
 */

export const GROUP_IMAGES_URL_PREFIX = '/uploads/groups/';
const MAX_IMAGE_MB = 5;

interface ImageKind {
  ext: string;
  mime: string;
}

/** Определение формата изображения по сигнатуре (magic bytes). */
export function detectImage(buf: Buffer): ImageKind | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { ext: '.jpg', mime: 'image/jpeg' };
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
    buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a
  ) {
    return { ext: '.png', mime: 'image/png' };
  }
  if (buf.length >= 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') {
    return { ext: '.webp', mime: 'image/webp' };
  }
  return null;
}

const ALLOWED_MIME = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);
const ALLOWED_EXT = ['.jpg', '.jpeg', '.png', '.webp'];

/** Имя файла в group-images по URL изображения группы (или null, если URL не наш). */
function groupFileFromUrl(url: string | null): string | null {
  if (!url || !url.startsWith(GROUP_IMAGES_URL_PREFIX)) return null;
  const name = url.slice(GROUP_IMAGES_URL_PREFIX.length);
  return /^[A-Za-z0-9._-]+$/.test(name) ? name : null;
}

async function safeUnlink(absPath: string): Promise<void> {
  await fsp.unlink(absPath).catch(() => undefined);
}

/** Рекурсивное условие «категория и все её подкатегории». */
const SUBTREE_CTE = `WITH RECURSIVE sub AS (
  SELECT id FROM categories WHERE id = $1
  UNION ALL
  SELECT c.id FROM categories c JOIN sub s ON c.parent_id = s.id
)`;

async function resetProductsToTypical(tx: Queryable, rows: { id: number; name: string; brand: string }[]): Promise<void> {
  const byImage = new Map<string | null, number[]>();
  for (const r of rows) {
    const img = typicalImageForType(classifyPartType(r.name, r.brand));
    const list = byImage.get(img) ?? [];
    list.push(r.id);
    byImage.set(img, list);
  }
  for (const [img, ids] of byImage) {
    for (let i = 0; i < ids.length; i += 1000) {
      await tx.query('UPDATE products SET image_url = $1, updated_at = now() WHERE id = ANY($2::int[])', [
        img,
        ids.slice(i, i + 1000),
      ]);
    }
  }
}

export function createCategoryImagesRouter(db: Db): Router {
  // URL /uploads/groups/<file> соответствует папке <PUBLIC_DIR>/groups
  const dir = path.join(config.publicDir, 'groups');
  fs.mkdirSync(dir, { recursive: true });

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_IMAGE_MB * 1024 * 1024, files: 1, fields: 5 },
    fileFilter: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      if (!ALLOWED_EXT.includes(ext) || !ALLOWED_MIME.has(file.mimetype)) {
        cb(new HttpError(400, 'Допустимы только изображения в форматах JPEG, PNG или WebP (jpg, jpeg, png, webp)'));
        return;
      }
      cb(null, true);
    },
  });

  const router = Router();
  router.use(authRequired, requireRole('admin', 'manager'));

  // Загрузка / замена изображения группы товаров
  router.post('/categories/:id/image', upload.single('file'), async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, 'Некорректный id группы товаров');
    const file = req.file;
    if (!file) throw new HttpError(400, 'Файл не передан (ожидается поле «file»)');
    const kind = detectImage(file.buffer);
    if (!kind) throw new HttpError(400, 'Содержимое файла не является изображением JPEG, PNG или WebP');

    const cat = (
      await db.query<{ id: number; name: string; image_url: string | null }>(
        'SELECT id, name, image_url FROM categories WHERE id = $1',
        [id],
      )
    ).rows[0];
    if (!cat) throw new HttpError(404, 'Группа товаров не найдена');

    // Изображения, которые можно заменить: типовые, пустые и загруженные для этой или родительских групп
    const chain = await db.query<{ image_url: string | null }>(
      `WITH RECURSIVE anc AS (
         SELECT id, parent_id, image_url FROM categories WHERE id = $1
         UNION ALL
         SELECT c.id, c.parent_id, c.image_url FROM categories c JOIN anc a ON c.id = a.parent_id
       ) SELECT image_url FROM anc`,
      [id],
    );
    const replaceable = [...new Set(chain.rows.map((r) => r.image_url).filter((u): u is string => !!u))];

    const fileName = `cat-${id}-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}${kind.ext}`;
    const absPath = path.join(dir, fileName);
    await fsp.writeFile(absPath, file.buffer);
    const imageUrl = GROUP_IMAGES_URL_PREFIX + fileName;

    try {
      const updatedProducts = await db.tx(async (tx) => {
        await tx.query('UPDATE categories SET image_url = $1 WHERE id = $2', [imageUrl, id]);
        // Товарам группы и подгрупп без собственной фотографии ставим изображение группы.
        // Заменяются только типовые фото и изображения этой же или родительских групп —
        // изображения, загруженные для дочерних групп, сохраняются.
        const upd = await tx.query(
          `${SUBTREE_CTE}
           UPDATE products SET image_url = $2, updated_at = now()
           WHERE category_id IN (SELECT id FROM sub)
             AND (image_url IS NULL OR image_url LIKE '/images/parts/%' OR image_url = ANY($3::text[]))`,
          [id, imageUrl, replaceable],
        );
        return upd.rowCount;
      });
      const oldName = groupFileFromUrl(cat.image_url);
      if (oldName && oldName !== fileName) await safeUnlink(path.join(dir, oldName));
      res.json({ id, name: cat.name, imageUrl, updatedProducts });
    } catch (err) {
      await safeUnlink(absPath);
      throw err;
    }
  });

  // Удаление изображения группы: товарам возвращается типовая фотография вида запчасти
  router.delete('/categories/:id/image', async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, 'Некорректный id группы товаров');
    const cat = (
      await db.query<{ id: number; image_url: string | null }>('SELECT id, image_url FROM categories WHERE id = $1', [id])
    ).rows[0];
    if (!cat) throw new HttpError(404, 'Группа товаров не найдена');
    if (!cat.image_url) throw new HttpError(404, 'У группы товаров нет загруженного изображения');

    const oldUrl = cat.image_url;
    const updatedProducts = await db.tx(async (tx) => {
      await tx.query('UPDATE categories SET image_url = NULL WHERE id = $1', [id]);
      const rows = await tx.query<{ id: number; name: string; brand: string }>(
        `${SUBTREE_CTE}
         SELECT p.id, p.name, b.name AS brand
         FROM products p JOIN brands b ON b.id = p.brand_id
         WHERE p.category_id IN (SELECT id FROM sub) AND p.image_url = $2`,
        [id, oldUrl],
      );
      // Если у родительской группы есть своё изображение — возвращаем товарам его, иначе типовое фото вида
      const anc = await tx.query<{ image_url: string | null }>(
        `WITH RECURSIVE anc AS (
           SELECT id, parent_id, image_url, 0 AS lvl FROM categories WHERE id = (SELECT parent_id FROM categories WHERE id = $1)
           UNION ALL
           SELECT c.id, c.parent_id, c.image_url, a.lvl + 1 FROM categories c JOIN anc a ON c.id = a.parent_id WHERE a.lvl < 10
         ) SELECT image_url FROM anc WHERE image_url IS NOT NULL ORDER BY lvl LIMIT 1`,
        [id],
      );
      const ancestorImage = anc.rows[0]?.image_url ?? null;
      if (ancestorImage) {
        for (let i = 0; i < rows.rows.length; i += 1000) {
          await tx.query('UPDATE products SET image_url = $1, updated_at = now() WHERE id = ANY($2::int[])', [
            ancestorImage,
            rows.rows.slice(i, i + 1000).map((r) => r.id),
          ]);
        }
      } else {
        await resetProductsToTypical(tx, rows.rows);
      }
      return rows.rows.length;
    });

    const oldName = groupFileFromUrl(oldUrl);
    if (oldName) await safeUnlink(path.join(dir, oldName));
    res.json({ id, imageUrl: null, updatedProducts });
  });

  return router;
}
