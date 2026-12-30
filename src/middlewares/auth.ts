import type { NextFunction, Request, Response } from 'express';
import * as authService from '../modules/auth/auth.service.ts';
import type { RoleFlag } from '../db/models/enums.ts';
import type { UserInstance } from '../interfaces/models/user.interface.ts';
import type { SessionInstance } from '../interfaces/models/session.interface.ts';
import { getSessionToken, renewSessionCookie } from '../helper/session-cookie.ts';
import HttpError from '../utils/http-error.ts';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: UserInstance;
      authSession?: SessionInstance;
    }
  }
}

// Requires the session cookie (or `Authorization: Bearer <token>`); sets req.user and req.authSession.
export async function authenticate(req: Request, res: Response, next: NextFunction) {
  const token = getSessionToken(req);
  if (!token) throw new HttpError(401, 'Falta el token de sesión');

  const { session, user } = await authService.validateToken(token);
  req.user = user;
  req.authSession = session;
  next();
}

// Same for the parents' web: its own cookie (or Bearer token), and only GUARDIAN users. Sets req.user (the
// guardian's user) and req.authSession. These sessions are renewed with use.
export async function authenticateGuardian(req: Request, res: Response, next: NextFunction) {
  const token = getSessionToken(req, 'guardian');
  if (!token) throw new HttpError(401, 'Falta el token de sesión');

  const { session, user, renewed } = await authService.validateToken(token, 'guardian');
  if (renewed) renewSessionCookie(req, res, session.expiresAt, 'guardian');
  req.user = user;
  req.authSession = session;
  next();
}

// Routes shared by the panel and the parents' web (e.g. GET /api/face-parameters, needed by both to enroll faces):
// accepts a panel session or a parents' web session. With a Bearer token (no cookie) both kinds are tried.
export async function authenticateAny(req: Request, res: Response, next: NextFunction) {
  const adminToken = getSessionToken(req);
  const guardianToken = getSessionToken(req, 'guardian');
  if (!adminToken && !guardianToken) throw new HttpError(401, 'Falta el token de sesión');

  let lastError: unknown;
  for (const [token, portal] of [[adminToken, 'admin'], [guardianToken, 'guardian']] as const) {
    if (!token) continue;
    try {
      const { session, user, renewed } = await authService.validateToken(token, portal);
      if (renewed) renewSessionCookie(req, res, session.expiresAt, portal);
      req.user = user;
      req.authSession = session;
      return next();
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError;
}

// Use after authenticate: authorize('SUPERADMIN', 'APP_ADMIN'). Compares the "Role"."code" of the
// token's user (loaded with the session by validateToken).
export function authorize(...roles: RoleFlag[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    const code = req.user?.role?.code as RoleFlag | undefined;
    if (!code || !roles.includes(code)) throw new HttpError(403, 'Acceso denegado');
    next();
  };
}
