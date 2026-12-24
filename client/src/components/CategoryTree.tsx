import { useEffect, useState } from 'react';
import type { CategoryNode } from '../types';

interface Props {
  categories: CategoryNode[];
  activeId: number | null;
  onSelect: (categoryId: number | null) => void;
  /** Прямые счётчики найденных товаров по категориям (для поиска); без них — общее количество из дерева каталога */
  counts?: Record<string, number> | null;
  title?: string;
}

function countNode(node: CategoryNode, counts?: Record<string, number> | null): number {
  if (counts) {
    let sum = counts[String(node.id)] ?? 0;
    for (const child of node.children) sum += countNode(child, counts);
    return sum;
  }
  return node.productCount ?? 0;
}

function containsId(node: CategoryNode, id: number | null): boolean {
  if (id === null) return false;
  if (node.id === id) return true;
  return node.children.some((child) => containsId(child, id));
}

interface NodeProps {
  node: CategoryNode;
  depth: number;
  activeId: number | null;
  counts?: Record<string, number> | null;
  onSelect: (categoryId: number | null) => void;
}

function TreeItem({ node, depth, activeId, counts, onSelect }: NodeProps) {
  const total = countNode(node, counts);
  const children = node.children.filter((child) => countNode(child, counts) > 0);
  const hasChildren = children.length > 0;
  const active = activeId === node.id;
  const hasActive = containsId(node, activeId);
  // В поиске разделы с найденными товарами раскрыты сразу; в каталоге — только корень.
  const [open, setOpen] = useState(depth === 0 || (counts != null && total > 0) || hasActive);

  useEffect(() => {
    if (hasActive) setOpen(true);
  }, [hasActive]);

  if (total <= 0) return null;

  return (
    <li className="cat-tree__node">
      <div className={`cat-tree__row${active ? ' cat-tree__row--active' : ''}`}>
        {hasChildren ? (
          <button
            type="button"
            className="cat-tree__toggle"
            aria-expanded={open}
            aria-label={open ? `Свернуть «${node.name}»` : `Развернуть «${node.name}»`}
            onClick={(e) => {
              e.stopPropagation();
              setOpen((v) => !v);
            }}
          >
            <span className={`cat-tree__arrow${open ? ' cat-tree__arrow--open' : ''}`} aria-hidden="true">
              ▸
            </span>
          </button>
        ) : (
          <span className="cat-tree__spacer" aria-hidden="true" />
        )}
        <button
          type="button"
          className={`cat-tree__link${active ? ' cat-tree__link--active' : ''}`}
          aria-pressed={active}
          title={`${node.name}: ${total}`}
          onClick={() => {
            if (active) {
              onSelect(null);
              return;
            }
            onSelect(node.id);
            if (hasChildren) setOpen(true);
          }}
        >
          <span className="cat-tree__name">{node.name}</span>
          <span className="cat-tree__count">{total}</span>
        </button>
      </div>
      {hasChildren && open && (
        <ul className="cat-tree__children">
          {children.map((child) => (
            <TreeItem
              key={child.id}
              node={child}
              depth={depth + 1}
              activeId={activeId}
              counts={counts}
              onSelect={onSelect}
            />
          ))}
        </ul>
      )}
    </li>
  );
}

/**
 * Дерево категорий каталога (как на сайте-примере): «Автозапчасти → раздел → вид запчасти».
 * Используется сбоку в каталоге и в едином окне поиска (при подборе по номеру кузова и т.д.).
 */
export function CategoryTree({ categories, activeId, onSelect, counts = null, title = 'Категории каталога' }: Props) {
  const roots = categories.filter((node) => countNode(node, counts) > 0);
  if (roots.length === 0) return null;
  const total = roots.reduce((sum, node) => sum + countNode(node, counts), 0);

  return (
    <nav className="cat-tree" aria-label={title}>
      <div className="cat-tree__title">{title}</div>
      <button
        type="button"
        className={`cat-tree__all${activeId === null ? ' cat-tree__all--active' : ''}`}
        aria-pressed={activeId === null}
        onClick={() => onSelect(null)}
      >
        <span>Все категории</span>
        <span className="cat-tree__count">{total}</span>
      </button>
      <ul className="cat-tree__list">
        {roots.map((node) => (
          <TreeItem key={node.id} node={node} depth={0} activeId={activeId} counts={counts} onSelect={onSelect} />
        ))}
      </ul>
    </nav>
  );
}
