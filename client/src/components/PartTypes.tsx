import { useMemo, useState } from 'react';
import type { CategoryNode } from '../types';
import { plural } from '../utils';

interface Props {
  categories: CategoryNode[];
  activeId: number | null;
  onSelect: (categoryId: number | null) => void;
}

const INITIAL_LIMIT = 16;

/** Блок «Виды запчастей»: плитки-группы каталога с количеством товаров. */
export function PartTypes({ categories, activeId, onSelect }: Props) {
  const [expanded, setExpanded] = useState(false);

  const list = useMemo(
    () =>
      categories
        .filter((c) => (c.productCount ?? 0) > 0)
        .sort((a, b) => (b.productCount ?? 0) - (a.productCount ?? 0) || a.name.localeCompare(b.name, 'ru')),
    [categories],
  );

  if (list.length === 0) return null;

  const total = list.reduce((s, c) => s + (c.productCount ?? 0), 0);
  const visible = expanded ? list : list.slice(0, INITIAL_LIMIT);

  return (
    <section className="part-types" aria-label="Виды запасных частей">
      <div className="part-types__head">
        <h3>Виды запчастей</h3>
        <span className="muted">
          {list.length} {plural(list.length, 'вид', 'вида', 'видов')} · выберите вид, чтобы отфильтровать каталог
        </span>
      </div>
      <div className="part-types__list">
        <button
          type="button"
          className={`part-type${activeId === null ? ' part-type--active' : ''}`}
          onClick={() => onSelect(null)}
        >
          Все товары
          <span className="part-type__count">{total}</span>
        </button>
        {visible.map((c) => {
          const active = activeId === c.id;
          return (
            <button
              key={c.id}
              type="button"
              className={`part-type${active ? ' part-type--active' : ''}`}
              aria-pressed={active}
              title={`${c.name}: ${c.productCount} ${plural(c.productCount ?? 0, 'товар', 'товара', 'товаров')}`}
              onClick={() => onSelect(active ? null : c.id)}
            >
              {c.imageUrl && <img className="part-type__img" src={c.imageUrl} alt="" loading="lazy" />}
              {c.name}
              <span className="part-type__count">{c.productCount}</span>
            </button>
          );
        })}
        {list.length > INITIAL_LIMIT && (
          <button type="button" className="part-type part-type--toggle" onClick={() => setExpanded((v) => !v)}>
            {expanded ? 'Свернуть ↑' : `Показать все (${list.length}) ↓`}
          </button>
        )}
      </div>
    </section>
  );
}
