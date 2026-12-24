import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useCart } from '../store/cart';
import { CategoryTree } from './CategoryTree';
import type { CategoryNode, SearchScheme, UnifiedSearchItem, UnifiedSearchResult, UnifiedSearchVehicle } from '../types';
import { formatPrice } from '../utils';

const PAGE_SIZE = 24;
const BRAND_PREVIEW = 9;
const EXAMPLES = ['20310FC000', 'SF5-055089', '12361-21100', 'колодки тормозные'];

function Availability({ stock }: { stock: number }) {
  if (stock > 0) return <span className="rsearch-avail rsearch-avail--in">В наличии · {stock} шт.</span>;
  return <span className="rsearch-avail rsearch-avail--out">Нет в наличии</span>;
}

function SearchResultRow({ item }: { item: UnifiedSearchItem }) {
  const cart = useCart();
  const [analogsOpen, setAnalogsOpen] = useState(false);
  const [added, setAdded] = useState(false);

  const onAdd = () => {
    cart.add(item, 1);
    setAdded(true);
    window.setTimeout(() => setAdded(false), 1200);
  };

  return (
    <>
      <div className="rsearch-row">
        <div className="rsearch-cell rsearch-cell--brand" data-label="Бренд">
          <span className="rsearch-brand">{item.brandName}</span>
        </div>
        <div className="rsearch-cell rsearch-cell--main">
          <div className="rsearch-article-line">
            <Link to={`/product/${item.id}`} className="rsearch-article">
              {item.article}
            </Link>
            {item.matchSource === 'candidate' && <span className="badge badge--warn rsearch-badge">Возможное совпадение</span>}
          </div>
          <Link to={`/product/${item.id}`} className="rsearch-name">
            {item.name}
          </Link>
          {item.matchedNumbers.length > 0 && item.matchType !== 'vehicle' && (
            <div className="rsearch-match-note">Совпадение по номеру: {item.matchedNumbers.slice(0, 4).join(', ')}</div>
          )}
          {item.analogCount > 0 && (
            <button
              type="button"
              className="rsearch-analogs-toggle"
              aria-expanded={analogsOpen}
              onClick={() => setAnalogsOpen((v) => !v)}
            >
              {analogsOpen ? 'Свернуть аналоги' : `Есть аналоги: ${item.analogCount}`}
            </button>
          )}
        </div>
        <div className="rsearch-cell rsearch-cell--price" data-label="Цена">
          <span className="rsearch-price">{formatPrice(item.price)}</span>
        </div>
        <div className="rsearch-cell rsearch-cell--avail" data-label="Наличие">
          <Availability stock={item.stock} />
          <button
            type="button"
            className={`btn btn--primary btn--sm rsearch-add-btn${added ? ' btn--added' : ''}`}
            disabled={item.stock <= 0}
            onClick={onAdd}
            title="Добавить в корзину"
          >
            {added ? 'Добавлено ✓' : 'В корзину'}
          </button>
        </div>
      </div>
      {analogsOpen && item.analogs.length > 0 && (
        <div className="rsearch-analog-list">
          <div className="rsearch-analog-list__title">Аналоги товара {item.article}</div>
          {item.analogs.map((a) => (
            <div key={a.id} className="rsearch-analog">
              <span className="rsearch-analog__brand">{a.brandName}</span>
              <Link to={`/product/${a.id}`} className="rsearch-analog__article">
                {a.article}
              </Link>
              <Link to={`/product/${a.id}`} className="rsearch-analog__name">
                {a.name}
              </Link>
              <span className="rsearch-analog__price">{formatPrice(a.price)}</span>
              <Availability stock={a.stock} />
            </div>
          ))}
        </div>
      )}
    </>
  );
}

/** Таблица результатов в стиле Росско: группы по наличию, колонки Бренд / Артикул-Наименование / Цена / Наличие. */
function ResultTable({ items }: { items: UnifiedSearchItem[] }) {
  const inStock = items.filter((i) => i.stock > 0);
  const outStock = items.filter((i) => i.stock <= 0);
  const groups = [
    { key: 'in', title: 'В наличии', items: inStock },
    { key: 'out', title: 'Нет в наличии', items: outStock },
  ].filter((g) => g.items.length > 0);

  return (
    <div className="rsearch-tables">
      {groups.map((g) => (
        <section key={g.key} className="rsearch-table-card card card--flat" aria-label={g.title}>
          <div className="rsearch-group-title">
            {g.title} <span className="rsearch-group-count">{g.items.length}</span>
          </div>
          <div className="rsearch-row rsearch-row--head" aria-hidden="true">
            <div>Бренд</div>
            <div>Артикул / Наименование</div>
            <div>Цена</div>
            <div>Наличие</div>
          </div>
          {g.items.map((item) => (
            <SearchResultRow key={item.id} item={item} />
          ))}
        </section>
      ))}
    </div>
  );
}

function VehicleBanner({
  vehicle,
  onChooseChassis,
  onChooseMod,
}: {
  vehicle: UnifiedSearchVehicle;
  onChooseChassis: (id: number) => void;
  onChooseMod: (id: number) => void;
}) {
  const isFrame = vehicle.kind === 'frame';
  const idLabel = isFrame ? `Номер кузова ${vehicle.input}` : `VIN ${vehicle.input}`;
  const notes =
    vehicle.status === 'resolved'
      ? vehicle.notes.filter((n) => !n.startsWith('Источник данных') && !n.startsWith('Код кузова '))
      : vehicle.notes;

  return (
    <div className={`rsearch-vehicle card card--flat rsearch-vehicle--${vehicle.status}`}>
      <div className="rsearch-vehicle__head">
        <span className="rsearch-vehicle__label">{idLabel}</span>
        {vehicle.status === 'resolved' && (
          <strong className="rsearch-vehicle__title">
            Автомобиль: {vehicle.title || [vehicle.makeName, vehicle.modelName].filter(Boolean).join(' ')}
          </strong>
        )}
        {vehicle.status === 'ambiguous' && (
          <strong className="rsearch-vehicle__title">
            {isFrame
              ? `Код кузова ${vehicle.code} найден у нескольких марок — выберите автомобиль:`
              : 'VIN распознан неоднозначно — выберите модификацию автомобиля:'}
          </strong>
        )}
        {vehicle.status === 'unrecognized' && (
          <strong className="rsearch-vehicle__title">
            {isFrame
              ? `Код кузова ${vehicle.code} не найден в справочнике`
              : 'Не удалось однозначно определить автомобиль по VIN'}
          </strong>
        )}
      </div>

      {vehicle.status === 'ambiguous' && (
        <div className="candidates rsearch-vehicle__candidates">
          {vehicle.chassisCandidates.map((c) => (
            <button key={`c-${c.id}`} type="button" className="candidate" onClick={() => onChooseChassis(c.id)}>
              {c.label}
            </button>
          ))}
          {vehicle.modCandidates.map((m) => (
            <button key={`m-${m.id}`} type="button" className="candidate" onClick={() => onChooseMod(m.id)}>
              {m.label}
            </button>
          ))}
        </div>
      )}

      {notes.length > 0 && (
        <div className="rsearch-vehicle__notes muted">
          {notes.slice(0, 4).map((n, i) => (
            <div key={i}>{n}</div>
          ))}
        </div>
      )}

      <div className="rsearch-vehicle__actions">
        <Link to={vehicle.selectionUrl} className="btn btn--ghost btn--sm">
          Все запчасти по этому автомобилю →
        </Link>
      </div>
    </div>
  );
}

/** Схемы узлов каталога для найденного автомобиля: карточки видов запчастей с количеством деталей. */
function SchemesCatalog({
  schemes,
  activeCategoryId,
  onSelect,
}: {
  schemes: SearchScheme[];
  activeCategoryId: number | null;
  onSelect: (categoryId: number | null) => void;
}) {
  const groups = new Map<string, SearchScheme[]>();
  for (const s of schemes) {
    const g = s.groupName || 'Каталог';
    const list = groups.get(g);
    if (list) list.push(s);
    else groups.set(g, [s]);
  }
  return (
    <section className="schemes card card--flat" aria-label="Схемы узлов каталога">
      <div className="schemes__head">
        <div>
          <h3>Каталог запчастей — схемы узлов</h3>
          <div className="muted">
            Выберите схему, чтобы показать запчасти узла. Схем в каталоге: {schemes.length}
          </div>
        </div>
        {activeCategoryId !== null && (
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => onSelect(null)}>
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
                    onClick={() => onSelect(active ? null : s.categoryId)}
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
  );
}

interface UnifiedSearchResultsProps {
  q: string;
  part: string;
  modId: number | null;
  chassisId: number | null;
  categories: CategoryNode[];
  catalogMode: boolean;
  onChooseMod: (id: number) => void;
  onChooseChassis: (id: number) => void;
}

export function UnifiedSearchResults({ q, part, modId, chassisId, categories, catalogMode, onChooseMod, onChooseChassis }: UnifiedSearchResultsProps) {
  const [result, setResult] = useState<UnifiedSearchResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const [selectedBrands, setSelectedBrands] = useState<number[]>([]);
  const [brandsExpanded, setBrandsExpanded] = useState(false);
  const [showPartial, setShowPartial] = useState(true);

  const brandKey = selectedBrands.join(',');

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    api
      .unifiedSearch({
        q,
        part,
        brands: selectedBrands,
        categoryId,
        catalog: catalogMode,
        page: 1,
        limit: PAGE_SIZE,
        modId,
        chassisId,
      })
      .then((res) => {
        if (!cancelled) setResult(res);
      })
      .catch((err) => {
        if (!cancelled) {
          setResult(null);
          setError(err instanceof Error ? err.message : 'Не удалось выполнить поиск');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, part, brandKey, categoryId, catalogMode, modId, chassisId]);

  const loadMore = async () => {
    if (!result || loadingMore || result.page >= result.pages) return;
    setLoadingMore(true);
    try {
      const next = await api.unifiedSearch({
        q,
        part,
        brands: selectedBrands,
        categoryId,
        catalog: catalogMode,
        page: result.page + 1,
        limit: PAGE_SIZE,
        modId,
        chassisId,
      });
      setResult((prev) => {
        if (!prev) return next;
        const seen = new Set(prev.items.map((i) => i.id));
        return { ...next, items: [...prev.items, ...next.items.filter((i) => !seen.has(i.id))] };
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось загрузить ещё результаты');
    } finally {
      setLoadingMore(false);
    }
  };

  const toggleBrand = (id: number) => {
    setSelectedBrands((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const brands = result?.brands ?? [];
  const selectedSet = new Set(selectedBrands);
  const previewBrands = brandsExpanded ? brands : brands.slice(0, BRAND_PREVIEW);
  const visibleBrands = brandsExpanded
    ? brands
    : [
        ...previewBrands,
        ...brands.filter((b) => selectedSet.has(b.id) && !previewBrands.some((p) => p.id === b.id)),
      ];
  const hasCategoryTree = categories.length > 0 && Object.keys(result?.categoryCounts ?? {}).length > 0;
  const hasSidebar = hasCategoryTree || brands.length > 0 || (result?.partial.total ?? 0) > 0;
  const hasRightPanel =
    !!result &&
    result.kind === 'vehicle' &&
    ((result.vehicle?.catalogs.length ?? 0) > 0 || result.schemes.length > 0);
  const partialVisible = !!result && result.partial.total > 0 && showPartial;
  const nothingFound = !!result && !error && result.totalAll === 0 && result.partial.total === 0;
  const mainTerm = q || result?.query || '';
  const queryLabel =
    result?.kind === 'vehicle'
      ? 'Номер кузова / VIN'
      : result?.kind === 'part'
        ? 'Номер детали'
        : q
          ? 'Запрос'
          : 'Наименование запчасти';

  return (
    <div>
      <div className="rsearch-head">
        <div>
          <Link to="/" className="rsearch-back-link">
            ← В каталог
          </Link>
          <h2 className="rsearch-title">Результаты поиска</h2>
          <div className="rsearch-query">
            {queryLabel}: <strong>{mainTerm}</strong>
            {result?.part && (
              <>
                {' '}
                · Наименование запчасти: <strong>{result.part}</strong>
              </>
            )}
          </div>
        </div>
        {result && !error && (
          <div className="rsearch-count">
            {result.total > 0 ? (
              <>
                Найдено товаров: <strong>{result.total}</strong>
                {result.total !== result.totalAll && <span className="muted"> из {result.totalAll}</span>}
              </>
            ) : result.partial.total > 0 ? (
              <>Частичных совпадений: <strong>{result.partial.total}</strong></>
            ) : (
              <>Ничего не найдено</>
            )}
          </div>
        )}
      </div>

      {error && (
        <div className="alert alert--error" role="alert">
          {error}
        </div>
      )}

      {loading && !result && !error && <div className="loading">Ищем по базе каталога…</div>}

      {result && (
        <div
          className={`rsearch-layout${hasSidebar ? '' : ' rsearch-layout--full'}${
            hasRightPanel ? ' rsearch-layout--three' : ''
          }`}
        >
          {hasSidebar && (
            <aside className="rsearch-sidebar card card--flat" aria-label="Фильтры результатов поиска">
              {hasCategoryTree && (
                <CategoryTree
                  categories={categories}
                  counts={result.categoryCounts}
                  activeId={categoryId}
                  onSelect={(id) => setCategoryId(id)}
                  title="Категории каталога"
                />
              )}
              {brands.length > 0 && (
                <div className="rsearch-filter">
                  <div className="rsearch-filter__title">
                    <span>Бренды</span>
                    {selectedBrands.length > 0 && (
                      <button type="button" className="rsearch-filter__reset" onClick={() => setSelectedBrands([])}>
                        сбросить
                      </button>
                    )}
                  </div>
                  <div className="rsearch-brands">
                    {visibleBrands.map((b) => (
                      <label key={b.id} className="rsearch-brand-check">
                        <input type="checkbox" checked={selectedSet.has(b.id)} onChange={() => toggleBrand(b.id)} />
                        <span className="rsearch-brand-check__name">{b.name}</span>
                        <span className="rsearch-brand-check__count">{b.count}</span>
                      </label>
                    ))}
                  </div>
                  {brands.length > BRAND_PREVIEW && (
                    <button
                      type="button"
                      className="rsearch-brands-toggle"
                      onClick={() => setBrandsExpanded((v) => !v)}
                    >
                      {brandsExpanded ? 'Свернуть' : `Показать все (${brands.length})`}
                    </button>
                  )}
                </div>
              )}
              {result.partial.total > 0 && (
                <div className="rsearch-filter">
                  <label className="checkbox rsearch-partial-check">
                    <input type="checkbox" checked={showPartial} onChange={(e) => setShowPartial(e.target.checked)} />
                    <span>
                      Частичные совпадения <span className="muted">({result.partial.total})</span>
                    </span>
                  </label>
                </div>
              )}
            </aside>
          )}

          <div className={`rsearch-main${loading ? ' rsearch-main--loading' : ''}`} aria-busy={loading}>
            {result.vehicle && (
              <VehicleBanner vehicle={result.vehicle} onChooseChassis={onChooseChassis} onChooseMod={onChooseMod} />
            )}

            {result.suggestions.length > 0 && (
              <div className="rsearch-suggestions card card--flat">
                <div className="rsearch-suggestions__title">Возможно, вы имели ввиду это</div>
                <div className="rsearch-suggestions__list">
                  {result.suggestions.map((s) => (
                    <Link key={s.value} to={`/?q=${encodeURIComponent(s.value)}`} className="search-example">
                      {s.label}
                      {s.count ? ` (${s.count})` : ''}
                    </Link>
                  ))}
                </div>
              </div>
            )}

            {result.total === 0 && result.totalAll > 0 && (
              <div className="empty-state">
                По выбранным фильтрам ничего не найдено.
                <div className="rsearch-empty-filters">
                  {categoryId !== null && (
                    <button type="button" className="btn btn--ghost btn--sm" onClick={() => setCategoryId(null)}>
                      Показать все категории
                    </button>
                  )}
                  {selectedBrands.length > 0 && (
                    <button type="button" className="btn btn--ghost btn--sm" onClick={() => setSelectedBrands([])}>
                      Сбросить фильтр брендов
                    </button>
                  )}
                </div>
              </div>
            )}

            {result.total > 0 && (
              <>
                <ResultTable items={result.items} />
                {result.page < result.pages && (
                  <div className="load-more">
                    <button type="button" className="btn btn--ghost" onClick={loadMore} disabled={loadingMore}>
                      {loadingMore
                        ? 'Загружаем…'
                        : `Показать ещё ${Math.min(PAGE_SIZE, result.total - result.items.length)}`}
                    </button>
                  </div>
                )}
              </>
            )}

            {partialVisible && (
              <div className="rsearch-partial">
                <div className="rsearch-partial__head">
                  <h3>Частичные совпадения</h3>
                  <span className="muted">
                    Найдено: {result.partial.total}
                    {result.partial.total > result.partial.items.length
                      ? ` · показаны первые ${result.partial.items.length}`
                      : ''}
                  </span>
                </div>
                <ResultTable items={result.partial.items} />
              </div>
            )}

            {nothingFound && !loading && (
              <div className="empty-state rsearch-empty">
                <div className="rsearch-empty__title">По запросу «{mainTerm}» ничего не найдено</div>
                <p>
                  {result.notes.length > 0 && !result.vehicle
                    ? result.notes.join(' ')
                    : 'Убедитесь, что верно ввели номер запчасти, VIN-номер или номер кузова автомобиля.'}
                </p>
                {result.suggestions.length === 0 && (
                  <div className="search-start__examples">
                    <span className="muted">Попробуйте, например:</span>
                    {EXAMPLES.map((ex) => (
                      <Link key={ex} to={`/?q=${encodeURIComponent(ex)}`} className="search-example">
                        {ex}
                      </Link>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {hasRightPanel && (
            <aside className="rsearch-right card card--flat" aria-label="Схемы узлов из онлайн-каталога">
              {result.vehicle && result.vehicle.catalogs.length > 0 && (
                <div className="rsearch-online-catalogs">
                  <h3>Схемы узлов из онлайн-каталога</h3>
                  <p className="muted">Оригинальные схемы узлов и номера деталей откроются в онлайн-каталоге:</p>
                  <div className="rsearch-online-catalogs__list">
                    {result.vehicle.catalogs.map((c) => (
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
              )}
              {result.schemes.length > 0 && (
                <SchemesCatalog schemes={result.schemes} activeCategoryId={categoryId} onSelect={setCategoryId} />
              )}
            </aside>
          )}
        </div>
      )}
    </div>
  );
}
