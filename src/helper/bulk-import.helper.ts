import HttpError from '../utils/http-error.ts';
import { limaDayStart } from '../utils/date.util.ts';

// Bulk imports from the Excel templates (plantilla-alumnos.xlsx, plantilla-horarios.xlsx). The front reads the file
// and sends one object per row with the columns mapped to the API fields, but with the values as people type them in
// the sheet ("15/04/2018", "Sí", "Lunes a viernes", "Primaria"...). These helpers turn those values into API values.
//
// Body: an array of rows, or { schoolId?, dryRun?, rows: [...] }. Each row may carry `row` (its number in the sheet,
// used in the error messages); without it the position + 2 is used (row 1 is the header).
// All or nothing: if any row has errors nothing is created and the answer is 400 with `errors: [{ row, message }]`.

export const MAX_BULK_ROWS = 1000;

export interface BulkRowError {
    row: number;
    message: string;
}

export interface BulkRow<T> {
    row: number;
    data: T;
}

export interface BulkBody<T> {
    schoolId?: unknown;
    dryRun: boolean;
    rows: BulkRow<T>[];
}

const isObject = (value: unknown): value is Record<string, unknown> =>
    value !== null && typeof value === 'object' && !Array.isArray(value);

export const isBlank = (value: unknown) => value === undefined || value === null || String(value).trim() === '';

// Lowercase, without accents and with single spaces: "  1 B  Primaria " -> "1 b primaria".
export const normalizeKey = (value: unknown) =>
    String(value ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().replace(/\s+/g, ' ').toLowerCase();

export function parseBulkBody<T>(body: unknown, query: { dryRun?: unknown } = {}): BulkBody<T> {
    const wrapper = isObject(body) ? body : null;
    const items = Array.isArray(body) ? body : wrapper?.rows;
    if (!Array.isArray(items)) throw new HttpError(400, 'El cuerpo debe ser un arreglo de filas o { rows: [...] }');
    if (!items.length) throw new HttpError(400, 'No hay filas para importar');
    if (items.length > MAX_BULK_ROWS) throw new HttpError(400, `Se pueden importar como máximo ${MAX_BULK_ROWS} filas a la vez`);

    const rawDryRun = wrapper?.dryRun ?? query.dryRun;
    const dryRun = ['true', '1'].includes(String(rawDryRun ?? '').trim().toLowerCase()) || rawDryRun === true;
    const rows = items.map((item, index) => {
        if (!isObject(item)) throw new HttpError(400, `La fila ${index + 2} debe ser un objeto`);
        const number = Number(item.row);
        return { row: Number.isInteger(number) && number > 0 ? number : index + 2, data: item as T };
    });
    return { schoolId: wrapper?.schoolId, dryRun, rows };
}

// Column names of the templates, to show them instead of the API field names in the error messages.
export const STUDENT_COLUMNS: Record<string, string> = {
    firstName: 'Nombres',
    lastName: 'Apellidos',
    classroomId: 'Aula',
    birthDate: 'Fecha de nacimiento',
    address: 'Dirección',
    documentTypeId: 'Tipo de documento',
    document: 'Documento',
    canLeaveAlone: 'Sale solo',
};
export const SCHEDULE_COLUMNS: Record<string, string> = {
    level: 'Nivel',
    startTime: 'Entrada',
    endTime: 'Salida',
    days: 'Días',
    startDate: 'Desde',
    endDate: 'Hasta',
};

const withColumns = (message: string, columns?: Record<string, string>) =>
    columns ? message.replace(/\b[a-zA-Z]+\b/g, (word) => columns[word] ?? word) : message;

// Runs `parse` on every row and collects the HttpErrors (any other error is rethrown), without throwing them.
export async function collectRows<T, R>(
    rows: BulkRow<T>[],
    parse: (data: T, row: number) => R | Promise<R>,
    columns?: Record<string, string>,
): Promise<{ items: { row: number; value: R }[]; errors: BulkRowError[] }> {
    const errors: BulkRowError[] = [];
    const items: { row: number; value: R }[] = [];
    for (const { row, data } of rows) {
        try {
            items.push({ row, value: await parse(data, row) });
        } catch (err) {
            if (!(err instanceof HttpError) || err.status >= 500) throw err;
            errors.push({ row, message: withColumns(err.message, columns) });
        }
    }
    return { items, errors };
}

// Same, but throws a 400 with every row error when there is at least one.
export async function parseRows<T, R>(
    rows: BulkRow<T>[],
    parse: (data: T, row: number) => R | Promise<R>,
    columns?: Record<string, string>,
): Promise<R[]> {
    const { items, errors } = await collectRows(rows, parse, columns);
    if (errors.length) throw bulkError(errors);
    return items.map((item) => item.value);
}

export const bulkError = (errors: BulkRowError[]) =>
    new HttpError(
        400,
        errors.length === 1
            ? `Fila ${errors[0]!.row}: ${errors[0]!.message}; no se importó ninguna`
            : `${errors.length} filas con errores; no se importó ninguna`,
        errors,
    );

// Excel stores dates as days since 1899-12-30 (when the front sends the raw cell value).
const EXCEL_EPOCH_MS = Date.UTC(1899, 11, 30);
const DAY_MS = 24 * 60 * 60 * 1000;

// "15/04/2018", "15-04-2018", "2018-04-15", an ISO date-time or an Excel serial number -> "2018-04-15".
export function parseSheetDate(field: string, value: unknown): string {
    let text = String(value ?? '').trim();
    if (typeof value === 'number' || /^\d{4,6}(\.\d+)?$/.test(text)) {
        text = new Date(EXCEL_EPOCH_MS + Math.floor(Number(text)) * DAY_MS).toISOString().slice(0, 10);
    } else if (/^\d{4}-\d{2}-\d{2}T/.test(text)) {
        text = text.slice(0, 10);
    } else {
        const match = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(text);
        if (match) text = `${match[3]}-${match[2]!.padStart(2, '0')}-${match[1]!.padStart(2, '0')}`;
    }
    if (!limaDayStart(text)) throw new HttpError(400, `${field} debe ser una fecha como 15/04/2018`);
    return text;
}

// "7:45", "07:45", "07:45:00", "7:45 pm" or an Excel time fraction (0.3229...) -> "HH:MM".
export function parseSheetTime(field: string, value: unknown): string {
    const text = String(value ?? '').trim().toLowerCase();
    if (typeof value === 'number' || /^0?\.\d+$/.test(text)) {
        const minutes = Math.round(Number(text) * 24 * 60);
        if (minutes < 0 || minutes >= 24 * 60) throw new HttpError(400, `${field} debe ser una hora como 07:45`);
        return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
    }
    const match = /^(\d{1,2}):(\d{2})(?::\d{2})?\s*(a\.?\s?m\.?|p\.?\s?m\.?)?$/.exec(text);
    let hour = match ? Number(match[1]) : NaN;
    const minute = match ? Number(match[2]) : NaN;
    if (match?.[3]) {
        if (hour < 1 || hour > 12) hour = NaN;
        else hour = (hour % 12) + (match[3].startsWith('p') ? 12 : 0);
    }
    if (!(hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59)) throw new HttpError(400, `${field} debe ser una hora como 07:45`);
    return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

// "Sí" / "Si" / "S" / "Yes" / true / 1 -> true; "No" / "N" / false / 0 / empty -> false.
export function parseYesNo(field: string, value: unknown): boolean {
    if (typeof value === 'boolean') return value;
    const text = normalizeKey(value);
    if (['si', 's', 'yes', 'true', '1', 'x'].includes(text)) return true;
    if (['', 'no', 'n', 'false', '0'].includes(text)) return false;
    throw new HttpError(400, `${field} debe ser Sí o No`);
}

// Days of the week in Spanish -> ISO weekdays (1 = Monday ... 7 = Sunday). Accepts "Lunes a viernes", "Lu, Mi, Vi",
// "Lunes y miércoles", "Sábado", "Todos", "Lu-Vi"... Returns null when the text isn't written that way (so the caller
// can try other formats).
const DAY_PREFIXES: [string, number][] = [
    ['lu', 1], ['ma', 2], ['mi', 3], ['ju', 4], ['vi', 5], ['sa', 6], ['do', 7],
];

function spanishDay(token: string): number | null {
    const text = token.trim();
    if (!text) return null;
    const found = DAY_PREFIXES.find(([prefix]) => text.startsWith(prefix));
    // "ma" is martes; "mi" miércoles. Only words that are a prefix of the day name are accepted.
    const names = ['lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado', 'domingo'];
    if (!found || !names[found[1] - 1]!.startsWith(text.replace(/\.$/, ''))) return null;
    return found[1];
}

export function parseSpanishDays(value: unknown): number[] | null {
    const text = normalizeKey(value);
    if (!text) return null;
    if (['todos', 'todos los dias', 'toda la semana'].includes(text)) return [1, 2, 3, 4, 5, 6, 7];

    const days = new Set<number>();
    for (const part of text.split(/\s*(?:,|;|\/|\sy\s)\s*/)) {
        const range = /^(.+?)\s*(?:\sa\s|-|–)\s*(.+)$/.exec(part);
        if (range) {
            const from = spanishDay(range[1]!);
            const to = spanishDay(range[2]!);
            if (!from || !to || from > to) return null;
            for (let day = from; day <= to; day++) days.add(day);
            continue;
        }
        const day = spanishDay(part);
        if (!day) return null;
        days.add(day);
    }
    return days.size ? [...days].sort((a, b) => a - b) : null;
}
