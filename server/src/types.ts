export type Role = 'admin' | 'manager';

export interface AuthUser {
  id: number;
  username: string;
  role: Role;
}

export interface ImportRowError {
  /** Номер строки в Excel (1-based). null — ошибка уровня файла. */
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

export interface ImportReportTotals {
  rows: number;
  valid: number;
  invalid: number;
  created: number;
  updated: number;
  skipped: number;
  conflicts: number;
  errors: number;
  /** Предупреждения: строки импортированы, но с корректировкой (например, отрицательный остаток → 0) */
  warnings: number;
}

export interface ImportReport {
  id?: number;
  mode: 'dry_run' | 'apply';
  fileName: string;
  fileSize: number;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  /** completed — обработка прошла; rolled_back — apply отменён из-за ошибок; failed — критическая ошибка */
  status: 'completed' | 'failed' | 'rolled_back';
  message?: string;
  /** true для dry run: created/updated — прогноз, изменения не записаны */
  planned?: boolean;
  totals: ImportReportTotals;
  errors: ImportRowError[];
  warnings: ImportRowError[];
  /** Пояснения к обработке файла (например, отсутствие колонки category) */
  notes: string[];
  conflicts: ImportConflict[];
  preview?: { createdArticles: string[]; updatedArticles: string[] };
}

export interface ModSpec {
  make: string;
  model: string;
  yearFrom: number | null;
  yearTo: number | null;
  engine: string | null;
  transmission: string | null;
  otherSpecs: string | null;
}

export interface VinRange {
  prefix: string;
  prefixTo: string | null;
}

export interface ParsedRow {
  row: number;
  article: string;
  name: string;
  brand: string;
  categoryPath: string[];
  price: number;
  stock: number;
  description: string | null;
  oemNumber: string | null;
  imageUrl: string | null;
  /** Ссылка на фото задана в самом файле (а не подставлена автоматически) */
  ownImage: boolean;
  mods: ModSpec[];
  /** Модели без явных модификаций (car_models) — для них создаётся «универсальная» модификация. */
  models: { make: string; model: string }[];
  vinRanges: VinRange[];
  /** Коды кузова (car_codes): NZE141, BNR34… — применимость «по номеру кузова» */
  chassisCodes: string[];
  priority: number | null;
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

export interface SelectionMatch {
  /** vin — точное совпадение по VIN-префиксу; modification — по модификации; chassis — по коду кузова; oem — поиск по OEM/кросс-номеру; candidate — возможное совпадение по марке и годам; part — поиск по наименованию без номера кузова */
  source: 'vin' | 'modification' | 'chassis' | 'oem' | 'candidate' | 'part';
  priority: number;
  vinPrefix?: string | null;
  vinPrefixTo?: string | null;
  matchedPrefix?: string | null;
  chassisCode?: string | null;
  /** OEM-номер, по которому найден товар (для source='oem') */
  oemNumber?: string | null;
  /** Все совпавшие OEM-/кросс-номера товара */
  oemNumbers?: string[];
  /** Номер-аналог, по которому товар найден через сохранённый кросс (source='oem') */
  crossNumber?: string | null;
  mod?: ModInfo | null;
  alsoByModification?: boolean;
}

export interface SelectionProduct extends Product {
  match: SelectionMatch;
}
