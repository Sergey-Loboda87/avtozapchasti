import { describe, expect, it } from 'vitest';
import {
  normalizeChassisCode,
  normalizeVehicleIdText,
  parseFrameNumber,
  serialLengthHint,
} from '../src/services/bodyNumber.js';

describe('parseFrameNumber — номер кузова (frame / chassis number)', () => {
  it('разбирает КОД-СЕРИЯ', () => {
    expect(parseFrameNumber('NZE141-6012345')).toEqual({
      ok: true,
      value: { code: 'NZE141', serial: '6012345', prefix: null, normalized: 'NZE141-6012345' },
    });
    expect(parseFrameNumber('BNR34-001234')).toMatchObject({ ok: true, value: { code: 'BNR34', serial: '001234', prefix: null } });
    expect(parseFrameNumber('де3fs-12345')).toMatchObject({ ok: false }); // кириллица не допускается
    expect(parseFrameNumber('DE3FS-12345')).toMatchObject({ ok: true, value: { code: 'DE3FS', serial: '12345' } });
  });

  it('отбрасывает эмиссионный префикс (DBA, GF, E, 3BA …)', () => {
    expect(parseFrameNumber('DBA-NZE141-6012345')).toMatchObject({
      ok: true,
      value: { code: 'NZE141', serial: '6012345', prefix: 'DBA', normalized: 'NZE141-6012345' },
    });
    expect(parseFrameNumber('GF-JZA80-0012345')).toMatchObject({ ok: true, value: { code: 'JZA80', serial: '0012345', prefix: 'GF' } });
    expect(parseFrameNumber('3BA-ZRE172-1234567')).toMatchObject({ ok: true, value: { code: 'ZRE172', prefix: '3BA' } });
    // только код с префиксом (без серии)
    expect(parseFrameNumber('E-JZA80')).toMatchObject({ ok: true, value: { code: 'JZA80', serial: null, prefix: 'E' } });
  });

  it('принимает только код, пробелы и разные виды дефисов, нижний регистр', () => {
    expect(parseFrameNumber('JZA80')).toEqual({ ok: true, value: { code: 'JZA80', serial: null, prefix: null, normalized: 'JZA80' } });
    expect(parseFrameNumber(' bnr34 – 001234 ')).toMatchObject({ ok: true, value: { code: 'BNR34', serial: '001234' } });
    expect(parseFrameNumber('jn1\u3000azk10-123456')).toMatchObject({ ok: true, value: { code: 'JN1AZK10', serial: '123456' } });
  });

  it('отклоняет некорректные номера', () => {
    expect(parseFrameNumber('')).toMatchObject({ ok: false });
    expect(parseFrameNumber('A--B')).toMatchObject({ ok: false });
    expect(parseFrameNumber('-JZA80')).toMatchObject({ ok: false });
    expect(parseFrameNumber('ABCDEFGHIJKLMN-123456')).toMatchObject({ ok: false });
    expect(parseFrameNumber('JZA80-123456789')).toMatchObject({ ok: false }); // серия длиннее 8 цифр
    expect(parseFrameNumber('123456')).toMatchObject({ ok: false }); // только цифры без серии
    expect(parseFrameNumber('JZA80-ABC')).toMatchObject({ ok: false });
    expect(parseFrameNumber('A-B-C-D')).toMatchObject({ ok: false });
  });

  it('normalizeChassisCode возвращает канонический код для хранения в применимости', () => {
    expect(normalizeChassisCode('NZE141-6012345')).toBe('NZE141');
    expect(normalizeChassisCode('dba-nze141')).toBe('NZE141');
    expect(normalizeChassisCode('bnr34')).toBe('BNR34');
    expect(normalizeChassisCode('1')).toBeNull();
    expect(normalizeChassisCode('')).toBeNull();
  });

  it('normalizeVehicleIdText очищает строку', () => {
    expect(normalizeVehicleIdText('  dba‑nze141–6012345 ')).toBe('DBA-NZE141-6012345');
    expect(normalizeVehicleIdText('JTNBE46K9K3123456')).toBe('JTNBE46K9K3123456');
  });

  it('serialLengthHint предупреждает о нетипичной разрядности серии', () => {
    expect(serialLengthHint('Toyota', '6012345')).toBeNull();
    expect(serialLengthHint('Toyota', '601234')).toContain('7 цифр');
    expect(serialLengthHint('Nissan', '001234')).toBeNull();
    expect(serialLengthHint('Nissan', '0012345')).toContain('6 цифр');
    expect(serialLengthHint('Неизвестная', '123')).toBeNull();
    expect(serialLengthHint('Toyota', null)).toBeNull();
  });
});
