import { Navigate, NavLink, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../../store/auth';

export function AdminLayout() {
  const { user, checking, logout } = useAuth();
  const location = useLocation();

  if (checking) return <div className="loading">Проверка доступа…</div>;
  if (!user) return <Navigate to="/admin/login" replace state={{ from: location.pathname }} />;

  return (
    <div className="admin">
      <div className="admin__head">
        <div>
          <h1>Админ-панель</h1>
          <div className="muted">
            Вы вошли как <strong>{user.username}</strong> · {user.role === 'admin' ? 'администратор' : 'менеджер'}
          </div>
        </div>
        <button type="button" className="btn btn--ghost btn--sm" onClick={logout}>
          Выйти
        </button>
      </div>

      <nav className="tabs" aria-label="Разделы админ-панели">
        <NavLink to="/admin/import" className={({ isActive }) => `tab${isActive ? ' tab--active' : ''}`}>
          Импорт Excel
        </NavLink>
        <NavLink to="/admin/products" className={({ isActive }) => `tab${isActive ? ' tab--active' : ''}`}>
          Товары
        </NavLink>
        <NavLink to="/admin/directories" className={({ isActive }) => `tab${isActive ? ' tab--active' : ''}`}>
          Справочники
        </NavLink>
        <NavLink to="/admin/orders" className={({ isActive }) => `tab${isActive ? ' tab--active' : ''}`}>
          Заказы
        </NavLink>
      </nav>

      <Outlet />
    </div>
  );
}
