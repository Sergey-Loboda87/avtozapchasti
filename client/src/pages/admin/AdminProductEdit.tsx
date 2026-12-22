import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../../api';
import { useAsync } from '../../hooks';
import type { ModInfo, SimpleRef } from '../../types';
import { flattenCategories, modFullLabel, modLabel } from '../../utils';

interface AppRow {
  key: number;
  kind: 'mod' | 'vin' | 'range' | 'chassis';
  carModId: number | null;
  modLabel: string;
  vinPrefix: string;
  vinPrefixTo: string;
  /** Код кузова (frame): NZE141, BNR34… */
  chassisCode: string;
  priority: string;
}

const VIN_PREFIX_RE = /^[A-HJ-NPR-Z0-9]{3,11}$/;
let rowSeq = 1;
const newRow = (kind: AppRow['kind'] = 'mod'): AppRow => ({
  key: rowSeq++,
  kind,
  carModId: null,
  modLabel: '',
  vinPrefix: '',
  vinPrefixTo: '',
  chassisCode: '',
  priority: kind === 'mod' ? '0' : kind === 'chassis' ? '12' : '10',
});

/** Каскадный выбор модификации для строки применимости. */
function ModPicker({ onPick }: { onPick: (mod: ModInfo | null) => void }) {
  const [makes, setMakes] = useState<SimpleRef[]>([]);
  const [models, setModels] = useState<SimpleRef[]>([]);
  const [mods, setMods] = useState<ModInfo[]>([]);
  const [makeId, setMakeId] = useState('');
  const [modelId, setModelId] = useState('');
  const [modId, setModId] = useState('');
  const [loading, setLoading] = useState(false);
  const firstRun = useRef(true);

  useEffect(() => {
    let cancelled = false;
    api
      .makes()
      .then((r) => !cancelled && setMakes(r.items))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    // при первом монтировании не сбрасываем уже выбранную модификацию
    if (firstRun.current) {
      firstRun.current = false;
      return;
    }
    setModels([]);
    setModelId('');
    setMods([]);
    setModId('');
    onPick(null);
    if (!makeId) return;
    let cancelled = false;
    setLoading(true);
    api
      .models(Number(makeId))
      .then((r) => !cancelled && setModels(r.items))
      .catch(() => undefined)
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [makeId]);

  useEffect(() => {
    setMods([]);
    setModId('');
    if (!modelId) return;
    let cancelled = false;
    setLoading(true);
    api
      .mods(Number(modelId))
      .then((r) => !cancelled && setMods(r.items))
      .catch(() => undefined)
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [modelId]);

  return (
    <div className="mod-picker">
      <select className="input input--sm" value={makeId} onChange={(e) => setMakeId(e.target.value)} aria-label="Марка">
        <option value="">Марка…</option>
        {makes.map((m) => (
          <option key={m.id} value={m.id}>
            {m.name}
          </option>
        ))}
      </select>
      <select className="input input--sm" value={modelId} onChange={(e) => setModelId(e.target.value)} disabled={!makeId || loading} aria-label="Модель">
        <option value="">Модель…</option>
        {models.map((m) => (
          <option key={m.id} value={m.id}>
            {m.name}
          </option>
        ))}
      </select>
      <select
        className="input input--sm"
        value={modId}
        onChange={(e) => {
          const id = e.target.value;
          setModId(id);
          const mod = mods.find((m) => m.id === Number(id)) ?? null;
          onPick(mod);
        }}
        disabled={!modelId || loading}
        aria-label="Модификация"
      >
        <option value="">Модификация…</option>
        {mods.map((m) => (
          <option key={m.id} value={m.id}>
            {modLabel(m)}
          </option>
        ))}
      </select>
    </div>
  );
}

export function AdminProductEdit() {
  const { id } = useParams();
  const isNew = !id || id === 'new';
  const navigate = useNavigate();

  const refs = useAsync(async () => {
    const [b, c] = await Promise.all([api.brands(), api.categories()]);
    return { brands: b.items, categories: flattenCategories(c.items) };
  }, 'refs');

  const [article, setArticle] = useState('');
  const [name, setName] = useState('');
  const [brandId, setBrandId] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [price, setPrice] = useState('');
  const [stock, setStock] = useState('0');
  const [oemNumber, setOemNumber] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [description, setDescription] = useState('');
  const [rows, setRows] = useState<AppRow[]>([]);
  const [loading, setLoading] = useState(!isNew);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setError(null);
    setLoadError(null);
    if (isNew) {
      setArticle('');
      setName('');
      setBrandId('');
      setCategoryId('');
      setPrice('');
      setStock('0');
      setOemNumber('');
      setImageUrl('');
      setDescription('');
      setRows([]);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    api
      .product(Number(id))
      .then((p) => {
        if (cancelled) return;
        setArticle(p.article);
        setName(p.name);
        setBrandId(String(p.brandId));
        setCategoryId(String(p.categoryId));
        setPrice(String(p.price));
        setStock(String(p.stock));
        setOemNumber(p.oemNumber ?? '');
        setImageUrl(p.imageUrl ?? '');
        setDescription(p.description ?? '');
        const loaded: AppRow[] = [
          ...p.applicability.mods.map((m) => ({
            key: rowSeq++,
            kind: 'mod' as const,
            carModId: m.id,
            modLabel: modFullLabel(m),
            vinPrefix: '',
            vinPrefixTo: '',
            chassisCode: '',
            priority: String(m.priority),
          })),
          ...p.applicability.vinRanges.map((v) => ({
            key: rowSeq++,
            kind: (v.prefixTo ? 'range' : 'vin') as AppRow['kind'],
            carModId: null,
            modLabel: '',
            vinPrefix: v.prefix,
            vinPrefixTo: v.prefixTo ?? '',
            chassisCode: '',
            priority: String(v.priority),
          })),
          ...(p.applicability.chassisCodes ?? [])
            .filter((c) => c.source !== 'derived')
            .map((c) => ({
            key: rowSeq++,
            kind: 'chassis' as const,
            carModId: null,
            modLabel: '',
            vinPrefix: '',
            vinPrefixTo: '',
            chassisCode: c.chassisCode,
            priority: String(c.priority),
          })),
        ];
        setRows(loaded);
      })
      .catch((err) => {
        if (!cancelled) setLoadError(err instanceof Error ? err.message : 'Не удалось загрузить товар');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [id, isNew]);

  const brands = refs.data?.brands ?? [];
  const categories = refs.data?.categories ?? [];
  const categoryOptions = useMemo(() => categories, [categories]);

  const updateRow = (key: number, patch: Partial<AppRow>) => {
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  };

  const changeKind = (key: number, kind: AppRow['kind']) => {
    updateRow(key, {
      kind,
      carModId: null,
      modLabel: '',
      vinPrefix: '',
      vinPrefixTo: '',
      chassisCode: '',
      priority: kind === 'mod' ? '0' : kind === 'chassis' ? '12' : '10',
    });
  };

  const buildApplicability = (): { payload: Record<string, unknown>[]; errors: string[] } => {
    const payload: Record<string, unknown>[] = [];
    const errors: string[] = [];
    rows.forEach((r, idx) => {
      const n = idx + 1;
      const priority = r.priority.trim() === '' ? 0 : Number(r.priority);
      if (!Number.isInteger(priority) || priority < -1000 || priority > 1000) {
        errors.push(`Строка применимости №${n}: приоритет должен быть целым числом от -1000 до 1000`);
        return;
      }
      if (r.kind === 'mod') {
        if (!r.carModId) {
          errors.push(`Строка применимости №${n}: выберите модификацию (марка → модель → модификация)`);
          return;
        }
        payload.push({ carModId: r.carModId, priority });
      } else if (r.kind === 'chassis') {
        const code = r.chassisCode.trim().toUpperCase().replace(/\s+/g, '');
        if (!/^[A-Z0-9-]{2,24}$/.test(code) || !/[A-Z]/.test(code)) {
          errors.push(`Строка применимости №${n}: укажите код кузова (2–12 латинских букв и цифр, напр. NZE141 или BNR34-001234)`);
          return;
        }
        payload.push({ chassisCode: code, priority });
      } else {
        const prefix = r.vinPrefix.trim().toUpperCase();
        if (!VIN_PREFIX_RE.test(prefix)) {
          errors.push(`Строка применимости №${n}: VIN-префикс — от 3 до 11 символов (A–Z, 0–9, без I, O, Q)`);
          return;
        }
        if (r.kind === 'range') {
          const to = r.vinPrefixTo.trim().toUpperCase();
          if (!VIN_PREFIX_RE.test(to) || to.length !== prefix.length) {
            errors.push(`Строка применимости №${n}: конец диапазона должен быть той же длины (${prefix.length} символов)`);
            return;
          }
          if (to < prefix) {
            errors.push(`Строка применимости №${n}: начало диапазона больше конца`);
            return;
          }
          payload.push({ vinPrefix: prefix, vinPrefixTo: to, priority });
        } else {
          payload.push({ vinPrefix: prefix, priority });
        }
      }
    });
    return { payload, errors };
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const errors: string[] = [];
    if (!article.trim()) errors.push('Укажите артикул');
    if (!name.trim()) errors.push('Укажите наименование');
    if (!brandId) errors.push('Выберите производителя');
    if (!categoryId) errors.push('Выберите категорию');
    if (price.trim() === '' || !Number.isFinite(Number(price)) || Number(price) < 0) errors.push('Укажите корректную цену');
    const stockNum = Number(stock);
    if (stock.trim() === '' || !Number.isInteger(stockNum) || stockNum < 0) errors.push('Остаток должен быть целым неотрицательным числом');
    const app = buildApplicability();
    errors.push(...app.errors);
    if (errors.length) {
      setError(errors.join('; '));
      return;
    }

    const body = {
      article: article.trim(),
      name: name.trim(),
      brandId: Number(brandId),
      categoryId: Number(categoryId),
      price: Number(price),
      stock: stockNum,
      oemNumber: oemNumber.trim(),
      imageUrl: imageUrl.trim(),
      description: description,
      applicability: app.payload,
    };
    setSaving(true);
    try {
      if (isNew) await api.createProduct(body);
      else await api.updateProduct(Number(id), body);
      navigate('/admin/products');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось сохранить товар');
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <div className="loading">Загрузка товара…</div>;
  if (loadError) {
    return (
      <div className="alert alert--error" role="alert">
        {loadError}
        <div style={{ marginTop: 10 }}>
          <Link to="/admin/products">← К списку товаров</Link>
        </div>
      </div>
    );
  }

  return (
    <div>
      <div className="admin__toolbar">
        <h2>{isNew ? 'Новый товар' : `Редактирование: ${article}`}</h2>
        <Link to="/admin/products" className="btn btn--ghost btn--sm">
          ← К списку товаров
        </Link>
      </div>

      <form onSubmit={submit} className="panel product-form" noValidate>
        {error && (
          <div className="alert alert--error" role="alert">
            {error}
          </div>
        )}

        <div className="form-grid">
          <label className="field">
            <span className="field__label">
              Артикул <span className="req">*</span>
            </span>
            <input className="input" value={article} onChange={(e) => setArticle(e.target.value)} maxLength={64} />
          </label>
          <label className="field">
            <span className="field__label">OEM-номер</span>
            <input className="input" value={oemNumber} onChange={(e) => setOemNumber(e.target.value)} maxLength={120} />
          </label>
          <label className="field form-grid__wide">
            <span className="field__label">
              Наименование <span className="req">*</span>
            </span>
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={255} />
          </label>
          <label className="field">
            <span className="field__label">
              Производитель (бренд) <span className="req">*</span>
            </span>
            <select className="input" value={brandId} onChange={(e) => setBrandId(e.target.value)}>
              <option value="">Выберите бренд</option>
              {brands.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="field__label">
              Категория <span className="req">*</span>
            </span>
            <select className="input" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
              <option value="">Выберите категорию</option>
              {categoryOptions.map((c) => (
                <option key={c.id} value={c.id}>
                  {'\u00A0\u00A0'.repeat(c.depth)}
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="field__label">
              Цена, ₽ <span className="req">*</span>
            </span>
            <input className="input" type="number" min={0} step="0.01" value={price} onChange={(e) => setPrice(e.target.value)} />
          </label>
          <label className="field">
            <span className="field__label">
              Остаток, шт. <span className="req">*</span>
            </span>
            <input className="input" type="number" min={0} step="1" value={stock} onChange={(e) => setStock(e.target.value)} />
          </label>
          <label className="field form-grid__wide">
            <span className="field__label">Ссылка на изображение</span>
            <input className="input" value={imageUrl} onChange={(e) => setImageUrl(e.target.value)} placeholder="https://… или /images/…" maxLength={500} />
          </label>
          <label className="field form-grid__wide">
            <span className="field__label">Описание</span>
            <textarea className="input" rows={4} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={10000} />
          </label>
        </div>

        <h3 className="subhead">Применимость</h3>
        <p className="hint">
          Товар будет предложен покупателю, если VIN начинается с указанного префикса (или попадает в диапазон), если
          введённый номер кузова содержит указанный код кузова (frame) либо если выбрана одна из перечисленных модификаций.
          «Универсальная» модификация модели (все годы и двигатели) подходит ко всем её модификациям.
        </p>

        {rows.length === 0 && <div className="muted">Применимость не задана — товар не попадёт в подбор по авто и VIN.</div>}

        <div className="app-rows">
          {rows.map((r, idx) => (
            <div key={r.key} className="app-row">
              <div className="app-row__head">
                <span className="muted">№{idx + 1}</span>
                <select className="input input--sm" value={r.kind} onChange={(e) => changeKind(r.key, e.target.value as AppRow['kind'])} aria-label="Тип применимости">
                  <option value="mod">Модификация автомобиля</option>
                  <option value="vin">VIN-префикс</option>
                  <option value="range">Диапазон VIN-префиксов</option>
                  <option value="chassis">Код кузова (номер кузова, frame)</option>
                </select>
                <label className="app-row__priority">
                  <span className="muted">Приоритет</span>
                  <input
                    className="input input--sm"
                    type="number"
                    min={-1000}
                    max={1000}
                    value={r.priority}
                    onChange={(e) => updateRow(r.key, { priority: e.target.value })}
                    title="Больший приоритет — выше в результатах подбора"
                  />
                </label>
                <button type="button" className="btn btn--ghost btn--xs btn--danger-text" onClick={() => setRows((prev) => prev.filter((x) => x.key !== r.key))}>
                  Удалить строку
                </button>
              </div>
              <div className="app-row__body">
                {r.kind === 'mod' ? (
                  <>
                    {r.modLabel && (
                      <div className="app-row__picked">
                        ✓ {r.modLabel} <span className="muted">(выберите другую модификацию ниже, чтобы заменить)</span>
                      </div>
                    )}
                    <ModPicker
                      onPick={(mod) => updateRow(r.key, { carModId: mod?.id ?? null, modLabel: mod ? modFullLabel(mod) : '' })}
                    />
                  </>
                ) : r.kind === 'chassis' ? (
                  <div className="app-row__vin">
                    <input
                      className="input input--mono input--sm"
                      value={r.chassisCode}
                      onChange={(e) =>
                        updateRow(r.key, { chassisCode: e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, '') })
                      }
                      placeholder="Код кузова, напр. NZE141 или BNR34-001234"
                      maxLength={24}
                    />
                    <span className="hint" style={{ margin: 0 }}>
                      Из номера кузова NZE141-6012345 или DBA-NZE141 берётся код NZE141
                    </span>
                  </div>
                ) : (
                  <div className="app-row__vin">
                    <input
                      className="input input--mono input--sm"
                      value={r.vinPrefix}
                      onChange={(e) => updateRow(r.key, { vinPrefix: e.target.value.toUpperCase().replace(/\s+/g, '') })}
                      placeholder={r.kind === 'range' ? 'Начало, напр. JTNB11HK' : 'Префикс VIN, напр. JTNBE46K'}
                      maxLength={11}
                    />
                    {r.kind === 'range' && (
                      <input
                        className="input input--mono input--sm"
                        value={r.vinPrefixTo}
                        onChange={(e) => updateRow(r.key, { vinPrefixTo: e.target.value.toUpperCase().replace(/\s+/g, '') })}
                        placeholder="Конец, напр. JTNB11HZ"
                        maxLength={11}
                      />
                    )}
                    <span className="hint" style={{ margin: 0 }}>
                      3–11 символов, без I, O, Q
                    </span>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>

        <div className="app-rows__add">
          <button type="button" className="btn btn--secondary btn--sm" onClick={() => setRows((p) => [...p, newRow('mod')])}>
            + Модификация
          </button>
          <button type="button" className="btn btn--secondary btn--sm" onClick={() => setRows((p) => [...p, newRow('vin')])}>
            + VIN-префикс
          </button>
          <button type="button" className="btn btn--secondary btn--sm" onClick={() => setRows((p) => [...p, newRow('range')])}>
            + Диапазон VIN
          </button>
          <button type="button" className="btn btn--secondary btn--sm" onClick={() => setRows((p) => [...p, newRow('chassis')])}>
            + Код кузова
          </button>
        </div>

        <div className="form-actions">
          <button type="submit" className="btn btn--primary btn--lg" disabled={saving}>
            {saving ? 'Сохраняем…' : isNew ? 'Создать товар' : 'Сохранить изменения'}
          </button>
          <Link to="/admin/products" className="btn btn--ghost">
            Отмена
          </Link>
        </div>
      </form>
    </div>
  );
}
