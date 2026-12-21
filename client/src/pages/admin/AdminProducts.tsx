import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../api';
import { Pagination } from '../../components/Pagination';
import { useAsync } from '../../hooks';
import { useAuth } from '../../store/auth';
import { formatPrice } from '../../utils';

export function AdminProducts() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const [qInput, setQInput] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [actionError, setActionError] = useState<string | null>(null);

  const { data, loading, error, reload } = useAsync(
    () => api.products({ q: q || undefined, page, limit: 20, sort: 'name' }),
    `${q}|${page}`,
  );

  const onSearch = (e: FormEvent) => {
    e.preventDefault();
    setPage(1);
    setQ(qInput.trim());
  };

  const onDelete = async (id: number, name: string, article: string) => {
    if (!window.confirm(`Удалить товар «${name}» (арт. ${article})? Применимость и связи с заказами будут удалены.`)) return;
    setActionError(null);
    try {
      await api.deleteProduct(id);
      reload();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Не удалось удалить товар');
    }
  };

  return (
    <div>
      <div className="admin__toolbar">
        <form className="filters__search" onSubmit={onSearch}>
          <input
            className="input"
            type="search"
            placeholder="Поиск по артикулу, названию, OEM…"
            value={qInput}
            onChange={(e) => setQInput(e.target.value)}
            aria-label="Поиск товаров"
          />
          <button type="submit" className="btn btn--primary">
            Найти
          </button>
        </form>
        <Link to="/admin/products/new" className="btn btn--secondary">
          + Добавить товар
        </Link>
      </div>

      {actionError && (
        <div className="alert alert--error" role="alert">
          {actionError}
        </div>
      )}
      {error && (
        <div className="alert alert--error" role="alert">
          {error}
        </div>
      )}

      {loading && !data ? (
        <div className="loading">Загрузка товаров…</div>
      ) : data && data.items.length === 0 ? (
        <div className="empty-state">Товары не найдены.</div>
      ) : data ? (
        <>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Артикул</th>
                  <th>Наименование</th>
                  <th>Бренд</th>
                  <th>Категория</th>
                  <th className="cell-num">Цена</th>
                  <th className="cell-num">Остаток</th>
                  <th>Действия</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((p) => (
                  <tr key={p.id}>
                    <td>
                      <code>{p.article}</code>
                    </td>
                    <td>
                      <Link to={`/admin/products/${p.id}`}>{p.name}</Link>
                    </td>
                    <td>{p.brandName}</td>
                    <td>{p.categoryName}</td>
                    <td className="cell-num">{formatPrice(p.price)}</td>
                    <td className="cell-num">{p.stock}</td>
                    <td className="cell-actions">
                      <Link to={`/admin/products/${p.id}`} className="btn btn--ghost btn--xs">
                        Изменить
                      </Link>
                      {isAdmin && (
                        <button type="button" className="btn btn--ghost btn--xs btn--danger-text" onClick={() => onDelete(p.id, p.name, p.article)}>
                          Удалить
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="muted" style={{ marginTop: 10 }}>
            Всего товаров: {data.total}
          </div>
          <Pagination page={data.page} pages={data.pages} onChange={setPage} />
        </>
      ) : null}
    </div>
  );
}
