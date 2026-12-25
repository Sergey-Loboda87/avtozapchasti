export type Role = 'admin' | 'manager';

export interface AuthUser {
  id: number;
  username: string;
  role: Role;
}

export interface Product {
  id: number;
  article: string;
  name: string;
  brandId: number;
  brandName: string;
  categoryId: number;
  categoryName: string;
  price: number;
  stock: number;
  description: string | null;
  oemNumber: string | null;
  imageUrl: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ModInfo {
  id: number;
  makeId: number;
  makeName: string;
  modelId: number;
  modelName: string;
  yearFrom: number | null;
  yearTo: number | null;
  engine: string | null;
  transmission: string | null;
  otherSpecs: string | null;
}

export interface SelectionMatch {
  /** vin — по VIN-префиксу; modification — по модификации; chassis — по коду кузова (frame number); oem — по OEM/кросс-номеру; candidate — возможное совпадение по марке и годам; part — по наименованию без номера кузова */
  source: 'vin' | 'modification' | 'chassis' | 'oem' | 'candidate' | 'part';
  priority: number;
  vinPrefix?: string | null;
  vinPrefixTo?: string | null;
  matchedPrefix?: string | null;
  chassisCode?: string | null;
  /** OEM-номер, по которому найден товар (source = 'oem') */
  oemNumber?: string | null;
  /** Все совпавшие OEM-/кросс-номера товара */
  oemNumbers?: string[];
  /** Номер-аналог, по которому товар найден через сохранённый кросс */
  crossNumber?: string | null;
  mod?: ModInfo | null;
  alsoByModification?: boolean;
}

export interface SelectionProduct extends Product {
  match: SelectionMatch;
}

export interface ChassisCodeInfo {
  id: number;
  code: string;
  makeName: string;
  modelName: string;
  generation: string | null;
  variant: string | null;
  yearFrom: number | null;
  yearTo: number | null;
  aliases: string[];
  confidence: string | null;
  source: string | null;
  sourceUrl: string | null;
  license: string | null;
  makeId: number | null;
  modelId: number | null;
  modId: number | null;
}

export interface CatalogLink {
  id: 'amayama' | 'arimas' | 'autocompas' | 'partsouq' | 'jpsheet';
  name: string;
  url: string;
  kind: 'catalog' | 'decoder';
  primary: boolean;
  description: string;
}

export interface PartNumberHit {
  oemNumber: string;
  products: { id: number; article: string; name: string; brandName: string; price: number; stock: number }[];
}

export interface PartSearchResult {
  query: string;
  tokens: string[];
  products: SelectionProduct[];
  numbers: PartNumberHit[];
  notes: string[];
}

export interface VinSelectionResult {
  /** vin — подбор по 17-символьному VIN; frame — по номеру кузова */
  kind?: 'vin' | 'frame';
  vin: string;
  valid: true;
  status: 'resolved' | 'ambiguous' | 'unrecognized';
  resolvedBy: 'manual' | 'vin_prefix' | 'wmi_year' | null;
  make: { id: number; name: string } | null;
  year: number | null;
  yearCandidates: number[];
  resolvedMod: ModInfo | null;
  candidates: ModInfo[];
  products: SelectionProduct[];
  notes: string[];
  /** Поля поиска по номеру кузова (kind === 'frame') */
  code?: string;
  serial?: string | null;
  prefix?: string | null;
  matched?: ChassisCodeInfo | null;
  chassisCandidates?: ChassisCodeInfo[];
  /** Ссылки на внешние онлайн-каталоги запчастей (Amayama, PartSouq …) */
  catalogs?: CatalogLink[];
  /** Результат по наименованию запчасти, если введено вместе с номером кузова/VIN */
  part?: PartSearchResult;
  /** Установлено на клиенте: данные взяты из офлайн-кэша */
  fromCache?: boolean;
}

export interface ProductDetail extends Product {
  applicability: {
    mods: (ModInfo & { applicabilityId: number; priority: number })[];
    vinRanges: { id: number; prefix: string; prefixTo: string | null; priority: number }[];
    chassisCodes?: { id: number; chassisCode: string; priority: number; source?: string }[];
  };
  /** OEM- и кросс-номера товара (из oem_number, артикула, наименования, описания) */
  oemNumbers?: { oemNumber: string; source: string }[];
}

/** Результат поиска по OEM-номеру / кросс-номеру из каталога производителя */
export interface OemSearchResult {
  query: string;
  normalized: string;
  total: number;
  items: SelectionProduct[];
  /** Сохранённые кроссы, в которых участвует номер */
  crossRefs: CrossRefInfo[];
}

/** Тип связи в справочнике кроссов */
export type CrossRefRelation = 'analog' | 'supersedes' | 'superseded_by';

/** Связь OEM-номер ↔ аналог/замена (справочник кроссов, рабочее место менеджера) */
export interface CrossRefInfo {
  id: number;
  oemNumber: string;
  oemNorm: string;
  crossNumber: string;
  crossNorm: string;
  crossBrand: string | null;
  crossArticle: string | null;
  relation: CrossRefRelation;
  productId: number | null;
  productArticle: string | null;
  productName: string | null;
  note: string | null;
  createdBy: string | null;
  createdAt: string;
}

/** Подсказка «Возможно, вы имели ввиду это» */
export interface SearchSuggestion {
  value: string;
  label: string;
  count?: number;
}

/** Аналог — другой товар каталога с тем же OEM/кросс-номером */
export interface SearchAnalog {
  id: number;
  article: string;
  name: string;
  brandId: number;
  brandName: string;
  price: number;
  stock: number;
  matchedNumber: string | null;
}

/** Строка результата единого поиска (в стиле Росско) */
export interface UnifiedSearchItem {
  id: number;
  article: string;
  name: string;
  brandId: number;
  brandName: string;
  categoryId: number;
  categoryName: string;
  price: number;
  stock: number;
  oemNumber: string | null;
  imageUrl: string | null;
  matchType: 'exact' | 'prefix' | 'partial' | 'vehicle' | 'text';
  matchSource: string | null;
  matchedNumbers: string[];
  analogs: SearchAnalog[];
  analogCount: number;
}

export interface UnifiedSearchVehicleCandidate {
  id: number;
  label: string;
}

export interface UnifiedSearchVehicle {
  kind: 'vin' | 'frame';
  input: string;
  status: 'resolved' | 'ambiguous' | 'unrecognized';
  makeName: string | null;
  modelName: string | null;
  generation: string | null;
  yearFrom: number | null;
  yearTo: number | null;
  code: string | null;
  serial: string | null;
  title: string;
  notes: string[];
  catalogs: CatalogLink[];
  selectionUrl: string;
  chassisCandidates: UnifiedSearchVehicleCandidate[];
  modCandidates: UnifiedSearchVehicleCandidate[];
}

/** Схема узла каталога (вид запчасти с найденными товарами) */
export interface SearchScheme {
  categoryId: number;
  name: string;
  groupName: string;
  count: number;
  imageUrl: string | null;
}

export interface UnifiedSearchResult {
  query: string;
  kind: 'vehicle' | 'part' | 'text';
  normalized: string;
  /** Наименование запчасти — дополнительный фильтр к основному запросу */
  part: string | null;
  /** Пояснения к результату */
  notes: string[];
  page: number;
  limit: number;
  pages: number;
  total: number;
  totalAll: number;
  items: UnifiedSearchItem[];
  brands: { id: number; name: string; count: number }[];
  /** Прямые счётчики найденных товаров по категориям (categoryId → количество) для дерева категорий */
  categoryCounts: Record<string, number>;
  /** Схемы узлов каталога (виды запчастей с найденными товарами) */
  schemes: SearchScheme[];
  partial: { total: number; items: UnifiedSearchItem[] };
  suggestions: SearchSuggestion[];
  vehicle?: UnifiedSearchVehicle;
}

/** Результат поиска только по наименованию запчасти (без номера кузова) */
export interface PartOnlySearchResult {
  query: string;
  tokens: string[];
  total: number;
  items: SelectionProduct[];
}

export interface Paged<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
  pages: number;
}

export interface CategoryNode {
  id: number;
  name: string;
  parentId: number | null;
  /** Изображение группы товаров (загружается из админки), например /uploads/groups/cat-12-....jpg */
  imageUrl?: string | null;
  /** Количество товаров с учётом подкатегорий */
  productCount: number;
  children: CategoryNode[];
}

export interface SimpleRef {
  id: number;
  name: string;
}

export interface ImportRowError {
  row: number | null;
  field?: string;
  code: string;
  message: string;
  value?: string;
}

export interface ImportConflict {
  article: string;
  rows: number[];
  usedRow: number;
  message: string;
}

export interface ImportReport {
  id?: number;
  mode: 'dry_run' | 'apply';
  fileName: string;
  fileSize: number;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  status: 'completed' | 'failed' | 'rolled_back';
  message?: string;
  planned?: boolean;
  totals: {
    rows: number;
    valid: number;
    invalid: number;
    created: number;
    updated: number;
    skipped: number;
    conflicts: number;
    errors: number;
    warnings?: number;
  };
  errors: ImportRowError[];
  warnings?: ImportRowError[];
  notes?: string[];
  conflicts: ImportConflict[];
  preview?: { createdArticles: string[]; updatedArticles: string[] };
}

export interface ImportLog {
  id: number;
  username: string | null;
  fileName: string;
  fileSize: number;
  mode: 'dry_run' | 'apply';
  status: 'completed' | 'failed' | 'rolled_back';
  totalRows: number;
  validRows: number;
  createdCount: number;
  updatedCount: number;
  errorCount: number;
  conflictCount: number;
  durationMs: number;
  createdAt: string;
}

export interface Order {
  id: number;
  number: string;
  total: number;
  status: string;
  customerName: string;
  phone: string;
  email: string | null;
  comment?: string | null;
  createdAt?: string;
  items: { productId: number | null; article: string; name: string; price: number; quantity: number; lineTotal?: number }[];
}

export interface AdminOrder extends Order {
  comment: string | null;
  createdAt: string;
}

export interface ApplicabilityRow {
  carModId?: number | null;
  vinPrefix?: string | null;
  vinPrefixTo?: string | null;
  priority?: number;
}
