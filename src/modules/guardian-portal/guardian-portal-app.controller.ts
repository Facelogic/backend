import type { Request, Response } from 'express';
import * as messagesService from './guardian-portal-messages.service.ts';
import * as pushService from './guardian-portal-push.service.ts';

type StudentParams = { studentId: string };

// ---- Web Push

export async function getPushPublicKey(req: Request, res: Response) {
    res.status(200).json({ status: true, data: pushService.getPublicKey() });
}

export async function listPushSubscriptions(req: Request, res: Response) {
    const data = await pushService.listSubscriptions(req.user);
    res.status(200).json({ status: true, data });
}

export async function subscribePush(req: Request, res: Response) {
    const data = await pushService.subscribe(req.body ?? {}, req.get('user-agent'), req.user);
    res.status(201).json({ status: true, data });
}

export async function unsubscribePush(req: Request, res: Response) {
    const data = await pushService.unsubscribe(req.body ?? {}, req.user);
    res.status(200).json({ status: true, data });
}

export async function sendTestPush(req: Request, res: Response) {
    const data = await pushService.sendTest(req.user);
    res.status(200).json({ status: true, data });
}

// ---- Messages

export async function listMessages(req: Request, res: Response) {
    const data = await messagesService.listMessages(req.query, req.user);
    res.status(200).json({ status: true, data });
}

export async function markMessageRead(req: Request<{ id: string }>, res: Response) {
    const data = await messagesService.markMessageRead(req.params.id, req.user);
    res.status(200).json({ status: true, data });
}

export async function markAllMessagesRead(req: Request, res: Response) {
    const data = await messagesService.markAllMessagesRead(req.body ?? {}, req.user);
    res.status(200).json({ status: true, data });
}

// ---- Student: reminders, history and unauthorized attempts

export async function listReminders(req: Request<StudentParams>, res: Response) {
    const data = await messagesService.listReminders(req.params.studentId, req.query, req.user);
    res.status(200).json({ status: true, data });
}

export async function answerOnMyWay(req: Request<StudentParams>, res: Response) {
    const data = await messagesService.answerOnMyWay(req.params.studentId, req.user);
    res.status(200).json({ status: true, data });
}

export async function listHistoryDays(req: Request<StudentParams>, res: Response) {
    const data = await messagesService.listHistoryDays(req.params.studentId, req.query, req.user);
    res.status(200).json({ status: true, data });
}

export async function listHistory(req: Request<StudentParams>, res: Response) {
    const data = await messagesService.listHistory(req.params.studentId, req.query, req.user);
    res.status(200).json({ status: true, data });
}

export async function listUnauthorizedAttempts(req: Request<StudentParams>, res: Response) {
    const data = await messagesService.listUnauthorizedAttempts(req.params.studentId, req.query, req.user);
    res.status(200).json({ status: true, data });
}
