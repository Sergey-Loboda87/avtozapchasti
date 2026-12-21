/**
 * Внутренний справочник WMI (World Manufacturer Identifier, первые 3 символа VIN) -> марка.
 * Используется для предварительного определения марки по VIN. Справочник можно расширять.
 * Если WMI встречается несколько раз, используется первая запись (см. seed.ts).
 */
export const WMI_TABLE: ReadonlyArray<[wmi: string, make: string]> = [
  // Toyota / Lexus
  ['JTD', 'Toyota'], ['JTE', 'Toyota'], ['JTF', 'Toyota'], ['JTG', 'Toyota'], ['JTM', 'Toyota'],
  ['JTN', 'Toyota'], ['JTP', 'Toyota'], ['JTR', 'Toyota'], ['JTS', 'Toyota'], ['JTT', 'Toyota'],
  ['JTV', 'Toyota'], ['JT2', 'Toyota'], ['JT3', 'Toyota'], ['JT4', 'Toyota'], ['JT5', 'Toyota'],
  ['JT7', 'Toyota'], ['SB1', 'Toyota'], ['NMT', 'Toyota'], ['YAR', 'Toyota'], ['MR0', 'Toyota'],
  ['5TD', 'Toyota'], ['4T1', 'Toyota'], ['4T3', 'Toyota'], ['2T1', 'Toyota'], ['1NX', 'Toyota'],
  ['2T3', 'Toyota'], ['JTH', 'Lexus'], ['JTJ', 'Lexus'], ['JT6', 'Lexus'], ['JT8', 'Lexus'],
  // Volkswagen
  ['WVW', 'Volkswagen'], ['WVG', 'Volkswagen'], ['WV1', 'Volkswagen'], ['WV2', 'Volkswagen'],
  ['3VW', 'Volkswagen'], ['1VW', 'Volkswagen'], ['1V2', 'Volkswagen'], ['3VV', 'Volkswagen'],
  ['XW8', 'Volkswagen'],
  // Audi / Skoda / Seat / Porsche
  ['WAU', 'Audi'], ['WA1', 'Audi'], ['TRU', 'Audi'], ['WUA', 'Audi'],
  ['TMB', 'Skoda'], ['TM9', 'Skoda'], ['TMA', 'Hyundai'],
  ['VSS', 'Seat'], ['VSE', 'Seat'],
  ['WP0', 'Porsche'], ['WP1', 'Porsche'],
  // BMW / Mini
  ['WBA', 'BMW'], ['WBS', 'BMW'], ['WB5', 'BMW'], ['WBX', 'BMW'], ['WBY', 'BMW'], ['WB1', 'BMW'],
  ['5UX', 'BMW'], ['4US', 'BMW'], ['WCD', 'BMW'], ['WMW', 'Mini'],
  // Mercedes-Benz / Smart
  ['WDB', 'Mercedes-Benz'], ['WDD', 'Mercedes-Benz'], ['WDC', 'Mercedes-Benz'],
  ['WDF', 'Mercedes-Benz'], ['4JG', 'Mercedes-Benz'], ['55S', 'Mercedes-Benz'],
  ['NLE', 'Mercedes-Benz'], ['W1K', 'Mercedes-Benz'], ['W1N', 'Mercedes-Benz'],
  ['WME', 'Smart'], ['W1A', 'Smart'],
  // Kia
  ['KNA', 'Kia'], ['KND', 'Kia'], ['KNX', 'Kia'], ['KNC', 'Kia'], ['KNE', 'Kia'], ['KNF', 'Kia'],
  ['KNH', 'Kia'], ['KNJ', 'Kia'], ['KNM', 'Kia'], ['5XY', 'Kia'], ['3KP', 'Kia'], ['U5Y', 'Kia'],
  // Hyundai
  ['KMH', 'Hyundai'], ['KM8', 'Hyundai'], ['KMF', 'Hyundai'], ['KMJ', 'Hyundai'], ['KMC', 'Hyundai'],
  ['KMU', 'Hyundai'], ['KMT', 'Hyundai'], ['5NP', 'Hyundai'], ['5NM', 'Hyundai'], ['Z94', 'Hyundai'],
  ['NLH', 'Hyundai'],
  // Renault / Dacia / LADA / УАЗ / ГАЗ / КАМАЗ
  ['VF1', 'Renault'], ['VF6', 'Renault'], ['X7L', 'Renault'], ['VFU', 'Renault'], ['L5V', 'Renault'],
  ['UU1', 'Dacia'], ['UU5', 'Dacia'], ['UU6', 'Dacia'], ['X7A', 'Renault'],
  ['XTA', 'LADA'], ['XT7', 'LADA'], ['Z8T', 'LADA'], ['XW7', 'LADA'],
  ['XTC', 'KAMAZ'], ['XTH', 'GAZ'], ['X96', 'GAZ'], ['X9L', 'GAZ'],
  ['XTT', 'UAZ'], ['X89', 'UAZ'], ['Z8U', 'UAZ'],
  // Nissan / Infiniti
  ['JN1', 'Nissan'], ['JN6', 'Nissan'], ['JN8', 'Nissan'], ['SJN', 'Nissan'], ['3N1', 'Nissan'],
  ['1N4', 'Nissan'], ['5N1', 'Nissan'], ['1N6', 'Nissan'], ['VSK', 'Nissan'], ['Z8N', 'Nissan'],
  ['JNK', 'Infiniti'], ['JNR', 'Infiniti'], ['5N3', 'Infiniti'],
  // Ford
  ['WF0', 'Ford'], ['WF1', 'Ford'], ['1FA', 'Ford'], ['1FM', 'Ford'], ['1FT', 'Ford'], ['2FM', 'Ford'],
  ['3FA', 'Ford'], ['Z6F', 'Ford'], ['X9F', 'Ford'], ['MAJ', 'Ford'], ['NM0', 'Ford'], ['VS6', 'Ford'],
  // Chevrolet / Opel / GM / Ravon
  ['XUF', 'Chevrolet'], ['KL1', 'Chevrolet'], ['KL8', 'Chevrolet'], ['1GC', 'Chevrolet'],
  ['2G1', 'Chevrolet'], ['3GC', 'Chevrolet'], ['1G1', 'Chevrolet'],
  ['W0L', 'Opel'], ['W0V', 'Opel'], ['VSX', 'Opel'],
  ['W04', 'Buick'], ['5GA', 'Buick'], ['1G6', 'Cadillac'], ['1GY', 'Cadillac'], ['1GT', 'GMC'],
  ['XWB', 'Ravon'], ['X7T', 'Ravon'],
  // Mazda
  ['JMZ', 'Mazda'], ['JM1', 'Mazda'], ['JM3', 'Mazda'], ['JM6', 'Mazda'], ['JM7', 'Mazda'],
  ['3MZ', 'Mazda'], ['1YV', 'Mazda'], ['RUS', 'Mazda'],
  // Honda / Acura
  ['JHM', 'Honda'], ['1HG', 'Honda'], ['2HG', 'Honda'], ['JHL', 'Honda'], ['SHH', 'Honda'],
  ['5FN', 'Honda'], ['19X', 'Honda'], ['JH4', 'Acura'], ['19U', 'Acura'],
  // Peugeot / Citroen
  ['VF3', 'Peugeot'], ['VF9', 'Peugeot'], ['Z8D', 'Peugeot'], ['Z8E', 'Peugeot'],
  ['VF7', 'Citroen'], ['X9P', 'Citroen'],
  // Mitsubishi
  ['JA4', 'Mitsubishi'], ['JMB', 'Mitsubishi'], ['JM4', 'Mitsubishi'], ['JA3', 'Mitsubishi'],
  ['4A3', 'Mitsubishi'], ['6MM', 'Mitsubishi'], ['XMC', 'Mitsubishi'], ['MMB', 'Mitsubishi'],
  // Suzuki
  ['JSA', 'Suzuki'], ['JS2', 'Suzuki'], ['JS3', 'Suzuki'], ['TSM', 'Suzuki'], ['MA3', 'Suzuki'],
  ['ZC7', 'Suzuki'],
  // Subaru
  ['JF1', 'Subaru'], ['JF2', 'Subaru'], ['4S3', 'Subaru'], ['4S4', 'Subaru'], ['JF4', 'Subaru'],
  // Land Rover / Jaguar
  ['SAL', 'Land Rover'], ['SAD', 'Land Rover'], ['SAJ', 'Jaguar'],
  // Volvo / грузовики
  ['YV1', 'Volvo'], ['YV4', 'Volvo'], ['LYV', 'Volvo'], ['YV2', 'Volvo'], ['YV3', 'Volvo'],
  ['WMA', 'MAN'], ['YS2', 'Scania'], ['ZCF', 'Iveco'], ['Z7G', 'Iveco'], ['XLR', 'DAF'], ['XLE', 'DAF'],
  // Китайские марки
  ['Y4K', 'Geely'], ['L6T', 'Geely'], ['LB3', 'Geely'], ['LJU', 'Geely'],
  ['LGW', 'Haval'], ['LZE', 'Haval'],
  ['LVV', 'Chery'], ['LVT', 'Chery'], ['LNN', 'Chery'],
  ['LS4', 'Changan'], ['LS5', 'Changan'],
  ['LZW', 'Wuling'], ['LFB', 'FAW'], ['LFV', 'FAW'], ['LDC', 'Dongfeng'],
  ['LGX', 'BYD'], ['LC0', 'BYD'], ['LSJ', 'Roewe'], ['LSG', 'MG'],
  // Прочие
  ['ZFA', 'Fiat'], ['ZAR', 'Alfa Romeo'], ['ZAM', 'Maserati'], ['ZFF', 'Ferrari'],
  ['Y6D', 'ZAZ'], ['Y6U', 'ZAZ'], ['KLA', 'Daewoo'], ['KLY', 'Daewoo'],
  ['KPT', 'SsangYong'], ['5YJ', 'Tesla'], ['7SA', 'Tesla'], ['LRW', 'Tesla'],
  ['1C4', 'Jeep'], ['1J4', 'Jeep'], ['1J8', 'Jeep'], ['3C4', 'Jeep'], ['Z8P', 'Jeep'],
  ['1B3', 'Dodge'], ['2B3', 'Dodge'], ['1C3', 'Chrysler'], ['2C3', 'Chrysler'], ['1A8', 'Chrysler'],
  ['MPA', 'Isuzu'], ['JAA', 'Isuzu'], ['YS3', 'SAAB'], ['SAB', 'SAAB'],
];
