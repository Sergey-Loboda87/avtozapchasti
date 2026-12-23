import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadOneC77Snapshot, readDbfHeader, scanDbf, fieldText, fieldNumber } from '../src/services/oneC77.js';

interface TestField {
  name: string;
  type: 'C' | 'N' | 'D';
  length: number;
  decimals?: number;
}

/** Минимальный писатель DBF для тестов (формат 1С 7.7: OBJID дополняется до 6 байт + 3 пробела). */
function writeDbf(filePath: string, fields: TestField[], rows: Record<string, string | number>[]): void {
  const headerLength = 32 + fields.length * 32 + 1;
  const recordLength = 1 + fields.reduce((s, f) => s + f.length, 0);
  const header = Buffer.alloc(headerLength);
  header[0] = 0x03;
  header.writeUInt32LE(rows.length, 4);
  header.writeUInt16LE(headerLength, 8);
  header.writeUInt16LE(recordLength, 10);
  let off = 32;
  for (const f of fields) {
    header.write(f.name, off, 11, 'latin1');
    header[off + 11] = f.type.charCodeAt(0);
    header[off + 16] = f.length;
    header[off + 17] = f.decimals ?? 0;
    off += 32;
  }
  header[off] = 0x0d;
  const records = Buffer.alloc(rows.length * recordLength, 0x20);
  rows.forEach((row, i) => {
    const recStart = i * recordLength;
    records[recStart] = 0x20;
    let pos = recStart + 1;
    for (const f of fields) {
      const raw = row[f.name];
      let s: string;
      if (f.type === 'N') s = String(raw ?? 0).padStart(f.length, ' ');
      else if (f.name === 'OBJID') s = String(raw ?? '').padStart(6, ' ').slice(-6).padEnd(f.length, ' ');
      else s = String(raw ?? '').padEnd(f.length, ' ');
      records.write(s.slice(0, f.length), pos, f.length, 'latin1');
      pos += f.length;
    }
  });
  fs.writeFileSync(filePath, Buffer.concat([header, records]));
}

const dirs: string[] = [];
function makeBase(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'onec77-'));
  dirs.push(dir);

  writeDbf(
    path.join(dir, 'SC14.DBF'),
    [
      { name: 'ID', type: 'C', length: 9 },
      { name: 'PARENTID', type: 'C', length: 9 },
      { name: 'CODE', type: 'C', length: 7 },
      { name: 'DESCR', type: 'C', length: 100 },
      { name: 'ISFOLDER', type: 'N', length: 1 },
      { name: 'ISMARK', type: 'C', length: 1 },
      { name: 'VERSTAMP', type: 'C', length: 6 },
      { name: 'SP16', type: 'C', length: 100 },
      { name: 'SP56', type: 'C', length: 9 },
    ],
    [
      { ID: 'R1', PARENTID: '0', CODE: '', DESCR: 'Brand', ISFOLDER: 1, ISMARK: '', VERSTAMP: '', SP16: '', SP56: '' },
      { ID: 'L1', PARENTID: 'R1', CODE: '', DESCR: 'Folder', ISFOLDER: 1, ISMARK: '', VERSTAMP: '', SP16: '', SP56: '' },
      { ID: 'I1', PARENTID: 'L1', CODE: '001', DESCR: 'ART-1', ISFOLDER: 2, ISMARK: '', VERSTAMP: '', SP16: '12345-67890 OEM', SP56: '2' },
      { ID: 'I2', PARENTID: 'L1', CODE: '002', DESCR: 'ART-2', ISFOLDER: 2, ISMARK: '', VERSTAMP: '', SP16: '', SP56: '2' },
      { ID: 'I3', PARENTID: 'L1', CODE: '003', DESCR: 'DELETED', ISFOLDER: 2, ISMARK: '1', VERSTAMP: '', SP16: '', SP56: '2' },
    ],
  );

  writeDbf(
    path.join(dir, 'RG23.DBF'),
    [
      { name: 'PERIOD', type: 'D', length: 8 },
      { name: 'SP72', type: 'C', length: 9 },
      { name: 'SP24', type: 'C', length: 9 },
      { name: 'SP25', type: 'N', length: 11 },
      { name: 'SP26', type: 'N', length: 11, decimals: 2 },
      { name: 'SP27', type: 'N', length: 11, decimals: 2 },
    ],
    [
      { PERIOD: '20260101', SP72: '1', SP24: 'I1', SP25: 100, SP26: 0, SP27: 0 },
      { PERIOD: '20260201', SP72: '1', SP24: 'I1', SP25: 3, SP26: 0, SP27: 0 },
      { PERIOD: '20260201', SP72: '1', SP24: 'I2', SP25: 0, SP26: 0, SP27: 0 },
      { PERIOD: '20260201', SP72: '9', SP24: 'I1', SP25: 7, SP26: 0, SP27: 0 },
    ],
  );

  writeDbf(
    path.join(dir, 'SC38.DBF'),
    [
      { name: 'ID', type: 'C', length: 9 },
      { name: 'DESCR', type: 'C', length: 25 },
      { name: 'PARENTEXT', type: 'C', length: 9 },
      { name: 'ISMARK', type: 'C', length: 1 },
      { name: 'VERSTAMP', type: 'C', length: 6 },
      { name: 'SP49', type: 'C', length: 9 },
    ],
    [
      { ID: 'P1', DESCR: 'Retail', PARENTEXT: 'I1', ISMARK: '', VERSTAMP: '', SP49: '5' },
      { ID: 'P2', DESCR: 'Retail2', PARENTEXT: 'I1', ISMARK: '', VERSTAMP: '', SP49: '2' },
      { ID: 'P3', DESCR: 'Retail', PARENTEXT: 'I2', ISMARK: '', VERSTAMP: '', SP49: '5' },
    ],
  );

  writeDbf(
    path.join(dir, '1SCONST.DBF'),
    [
      { name: 'OBJID', type: 'C', length: 9 },
      { name: 'ID', type: 'C', length: 4 },
      { name: 'DATE', type: 'D', length: 8 },
      { name: 'PARTNO', type: 'N', length: 3 },
      { name: 'VALUE', type: 'C', length: 23 },
      { name: 'DOCID', type: 'C', length: 9 },
      { name: 'TIME', type: 'C', length: 6 },
      { name: 'ACTNO', type: 'N', length: 6 },
      { name: 'LINENO', type: 'N', length: 4 },
      { name: 'TVALUE', type: 'C', length: 3 },
    ],
    [
      { OBJID: 'P1', ID: '14', DATE: '20260101', PARTNO: 0, VALUE: '1400.00', DOCID: '0', TIME: '0', ACTNO: 0, LINENO: 0, TVALUE: '' },
      { OBJID: 'P1', ID: '14', DATE: '20260201', PARTNO: 0, VALUE: '1500.00', DOCID: '0', TIME: '0', ACTNO: 0, LINENO: 0, TVALUE: '' },
      { OBJID: 'P2', ID: '14', DATE: '20260201', PARTNO: 0, VALUE: '1800.00', DOCID: '0', TIME: '0', ACTNO: 0, LINENO: 0, TVALUE: '' },
      { OBJID: 'P3', ID: '14', DATE: '20260115', PARTNO: 0, VALUE: '700.00', DOCID: '0', TIME: '0', ACTNO: 0, LINENO: 0, TVALUE: '' },
      { OBJID: 'P1', ID: 'BK', DATE: '20260201', PARTNO: 0, VALUE: '1', DOCID: '0', TIME: '0', ACTNO: 0, LINENO: 0, TVALUE: '' },
    ],
  );
  return dir;
}

afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

describe('чтение базы 1С 7.7 (DBF)', () => {
  it('читает заголовок и записи DBF, пропускает удалённые', () => {
    const dir = makeBase();
    const header = readDbfHeader(path.join(dir, 'SC14.DBF'));
    expect(header.recordCount).toBe(5);
    const rows: Record<string, unknown>[] = [];
    scanDbf(header, (rec) => {
      const row: Record<string, unknown> = {};
      for (const f of header.fields) {
        row[f.name] = f.type === 'N' ? fieldNumber(rec, f) : fieldText(rec, f);
      }
      rows.push(row);
    });
    expect(rows).toHaveLength(5);
    expect(rows[2]).toMatchObject({ ID: 'I1', DESCR: 'ART-1', ISFOLDER: 2, SP16: '12345-67890 OEM' });
  });

  it('собирает номенклатуру, остатки и розничные цены', () => {
    const dir = makeBase();
    const snap = loadOneC77Snapshot(dir, { warehouses: ['1'] });
    expect(snap.period).toBe('20260201');
    expect(snap.items.map((i) => i.article).sort()).toEqual(['ART-1', 'ART-2']);
    const i1 = snap.items.find((i) => i.article === 'ART-1')!;
    expect(i1).toMatchObject({ name: 'Folder 12345-67890 OEM', brand: 'Brand', oem: '12345-67890 OEM' });
    expect(snap.stockByItem.get('I1')).toBe(3); // последний период, склад 1
    expect(snap.stockByItem.get('I2')).toBe(0);
    // цена: приоритет «Retail» (5) над «Retail2» (2); берётся последняя по дате
    expect(snap.priceByItem.get('I1')).toBe(1500);
    expect(snap.priceByItem.get('I2')).toBe(700);
    expect(snap.stats).toMatchObject({ totalItems: 2, itemsWithStock: 1, itemsWithPrice: 2 });
  });

  it('суммирует остатки по всем складам при warehouses="all"', () => {
    const dir = makeBase();
    const snap = loadOneC77Snapshot(dir, { warehouses: 'all' });
    expect(snap.stockByItem.get('I1')).toBe(10); // склад 1: 3 + склад 9: 7
  });
});
