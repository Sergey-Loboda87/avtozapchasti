/**
 * Чтение файловой базы 1С:Предприятие 7.7 (DBF-таблицы) для синхронизации каталога магазина.
 *
 * Проверено на базе «Арзамазов старый» (конфигурация с Trade.dll, 1Cv7.DD):
 *  - SC14.DBF  — справочник «Номенклатура»: DESCR = артикул/наименование позиции,
 *                PARENTID — группа, ISFOLDER (1 — группа), ISMARK — пометка удаления,
 *                SP16 — OEM/примечание (входит в наименование товара в прайсе);
 *  - RG23.DBF  — регистр «Склад» (итоги по периодам): PERIOD, SP72 — склад, SP24 — номенклатура,
 *                SP25 — количество (остаток на конец периода);
 *  - SC38.DBF  — справочник «Цены» (подчинён номенклатуре): PARENTEXT — номенклатура,
 *                SP49 — вид цены (SC41: 1 Реализация, 2 Розница, 5 Розничная …);
 *  - 1SCONST.DBF — история значений реквизитов: для записи «Цены» (OBJID = ID из SC38), реквизит «14» —
 *                значение цены (последнее по дате); 17,5 млн записей, читается потоково.
 *
 * Для действующей номенклатуры наименование в прайсе = «папка-родитель + SP16 (OEM)»,
 * бренд = корневая группа, остаток = склад «Основной склад» (id 1) на последний период RG23.
 */
import fs from 'node:fs';
import path from 'node:path';

export interface DbfField {
  name: string;
  type: string;
  length: number;
  decimals: number;
  offset: number;
}

export interface DbfHeader {
  filePath: string;
  recordCount: number;
  headerLength: number;
  recordLength: number;
  fields: DbfField[];
  fieldMap: Map<string, DbfField>;
}

export function readDbfHeader(filePath: string): DbfHeader {
  const fd = fs.openSync(filePath, 'r');
  try {
    const b = Buffer.alloc(32);
    fs.readSync(fd, b, 0, 32, 0);
    const recordCount = b.readUInt32LE(4);
    const headerLength = b.readUInt16LE(8);
    const recordLength = b.readUInt16LE(10);
    const fb = Buffer.alloc(Math.max(0, headerLength - 32));
    fs.readSync(fd, fb, 0, fb.length, 32);
    const fields: DbfField[] = [];
    let offset = 1; // байт признака удаления записи
    for (let o = 0; o < fb.length - 1; o += 32) {
      if (fb[o] === 0x0d) break;
      const name = fb
        .subarray(o, o + 11)
        .toString('latin1')
        .replace(/\0.*$/, '')
        .trim();
      const type = String.fromCharCode(fb[o + 11]);
      const length = fb[o + 16];
      const decimals = fb[o + 17];
      fields.push({ name, type, length, decimals, offset });
      offset += length;
    }
    return {
      filePath,
      recordCount,
      headerLength,
      recordLength,
      fields,
      fieldMap: new Map(fields.map((f) => [f.name, f])),
    };
  } finally {
    fs.closeSync(fd);
  }
}

/** Потоковый обход записей DBF (пачками), удалённые записи пропускаются. */
export function scanDbf(
  header: DbfHeader,
  visitor: (record: Buffer, index: number) => void,
  opts: { start?: number; count?: number; chunkRecords?: number } = {},
): void {
  const start = opts.start ?? 0;
  const count = Math.min(opts.count ?? Math.max(0, header.recordCount - start), Math.max(0, header.recordCount - start));
  if (count <= 0) return;
  const chunkRecords = opts.chunkRecords ?? 50000;
  const fd = fs.openSync(header.filePath, 'r');
  try {
    const buf = Buffer.alloc(Math.min(chunkRecords, count) * header.recordLength);
    let done = 0;
    while (done < count) {
      const n = Math.min(chunkRecords, count - done);
      const bytes = n * header.recordLength;
      let read = 0;
      while (read < bytes) {
        const got = fs.readSync(fd, buf, read, bytes - read, header.headerLength + (start + done) * header.recordLength + read);
        if (!got) break;
        read += got;
      }
      const gotRecords = Math.floor(read / header.recordLength);
      for (let i = 0; i < gotRecords; i++) {
        const off = i * header.recordLength;
        if (buf[off] === 0x2a) continue; // удалённая запись
        visitor(buf.subarray(off, off + header.recordLength), start + done + i);
      }
      if (gotRecords < n) break;
      done += n;
    }
  } finally {
    fs.closeSync(fd);
  }
}

const cp1251 = new TextDecoder('windows-1251');

function fieldRaw(rec: Buffer, f: DbfField): Buffer {
  return rec.subarray(f.offset, f.offset + f.length);
}

/** Строковое поле DBF: обрезаются хвостовые пробелы/NUL, декодируется windows-1251. */
export function fieldText(rec: Buffer, f: DbfField): string {
  const raw = fieldRaw(rec, f);
  let end = raw.length;
  while (end > 0 && (raw[end - 1] === 0 || raw[end - 1] === 0x20)) end--;
  return cp1251.decode(raw.subarray(0, end));
}

/** Служебный идентификатор (ASCII, выровнен пробелами справа/слева). */
function fieldRef(rec: Buffer, f: DbfField): string {
  return fieldRaw(rec, f).toString('latin1').trim();
}

export function fieldNumber(rec: Buffer, f: DbfField): number | null {
  const s = fieldRaw(rec, f).toString('latin1').trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

export interface OneC77Item {
  id: string;
  article: string;
  name: string;
  brand: string;
  oem: string;
  folderPath: string;
  unit: string;
  code: string;
}

export interface OneC77SnapshotOptions {
  /** Склады для остатков: ['1'] — основной склад; 'all' — сумма по всем складам */
  warehouses?: string[] | 'all';
  /** Включать всю номенклатуру (даже с нулевым остатком); по умолчанию только с остатком (фильтр в скрипте) */
  allItems?: boolean;
  /** Приоритет видов цен из SC41 (по умолчанию «Розничная» → «Розница» → …) */
  priceTypeIds?: string[];
  onProgress?: (message: string) => void;
}

export interface OneC77Snapshot {
  baseDir: string;
  period: string | null;
  warehouses: string[] | 'all';
  items: OneC77Item[];
  stockByItem: Map<string, number>;
  priceByItem: Map<string, number>;
  stats: {
    totalItems: number;
    itemsWithStock: number;
    itemsWithPrice: number;
    zeroStock: number;
    priceRows: number;
    priceValues: number;
  };
}

const PRICE_VALUE_FIELD_ID = '14';
const PRICE_FALLBACK_TYPES = ['5', '2', '1', '7', '4']; // Розничная, Розница, Реализация, Оптовая цена, Оптовая

function normSpaces(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}

export function loadOneC77Snapshot(baseDir: string, opts: OneC77SnapshotOptions = {}): OneC77Snapshot {
  const progress = opts.onProgress ?? (() => undefined);
  const warehouses = opts.warehouses ?? ['1'];
  const priceTypeIds = opts.priceTypeIds ?? PRICE_FALLBACK_TYPES;

  if (!fs.existsSync(baseDir)) throw new Error(`Папка базы 1С 7.7 не найдена: ${baseDir}`);

  // 1. Номенклатура (SC14)
  progress('Чтение номенклатуры (SC14.DBF)…');
  type RawItem = {
    id: string;
    parentId: string;
    descr: string;
    isFolder: boolean;
    isMarked: boolean;
    oem: string;
    unit: string;
    code: string;
  };
  const sc14 = readDbfHeader(path.join(baseDir, 'SC14.DBF'));
  const rawById = new Map<string, RawItem>();
  const fId = sc14.fieldMap.get('ID')!;
  const fParent = sc14.fieldMap.get('PARENTID')!;
  const fDescr = sc14.fieldMap.get('DESCR')!;
  const fIsFolder = sc14.fieldMap.get('ISFOLDER')!;
  const fIsMark = sc14.fieldMap.get('ISMARK')!;
  const fOem = sc14.fieldMap.get('SP16')!;
  const fUnit = sc14.fieldMap.get('SP56')!;
  const fCode = sc14.fieldMap.get('CODE')!;
  scanDbf(sc14, (rec) => {
    const id = fieldRef(rec, fId);
    if (!id) return;
    rawById.set(id, {
      id,
      parentId: fieldRef(rec, fParent),
      descr: normSpaces(fieldText(rec, fDescr)),
      isFolder: fieldNumber(rec, fIsFolder) === 1,
      isMarked: fieldRef(rec, fIsMark) !== '',
      oem: normSpaces(fieldText(rec, fOem)),
      unit: fieldRef(rec, fUnit),
      code: fieldRef(rec, fCode),
    });
  });

  const folderCache = new Map<string, { leaf: string; root: string; path: string }>();
  function folderInfo(parentId: string): { leaf: string; root: string; path: string } {
    const cached = folderCache.get(parentId);
    if (cached) return cached;
    const nearestFirst: string[] = [];
    let cur = rawById.get(parentId);
    let guard = 0;
    while (cur && cur.isFolder && guard++ < 50) {
      nearestFirst.push(cur.descr);
      cur = rawById.get(cur.parentId);
    }
    const info = {
      leaf: nearestFirst[0] ?? '',
      root: nearestFirst[nearestFirst.length - 1] ?? '',
      path: [...nearestFirst].reverse().join(' / '),
    };
    folderCache.set(parentId, info);
    return info;
  }

  const items: OneC77Item[] = [];
  for (const r of rawById.values()) {
    if (r.isFolder || r.isMarked || !r.descr) continue;
    const folder = folderInfo(r.parentId);
    const name = normSpaces(`${folder.leaf ? `${folder.leaf} ` : ''}${r.oem}`) || r.descr;
    items.push({
      id: r.id,
      article: r.descr,
      name,
      brand: folder.root || folder.leaf || 'Без бренда',
      oem: r.oem,
      folderPath: folder.path,
      unit: r.unit,
      code: r.code,
    });
  }
  const itemIds = new Set(items.map((i) => i.id));

  // 2. Остатки (RG23): последний период, склады
  progress('Чтение остатков (RG23.DBF)…');
  const rg23 = readDbfHeader(path.join(baseDir, 'RG23.DBF'));
  const fPeriod = rg23.fieldMap.get('PERIOD')!;
  const fWh = rg23.fieldMap.get('SP72')!;
  const fNom = rg23.fieldMap.get('SP24')!;
  const fQty = rg23.fieldMap.get('SP25')!;
  let maxPeriod = '';
  let latestRows = new Map<string, number>(); // itemId + '\0' + wh -> qty (последний период)
  scanDbf(
    rg23,
    (rec) => {
      const period = fieldRaw(rec, fPeriod).toString('latin1');
      if (!period) return;
      if (period > maxPeriod) {
        maxPeriod = period;
        latestRows = new Map();
      }
      if (period !== maxPeriod) return;
      const wh = fieldRef(rec, fWh);
      const id = fieldRef(rec, fNom);
      if (!id || !itemIds.has(id)) return;
      const qty = fieldNumber(rec, fQty) ?? 0;
      const key = `${id}\u0000${wh}`;
      latestRows.set(key, (latestRows.get(key) ?? 0) + qty);
    },
    { chunkRecords: 100000 },
  );
  const stockByItem = new Map<string, number>();
  for (const [key, qty] of latestRows) {
    const sep = key.indexOf('\u0000');
    const id = key.slice(0, sep);
    const wh = key.slice(sep + 1);
    if (warehouses !== 'all' && !warehouses.includes(wh)) continue;
    stockByItem.set(id, (stockByItem.get(id) ?? 0) + qty);
  }

  // 3. Цены (SC38 + 1SCONST)
  progress('Чтение справочника цен (SC38.DBF)…');
  const sc38 = readDbfHeader(path.join(baseDir, 'SC38.DBF'));
  const fPriceId = sc38.fieldMap.get('ID')!;
  const fPriceParent = sc38.fieldMap.get('PARENTEXT')!;
  const fPriceType = sc38.fieldMap.get('SP49')!;
  const fPriceMark = sc38.fieldMap.get('ISMARK')!;
  const targetRows = new Map<string, { itemId: string; typeId: string }>();
  scanDbf(sc38, (rec) => {
    if (fieldRef(rec, fPriceMark) !== '') return;
    const itemId = fieldRef(rec, fPriceParent);
    if (!itemIds.has(itemId)) return;
    const typeId = fieldRef(rec, fPriceType);
    if (!priceTypeIds.includes(typeId)) return;
    const rowId = fieldRef(rec, fPriceId);
    if (rowId) targetRows.set(rowId, { itemId, typeId });
  });

  const const1 = readDbfHeader(path.join(baseDir, '1SCONST.DBF'));
  progress(`Чтение значений цен (1SCONST.DBF, записей: ${const1.recordCount})…`);
  const fObjId = const1.fieldMap.get('OBJID')!;
  const fValId = const1.fieldMap.get('ID')!;
  const fDate = const1.fieldMap.get('DATE')!;
  const fValue = const1.fieldMap.get('VALUE')!;
  // ID объекта в 1SCONST — 9-байтовое поле: 4-символьный код прижат к левому краю первых 6 байт
  // ("     24U7" + 3 байта выравнивания). Ключ по uint32 (rec[offset+2..offset+5]) ускоряет скан 17,5 млн записей.
  const targetByInt = new Map<number, { rowId: string; itemId: string; typeId: string }>();
  for (const [rowId, info] of targetRows) {
    // 4-символьный код прижат к правому краю 6-байтовой части поля OBJID (последние 4 из 6 байт)
    const k = Buffer.from(rowId.padStart(6, ' '), 'latin1');
    targetByInt.set(k.readUInt32BE(2), { rowId, ...info });
  }
  const latestValues = new Map<string, { date: string; order: number; value: number }>();
  let scanned = 0;
  scanDbf(
    const1,
    (rec, idx) => {
      const target = targetByInt.get(rec.readUInt32BE(fObjId.offset + 2));
      if (!target) return;
      const id = fieldRef(rec, fValId);
      if (id !== PRICE_VALUE_FIELD_ID) return;
      const rawVal = fieldText(rec, fValue).replace(',', '.').trim();
      const value = Number(rawVal);
      if (!rawVal || !Number.isFinite(value)) return;
      const date = fieldRaw(rec, fDate).toString('latin1');
      const prev = latestValues.get(target.rowId);
      if (!prev || date > prev.date || (date === prev.date && idx >= prev.order)) {
        latestValues.set(target.rowId, { date, order: idx, value });
      }
      scanned++;
    },
    { chunkRecords: 100000 },
  );

  const priceByItemRaw = new Map<string, { typeId: string; value: number }>();
  for (const [rowId, info] of targetRows) {
    const v = latestValues.get(rowId);
    if (!v) continue;
    const cur = priceByItemRaw.get(info.itemId);
    const curRank = cur ? priceTypeIds.indexOf(cur.typeId) : Number.MAX_SAFE_INTEGER;
    const rank = priceTypeIds.indexOf(info.typeId);
    if (!cur || rank < curRank) priceByItemRaw.set(info.itemId, { typeId: info.typeId, value: v.value });
  }
  const priceByItem = new Map<string, number>();
  for (const [id, p] of priceByItemRaw) priceByItem.set(id, p.value);

  const stats = {
    totalItems: items.length,
    itemsWithStock: 0,
    itemsWithPrice: 0,
    zeroStock: 0,
    priceRows: targetRows.size,
    priceValues: latestValues.size,
  };
  for (const it of items) {
    const st = stockByItem.get(it.id) ?? 0;
    if (st !== 0) stats.itemsWithStock++;
    else stats.zeroStock++;
    if (priceByItem.has(it.id)) stats.itemsWithPrice++;
  }
  progress(`Готово: номенклатуры ${stats.totalItems}, с остатком ${stats.itemsWithStock}, с ценой ${stats.itemsWithPrice}, период ${maxPeriod}.`);

  return {
    baseDir,
    period: maxPeriod || null,
    warehouses,
    items,
    stockByItem,
    priceByItem,
    stats,
  };
}
