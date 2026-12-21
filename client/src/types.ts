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
  source: 'vin' | 'modification';
  priority: number;
  vinPrefix?: string | null;
  vinPrefixTo?: string | null;
  matchedPrefix?: string | null;
  mod?: ModInfo | null;
  alsoByModification?: boolean;
}

export interface SelectionProduct extends Product {
  match: SelectionMatch;
}

export interface VinSelectionResult {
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
  /** Установлено на клиенте: данные взяты из офлайн-кэша */
  fromCache?: boolean;
}

export interface ProductDetail extends Product {
  applicability: {
    mods: (ModInfo & { applicabilityId: number; priority: number })[];
    vinRanges: { id: number; prefix: string; prefixTo: string | null; priority: number }[];
  };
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
