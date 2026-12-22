import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { TYPE_IMAGE_FILES, typicalImageForType } from '../src/services/partTypeImages.js';

const ALL_TYPES = [
  'Сальники', 'Манжеты', 'Сайлентблоки', 'Втулки', 'Амортизаторы и стойки', 'Ступичные подшипники',
  'Подушки двигателя', 'Картриджи подушек двигателя', 'Пружины', 'Колодки тормозные дисковые',
  'Линки (стойки стабилизатора)', 'Ремкомплекты', 'Прокладки и уплотнения', 'Наконечники рулевые', 'Рулевые тяги',
  'Ремни ручейковые', 'Фильтры воздушные', 'Шаровые опоры', 'Ремни клиновые', 'Ремни ГРМ', 'Ремни',
  'Колодки тормозные барабанные', 'Ролики и натяжители', 'Натяжители', 'Диски сцепления', 'Водяные насосы (помпы)',
  'Фильтры масляные', 'Фильтры прочие', 'Фильтры АКПП', 'Фильтры топливные', 'Опоры стоек',
  'Крестовины карданного вала', 'Тормозные шланги', 'Свечи зажигания', 'Рычаги подвески', 'Катушки зажигания',
  'Термостаты', 'Лампы', 'Датчики', 'Пыльники', 'Кольца глушителя', 'Щётки стеклоочистителя', 'Поршневые кольца',
  'Фильтры салонные', 'Реле', 'Подшипники', 'Вкладыши', 'Тормозные диски', 'Щётки генератора и стартера',
  'Бронепровода', 'Контакты', 'Крышки радиатора', 'Предохранители', 'Цилиндры сцепления', 'Патрубки', 'Маятники',
  'Прочие запчасти', 'Рулевые демпферы', 'ШРУСы', 'Подшипники выжимные', 'Корзина сцепления', 'Маслосъёмные колпачки',
];

const partsDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'client', 'public', 'images', 'parts');

describe('partTypeImages — типовые фотографии видов запчастей', () => {
  it('для каждого вида запчасти назначена типовая фотография', () => {
    for (const type of ALL_TYPES) {
      const file = TYPE_IMAGE_FILES[type];
      expect(file, `нет фото для вида «${type}»`).toBeTruthy();
      expect(file).toMatch(/^[a-z0-9-]+\.(jpg|png)$/);
      expect(typicalImageForType(type)).toBe(`/images/parts/${file}`);
    }
    expect(typicalImageForType('Неизвестный вид')).toBeNull();
    expect(typicalImageForType(null)).toBeNull();
    expect(typicalImageForType(undefined)).toBeNull();
  });

  it('файлы фотографий и credits.json существуют в client/public/images/parts', () => {
    const files = new Set(Object.values(TYPE_IMAGE_FILES));
    expect(files.size).toBeGreaterThanOrEqual(45);
    for (const file of files) {
      const full = path.join(partsDir, file);
      expect(fs.existsSync(full), `нет файла ${file}`).toBe(true);
      expect(fs.statSync(full).size, `файл ${file} слишком маленький`).toBeGreaterThan(3000);
    }
    const creditsFile = path.join(partsDir, 'credits.json');
    expect(fs.existsSync(creditsFile)).toBe(true);
    const credits = JSON.parse(fs.readFileSync(creditsFile, 'utf8')) as { files: Record<string, { source: string; license: string }> };
    for (const file of files) {
      const c = credits.files[file];
      expect(c, `нет записи об источнике для ${file}`).toBeTruthy();
      expect(c.source).toContain('commons.wikimedia.org');
      expect(c.license).toBeTruthy();
    }
  });
});
