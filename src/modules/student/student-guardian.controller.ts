import type { Request, Response } from 'express';
import * as guardianService from './student-guardian.service.ts';

export async function list(req: Request<{ id: string }>, res: Response) {
    const items = await guardianService.list(req.params.id, req.user);
    res.status(200).json({ status: true, data: items });
}

export async function create(req: Request<{ id: string }>, res: Response) {
    const data = await guardianService.create(req.params.id, req.body ?? {}, req.user);
    res.status(201).json({ status: true, data });
}

export async function update(req: Request<{ id: string; guardianId: string }>, res: Response) {
    const { invitationSent } = await guardianService.update(req.params.id, req.params.guardianId, req.body ?? {}, req.user);
    res.status(200).json({ status: true, data: { id: req.params.guardianId, invitationSent } });
}

export async function remove(req: Request<{ id: string; guardianId: string }>, res: Response) {
    await guardianService.remove(req.params.id, req.params.guardianId, req.user);
    res.status(200).json({ status: true, data: req.params.guardianId });
}
