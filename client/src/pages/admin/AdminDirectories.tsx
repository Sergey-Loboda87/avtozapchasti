import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api } from '../../api';
import type { CategoryNode, ChassisCodeInfo, ModInfo, SimpleRef } from '../../types';
import { flattenCategories, modLabel } from '../../utils';

function CategoryTree({
  nodes,
  onDelete,
  onUpload,
  onRemoveImage,
  busyId,
}: {
  nodes: CategoryNode[];
  onDelete: (node: CategoryNode) => void;
  onUpload: (node: CategoryNode, file: File) => void;
  onRemoveImage: (node: CategoryNode) => void;
  busyId: number | null;
}) {
  if (!nodes.length) return <div className="muted">Категорий пока нет.</div>;
  return (
    <ul className="tree">
      {nodes.map((n) => (
        <li key={n.id}>
          <div className="tree__row">
            <span className="tree__label">
              {n.imageUrl ? (
                <img className="tree__thumb" src={n.imageUrl} alt="" />
              ) : (
                <span className="tree__thumb tree__thumb--empty" title="Изображение группы не загружено">
                  нет фото
                </span>
              )}
              <span className="tree__name">{n.name}</span>
            </span>
            <span className="tree__actions">
              <label className={`btn btn--ghost btn--xs${busyId === n.id ? ' btn--disabled' : ''}`}>
                {busyId === n.id ? 'Загрузка…' : n.imageUrl ? 'Заменить фото' : 'Загрузить фото'}
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="sr-only"
                  disabled={busyId === n.id}
                  onChange={(e) => {
                    const input = e.currentTarget;
                    const file = input.files?.[0];
                    input.value = '';
                    if (file) onUpload(n, file);
                  }}
                />
              </label>
              {n.imageUrl && (
                <button type="button" className="btn btn--ghost btn--xs" onClick={() => onRemoveImage(n)} disabled={busyId === n.id}>
                  Убрать фото
                </button>
              )}
              <button type="button" className="btn btn--ghost btn--xs btn--danger-text" onClick={() => onDelete(n)}>
                Удалить
              </button>
            </span>
          </div>
          {n.children.length > 0 && (
            <div className="tree__children">
              <CategoryTree nodes={n.children} onDelete={onDelete} onUpload={onUpload} onRemoveImage={onRemoveImage} busyId={busyId} />
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

export function AdminDirectories() {
  const [brands, setBrands] = useState<SimpleRef[]>([]);
  const [categories, setCategories] = useState<CategoryNode[]>([]);
  const [makes, setMakes] = useState<SimpleRef[]>([]);
  const [makeId, setMakeId] = useState<number | null>(null);
  const [models, setModels] = useState<SimpleRef[]>([]);
  const [modelId, setModelId] = useState<number | null>(null);
  const [mods, setMods] = useState<ModInfo[]>([]);

  const [brandName, setBrandName] = useState('');
  const [catName, setCatName] = useState('');
  const [catParent, setCatParent] = useState('');
  const [makeName, setMakeName] = useState('');
  const [modelName, setModelName] = useState('');
  const [modForm, setModForm] = useState({ yearFrom: '', yearTo: '', engine: '', transmission: '', otherSpecs: '' });

  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyCat, setBusyCat] = useState<number | null>(null);

  // --- Справочник кодов кузова (frame / chassis number) ---
  const [chassisData, setChassisData] = useState<{ items: ChassisCodeInfo[]; total: number } | null>(null);
  const [chassisQuery, setChassisQuery] = useState('');
  const [chassisQInput, setChassisQInput] = useState('');
  const [chassisBusy, setChassisBusy] = useState(false);
  const [chassisForm, setChassisForm] = useState({ code: '', makeName: '', modelName: '', generation: '', yearFrom: '', yearTo: '' });

  const loadChassis = useCallback(async (q: string) => {
    try {
      const res = await api.adminChassisCodes(q, 1, 50);
      setChassisData({ items: res.items, total: res.total });
    } catch (err) {
      fail(err);
    }
  }, []);

  useEffect(() => {
    void loadChassis(chassisQuery);
  }, [chassisQuery, loadChassis]);

  const chassisSearchSubmit = (e: FormEvent) => {
    e.preventDefault();
    setChassisQuery(chassisQInput.trim());
  };

  const addChassis = async (e: FormEvent) => {
    e.preventDefault();
    setChassisBusy(true);
    try {
      const created = await api.createChassisCode({
        code: chassisForm.code,
        makeName: chassisForm.makeName,
        modelName: chassisForm.modelName,
        generation: chassisForm.generation,
        yearFrom: chassisForm.yearFrom === '' ? null : Number(chassisForm.yearFrom),
        yearTo: chassisForm.yearTo === '' ? null : Number(chassisForm.yearTo),
      });
      notify(`Код кузова ${created.code} добавлен: ${created.makeName} ${created.modelName}${created.generation ? ' (' + created.generation + ')' : ''}`);
      setChassisForm({ code: '', makeName: '', modelName: '', generation: '', yearFrom: '', yearTo: '' });
      await loadChassis(chassisQuery);
    } catch (err) {
      fail(err);
    } finally {
      setChassisBusy(false);
    }
  };

  const removeChassis = async (c: ChassisCodeInfo) => {
    if (!window.confirm(`Удалить код кузова ${c.code} (${c.makeName} ${c.modelName}) из справочника?`)) return;
    setChassisBusy(true);
    try {
      await api.deleteChassisCode(c.id);
      notify(`Код кузова ${c.code} удалён`);
      await loadChassis(chassisQuery);
    } catch (err) {
      fail(err);
    } finally {
      setChassisBusy(false);
    }
  };

  const notify = (text: string) => {
    setError(null);
    setMessage(text);
  };
  const fail = (err: unknown) => {
    setMessage(null);
    setError(err instanceof Error ? err.message : 'Операция не выполнена');
  };

  const loadBrands = useCallback(async () => setBrands((await api.brands()).items), []);
  const loadCategories = useCallback(async () => setCategories((await api.categories()).items), []);
  const loadMakes = useCallback(async () => {
    const items = (await api.makes()).items;
    setMakes(items);
    setMakeId((prev) => (prev && items.some((m) => m.id === prev) ? prev : null));
  }, []);

  useEffect(() => {
    void loadBrands().catch(fail);
    void loadCategories().catch(fail);
    void loadMakes().catch(fail);
  }, [loadBrands, loadCategories, loadMakes]);

  useEffect(() => {
    setModels([]);
    setModelId(null);
    if (!makeId) return;
    api
      .models(makeId)
      .then((r) => setModels(r.items))
      .catch(fail);
  }, [makeId]);

  useEffect(() => {
    setMods([]);
    if (!modelId) return;
    api
      .mods(modelId)
      .then((r) => setMods(r.items))
      .catch(fail);
  }, [modelId]);

  const reloadModels = () => makeId && api.models(makeId).then((r) => setModels(r.items)).catch(fail);
  const reloadMods = () => modelId && api.mods(modelId).then((r) => setMods(r.items)).catch(fail);

  // ------------------------------- Бренды ----------------------------------
  const addBrand = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await api.createBrand(brandName);
      setBrandName('');
      notify('Бренд добавлен');
      await loadBrands();
    } catch (err) {
      fail(err);
    }
  };
  const delBrand = async (b: SimpleRef) => {
    if (!window.confirm(`Удалить бренд «${b.name}»?`)) return;
    try {
      await api.deleteBrand(b.id);
      notify('Бренд удалён');
      await loadBrands();
    } catch (err) {
      fail(err);
    }
  };

  // ------------------------------ Категории --------------------------------
  const addCategory = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await api.createCategory(catName, catParent ? Number(catParent) : null);
      setCatName('');
      notify('Категория добавлена');
      await loadCategories();
    } catch (err) {
      fail(err);
    }
  };
  const uploadGroupImage = async (c: CategoryNode, file: File) => {
    if (!/\.(jpe?g|png|webp)$/i.test(file.name)) {
      fail(new Error('Допустимы только изображения JPEG, PNG или WebP (jpg, png, webp)'));
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      fail(new Error('Файл больше 5 МБ — уменьшите изображение'));
      return;
    }
    setBusyCat(c.id);
    try {
      const res = await api.uploadCategoryImage(c.id, file);
      notify(`Фото для группы «${c.name}» загружено. Обновлено товаров: ${res.updatedProducts}`);
      await loadCategories();
    } catch (err) {
      fail(err);
    } finally {
      setBusyCat(null);
    }
  };
  const removeGroupImage = async (c: CategoryNode) => {
    if (!window.confirm(`Убрать изображение группы «${c.name}»? Товарам группы вернётся типовая фотография вида.`)) return;
    setBusyCat(c.id);
    try {
      const res = await api.deleteCategoryImage(c.id);
      notify(`Изображение группы «${c.name}» удалено. Обновлено товаров: ${res.updatedProducts}`);
      await loadCategories();
    } catch (err) {
      fail(err);
    } finally {
      setBusyCat(null);
    }
  };
  const delCategory = async (c: CategoryNode) => {
    if (!window.confirm(`Удалить категорию «${c.name}»?`)) return;
    try {
      await api.deleteCategory(c.id);
      notify('Категория удалена');
      await loadCategories();
    } catch (err) {
      fail(err);
    }
  };

  // --------------------------------- Авто ----------------------------------
  const addMake = async (e: FormEvent) => {
    e.preventDefault();
    try {
      const created = await api.createMake(makeName);
      setMakeName('');
      notify(`Марка «${created.name}» добавлена`);
      await loadMakes();
      setMakeId(created.id);
    } catch (err) {
      fail(err);
    }
  };
  const renameMake = async (m: SimpleRef) => {
    const name = window.prompt('Новое название марки:', m.name);
    if (!name || name.trim() === m.name) return;
    try {
      await api.updateMake(m.id, name.trim());
      notify('Марка переименована');
      await loadMakes();
    } catch (err) {
      fail(err);
    }
  };
  const delMake = async (m: SimpleRef) => {
    if (!window.confirm(`Удалить марку «${m.name}» со всеми моделями, модификациями и применимостью товаров?`)) return;
    try {
      await api.deleteMake(m.id);
      notify('Марка удалена');
      await loadMakes();
    } catch (err) {
      fail(err);
    }
  };
  const addModel = async (e: FormEvent) => {
    e.preventDefault();
    if (!makeId) return;
    try {
      await api.createModel(makeId, modelName);
      setModelName('');
      notify('Модель добавлена');
      await reloadModels();
    } catch (err) {
      fail(err);
    }
  };
  const renameModel = async (m: SimpleRef) => {
    const name = window.prompt('Новое название модели:', m.name);
    if (!name || name.trim() === m.name) return;
    try {
      await api.updateModel(m.id, name.trim());
      notify('Модель переименована');
      await reloadModels();
    } catch (err) {
      fail(err);
    }
  };
  const delModel = async (m: SimpleRef) => {
    if (!window.confirm(`Удалить модель «${m.name}» со всеми модификациями и применимостью товаров?`)) return;
    try {
      await api.deleteModel(m.id);
      notify('Модель удалена');
      if (modelId === m.id) setModelId(null);
      await reloadModels();
    } catch (err) {
      fail(err);
    }
  };
  const addMod = async (e: FormEvent) => {
    e.preventDefault();
    if (!modelId) return;
    try {
      await api.createMod({
        modelId,
        yearFrom: modForm.yearFrom === '' ? null : Number(modForm.yearFrom),
        yearTo: modForm.yearTo === '' ? null : Number(modForm.yearTo),
        engine: modForm.engine,
        transmission: modForm.transmission,
        otherSpecs: modForm.otherSpecs,
      });
      setModForm({ yearFrom: '', yearTo: '', engine: '', transmission: '', otherSpecs: '' });
      notify('Модификация добавлена');
      await reloadMods();
    } catch (err) {
      fail(err);
    }
  };
  const delMod = async (m: ModInfo) => {
    if (!window.confirm(`Удалить модификацию «${modLabel(m)}»? Применимость товаров к ней будет удалена.`)) return;
    try {
      await api.deleteMod(m.id);
      notify('Модификация удалена');
      await reloadMods();
    } catch (err) {
      fail(err);
    }
  };

  return (
    <div>
      {message && (
        <div className="alert alert--success" role="status">
          {message}
        </div>
      )}
      {error && (
        <div className="alert alert--error" role="alert">
          {error}
        </div>
      )}

      <div className="dir-grid">
        {/* Бренды */}
        <section className="panel">
          <h2>Бренды (производители запчастей)</h2>
          <form className="inline-form" onSubmit={addBrand}>
            <input className="input" placeholder="Название бренда" value={brandName} onChange={(e) => setBrandName(e.target.value)} maxLength={150} />
            <button type="submit" className="btn btn--primary btn--sm">
              Добавить
            </button>
          </form>
          <ul className="simple-list">
            {brands.map((b) => (
              <li key={b.id}>
                <span>{b.name}</span>
                <button type="button" className="btn btn--ghost btn--xs btn--danger-text" onClick={() => delBrand(b)}>
                  Удалить
                </button>
              </li>
            ))}
          </ul>
        </section>

        {/* Категории */}
        <section className="panel">
          <h2>Категории (группы товаров)</h2>
          <p className="hint" style={{ marginTop: 0 }}>
            Загрузите изображение для группы — оно будет показываться у товаров этой группы и её подгрупп везде, где у товара нет
            своей ссылки на фото (JPEG, PNG или WebP до 5 МБ). Кнопка «Убрать фото» возвращает товарам типовые фотографии видов.
          </p>
          <form className="inline-form inline-form--wrap" onSubmit={addCategory}>
            <input className="input" placeholder="Название категории" value={catName} onChange={(e) => setCatName(e.target.value)} maxLength={150} />
            <select className="input" value={catParent} onChange={(e) => setCatParent(e.target.value)} aria-label="Родительская категория">
              <option value="">Без родителя (верхний уровень)</option>
              {flattenCategories(categories).map((c) => (
                <option key={c.id} value={c.id}>
                  {'\u00A0\u00A0'.repeat(c.depth)}
                  {c.path}
                </option>
              ))}
            </select>
            <button type="submit" className="btn btn--primary btn--sm">
              Добавить
            </button>
          </form>
          <CategoryTree
            nodes={categories}
            onDelete={delCategory}
            onUpload={uploadGroupImage}
            onRemoveImage={removeGroupImage}
            busyId={busyCat}
          />
        </section>
      </div>

      {/* Автомобили */}
      <section className="panel">
        <h2>Справочник автомобилей</h2>
        <div className="cars-grid">
          <div>
            <h3 className="subhead">Марки</h3>
            <form className="inline-form" onSubmit={addMake}>
              <input className="input input--sm" placeholder="Новая марка" value={makeName} onChange={(e) => setMakeName(e.target.value)} maxLength={100} />
              <button type="submit" className="btn btn--primary btn--sm">
                Добавить
              </button>
            </form>
            <ul className="simple-list simple-list--select">
              {makes.map((m) => (
                <li key={m.id} className={makeId === m.id ? 'is-selected' : ''}>
                  <button type="button" className="link-btn" onClick={() => setMakeId(m.id)}>
                    {m.name}
                  </button>
                  <span className="simple-list__actions">
                    <button type="button" className="btn btn--ghost btn--xs" onClick={() => renameMake(m)}>
                      Переименовать
                    </button>
                    <button type="button" className="btn btn--ghost btn--xs btn--danger-text" onClick={() => delMake(m)}>
                      Удалить
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          </div>

          <div>
            <h3 className="subhead">Модели {makeId ? `— ${makes.find((m) => m.id === makeId)?.name ?? ''}` : ''}</h3>
            {!makeId ? (
              <div className="muted">Выберите марку слева.</div>
            ) : (
              <>
                <form className="inline-form" onSubmit={addModel}>
                  <input className="input input--sm" placeholder="Новая модель" value={modelName} onChange={(e) => setModelName(e.target.value)} maxLength={100} />
                  <button type="submit" className="btn btn--primary btn--sm">
                    Добавить
                  </button>
                </form>
                {models.length === 0 ? (
                  <div className="muted">Моделей пока нет.</div>
                ) : (
                  <ul className="simple-list simple-list--select">
                    {models.map((m) => (
                      <li key={m.id} className={modelId === m.id ? 'is-selected' : ''}>
                        <button type="button" className="link-btn" onClick={() => setModelId(m.id)}>
                          {m.name}
                        </button>
                        <span className="simple-list__actions">
                          <button type="button" className="btn btn--ghost btn--xs" onClick={() => renameModel(m)}>
                            Переименовать
                          </button>
                          <button type="button" className="btn btn--ghost btn--xs btn--danger-text" onClick={() => delModel(m)}>
                            Удалить
                          </button>
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </div>

          <div>
            <h3 className="subhead">
              Модификации {modelId ? `— ${models.find((m) => m.id === modelId)?.name ?? ''}` : ''}
            </h3>
            {!modelId ? (
              <div className="muted">Выберите модель.</div>
            ) : (
              <>
                <form className="mod-form" onSubmit={addMod}>
                  <div className="mod-form__row">
                    <input className="input input--sm" type="number" placeholder="Год с" value={modForm.yearFrom} onChange={(e) => setModForm({ ...modForm, yearFrom: e.target.value })} aria-label="Год с" />
                    <input className="input input--sm" type="number" placeholder="Год по" value={modForm.yearTo} onChange={(e) => setModForm({ ...modForm, yearTo: e.target.value })} aria-label="Год по" />
                  </div>
                  <div className="mod-form__row">
                    <input className="input input--sm" placeholder="Двигатель (2.5)" value={modForm.engine} onChange={(e) => setModForm({ ...modForm, engine: e.target.value })} maxLength={100} />
                    <input className="input input--sm" placeholder="КПП (AT)" value={modForm.transmission} onChange={(e) => setModForm({ ...modForm, transmission: e.target.value })} maxLength={60} />
                  </div>
                  <input className="input input--sm" placeholder="Прочие характеристики (необязательно)" value={modForm.otherSpecs} onChange={(e) => setModForm({ ...modForm, otherSpecs: e.target.value })} maxLength={255} />
                  <button type="submit" className="btn btn--primary btn--sm">
                    Добавить модификацию
                  </button>
                  <div className="hint" style={{ margin: 0 }}>
                    Все поля пустые = «универсальная» модификация модели (все годы, двигатели и КПП).
                  </div>
                </form>
                {mods.length === 0 ? (
                  <div className="muted">Модификаций пока нет.</div>
                ) : (
                  <ul className="simple-list">
                    {mods.map((m) => (
                      <li key={m.id}>
                        <span>{modLabel(m)}</span>
                        <button type="button" className="btn btn--ghost btn--xs btn--danger-text" onClick={() => delMod(m)}>
                          Удалить
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </div>
        </div>
      </section>

      {/* Коды кузова (frame / chassis number) для поиска по номеру кузова */}
      <section className="panel">
        <h2>Коды кузова (поиск по номеру кузова)</h2>
        <p className="hint" style={{ marginTop: 0 }}>
          Используются при поиске по номеру кузова (frame) японских автомобилей: например, NZE141-6012345 или DBA-NZE141-6012345.
          Стартовый набор — открытый реестр JDM Imports 101 (CC BY 4.0, 649 кодов, 8 марок). Отсутствующие коды (например,
          массовые модели) можно добавить вручную — для кода создаётся «модификация поколения», к которой можно привязать товары.
        </p>
        <form className="inline-form" onSubmit={chassisSearchSubmit} style={{ maxWidth: 520 }}>
          <input
            className="input"
            placeholder="Поиск по коду, марке, модели, поколению…"
            value={chassisQInput}
            onChange={(e) => setChassisQInput(e.target.value)}
          />
          <button type="submit" className="btn btn--primary btn--sm">
            Найти
          </button>
          {chassisQuery && (
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={() => {
                setChassisQInput('');
                setChassisQuery('');
              }}
            >
              Сбросить
            </button>
          )}
        </form>
        <form className="inline-form inline-form--wrap" onSubmit={addChassis}>
          <input
            className="input input--sm input--mono"
            placeholder="Код (NZE141)"
            value={chassisForm.code}
            onChange={(e) => setChassisForm({ ...chassisForm, code: e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, '') })}
            maxLength={16}
            style={{ maxWidth: 130 }}
          />
          <input
            className="input input--sm"
            placeholder="Марка (Toyota)"
            value={chassisForm.makeName}
            onChange={(e) => setChassisForm({ ...chassisForm, makeName: e.target.value })}
            maxLength={100}
            style={{ maxWidth: 150 }}
          />
          <input
            className="input input--sm"
            placeholder="Модель (Corolla Axio)"
            value={chassisForm.modelName}
            onChange={(e) => setChassisForm({ ...chassisForm, modelName: e.target.value })}
            maxLength={150}
            style={{ maxWidth: 180 }}
          />
          <input
            className="input input--sm"
            placeholder="Поколение (E140)"
            value={chassisForm.generation}
            onChange={(e) => setChassisForm({ ...chassisForm, generation: e.target.value })}
            maxLength={200}
            style={{ maxWidth: 150 }}
          />
          <input
            className="input input--sm"
            type="number"
            placeholder="Год с"
            value={chassisForm.yearFrom}
            onChange={(e) => setChassisForm({ ...chassisForm, yearFrom: e.target.value })}
            style={{ maxWidth: 90 }}
          />
          <input
            className="input input--sm"
            type="number"
            placeholder="Год по"
            value={chassisForm.yearTo}
            onChange={(e) => setChassisForm({ ...chassisForm, yearTo: e.target.value })}
            style={{ maxWidth: 90 }}
          />
          <button type="submit" className="btn btn--primary btn--sm" disabled={chassisBusy}>
            Добавить код
          </button>
        </form>
        {chassisData && chassisData.total === 0 && <div className="muted">Коды кузова не найдены.</div>}
        {chassisData && chassisData.total > 0 && (
          <>
            <div className="muted" style={{ marginBottom: 6 }}>
              Найдено: {chassisData.total}
              {chassisData.total > chassisData.items.length ? `, показаны первые ${chassisData.items.length}` : ''}
            </div>
            <div className="table-wrap table-wrap--scroll">
              <table className="table table--compact">
                <thead>
                  <tr>
                    <th>Код</th>
                    <th>Марка</th>
                    <th>Модель</th>
                    <th>Поколение</th>
                    <th>Годы</th>
                    <th>Источник</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {chassisData.items.map((c) => (
                    <tr key={c.id}>
                      <td>
                        <code>{c.code}</code>
                      </td>
                      <td>{c.makeName}</td>
                      <td>{c.modelName}</td>
                      <td>{c.generation ?? '—'}</td>
                      <td>
                        {c.yearFrom ?? '…'}–{c.yearTo ?? '…'}
                      </td>
                      <td>
                        {c.source ?? '—'}
                        {c.license ? ` · ${c.license}` : ''}
                      </td>
                      <td className="cell-actions">
                        <button type="button" className="btn btn--ghost btn--xs btn--danger-text" onClick={() => removeChassis(c)} disabled={chassisBusy}>
                          Удалить
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
