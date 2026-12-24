import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';
import type { CatalogLink, SearchScheme, UnifiedSearchResult, UnifiedSearchVehicle } from '../types';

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
 * Правая колонка главной страницы: ввод номера кузова/VIN, ссылки на онлайн-каталоги
 * для выбранной модели и карточки схем узлов каталога.
 */
export function OnlineSchemesPanel({ vehicle, schemes = [], activeCategoryId = null, onSelectCategory }: Props) {
  const navigate = useNavigate();
  const [bodyNumber, setBodyNumber] = useState('');
  const [resolved, setResolved] = useState<UnifiedSearchResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const activeVehicle = vehicle ?? resolved?.vehicle ?? null;
  const activeSchemes = schemes.length ? schemes : (resolved?.schemes ?? []);
  const catalogs = activeVehicle?.catalogs?.length ? activeVehicle.catalogs : GENERIC_CATALOGS;
  const showSchemes = activeSchemes.length > 0 && (!!onSelectCategory || !!resolved);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const value = bodyNumber.trim();
    if (!value) return;
    setLoading(true);
    setError(null);
    try {
      const res = await api.unifiedSearch({ q: value, catalog: true, page: 1, limit: 1 });
      setResolved(res);
    } catch (err) {
      setResolved(null);
      setError(err instanceof Error ? err.message : 'Не удалось найти автомобиль по номеру кузова');
    } finally {
      setLoading(false);
    }
  };

  const onSchemeClick = (categoryId: number) => {
    if (onSelectCategory) {
      onSelectCategory(activeCategoryId === categoryId ? null : categoryId);
      return;
    }
    const value = bodyNumber.trim();
    if (!value) return;
    const sp = new URLSearchParams();
    sp.set('q', value);
    sp.set('catalog', '1');
    sp.set('category', String(categoryId));
    navigate(`/?${sp.toString()}`);
  };

  const groups = new Map<string, SearchScheme[]>();
  if (showSchemes) {
    for (const s of activeSchemes) {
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
          {activeVehicle
            ? 'Каталоги для выбранной модели — откроются в онлайн-каталоге:'
            : 'Введите номер кузова или VIN — откроем каталоги для выбранной модели:'}
        </p>

        {!vehicle && (
          <form className="online-schemes__form" onSubmit={submit}>
            <label className="field">
              <span className="field__label">Номер кузова или VIN</span>
              <input
                className="input"
                value={bodyNumber}
                onChange={(e) => setBodyNumber(e.target.value.slice(0, 40).toUpperCase())}
                placeholder="SF5-055089, NZE141-6012345"
                maxLength={40}
                autoComplete="off"
                spellCheck={false}
                aria-label="Номер кузова или VIN для каталога"
              />
            </label>
            <button type="submit" className="btn btn--primary btn--sm btn--block" disabled={loading || !bodyNumber.trim()}>
              {loading ? 'Ищем автомобиль…' : 'Найти каталог'}
            </button>
          </form>
        )}

        {error && (
          <div className="alert alert--error online-schemes__error" role="alert">
            {error}
          </div>
        )}

        {activeVehicle && (
          <div className="online-schemes__vehicle">
            Автомобиль: <strong>{activeVehicle.title || activeVehicle.input}</strong>
          </div>
        )}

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
                Выберите схему, чтобы открыть запчасти узла. Схем в каталоге: {activeSchemes.length}
              </div>
            </div>
            {onSelectCategory && activeCategoryId !== null && (
              <button type="button" className="btn btn--ghost btn--sm" onClick={() => onSelectCategory(null)}>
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
                        onClick={() => onSchemeClick(s.categoryId)}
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
