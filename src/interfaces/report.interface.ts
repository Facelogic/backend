export const ReportData = ['asistencia', 'recojos'] as const;
export type ReportData = (typeof ReportData)[number];

export const ReportPeriod = ['hoy', 'semana', 'mes-actual', 'mes', 'rango'] as const;
export type ReportPeriod = (typeof ReportPeriod)[number];

// Query string of GET /api/reports/preview and /export.
export interface ReportFilters {
    data?: unknown; // default asistencia
    period?: unknown; // default mes-actual
    month?: unknown; // 1..12, with period = mes
    year?: unknown; // with period = mes
    from?: unknown; // yyyy-mm-dd (Lima), with period = rango
    to?: unknown; // yyyy-mm-dd (Lima), with period = rango
    area?: unknown; // only asistencia
    shiftId?: unknown; // only asistencia
    schoolId?: unknown; // SUPERADMIN only
}

export interface ReportOption {
    value: string;
    text: string;
}

// The report itself: `rows` are the first rows of the detail, as texts in the order of `columns`.
export interface ReportContent {
    summary: string;
    columns: string[];
    rows: string[][];
    sheets: string; // sheets the Excel file will have
}

// Response of GET /api/reports/preview (ReportPreview in the panel's report-gateway.ts).
export interface ReportPreview extends ReportContent {
    shifts: ReportOption[];
    areas: ReportOption[];
    downloads: { id: string; description: string; when: string }[];
}

// Row of a sheet: its keys are the column names, in order. null = empty cell.
export type ReportRow = Record<string, string | number | null>;

// Response of GET /api/reports/export: one list of rows per sheet. Minutes (including worked and extra hours) and
// quantities are numbers.
export interface ReportExport {
    detail: ReportRow[];
    summary: ReportRow[];
    indicators: { Indicador: string; Valor: number }[];
}
