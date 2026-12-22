import { useEffect, useMemo, useState } from 'react';
import type { Product, SelectionMatch } from '../types';
import { formatPrice } from '../utils';
import { ProductCard } from './ProductCard';

export type ResultProduct = Product & { match?: SelectionMatch };

interface Props {
  products: ResultProduct[];
  emptyText?: string;
}

/** Результаты подбора с клиентскими фильтрами (категория, бренд, цена, наличие) и сортировкой. */
export function SelectionResults({ products, emptyText = 'Подходящих товаров не найдено.' }: Props) {
  const [categoryId, setCategoryId] = useState('');
  const [brandId, setBrandId] = useState('');
  const [priceMin, setPriceMin] = useState('');
  const [priceMax, setPriceMax] = useState('');
  const [inStock, setInStock] = useState(false);
  const [sort, setSort] = useState('default');
  const [visibleCount, setVisibleCount] = useState(24);

  useEffect(() => {
    setVisibleCount(24);
  }, [products, categoryId, brandId, priceMin, priceMax, inStock, sort]);

  const categories = useMemo(() => {
    const map = new Map<number, string>();
    for (const p of products) map.set(p.categoryId, p.categoryName);
    return [...map.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, 'ru'));
  }, [products]);

  const brands = useMemo(() => {
    const map = new Map<number, string>();
    for (const p of products) map.set(p.brandId, p.brandName);
    return [...map.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, 'ru'));
  }, [products]);

  const filtered = useMemo(() => {
    const min = priceMin !== '' ? Number(priceMin) : null;
    const max = priceMax !== '' ? Number(priceMax) : null;
    const list = products.filter((p) => {
      if (categoryId && p.categoryId !== Number(categoryId)) return false;
      if (brandId && p.brandId !== Number(brandId)) return false;
      if (min !== null && p.price < min) return false;
      if (max !== null && p.price > max) return false;
      if (inStock && p.stock <= 0) return false;
      return true;
    });
    const byName = (a: ResultProduct, b: ResultProduct) => a.name.localeCompare(b.name, 'ru');
    switch (sort) {
      case 'price_asc':
        list.sort((a, b) => a.price - b.price || byName(a, b));
        break;
      case 'price_desc':
        list.sort((a, b) => b.price - a.price || byName(a, b));
        break;
      case 'name':
        list.sort(byName);
        break;
      case 'stock':
        list.sort((a, b) => Number(b.stock > 0) - Number(a.stock > 0) || b.stock - a.stock || byName(a, b));
        break;
      default:
        // сохраняем серверный порядок (сначала «по VIN», затем по приоритету)
        break;
    }
    return list;
  }, [products, categoryId, brandId, priceMin, priceMax, inStock, sort]);

  if (products.length === 0) {
    return <div className="empty-state">{emptyText}</div>;
  }

  return (
    <div>
      <div className="result-bar">
        <div className="result-bar__count">
          Найдено товаров: <strong>{filtered.length}</strong>
          {filtered.length !== products.length && <span className="muted"> из {products.length}</span>}
        </div>
        <div className="result-bar__controls">
          <select className="input input--sm" value={categoryId} onChange={(e) => setCategoryId(e.target.value)} aria-label="Категория">
            <option value="">Все категории</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <select className="input input--sm" value={brandId} onChange={(e) => setBrandId(e.target.value)} aria-label="Бренд">
            <option value="">Все бренды</option>
            {brands.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
          <input
            type="number"
            min={0}
            className="input input--sm result-bar__price"
            placeholder="Цена от"
            value={priceMin}
            onChange={(e) => setPriceMin(e.target.value)}
            aria-label="Цена от"
          />
          <input
            type="number"
            min={0}
            className="input input--sm result-bar__price"
            placeholder="до"
            value={priceMax}
            onChange={(e) => setPriceMax(e.target.value)}
            aria-label="Цена до"
          />
          <select className="input input--sm" value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Сортировка">
            <option value="default">Сортировка: по умолчанию</option>
            <option value="price_asc">Сначала дешевле</option>
            <option value="price_desc">Сначала дороже</option>
            <option value="name">По названию</option>
            <option value="stock">По остатку</option>
          </select>
          <label className="checkbox">
            <input type="checkbox" checked={inStock} onChange={(e) => setInStock(e.target.checked)} />
            <span>В наличии</span>
          </label>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="empty-state">
          По выбранным фильтрам товаров нет. Попробуйте изменить условия.
          <div className="muted" style={{ marginTop: 8 }}>
            Диапазон цен в результатах: {formatPrice(Math.min(...products.map((p) => p.price)))} —{' '}
            {formatPrice(Math.max(...products.map((p) => p.price)))}
          </div>
        </div>
      ) : (
        <>
          <div className="grid">
            {filtered.slice(0, visibleCount).map((p) => (
              <ProductCard key={p.id} product={p} match={p.match} />
            ))}
          </div>
          {filtered.length > visibleCount && (
            <div className="load-more">
              <button type="button" className="btn btn--ghost" onClick={() => setVisibleCount((v) => v + 24)}>
                Показать ещё 24 (осталось {filtered.length - visibleCount})
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
