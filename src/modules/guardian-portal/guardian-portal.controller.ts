import type { Request, Response } from 'express';
import { clearSessionCookie, getSessionToken, setSessionCookie } from '../../helper/session-cookie.ts';
import * as authService from '../auth/auth.service.ts';
import * as portalService from './guardian-portal.service.ts';

// Public: document + invitation code from the email.
export async function validateInvitation(req: Request, res: Response) {
    const data = await portalService.validateInvitation(req.body ?? {});
    res.status(200).json({ status: true, data });
}

// Public: document + invitation code + password. The parent then logs in with its email.
export async function createAccount(req: Request, res: Response) {
    const data = await portalService.createAccount(req.body ?? {});
    res.status(201).json({ status: true, data });
}

// Only GUARDIAN users. The token travels in the parents' web cookie, never in the body.
export async function login(req: Request, res: Response) {
    const { token, expiresAt, user } = await authService.login(req.body ?? {}, 'guardian');
    setSessionCookie(res, token, expiresAt, 'guardian');
    res.status(200).json({ status: true, data: { expiresAt, user } });
}

export async function logout(req: Request, res: Response) {
    const token = getSessionToken(req, 'guardian');
    if (token) await authService.logout(token);
    clearSessionCookie(res, 'guardian');
    res.status(200).json({ status: true, data: 'La sesión ha sido cerrada satisfactoriamente' });
}

export async function me(req: Request, res: Response) {
    const data = await portalService.getProfile(req.user);
    res.status(200).json({ status: true, data });
}

export async function updateMe(req: Request, res: Response) {
    const data = await portalService.updateProfile(req.body ?? {}, req.user);
    res.status(200).json({ status: true, data });
}

export async function listStudents(req: Request, res: Response) {
    const data = await portalService.listStudents(req.user);
    res.status(200).json({ status: true, data });
}

export async function listStudentGuardians(req: Request<{ studentId: string }>, res: Response) {
    const data = await portalService.listStudentGuardians(req.params.studentId, req.user);
    res.status(200).json({ status: true, data });
}

export async function addStudentGuardian(req: Request<{ studentId: string }>, res: Response) {
    const data = await portalService.addStudentGuardian(req.params.studentId, req.body ?? {}, req.user);
    res.status(201).json({ status: true, data });
}

export async function removeStudentGuardian(req: Request<{ studentId: string; guardianId: string }>, res: Response) {
    await portalService.removeStudentGuardian(req.params.studentId, req.params.guardianId, req.user);
    res.status(200).json({ status: true, data: req.params.guardianId });
}

// ---- Password recovery (public)

export async function forgotPassword(req: Request, res: Response) {
    const data = await portalService.forgotPassword(req.body ?? {});
    res.status(200).json({ status: true, data });
}

export async function validatePasswordReset(req: Request, res: Response) {
    const data = await portalService.validatePasswordReset(req.body ?? {});
    res.status(200).json({ status: true, data });
}

export async function resetPassword(req: Request, res: Response) {
    const data = await portalService.resetPassword(req.body ?? {});
    clearSessionCookie(res, 'guardian');
    res.status(200).json({ status: true, data });
}
