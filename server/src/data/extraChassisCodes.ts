/**
 * Дополнительные популярные коды кузова (массовые JDM-модели), которых нет в открытом
 * реестре JDM Imports 101. Применяются идемпотентно при старте сервера, чтобы номер
 * кузова вида E11, NZE141 и т.п. определял марку/модель и каталог в онлайн-сервисах.
 */
export interface ExtraChassisCode {
  code: string;
  makeName: string;
  modelName: string;
  generation: string;
  yearFrom: number;
  yearTo: number;
  aliases: string[];
}

export const EXTRA_CHASSIS_CODES: ExtraChassisCode[] = [
  { code: 'E11', makeName: 'Nissan', modelName: 'Note', generation: 'E11 (1st generation)', yearFrom: 2005, yearTo: 2012, aliases: ['DBA-E11', 'ABA-E11'] },
  { code: 'E12', makeName: 'Nissan', modelName: 'Note', generation: 'E12 (2nd generation)', yearFrom: 2012, yearTo: 2020, aliases: ['DBA-E12', 'DBE-E12'] },
  { code: 'C11', makeName: 'Nissan', modelName: 'Tiida', generation: 'C11 (1st generation)', yearFrom: 2004, yearTo: 2012, aliases: ['DBA-C11'] },
  { code: 'C12', makeName: 'Nissan', modelName: 'Tiida', generation: 'C12 (2nd generation)', yearFrom: 2011, yearTo: 2016, aliases: ['DBA-C12'] },
  { code: 'C25', makeName: 'Nissan', modelName: 'Serena', generation: 'C25', yearFrom: 2005, yearTo: 2010, aliases: ['DBA-C25'] },
  { code: 'C26', makeName: 'Nissan', modelName: 'Serena', generation: 'C26', yearFrom: 2010, yearTo: 2016, aliases: ['DBA-C26'] },
  { code: 'E51', makeName: 'Nissan', modelName: 'Elgrand', generation: 'E51', yearFrom: 2002, yearTo: 2010, aliases: ['DBA-E51'] },
  { code: 'Z12', makeName: 'Nissan', modelName: 'Cube', generation: 'Z12', yearFrom: 2008, yearTo: 2019, aliases: ['DBA-Z12'] },
  { code: 'NZE141', makeName: 'Toyota', modelName: 'Corolla Axio', generation: 'E150', yearFrom: 2006, yearTo: 2012, aliases: ['DBA-NZE141'] },
  { code: 'NZE121', makeName: 'Toyota', modelName: 'Corolla', generation: 'E120', yearFrom: 2000, yearTo: 2006, aliases: ['TA-NZE121'] },
  { code: 'NCP91', makeName: 'Toyota', modelName: 'Vitz', generation: 'XP90', yearFrom: 2005, yearTo: 2010, aliases: ['DBA-NCP91'] },
  { code: 'ZVW30', makeName: 'Toyota', modelName: 'Prius', generation: 'XW30 (3rd generation)', yearFrom: 2009, yearTo: 2015, aliases: ['DAA-ZVW30'] },
  { code: 'ZVW50', makeName: 'Toyota', modelName: 'Prius', generation: 'XW50 (4th generation)', yearFrom: 2015, yearTo: 2022, aliases: ['DAA-ZVW50'] },
  { code: 'GD1', makeName: 'Honda', modelName: 'Fit', generation: 'GD (1st generation)', yearFrom: 2001, yearTo: 2008, aliases: ['DBA-GD1', 'LA-GD1'] },
  { code: 'GE6', makeName: 'Honda', modelName: 'Fit', generation: 'GE (2nd generation)', yearFrom: 2007, yearTo: 2013, aliases: ['DBA-GE6'] },
  { code: 'GE8', makeName: 'Honda', modelName: 'Fit', generation: 'GE (2nd generation)', yearFrom: 2007, yearTo: 2013, aliases: ['DBA-GE8'] },
  { code: 'GK3', makeName: 'Honda', modelName: 'Fit', generation: 'GK (3rd generation)', yearFrom: 2013, yearTo: 2020, aliases: ['DBA-GK3'] },
  { code: 'GK5', makeName: 'Honda', modelName: 'Fit', generation: 'GK (3rd generation)', yearFrom: 2013, yearTo: 2020, aliases: ['DBA-GK5'] },
  { code: 'RB1', makeName: 'Honda', modelName: 'Odyssey', generation: 'RB1', yearFrom: 2003, yearTo: 2008, aliases: ['DBA-RB1'] },
  { code: 'RB3', makeName: 'Honda', modelName: 'Odyssey', generation: 'RB3', yearFrom: 2008, yearTo: 2013, aliases: ['DBA-RB3'] },
  { code: 'FD1', makeName: 'Honda', modelName: 'Civic', generation: 'FD (8th generation)', yearFrom: 2005, yearTo: 2011, aliases: ['DBA-FD1'] },
];
