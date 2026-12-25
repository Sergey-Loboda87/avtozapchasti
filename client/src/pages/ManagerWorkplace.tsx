import { useState, type FormEvent } from 'react';
import { Link, Navigate, useLocation } from 'react-router-dom';
import { api } from '../api';
import { Pagination } from '../components/Pagination';
import { useAsync } from '../hooks';
import { useAuth } from '../store/auth';
import type { CrossRefInfo, CrossRefRelation, OemSearchResult, Product, VinSelectionResult } from '../types';
import { formatDateTime, formatPrice, modFullLabel } from '../utils';

const RELATION_LABELS: Record<CrossRefRelation, string> = {
  analog: 'Аналог',
  supersedes: 'Заменяет (OEM → аналог)',
  superseded_by: 'Заменён (аналог → OEM)',
};

interface CrossRefForm {
  oemNumber: string;
  crossNumber: string;
  crossBrand: string;
  crossArticle: string;
  relation: CrossRefRelation;
  note: string;
  productId: number | null;
  productLabel: string;
}

const EMPTY_FORM: CrossRefForm = {
  oemNumber: '',
  crossNumber: '',
  crossBrand: '',
  crossArticle: '',
  relation: 'analog',
  note: '',
  productId: null,
  productLabel: '',
};

/** Внешние каталоги для поиска аналогов по номеру детали. */
function externalLinks(number: string): { name: string; url: string }[] {
  const enc = encodeURIComponent(number.trim());
  return [
    { name: 'Amayama', url: `https://www.amayama.com/en/find?q=${enc}` },
    { name: 'Росско', url: `https://rossko.ru/search/?text=${enc}` },
    { name: 'Дром', url: `https://www.drom.ru/search/?q=${enc}` },
    { name: 'PartSouq', url: `https://partsouq.com/en/search/all?q=${enc}` },
  ];
}

function vehicleTitle(v: VinSelectionResult): string {
  if (v.matched) {
    const m = v.matched;
    const years = m.yearFrom || m.yearTo ? `, ${m.yearFrom ?? '…'}–${m.yearTo ?? '…'}` : '';
    return `${m.makeName} ${m.modelName}${m.generation ? ` (${m.generation})` : ''}${years}`;
  }
  if (v.resolvedMod) return modFullLabel(v.resolvedMod);
  if (v.make) return v.make.name;
  return '';
}

/**
 * Рабочее место менеджера по подбору: автомобиль и каталоги → OEM-номер →
 * проверка по нашей базе с учётом кроссов → сохранение связей OEM ↔ аналог.
 */
export function ManagerWorkplace() {
  const { user, checking, logout } = useAuth();
  const location = useLocation();

  // 1. Автомобиль (номер кузова / VIN) и ссылки на каталоги
  const [vehicleInput, setVehicleInput] = useState('');
  const [vehicle, setVehicle] = useState<VinSelectionResult | null>(null);
  const [vehicleLoading, setVehicleLoading] = useState(false);
  const [vehicleError, setVehicleError] = useState<string | null>(null);

  // 2. Проверка OEM-/кросс-номера по нашей базе
  const [oemInput, setOemInput] = useState('');
  const [oemQuery, setOemQuery] = useState('');
  const [previousOem, setPreviousOem] = useState('');
  const [oemResult, setOemResult] = useState<OemSearchResult | null>(null);
  const [oemLoading, setOemLoading] = useState(false);
  const [oemError, setOemError] = useState<string | null>(null);

  // 3. Форма добавления кросса
  const [form, setForm] = useState<CrossRefForm>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [formMessage, setFormMessage] = useState<string | null>(null);
  const [productQuery, setProductQuery] = useState('');
  const [productResults, setProductResults] = useState<Product[] | null>(null);
  const [productLoading, setProductLoading] = useState(false);

  // 4. Список сохранённых кроссов
  const [listQInput, setListQInput] = useState('');
  const [listQ, setListQ] = useState('');
  const [listPage, setListPage] = useState(1);
  const [listActionError, setListActionError] = useState<string | null>(null);
  const list = useAsync(() => api.crossRefs(listQ, listPage, 20), `${listQ}|${listPage}`);

  if (checking) return <div className="loading">Проверка доступа…</div>;
  if (!user) return <Navigate to="/admin/login" replace state={{ from: location.pathname }} />;

  const runOemLookup = async (raw: string) => {
    const value = raw.trim();
    if (!value) return;
    setOemLoading(true);
    setOemError(null);
    try {
      const res = await api.searchByOem(value);
      if (oemQuery && oemQuery.toUpperCase() !== value.toUpperCase()) setPreviousOem(oemQuery);
      setOemQuery(value);
      setOemResult(res);
      // если номер не нашёлся — сразу подставляем его в форму кросса
      if (res.total === 0) setForm((f) => (f.oemNumber ? f : { ...f, oemNumber: value.toUpperCase() }));
    } catch (err) {
      setOemResult(null);
      setOemError(err instanceof Error ? err.message : 'Не удалось проверить номер');
    } finally {
      setOemLoading(false);
    }
  };

  const onVehicleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const value = vehicleInput.trim();
    if (!value) return;
    setVehicleLoading(true);
    setVehicleError(null);
    try {
      setVehicle(await api.selectVin(value));
    } catch (err) {
      setVehicle(null);
      setVehicleError(err instanceof Error ? err.message : 'Не удалось определить автомобиль');
    } finally {
      setVehicleLoading(false);
    }
  };

  const onOemSubmit = (e: FormEvent) => {
    e.preventDefault();
    void runOemLookup(oemInput);
  };

  const linkProduct = (product: { id: number; article: string; name: string; brandName: string }) => {
    const current = oemQuery.toUpperCase();
    const prev = previousOem && previousOem.toUpperCase() !== current ? previousOem.toUpperCase() : '';
    setForm((f) => ({
      ...f,
      oemNumber: f.oemNumber || prev,
      crossNumber: current || f.crossNumber,
      crossBrand: f.crossBrand || product.brandName,
      crossArticle: f.crossArticle || product.article,
      productId: product.id,
      productLabel: `${product.brandName} · ${product.article} — ${product.name}`,
    }));
    setFormError(null);
    setFormMessage(null);
    document.getElementById('mgr-cross-form')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const findProducts = async () => {
    const q = productQuery.trim();
    if (!q) return;
    setProductLoading(true);
    try {
      const res = await api.products({ q, limit: 8 });
      setProductResults(res.items);
    } catch {
      setProductResults([]);
    } finally {
      setProductLoading(false);
    }
  };

  const saveCrossRef = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setFormMessage(null);
    if (form.oemNumber.trim().length < 4 || form.crossNumber.trim().length < 4) {
      setFormError('Укажите OEM-номер и кросс-номер (не менее 4 букв и цифр)');
      return;
    }
    setSaving(true);
    try {
      const created = await api.createCrossRef({
        oemNumber: form.oemNumber.trim(),
        crossNumber: form.crossNumber.trim(),
        crossBrand: form.crossBrand.trim() || undefined,
        crossArticle: form.crossArticle.trim() || undefined,
        relation: form.relation,
        note: form.note.trim() || undefined,
        productId: form.productId ?? undefined,
      });
      setForm(EMPTY_FORM);
      setProductQuery('');
      setProductResults(null);
      setFormMessage(`Кросс сохранён: ${created.oemNumber} ↔ ${created.crossNumber}`);
      list.reload();
      if (oemQuery) void runOemLookup(oemQuery);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Не удалось сохранить кросс');
    } finally {
      setSaving(false);
    }
  };

  const removeCrossRef = async (item: CrossRefInfo, fromList: boolean) => {
    const label = `${item.oemNumber} ↔ ${item.crossNumber}`;
    if (!window.confirm(`Удалить кросс ${label}?`)) return;
    setListActionError(null);
    try {
      await api.deleteCrossRef(item.id);
      if (fromList) list.reload();
      if (oemQuery) void runOemLookup(oemQuery);
      setFormMessage(`Кросс удалён: ${label}`);
    } catch (err) {
      setListActionError(err instanceof Error ? err.message : 'Не удалось удалить кросс');
    }
  };

  const vehicleName = vehicle ? vehicleTitle(vehicle) : '';
  const external = oemResult ? externalLinks(oemResult.query) : [];

  return (
    <div className="admin manager">
      <div className="admin__head">
        <div>
          <h1>Рабочее место менеджера</h1>
          <div className="muted">
            Вы вошли как <strong>{user.username}</strong> · {user.role === 'admin' ? 'администратор' : 'менеджер'}
          </div>
        </div>
        <div className="admin__head-actions">
          <a className="btn btn--ghost btn--sm" href="/orders" target="_blank" rel="noopener noreferrer">
            Окно заказов ↗
          </a>
          {user.role === 'admin' && (
            <a className="btn btn--ghost btn--sm" href="/admin">
              Админ-панель
            </a>
          )}
          <button type="button" className="btn btn--ghost btn--sm" onClick={logout}>
            Выйти
          </button>
        </div>
      </div>

      <p className="muted">
        Порядок подбора: номер кузова/VIN → каталог производителя → OEM-номер детали → проверка по нашей базе (с учётом
        сохранённых кроссов) → при необходимости поиск аналогов во внешних каталогах → сохранение связки «OEM ↔ аналог».
      </p>

      <section className="card card--flat mgr-section" aria-labelledby="mgr-vehicle-title">
        <h2 id="mgr-vehicle-title">1. Автомобиль и каталоги</h2>
        <form className="filters__search" onSubmit={onVehicleSubmit}>
          <input
            className="input input--mono"
            value={vehicleInput}
            onChange={(e) => setVehicleInput(e.target.value.slice(0, 40).toUpperCase())}
            placeholder="Номер кузова или VIN: NZE141-6012345"
            maxLength={40}
            autoComplete="off"
            spellCheck={false}
            aria-label="Номер кузова или VIN"
          />
          <button type="submit" className="btn btn--primary" disabled={vehicleLoading || !vehicleInput.trim()}>
            {vehicleLoading ? 'Ищем…' : 'Найти каталоги'}
          </button>
        </form>
        {vehicleError && (
          <div className="alert alert--error" role="alert">
            {vehicleError}
          </div>
        )}
        {vehicle && (
          <div className="mgr-result">
            {vehicleName && (
              <div>
                Автомобиль: <strong>{vehicleName}</strong>
              </div>
            )}
            {vehicle.notes.length > 0 && (
              <ul className="mgr-notes">
                {vehicle.notes.map((n, i) => (
                  <li key={i}>{n}</li>
                ))}
              </ul>
            )}
            {vehicle.catalogs && vehicle.catalogs.length > 0 && (
              <>
                <div className="muted">Откройте каталог, найдите узел и скопируйте OEM-номер детали:</div>
                <div className="mgr-links">
                  {vehicle.catalogs.map((c) => (
                    <a
                      key={c.id}
                      className={`btn btn--sm ${c.primary ? 'btn--primary' : 'btn--ghost'}`}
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
              </>
            )}
          </div>
        )}
      </section>

      <section className="card card--flat mgr-section" aria-labelledby="mgr-oem-title">
        <h2 id="mgr-oem-title">2. Проверка номера по нашей базе</h2>
        <form className="filters__search" onSubmit={onOemSubmit}>
          <input
            className="input input--mono"
            value={oemInput}
            onChange={(e) => setOemInput(e.target.value.slice(0, 64).toUpperCase())}
            placeholder="OEM-номер или кросс-номер: 04465-33470"
            maxLength={64}
            autoComplete="off"
            spellCheck={false}
            aria-label="OEM-номер или кросс-номер"
          />
          <button type="submit" className="btn btn--primary" disabled={oemLoading || !oemInput.trim()}>
            {oemLoading ? 'Проверяем…' : 'Проверить'}
          </button>
        </form>
        {oemError && (
          <div className="alert alert--error" role="alert">
            {oemError}
          </div>
        )}
        {oemLoading && <div className="loading">Ищем по базе…</div>}

        {oemResult && !oemLoading && (
          <div className="mgr-result">
            {oemResult.total > 0 ? (
              <>
                <div>
                  Найдено в нашей базе: <strong>{oemResult.total}</strong> по номеру <code>{oemResult.query}</code>
                </div>
                <div className="table-wrap">
                  <table className="table table--compact">
                    <thead>
                      <tr>
                        <th>Бренд</th>
                        <th>Артикул</th>
                        <th>Наименование</th>
                        <th>OEM / кросс</th>
                        <th className="cell-num">Цена</th>
                        <th className="cell-num">Остаток</th>
                        <th>Действия</th>
                      </tr>
                    </thead>
                    <tbody>
                      {oemResult.items.map((item) => (
                        <tr key={item.id}>
                          <td>{item.brandName}</td>
                          <td>
                            <code>{item.article}</code>
                          </td>
                          <td>
                            <Link to={`/product/${item.id}`} target="_blank" rel="noopener noreferrer">
                              {item.name}
                            </Link>
                          </td>
                          <td>
                            {(item.match.oemNumbers ?? []).slice(0, 4).map((n) => (
                              <div key={n}>
                                <code>{n}</code>
                              </div>
                            ))}
                            {item.match.crossNumber && (
                              <div>
                                <span className="badge badge--info">найдено по кроссу {item.match.crossNumber}</span>
                              </div>
                            )}
                          </td>
                          <td className="cell-num">{formatPrice(item.price)}</td>
                          <td className="cell-num">{item.stock > 0 ? `${item.stock} шт.` : 'нет'}</td>
                          <td className="cell-actions">
                            <button type="button" className="btn btn--ghost btn--xs" onClick={() => linkProduct(item)}>
                              Связать с товаром
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            ) : (
              <div className="alert alert--warn" role="status">
                По номеру <strong>{oemResult.query}</strong> в нашей базе ничего не найдено. Проверьте аналоги во внешних
                каталогах (ниже), затем сохраните связку в форме.
              </div>
            )}

            {oemResult.crossRefs.length > 0 && (
              <div className="mgr-crosses">
                <h3>Кроссы по номеру {oemResult.query}</h3>
                <ul className="mgr-list">
                  {oemResult.crossRefs.map((c) => (
                    <li key={c.id}>
                      <code>{c.oemNumber}</code> ↔ <code>{c.crossNumber}</code>
                      <span className="badge badge--muted">{RELATION_LABELS[c.relation]}</span>
                      {c.crossBrand && <span className="muted">{c.crossBrand}</span>}
                      {c.crossArticle && <code>{c.crossArticle}</code>}
                      {c.note && <span className="muted">— {c.note}</span>}
                      <button
                        type="button"
                        className="btn btn--ghost btn--xs btn--danger-text"
                        onClick={() => void removeCrossRef(c, false)}
                      >
                        Удалить
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="muted">Проверить во внешних каталогах (поиск аналогов и кроссов):</div>
            <div className="mgr-links">
              {external.map((l) => (
                <a key={l.name} className="btn btn--ghost btn--sm" href={l.url} target="_blank" rel="noopener noreferrer">
                  {l.name} ↗
                </a>
              ))}
            </div>
          </div>
        )}
      </section>

      <section className="card card--flat mgr-section" id="mgr-cross-form" aria-labelledby="mgr-form-title">
        <h2 id="mgr-form-title">3. Добавить кросс OEM ↔ аналог</h2>
        <form onSubmit={saveCrossRef} noValidate>
          <div className="mgr-grid">
            <label className="field">
              <span className="field__label">OEM-номер (из каталога) *</span>
              <input
                className="input input--mono"
                value={form.oemNumber}
                onChange={(e) => setForm((f) => ({ ...f, oemNumber: e.target.value.toUpperCase() }))}
                placeholder="04465-33471"
                maxLength={64}
                autoComplete="off"
                spellCheck={false}
              />
            </label>
            <label className="field">
              <span className="field__label">Кросс-номер / аналог *</span>
              <input
                className="input input--mono"
                value={form.crossNumber}
                onChange={(e) => setForm((f) => ({ ...f, crossNumber: e.target.value.toUpperCase() }))}
                placeholder="04465-33470"
                maxLength={64}
                autoComplete="off"
                spellCheck={false}
              />
            </label>
            <label className="field">
              <span className="field__label">Бренд аналога</span>
              <input
                className="input"
                value={form.crossBrand}
                onChange={(e) => setForm((f) => ({ ...f, crossBrand: e.target.value }))}
                placeholder="TRW, RBI, FEBEST…"
                maxLength={150}
              />
            </label>
            <label className="field">
              <span className="field__label">Артикул аналога</span>
              <input
                className="input input--mono"
                value={form.crossArticle}
                onChange={(e) => setForm((f) => ({ ...f, crossArticle: e.target.value.toUpperCase() }))}
                placeholder="GDB-1234"
                maxLength={150}
                autoComplete="off"
                spellCheck={false}
              />
            </label>
            <label className="field">
              <span className="field__label">Тип связи</span>
              <select
                className="input"
                value={form.relation}
                onChange={(e) => setForm((f) => ({ ...f, relation: e.target.value as CrossRefRelation }))}
              >
                {(Object.keys(RELATION_LABELS) as CrossRefRelation[]).map((r) => (
                  <option key={r} value={r}>
                    {RELATION_LABELS[r]}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span className="field__label">Примечание</span>
              <input
                className="input"
                value={form.note}
                onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))}
                placeholder="Например: проверено по Росско"
                maxLength={300}
              />
            </label>
          </div>

          <div className="field mgr-product-link">
            <span className="field__label">Привязка к товару нашей базы (необязательно)</span>
            {form.productId ? (
              <div className="mgr-picked">
                <span>
                  Товар: <strong>{form.productLabel}</strong>
                </span>
                <button
                  type="button"
                  className="btn btn--ghost btn--xs"
                  onClick={() => setForm((f) => ({ ...f, productId: null, productLabel: '' }))}
                >
                  Убрать привязку
                </button>
              </div>
            ) : (
              <>
                <div className="filters__search">
                  <input
                    className="input"
                    value={productQuery}
                    onChange={(e) => setProductQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void findProducts();
                      }
                    }}
                    placeholder="Артикул или наименование товара в базе"
                    aria-label="Поиск товара для привязки кросса"
                  />
                  <button type="button" className="btn btn--ghost" onClick={() => void findProducts()} disabled={productLoading || !productQuery.trim()}>
                    {productLoading ? 'Ищем…' : 'Найти товар'}
                  </button>
                </div>
                {productResults && productResults.length === 0 && <div className="muted">Товары не найдены.</div>}
                {productResults && productResults.length > 0 && (
                  <ul className="mgr-product-results">
                    {productResults.map((p) => (
                      <li key={p.id}>
                        <span>
                          {p.brandName} · <code>{p.article}</code> — {p.name}
                        </span>
                        <button
                          type="button"
                          className="btn btn--ghost btn--xs"
                          onClick={() => {
                            setForm((f) => ({
                              ...f,
                              productId: p.id,
                              productLabel: `${p.brandName} · ${p.article} — ${p.name}`,
                            }));
                            setProductResults(null);
                          }}
                        >
                          Выбрать
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </div>

          {formError && (
            <div className="alert alert--error" role="alert">
              {formError}
            </div>
          )}
          {formMessage && (
            <div className="alert alert--success" role="status">
              {formMessage}
            </div>
          )}
          <div className="mgr-form-actions">
            <button type="submit" className="btn btn--primary" disabled={saving}>
              {saving ? 'Сохраняем…' : 'Сохранить кросс'}
            </button>
            <button type="button" className="btn btn--ghost" onClick={() => setForm(EMPTY_FORM)} disabled={saving}>
              Очистить форму
            </button>
          </div>
        </form>
      </section>

      <section className="card card--flat mgr-section" aria-labelledby="mgr-list-title">
        <h2 id="mgr-list-title">4. Сохранённые кроссы</h2>
        <form
          className="filters__search"
          onSubmit={(e) => {
            e.preventDefault();
            setListPage(1);
            setListQ(listQInput.trim());
          }}
        >
          <input
            className="input"
            type="search"
            placeholder="Поиск по OEM, кросс-номеру, бренду или артикулу…"
            value={listQInput}
            onChange={(e) => setListQInput(e.target.value)}
            aria-label="Поиск сохранённых кроссов"
          />
          <button type="submit" className="btn btn--primary">
            Найти
          </button>
        </form>

        {listActionError && (
          <div className="alert alert--error" role="alert">
            {listActionError}
          </div>
        )}
        {list.error && (
          <div className="alert alert--error" role="alert">
            {list.error}
          </div>
        )}
        {list.loading && !list.data ? (
          <div className="loading">Загрузка кроссов…</div>
        ) : list.data && list.data.items.length === 0 ? (
          <div className="empty-state">Кроссы не найдены.</div>
        ) : list.data ? (
          <>
            <div className="table-wrap">
              <table className="table table--compact">
                <thead>
                  <tr>
                    <th>OEM-номер</th>
                    <th>Кросс / аналог</th>
                    <th>Бренд · артикул</th>
                    <th>Тип связи</th>
                    <th>Товар базы</th>
                    <th>Кто / когда</th>
                    <th>Действия</th>
                  </tr>
                </thead>
                <tbody>
                  {list.data.items.map((c) => (
                    <tr key={c.id}>
                      <td>
                        <code>{c.oemNumber}</code>
                      </td>
                      <td>
                        <code>{c.crossNumber}</code>
                      </td>
                      <td>
                        {[c.crossBrand, c.crossArticle].filter(Boolean).join(' · ') || '—'}
                      </td>
                      <td>
                        <span className="badge badge--muted">{RELATION_LABELS[c.relation]}</span>
                        {c.note && <div className="muted">{c.note}</div>}
                      </td>
                      <td>
                        {c.productId ? (
                          <Link to={`/product/${c.productId}`} target="_blank" rel="noopener noreferrer">
                            {c.productArticle ?? `#${c.productId}`}
                          </Link>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td>
                        {c.createdBy ?? '—'}
                        <div className="muted">{formatDateTime(c.createdAt)}</div>
                      </td>
                      <td className="cell-actions">
                        <button
                          type="button"
                          className="btn btn--ghost btn--xs btn--danger-text"
                          onClick={() => void removeCrossRef(c, true)}
                        >
                          Удалить
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="muted" style={{ marginTop: 10 }}>
              Всего кроссов: {list.data.total}
            </div>
            <Pagination page={list.data.page} pages={list.data.pages} onChange={setListPage} />
          </>
        ) : null}
      </section>
    </div>
  );
}
