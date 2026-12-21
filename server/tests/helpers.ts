import * as XLSX from 'xlsx';
import { createDb, migrate, type Db } from '../src/db.js';

/** Чистая in-memory БД (PGlite) со схемой. */
export async function createTestDb(): Promise<Db> {
  const db = await createDb({ memory: true });
  await migrate(db);
  return db;
}

/** Собрать .xlsx из двумерного массива (первая строка — заголовки). */
export function makeXlsx(rows: unknown[][], bookType: 'xlsx' | 'xls' = 'xlsx'): Buffer {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(rows);
  XLSX.utils.book_append_sheet(wb, ws, 'Товары');
  return XLSX.write(wb, { type: 'buffer', bookType }) as Buffer;
}

export const BASE_HEADER = ['article', 'name', 'brand', 'price', 'stock', 'category'];
export const FULL_HEADER = [
  ...BASE_HEADER,
  'description',
  'oem_number',
  'car_makes',
  'car_models',
  'car_mods',
  'vin_ranges',
];

/** Демо-прайс: Toyota Camry, Kia Rio, Lexus ES + строка без применимости. */
export function demoRows(): unknown[][] {
  return [
    FULL_HEADER,
    [
      'TCM-04465', 'Колодки тормозные передние', 'TRW', 4500, 12, 'Тормозная система/Колодки',
      'Передние тормозные колодки', '04465-33470', 'Toyota',
      'Camry',
      'Toyota:Camry:2018-2022:2.5:AT; Toyota:Camry:2018-2022:3.5:AT',
      'JTNBE46K',
    ],
    [
      'TCM-04466', 'Колодки тормозные задние', 'TRW', 3900.5, 7, 'Тормозная система/Колодки',
      '', '04466-33470', 'Toyota', 'Camry', 'Toyota:Camry:2018-2022:2.5:AT', '',
    ],
    [
      'TCM-04460', 'Колодки тормозные передние (XV50)', 'TRW', 3100, 0, 'Тормозная система/Колодки',
      '', '04465-06200', 'Toyota', 'Camry', 'Toyota:Camry:2015-2017:2.0:AT', '',
    ],
    [
      'KIA-58302', 'Колодки тормозные задние Rio', 'Sangsin', 2200, 20, 'Тормозная система/Колодки',
      '', '58302-1RA00', 'Kia', 'Rio', 'Kia:Rio:2017-2023:1.6:AT; Kia:Rio:2017-2023:1.6:MT', '',
    ],
    [
      'LEX-04465', 'Колодки тормозные передние ES', 'TRW', 6200, 4, 'Тормозная система/Колодки',
      '', '04465-33480', 'Lexus', 'ES', 'Lexus:ES:2018-2023:2.5:CVT', '',
    ],
    [
      'UNI-FILTER-1', 'Фильтр масляный универсальный', 'MANN', 750, 50, 'Фильтры',
      'Без применимости', 'W712/75', '', '', '', '',
    ],
    [
      'TOY-RANGE', 'Свечи зажигания (диапазон VIN)', 'Denso', 1200, 15, 'Зажигание',
      '', '90919-01253', 'Toyota', 'Camry', 'Toyota:Camry:2018-2022:2.5:AT', 'JTNB11HK..JTNB11HZ',
    ],
  ];
}
