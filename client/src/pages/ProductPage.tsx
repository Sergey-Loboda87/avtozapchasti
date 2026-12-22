import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api';
import { useAsync } from '../hooks';
import { useCart } from '../store/cart';
import type { ModInfo } from '../types';
import { formatPrice, modFullLabel, yearsLabel } from '../utils';

export function ProductPage() {
  const { id } = useParams();
  const productId = Number(id);
  const cart = useCart();
  const [qty, setQty] = useState(1);
  const [added, setAdded] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);

  const { data: product, loading, error, reload } = useAsync(() => api.product(productId), String(id));

  useEffect(() => {
    setQty(1);
    setAdded(false);
    setImgFailed(false);
  }, [id]);

  if (loading && !product) return <div className="loading">Загрузка товара…</div>;
  if (error && !product) {
    return (
      <div className="alert alert--error" role="alert">
        {error}{' '}
        <button type="button" className="btn btn--ghost btn--sm" onClick={reload}>
          Повторить
        </button>
        <div style={{ marginTop: 10 }}>
          <Link to="/">← Вернуться в каталог</Link>
        </div>
      </div>
    );
  }
  if (!product) return null;

  const inStock = product.stock > 0;
  const maxQty = Math.max(1, Math.min(product.stock, 99));
  const mods: (ModInfo & { applicabilityId: number; priority: number })[] = product.applicability.mods;
  const vins = product.applicability.vinRanges;
  const codes = product.applicability.chassisCodes ?? [];
  const crossNumbers = [
    ...new Set(
      (product.oemNumbers ?? [])
        .map((o) => o.oemNumber)
        .filter((n) => n.toUpperCase() !== (product.oemNumber ?? '').toUpperCase()),
    ),
  ];

  const onAdd = () => {
    cart.add(product, qty);
    setAdded(true);
    window.setTimeout(() => setAdded(false), 1500);
  };

  return (
    <div>
      <nav className="breadcrumbs" aria-label="Навигационная цепочка">
        <Link to="/">Каталог</Link>
        <span>/</span>
        <span>{product.categoryName}</span>
        <span>/</span>
        <span className="muted">{product.name}</span>
      </nav>

      <div className="product">
        <div className="product__media card card--flat">
          {product.imageUrl && !imgFailed ? (
            <img src={product.imageUrl} alt={product.name} onError={() => setImgFailed(true)} />
          ) : (
            <div className="product__placeholder" aria-hidden="true">
              <span>{product.brandName.slice(0, 2).toUpperCase()}</span>
              <small>Фото товара</small>
            </div>
          )}
        </div>

        <div className="product__info">
          <div className="product__brand-line">
            <span className="pill">{product.brandName}</span>
            <span className="muted">Артикул: {product.article}</span>
          </div>
          <h1>{product.name}</h1>

          <div className="product__price-row">
            <div className="product__price">{formatPrice(product.price)}</div>
            <div className={`stock-label ${inStock ? 'stock-label--in' : 'stock-label--out'}`}>
              {inStock ? `В наличии: ${product.stock} шт.` : 'Нет в наличии'}
            </div>
          </div>

          <div className="product__buy">
            {inStock ? (
              <>
                <label className="qty">
                  <span className="sr-only">Количество</span>
                  <button type="button" onClick={() => setQty((q) => Math.max(1, q - 1))} aria-label="Уменьшить количество">
                    −
                  </button>
                  <input
                    type="number"
                    min={1}
                    max={maxQty}
                    value={qty}
                    onChange={(e) => setQty(Math.max(1, Math.min(maxQty, Number(e.target.value) || 1)))}
                    aria-label="Количество"
                  />
                  <button type="button" onClick={() => setQty((q) => Math.min(maxQty, q + 1))} aria-label="Увеличить количество">
                    +
                  </button>
                </label>
                <button type="button" className="btn btn--primary btn--lg" onClick={onAdd}>
                  {added ? 'Добавлено в корзину ✓' : 'Добавить в корзину'}
                </button>
                {added && (
                  <Link to="/cart" className="btn btn--secondary btn--lg">
                    Перейти в корзину →
                  </Link>
                )}
              </>
            ) : (
              <div className="alert alert--info">Товара временно нет в наличии. Загляните позже — остатки обновляются из прайса.</div>
            )}
          </div>

          <h2 className="subhead">Характеристики</h2>
          <table className="spec-table">
            <tbody>
              <tr>
                <th>Артикул</th>
                <td>{product.article}</td>
              </tr>
              {product.oemNumber && (
                <tr>
                  <th>OEM-номер</th>
                  <td>{product.oemNumber}</td>
                </tr>
              )}
              {crossNumbers.length > 0 && (
                <tr>
                  <th>Кросс-номера (аналоги)</th>
                  <td>{crossNumbers.slice(0, 30).join(', ')}{crossNumbers.length > 30 ? ` и ещё ${crossNumbers.length - 30}` : ''}</td>
                </tr>
              )}
              <tr>
                <th>Бренд</th>
                <td>{product.brandName}</td>
              </tr>
              <tr>
                <th>Категория</th>
                <td>{product.categoryName}</td>
              </tr>
              <tr>
                <th>Наличие</th>
                <td>{inStock ? `${product.stock} шт.` : 'нет в наличии'}</td>
              </tr>
            </tbody>
          </table>

          {product.description && (
            <>
              <h2 className="subhead">Описание</h2>
              <p className="product__description">{product.description}</p>
            </>
          )}
        </div>
      </div>

      <section className="panel" aria-labelledby="applicability-title">
        <h2 id="applicability-title">Применимость</h2>
        {mods.length === 0 && vins.length === 0 && codes.length === 0 && (
          <p className="muted">Применимость для этого товара не указана. Уточните совместимость у менеджера по артикулу.</p>
        )}

        {mods.length > 0 && (
          <>
            <h3 className="subhead">Подходит по модификациям автомобилей</h3>
            <ul className="applicability-list">
              {mods.map((m) => (
                <li key={m.applicabilityId}>
                  <strong>{m.makeName}</strong> {m.modelName}
                  <span className="muted">
                    {' '}
                    · {yearsLabel(m)} · {m.engine ?? 'любой двигатель'} · {m.transmission ?? 'любая КПП'}
                    {m.otherSpecs ? ` · ${m.otherSpecs}` : ''}
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}

        {vins.length > 0 && (
          <>
            <h3 className="subhead">Подходит по VIN</h3>
            <ul className="applicability-list">
              {vins.map((v) => (
                <li key={v.id}>
                  <code>{v.prefixTo ? `${v.prefix} … ${v.prefixTo}` : `${v.prefix}…`}</code>{' '}
                  <span className="muted">
                    {v.prefixTo ? 'диапазон VIN-префиксов' : `VIN начинается с ${v.prefix}`}
                    {v.priority ? ` · приоритет ${v.priority}` : ''}
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}

        {codes.length > 0 && (
          <>
            <h3 className="subhead">Подходит по коду кузова (номеру кузова)</h3>
            <ul className="applicability-list">
              {codes.map((c) => (
                <li key={c.id}>
                  <code>{c.chassisCode}</code>{' '}
                  <span className="muted">
                    код кузова (например, {c.chassisCode}-1234567){c.priority ? ` · приоритет ${c.priority}` : ''}
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}

        {mods.length > 0 && (
          <p className="hint" style={{ marginTop: 10 }}>
            Например: {modFullLabel(mods[0])}
          </p>
        )}
      </section>
    </div>
  );
}
