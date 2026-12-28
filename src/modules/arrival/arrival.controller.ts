import type { Request, Response } from 'express';
import * as arrivalService from './arrival.service.ts';

export async function createFromStation(req: Request, res: Response) {
    const data = await arrivalService.createFromStation(req.body ?? {}, req.user);
    res.status(data.alreadyRegistered ? 200 : 201).json({ status: true, data });
}
