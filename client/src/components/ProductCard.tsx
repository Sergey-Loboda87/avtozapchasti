import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useCart } from '../store/cart';
import type { Product, SelectionMatch } from '../types';
import { formatPrice } from '../utils';

interface Props {
  product: Product;
  match?: SelectionMatch;
}

export function MatchBadge({ match }: { match: SelectionMatch }) {
  if (match.source === 'oem') {
    const nums = match.oemNumbers?.length ? match.oemNumbers : match.oemNumber ? [match.oemNumber] : [];
    return (
      <span className="badge badge--chassis" title="Совпадение по OEM- или кросс-номеру (номеру аналога)">
        Подходит по OEM-номеру
        {nums.length ? <span className="badge__detail"> · {nums.slice(0, 2).join(', ')}</span> : null}
      </span>
    );
  }
  if (match.source === 'part') {
    return (
      <span className="badge badge--mod" title="Найдено по наименованию запчасти без номера кузова — проверьте применимость по автомобилю или OEM-номеру">
        По наименованию · проверьте применимость
      </span>
    );
  }
  if (match.source === 'candidate') {
    return (
      <span
        className="badge badge--mod"
        title="Возможное совпадение: марка и годы выпуска совпадают, модель в наименовании товара не указана — сверьте применимость по OEM-номеру в каталоге"
      >
        Возможное совпадение · проверьте OEM
      </span>
    );
  }
  if (match.source === 'chassis') {
    return (
      <span className="badge badge--chassis" title="Совпадение по коду кузова (номеру кузова)">
        Подходит по коду кузова
        {match.chassisCode ? <span className="badge__detail"> · {match.chassisCode}</span> : null}
      </span>
    );
  }
  if (match.source === 'vin') {
    const source = match.vinPrefixTo
      ? `${match.vinPrefix}…${match.vinPrefixTo}`
      : match.vinPrefix ?? match.matchedPrefix ?? '';
    return (
      <span className="badge badge--vin" title={`Совпадение по VIN-префиксу ${source} (приоритет ${match.priority})`}>
        Подходит по VIN
        {match.matchedPrefix ? <span className="badge__detail"> · {match.matchedPrefix}</span> : null}
      </span>
    );
  }
  return (
    <span className="badge badge--mod" title={`Совпадение по модификации: ${match.mod?.makeName ?? ''} ${match.mod?.modelName ?? ''}`}>
      Подходит по модификации
    </span>
  );
}

export function ProductCard({ product, match }: Props) {
  const cart = useCart();
  const [added, setAdded] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);
  const inStock = product.stock > 0;

  const onAdd = () => {
    cart.add(product, 1);
    setAdded(true);
    window.setTimeout(() => setAdded(false), 1200);
  };

  return (
    <article className="card">
      <Link to={`/product/${product.id}`} className="card__media" aria-label={product.name}>
        {product.imageUrl && !imgFailed ? (
          <img src={product.imageUrl} alt={product.name} loading="lazy" onError={() => setImgFailed(true)} />
        ) : (
          <span className="card__placeholder" aria-hidden="true">
            {product.brandName.slice(0, 2).toUpperCase()}
          </span>
        )}
      </Link>
      <div className="card__body">
        <div className="card__meta">
          <span className="card__brand">{product.brandName}</span>
          <span className="card__article">Арт. {product.article}</span>
        </div>
        <Link to={`/product/${product.id}`} className="card__title">
          {product.name}
        </Link>
        <div className="card__category">{product.categoryName}</div>
        {match && (
          <div className="card__badges">
            <MatchBadge match={match} />
            {match.source === 'vin' && match.alsoByModification && (
              <span className="badge badge--muted" title="Товар также подходит к модификации автомобиля">
                + по модификации
              </span>
            )}
          </div>
        )}
        <div className="card__footer">
          <div>
            <div className="card__price">{formatPrice(product.price)}</div>
            <div className={`card__stock ${inStock ? 'card__stock--in' : 'card__stock--out'}`}>
              {inStock ? `В наличии: ${product.stock} шт.` : 'Нет в наличии'}
            </div>
          </div>
          <button type="button" className={`btn btn--primary btn--sm${added ? ' btn--added' : ''}`} onClick={onAdd} disabled={!inStock}>
            {added ? 'Добавлено ✓' : 'В корзину'}
          </button>
        </div>
      </div>
    </article>
  );
}
