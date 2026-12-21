import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api } from '../../api';
import type { CategoryNode, ModInfo, SimpleRef } from '../../types';
import { flattenCategories, modLabel } from '../../utils';

function CategoryTree({
  nodes,
  onDelete,
}: {
  nodes: CategoryNode[];
  onDelete: (node: CategoryNode) => void;
}) {
  if (!nodes.length) return <div className="muted">Категорий пока нет.</div>;
  return (
    <ul className="tree">
      {nodes.map((n) => (
        <li key={n.id}>
          <div className="tree__row">
            <span>{n.name}</span>
            <button type="button" className="btn btn--ghost btn--xs btn--danger-text" onClick={() => onDelete(n)}>
              Удалить
            </button>
          </div>
          {n.children.length > 0 && (
            <div className="tree__children">
              <CategoryTree nodes={n.children} onDelete={onDelete} />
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
          <h2>Категории</h2>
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
          <CategoryTree nodes={categories} onDelete={delCategory} />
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
    </div>
  );
}
