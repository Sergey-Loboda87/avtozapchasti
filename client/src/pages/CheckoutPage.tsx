import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api, ApiError } from '../api';
import { useOnline } from '../hooks';
import { useCart } from '../store/cart';
import type { Order } from '../types';
import { formatPrice } from '../utils';

export function CheckoutPage() {
  const cart = useCart();
  const online = useOnline();
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [comment, setComment] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [order, setOrder] = useState<Order | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (name.trim().length < 2) {
      setError('Укажите имя (минимум 2 символа)');
      return;
    }
    if (phone.replace(/\D/g, '').length < 10) {
      setError('Укажите корректный номер телефона (не менее 10 цифр)');
      return;
    }
    if (email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError('Некорректный e-mail');
      return;
    }
    if (!online) {
      setError('Нет подключения к интернету — оформление заказа временно недоступно.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await api.createOrder({
        customerName: name.trim(),
        phone: phone.trim(),
        email: email.trim() || undefined,
        comment: comment.trim() || undefined,
        items: cart.items.map((i) => ({ productId: i.productId, quantity: i.quantity })),
      });
      setOrder(res);
      cart.clear();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setError(`${err.message} Обновите страницу корзины, чтобы увидеть актуальные остатки.`);
      } else {
        setError(err instanceof Error ? err.message : 'Не удалось оформить заказ');
      }
    } finally {
      setSubmitting(false);
    }
  };

  if (order) {
    return (
      <div className="order-success card card--flat">
        <div className="order-success__icon" aria-hidden="true">
          ✓
        </div>
        <h1>Заказ оформлен!</h1>
        <p>
          Номер заказа: <strong>{order.number}</strong>
        </p>
        <p>
          Сумма: <strong>{formatPrice(order.total)}</strong>
        </p>
        <p className="muted">Менеджер свяжется с вами по телефону {order.phone} для подтверждения заказа.</p>

        <table className="table" style={{ marginTop: 16, textAlign: 'left' }}>
          <thead>
            <tr>
              <th>Товар</th>
              <th>Кол-во</th>
              <th>Сумма</th>
            </tr>
          </thead>
          <tbody>
            {order.items.map((it) => (
              <tr key={it.productId ?? it.article}>
                <td>
                  {it.name} <span className="muted">({it.article})</span>
                </td>
                <td>{it.quantity} шт.</td>
                <td>{formatPrice(it.lineTotal ?? it.price * it.quantity)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <div style={{ marginTop: 18 }}>
          <Link to="/" className="btn btn--primary">
            Вернуться в каталог
          </Link>
        </div>
      </div>
    );
  }

  if (cart.items.length === 0) {
    return (
      <div>
        <div className="page-head">
          <h1>Оформление заказа</h1>
        </div>
        <div className="empty-state">
          Корзина пуста — добавьте товары перед оформлением.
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
        <h1>Оформление заказа</h1>
        <p className="muted">Регистрация не требуется — достаточно имени и телефона.</p>
      </div>

      <div className="checkout-layout">
        <form className="card card--flat checkout-form" onSubmit={submit} noValidate>
          {!online && (
            <div className="alert alert--warn">Нет подключения к интернету. Оформление заказа недоступно офлайн.</div>
          )}
          {error && (
            <div className="alert alert--error" role="alert">
              {error}
            </div>
          )}
          <label className="field">
            <span className="field__label">
              Имя и фамилия <span className="req">*</span>
            </span>
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" required maxLength={150} />
          </label>
          <label className="field">
            <span className="field__label">
              Телефон <span className="req">*</span>
            </span>
            <input
              className="input"
              type="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+7 (___) ___-__-__"
              autoComplete="tel"
              required
              maxLength={40}
            />
          </label>
          <label className="field">
            <span className="field__label">E-mail</span>
            <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" maxLength={150} />
          </label>
          <label className="field">
            <span className="field__label">Комментарий к заказу</span>
            <textarea className="input" rows={3} value={comment} onChange={(e) => setComment(e.target.value)} maxLength={2000} />
          </label>
          <button type="submit" className="btn btn--primary btn--lg btn--block" disabled={submitting || !online}>
            {submitting ? 'Отправляем заказ…' : `Подтвердить заказ на ${formatPrice(cart.total)}`}
          </button>
          <p className="hint">Нажимая кнопку, вы соглашаетесь на обработку контактных данных для связи по заказу.</p>
        </form>

        <aside className="card card--flat checkout-summary">
          <h2>Ваш заказ</h2>
          <ul className="checkout-summary__list">
            {cart.items.map((i) => (
              <li key={i.productId}>
                <span>
                  {i.name} <span className="muted">× {i.quantity}</span>
                </span>
                <span>{formatPrice(i.price * i.quantity)}</span>
              </li>
            ))}
          </ul>
          <div className="cart-summary__row cart-summary__total">
            <span>Итого:</span>
            <span>{formatPrice(cart.total)}</span>
          </div>
          <Link to="/cart" className="btn btn--ghost btn--sm btn--block">
            ← Изменить корзину
          </Link>
        </aside>
      </div>
    </div>
  );
}
