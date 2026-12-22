import { useEffect, useState, type FormEvent } from 'react';
import { api } from '../api';
import { validateVehicleIdClient } from '../utils';

interface Props {
  initial?: string;
  initialPart?: string;
  loading?: boolean;
  onSearch: (query: string, part?: string) => void;
}

const MAX_LEN = 24;
const MAX_PART_LEN = 80;

/**
 * Поле подбора по VIN (17 символов) или номеру кузова (frame): NZE141-6012345, DBA-NZE141-6012345, BNR34-001234.
 * Рядом — необязательное поле наименования запчасти со списком видов запчастей из каталога (подсказки с количеством).
 */
export function VinInput({ initial = '', initialPart = '', loading = false, onSearch }: Props) {
  const [value, setValue] = useState(initial);
  const [part, setPart] = useState(initialPart);
  const [error, setError] = useState<string | null>(null);
  const [suggestions, setSuggestions] = useState<{ name: string; count: number }[]>([]);
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [suggestLoading, setSuggestLoading] = useState(false);

  useEffect(() => {
    setValue(initial);
    setError(null);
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

  const onChange = (raw: string) => {
    const cleaned = raw
      .toUpperCase()
      .replace(/[‐‑‒–—−]/g, '-')
      .replace(/[^A-Z0-9А-ЯЁа-яё\- ]/g, '')
      .slice(0, MAX_LEN);
    setValue(cleaned);
    if (error) setError(null);
  };

  const onPartChange = (raw: string) => {
    setPart(raw.replace(/[^A-Za-zА-Яа-яЁё0-9\-/ ]/g, '').slice(0, MAX_PART_LEN));
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const partVal = part.trim();
    if (!value.trim() && partVal) {
      // номер кузова/VIN не указан — поиск всех товаров по наименованию запчасти
      setError(null);
      setSuggestOpen(false);
      onSearch('', partVal);
      return;
    }
    const check = validateVehicleIdClient(value);
    if (!check.valid) {
      setError(check.error ?? 'Некорректный номер');
      return;
    }
    setError(null);
    setSuggestOpen(false);
    onSearch(check.normalized, partVal || undefined);
  };

  return (
    <form className="vin-form" onSubmit={submit} noValidate>
      <div className="vin-form__fields">
        <label className="field vin-form__field">
          <span className="field__label">VIN или номер кузова</span>
          <input
            className={`input input--mono${error ? ' input--error' : ''}`}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            placeholder="VIN: JTNBE46K9K3123456 · кузов: NZE141-6012345"
            maxLength={MAX_LEN}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            aria-invalid={!!error}
            aria-describedby="vin-hint"
          />
        </label>
        <label className="field vin-form__field vin-form__field--part">
          <span className="field__label">Наименование запчасти (необязательно)</span>
          <div className="part-combobox">
            <input
              className="input"
              value={part}
              onChange={(e) => {
                onPartChange(e.target.value);
                setSuggestOpen(true);
              }}
              onFocus={() => setSuggestOpen(true)}
              onBlur={() => window.setTimeout(() => setSuggestOpen(false), 120)}
              placeholder="Выберите из каталога: амортизаторы, колодки…"
              maxLength={MAX_PART_LEN}
              autoComplete="off"
              spellCheck={false}
              aria-autocomplete="list"
              aria-expanded={suggestOpen}
              aria-describedby="vin-hint"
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
        </label>
        <button type="submit" className="btn btn--primary vin-form__submit" disabled={loading}>
          {loading ? 'Подбираем…' : 'Подобрать'}
        </button>
      </div>
      <div id="vin-hint" className="hint">
        {error ? (
          <span className="hint__error" role="alert">
            {error}
          </span>
        ) : (
          <>
            VIN — 17 символов (латиница и цифры, без I, O, Q). Номер кузова — код и серия через дефис: NZE141-6012345 или
            DBA-NZE141-6012345. Наименование запчасти можно выбрать из списка каталога или ввести своими словами. Без
            наименования покажем все товары для номера кузова; без номера кузова — все товары по наименованию.
          </>
        )}
      </div>
    </form>
  );
}
