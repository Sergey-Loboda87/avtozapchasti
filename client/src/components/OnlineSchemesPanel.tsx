import type { CatalogLink, SearchScheme, UnifiedSearchVehicle } from '../types';

interface Props {
  vehicle?: UnifiedSearchVehicle | null;
  schemes?: SearchScheme[];
  activeCategoryId?: number | null;
  onSelectCategory?: (categoryId: number | null) => void;
}

/** Ссылки на онлайн-каталоги со схемами, пока автомобиль не выбран. */
const GENERIC_CATALOGS: CatalogLink[] = [
  {
    id: 'amayama',
    name: 'Amayama',
    url: 'https://www.amayama.com/',
    kind: 'catalog',
    primary: true,
    description: 'Оригинальный онлайн-каталог Amayama — схемы узлов и номера деталей',
  },
  {
    id: 'arimas',
    name: 'ARIMAS',
    url: 'https://arimas.ru/catalog/',
    kind: 'catalog',
    primary: false,
    description: 'Оригинальные каталоги ARIMAS со схемами узлов',
  },
  {
    id: 'autocompas',
    name: 'Autocompas',
    url: 'https://www.autocompas.ru/original-catalogs/',
    kind: 'catalog',
    primary: false,
    description: 'Оригинальные каталоги Autocompas',
  },
  {
    id: 'partsouq',
    name: 'PartSouq',
    url: 'https://partsouq.com/',
    kind: 'catalog',
    primary: false,
    description: 'Онлайн-каталог PartSouq со схемами узлов',
  },
  {
    id: 'jpsheet',
    name: 'JP Sheet',
    url: 'https://jpsheet.com/',
    kind: 'decoder',
    primary: false,
    description: 'Декодер японских номеров кузова JP Sheet',
  },
];

/**
 * Правая колонка главной страницы: схемы узлов из онлайн-каталогов и карточки схем узлов каталога.
 * Показывается и на главной без запроса, и рядом с результатами подбора.
 */
export function OnlineSchemesPanel({ vehicle, schemes = [], activeCategoryId = null, onSelectCategory }: Props) {
  const catalogs = vehicle?.catalogs?.length ? vehicle.catalogs : GENERIC_CATALOGS;
  const showSchemes = schemes.length > 0 && !!onSelectCategory;

  const groups = new Map<string, SearchScheme[]>();
  if (showSchemes) {
    for (const s of schemes) {
      const g = s.groupName || 'Каталог';
      const list = groups.get(g);
      if (list) list.push(s);
      else groups.set(g, [s]);
    }
  }

  return (
    <div className="online-schemes">
      <div className="online-schemes__block">
        <h3>Схемы узлов из онлайн-каталога</h3>
        <p className="muted">
          {vehicle
            ? 'Оригинальные схемы узлов и номера деталей откроются в онлайн-каталоге:'
            : 'Введите номер кузова или VIN в поле «Каталоги» — появятся схемы узлов и детали для вашего автомобиля. Онлайн-каталоги:'}
        </p>
        <div className="online-schemes__catalogs">
          {catalogs.map((c) => (
            <a
              key={c.id}
              className={`btn btn--sm btn--block ${c.primary ? 'btn--primary' : 'btn--ghost'}`}
              href={c.url}
              target="_blank"
              rel="noopener noreferrer"
              title={c.description}
            >
              {c.kind === 'decoder' ? 'Декодер: ' : ''}
              {c.name} ↗
            </a>
          ))}
        </div>
      </div>

      {showSchemes && (
        <section className="schemes" aria-label="Схемы узлов каталога">
          <div className="schemes__head">
            <div>
              <h3>Каталог запчастей — схемы узлов</h3>
              <div className="muted">
                Выберите схему, чтобы показать запчасти узла. Схем в каталоге: {schemes.length}
              </div>
            </div>
            {activeCategoryId !== null && (
              <button type="button" className="btn btn--ghost btn--sm" onClick={() => onSelectCategory!(null)}>
                Все схемы
              </button>
            )}
          </div>
          <div className="schemes__groups">
            {[...groups.entries()].map(([groupName, list]) => (
              <div key={groupName} className="schemes__group">
                <div className="schemes__group-title">{groupName}</div>
                <div className="schemes__grid">
                  {list.map((s) => {
                    const active = activeCategoryId === s.categoryId;
                    return (
                      <button
                        key={s.categoryId}
                        type="button"
                        className={`scheme-card${active ? ' scheme-card--active' : ''}`}
                        aria-pressed={active}
                        title={s.name}
                        onClick={() => onSelectCategory!(active ? null : s.categoryId)}
                      >
                        <span className="scheme-card__img">
                          {s.imageUrl ? (
                            <img src={s.imageUrl} alt="" loading="lazy" />
                          ) : (
                            <span className="scheme-card__ph">Схема</span>
                          )}
                        </span>
                        <span className="scheme-card__name">{s.name}</span>
                        <span className="scheme-card__count">{s.count} шт.</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
