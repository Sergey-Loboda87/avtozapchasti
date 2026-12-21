import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { HttpError } from '../errors.js';
import type { AuthUser, Role } from '../types.js';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

export function signToken(user: AuthUser): string {
  return jwt.sign({ sub: String(user.id), username: user.username, role: user.role }, config.jwtSecret, {
    expiresIn: config.jwtExpiresIn as jwt.SignOptions['expiresIn'],
  });
}

export function verifyToken(token: string): AuthUser | null {
  try {
    const payload = jwt.verify(token, config.jwtSecret) as jwt.JwtPayload;
    const id = Number(payload.sub);
    const role = payload.role as Role;
    if (!Number.isInteger(id) || !payload.username || (role !== 'admin' && role !== 'manager')) return null;
    return { id, username: String(payload.username), role };
  } catch {
    return null;
  }
}

/** Требует авторизации (Bearer-токен). */
export function authRequired(req: Request, _res: Response, next: NextFunction) {
  const header = req.headers.authorization ?? '';
  const [scheme, token] = header.split(' ');
  if (scheme !== 'Bearer' || !token) return next(new HttpError(401, 'Требуется авторизация'));
  const user = verifyToken(token);
  if (!user) return next(new HttpError(401, 'Сессия истекла или токен недействителен'));
  req.user = user;
  next();
}

/** Допускает только указанные роли (используется после authRequired). */
export function requireRole(...roles: Role[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) return next(new HttpError(401, 'Требуется авторизация'));
    if (!roles.includes(req.user.role)) {
      return next(new HttpError(403, 'Недостаточно прав для выполнения операции'));
    }
    next();
  };
}
