import type { Request, Response } from 'express';
import * as roleService from './role.service.ts';

export async function list(req: Request, res: Response) {
    const items = await roleService.list(String(req.query.includeStaff ?? '').trim().toLowerCase() === 'true');
    res.status(200).json({ status: true, data: items });
}

export async function listStaff(req: Request, res: Response) {
    const items = await roleService.listStaff();
    res.status(200).json({ status: true, data: items });
}
