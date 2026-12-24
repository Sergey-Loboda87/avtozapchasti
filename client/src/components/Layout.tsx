import { Link, Outlet } from 'react-router-dom';
import { Header } from './Header';

export function Layout() {
  return (
    <div className="app">
      <Header />
      <main className="container main">
        <Outlet />
      </main>
      <footer className="footer">
        <div className="container footer__inner">
          <div>
            <strong>АвтоЗапчасти</strong> — подбор по VIN и по марке/модели/модификации.
          </div>
          <div className="footer__links">
            <Link to="/">Каталог</Link>
            <Link to="/search">Поиск по номеру</Link>
            <Link to="/selection">Подбор по авто</Link>
            <Link to="/cart">Корзина</Link>
            <Link to="/offline">Офлайн-режим</Link>
            <a href="/images/parts/credits.json" target="_blank" rel="noopener">
              Источники фото
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
