import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';

interface Props {
  initial?: string;
  initialPart?: string;
  variant?: 'large' | 'page';
}

const MAX_LEN = 120;
const MAX_PART_LEN = 80;

/**
 * Единая форма поиска: номер детали (артикул / OEM / кросс-номер), VIN, номер кузова
 * или наименование запчасти + необязательное уточнение по наименованию запчасти.
 * Все результаты открываются в одном окне на главной странице (вместе с каталогом).
 */
export function SearchForm({ initial = '', initialPart = '', variant = 'large' }: Props) {
  const navigate = useNavigate();
  const [value, setValue] = useState(initial);
  const [part, setPart] = useState(initialPart);
  const [suggestions, setSuggestions] = useState<{ name: string; count: number }[]>([]);
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [suggestLoading, setSuggestLoading] = useState(false);

  useEffect(() => {
    setValue(initial);
  }, [initial]);

  useEffect(() => {
    setPart(initialPart);
  }, [initialPart]);

  useEffect(() => {
    if (!suggestOpen) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setSuggestLoading(true);
      api
        .partSuggestions(part)
        .then((res) => {
          if (!cancelled) setSuggestions(res.items ?? []);
        })
        .catch(() => {
          if (!cancelled) setSuggestions([]);
        })
        .finally(() => {
          if (!cancelled) setSuggestLoading(false);
        });
    }, 120);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [part, suggestOpen]);

  const onMainChange = (raw: string) => {
    setValue(raw.slice(0, MAX_LEN));
  };

  const onPartChange = (raw: string) => {
    setPart(raw.replace(/[^A-Za-zА-Яа-яЁё0-9\-/ ]/g, '').slice(0, MAX_PART_LEN));
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const main = value.trim();
    const partVal = part.trim();
    if (!main && !partVal) return;
    const next = new URLSearchParams();
    if (main) next.set('q', main);
    if (partVal) next.set('part', partVal);
    setSuggestOpen(false);
    navigate(`/?${next.toString()}`);
  };

  return (
    <form className={`search-form search-form--${variant} search-form--with-part`} role="search" onSubmit={submit}>
      <div className="search-form__fields">
        <input
          className="input search-form__input"
          value={value}
          onChange={(e) => onMainChange(e.target.value)}
          placeholder="Номер детали, OEM, VIN или номер кузова"
          maxLength={MAX_LEN}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          aria-label="Номер детали, OEM-номер, VIN или номер кузова"
        />
        <div className="part-combobox search-form__part">
          <input
            className="input"
            value={part}
            onChange={(e) => {
              onPartChange(e.target.value);
              setSuggestOpen(true);
            }}
            onFocus={() => setSuggestOpen(true)}
            onBlur={() => window.setTimeout(() => setSuggestOpen(false), 120)}
            placeholder="Наименование запчасти (необязательно): амортизаторы, колодки…"
            maxLength={MAX_PART_LEN}
            autoComplete="off"
            spellCheck={false}
            aria-label="Наименование запчасти (необязательно)"
            aria-autocomplete="list"
            aria-expanded={suggestOpen}
          />
          {suggestOpen && (
            <ul className="part-combobox__list" role="listbox" aria-label="Виды запчастей из каталога">
              {suggestLoading && suggestions.length === 0 && <li className="part-combobox__hint">Загрузка…</li>}
              {!suggestLoading && suggestions.length === 0 && (
                <li className="part-combobox__hint">Ничего не найдено — введите название своими словами</li>
              )}
              {suggestions.map((s) => (
                <li key={s.name} role="option" aria-selected={false}>
                  <button
                    type="button"
                    className="part-combobox__item"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      setPart(s.name);
                      setSuggestOpen(false);
                    }}
                  >
                    <span>{s.name}</span>
                    <span className="part-combobox__count">{s.count}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      <button type="submit" className="btn btn--primary search-form__btn">
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true">
          <circle cx="11" cy="11" r="7" />
          <line x1="16.5" y1="16.5" x2="21" y2="21" strokeLinecap="round" />
        </svg>
        <span>Найти</span>
      </button>
    </form>
  );
}
