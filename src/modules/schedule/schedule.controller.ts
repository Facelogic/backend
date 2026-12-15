import type { Request, Response } from 'express';
import * as scheduleService from './schedule.service.ts';

export async function list(req: Request, res: Response) {
    const { schoolId, level, startTime, endTime, day, type, status, page, pageSize } = req.query;
    const { items, pagination } = await scheduleService.list(
        { schoolId, level, startTime, endTime, day, type, status, page, pageSize },
        req.user,
    );
    res.status(200).json({ status: true, data: items, pagination });
}

export async function listSimple(req: Request, res: Response) {
    const items = await scheduleService.listSimple(req.query.schoolId, req.user);
    res.status(200).json({ status: true, data: items });
}

export async function get(req: Request<{ id: string }>, res: Response) {
    const schedule = await scheduleService.get(req.params.id, req.user);
    res.status(200).json({ status: true, data: schedule });
}

export async function create(req: Request, res: Response) {
    const schedule = await scheduleService.create(req.body ?? {}, req.user);
    res.status(201).json({ status: true, data: schedule });
}

// An array (as before: data is the list of schedules created) or { rows, schoolId?, dryRun? } from the import
// template (data: { dryRun, valid, created, items }).
export async function bulkCreate(req: Request, res: Response) {
    if (Array.isArray(req.body) && req.query.dryRun === undefined) {
        const schedules = await scheduleService.bulkCreate(req.body, undefined, req.user);
        res.status(201).json({ status: true, data: schedules });
        return;
    }
    const data = await scheduleService.bulkImport(req.body, req.query, req.user);
    res.status(data.dryRun ? 200 : 201).json({ status: true, data });
}

export async function update(req: Request<{ id: string }>, res: Response) {
    const schedule = await scheduleService.update(req.params.id, req.body ?? {}, req.user);
    res.status(200).json({ status: true, data: schedule });
}

export async function changeStatus(req: Request<{ id: string }>, res: Response) {
    const schedule = await scheduleService.changeStatus(req.params.id, req.body?.status, req.user);
    res.status(200).json({ status: true, data: schedule });
}

export async function remove(req: Request<{ id: string }>, res: Response) {
    await scheduleService.remove(req.params.id, req.user);
    res.status(200).json({ status: true, data: req.params.id });
}
