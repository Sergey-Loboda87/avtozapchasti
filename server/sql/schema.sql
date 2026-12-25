-- Схема БД интернет-магазина автозапчастей (PostgreSQL).
-- Скрипт идемпотентен: выполняется при каждом старте сервера.

CREATE TABLE IF NOT EXISTS users (
  id            SERIAL PRIMARY KEY,
  username      VARCHAR(100) NOT NULL UNIQUE,
  password_hash VARCHAR(200) NOT NULL,
  role          VARCHAR(20)  NOT NULL DEFAULT 'admin' CHECK (role IN ('admin', 'manager')),
  created_at    TIMESTAMPTZ  NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Производители запчастей (бренды) и категории
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS brands (
  id         SERIAL PRIMARY KEY,
  name       VARCHAR(150) NOT NULL,
  created_at TIMESTAMPTZ  NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS brands_name_lower_uq ON brands (lower(name));

CREATE TABLE IF NOT EXISTS categories (
  id         SERIAL PRIMARY KEY,
  name       VARCHAR(150) NOT NULL,
  parent_id  INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  -- изображение группы товаров, загруженное из админки (например, /uploads/groups/cat-12-....jpg)
  image_url  VARCHAR(500),
  created_at TIMESTAMPTZ  NOT NULL DEFAULT now()
);
ALTER TABLE categories ADD COLUMN IF NOT EXISTS image_url VARCHAR(500);
CREATE UNIQUE INDEX IF NOT EXISTS categories_parent_name_uq
  ON categories (COALESCE(parent_id, 0), lower(name));

-- ---------------------------------------------------------------------------
-- Справочник автомобилей
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS cars_makes (
  id         SERIAL PRIMARY KEY,
  name       VARCHAR(100) NOT NULL,
  created_at TIMESTAMPTZ  NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS cars_makes_name_lower_uq ON cars_makes (lower(name));

CREATE TABLE IF NOT EXISTS cars_models (
  id         SERIAL PRIMARY KEY,
  make_id    INTEGER NOT NULL REFERENCES cars_makes(id) ON DELETE CASCADE,
  name       VARCHAR(100) NOT NULL,
  created_at TIMESTAMPTZ  NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS cars_models_make_name_uq ON cars_models (make_id, lower(name));

CREATE TABLE IF NOT EXISTS cars_mods (
  id            SERIAL PRIMARY KEY,
  model_id      INTEGER NOT NULL REFERENCES cars_models(id) ON DELETE CASCADE,
  year_from     INTEGER,
  year_to       INTEGER,
  engine        VARCHAR(100),
  transmission  VARCHAR(60),
  other_specs   VARCHAR(255),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (year_from IS NULL OR year_to IS NULL OR year_from <= year_to)
);
-- Модификация с NULL во всех полях (год/двигатель/КПП) — «универсальная» для модели.
CREATE UNIQUE INDEX IF NOT EXISTS cars_mods_identity_uq ON cars_mods (
  model_id,
  COALESCE(year_from, 0),
  COALESCE(year_to, 0),
  lower(COALESCE(engine, '')),
  lower(COALESCE(transmission, '')),
  lower(COALESCE(other_specs, ''))
);

-- ---------------------------------------------------------------------------
-- Товары
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS products (
  id           SERIAL PRIMARY KEY,
  article      VARCHAR(150) NOT NULL,
  name         VARCHAR(255) NOT NULL,
  brand_id     INTEGER NOT NULL REFERENCES brands(id),
  category_id  INTEGER NOT NULL REFERENCES categories(id),
  price        NUMERIC(12, 2) NOT NULL CHECK (price >= 0),
  stock        INTEGER NOT NULL DEFAULT 0 CHECK (stock >= 0),
  description  TEXT,
  oem_number   VARCHAR(120),
  image_url    VARCHAR(500),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS products_article_uq ON products (article);
CREATE INDEX IF NOT EXISTS products_brand_idx ON products (brand_id);
CREATE INDEX IF NOT EXISTS products_category_idx ON products (category_id);

-- ---------------------------------------------------------------------------
-- OEM- и кросс-номера товаров (из OEM-поля, артикула, наименования, описания).
-- По ним ищутся товары по OEM-номеру, найденному в каталоге по номеру кузова.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS product_oem_refs (
  id              SERIAL PRIMARY KEY,
  product_id      INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  oem_number      VARCHAR(64) NOT NULL,
  -- номер без разделителей в верхнем регистре: 1237146020 (для поиска без учёта дефисов/пробелов)
  oem_number_norm VARCHAR(64) NOT NULL,
  -- oem — поле oem_number товара, article — артикул, name — наименование, description — описание
  source          VARCHAR(16) NOT NULL DEFAULT 'name',
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS product_oem_refs_uq ON product_oem_refs (product_id, oem_number_norm);
CREATE INDEX IF NOT EXISTS product_oem_refs_norm_idx ON product_oem_refs (oem_number_norm);

-- ---------------------------------------------------------------------------
-- Применимость товаров: модификация автомобиля и/или VIN-префикс (диапазон)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS product_car_applicability (
  id            SERIAL PRIMARY KEY,
  product_id    INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  car_mod_id    INTEGER REFERENCES cars_mods(id) ON DELETE CASCADE,
  vin_prefix    VARCHAR(11),
  vin_prefix_to VARCHAR(11),
  -- код кузова (chassis / frame code) без эмиссионного префикса и серийного номера: NZE141, BNR34, JZA80
  chassis_code  VARCHAR(16),
  priority      INTEGER NOT NULL DEFAULT 0,
  -- источник записи: manual (админка/API), derived (автоопределение по названию товара)
  source        VARCHAR(16) NOT NULL DEFAULT 'manual',
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT pca_has_target CHECK (car_mod_id IS NOT NULL OR vin_prefix IS NOT NULL OR chassis_code IS NOT NULL),
  CHECK (vin_prefix_to IS NULL OR vin_prefix IS NOT NULL),
  CHECK (vin_prefix IS NULL OR length(vin_prefix) BETWEEN 1 AND 11),
  CHECK (vin_prefix_to IS NULL OR (vin_prefix IS NOT NULL AND length(vin_prefix_to) = length(vin_prefix)))
);
CREATE INDEX IF NOT EXISTS pca_vin_prefix_idx ON product_car_applicability (vin_prefix);
CREATE INDEX IF NOT EXISTS pca_car_mod_idx ON product_car_applicability (car_mod_id);
CREATE INDEX IF NOT EXISTS pca_product_idx ON product_car_applicability (product_id);

-- ---------------------------------------------------------------------------
-- Внутренний справочник WMI (первые 3 символа VIN) -> марка автомобиля
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS vin_wmi (
  wmi     VARCHAR(3) PRIMARY KEY,
  make_id INTEGER NOT NULL REFERENCES cars_makes(id) ON DELETE CASCADE
);

-- ---------------------------------------------------------------------------
-- Журнал импортов Excel
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS import_logs (
  id             SERIAL PRIMARY KEY,
  user_id        INTEGER REFERENCES users(id) ON DELETE SET NULL,
  username       VARCHAR(100),
  file_name      VARCHAR(255) NOT NULL,
  stored_file    VARCHAR(500),
  file_size      INTEGER NOT NULL DEFAULT 0,
  mode           VARCHAR(10) NOT NULL CHECK (mode IN ('dry_run', 'apply')),
  status         VARCHAR(20) NOT NULL CHECK (status IN ('completed', 'failed', 'rolled_back')),
  total_rows     INTEGER NOT NULL DEFAULT 0,
  valid_rows     INTEGER NOT NULL DEFAULT 0,
  created_count  INTEGER NOT NULL DEFAULT 0,
  updated_count  INTEGER NOT NULL DEFAULT 0,
  error_count    INTEGER NOT NULL DEFAULT 0,
  conflict_count INTEGER NOT NULL DEFAULT 0,
  duration_ms    INTEGER NOT NULL DEFAULT 0,
  report         JSONB NOT NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS import_logs_created_idx ON import_logs (created_at DESC);

-- ---------------------------------------------------------------------------
-- Заказы (оформление без регистрации)
-- ---------------------------------------------------------------------------
CREATE SEQUENCE IF NOT EXISTS order_number_seq START 1000;

CREATE TABLE IF NOT EXISTS orders (
  id            SERIAL PRIMARY KEY,
  number        VARCHAR(20) NOT NULL UNIQUE,
  customer_name VARCHAR(150) NOT NULL,
  phone         VARCHAR(40)  NOT NULL,
  email         VARCHAR(150),
  comment       TEXT,
  total         NUMERIC(12, 2) NOT NULL,
  -- new — новый заказ, assembled — заказ собран, issued — заказ выдан
  status        VARCHAR(20)  NOT NULL DEFAULT 'new',
  created_at    TIMESTAMPTZ  NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS orders_status_idx ON orders (status);

CREATE TABLE IF NOT EXISTS order_items (
  id         SERIAL PRIMARY KEY,
  order_id   INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
  article    VARCHAR(150) NOT NULL,
  name       VARCHAR(255) NOT NULL,
  price      NUMERIC(12, 2) NOT NULL,
  quantity   INTEGER NOT NULL CHECK (quantity > 0)
);
CREATE INDEX IF NOT EXISTS order_items_order_idx ON order_items (order_id);

-- Миграции для БД, созданных предыдущими версиями схемы (идемпотентно)
ALTER TABLE products ALTER COLUMN article TYPE VARCHAR(150);
ALTER TABLE order_items ALTER COLUMN article TYPE VARCHAR(150);

-- Применимость по коду кузова (frame / chassis number)
ALTER TABLE product_car_applicability ADD COLUMN IF NOT EXISTS chassis_code VARCHAR(16);
-- Источник записи применимости (manual / derived)
ALTER TABLE product_car_applicability ADD COLUMN IF NOT EXISTS source VARCHAR(16) NOT NULL DEFAULT 'manual';
DO $$
DECLARE c record;
BEGIN
  -- удаляем старую безымянную проверку «модификация или VIN-префикс»
  FOR c IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'product_car_applicability'::regclass AND contype = 'c'
      AND conname <> 'pca_has_target'
      AND pg_get_constraintdef(oid) LIKE '%car_mod_id IS NOT NULL%'
  LOOP
    EXECUTE format('ALTER TABLE product_car_applicability DROP CONSTRAINT %I', c.conname);
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'product_car_applicability'::regclass AND conname = 'pca_has_target') THEN
    ALTER TABLE product_car_applicability ADD CONSTRAINT pca_has_target
      CHECK (car_mod_id IS NOT NULL OR vin_prefix IS NOT NULL OR chassis_code IS NOT NULL);
  END IF;
END $$;
DROP INDEX IF EXISTS pca_identity_uq;
CREATE UNIQUE INDEX IF NOT EXISTS pca_identity_uq ON product_car_applicability (
  product_id, COALESCE(car_mod_id, 0), COALESCE(vin_prefix, ''), COALESCE(vin_prefix_to, ''), COALESCE(lower(chassis_code), '')
);
CREATE INDEX IF NOT EXISTS pca_chassis_code_idx ON product_car_applicability (lower(chassis_code));

-- ---------------------------------------------------------------------------
-- Справочник кодов кузова (frame / chassis number) — стартовое наполнение из
-- открытого реестра JDM Imports 101 (CC BY 4.0, см. server/data-sources/README.md)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS car_chassis_codes (
  id          SERIAL PRIMARY KEY,
  code        VARCHAR(16)  NOT NULL,
  make_name   VARCHAR(100) NOT NULL,
  model_name  VARCHAR(150) NOT NULL,
  generation  VARCHAR(200),
  variant     VARCHAR(300),
  year_from   INTEGER,
  year_to     INTEGER,
  aliases     JSONB NOT NULL DEFAULT '[]'::jsonb,
  confidence  VARCHAR(16),
  source      VARCHAR(300),
  source_url  VARCHAR(500),
  license     VARCHAR(64),
  make_id     INTEGER REFERENCES cars_makes(id) ON DELETE SET NULL,
  model_id    INTEGER REFERENCES cars_models(id) ON DELETE SET NULL,
  mod_id      INTEGER REFERENCES cars_mods(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS car_chassis_codes_code_make_uq ON car_chassis_codes (lower(code), lower(make_name));
CREATE INDEX IF NOT EXISTS car_chassis_codes_make_idx ON car_chassis_codes (make_id);
CREATE INDEX IF NOT EXISTS car_chassis_codes_model_idx ON car_chassis_codes (model_id);

-- ---------------------------------------------------------------------------
-- Кроссы OEM-номеров: связи «оригинальный номер ↔ аналог/замена», которые
-- менеджер сохраняет в рабочем месте подбора. По ним OEM-номер из каталога
-- находит товары нашей базы, даже если самого номера в прайсах нет.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS oem_cross_refs (
  id            SERIAL PRIMARY KEY,
  -- номера как их ввели (с дефисами и т. п.)
  oem_number    VARCHAR(64) NOT NULL,
  -- нормализованные номера без разделителей в верхнем регистре
  oem_norm      VARCHAR(64) NOT NULL,
  cross_number  VARCHAR(64) NOT NULL,
  cross_norm    VARCHAR(64) NOT NULL,
  cross_brand   VARCHAR(150),
  cross_article VARCHAR(150),
  -- analog — взаимозаменяемый аналог; supersedes — новый номер заменяет старый (oem → cross);
  -- superseded_by — старый номер заменён новым (cross заменяет oem)
  relation      VARCHAR(20) NOT NULL DEFAULT 'analog' CHECK (relation IN ('analog', 'supersedes', 'superseded_by')),
  -- товар нашей базы, к которому привязана связь (необязательно)
  product_id    INTEGER REFERENCES products(id) ON DELETE SET NULL,
  note          VARCHAR(300),
  created_by    VARCHAR(100),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS oem_cross_refs_uq ON oem_cross_refs (oem_norm, cross_norm, relation);
CREATE INDEX IF NOT EXISTS oem_cross_refs_oem_idx ON oem_cross_refs (oem_norm);
CREATE INDEX IF NOT EXISTS oem_cross_refs_cross_idx ON oem_cross_refs (cross_norm);
CREATE INDEX IF NOT EXISTS oem_cross_refs_product_idx ON oem_cross_refs (product_id);
