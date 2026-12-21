import { useEffect, useState, type FormEvent } from 'react';
import type { SimpleRef } from '../types';
import type { FlatCategory } from '../utils';

export interface FilterValues {
  q: string;
  categoryId: number | null;
  brandId: number | null;
  priceMin: string;
  priceMax: string;
  inStock: boolean;
  sort: string;
}

interface Props {
  values: FilterValues;
  categories: FlatCategory[];
  brands: SimpleRef[];
  onChange: (patch: Partial<FilterValues>) => void;
}

export const SORT_OPTIONS: { value: string; label: string }[] = [
  { value: 'default', label: 'По умолчанию (сначала в наличии)' },
  { value: 'name', label: 'По названию (А → Я)' },
  { value: 'price_asc', label: 'Цена: сначала дешевле' },
  { value: 'price_desc', label: 'Цена: сначала дороже' },
  { value: 'stock', label: 'По остатку' },
  { value: 'new', label: 'Сначала новые' },
];

export function Filters({ values, categories, brands, onChange }: Props) {
  const [qLocal, setQLocal] = useState(values.q);

  useEffect(() => {
    setQLocal(values.q);
  }, [values.q]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    onChange({ q: qLocal.trim() });
  };

  const hasActive =
    values.q || values.categoryId || values.brandId || values.priceMin || values.priceMax || values.inStock;

  return (
    <form className="filters" onSubmit={submit}>
      <div className="filters__search">
        <input
          type="search"
          className="input"
          placeholder="Поиск по артикулу, названию или OEM-номеру…"
          value={qLocal}
          onChange={(e) => setQLocal(e.target.value)}
          aria-label="Поиск по каталогу"
        />
        <button type="submit" className="btn btn--primary">
          Найти
        </button>
      </div>

      <div className="filters__grid">
        <label className="field">
          <span className="field__label">Категория</span>
          <select
            className="input"
            value={values.categoryId ?? ''}
            onChange={(e) => onChange({ categoryId: e.target.value ? Number(e.target.value) : null })}
          >
            <option value="">Все категории</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {'\u00A0\u00A0'.repeat(c.depth)}
                {c.name}
              </option>
            ))}
          </select>
        </label>

        <label className="field">
          <span className="field__label">Бренд</span>
          <select
            className="input"
            value={values.brandId ?? ''}
            onChange={(e) => onChange({ brandId: e.target.value ? Number(e.target.value) : null })}
          >
            <option value="">Все бренды</option>
            {brands.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </label>

        <div className="field">
          <span className="field__label">Цена, ₽</span>
          <div className="filters__price">
            <input
              type="number"
              className="input"
              min={0}
              step="0.01"
              placeholder="от"
              value={values.priceMin}
              onChange={(e) => onChange({ priceMin: e.target.value })}
              aria-label="Цена от"
            />
            <input
              type="number"
              className="input"
              min={0}
              step="0.01"
              placeholder="до"
              value={values.priceMax}
              onChange={(e) => onChange({ priceMax: e.target.value })}
              aria-label="Цена до"
            />
          </div>
        </div>

        <label className="field">
          <span className="field__label">Сортировка</span>
          <select className="input" value={values.sort} onChange={(e) => onChange({ sort: e.target.value })}>
            {SORT_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>

        <label className="checkbox filters__stock">
          <input type="checkbox" checked={values.inStock} onChange={(e) => onChange({ inStock: e.target.checked })} />
          <span>Только в наличии</span>
        </label>

        {hasActive && (
          <button
            type="button"
            className="btn btn--ghost btn--sm filters__reset"
            onClick={() => onChange({ q: '', categoryId: null, brandId: null, priceMin: '', priceMax: '', inStock: false })}
          >
            Сбросить фильтры
          </button>
        )}
      </div>
    </form>
  );
}
