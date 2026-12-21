import { useEffect, useState } from 'react';
import { api } from '../api';
import type { ModInfo, SimpleRef } from '../types';
import { modLabel } from '../utils';

interface Props {
  onSelect: (mod: ModInfo | null) => void;
  selectedId?: number | null;
}

/** Каскадный выбор: марка → модель → модификация (год, двигатель, КПП). */
export function CascadeSelect({ onSelect, selectedId }: Props) {
  const [makes, setMakes] = useState<SimpleRef[]>([]);
  const [models, setModels] = useState<SimpleRef[]>([]);
  const [mods, setMods] = useState<ModInfo[]>([]);

  const [makeId, setMakeId] = useState<number | ''>('');
  const [modelId, setModelId] = useState<number | ''>('');
  const [modId, setModId] = useState<number | ''>(selectedId ?? '');

  const [loadingMakes, setLoadingMakes] = useState(true);
  const [loadingModels, setLoadingModels] = useState(false);
  const [loadingMods, setLoadingMods] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .makes()
      .then((res) => {
        if (!cancelled) setMakes(res.items);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Не удалось загрузить список марок');
      })
      .finally(() => {
        if (!cancelled) setLoadingMakes(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    setModels([]);
    setMods([]);
    setModelId('');
    setModId('');
    if (!makeId) return;
    let cancelled = false;
    setLoadingModels(true);
    setError(null);
    api
      .models(Number(makeId))
      .then((res) => {
        if (!cancelled) setModels(res.items);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Не удалось загрузить модели');
      })
      .finally(() => {
        if (!cancelled) setLoadingModels(false);
      });
    return () => {
      cancelled = true;
    };
  }, [makeId]);

  useEffect(() => {
    setMods([]);
    setModId('');
    if (!modelId) {
      onSelect(null);
      return;
    }
    let cancelled = false;
    setLoadingMods(true);
    setError(null);
    api
      .mods(Number(modelId))
      .then((res) => {
        if (!cancelled) {
          setMods(res.items);
          // Если модификация одна — выбираем её автоматически
          if (res.items.length === 1) {
            setModId(res.items[0].id);
            onSelect(res.items[0]);
          } else {
            onSelect(null);
          }
        }
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Не удалось загрузить модификации');
      })
      .finally(() => {
        if (!cancelled) setLoadingMods(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modelId]);

  const onModChange = (raw: string) => {
    const id = raw ? Number(raw) : '';
    setModId(id);
    onSelect(id ? mods.find((m) => m.id === id) ?? null : null);
  };

  return (
    <div className="cascade">
      <div className="cascade__grid">
        <label className="field">
          <span className="field__label">1. Марка</span>
          <select
            className="input"
            value={makeId}
            onChange={(e) => setMakeId(e.target.value ? Number(e.target.value) : '')}
            disabled={loadingMakes}
          >
            <option value="">{loadingMakes ? 'Загрузка…' : 'Выберите марку'}</option>
            {makes.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </label>

        <label className="field">
          <span className="field__label">2. Модель</span>
          <select
            className="input"
            value={modelId}
            onChange={(e) => setModelId(e.target.value ? Number(e.target.value) : '')}
            disabled={!makeId || loadingModels}
          >
            <option value="">
              {!makeId ? 'Сначала выберите марку' : loadingModels ? 'Загрузка…' : models.length ? 'Выберите модель' : 'Нет моделей'}
            </option>
            {models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </label>

        <label className="field">
          <span className="field__label">3. Модификация (год, двигатель, КПП)</span>
          <select className="input" value={modId} onChange={(e) => onModChange(e.target.value)} disabled={!modelId || loadingMods}>
            <option value="">
              {!modelId
                ? 'Сначала выберите модель'
                : loadingMods
                  ? 'Загрузка…'
                  : mods.length
                    ? 'Выберите модификацию'
                    : 'Нет модификаций'}
            </option>
            {mods.map((m) => (
              <option key={m.id} value={m.id}>
                {modLabel(m)}
              </option>
            ))}
          </select>
        </label>
      </div>
      {!loadingMods && modelId && mods.length === 0 && (
        <p className="hint">Для этой модели пока не указано ни одной модификации — подбор по ней недоступен.</p>
      )}
      {error && (
        <p className="alert alert--error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
