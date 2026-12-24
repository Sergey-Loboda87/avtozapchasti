import { useState } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { useOnline } from '../hooks';
import { useCart } from '../store/cart';
import { SearchForm } from './SearchForm';

export function Header() {
  const { count } = useCart();
  const online = useOnline();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  const initialSearch = location.pathname === '/search' ? (new URLSearchParams(location.search).get('q') ?? '') : '';

  return (
    <>
      <header className="header">
        <div className="container header__inner">
          <Link to="/" className="logo" onClick={close} aria-label="АвтоЗапчасти — на главную">
            <span className="logo__icon" aria-hidden="true">
              <svg viewBox="0 0 48 48" width="34" height="34">
                <rect width="48" height="48" rx="11" fill="#0f4c81" />
                <circle cx="24" cy="24" r="12.5" fill="none" stroke="#fff" strokeWidth="4.5" />
                <circle cx="24" cy="24" r="4" fill="#ffb703" />
                <g stroke="#fff" strokeWidth="3" strokeLinecap="round">
                  <line x1="24" y1="11.5" x2="24" y2="17" />
                  <line x1="24" y1="31" x2="24" y2="36.5" />
                  <line x1="11.5" y1="24" x2="17" y2="24" />
                  <line x1="31" y1="24" x2="36.5" y2="24" />
                </g>
              </svg>
            </span>
            <span className="logo__text">
              Авто<strong>Запчасти</strong>
            </span>
          </Link>

          <SearchForm initial={initialSearch} />

          <button
            type="button"
            className="burger"
            aria-label={open ? 'Закрыть меню' : 'Открыть меню'}
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
          >
            <span />
            <span />
            <span />
          </button>

          <nav className={`nav${open ? ' nav--open' : ''}`} aria-label="Основная навигация">
            <NavLink to="/" end className={({ isActive }) => `nav__link${isActive ? ' nav__link--active' : ''}`} onClick={close}>
              Каталог
            </NavLink>
            <NavLink
              to="/selection"
              className={({ isActive }) => `nav__link${isActive ? ' nav__link--active' : ''}`}
              onClick={close}
            >
              Подбор по авто
            </NavLink>
            <NavLink
              to="/cart"
              className={({ isActive }) => `nav__link nav__link--cart${isActive ? ' nav__link--active' : ''}`}
              onClick={close}
            >
              Корзина
              {count > 0 && <span className="cart-badge">{count > 99 ? '99+' : count}</span>}
            </NavLink>
          </nav>
        </div>
      </header>
      {!online && (
        <div className="offline-banner" role="status">
          <div className="container">
            Нет подключения к интернету — показаны сохранённые данные. Корзина доступна, оформление заказа появится после
            восстановления связи.
          </div>
        </div>
      )}
    </>
  );
}
