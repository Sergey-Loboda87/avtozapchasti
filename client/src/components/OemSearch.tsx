import { useState, type FormEvent } from 'react';
import { api } from '../api';
import type { OemSearchResult } from '../types';
import { SelectionResults } from './SelectionResults';

/**
 * Поиск товаров по OEM-номеру / кросс-номеру из оригинального каталога.
 * Регламент подбора по номеру кузова: frame → комплектация в каталоге → узел на схеме → OEM-номер
 * → замены и аналоги → товар магазина.
 */
export function OemSearch() {
  const [value, setValue] = useState('');
  const [result, setResult] = useState<OemSearchResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const q = value.trim();
    if (!q) {
      setError('Введите OEM-номер или кросс-номер детали из каталога');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      setResult(await api.searchByOem(q));
    } catch (err) {
      setResult(null);
      setError(err instanceof Error ? err.message : 'Не удалось выполнить поиск по OEM-номеру');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="oem-search">
      <form className="vin-form" onSubmit={onSubmit} noValidate>
        <label className="field vin-form__field">
          <span className="field__label">OEM-номер или кросс-номер из каталога</span>
          <div className="vin-form__row">
            <input
              className="input input--mono"
              value={value}
              onChange={(e) => {
                setValue(
                  e.target.value
                    .toUpperCase()
                    .replace(/[^A-Z0-9\-/ ]/g, '')
                    .slice(0, 40),
                );
                if (error) setError(null);
              }}
              placeholder="Например: 12371-46020 или 48820-24010"
              maxLength={40}
              autoComplete="off"
              spellCheck={false}
              aria-label="OEM-номер или кросс-номер"
            />
            <button type="submit" className="btn btn--primary" disabled={loading}>
              {loading ? 'Ищем…' : 'Найти товары'}
            </button>
          </div>
        </label>
        <div className="hint">
          Дефисы и пробелы можно не ставить: «1237146020» найдёт «12371-46020». Поиск идёт по OEM-номеру, артикулу и
          кросс-номерам аналогов (в т.ч. сокращённым спискам вида «12361-15180/11180»).
        </div>
      </form>

      {error && (
        <div className="alert alert--error" role="alert" style={{ marginTop: 12 }}>
          {error}
        </div>
      )}

      {result && (
        <div style={{ marginTop: 16 }}>
          {result.items.length === 0 ? (
            <div className="empty-state">
              В каталоге магазина не найдено товаров с OEM-/кросс-номером «{result.query}». Проверьте номер по схеме узла или
              найдите деталь по названию/артикулу в каталоге.
            </div>
          ) : (
            <>
              <h3 className="subhead">
                Найдено по OEM-номеру «{result.query}»: {result.total}
              </h3>
              <p className="muted" style={{ marginTop: 0 }}>
                Товары и аналоги подобраны по OEM-/кросс-номерам. Перед заказом сверьте применимость детали с вашей
                комплектацией по каталогу (замены номеров и примечания к позиции).
              </p>
              <SelectionResults products={result.items} />
            </>
          )}
        </div>
      )}
    </div>
  );
}
