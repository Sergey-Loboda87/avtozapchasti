import bcrypt from 'bcryptjs';
import type { Db } from './db.js';
import { config } from './config.js';
import { logger } from './logger.js';
import { WMI_TABLE } from './data/wmi.js';
import { nameKey } from './services/applicability.js';

/** Начальное наполнение: учётные записи и справочник WMI. Идемпотентно. */
export async function seed(db: Db): Promise<void> {
  const usersCount = (await db.query<{ c: number }>('SELECT COUNT(*)::int AS c FROM users')).rows[0].c;
  if (usersCount === 0) {
    const hash = await bcrypt.hash(config.adminPassword, 10);
    await db.query('INSERT INTO users (username, password_hash, role) VALUES ($1, $2, $3)', [
      config.adminUsername,
      hash,
      'admin',
    ]);
    if (config.adminPassword === 'admin123') {
      logger.warn(
        `seed: создан администратор «${config.adminUsername}» с паролем по умолчанию. Смените пароль через переменную ADMIN_PASSWORD.`,
      );
    } else {
      logger.info(`seed: создан администратор «${config.adminUsername}»`);
    }
    if (config.managerUsername && config.managerPassword) {
      const mhash = await bcrypt.hash(config.managerPassword, 10);
      await db.query('INSERT INTO users (username, password_hash, role) VALUES ($1, $2, $3)', [
        config.managerUsername,
        mhash,
        'manager',
      ]);
      logger.info(`seed: создан менеджер «${config.managerUsername}»`);
    }
  }

  // Справочник WMI -> марка
  const existingWmi = new Set(
    (await db.query<{ wmi: string }>('SELECT wmi FROM vin_wmi')).rows.map((r) => r.wmi.toUpperCase()),
  );
  const makes = new Map(
    (await db.query<{ id: number; name: string }>('SELECT id, name FROM cars_makes')).rows.map((r) => [nameKey(r.name), r.id]),
  );
  const seenWmi = new Set<string>();
  let added = 0;

  const ensureMake = async (name: string): Promise<number> => {
    const key = nameKey(name);
    const cached = makes.get(key);
    if (cached) return cached;
    const ins = await db.query<{ id: number }>(
      'INSERT INTO cars_makes (name) VALUES ($1) ON CONFLICT (lower(name)) DO NOTHING RETURNING id',
      [name],
    );
    const id =
      ins.rows[0]?.id ??
      (await db.query<{ id: number }>('SELECT id FROM cars_makes WHERE lower(name) = lower($1)', [name])).rows[0].id;
    makes.set(key, id);
    return id;
  };

  for (const [wmiRaw, makeName] of WMI_TABLE) {
    const wmi = wmiRaw.toUpperCase();
    if (seenWmi.has(wmi)) continue;
    seenWmi.add(wmi);
    if (existingWmi.has(wmi)) continue;
    const makeId = await ensureMake(makeName);
    await db.query('INSERT INTO vin_wmi (wmi, make_id) VALUES ($1, $2) ON CONFLICT (wmi) DO NOTHING', [wmi, makeId]);
    added++;
  }
  if (added) logger.info(`seed: справочник WMI дополнен — ${added} записей`);
}
