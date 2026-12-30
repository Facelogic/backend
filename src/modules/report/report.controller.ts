import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { Request, Response } from 'express';
import type { ReportExport, ReportFilters } from '../../interfaces/report.interface.ts';
import * as reportService from './report.service.ts';

function filtersOf(req: Request): ReportFilters {
    const { data, period, month, year, from, to, area, shiftId, schoolId } = req.query;
    return { data, period, month, year, from, to, area, shiftId, schoolId };
}

export async function preview(req: Request, res: Response) {
    const report = await reportService.preview(filtersOf(req), req.user);
    res.status(200).json({ status: true, data: report });
}

const ROWS_PER_CHUNK = 500;

// The same JSON as res.json({ status: true, data: sheets }), in pieces.
function* exportJson(sheets: ReportExport) {
    yield '{"status":true,"data":{';
    for (const [i, [name, rows]] of Object.entries(sheets).entries()) {
        yield `${i ? ',' : ''}${JSON.stringify(name)}:[`;
        for (let from = 0; from < rows.length; from += ROWS_PER_CHUNK) {
            const chunk = JSON.stringify(rows.slice(from, from + ROWS_PER_CHUNK)).slice(1, -1);
            yield from ? `,${chunk}` : chunk;
        }
        yield ']';
    }
    yield '}}';
}

// Streamed: a year of pickups can exceed the 4.5 MB that Vercel allows in a response that isn't.
export async function exportReport(req: Request, res: Response) {
    const sheets = await reportService.exportReport(filtersOf(req), req.user);
    res.status(200).type('json');
    try {
        await pipeline(Readable.from(exportJson(sheets)), res);
    } catch (err) {
        // The headers were already sent (usually the browser cancelled the download): there is nothing to answer.
        console.error('[reports] Export interrupted:', err instanceof Error ? err.message : err);
    }
}
