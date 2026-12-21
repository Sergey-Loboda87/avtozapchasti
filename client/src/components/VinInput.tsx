import { useEffect, useState, type FormEvent } from 'react';
import { validateVinClient } from '../utils';

interface Props {
  initial?: string;
  loading?: boolean;
  onSearch: (vin: string) => void;
}

export function VinInput({ initial = '', loading = false, onSearch }: Props) {
  const [value, setValue] = useState(initial);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setValue(initial);
    setError(null);
  }, [initial]);

  const onChange = (raw: string) => {
    const cleaned = raw.toUpperCase().replace(/[^A-Z0-9А-ЯЁа-яё\- ]/g, '').slice(0, 17);
    setValue(cleaned);
    if (error) setError(null);
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const check = validateVinClient(value);
    if (!check.valid) {
      setError(check.error ?? 'Некорректный VIN');
      return;
    }
    setError(null);
    onSearch(check.normalized);
  };

  return (
    <form className="vin-form" onSubmit={submit} noValidate>
      <label className="field vin-form__field">
        <span className="field__label">VIN-код автомобиля</span>
        <div className="vin-form__row">
          <input
            className={`input input--mono${error ? ' input--error' : ''}`}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            placeholder="Например, JTNBE46K9K3123456"
            maxLength={17}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            aria-invalid={!!error}
            aria-describedby="vin-hint"
          />
          <button type="submit" className="btn btn--primary" disabled={loading}>
            {loading ? 'Подбираем…' : 'Подобрать'}
          </button>
        </div>
      </label>
      <div id="vin-hint" className="hint">
        {error ? (
          <span className="hint__error" role="alert">
            {error}
          </span>
        ) : (
          <>
            17 символов: латинские буквы и цифры, без букв I, O, Q. Сейчас введено: {value.replace(/[\s-]/g, '').length}/17
          </>
        )}
      </div>
    </form>
  );
}
