import type { Request, Response } from 'express';
import * as reportService from './report.service.ts';

export async function preview(req: Request, res: Response) {
    const { data, period, month, year, from, to, area, shiftId, schoolId } = req.query;
    const report = await reportService.preview({ data, period, month, year, from, to, area, shiftId, schoolId }, req.user);
    res.status(200).json({ status: true, data: report });
}
