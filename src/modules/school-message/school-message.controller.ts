import type { Request, Response } from 'express';
import * as schoolMessageService from './school-message.service.ts';

export async function create(req: Request, res: Response) {
    const data = await schoolMessageService.create(req.body ?? {}, req.user);
    res.status(201).json({ status: true, data });
}

export async function list(req: Request, res: Response) {
    const data = await schoolMessageService.list(req.query, req.user);
    res.status(200).json({ status: true, data });
}

export async function remove(req: Request<{ id: string }>, res: Response) {
    await schoolMessageService.remove(req.params.id, req.user);
    res.status(200).json({ status: true, data: req.params.id });
}

// ---- Parents' app (mounted in guardian-portal.routes)

export async function listReceived(req: Request, res: Response) {
    const data = await schoolMessageService.listReceived(req.query, req.user);
    res.status(200).json({ status: true, data });
}

export async function markRead(req: Request<{ id: string }>, res: Response) {
    const data = await schoolMessageService.markRead(req.params.id, req.user);
    res.status(200).json({ status: true, data });
}
