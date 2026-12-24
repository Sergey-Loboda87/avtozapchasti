import { useState, type FormEvent } from 'react';
import { api } from '../api';
import type { CatalogLink, UnifiedSearchResult, UnifiedSearchVehicle } from '../types';

interface Props {
  vehicle?: UnifiedSearchVehicle | null;
}

/** Ссылки на онлайн-каталоги со схемами, пока автомобиль не выбран. */
const GENERIC_CATALOGS: CatalogLink[] = [
  {
    id: 'amayama',
    name: 'Amayama',
    url: 'https://www.amayama.com/',
    kind: 'catalog',
    primary: true,
    description: 'Оригинальный онлайн-каталог Amayama — схемы узлов и номера деталей',
  },
  {
    id: 'arimas',
    name: 'ARIMAS',
    url: 'https://arimas.ru/catalog/',
    kind: 'catalog',
    primary: false,
    description: 'Оригинальные каталоги ARIMAS со схемами узлов',
  },
  {
    id: 'autocompas',
    name: 'Autocompas',
    url: 'https://www.autocompas.ru/original-catalogs/',
    kind: 'catalog',
    primary: false,
    description: 'Оригинальные каталоги Autocompas',
  },
  {
    id: 'partsouq',
    name: 'PartSouq',
    url: 'https://partsouq.com/',
    kind: 'catalog',
    primary: false,
    description: 'Онлайн-каталог PartSouq со схемами узлов',
  },
  {
    id: 'jpsheet',
    name: 'JP Sheet',
    url: 'https://jpsheet.com/',
    kind: 'decoder',
    primary: false,
    description: 'Декодер японских номеров кузова JP Sheet',
  },
];

/**
 * Правая колонка главной страницы: ввод номера кузова/VIN и список онлайн-каталогов,
 * ссылки которых открывают схемы для выбранной модели.
 * Подобранные запчасти здесь не выводятся — они показываются в разделе подбора.
 */
export function OnlineSchemesPanel({ vehicle }: Props) {
  const [bodyNumber, setBodyNumber] = useState('');
  const [resolved, setResolved] = useState<UnifiedSearchResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const activeVehicle = vehicle ?? resolved?.vehicle ?? null;
  const catalogs = activeVehicle?.catalogs?.length ? activeVehicle.catalogs : GENERIC_CATALOGS;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const value = bodyNumber.trim();
    if (!value) return;
    setLoading(true);
    setError(null);
    try {
      const res = await api.unifiedSearch({ q: value, catalog: true, page: 1, limit: 1 });
      setResolved(res);
    } catch (err) {
      setResolved(null);
      setError(err instanceof Error ? err.message : 'Не удалось найти автомобиль по номеру кузова');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="online-schemes">
      <div className="online-schemes__block">
        <h3>Схемы узлов из онлайн-каталога</h3>
        <p className="muted">
          {activeVehicle
            ? 'Каталоги для выбранной модели — откроются в онлайн-каталоге:'
            : 'Введите номер кузова или VIN — откроем каталоги для выбранной модели:'}
        </p>

        {!vehicle && (
          <form className="online-schemes__form" onSubmit={submit}>
            <label className="field">
              <span className="field__label">Номер кузова или VIN</span>
              <input
                className="input"
                value={bodyNumber}
                onChange={(e) => setBodyNumber(e.target.value.slice(0, 40).toUpperCase())}
                placeholder="SF5-055089, NZE141-6012345"
                maxLength={40}
                autoComplete="off"
                spellCheck={false}
                aria-label="Номер кузова или VIN для каталога"
              />
            </label>
            <button type="submit" className="btn btn--primary btn--sm btn--block" disabled={loading || !bodyNumber.trim()}>
              {loading ? 'Ищем автомобиль…' : 'Найти каталог'}
            </button>
          </form>
        )}

        {error && (
          <div className="alert alert--error online-schemes__error" role="alert">
            {error}
          </div>
        )}

        {activeVehicle && (
          <div className="online-schemes__vehicle">
            Автомобиль: <strong>{activeVehicle.title || activeVehicle.input}</strong>
          </div>
        )}

        <div className="online-schemes__catalogs">
          {catalogs.map((c) => (
            <a
              key={c.id}
              className={`btn btn--sm btn--block ${c.primary ? 'btn--primary' : 'btn--ghost'}`}
              href={c.url}
              target="_blank"
              rel="noopener noreferrer"
              title={c.description}
            >
              {c.kind === 'decoder' ? 'Декодер: ' : ''}
              {c.name} ↗
            </a>
          ))}
        </div>
      </div>
    </div>
  );
}
