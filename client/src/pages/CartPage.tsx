import { Link } from 'react-router-dom';
import { useOnline } from '../hooks';
import { useCart } from '../store/cart';
import { formatPrice } from '../utils';

export function CartPage() {
  const cart = useCart();
  const online = useOnline();

  if (cart.items.length === 0) {
    return (
      <div>
        <div className="page-head">
          <h1>Корзина</h1>
        </div>
        <div className="empty-state">
          Корзина пуста.
          <div style={{ marginTop: 14 }}>
            <Link to="/" className="btn btn--primary">
              Перейти в каталог
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div>
      <div className="page-head">
        <h1>Корзина</h1>
        <p className="muted">Корзина сохраняется на устройстве и доступна даже без интернета.</p>
      </div>

      <div className="cart-layout">
        <ul className="cart-list">
          {cart.items.map((item) => {
            const maxQty = Math.max(1, Math.min(item.stock, 99));
            return (
              <li key={item.productId} className="cart-item card card--flat">
                <div className="cart-item__main">
                  <Link to={`/product/${item.productId}`} className="cart-item__name">
                    {item.name}
                  </Link>
                  <div className="muted">
                    {item.brandName} · Арт. {item.article}
                  </div>
                  <div className="muted">
                    {item.stock > 0 ? `В наличии: ${item.stock} шт.` : 'Нет в наличии'} · {formatPrice(item.price)} / шт.
                  </div>
                </div>
                <div className="cart-item__controls">
                  <div className="qty">
                    <button
                      type="button"
                      onClick={() => cart.setQty(item.productId, item.quantity - 1)}
                      disabled={item.quantity <= 1}
                      aria-label="Уменьшить количество"
                    >
                      −
                    </button>
                    <input
                      type="number"
                      min={1}
                      max={maxQty}
                      value={item.quantity}
                      onChange={(e) => cart.setQty(item.productId, Number(e.target.value) || 1)}
                      aria-label={`Количество: ${item.name}`}
                    />
                    <button
                      type="button"
                      onClick={() => cart.setQty(item.productId, item.quantity + 1)}
                      disabled={item.quantity >= maxQty}
                      aria-label="Увеличить количество"
                    >
                      +
                    </button>
                  </div>
                  <div className="cart-item__sum">{formatPrice(item.price * item.quantity)}</div>
                  <button type="button" className="btn btn--ghost btn--sm" onClick={() => cart.remove(item.productId)}>
                    Удалить
                  </button>
                </div>
              </li>
            );
          })}
        </ul>

        <aside className="cart-summary card card--flat">
          <h2>Итого</h2>
          <div className="cart-summary__row">
            <span>Товаров:</span>
            <span>{cart.count} шт.</span>
          </div>
          <div className="cart-summary__row cart-summary__total">
            <span>Сумма:</span>
            <span>{formatPrice(cart.total)}</span>
          </div>
          {!online && (
            <div className="alert alert--warn">
              Нет подключения к интернету. Оформление заказа станет доступно после восстановления связи.
            </div>
          )}
          <Link to="/checkout" className={`btn btn--primary btn--lg btn--block${!online ? ' btn--disabled' : ''}`} aria-disabled={!online}>
            Оформить заказ
          </Link>
          <Link to="/" className="btn btn--ghost btn--block">
            Продолжить покупки
          </Link>
          <button type="button" className="btn btn--ghost btn--sm btn--block" onClick={cart.clear}>
            Очистить корзину
          </button>
        </aside>
      </div>
    </div>
  );
}
