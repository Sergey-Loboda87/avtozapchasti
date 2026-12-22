import { useEffect, useState } from 'react';
import { api } from '../../api';
import { useAsync } from '../../hooks';
import { useOrdersEvents } from '../../hooks/useOrdersEvents';
import type { AdminOrder } from '../../types';
import { formatDateTime, formatPrice } from '../../utils';

const STATUS_LABEL: Record<string, string> = {
  new: 'Новый',
  assembled: 'Заказ собран',
  issued: 'Заказ выдан',
};

export function AdminOrders() {
  const { data, loading, error, reload } = useAsync(() => api.orders(), 'orders');
  const [updatingId, setUpdatingId] = useState<number | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // мгновенное обновление списка по SSE (новый заказ / смена статуса) + резервный опрос
  useOrdersEvents({ onNewOrder: reload, onOrderUpdated: reload }, true);
  useEffect(() => {
    const timer = window.setInterval(reload, 30000);
    return () => window.clearInterval(timer);
  }, [reload]);

  const changeStatus = async (order: AdminOrder, status: 'assembled' | 'issued') => {
    setUpdatingId(order.id);
    setActionError(null);
    try {
      await api.updateOrderStatus(order.id, status);
      window.dispatchEvent(new Event('orders:changed'));
      reload();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Не удалось изменить статус заказа');
    } finally {
      setUpdatingId(null);
    }
  };

  return (
    <div>
      <div className="admin__toolbar">
        <h2>Заказы</h2>
        <button type="button" className="btn btn--secondary btn--sm" onClick={reload} disabled={loading}>
          Обновить
        </button>
      </div>
      {error && (
        <div className="alert alert--error" role="alert">
          {error}
        </div>
      )}
      {actionError && (
        <div className="alert alert--error" role="alert" style={{ marginBottom: 12 }}>
          {actionError}
        </div>
      )}
      {loading && !data ? (
        <div className="loading">Загрузка заказов…</div>
      ) : data && data.items.length === 0 ? (
        <div className="empty-state">Заказов пока нет.</div>
      ) : data ? (
        <div className="orders">
          {data.items.map((o) => {
            const status = o.status || 'new';
            const busy = updatingId === o.id;
            return (
              <article key={o.id} className={`card card--flat order-card${status === 'new' ? ' order-card--new' : ''}`}>
                <div className="order-card__head">
                  <div>
                    <strong>{o.number}</strong> <span className="muted">от {formatDateTime(o.createdAt)}</span>{' '}
                    <span className={`order-status order-status--${status}`}>{STATUS_LABEL[status] ?? status}</span>
                  </div>
                  <div className="order-card__total">{formatPrice(o.total)}</div>
                </div>
                <div className="order-card__customer">
                  {o.customerName} · <a href={`tel:${o.phone}`}>{o.phone}</a>
                  {o.email ? ` · ${o.email}` : ''}
                </div>
                {o.comment && <div className="order-card__comment">Комментарий: {o.comment}</div>}
                <table className="table table--compact">
                  <tbody>
                    {o.items.map((it, i) => (
                      <tr key={i}>
                        <td>{it.article}</td>
                        <td>{it.name}</td>
                        <td className="cell-num">{it.quantity} шт.</td>
                        <td className="cell-num">{formatPrice(it.price * it.quantity)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className="order-card__footer">
                  <button
                    type="button"
                    className="btn btn--primary btn--sm"
                    disabled={status !== 'new' || busy}
                    onClick={() => changeStatus(o, 'assembled')}
                  >
                    {busy ? 'Сохранение…' : 'Заказ собран'}
                  </button>
                  <button
                    type="button"
                    className="btn btn--primary btn--sm"
                    disabled={status !== 'assembled' || busy}
                    onClick={() => changeStatus(o, 'issued')}
                  >
                    Заказ выдан
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
