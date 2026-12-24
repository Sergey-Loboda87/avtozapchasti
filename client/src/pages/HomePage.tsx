import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { CategoryTree } from '../components/CategoryTree';
import { Filters, type FilterValues } from '../components/Filters';
import { Pagination } from '../components/Pagination';
import { ProductCard } from '../components/ProductCard';
import { UnifiedSearchResults } from '../components/UnifiedSearchResults';
import { useAsync } from '../hooks';
import { plural } from '../utils';

export function HomePage() {
  const [searchParams, setSearchParams] = useSearchParams();

  const values: FilterValues = useMemo(
    () => ({
      q: searchParams.get('q') ?? '',
      categoryId: searchParams.get('categoryId') ? Number(searchParams.get('categoryId')) : null,
      brandId: searchParams.get('brandId') ? Number(searchParams.get('brandId')) : null,
      priceMin: searchParams.get('priceMin') ?? '',
      priceMax: searchParams.get('priceMax') ?? '',
      inStock: searchParams.get('inStock') === '1',
      sort: searchParams.get('sort') ?? 'default',
    }),
    [searchParams],
  );
  const page = Math.max(1, Number(searchParams.get('page')) || 1);

  // Единый поиск (артикул, OEM, VIN, номер кузова, наименование) — на этой же странице, что и каталог
  const q = (searchParams.get('q') ?? '').trim();
  const part = (searchParams.get('part') ?? '').trim();
  const parsePositiveId = (raw: string | null): number | null => {
    if (!raw) return null;
    const n = Number(raw);
    return Number.isInteger(n) && n > 0 ? n : null;
  };
  const modId = parsePositiveId(searchParams.get('mod'));
  const chassisId = parsePositiveId(searchParams.get('chassis'));
  const catalogMode = searchParams.get('catalog') === '1';
  const hasQuery = !!(q || part);

  // Поле «Каталоги»: ввод номера кузова/VIN открывает каталог со схемами узлов
  const [catalogInput, setCatalogInput] = useState(catalogMode ? q : '');
  // Блок «Товары в наличии»: сколько карточек показано (увеличивается на этой же странице)
  const [inStockLimit, setInStockLimit] = useState(8);
  useEffect(() => {
    setInStockLimit(8);
  }, [values.categoryId, values.brandId, values.priceMin, values.priceMax, values.sort, values.inStock]);
  useEffect(() => {
    if (catalogMode) setCatalogInput(q);
  }, [catalogMode, q]);

  const onCatalogSubmit = (e: FormEvent) => {
    e.preventDefault();
    const value = catalogInput.trim();
    if (!value) return;
    const next = new URLSearchParams();
    next.set('q', value);
    next.set('catalog', '1');
    setSearchParams(next);
  };

  const openCatalogExample = (value: string) => {
    setCatalogInput(value);
    const next = new URLSearchParams();
    next.set('q', value);
    next.set('catalog', '1');
    setSearchParams(next);
  };

  const onChooseMod = (id: number) => {
    const next = new URLSearchParams(searchParams);
    next.set('mod', String(id));
    next.delete('chassis');
    setSearchParams(next);
  };

  const onChooseChassis = (id: number) => {
    const next = new URLSearchParams(searchParams);
    next.set('chassis', String(id));
    next.delete('mod');
    setSearchParams(next);
  };

  const refs = useAsync(async () => {
    const [categories, brands] = await Promise.all([api.categories(), api.brands()]);
    return { categoryTree: categories.items, brands: brands.items };
  }, 'refs');

  // Параметры подбора (?vin, ?part, ?mod) не влияют на каталог — не перезагружаем его при подборе
  const queryKey = useMemo(() => {
    const sp = new URLSearchParams();
    if (values.q) sp.set('q', values.q);
    if (values.categoryId) sp.set('categoryId', String(values.categoryId));
    if (values.brandId) sp.set('brandId', String(values.brandId));
    if (values.priceMin) sp.set('priceMin', values.priceMin);
    if (values.priceMax) sp.set('priceMax', values.priceMax);
    if (values.inStock) sp.set('inStock', '1');
    if (values.sort && values.sort !== 'default') sp.set('sort', values.sort);
    if (page > 1) sp.set('page', String(page));
    return sp.toString();
  }, [values, page]);

  const products = useAsync(() => {
    const sp = new URLSearchParams(queryKey);
    return api.products({
      q: sp.get('q') ?? undefined,
      categoryId: sp.get('categoryId') ? Number(sp.get('categoryId')) : null,
      brandId: sp.get('brandId') ? Number(sp.get('brandId')) : null,
      priceMin: sp.get('priceMin') !== null && sp.get('priceMin') !== '' ? Number(sp.get('priceMin')) : null,
      priceMax: sp.get('priceMax') !== null && sp.get('priceMax') !== '' ? Number(sp.get('priceMax')) : null,
      inStock: sp.get('inStock') === '1',
      sort: sp.get('sort') ?? undefined,
      page: Math.max(1, Number(sp.get('page')) || 1),
      limit: 24,
    });
  }, queryKey);

  // Товары в наличии (между блоком «Каталоги» и каталогом); обновляются при выборе фильтров на этой же странице
  const inStockKey = useMemo(() => {
    const sp = new URLSearchParams();
    if (values.categoryId) sp.set('categoryId', String(values.categoryId));
    if (values.brandId) sp.set('brandId', String(values.brandId));
    if (values.priceMin) sp.set('priceMin', values.priceMin);
    if (values.priceMax) sp.set('priceMax', values.priceMax);
    if (values.sort && values.sort !== 'default') sp.set('sort', values.sort);
    sp.set('limit', String(inStockLimit));
    sp.set('hidden', hasQuery ? '1' : '0');
    return sp.toString();
  }, [values.categoryId, values.brandId, values.priceMin, values.priceMax, values.sort, inStockLimit, hasQuery]);

  const inStockProducts = useAsync(() => {
    if (hasQuery) {
      return Promise.resolve({ items: [], total: 0, page: 1, limit: inStockLimit, pages: 1 });
    }
    return api.products({
      categoryId: values.categoryId,
      brandId: values.brandId,
      priceMin: values.priceMin !== '' ? Number(values.priceMin) : null,
      priceMax: values.priceMax !== '' ? Number(values.priceMax) : null,
      inStock: true,
      sort: values.sort && values.sort !== 'default' ? values.sort : 'stock',
      page: 1,
      limit: inStockLimit,
    });
  }, inStockKey);

  const updateParams = (patch: Partial<FilterValues> & { page?: number }) => {
    const next = new URLSearchParams(searchParams);
    const merged: Record<string, unknown> = { ...values, ...patch };
    for (const key of ['q', 'categoryId', 'brandId', 'priceMin', 'priceMax', 'sort']) {
      const v = merged[key];
      if (v === null || v === undefined || v === '' || (key === 'sort' && v === 'default')) next.delete(key);
      else next.set(key, String(v));
    }
    if (merged.inStock) next.set('inStock', '1');
    else next.delete('inStock');
    const nextPage = patch.page ?? (Object.keys(patch).some((k) => k !== 'page') ? 1 : page);
    if (nextPage > 1) next.set('page', String(nextPage));
    else next.delete('page');
    setSearchParams(next, { replace: true });
  };

  const data = products.data;
  const inStockData = inStockProducts.data;
  const categoryTree = refs.data?.categoryTree ?? [];
  const hasCategoryTree = categoryTree.length > 0;

  return (
    <div>
      {hasQuery ? (
        <UnifiedSearchResults
          key={`${q}|${part}|${modId ?? ''}|${chassisId ?? ''}|${catalogMode ? 'catalog' : ''}`}
          q={q}
          part={part}
          modId={modId}
          chassisId={chassisId}
          categories={categoryTree}
          catalogMode={catalogMode}
          onChooseMod={onChooseMod}
          onChooseChassis={onChooseChassis}
        />
      ) : (
        <div className={`home-shell${hasCategoryTree ? '' : ' home-shell--full'}`}>
          {hasCategoryTree && (
            <aside className="home-cats card card--flat" aria-label="Категории товаров">
              <CategoryTree
                categories={categoryTree}
                activeId={values.categoryId}
                onSelect={(categoryId) => updateParams({ categoryId })}
                title="Категории товаров"
              />
            </aside>
          )}

          <div className="home-center">
            <section className="hero hero--solo">
              <div className="hero__text">
                <h1>Запчасти для вашего автомобиля — точно и быстро</h1>
                <p>
                  Найдите деталь по номеру (артикул, OEM или кросс-номер) или наименованию в поиске каталога ниже, а по
                  номеру кузова или VIN — в поле «Каталоги». Поиск, каталог и схемы — на одной странице.
                </p>
              </div>
            </section>

            <section className="catalogs-entry card card--flat" id="catalogs" aria-labelledby="catalogs-title">
              <div className="catalogs-entry__head">
                <h2 id="catalogs-title">Каталоги</h2>
                <p className="muted">
                  Введите номер кузова или VIN — откроем каталог запчастей со схемами узлов и списком деталей для вашего
                  автомобиля.
                </p>
              </div>
              <form className="catalogs-entry__form" onSubmit={onCatalogSubmit}>
                <input
                  className="input"
                  value={catalogInput}
                  onChange={(e) => setCatalogInput(e.target.value.slice(0, 40).toUpperCase())}
                  placeholder="Номер кузова или VIN: SF5-055089, NZE141-6012345"
                  maxLength={40}
                  autoComplete="off"
                  spellCheck={false}
                  aria-label="Номер кузова или VIN для каталога"
                />
                <button type="submit" className="btn btn--primary">
                  Показать каталог
                </button>
              </form>
              <div className="catalogs-entry__examples">
                <span className="muted">Например:</span>
                {['SF5-055089', 'NZE141-6012345'].map((ex) => (
                  <button key={ex} type="button" className="search-example" onClick={() => openCatalogExample(ex)}>
                    {ex}
                  </button>
                ))}
              </div>
            </section>

            <Filters values={values} brands={refs.data?.brands ?? []} onChange={(patch) => updateParams(patch)} />

            <section className="section in-stock-section" aria-labelledby="in-stock-title">
              <div className="section__head">
                <h2 id="in-stock-title">Товары в наличии</h2>
                {inStockData && (
                  <span className="muted">
                    {inStockData.total} {plural(inStockData.total, 'товар', 'товара', 'товаров')}
                  </span>
                )}
              </div>

              {inStockProducts.error && (
                <div className="alert alert--error" role="alert">
                  {inStockProducts.error}{' '}
                  <button type="button" className="btn btn--ghost btn--sm" onClick={inStockProducts.reload}>
                    Повторить
                  </button>
                </div>
              )}

              {inStockProducts.loading && !inStockData && <div className="loading">Загрузка товаров в наличии…</div>}

              {inStockData && inStockData.items.length === 0 && (
                <div className="empty-state">По выбранным фильтрам товаров в наличии нет.</div>
              )}

              {inStockData && inStockData.items.length > 0 && (
                <>
                  <div className={`grid${inStockProducts.loading ? ' grid--loading' : ''}`}>
                    {inStockData.items.map((p) => (
                      <ProductCard key={p.id} product={p} />
                    ))}
                  </div>
                  {inStockData.items.length < inStockData.total && inStockLimit < 48 && (
                    <div className="load-more">
                      <button
                        type="button"
                        className="btn btn--ghost"
                        onClick={() => setInStockLimit((v) => (v < 24 ? 24 : 48))}
                      >
                        Показать ещё
                      </button>
                    </div>
                  )}
                </>
              )}
            </section>

            <section className="section" aria-labelledby="catalog-title">
              <div className="catalog-main">
                <div className="section__head">
                  <h2 id="catalog-title">Каталог запчастей</h2>
                  {data && (
                    <span className="muted">
                      {data.total} {plural(data.total, 'товар', 'товара', 'товаров')}
                    </span>
                  )}
                </div>

                {products.error && (
                  <div className="alert alert--error" role="alert">
                    {products.error}{' '}
                    <button type="button" className="btn btn--ghost btn--sm" onClick={products.reload}>
                      Повторить
                    </button>
                  </div>
                )}

                {products.loading && !data && <div className="loading">Загрузка каталога…</div>}

                {data && data.items.length === 0 && (
                  <div className="empty-state">
                    Ничего не найдено. Измените поисковый запрос или сбросьте фильтры.
                    {values.q && (
                      <div className="muted" style={{ marginTop: 8 }}>
                        По запросу «{values.q}» товаров нет.
                      </div>
                    )}
                  </div>
                )}

                {data && data.items.length > 0 && (
                  <>
                    <div className={`grid${products.loading ? ' grid--loading' : ''}`}>
                      {data.items.map((p) => (
                        <ProductCard key={p.id} product={p} />
                      ))}
                    </div>
                    <Pagination page={data.page} pages={data.pages} onChange={(p) => updateParams({ page: p })} />
                  </>
                )}
              </div>
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
