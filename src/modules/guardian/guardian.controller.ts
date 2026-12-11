import type { Request, Response } from 'express';
import * as guardianService from './guardian.service.ts';

export async function update(req: Request<{ id: string }>, res: Response) {
    const data = await guardianService.update(req.params.id, req.body ?? {}, req.user);
    res.status(200).json({ status: true, data });
}

export async function resendInvitation(req: Request<{ id: string }>, res: Response) {
    const data = await guardianService.resendInvitation(req.params.id, req.user);
    res.status(200).json({ status: true, data });
}
