import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';

interface Props {
  initial?: string;
  variant?: 'header' | 'large';
}

const MAX_LEN = 120;

/**
 * Единая строка поиска в стиле онлайн-каталога: принимает номер детали
 * (артикул / OEM / кросс-номер), VIN, номер кузова или наименование запчасти.
 */
export function SearchForm({ initial = '', variant = 'header' }: Props) {
  const navigate = useNavigate();
  const [value, setValue] = useState(initial);

  useEffect(() => {
    setValue(initial);
  }, [initial]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const q = value.trim();
    if (!q) return;
    navigate(`/search?q=${encodeURIComponent(q)}`);
  };

  return (
    <form className={`search-form search-form--${variant}`} role="search" onSubmit={submit}>
      <input
        className="input search-form__input"
        value={value}
        onChange={(e) => setValue(e.target.value.slice(0, MAX_LEN))}
        placeholder="Номер детали, OEM, VIN или номер кузова"
        maxLength={MAX_LEN}
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
        aria-label="Поиск по номеру детали, OEM-номеру, VIN или номеру кузова"
      />
      <button type="submit" className="btn btn--primary search-form__btn">
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true">
          <circle cx="11" cy="11" r="7" />
          <line x1="16.5" y1="16.5" x2="21" y2="21" strokeLinecap="round" />
        </svg>
        <span className="search-form__btn-text">Найти</span>
      </button>
    </form>
  );
}
