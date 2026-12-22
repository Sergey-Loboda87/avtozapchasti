# Внешние источники данных

## jdm-chassis-codes.json — реестр кодов кузова JDM Imports 101

Файл `jdm-chassis-codes.json` — копия открытого реестра кодов кузова (chassis / frame number)
японских автомобилей внутреннего рынка.

- **Источник:** JDM Imports 101. «JDM chassis code register».
  https://jdmimports101.com/chassis-codes/
- **Версия файла:** 2026-12-21 (см. поле `version` внутри JSON).
- **Лицензия:** CC BY 4.0 — https://creativecommons.org/licenses/by/4.0/
- **Объём:** 649 кодов, 8 марок (Toyota, Nissan, Honda, Mitsubishi, Subaru, Suzuki, Mazda, Daihatsu),
  105 моделей. Поля: `code`, `aliases`, `siblings`, `make`, `model`, `generation`, `variant`,
  `start`/`end` (год и месяц производства), `confidence`, `start_source`/`end_source`, `notes`.
- **Атрибуция (обязательна при использовании данных):**
  JDM Imports 101. «JDM chassis code register», version 2026-12-21.
  https://jdmimports101.com/chassis-codes/. Licensed CC BY 4.0.
  Данные импортированы в справочник `car_chassis_codes` без изменения содержания строк;
  добавлены служебные связи с марками/моделями/модификациями каталога.

### Обновление

1. Скачать актуальный `https://jdmimports101.com/chassis-codes/jdm-chassis-codes.json` в этот файл.
2. Запустить импорт (сервер остановлен, если используется встроенный PGlite):

   ```bash
   cd server
   npx tsx scripts/import-chassis-codes.ts
   ```

Скрипт делает upsert по паре `(код, марка)`, создаёт недостающие марки/модели и «модификацию поколения»
(год выпуска + пометка «Код кузова …»), чтобы товары можно было привязывать к поколению через применимость.

### Ограничения набора

Реестр ориентирован на импортные/спортивные JDM-модели (Supra, Skyline GT-R, Altezza, Impreza, RX-7 и т. п.).
Массовых кодов (например, Toyota Corolla Axio/Fielder `NZE141`, Prius `ZVW30`, Aqua `NHP10`) в нём нет —
их можно добавить вручную в админке («Справочники» → «Коды кузова»).
