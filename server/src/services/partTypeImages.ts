/**
 * Типовые фотографии видов запчастей.
 *
 * Для каждого вида запасной части (см. services/partType.ts) в каталоге есть одна
 * «типовая» фотография, скачанная из Wikimedia Commons (свободные лицензии).
 * Файлы лежат в client/public/images/parts/ и раздаются по пути /images/parts/<slug>.<ext>.
 * Источники и лицензии — в client/public/images/parts/credits.json.
 *
 * Используется импортёром (если в прайсе нет своей ссылки на фото) и скриптом
 * scripts/assign-images.ts для уже загруженной номенклатуры.
 */

/** Вид запчасти -> имя файла в /images/parts/ */
export const TYPE_IMAGE_FILES: Readonly<Record<string, string>> = {
  'Сальники': 'oil-seal.jpg',
  'Манжеты': 'hydraulic-seal.jpg',
  'Сайлентблоки': 'suspension-bushing.jpg',
  'Втулки': 'suspension-bushing.jpg',
  'Амортизаторы и стойки': 'shock-absorber.jpg',
  'Ступичные подшипники': 'wheel-hub-bearing.jpg',
  'Подушки двигателя': 'engine-mount.jpg',
  'Картриджи подушек двигателя': 'engine-mount.jpg',
  'Пружины': 'coil-spring.jpg',
  'Колодки тормозные дисковые': 'brake-pads.jpg',
  'Линки (стойки стабилизатора)': 'stabilizer-link.jpg',
  'Ремкомплекты': 'repair-kit.jpg',
  'Прокладки и уплотнения': 'gasket.jpg',
  'Наконечники рулевые': 'tie-rod-end.jpg',
  'Рулевые тяги': 'tie-rod.jpg',
  'Ремни ручейковые': 'serpentine-belt.jpg',
  'Фильтры воздушные': 'air-filter.jpg',
  'Шаровые опоры': 'ball-joint.jpg',
  'Ремни клиновые': 'v-belt.jpg',
  'Ремни ГРМ': 'timing-belt.jpg',
  'Ремни': 'timing-belt.jpg',
  'Колодки тормозные барабанные': 'brake-shoes.jpg',
  'Ролики и натяжители': 'belt-tensioner.jpg',
  'Натяжители': 'belt-tensioner.jpg',
  'Диски сцепления': 'clutch-disc.jpg',
  'Водяные насосы (помпы)': 'water-pump.jpg',
  'Фильтры масляные': 'oil-filter.jpg',
  'Фильтры прочие': 'oil-filter.jpg',
  'Фильтры АКПП': 'oil-filter.jpg',
  'Фильтры топливные': 'fuel-filter.jpg',
  'Опоры стоек': 'strut-mount.jpg',
  'Крестовины карданного вала': 'universal-joint.jpg',
  'Тормозные шланги': 'brake-hose.jpg',
  'Свечи зажигания': 'spark-plug.jpg',
  'Рычаги подвески': 'control-arm.jpg',
  'Катушки зажигания': 'ignition-coil.jpg',
  'Термостаты': 'thermostat.jpg',
  'Лампы': 'car-bulb.jpg',
  'Датчики': 'sensor.jpg',
  'Пыльники': 'cv-boot.jpg',
  'Кольца глушителя': 'exhaust-gasket.jpg',
  'Щётки стеклоочистителя': 'wiper-blade.jpg',
  'Поршневые кольца': 'piston-rings.jpg',
  'Фильтры салонные': 'cabin-filter.jpg',
  'Реле': 'relay.jpg',
  'Подшипники': 'ball-bearing.jpg',
  'Вкладыши': 'engine-bearing.jpg',
  'Тормозные диски': 'brake-disc.jpg',
  'Щётки генератора и стартера': 'carbon-brush.jpg',
  'Бронепровода': 'spark-plug-wires.jpg',
  'Контакты': 'ignition-contacts.jpg',
  'Крышки радиатора': 'radiator-cap.jpg',
  'Предохранители': 'car-fuse.jpg',
  'Цилиндры сцепления': 'clutch-cylinder.jpg',
  'Патрубки': 'radiator-hose.jpg',
  'Маятники': 'idler-arm.jpg',
  'Прочие запчасти': 'spare-parts.jpg',
  'Рулевые демпферы': 'steering-damper.jpg',
  'ШРУСы': 'cv-joint.jpg',
  'Подшипники выжимные': 'release-bearing.jpg',
  'Корзина сцепления': 'clutch-pressure-plate.jpg',
  'Маслосъёмные колпачки': 'valve-stem-seal.jpg',
};

/** Типовая фотография для вида запчасти: '/images/parts/<slug>.jpg' или null, если фото нет. */
export function typicalImageForType(type: string | null | undefined): string | null {
  if (!type) return null;
  const file = TYPE_IMAGE_FILES[type];
  return file ? `/images/parts/${file}` : null;
}
