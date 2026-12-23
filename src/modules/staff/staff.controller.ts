import type { Request, Response } from 'express';
import * as staffService from './staff.service.ts';

export async function list(req: Request, res: Response) {
    const { name, department, shiftId, schoolId, page, pageSize } = req.query;
    const { items, pagination } = await staffService.list({ name, department, shiftId, schoolId, page, pageSize }, req.user);
    res.status(200).json({ status: true, data: items, pagination });
}

export async function listSimple(req: Request, res: Response) {
    const items = await staffService.listSimple(req.query.schoolId, req.user);
    res.status(200).json({ status: true, data: items });
}

export async function get(req: Request<{ id: string }>, res: Response) {
    const item = await staffService.get(req.params.id, req.user);
    res.status(200).json({ status: true, data: item });
}

export async function create(req: Request, res: Response) {
    const { id, userId, consoleAccess, invitationSent } = await staffService.create(req.body ?? {}, req.user);
    res.status(200).json({ status: true, data: id, userId, consoleAccess, invitationSent });
}

export async function update(req: Request<{ id: string }>, res: Response) {
    const { invitationSent } = await staffService.update(req.params.id, req.body ?? {}, req.user);
    res.status(200).json({ status: true, data: req.params.id, ...(invitationSent !== null && { invitationSent }) });
}

export async function remove(req: Request<{ id: string }>, res: Response) {
    await staffService.remove(req.params.id, req.user);
    res.status(200).json({ status: true, data: req.params.id });
}
