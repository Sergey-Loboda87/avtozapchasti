import { api } from '../../api';
import { useAsync } from '../../hooks';
import { formatDateTime, formatPrice } from '../../utils';

export function AdminOrders() {
  const { data, loading, error, reload } = useAsync(() => api.orders(), 'orders');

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
      {loading && !data ? (
        <div className="loading">Загрузка заказов…</div>
      ) : data && data.items.length === 0 ? (
        <div className="empty-state">Заказов пока нет.</div>
      ) : data ? (
        <div className="orders">
          {data.items.map((o) => (
            <article key={o.id} className="card card--flat order-card">
              <div className="order-card__head">
                <div>
                  <strong>{o.number}</strong> <span className="muted">от {formatDateTime(o.createdAt)}</span>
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
            </article>
          ))}
        </div>
      ) : null}
    </div>
  );
}
