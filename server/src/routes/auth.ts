import bcrypt from 'bcryptjs';
import { Router } from 'express';
import type { Db } from '../db.js';
import { HttpError } from '../errors.js';
import { authRequired, signToken } from '../middleware/auth.js';
import { rateLimit } from '../middleware/rateLimit.js';
import type { AuthUser, Role } from '../types.js';

export function createAuthRouter(db: Db): Router {
  const router = Router();

  router.post(
    '/login',
    rateLimit({ windowMs: 15 * 60 * 1000, max: 20, message: 'Слишком много попыток входа. Повторите через 15 минут.' }),
    async (req, res) => {
      const username = String(req.body?.username ?? '').trim();
      const password = String(req.body?.password ?? '');
      if (!username || !password) throw new HttpError(400, 'Укажите логин и пароль');

      const result = await db.query<{ id: number; username: string; password_hash: string; role: Role }>(
        'SELECT id, username, password_hash, role FROM users WHERE lower(username) = lower($1)',
        [username],
      );
      const row = result.rows[0];
      // Сравнение выполняем и при отсутствии пользователя, чтобы не раскрывать существование логина по времени ответа
      const ok = row ? await bcrypt.compare(password, row.password_hash) : await bcrypt.compare(password, '$2a$10$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvalidinv');
      if (!row || !ok) throw new HttpError(401, 'Неверный логин или пароль');

      const user: AuthUser = { id: row.id, username: row.username, role: row.role };
      res.json({ token: signToken(user), user });
    },
  );

  router.get('/me', authRequired, (req, res) => {
    res.json({ user: req.user });
  });

  return router;
}
