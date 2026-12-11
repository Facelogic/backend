import type { Request, Response } from 'express';
import * as alertService from './alert.service.ts';

export async function list(req: Request, res: Response) {
    const data = await alertService.list(req.query, req.user);
    res.status(200).json({ status: true, data });
}

export async function resolve(req: Request<{ id: string }>, res: Response) {
    await alertService.resolve(req.params.id, req.body ?? {}, req.user);
    res.status(200).json({ status: true, data: req.params.id });
}
