import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { SelectionResults } from '../components/SelectionResults';
import { VinInput } from '../components/VinInput';
import type { CatalogLink, ChassisCodeInfo, PartOnlySearchResult, VinSelectionResult } from '../types';
import { modFullLabel } from '../utils';

const RESOLVED_BY_LABEL: Record<string, string> = {
  manual: 'модификация выбрана вручную',
  vin_prefix: 'модификация определена по VIN-префиксу',
  wmi_year: 'модификация определена по марке (WMI) и году выпуска',
};

function chassisYears(c: ChassisCodeInfo): string {
  if (c.yearFrom !== null && c.yearTo !== null) return c.yearFrom === c.yearTo ? `${c.yearFrom}` : `${c.yearFrom}–${c.yearTo}`;
  if (c.yearFrom !== null) return `${c.yearFrom}+`;
  if (c.yearTo !== null) return `до ${c.yearTo}`;
  return 'годы неизвестны';
}

function chassisTitle(c: ChassisCodeInfo): string {
  return `${c.code} — ${c.makeName} ${c.modelName}${c.generation ? ` (${c.generation})` : ''} · ${chassisYears(c)}`;
}

/** Блок «Каталог запчастей для этого автомобиля»: открытие внешних онлайн-каталогов (Amayama, PartSouq …). */
function CatalogLauncher({ catalogs }: { catalogs?: CatalogLink[] }) {
  if (!catalogs || catalogs.length === 0) return null;
  const primary = catalogs.find((c) => c.primary) ?? catalogs[0];
  const others = catalogs.filter((c) => c !== primary);
  return (
    <div className="catalog-launcher card card--flat">
      <div className="catalog-launcher__text">
        <div className="catalog-launcher__title">Каталог запчастей для этого автомобиля</div>
        <div className="muted">{primary.description}</div>
      </div>
      <div className="catalog-launcher__actions">
        <a className="btn btn--primary btn--lg" href={primary.url} target="_blank" rel="noopener noreferrer">
          Открыть каталог {primary.name} ↗
        </a>
        {others.map((c) => (
          <a
            key={c.id}
            className="btn btn--ghost btn--sm"
            href={c.url}
            target="_blank"
            rel="noopener noreferrer"
            title={c.description}
          >
            {c.kind === 'decoder' ? 'Декодер: ' : 'Другой каталог: '}
            {c.name} ↗
          </a>
        ))}
      </div>
    </div>
  );
}

interface SelectionPageProps {
  /** Встроено в главную страницу (без заголовка страницы) */
  embedded?: boolean;
  /** Форма ввода уже находится на главной странице (в hero) — показать только результаты */
  hideForm?: boolean;
}

export function SelectionPage({ embedded = false, hideForm = false }: SelectionPageProps = {}) {
  const [searchParams, setSearchParams] = useSearchParams();
  const vinParam = (searchParams.get('vin') ?? '').trim().toUpperCase();
  const partParam = (searchParams.get('part') ?? '').trim();
  const modParam = searchParams.get('mod') ? Number(searchParams.get('mod')) : null;

  // --- Состояние подбора по VIN или номеру кузова ---
  const [vinResult, setVinResult] = useState<VinSelectionResult | null>(null);
  const [vinLoading, setVinLoading] = useState(false);
  const [vinError, setVinError] = useState<string | null>(null);
  // --- Состояние поиска только по наименованию запчасти (без номера кузова/VIN) ---
  const [partOnly, setPartOnly] = useState<PartOnlySearchResult | null>(null);
  const [partLoading, setPartLoading] = useState(false);
  const [partError, setPartError] = useState<string | null>(null);

  const runVinSearch = useCallback(
    async (rawVin: string, modId?: number | null, chassisId?: number | null, part?: string | null) => {
      const vin = rawVin.trim().toUpperCase();
      setVinLoading(true);
      setVinError(null);
      try {
        const res = await api.selectVin(vin, modId, chassisId, part ?? null);
        setVinResult(res);
      } catch (err) {
        setVinResult(null);
        setVinError(err instanceof Error ? err.message : 'Не удалось выполнить подбор');
      } finally {
        setVinLoading(false);
      }
    },
    [],
  );

  const runPartSearch = useCallback(async (rawPart: string) => {
    setPartLoading(true);
    setPartError(null);
    try {
      const res = await api.searchByPart(rawPart);
      setPartOnly(res);
    } catch (err) {
      setPartOnly(null);
      setPartError(err instanceof Error ? err.message : 'Не удалось выполнить поиск по наименованию');
    } finally {
      setPartLoading(false);
    }
  }, []);

  // Запуск подбора при наличии параметров в адресной строке
  useEffect(() => {
    if (vinParam) {
      setPartOnly(null);
      setPartError(null);
      void runVinSearch(vinParam, modParam, null, partParam);
    } else if (partParam) {
      setVinResult(null);
      setVinError(null);
      void runPartSearch(partParam);
    } else {
      setVinResult(null);
      setVinError(null);
      setPartOnly(null);
      setPartError(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vinParam, partParam]);

  const onVinSubmit = (vin: string, part?: string) => {
    const next = new URLSearchParams(searchParams);
    if (vin) next.set('vin', vin);
    else next.delete('vin');
    if (part) next.set('part', part);
    else next.delete('part');
    next.delete('mod');
    setSearchParams(next, { replace: false });
    // если значение не изменилось — перезапускаем вручную
    if (vin === vinParam && (part ?? '') === partParam) {
      if (vin) void runVinSearch(vin, null, null, part);
      else if (part) void runPartSearch(part);
    }
  };

  const onChooseCandidate = (modId: number) => {
    void runVinSearch(vinResult?.vin ?? vinParam, modId, null, partParam);
  };

  const onChooseChassis = (chassisId: number) => {
    void runVinSearch(vinResult?.vin ?? vinParam, null, chassisId, partParam);
  };

  const isFrame = vinResult?.kind === 'frame';

  const messages = (
    <>
      {vinError && (
        <div className="alert alert--error" role="alert" style={{ marginTop: 14 }}>
          {vinError}
        </div>
      )}

      {partLoading && !vinParam && (
        <div className="loading" style={{ marginTop: 14 }}>
          Ищем товары по наименованию…
        </div>
      )}
      {partError && (
        <div className="alert alert--error" role="alert" style={{ marginTop: 14 }}>
          {partError}
        </div>
      )}
      {partOnly && !vinParam && !partLoading && !partError && (
        <div className="vin-result">
          <h3 className="subhead">
            Запчасти по наименованию «{partOnly.query}» — найдено: {partOnly.total}
          </h3>
          {partOnly.items.length > 0 ? (
            <SelectionResults products={partOnly.items} />
          ) : (
            <div className="empty-state">
              По запросу «{partOnly.query}» товаров не найдено. Попробуйте выбрать вид запчасти из списка каталога.
            </div>
          )}
        </div>
      )}
    </>
  );

  const results = vinResult && (
    <div className="vin-result">
      {vinResult.fromCache && (
        <div className="alert alert--warn">
          Офлайн-режим: показаны сохранённые результаты подбора для {isFrame ? 'номера кузова' : 'VIN'} {vinResult.vin}.
        </div>
      )}

      {/* ---------- Результат по номеру кузова (frame number) ---------- */}
      {isFrame && vinResult.status === 'resolved' && vinResult.matched && (
        <div className="alert alert--success">
          <div>
            <strong>Номер кузова {vinResult.vin}</strong>
            {vinResult.matched.makeName ? ` · ${vinResult.matched.makeName}` : ''}
          </div>
          <div>
            Автомобиль:{' '}
            <strong>
              {vinResult.matched.makeName} {vinResult.matched.modelName}
              {vinResult.matched.generation ? `, ${vinResult.matched.generation}` : ''}
            </strong>{' '}
            · {chassisYears(vinResult.matched)}
          </div>
          {vinResult.resolvedBy === 'manual' && vinResult.resolvedMod && (
            <div>
              Модификация: <strong>{modFullLabel(vinResult.resolvedMod)}</strong>
            </div>
          )}
          {vinResult.notes.length > 0 && (
            <div className="alert__note">
              {vinResult.notes.map((n, i) => (
                <div key={i}>{n}</div>
              ))}
            </div>
          )}
        </div>
      )}

      {isFrame && vinResult.status === 'ambiguous' && (
        <div className="alert alert--warn">
          <div>
            <strong>Номер кузова {vinResult.vin}</strong>
          </div>
          <div>Код кузова «{vinResult.code}» найден у нескольких марок — выберите автомобиль:</div>
          <div className="candidates">
            {(vinResult.chassisCandidates ?? []).map((c) => (
              <button key={c.id} type="button" className="candidate" onClick={() => onChooseChassis(c.id)} disabled={vinLoading}>
                {chassisTitle(c)}
              </button>
            ))}
          </div>
        </div>
      )}

      {isFrame && vinResult.status === 'unrecognized' && (
        <div className="alert alert--info">
          <div>
            <strong>Номер кузова {vinResult.vin}</strong> — код кузова «{vinResult.code}» не найден в справочнике.
          </div>
          {vinResult.products.length > 0 ? (
            <div>
              Но в каталоге есть товары с применимостью по этому коду кузова — они показаны ниже. Сверьтесь с каталогом
              производителя по кнопке ниже.
            </div>
          ) : (
            <div>Каталог по этому номеру можно открыть во внешнем онлайн-каталоге (кнопка ниже).</div>
          )}
          {vinResult.notes.length > 0 && (
            <ul className="notes">
              {vinResult.notes.map((n, i) => (
                <li key={i}>{n}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* ---------- Результат по VIN ---------- */}
      {!isFrame && vinResult.status === 'resolved' && vinResult.resolvedMod && (
        <div className="alert alert--success">
          <div>
            <strong>VIN {vinResult.vin}</strong>
            {vinResult.make ? ` · ${vinResult.make.name}` : ''}
            {vinResult.year ? `, ${vinResult.year} г.` : ''}
          </div>
          <div>
            Модификация: <strong>{modFullLabel(vinResult.resolvedMod)}</strong>
          </div>
          <div className="alert__note">{vinResult.resolvedBy ? RESOLVED_BY_LABEL[vinResult.resolvedBy] : ''}</div>
        </div>
      )}

      {!isFrame && vinResult.status === 'ambiguous' && (
        <div className="alert alert--warn">
          <div>
            <strong>VIN {vinResult.vin}</strong>
            {vinResult.make ? ` · ${vinResult.make.name}` : ''}
            {vinResult.year ? `, ${vinResult.year} г.` : ''}
          </div>
          <div>VIN распознан неоднозначно. Выберите модификацию автомобиля, чтобы показать все подходящие запчасти:</div>
          <div className="candidates">
            {vinResult.candidates.map((c) => (
              <button key={c.id} type="button" className="candidate" onClick={() => onChooseCandidate(c.id)} disabled={vinLoading}>
                {modFullLabel(c)}
              </button>
            ))}
          </div>
          {vinResult.products.length > 0 && (
            <div className="alert__note">
              Ниже уже показаны товары с точным совпадением по VIN-префиксу — они подходят независимо от выбора модификации.
            </div>
          )}
        </div>
      )}

      {!isFrame && vinResult.status === 'unrecognized' && (
        <div className="alert alert--info">
          <div>
            <strong>VIN {vinResult.vin}</strong> — не удалось однозначно определить автомобиль.
          </div>
          <div>Проверьте VIN или укажите наименование запчасти.</div>
          {vinResult.notes.length > 0 && (
            <ul className="notes">
              {vinResult.notes.map((n, i) => (
                <li key={i}>{n}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {vinResult.part ? (
        <div style={{ marginTop: 18 }}>
          {vinResult.part.products.length > 0 ? (
            <>
              <h3 className="subhead">Подходящие запчасти по запросу «{vinResult.part.query}»</h3>
              <SelectionResults products={vinResult.part.products} />
            </>
          ) : (
            <div className="empty-state">
              {vinResult.part.notes.length > 0
                ? vinResult.part.notes.join(' ')
                : `По запросу «${vinResult.part.query}» подходящих товаров не найдено.`}
            </div>
          )}
        </div>
      ) : (
        (vinResult.status === 'resolved' || vinResult.products.length > 0) && (
          <div style={{ marginTop: 18 }}>
            <h3 className="subhead">Подходящие запчасти</h3>
            <SelectionResults
              products={vinResult.products}
              emptyText={
                isFrame
                  ? 'Для этого автомобиля пока нет подходящих товаров в каталоге (применимость можно добавить в админке или колонкой car_codes в прайсе).'
                  : 'Для этого автомобиля пока нет подходящих товаров в каталоге.'
              }
            />
          </div>
        )
      )}
    </div>
  );

  const catalogs = vinResult?.catalogs && vinResult.catalogs.length > 0 ? <CatalogLauncher catalogs={vinResult.catalogs} /> : null;

  if (hideForm) {
    return (
      <div className="selection-inline">
        {catalogs}
        {messages}
        {results}
      </div>
    );
  }

  return (
    <div>
      {!embedded && (
        <div className="page-head">
          <h1>Подбор запчастей по автомобилю</h1>
          <p className="muted">
            Введите VIN или номер кузова (frame); при желании укажите наименование запчасти — покажем подходящие товары.
          </p>
        </div>
      )}

      {catalogs}

      <section className="panel" aria-labelledby="vin-title">
        <h2 id="vin-title">По VIN или номеру кузова</h2>
        <VinInput initial={vinParam} initialPart={partParam} loading={vinLoading || partLoading} onSearch={onVinSubmit} />
        {messages}
        {results}
      </section>
    </div>
  );
}
