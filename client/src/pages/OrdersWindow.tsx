import { Navigate, useLocation } from 'react-router-dom';
import { useNewOrdersCount } from '../hooks/useNewOrdersCount';
import { useAuth } from '../store/auth';
import { AdminOrders } from './admin/AdminOrders';

/** Отдельное окно для работы с заказами (не смешивается с админ-панелью). */
export function OrdersWindow() {
  const { user, checking, logout } = useAuth();
  const location = useLocation();
  const newOrdersCount = useNewOrdersCount(!!user && !checking);

  if (checking) return <div className="loading">Проверка доступа…</div>;
  if (!user) return <Navigate to="/admin/login" replace state={{ from: location.pathname }} />;

  return (
    <div className="admin orders-window">
      <div className="admin__head">
        <div>
          <h1>Окно заказов</h1>
          <div className="muted">
            Вы вошли как <strong>{user.username}</strong> · {user.role === 'admin' ? 'администратор' : 'менеджер'}
          </div>
        </div>
        <div className="admin__head-actions">
          <span
            className={`admin__bell${newOrdersCount > 0 ? ' admin__bell--active' : ''}`}
            title={newOrdersCount > 0 ? `Новые заказы: ${newOrdersCount}` : 'Новых заказов нет'}
          >
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
              <path d="M13.73 21a2 2 0 0 1-3.46 0" />
            </svg>
            {newOrdersCount > 0 && (
              <span className="admin__bell-badge">{newOrdersCount > 99 ? '99+' : newOrdersCount}</span>
            )}
          </span>
          <button type="button" className="btn btn--ghost btn--sm" onClick={logout}>
            Выйти
          </button>
        </div>
      </div>

      <AdminOrders />
    </div>
  );
}
