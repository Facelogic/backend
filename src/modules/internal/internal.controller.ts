import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import config from '../../config/index.ts';
import HttpError from '../../utils/http-error.ts';
import { sendDueReminders } from '../pickup-reminder/pickup-reminder.service.ts';

const sha256 = (text: string) => crypto.createHash('sha256').update(text).digest();

// Without CRON_SECRET the tasks are disabled (503), never open.
export function requireCronSecret(req: Request, res: Response, next: NextFunction) {
    if (!config.cronSecret) throw new HttpError(503, 'Tareas programadas desactivadas: falta CRON_SECRET');
    const expected = sha256(`Bearer ${config.cronSecret}`);
    if (!crypto.timingSafeEqual(sha256(req.get('authorization') ?? ''), expected)) throw new HttpError(401, 'No autorizado');
    next();
}

export async function sendPickupReminders(req: Request, res: Response) {
    const reminded = await sendDueReminders();
    res.status(200).json({ status: true, data: { reminded } });
}
