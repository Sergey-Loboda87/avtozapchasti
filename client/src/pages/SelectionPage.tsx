import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { CascadeSelect } from '../components/CascadeSelect';
import { SelectionResults } from '../components/SelectionResults';
import { VinInput } from '../components/VinInput';
import type { ModInfo, Product, VinSelectionResult } from '../types';
import { modFullLabel } from '../utils';

const RESOLVED_BY_LABEL: Record<string, string> = {
  manual: 'модификация выбрана вручную',
  vin_prefix: 'модификация определена по VIN-префиксу',
  wmi_year: 'модификация определена по марке (WMI) и году выпуска',
};

export function SelectionPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const vinParam = (searchParams.get('vin') ?? '').trim().toUpperCase();
  const modParam = searchParams.get('mod') ? Number(searchParams.get('mod')) : null;

  // --- Состояние подбора по VIN ---
  const [vinResult, setVinResult] = useState<VinSelectionResult | null>(null);
  const [vinLoading, setVinLoading] = useState(false);
  const [vinError, setVinError] = useState<string | null>(null);

  const runVinSearch = useCallback(async (rawVin: string, modId?: number | null) => {
    const vin = rawVin.trim().toUpperCase();
    setVinLoading(true);
    setVinError(null);
    try {
      const res = await api.selectVin(vin, modId);
      setVinResult(res);
    } catch (err) {
      setVinResult(null);
      setVinError(err instanceof Error ? err.message : 'Не удалось выполнить подбор по VIN');
    } finally {
      setVinLoading(false);
    }
  }, []);

  // Запуск подбора при наличии VIN в адресной строке
  useEffect(() => {
    if (vinParam) {
      void runVinSearch(vinParam, modParam);
    } else {
      setVinResult(null);
      setVinError(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vinParam]);

  const onVinSubmit = (vin: string) => {
    const next = new URLSearchParams(searchParams);
    next.set('vin', vin);
    next.delete('mod');
    setSearchParams(next, { replace: false });
    // если VIN не изменился — перезапускаем вручную
    if (vin === vinParam) void runVinSearch(vin, null);
  };

  const onChooseCandidate = (modId: number) => {
    void runVinSearch(vinResult?.vin ?? vinParam, modId);
  };

  // --- Состояние каскадного подбора ---
  const [cascadeMod, setCascadeMod] = useState<ModInfo | null>(null);
  const [modProducts, setModProducts] = useState<Product[] | null>(null);
  const [modLoading, setModLoading] = useState(false);
  const [modError, setModError] = useState<string | null>(null);

  // Восстановление модификации из адресной строки (?mod=ID)
  useEffect(() => {
    if (!modParam) return;
    if (cascadeMod?.id === modParam) return;
    let cancelled = false;
    api
      .mod(modParam)
      .then((mod) => {
        if (!cancelled) setCascadeMod(mod);
      })
      .catch(() => {
        /* несуществующая модификация в URL — просто игнорируем */
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modParam]);

  useEffect(() => {
    if (!cascadeMod) {
      setModProducts(null);
      setModError(null);
      return;
    }
    let cancelled = false;
    setModLoading(true);
    setModError(null);
    api
      .modProducts(cascadeMod.id)
      .then((res) => {
        if (!cancelled) setModProducts(res.items);
      })
      .catch((err) => {
        if (!cancelled) {
          setModProducts(null);
          setModError(err instanceof Error ? err.message : 'Не удалось загрузить товары');
        }
      })
      .finally(() => {
        if (!cancelled) setModLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [cascadeMod]);

  const onCascadeSelect = (mod: ModInfo | null) => {
    setCascadeMod(mod);
    const next = new URLSearchParams(searchParams);
    if (mod) next.set('mod', String(mod.id));
    else next.delete('mod');
    setSearchParams(next, { replace: true });
  };

  return (
    <div>
      <div className="page-head">
        <h1>Подбор запчастей по автомобилю</h1>
        <p className="muted">Два способа: по VIN-коду (точнее) или вручную по марке, модели и модификации.</p>
      </div>

      {/* ---------------------------- Подбор по VIN ---------------------------- */}
      <section className="panel" aria-labelledby="vin-title">
        <h2 id="vin-title">Способ 1. По VIN-коду</h2>
        <VinInput initial={vinParam} loading={vinLoading} onSearch={onVinSubmit} />

        {vinError && (
          <div className="alert alert--error" role="alert" style={{ marginTop: 14 }}>
            {vinError}
          </div>
        )}

        {vinResult && (
          <div className="vin-result">
            {vinResult.fromCache && (
              <div className="alert alert--warn">
                Офлайн-режим: показаны сохранённые результаты подбора для VIN {vinResult.vin}.
              </div>
            )}

            {vinResult.status === 'resolved' && vinResult.resolvedMod && (
              <div className="alert alert--success">
                <div>
                  <strong>VIN {vinResult.vin}</strong>
                  {vinResult.make ? ` · ${vinResult.make.name}` : ''}
                  {vinResult.year ? `, ${vinResult.year} г.` : ''}
                </div>
                <div>
                  Модификация: <strong>{modFullLabel(vinResult.resolvedMod)}</strong>
                </div>
                <div className="alert__note">
                  {vinResult.resolvedBy ? RESOLVED_BY_LABEL[vinResult.resolvedBy] : ''}
                </div>
              </div>
            )}

            {vinResult.status === 'ambiguous' && (
              <div className="alert alert--warn">
                <div>
                  <strong>VIN {vinResult.vin}</strong>
                  {vinResult.make ? ` · ${vinResult.make.name}` : ''}
                  {vinResult.year ? `, ${vinResult.year} г.` : ''}
                </div>
                <div>
                  VIN распознан неоднозначно. Выберите модификацию автомобиля, чтобы показать все подходящие запчасти:
                </div>
                <div className="candidates">
                  {vinResult.candidates.map((c) => (
                    <button key={c.id} type="button" className="candidate" onClick={() => onChooseCandidate(c.id)} disabled={vinLoading}>
                      {modFullLabel(c)}
                    </button>
                  ))}
                </div>
                {vinResult.products.length > 0 && (
                  <div className="alert__note">
                    Ниже уже показаны товары с точным совпадением по VIN-префиксу — они подходят независимо от выбора
                    модификации.
                  </div>
                )}
              </div>
            )}

            {vinResult.status === 'unrecognized' && (
              <div className="alert alert--info">
                <div>
                  <strong>VIN {vinResult.vin}</strong> — не удалось однозначно определить автомобиль.
                </div>
                <div>Воспользуйтесь подбором по марке и модели ниже.</div>
                {vinResult.notes.length > 0 && (
                  <ul className="notes">
                    {vinResult.notes.map((n, i) => (
                      <li key={i}>{n}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {(vinResult.status === 'resolved' || vinResult.products.length > 0) && (
              <div style={{ marginTop: 18 }}>
                <h3 className="subhead">Подходящие запчасти</h3>
                <SelectionResults
                  products={vinResult.products}
                  emptyText="Для этого автомобиля пока нет подходящих товаров в каталоге."
                />
              </div>
            )}
          </div>
        )}
      </section>

      {/* --------------------- Подбор по марке/модели/модификации --------------------- */}
      <section className="panel" aria-labelledby="cascade-title">
        <h2 id="cascade-title">Способ 2. По марке, модели и модификации</h2>
        <CascadeSelect onSelect={onCascadeSelect} selectedId={modParam} />

        {modLoading && <div className="loading" style={{ marginTop: 14 }}>Загрузка подходящих товаров…</div>}
        {modError && (
          <div className="alert alert--error" role="alert" style={{ marginTop: 14 }}>
            {modError}
          </div>
        )}
        {cascadeMod && !modLoading && !modError && modProducts && (
          <div style={{ marginTop: 18 }}>
            <div className="selected-mod">
              Выбрано: <strong>{modFullLabel(cascadeMod)}</strong>
            </div>
            <SelectionResults products={modProducts} emptyText="Для этой модификации пока нет подходящих товаров." />
          </div>
        )}
      </section>
    </div>
  );
}
