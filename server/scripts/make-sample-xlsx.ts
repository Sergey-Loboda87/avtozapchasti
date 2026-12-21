/**
 * Генерация примеров прайс-листов Excel в папке samples/.
 * Запуск: npm run sample -w server  (или npx tsx scripts/make-sample-xlsx.ts)
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as XLSX from 'xlsx';

const here = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(here, '..', '..', 'samples');
fs.mkdirSync(outDir, { recursive: true });

const HEADER = [
  'article',
  'name',
  'brand',
  'price',
  'stock',
  'category',
  'description',
  'oem_number',
  'car_makes',
  'car_models',
  'car_mods',
  'vin_ranges',
];

const validRows: unknown[][] = [
  [
    'TCM-04465', 'Колодки тормозные передние', 'TRW', 4500, 12, 'Тормозная система/Колодки',
    'Передние дисковые тормозные колодки, комплект 4 шт.', '04465-33470', 'Toyota', 'Camry',
    'Toyota:Camry:2018-2022:2.5:AT; Toyota:Camry:2018-2022:3.5:AT', 'JTNBE46K',
  ],
  [
    'TCM-04466', 'Колодки тормозные задние', 'TRW', 3900.5, 7, 'Тормозная система/Колодки',
    'Задние тормозные колодки, комплект 4 шт.', '04466-33470', 'Toyota', 'Camry',
    'Toyota:Camry:2018-2022:2.5:AT', '',
  ],
  [
    'TCM-04460', 'Колодки тормозные передние (XV50)', 'TRW', 3100, 0, 'Тормозная система/Колодки',
    'Для Toyota Camry XV50', '04465-06200', 'Toyota', 'Camry', 'Toyota:Camry:2015-2017:2.0:AT', '',
  ],
  [
    'TOY-90919-01253', 'Свечи зажигания иридиевые, комплект 4 шт.', 'Denso', 1200, 15, 'Зажигание',
    'Иридиевые свечи зажигания', '90919-01253', 'Toyota', 'Camry', 'Toyota:Camry:2018-2022:2.5:AT', 'JTNB11HK..JTNB11HZ',
  ],
  [
    'TCM-UNI-001', 'Фильтр масляный Camry (все модификации)', 'MANN', 650, 25, 'Фильтры',
    'Подходит ко всем модификациям Toyota Camry из справочника', 'W712/83', 'Toyota', 'Camry', '', '',
  ],
  [
    'KIA-58302', 'Колодки тормозные задние Rio', 'Sangsin', 2200, 20, 'Тормозная система/Колодки',
    'Задние колодки для Kia Rio IV', '58302-1RA00', 'Kia', 'Rio',
    'Kia:Rio:2017-2023:1.6:AT; Kia:Rio:2017-2023:1.6:MT', '',
  ],
  [
    'HYU-97133', 'Фильтр салона угольный Solaris', 'MANN', 890, 18, 'Фильтры',
    'Угольный салонный фильтр', '97133-1R000', 'Hyundai', 'Solaris',
    'Hyundai:Solaris:2017-2023:1.6:AT; Hyundai:Solaris:2017-2023:1.6:MT', 'Z94K241AA',
  ],
  [
    'LAD-8450031972', 'Ремень ГРМ Vesta', 'Gates', 2750, 9, 'Двигатель/Ремни и ролики',
    'Комплект ремня ГРМ', '8450031972', 'LADA', 'Vesta',
    'LADA:Vesta:2015-2022:1.6:MT; LADA:Vesta:2015-2022:1.8:AMT', 'XTA219010',
  ],
  [
    'VAG-03L115562', 'Фильтр масляный Polo', 'MANN', 780, 30, 'Фильтры',
    '', '03L115562', 'Volkswagen', 'Polo', 'Volkswagen:Polo:2015-2020:1.6:AT; Volkswagen:Polo:2015-2020:1.6:MT', 'XW8ZZZ61',
  ],
  [
    'BMW-11428575211', 'Фильтр масляный X5', 'MANN', 1650, 6, 'Фильтры',
    'Оригинальный номер 11 42 8 575 211', '11428575211', 'BMW', 'X5', 'BMW:X5:2018-2023:3.0d:AT', 'WBAKS410',
  ],
  [
    'LEX-04465', 'Колодки тормозные передние ES', 'TRW', 6200, 4, 'Тормозная система/Колодки',
    '', '04465-33480', 'Lexus', 'ES', 'Lexus:ES:2018-2023:2.5:CVT', 'JTHBK1GG',
  ],
  [
    'SKD-5Q0129620', 'Фильтр воздушный Octavia', 'MANN', 1100, 14, 'Фильтры',
    '', '5Q0129620', 'Skoda', 'Octavia', 'Skoda:Octavia:2013-2020:1.6:MT; Skoda:Octavia:2013-2020:1.6:AT', 'TMBAG7NE',
  ],
  [
    'MB-6510900051', 'Фильтр топливный E-Class', 'MANN', 2400, 5, 'Фильтры',
    '', '6510900051', 'Mercedes-Benz', 'E-Class', 'Mercedes-Benz:E-Class:2016-2023:2.0:AT', 'WDD2130AB',
  ],
  [
    'NSN-16546', 'Фильтр масляный X-Trail', 'MANN', 720, 22, 'Фильтры',
    '', '16546-7F000', 'Nissan', 'X-Trail', 'Nissan:X-Trail:2014-2021:2.0:CVT', 'JN1TANT3',
  ],
  [
    'REN-8200768913', 'Фильтр масляный Duster', 'MANN', 630, 17, 'Фильтры',
    '', '8200768913', 'Renault', 'Duster', 'Renault:Duster:2015-2021:2.0:MT; Renault:Duster:2015-2021:1.6:CVT', 'X7LHSRDJ',
  ],
  [
    'GEELY-1016050022', 'Фильтр масляный Coolray', 'MANN', 690, 11, 'Фильтры',
    '', '1016050022', 'Geely', 'Coolray', 'Geely:Coolray:2019-2023:1.5T:7DCT', 'Y4K8252S',
  ],
  [
    'HAVAL-0401501XEC01', 'Фильтр масляный Jolion', 'MANN', 640, 13, 'Фильтры',
    '', '0401501XEC01', 'Haval', 'Jolion', 'Haval:Jolion:2020+:1.5T:7DCT', 'LGWEF4A5',
  ],
  [
    'CHERY-101201005', 'Фильтр масляный Tiggo 7 Pro', 'MANN', 610, 16, 'Фильтры',
    '', '101201005', 'Chery', 'Tiggo 7 Pro', 'Chery:Tiggo 7 Pro:2020-2023:1.5T:CVT', 'LVVDB21B',
  ],
  [
    'AUD-8W0615301', 'Диск тормозной передний A4', 'Brembo', 5400, 3, 'Тормозная система/Диски',
    'Вентилируемый тормозной диск', '8W0615301', 'Audi', 'A4', 'Audi:A4:2016-2023:2.0:AT', 'WAUZZZF4',
  ],
  [
    'UNI-FILTER-1', 'Фильтр масляный универсальный', 'MANN', 750, 50, 'Фильтры',
    'Без указания применимости — не участвует в подборе по авто и VIN', 'W712/75', '', '', '', '',
  ],
];

const errorRows: unknown[][] = [
  ['BAD-PRICE', 'Товар с некорректной ценой', 'TRW', 'дорого', 1, 'Фильтры', '', '', '', '', '', ''],
  ['BAD-NAME', '', 'TRW', 100, 1, 'Фильтры', '', '', '', '', '', ''],
  ['BAD-STOCK', 'Товар с дробным остатком', 'TRW', 100, 1.5, 'Фильтры', '', '', '', '', '', ''],
  ['BAD-VIN', 'Товар с коротким VIN-префиксом', 'TRW', 100, 1, 'Фильтры', '', '', 'Toyota', 'Camry', '', 'JTN'],
  ['BAD-MOD', 'Товар с некорректной модификацией', 'TRW', 100, 1, 'Фильтры', '', '', 'Toyota', 'Camry', 'Camry без годов', ''],
  ['BAD-CAT', 'Товар без категории', 'TRW', 100, 1, '', '', '', '', '', '', ''],
  // дубль артикула: будет использована эта (последняя) строка, конфликт попадёт в отчёт
  ['TCM-04465', 'Колодки тормозные передние (обновлённая цена)', 'TRW', 4700, 10, 'Тормозная система/Колодки', 'Цена обновлена', '04465-33470', 'Toyota', 'Camry', 'Toyota:Camry:2018-2022:2.5:AT', 'JTNBE46K'],
];

function write(fileName: string, rows: unknown[][]) {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([HEADER, ...rows]);
  ws['!cols'] = [{ wch: 20 }, { wch: 44 }, { wch: 14 }, { wch: 10 }, { wch: 9 }, { wch: 30 }, { wch: 44 }, { wch: 18 }, { wch: 16 }, { wch: 16 }, { wch: 58 }, { wch: 24 }];
  XLSX.utils.book_append_sheet(wb, ws, 'Прайс');
  const file = path.join(outDir, fileName);
  XLSX.writeFile(wb, file);
  console.log(`Создан ${file} (${rows.length} строк)`);
}

write('sample-price.xlsx', validRows);
// В файле с ошибками первые 4 корректные строки + ошибочные + конфликтный дубль
write('sample-price-with-errors.xlsx', [
  ...validRows.slice(0, 4).map((r) => [...r]),
  errorRows[0],
  errorRows[1],
  errorRows[2],
  ...validRows.slice(4, 6).map((r) => [...r]),
  errorRows[3],
  errorRows[4],
  errorRows[5],
  errorRows[6],
]);
