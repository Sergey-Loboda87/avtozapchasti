import { describe, expect, it } from 'vitest';
import { classifyPartType, UNCLASSIFIED_TYPE } from '../src/services/partType.js';

describe('classifyPartType — вид запчасти по наименованию и бренду', () => {
  it('определяет вид по наименованию (как в прайсе Остаток_V2)', () => {
    expect(classifyPartType('Сальники NK213  (7Ж)', 'Сальники')).toBe('Сальники');
    expect(classifyPartType('Ступичные NSK, NTN, NACH (3Г)', 'Подшипники')).toBe('Ступичные подшипники');
    expect(classifyPartType('Выжимные FBJ (38*67*17) (2РГ)', 'Подшипники')).toBe('Подшипники выжимные');
    expect(classifyPartType('Ролики-натяжители ремня GATES', 'Подшипники')).toBe('Ролики и натяжители');
    expect(classifyPartType('Стойки ASUKI 48510-12790 (003RNЖ)', 'Архив')).toBe('Амортизаторы и стойки');
    expect(classifyPartType('Стоечные амортизаторы MONROE', 'Архив')).toBe('Амортизаторы и стойки');
    expect(classifyPartType('Линки (678) 48820-30030', 'Ходовка (678)')).toBe('Линки (стойки стабилизатора)');
    expect(classifyPartType('Рулевые тяги NICKOMBO (50) KD31-32-240', 'Рулевые тяги NICKOMBO')).toBe('Рулевые тяги');
    expect(classifyPartType('Шаровые (678) 43340-39345', 'Ходовка (678)')).toBe('Шаровые опоры');
    expect(classifyPartType('Наконечники 555 (I) 45046-39175', 'Ходовка 555 (Япония)')).toBe('Наконечники рулевые');
    expect(classifyPartType('Втулки ходовой части 678 LEGACY', 'Подушки, сайлентблоки, втулки, чашки 678')).toBe('Втулки');
    expect(classifyPartType('ОПОРА СТОЙКИ KISHIMOTO ... Подшипник опоры передней стойки', 'KISHIMOTO')).toBe('Опоры стоек');
    expect(classifyPartType('Опора стойки (J) ASMSB1004', 'TNC (J)')).toBe('Опоры стоек');
    expect(classifyPartType('Подушки RBL 90-99/AD/SUNNY', 'RBL')).toBe('Подушки двигателя');
    expect(classifyPartType('HONDA (Подушка двигателя) 91~/CIVIC/ATM Подушка ДВС правая', 'NOK')).toBe('Подушки двигателя');
    expect(classifyPartType('Картриджи к подушкам двигателя RBI 12371-74461', 'FEBEST')).toBe('Картриджи подушек двигателя');
    expect(classifyPartType('Пружины OBC 20380-AJ001', 'Пружины OBC')).toBe('Пружины');
    expect(classifyPartType('сайлентблоки RBI T2408WRB', 'FEBEST')).toBe('Сайлентблоки');
    expect(classifyPartType('Сайлентблоки ходовой части RBL SAB-001', 'Сайлентблоки ходовой части RBL')).toBe('Сайлентблоки');
  });

  it('различает тормозные колодки, ремни и фильтры по подтипам', () => {
    expect(classifyPartType('Колодки тормозные дисковые (NICKOMBOSuper) PF2201', 'Колодки тормозные')).toBe('Колодки тормозные дисковые');
    expect(classifyPartType('Колодки тормозные барабанные  ASUKI A-6712A', 'Колодки тормозные')).toBe('Колодки тормозные барабанные');
    expect(classifyPartType('Для Японских авто PF5211 (8WWЖ)', 'Колодки тормозные')).toBe('Колодки тормозные дисковые');

    expect(classifyPartType('Ручейковые 11950-F6101', 'Ремни')).toBe('Ремни ручейковые');
    expect(classifyPartType('Клиновидные (NICKOMBOОригинал) ZZSC-18-381', 'Ремни')).toBe('Ремни клиновые');
    expect(classifyPartType('Газораспределения Mitsuboshi и Optibelt', 'Ремни')).toBe('Ремни ГРМ');

    expect(classifyPartType('Воздушные MICRO 17801-28010', 'Фильтры')).toBe('Фильтры воздушные');
    expect(classifyPartType('SAFARI Воздушные A-1143', 'Фильтры')).toBe('Фильтры воздушные');
    expect(classifyPartType('Масляные MICRO 90915-03001', 'Фильтры')).toBe('Фильтры масляные');
    expect(classifyPartType('Топливные MICRO F1231', 'Фильтры')).toBe('Фильтры топливные');
    expect(classifyPartType('Высокого давления FS-1120', 'Фильтры')).toBe('Фильтры топливные');
    expect(classifyPartType('Салонные MICRO AC-101E', 'Фильтры')).toBe('Фильтры салонные');
    expect(classifyPartType('Фильтра в автомат B15/C24', 'Фильтры')).toBe('Фильтры АКПП');
  });

  it('определяет вид по бренду, если наименование не содержит признаков', () => {
    expect(classifyPartType('FILTON', 'Фильтры')).toBe('Фильтры прочие');
    expect(classifyPartType('PETERSEN 16100-87390', 'Водяные помпы')).toBe('Водяные насосы (помпы)');
    expect(classifyPartType('ACE (Япония) 16100-87390/95', 'ACE (Япония)')).toBe('Водяные насосы (помпы)');
    expect(classifyPartType('NAP (JAPAN) 19500-B0010', 'Электрооборудование')).toBe('Катушки зажигания');
    expect(classifyPartType('Зимние щетки 60 см', 'Дворники Shown')).toBe('Щётки стеклоочистителя');
    expect(classifyPartType('GV-838 (Беcкаркасные)', 'Дворники NICKOMBO')).toBe('Щётки стеклоочистителя');
    expect(classifyPartType('Кольца ремонтные 0,25 (Япония)', 'Кольца TP, NPR, RIK (Япония)')).toBe('Поршневые кольца');
    expect(classifyPartType('Коренные STD (Япония) M708/MS1438', 'Вкладыши TAIHO, NDC (Япония)')).toBe('Вкладыши');
  });

  it('прочие виды: прокладки, сцепление, ремкомплекты, электрика, тормоза', () => {
    expect(classifyPartType('Прокладка под ГБЦ (NIСKOMBO) 11115-58110', 'Прокладка под ГБЦ (NIСKOMBO)')).toBe('Прокладки и уплотнения');
    expect(classifyPartType('Фетровые уплотнения', 'Фетровые уплотнения')).toBe('Прокладки и уплотнения');
    expect(classifyPartType('Маслосъемные колпачки FUJI (4Е)', 'Маслосъемные колпачки FUJI, NOK, NICKOMBO')).toBe('Маслосъёмные колпачки');
    expect(classifyPartType('Диски сцепления ANTECH 240*160*28.9', 'Диски сцепления')).toBe('Диски сцепления');
    expect(classifyPartType('Корзина сцепления ANTECH 200*140*234', 'Корзина сцепления')).toBe('Корзина сцепления');
    expect(classifyPartType('Рем.комплет перед РТЦ (NICKOMBO)', 'Рем. комплекты SAM')).toBe('Ремкомплекты');
    expect(classifyPartType('Ремкомплект двигателя (ДВС) (FUJI) 04111-56060', 'Ремкомплект двигателя (ДВС) (FUJI)')).toBe('Ремкомплекты');
    expect(classifyPartType('Тормозные шланги KISHIMOTO KH-03', 'KISHIMOTO')).toBe('Тормозные шланги');
    expect(classifyPartType('Тормозные диски <678> 43512-87402', 'Тормозные диски <678>')).toBe('Тормозные диски');
    expect(classifyPartType('Крестовины GMB (Япония) ST-1539', 'Крестовины GMB (Япония)')).toBe('Крестовины карданного вала');
    expect(classifyPartType('Термостаты 678 17670-50G00', 'Термостаты 678')).toBe('Термостаты');
    expect(classifyPartType('Свечи диз (Тайвань)', 'Свечи')).toBe('Свечи зажигания');
    expect(classifyPartType('Датчики давления масла DREIK', 'Электрооборудование')).toBe('Датчики');
    expect(classifyPartType('Реле генератора', 'Электрооборудование')).toBe('Реле');
    expect(classifyPartType('Щетки генератора', 'Электрооборудование')).toBe('Щётки генератора и стартера');
    expect(classifyPartType('Бронепровода SEIWA 75016', 'Электрооборудование')).toBe('Бронепровода');
    expect(classifyPartType('Кольцо глушителя NICKOMBO', 'Кольцо глушителя NICKOMBO')).toBe('Кольца глушителя');
    expect(classifyPartType('Пыльник привода 678', 'Пыльники япония')).toBe('Пыльники');
    expect(classifyPartType('Крышки радиатора SANKEI', 'Крышки радиатора SANKEI')).toBe('Крышки радиатора');
    expect(classifyPartType('Манжеты FIC 123', 'Манжеты FIC, SAM')).toBe('Манжеты');
    expect(classifyPartType('Патрубки системы охлаждения', 'Патрубки системы охлаждения')).toBe('Патрубки');
    expect(classifyPartType('ШРУСы внешние 678', 'Шрусы (.678.)')).toBe('ШРУСы');
    expect(classifyPartType('Рулевые демпферы TOKICO', 'Архив')).toBe('Рулевые демпферы');
    expect(classifyPartType('Маленькие лампы', 'Лампочки (МАКС)')).toBe('Лампы');
  });

  it('незнакомый товар попадает в «Прочие запчасти»', () => {
    expect(classifyPartType('Некая новая деталь XYZ-123', 'Неизвестный бренд')).toBe(UNCLASSIFIED_TYPE);
    expect(classifyPartType('', '')).toBe('Прочие запчасти');
    expect(classifyPartType(null, undefined)).toBe('Прочие запчасти');
  });
});
