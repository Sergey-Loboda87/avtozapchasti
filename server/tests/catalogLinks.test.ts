import { describe, expect, it } from 'vitest';
import { buildCatalogLinks } from '../src/services/catalogLinks.js';

describe('buildCatalogLinks — ссылки на внешние онлайн-каталоги', () => {
  it('номер кузова: основная ссылка — Amayama с каноническим номером КОД-СЕРИЯ', () => {
    const links = buildCatalogLinks({ kind: 'frame', query: 'NZE141-6012345', code: 'NZE141', serial: '6012345' });
    expect(links.map((l) => l.id)).toEqual(['amayama', 'arimas', 'autocompas', 'partsouq', 'jpsheet']);
    expect(links[0]).toMatchObject({
      id: 'amayama',
      name: 'Amayama',
      url: 'https://www.amayama.com/en/find?q=NZE141-6012345',
      kind: 'catalog',
      primary: true,
    });
    expect(links[1]).toMatchObject({
      id: 'arimas',
      name: 'ARIMAS',
      url: 'https://arimas.ru/catalog/',
      kind: 'catalog',
      primary: false,
    });
    expect(links[2]).toMatchObject({
      id: 'autocompas',
      name: 'Autocompas',
      url: 'https://www.autocompas.ru/original-catalogs/?vin=NZE141-6012345',
      kind: 'catalog',
      primary: false,
    });
    expect(links[3]).toMatchObject({
      id: 'partsouq',
      url: 'https://partsouq.com/en/search/all?q=NZE141-6012345',
      kind: 'catalog',
      primary: false,
    });
    expect(links[4]).toMatchObject({
      id: 'jpsheet',
      url: 'https://jpsheet.com/chassis-decoder/?q=NZE141-6012345',
      kind: 'decoder',
      primary: false,
    });
  });

  it('ARIMAS: ссылка на раздел марки, если марка известна (Infiniti → nissan)', () => {
    const toyota = buildCatalogLinks({
      kind: 'frame',
      query: 'NZE141-6012345',
      code: 'NZE141',
      serial: '6012345',
      makeName: 'Toyota',
    });
    expect(toyota.find((l) => l.id === 'arimas')?.url).toBe('https://arimas.ru/catalog/toyota/?frame=NZE141-6012345');

    const nissan = buildCatalogLinks({ kind: 'frame', query: 'BNR34', code: 'BNR34', serial: null, makeName: 'Nissan' });
    expect(nissan.find((l) => l.id === 'arimas')?.url).toBe('https://arimas.ru/catalog/nissan/?frame=BNR34');

    const infiniti = buildCatalogLinks({ kind: 'frame', query: 'BNR34', code: 'BNR34', serial: null, makeName: 'Infiniti' });
    expect(infiniti.find((l) => l.id === 'arimas')?.url).toBe('https://arimas.ru/catalog/nissan/?frame=BNR34');

    const other = buildCatalogLinks({ kind: 'frame', query: 'BNR34', code: 'BNR34', serial: null, makeName: 'Kia' });
    expect(other.find((l) => l.id === 'arimas')?.url).toBe('https://arimas.ru/catalog/');
  });

  it('номер кузова без серии и без эмиссионного префикса (префикс не попадает в ссылку)', () => {
    expect(buildCatalogLinks({ kind: 'frame', query: 'BNR34', code: 'BNR34', serial: null })[0].url).toBe(
      'https://www.amayama.com/en/find?q=BNR34',
    );
    // query может содержать мусор/префикс — ссылка строится из канонического code/serial
    expect(buildCatalogLinks({ kind: 'frame', query: 'DBA-NZE141-6012345', code: 'NZE141', serial: '6012345' })[0].url).toBe(
      'https://www.amayama.com/en/find?q=NZE141-6012345',
    );
  });

  it('VIN: Amayama, ARIMAS, Autocompas и PartSouq по VIN, декодер JP Sheet не предлагается', () => {
    const links = buildCatalogLinks({ kind: 'vin', query: 'jtnbe46k9k3123456' });
    expect(links.map((l) => l.id)).toEqual(['amayama', 'arimas', 'autocompas', 'partsouq']);
    expect(links[0].url).toBe('https://www.amayama.com/en/find?q=JTNBE46K9K3123456');
    expect(links[1].url).toBe('https://arimas.ru/catalog/');
    expect(links[2].url).toBe('https://www.autocompas.ru/original-catalogs/?vin=JTNBE46K9K3123456');
    expect(links[3].url).toBe('https://partsouq.com/en/search/all?q=JTNBE46K9K3123456');
    expect(links[0].primary).toBe(true);
  });

  it('пустой ввод — пустой список', () => {
    expect(buildCatalogLinks({ kind: 'vin', query: '  ' })).toEqual([]);
    expect(buildCatalogLinks({ kind: 'frame', query: '', code: '', serial: null })).toEqual([]);
  });
});
