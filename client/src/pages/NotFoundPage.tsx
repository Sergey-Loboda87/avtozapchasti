import { Link } from 'react-router-dom';

export function NotFoundPage() {
  return (
    <div className="empty-state">
      <h1>404 — страница не найдена</h1>
      <p className="muted">Возможно, ссылка устарела или страница была перемещена.</p>
      <div style={{ marginTop: 14 }}>
        <Link to="/" className="btn btn--primary">
          На главную
        </Link>
      </div>
    </div>
  );
}
