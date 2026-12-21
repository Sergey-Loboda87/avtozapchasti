import { Link } from 'react-router-dom';
import { useOnline } from '../hooks';

export function OfflinePage() {
  const online = useOnline();
  return (
    <div className="offline-page card card--flat">
      <div className="offline-page__icon" aria-hidden="true">
        ⚡
      </div>
      <h1>{online ? 'Офлайн-режим' : 'Вы сейчас офлайн'}</h1>
      {online ? (
        <p>
          Соединение восстановлено — все разделы магазина доступны. Эта страница открывается и без интернета: приложение
          сохраняет в кэш последние просмотренные страницы каталога, результаты подбора и корзину.
        </p>
      ) : (
        <p>
          Интернет недоступен, но приложение продолжает работать: открываются страницы, которые вы посещали ранее,
          показываются сохранённые результаты поиска и подбора по VIN, а корзина остаётся на месте.
        </p>
      )}
      <ul className="offline-page__list">
        <li>Каталог и карточки товаров открываются из кэша, если вы уже смотрели их раньше.</li>
        <li>Результаты последних запросов подбора по VIN и по модификации сохраняются на устройстве.</li>
        <li>Корзина хранится локально; оформить заказ можно после восстановления соединения.</li>
        <li>Персональные данные и данные администратора в офлайн-кэш не попадают.</li>
      </ul>
      <div className="offline-page__actions">
        <Link to="/" className="btn btn--primary">
          Открыть каталог
        </Link>
        <Link to="/selection" className="btn btn--secondary">
          Подбор по авто
        </Link>
        <Link to="/cart" className="btn btn--ghost">
          Корзина
        </Link>
      </div>
    </div>
  );
}
