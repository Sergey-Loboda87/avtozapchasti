import type {
  AdminOrder,
  AuthUser,
  ChassisCodeInfo,
  CategoryNode,
  CrossRefInfo,
  ImportLog,
  ImportReport,
  ModInfo,
  OemSearchResult,
  Order,
  Paged,
  PartOnlySearchResult,
  Product,
  ProductDetail,
  SimpleRef,
  UnifiedSearchResult,
  VinSelectionResult,
} from './types';

const API_BASE: string = (import.meta as any).env?.VITE_API_URL ?? '';
const TOKEN_KEY = 'autoparts_token';
const USER_KEY = 'autoparts_user';

export class ApiError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

// --------------------------- Сессия (localStorage) --------------------------

export function getToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function getStoredUser(): AuthUser | null {
  try {
    const raw = localStorage.getItem(USER_KEY);
    return raw ? (JSON.parse(raw) as AuthUser) : null;
  } catch {
    return null;
  }
}

export function saveSession(token: string, user: AuthUser) {
  localStorage.setItem(TOKEN_KEY, token);
  localStorage.setItem(USER_KEY, JSON.stringify(user));
}

export function clearSession() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
}

// ------------------------- Низкоуровневые запросы ---------------------------

interface RequestOpts {
  method?: string;
  body?: unknown;
  auth?: boolean;
  /** Не пытаться повторить запрос при ошибке сети */
  signal?: AbortSignal;
}

async function rawFetch(path: string, opts: RequestOpts = {}): Promise<Response> {
  const headers: Record<string, string> = {};
  let body: BodyInit | undefined;
  if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(opts.body);
  }
  if (opts.auth) {
    const token = getToken();
    if (token) headers.Authorization = `Bearer ${token}`;
  }
  return fetch(`${API_BASE}${path}`, { method: opts.method ?? 'GET', headers, body, signal: opts.signal });
}

async function parseError(res: Response): Promise<ApiError> {
  let message = `Ошибка сервера (${res.status})`;
  let code: string | undefined;
  try {
    const data = await res.json();
    if (data && typeof data.error === 'string') message = data.error;
    if (data && typeof data.code === 'string') code = data.code;
  } catch {
    /* тело не JSON */
  }
  return new ApiError(message, res.status, code);
}

async function request<T>(path: string, opts: RequestOpts = {}): Promise<T> {
  let res: Response;
  try {
    res = await rawFetch(path, opts);
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') throw err;
    throw new ApiError('Нет соединения с сервером. Проверьте подключение к интернету.', 0, 'NETWORK');
  }
  if (!res.ok) throw await parseError(res);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

// ------------------- Офлайн-кэш публичных GET-запросов ---------------------
// Дополняет service worker: работает и в dev-режиме без SW.

const DATA_CACHE = 'autoparts-data-v1';

async function cacheGet<T>(key: string): Promise<T | null> {
  try {
    if (typeof caches === 'undefined') return null;
    const cache = await caches.open(DATA_CACHE);
    const hit = await cache.match(key);
    if (!hit) return null;
    return (await hit.json()) as T;
  } catch {
    return null;
  }
}

async function cachePut(key: string, data: unknown): Promise<void> {
  try {
    if (typeof caches === 'undefined') return;
    const cache = await caches.open(DATA_CACHE);
    await cache.put(
      key,
      new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json' } }),
    );
  } catch {
    /* кэш недоступен — не критично */
  }
}

async function cachedGet<T>(path: string): Promise<T> {
  const key = `/__cache__${path}`;
  try {
    const data = await request<T>(path);
    await cachePut(key, data);
    return data;
  } catch (err) {
    if (err instanceof ApiError && err.code === 'NETWORK') {
      const hit = await cacheGet<T>(key);
      if (hit !== null) return hit;
    }
    throw err;
  }
}

// ------------------------------ Публичное API ------------------------------

export interface ProductQueryParams {
  q?: string;
  categoryId?: number | null;
  brandId?: number | null;
  priceMin?: number | null;
  priceMax?: number | null;
  inStock?: boolean;
  sort?: string;
  page?: number;
  limit?: number;
}

export function buildQuery(params: Record<string, unknown>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '' || v === false) continue;
    sp.set(k, v === true ? '1' : String(v));
  }
  const s = sp.toString();
  return s ? `?${s}` : '';
}

export const api = {
  // --- каталог ---
  products: (p: ProductQueryParams) => cachedGet<Paged<Product>>(`/api/products${buildQuery({ ...p })}`),
  product: (id: number) => cachedGet<ProductDetail>(`/api/products/${id}`),
  brands: () => cachedGet<{ items: SimpleRef[] }>('/api/brands'),
  categories: () => cachedGet<{ items: CategoryNode[] }>('/api/categories'),
  makes: () => cachedGet<{ items: SimpleRef[] }>('/api/catalog/makes'),
  models: (makeId: number) => cachedGet<{ items: SimpleRef[] }>(`/api/catalog/makes/${makeId}/models`),
  mods: (modelId: number) => cachedGet<{ items: ModInfo[] }>(`/api/catalog/models/${modelId}/mods`),
  mod: (modId: number) => cachedGet<ModInfo>(`/api/catalog/mods/${modId}`),
  modProducts: (modId: number, p: ProductQueryParams = {}) =>
    cachedGet<{ mod: ModInfo; items: Product[]; total: number }>(`/api/selection/mods/${modId}/products${buildQuery({ ...p })}`),

  /** Поиск товаров по OEM-номеру или кросс-номеру из оригинального каталога. */
  searchByOem: (q: string) => cachedGet<OemSearchResult>(`/api/selection/oem${buildQuery({ q: q.trim() })}`),

  /** Единый поиск: номер детали (артикул/OEM/кросс), VIN, номер кузова или наименование. */
  unifiedSearch: (p: {
    q: string;
    part?: string;
    brands?: number[];
    categoryId?: number | null;
    catalog?: boolean;
    page?: number;
    limit?: number;
    modId?: number | null;
    chassisId?: number | null;
  }) =>
    request<UnifiedSearchResult>(
      `/api/search${buildQuery({
        q: p.q,
        part: p.part?.trim() || undefined,
        brands: p.brands && p.brands.length ? p.brands.join(',') : undefined,
        category: p.categoryId ?? undefined,
        catalog: p.catalog ? '1' : undefined,
        page: p.page && p.page > 1 ? p.page : undefined,
        limit: p.limit,
        mod: p.modId ?? undefined,
        chassis: p.chassisId ?? undefined,
      })}`,
    ),

  /** Список видов запчастей из каталога для подсказок в поле «Наименование запчасти». */
  partSuggestions: (q: string) =>
    cachedGet<{ items: { name: string; count: number }[] }>(`/api/selection/part-suggest${buildQuery({ q: q.trim() })}`),

  /** Поиск всех товаров каталога только по наименованию запчасти (без номера кузова/VIN). */
  searchByPart: (q: string) => cachedGet<PartOnlySearchResult>(`/api/selection/part${buildQuery({ q: q.trim() })}`),

  /** Подбор по VIN. Успешные ответы сохраняются в офлайн-кэш (Cache API). */
  async selectVin(
    vin: string,
    modId?: number | null,
    chassisId?: number | null,
    part?: string | null,
  ): Promise<VinSelectionResult> {
    const normalized = vin.trim().toUpperCase();
    const partNorm = (part ?? '').trim();
    const partKey = partNorm ? encodeURIComponent(partNorm.toLowerCase()) : 'auto';
    const cacheKey = `/__offline_vin__/${encodeURIComponent(normalized)}/${modId ?? 'auto'}/${chassisId ?? 'auto'}/${partKey}`;
    const body: Record<string, unknown> = { vin: normalized };
    if (modId) body.modId = modId;
    if (chassisId) body.chassisId = chassisId;
    if (partNorm) body.part = partNorm;
    try {
      const data = await request<VinSelectionResult>('/api/selection/vin', { method: 'POST', body });
      try {
        if (typeof caches !== 'undefined') {
          const cache = await caches.open(DATA_CACHE);
          await cache.put(cacheKey, new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json' } }));
          // храним не более 20 последних результатов подбора
          const keys = await cache.keys();
          const vinKeys = keys.filter((k) => k.url.includes('/__offline_vin__/'));
          for (let i = 0; i < vinKeys.length - 20; i++) await cache.delete(vinKeys[i]);
        }
      } catch {
        /* кэш недоступен */
      }
      return data;
    } catch (err) {
      if (err instanceof ApiError && err.code === 'NETWORK') {
        const hit = await cacheGet<VinSelectionResult>(cacheKey);
        if (hit) return { ...hit, fromCache: true };
        if (modId || chassisId || partNorm) {
          // возможно, ранее номер искали без ручного выбора модификации/кода кузова или без наименования запчасти
          const base = `/__offline_vin__/${encodeURIComponent(normalized)}/auto/auto`;
          for (const pk of partNorm ? [partKey, 'auto'] : ['auto']) {
            const autoHit = await cacheGet<VinSelectionResult>(`${base}/${pk}`);
            if (autoHit) return { ...autoHit, fromCache: true };
          }
        }
        throw new ApiError('Нет соединения с сервером, а для этого VIN нет сохранённых результатов. Попробуйте позже.', 0, 'NETWORK');
      }
      throw err;
    }
  },

  // --- заказы ---
  createOrder: (payload: {
    customerName: string;
    phone: string;
    email?: string;
    comment?: string;
    items: { productId: number; quantity: number }[];
  }) => request<Order>('/api/orders', { method: 'POST', body: payload }),

  // --- авторизация ---
  login: (username: string, password: string) =>
    request<{ token: string; user: AuthUser }>('/api/auth/login', { method: 'POST', body: { username, password } }),
  me: () => request<{ user: AuthUser }>('/api/auth/me', { auth: true }),

  // --- админ: импорт ---
  importLogs: (limit = 20) => request<{ items: ImportLog[] }>(`/api/admin/import/logs?limit=${limit}`, { auth: true }),
  importLog: (id: number) => request<{ id: number; report: ImportReport }>(`/api/admin/import/logs/${id}`, { auth: true }),

  uploadImport(
    file: File,
    opts: { mode: 'dry_run' | 'apply'; allowPartial: boolean },
    onProgress?: (percent: number) => void,
  ): Promise<ImportReport> {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', `${API_BASE}/api/admin/import`);
      const token = getToken();
      if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
      xhr.responseType = 'text';
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable && onProgress) onProgress(Math.round((e.loaded / e.total) * 100));
      };
      xhr.onerror = () => reject(new ApiError('Нет соединения с сервером. Не удалось загрузить файл.', 0, 'NETWORK'));
      xhr.onload = () => {
        let data: any = null;
        try {
          data = JSON.parse(xhr.responseText);
        } catch {
          /* ignore */
        }
        if (xhr.status >= 200 && xhr.status < 300 && data) {
          onProgress?.(100);
          resolve(data as ImportReport);
        } else {
          reject(new ApiError(data?.error ?? `Ошибка загрузки (${xhr.status})`, xhr.status, data?.code));
        }
      };
      const fd = new FormData();
      fd.append('file', file);
      fd.append('mode', opts.mode);
      fd.append('allowPartial', opts.allowPartial ? 'true' : 'false');
      xhr.send(fd);
    });
  },

  async downloadReport(id: number, format: 'xlsx' | 'csv'): Promise<void> {
    const token = getToken();
    const res = await fetch(`${API_BASE}/api/admin/import/logs/${id}/report?format=${format}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) throw await parseError(res);
    const blob = await res.blob();
    const cd = res.headers.get('Content-Disposition') ?? '';
    let name = `import-report-${id}.${format}`;
    const star = /filename\*=UTF-8''([^;]+)/i.exec(cd);
    if (star) {
      try {
        name = decodeURIComponent(star[1]);
      } catch {
        /* оставляем имя по умолчанию */
      }
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  },

  // --- админ: товары ---
  createProduct: (body: Record<string, unknown>) => request<ProductDetail>('/api/admin/products', { method: 'POST', body, auth: true }),
  updateProduct: (id: number, body: Record<string, unknown>) =>
    request<ProductDetail>(`/api/admin/products/${id}`, { method: 'PUT', body, auth: true }),
  deleteProduct: (id: number) => request<void>(`/api/admin/products/${id}`, { method: 'DELETE', auth: true }),

  // --- админ: справочники ---
  createBrand: (name: string) => request<SimpleRef>('/api/admin/brands', { method: 'POST', body: { name }, auth: true }),
  deleteBrand: (id: number) => request<void>(`/api/admin/brands/${id}`, { method: 'DELETE', auth: true }),
  createCategory: (name: string, parentId?: number | null) =>
    request<SimpleRef>('/api/admin/categories', { method: 'POST', body: { name, parentId: parentId ?? null }, auth: true }),
  deleteCategory: (id: number) => request<void>(`/api/admin/categories/${id}`, { method: 'DELETE', auth: true }),
  /** Загрузка изображения для группы товаров (JPEG/PNG/WebP до 5 МБ) */
  async uploadCategoryImage(id: number, file: File): Promise<{ id: number; name: string; imageUrl: string; updatedProducts: number }> {
    const fd = new FormData();
    fd.append('file', file);
    const token = getToken();
    let res: Response;
    try {
      res = await fetch(`${API_BASE}/api/admin/categories/${id}/image`, {
        method: 'POST',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: fd,
      });
    } catch {
      throw new ApiError('Нет соединения с сервером. Не удалось загрузить изображение.', 0, 'NETWORK');
    }
    if (!res.ok) throw await parseError(res);
    return res.json();
  },
  deleteCategoryImage: (id: number) =>
    request<{ id: number; imageUrl: null; updatedProducts: number }>(`/api/admin/categories/${id}/image`, { method: 'DELETE', auth: true }),
  createMake: (name: string) => request<SimpleRef>('/api/admin/makes', { method: 'POST', body: { name }, auth: true }),
  updateMake: (id: number, name: string) => request<SimpleRef>(`/api/admin/makes/${id}`, { method: 'PUT', body: { name }, auth: true }),
  deleteMake: (id: number) => request<void>(`/api/admin/makes/${id}`, { method: 'DELETE', auth: true }),
  createModel: (makeId: number, name: string) =>
    request<SimpleRef>('/api/admin/models', { method: 'POST', body: { makeId, name }, auth: true }),
  updateModel: (id: number, name: string) => request<SimpleRef>(`/api/admin/models/${id}`, { method: 'PUT', body: { name }, auth: true }),
  deleteModel: (id: number) => request<void>(`/api/admin/models/${id}`, { method: 'DELETE', auth: true }),
  createMod: (body: Record<string, unknown>) => request<ModInfo>('/api/admin/mods', { method: 'POST', body, auth: true }),
  updateMod: (id: number, body: Record<string, unknown>) => request<ModInfo>(`/api/admin/mods/${id}`, { method: 'PUT', body, auth: true }),
  deleteMod: (id: number) => request<void>(`/api/admin/mods/${id}`, { method: 'DELETE', auth: true }),

  // --- админ: справочник кодов кузова (frame / chassis number) ---
  adminChassisCodes: (q = '', page = 1, limit = 50) =>
    request<{ items: ChassisCodeInfo[]; total: number; page: number; limit: number; pages: number }>(
      `/api/admin/chassis-codes${buildQuery({ q, page, limit })}`,
      { auth: true },
    ),
  createChassisCode: (body: Record<string, unknown>) =>
    request<ChassisCodeInfo>('/api/admin/chassis-codes', { method: 'POST', body, auth: true }),
  deleteChassisCode: (id: number) => request<void>(`/api/admin/chassis-codes/${id}`, { method: 'DELETE', auth: true }),

  // --- админ: заказы ---
  orders: () => request<{ items: AdminOrder[] }>('/api/admin/orders', { auth: true }),
  /** Количество новых заказов для колокольчика в админке */
  newOrdersCount: () => request<{ count: number }>('/api/admin/orders/new-count', { auth: true }),
  /** Смена статуса: assembled — «Заказ собран», issued — «Заказ выдан» */
  updateOrderStatus: (id: number, status: 'assembled' | 'issued') =>
    request<{ id: number; status: string }>(`/api/admin/orders/${id}/status`, { method: 'PATCH', body: { status }, auth: true }),

  // --- кроссы OEM-номеров (рабочее место менеджера) ---
  crossRefs: (q = '', page = 1, limit = 20) =>
    request<{ items: CrossRefInfo[]; total: number; page: number; limit: number; pages: number }>(
      `/api/admin/cross-refs${buildQuery({ q, page, limit })}`,
      { auth: true },
    ),
  createCrossRef: (body: Record<string, unknown>) =>
    request<CrossRefInfo>('/api/admin/cross-refs', { method: 'POST', body, auth: true }),
  deleteCrossRef: (id: number) => request<void>(`/api/admin/cross-refs/${id}`, { method: 'DELETE', auth: true }),
};

