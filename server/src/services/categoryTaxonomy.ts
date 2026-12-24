/**
 * Иерархия категорий каталога в стиле сайта-примера (Росско):
 * корень «Автозапчасти» → разделы (Подвеска, Рулевое управление, Системы двигателя,
 * Тормозная система, Трансмиссия, Электрооборудование, Кузов, Прочие запчасти) →
 * виды запчастей (Амортизаторы и стойки, Сайлентблоки, Колодки тормозные дисковые …).
 *
 * Существующие плоские категории (созданные классификатором видов запчастей)
 * переносятся в дерево идемпотентно при запуске сервера. Новые позиции импорта без
 * колонки category сразу раскладываются по этой же иерархии (autoCategoryPath).
 */
import type { Queryable } from '../db.js';

export const CATALOG_ROOT_NAME = 'Автозапчасти';

export const CATALOG_GROUPS = [
  'Подвеска',
  'Рулевое управление',
  'Системы двигателя',
  'Тормозная система',
  'Трансмиссия',
  'Электрооборудование',
  'Кузов',
  'Прочие запчасти',
] as const;

/** Вид запчасти → раздел каталога. */
export const CATEGORY_LEAF_GROUPS: ReadonlyArray<readonly [string, string]> = [
  // Подвеска
  ['Амортизаторы и стойки', 'Подвеска'],
  ['Втулки', 'Подвеска'],
  ['Линки (стойки стабилизатора)', 'Подвеска'],
  ['Опоры стоек', 'Подвеска'],
  ['Пружины', 'Подвеска'],
  ['Пыльники', 'Подвеска'],
  ['Рычаги подвески', 'Подвеска'],
  ['Сайлентблоки', 'Подвеска'],
  ['Шаровые опоры', 'Подвеска'],
  // Рулевое управление
  ['Наконечники рулевые', 'Рулевое управление'],
  ['Рулевые тяги', 'Рулевое управление'],
  ['Рулевые демпферы', 'Рулевое управление'],
  ['Маятники', 'Рулевое управление'],
  // Тормозная система
  ['Колодки тормозные дисковые', 'Тормозная система'],
  ['Колодки тормозные барабанные', 'Тормозная система'],
  ['Тормозные диски', 'Тормозная система'],
  ['Тормозные шланги', 'Тормозная система'],
  ['Колодки', 'Тормозная система'],
  ['Диски', 'Тормозная система'],
  ['Манжеты', 'Тормозная система'],
  // Системы двигателя
  ['Бронепровода', 'Системы двигателя'],
  ['Вкладыши', 'Системы двигателя'],
  ['Водяные насосы (помпы)', 'Системы двигателя'],
  ['Зажигание', 'Системы двигателя'],
  ['Картриджи подушек двигателя', 'Системы двигателя'],
  ['Катушки зажигания', 'Системы двигателя'],
  ['Кольца глушителя', 'Системы двигателя'],
  ['Крышки радиатора', 'Системы двигателя'],
  ['Маслосъёмные колпачки', 'Системы двигателя'],
  ['Натяжители', 'Системы двигателя'],
  ['Патрубки', 'Системы двигателя'],
  ['Подушки двигателя', 'Системы двигателя'],
  ['Поршневые кольца', 'Системы двигателя'],
  ['Прокладки и уплотнения', 'Системы двигателя'],
  ['Ремни', 'Системы двигателя'],
  ['Ремни ГРМ', 'Системы двигателя'],
  ['Ремни клиновые', 'Системы двигателя'],
  ['Ремни ручейковые', 'Системы двигателя'],
  ['Ремни и ролики', 'Системы двигателя'],
  ['Ролики и натяжители', 'Системы двигателя'],
  ['Сальники', 'Системы двигателя'],
  ['Свечи зажигания', 'Системы двигателя'],
  ['Термостаты', 'Системы двигателя'],
  ['Фильтры', 'Системы двигателя'],
  ['Фильтры воздушные', 'Системы двигателя'],
  ['Фильтры масляные', 'Системы двигателя'],
  ['Фильтры прочие', 'Системы двигателя'],
  ['Фильтры салонные', 'Системы двигателя'],
  ['Фильтры топливные', 'Системы двигателя'],
  // Трансмиссия
  ['Диски сцепления', 'Трансмиссия'],
  ['Корзина сцепления', 'Трансмиссия'],
  ['Подшипники выжимные', 'Трансмиссия'],
  ['Цилиндры сцепления', 'Трансмиссия'],
  ['ШРУСы', 'Трансмиссия'],
  ['Крестовины карданного вала', 'Трансмиссия'],
  ['Ступичные подшипники', 'Трансмиссия'],
  ['Подшипники', 'Трансмиссия'],
  ['Фильтры АКПП', 'Трансмиссия'],
  // Электрооборудование
  ['Датчики', 'Электрооборудование'],
  ['Реле', 'Электрооборудование'],
  ['Предохранители', 'Электрооборудование'],
  ['Контакты', 'Электрооборудование'],
  ['Щётки генератора и стартера', 'Электрооборудование'],
  ['Электрооборудование', 'Электрооборудование'],
  ['Лампы', 'Электрооборудование'],
  // Кузов
  ['Щётки стеклоочистителя', 'Кузов'],
  // Прочие запчасти
  ['Ремкомплекты', 'Прочие запчасти'],
  ['Прочие запчасти', 'Прочие запчасти'],
];

export function normalizeCategoryName(name: unknown): string {
  return String(name ?? '')
    .trim()
    .toLowerCase()
    .replace(/ё/g, 'е');
}

const LEAF_TO_GROUP = new Map<string, string>();
for (const [leaf, group] of CATEGORY_LEAF_GROUPS) LEAF_TO_GROUP.set(normalizeCategoryName(leaf), group);
const GROUP_NAMES = new Set<string>(CATALOG_GROUPS.map((g) => normalizeCategoryName(g)));

/** Группа (раздел) каталога для вида запчасти; неизвестные виды попадают в «Прочие запчасти». */
export function groupForLeaf(leafName: string): string {
  return LEAF_TO_GROUP.get(normalizeCategoryName(leafName)) ?? 'Прочие запчасти';
}

/**
 * Путь категории для товара, вид которого определён классификатором автоматически:
 * [Автозапчасти, раздел, вид] (для раздела «Прочие запчасти» — [Автозапчасти, Прочие запчасти]).
 */
export function autoCategoryPath(partType: string): string[] {
  const leaf = String(partType ?? '').trim() || 'Прочие запчасти';
  const group = groupForLeaf(leaf);
  if (normalizeCategoryName(leaf) === normalizeCategoryName(group)) return [CATALOG_ROOT_NAME, group];
  return [CATALOG_ROOT_NAME, group, leaf];
}

interface CategoryRow {
  id: number;
  name: string;
  parent_id: number | null;
}

/**
 * Идемпотентно приводит справочник категорий к дереву «Автозапчасти → раздел → вид».
 * Возвращает количество созданных/перемещённых категорий (для логов).
 */
export async function ensureCatalogCategoryTree(db: Queryable): Promise<{ created: number; moved: number }> {
  const rows = (await db.query<CategoryRow>('SELECT id, name, parent_id FROM categories ORDER BY id')).rows;
  let created = 0;
  let moved = 0;

  const insertCategory = async (name: string, parentId: number | null): Promise<number> => {
    const ins = await db.query<{ id: number }>(
      `INSERT INTO categories (name, parent_id) VALUES ($1, $2)
       ON CONFLICT (COALESCE(parent_id, 0), lower(name)) DO NOTHING RETURNING id`,
      [name, parentId],
    );
    let id = ins.rows[0]?.id;
    if (id === undefined) {
      id = (
        await db.query<{ id: number }>(
          'SELECT id FROM categories WHERE COALESCE(parent_id, 0) = $1 AND lower(name) = lower($2)',
          [parentId ?? 0, name],
        )
      ).rows[0].id;
    } else {
      created += 1;
      rows.push({ id, name, parent_id: parentId });
    }
    return id;
  };

  const moveCategory = async (id: number, parentId: number | null): Promise<void> => {
    const row = rows.find((r) => r.id === id);
    if (!row || row.parent_id === parentId) return;
    await db.query('UPDATE categories SET parent_id = $1 WHERE id = $2', [parentId, id]);
    row.parent_id = parentId;
    moved += 1;
  };

  const renameCategory = async (id: number, name: string): Promise<void> => {
    const row = rows.find((r) => r.id === id);
    if (!row || row.name === name) return;
    await db.query('UPDATE categories SET name = $1 WHERE id = $2', [name, id]);
    row.name = name;
    moved += 1;
  };

  const findRoot = (name: string): CategoryRow | undefined =>
    rows.find((r) => r.parent_id === null && normalizeCategoryName(r.name) === normalizeCategoryName(name));

  // 1. Корень «Автозапчасти»
  const root = findRoot(CATALOG_ROOT_NAME);
  const rootId = root ? root.id : await insertCategory(CATALOG_ROOT_NAME, null);

  // 2. Разделы (группы) под корнем
  const groupIds = new Map<string, number>();
  for (const groupName of CATALOG_GROUPS) {
    const key = normalizeCategoryName(groupName);
    // уже есть под корнем
    let row = rows.find(
      (r) => r.parent_id === rootId && normalizeCategoryName(r.name) === key,
    );
    if (!row) {
      // старый корневой раздел с тем же названием (например, «Тормозная система»)
      row = rows.find((r) => r.parent_id === null && normalizeCategoryName(r.name) === key);
      if (row) await moveCategory(row.id, rootId);
    }
    if (!row && key === normalizeCategoryName('Системы двигателя')) {
      // старый корневой раздел «Двигатель» переименовываем в «Системы двигателя»
      row = rows.find((r) => r.parent_id === null && normalizeCategoryName(r.name) === normalizeCategoryName('Двигатель'));
      if (row) {
        await renameCategory(row.id, groupName);
        await moveCategory(row.id, rootId);
      }
    }
    if (!row) {
      const newId = await insertCategory(groupName, rootId);
      row = rows.find((r) => r.id === newId)!;
    }
    groupIds.set(key, row!.id);
  }

  // 3. Виды запчастей → в свой раздел
  for (const [leaf, group] of CATEGORY_LEAF_GROUPS) {
    const leafKey = normalizeCategoryName(leaf);
    const groupKey = normalizeCategoryName(group);
    if (leafKey === groupKey) continue; // сам раздел (например, «Электрооборудование», «Прочие запчасти»)
    const groupId = groupIds.get(groupKey)!;
    const matches = rows
      .filter((r) => normalizeCategoryName(r.name) === leafKey)
      .sort((a, b) => Number(b.parent_id === groupId) - Number(a.parent_id === groupId) || a.id - b.id);
    if (matches.length) await moveCategory(matches[0].id, groupId);
  }

  // 4. Оставшиеся корневые категории (не корень и не разделы) — в «Прочие запчасти»,
  //    чтобы в каталоге было одно дерево, как на сайте-примере.
  const miscGroupId = groupIds.get(normalizeCategoryName('Прочие запчасти'))!;
  for (const r of rows) {
    if (r.id === rootId || r.parent_id !== null) continue;
    if (GROUP_NAMES.has(normalizeCategoryName(r.name))) continue;
    await moveCategory(r.id, miscGroupId);
  }

  return { created, moved };
}
