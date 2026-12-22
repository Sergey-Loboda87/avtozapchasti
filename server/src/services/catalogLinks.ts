/**
 * Ссылки на внешние онлайн-каталоги запчастей (EPC) для найденного автомобиля.
 *
 * Задача «по номеру кузова находить каталог и открывать его»: после разбора номера кузова
 * (frame) мы формируем прямые ссылки на каталоги, которые принимают номер кузова в URL:
 *  - Amayama: /en/find?q=<КОД-СЕРИЯ> — редиректит в оригинальный каталог нужной модели
 *    (проверено: JZA80-0012345 → Toyota Supra JZA80, NZE141-6012345 → Corolla Axio/Fielder NZE141,
 *    BNR34-001234 → Skyline BNR34; код без серии тоже открывает каталог поколения);
 *  - ARIMAS: /catalog/<марка>/?frame=<номер> — каталоги Toyota, Subaru, Nissan, Infiniti (Nissan),
 *    Mitsubishi, Honda, Mazda, Hino с поиском по номеру кузова (проверено: страницы марок 200);
 *  - Autocompas: /original-catalogs/?vin=<номер> — оригинальные каталоги по VIN/FRAME
 *    (редирект на /original-catalogs/<номер>/);
 *  - PartSouq: /en/search/all?q=<VIN или frame> — оригинальный каталог по VIN/номеру кузова;
 *  - JP Sheet — бесплатный декодер номера кузова (марка, модель, годы, двигатель).
 *
 * Важно: в ссылку передаётся канонический номер БЕЗ эмиссионного префикса (DBA-, ABA-, GF- …),
 * иначе Amayama не распознаёт номер.
 */

export interface CatalogLink {
  id: 'amayama' | 'arimas' | 'autocompas' | 'partsouq' | 'jpsheet';
  name: string;
  url: string;
  /** catalog — каталог запчастей; decoder — декодер номера кузова */
  kind: 'catalog' | 'decoder';
  /** Основной каталог (открывается большой кнопкой «Открыть каталог») */
  primary: boolean;
  description: string;
}

export interface CatalogLinkInput {
  kind: 'vin' | 'frame';
  /** Для VIN — VIN; для frame — код (без префикса) */
  query: string;
  /** Для frame: код кузова (без префикса и серии) */
  code?: string;
  /** Для frame: серийный номер (цифры) или null */
  serial?: string | null;
  /** Марка автомобиля (если известна) — для выбора раздела каталога ARIMAS */
  makeName?: string | null;
}

const ARIMAS_MAKE_SLUGS: Record<string, string> = {
  toyota: 'toyota',
  lexus: 'toyota',
  subaru: 'subaru',
  nissan: 'nissan',
  infiniti: 'nissan',
  mitsubishi: 'mitsubishi',
  honda: 'honda',
  mazda: 'mazda',
  hino: 'hino',
};

function arimasUrl(enc: string, makeName?: string | null): string {
  const key = String(makeName ?? '')
    .trim()
    .toLowerCase();
  const slug = ARIMAS_MAKE_SLUGS[key];
  return slug ? `https://arimas.ru/catalog/${slug}/?frame=${enc}` : 'https://arimas.ru/catalog/';
}

export function buildCatalogLinks(input: CatalogLinkInput): CatalogLink[] {
  if (input.kind === 'frame') {
    const frame = input.serial && input.code ? `${input.code}-${input.serial}` : (input.code ?? input.query).trim().toUpperCase();
    if (!frame) return [];
    const enc = encodeURIComponent(frame);
    return [
      {
        id: 'amayama',
        name: 'Amayama',
        url: `https://www.amayama.com/en/find?q=${enc}`,
        kind: 'catalog',
        primary: true,
        description:
          'Оригинальный онлайн-каталог Amayama (Toyota, Lexus, Nissan, Honda, Mitsubishi, Mazda, Subaru, Suzuki, Daihatsu и др.): откроется каталог запчастей для введённого номера кузова.',
      },
      {
        id: 'arimas',
        name: 'ARIMAS',
        url: arimasUrl(enc, input.makeName),
        kind: 'catalog',
        primary: false,
        description:
          'ARIMAS — каталоги Toyota, Subaru, Nissan, Infiniti, Mitsubishi, Honda, Mazda, Hino: схемы узлов и OEM-номера по номеру кузова.',
      },
      {
        id: 'autocompas',
        name: 'Autocompas',
        url: `https://www.autocompas.ru/original-catalogs/?vin=${enc}`,
        kind: 'catalog',
        primary: false,
        description: 'Autocompas — оригинальные каталоги по VIN/FRAME и подбор аналогов.',
      },
      {
        id: 'partsouq',
        name: 'PartSouq',
        url: `https://partsouq.com/en/search/all?q=${enc}`,
        kind: 'catalog',
        primary: false,
        description: 'PartSouq — оригинальный каталог запчастей по VIN или номеру кузова (frame).',
      },
      {
        id: 'jpsheet',
        name: 'JP Sheet',
        url: `https://jpsheet.com/chassis-decoder/?q=${enc}`,
        kind: 'decoder',
        primary: false,
        description: 'Бесплатный декодер номера кузова: марка, модель, поколение, годы, двигатель.',
      },
    ];
  }

  const vin = input.query.trim().toUpperCase();
  if (!vin) return [];
  const enc = encodeURIComponent(vin);
  return [
    {
      id: 'amayama',
      name: 'Amayama',
      url: `https://www.amayama.com/en/find?q=${enc}`,
      kind: 'catalog',
      primary: true,
      description: 'Оригинальный онлайн-каталог Amayama: поиск запчастей по VIN.',
    },
    {
      id: 'arimas',
      name: 'ARIMAS',
      url: arimasUrl(enc, input.makeName),
      kind: 'catalog',
      primary: false,
      description: 'ARIMAS — каталоги японских марок с поиском по VIN/номеру кузова: схемы узлов и OEM-номера.',
    },
    {
      id: 'autocompas',
      name: 'Autocompas',
      url: `https://www.autocompas.ru/original-catalogs/?vin=${enc}`,
      kind: 'catalog',
      primary: false,
      description: 'Autocompas — оригинальные каталоги по VIN/FRAME и подбор аналогов.',
    },
    {
      id: 'partsouq',
      name: 'PartSouq',
      url: `https://partsouq.com/en/search/all?q=${enc}`,
      kind: 'catalog',
      primary: false,
      description: 'PartSouq — оригинальный каталог запчастей по VIN: марка, модель, комплектация, каталог деталей.',
    },
  ];
}
