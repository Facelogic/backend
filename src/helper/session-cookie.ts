import type { CookieOptions, Request, Response } from 'express';
import config from '../config/index.ts';

const { cookie } = config.auth;

// Same attributes on set and clear: browsers only delete a cookie whose path/domain/sameSite/secure match.
const baseOptions: CookieOptions = {
  httpOnly: true,
  secure: cookie.secure,
  sameSite: cookie.sameSite,
  domain: cookie.domain,
  path: '/',
};

// Panel (admin) sessions and parents' web (guardian) sessions use different cookies, so both can coexist in one browser.
export type SessionPortal = 'admin' | 'guardian';

const cookieName = (portal: SessionPortal) => (portal === 'guardian' ? config.guardianPortal.cookieName : cookie.name);

export function setSessionCookie(res: Response, token: string, expiresAt: Date, portal: SessionPortal = 'admin') {
  res.cookie(cookieName(portal), token, { ...baseOptions, expires: expiresAt });
}

export function clearSessionCookie(res: Response, portal: SessionPortal = 'admin') {
  res.clearCookie(cookieName(portal), baseOptions);
}

// Express 5 has no built-in cookie parsing; only the session cookie is needed.
function readCookie(req: Request, name: string) {
  for (const part of (req.get('cookie') || '').split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1 || part.slice(0, eq).trim() !== name) continue;
    try {
      return decodeURIComponent(part.slice(eq + 1).trim());
    } catch {
      return undefined;
    }
  }
  return undefined;
}

// Sends the cookie again with the new expiry of a renewed session, only to clients that use the cookie.
export function renewSessionCookie(req: Request, res: Response, expiresAt: Date, portal: SessionPortal) {
  const token = readCookie(req, cookieName(portal));
  if (token) setSessionCookie(res, token, expiresAt, portal);
}

// Session cookie first (browser); `Authorization: Bearer <token>` still works for non-browser clients.
export function getSessionToken(req: Request, portal: SessionPortal = 'admin') {
  const fromCookie = readCookie(req, cookieName(portal));
  if (fromCookie) return fromCookie;
  const [scheme, token] = (req.get('authorization') || '').split(' ');
  return scheme === 'Bearer' && token ? token : undefined;
}
