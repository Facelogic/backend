import { Op, type WhereOptions } from "sequelize";
import type { ValidationMethod } from "../../db/models/enums.ts";
import {
    Classroom,
    Guardian,
    Notification,
    Pickup,
    ReportDownload,
    Shift,
    Staff,
    Student,
    TimeEntry,
    User,
} from "../../db/models/index.ts";
import { LEVEL_LABELS } from "../../helper/export.helper.ts";
import { resolveSchoolId } from "../../helper/school-scope.helper.ts";
import type { NotificationInstance } from "../../interfaces/models/notification.interface.ts";
import type { PickupAttributes } from "../../interfaces/models/pickup.interface.ts";
import type { StudentInstance } from "../../interfaces/models/student.interface.ts";
import type { TimeEntryAttributes, TimeEntryInstance } from "../../interfaces/models/time-entry.interface.ts";
import type { UserInstance } from "../../interfaces/models/user.interface.ts";
import { ReportData, ReportPeriod, type ReportContent, type ReportFilters, type ReportPreview } from "../../interfaces/report.interface.ts";
import { limaDate, limaDayStart, limaIsoDate, limaTime } from "../../utils/date.util.ts";
import HttpError from "../../utils/http-error.ts";
import { parseInteger } from "../../utils/parse.util.ts";
import { isUuid } from "../../utils/text.util.ts";

const DAY_MS = 24 * 60 * 60 * 1000;
const PREVIEW_ROWS = 5;
const RECENT_DOWNLOADS = 5;
const NONE = '—';
const MONTHS = [
    'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
    'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
];
const METHOD_LABELS: Record<ValidationMethod, string> = {
    FACE: 'Rostro',
    CODE: 'Código',
    NATIONAL_ID: 'DNI',
    UNACCOMPANIED: 'Sale solo',
    MANUAL: 'Manual',
};
const PICKUP_STATUS_LABELS = { AUTHORIZED: 'Autorizado', DENIED: 'Denegado', MANUAL: 'Manual' } as const;

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const hoursMinutes = (minutes: number) => `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`;

// ---- Period. Days are "yyyy-mm-dd" (Lima); the arithmetic uses UTC midnights, so no timezone is involved.

const dayMs = (day: string) => Date.parse(`${day}T00:00:00Z`);
const toDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const shortDay = (day: string) => day.split('-').reverse().join('/');

interface Range {
    from: string;
    to: string; // inclusive
    text: string;
}

function parseOption<T extends string>(field: string, raw: unknown, values: readonly T[], fallback: T): T {
    const value = String(raw ?? '').trim();
    if (!value) return fallback;
    if (!(values as readonly string[]).includes(value)) throw new HttpError(400, `${field} debe ser uno de ${values.join(', ')}`);
    return value as T;
}

function parseDay(field: string, raw: unknown): string {
    const value = String(raw ?? '').trim();
    if (!limaDayStart(value)) throw new HttpError(400, `${field} debe tener el formato yyyy-mm-dd`);
    return value;
}

// - semana: from Monday to today. mes-actual: from the 1st to today.
// - mes: the whole month, or until today when it is the current one (a future month is empty).
// - rango: from..to, both included; swapped when they come inverted.
function parseRange(filters: ReportFilters, period: ReportPeriod): Range {
    const today = limaIsoDate(new Date());
    switch (period) {
        case 'hoy':
            return { from: today, to: today, text: shortDay(today) };
        case 'semana': {
            const sinceMonday = (new Date(dayMs(today)).getUTCDay() + 6) % 7;
            const monday = toDay(dayMs(today) - sinceMonday * DAY_MS);
            return { from: monday, to: today, text: `Del ${shortDay(monday).slice(0, 5)} al ${shortDay(today)}` };
        }
        case 'mes-actual':
            return {
                from: `${today.slice(0, 7)}-01`,
                to: today,
                text: `${MONTHS[Number(today.slice(5, 7)) - 1]} ${today.slice(0, 4)} hasta hoy`,
            };
        case 'mes': {
            const month = parseInteger('month', filters.month, 1, 12);
            const year = parseInteger('year', filters.year, 2000, 2100);
            const last = toDay(Date.UTC(year, month, 0));
            return { from: toDay(Date.UTC(year, month - 1, 1)), to: last < today ? last : today, text: `${MONTHS[month - 1]} ${year}` };
        }
        case 'rango': {
            const [from, to] = [parseDay('from', filters.from), parseDay('to', filters.to)].sort() as [string, string];
            return { from, to, text: `Del ${shortDay(from)} al ${shortDay(to)}` };
        }
    }
}

// Monday to Friday days in the range, both ends included (holidays are not modeled).
function businessDays({ from, to }: Range): number {
    const days = Math.max(0, (dayMs(to) - dayMs(from)) / DAY_MS + 1);
    const weeks = Math.floor(days / 7);
    let count = weeks * 5;
    for (let i = weeks * 7; i < days; i += 1) {
        const weekDay = new Date(dayMs(from) + i * DAY_MS).getUTCDay();
        if (weekDay !== 0 && weekDay !== 6) count += 1;
    }
    return count;
}

// ---- Attendance

const ATTENDANCE_COLUMNS = [
    'Fecha', 'Documento', 'Nombres', 'Área', 'Turno', 'Entrada', 'Salida',
    'Tardanza (min)', 'Horas trabajadas', 'Horas extras', 'Estado',
];

function attendanceState(entry: TimeEntryInstance, flexible: boolean): string {
    if (entry.source === 'MANUAL') return 'Manual';
    if (flexible) return 'Marcado libre';
    return entry.lateMin > 0 ? 'Tardanza' : 'Puntual';
}

// FLEXIBLE shifts have no lateness, and no overtime either when they have no hours (see computeTimes).
function attendanceRow(entry: TimeEntryInstance): string[] {
    const flexible = entry.shift?.type === 'FLEXIBLE';
    const hasOvertime = entry.clockOutAt !== null && !(flexible && !entry.shift?.startTime);
    const user = entry.staff?.user;
    return [
        shortDay(entry.date),
        user?.document ?? '',
        user?.name ?? '',
        entry.staff?.department ?? '',
        entry.shift?.name ?? entry.shiftName,
        limaTime(entry.clockInAt),
        entry.clockOutAt ? limaTime(entry.clockOutAt) : NONE,
        flexible ? NONE : String(entry.lateMin),
        entry.workedMin === null ? NONE : hoursMinutes(entry.workedMin),
        hasOvertime ? hoursMinutes(entry.overtimeMin) : NONE,
        attendanceState(entry, flexible),
    ];
}

// Entries by working day ("TimeEntry"."date"). shiftId is the shift of the entry, not the one the person has now.
// Deleted staff are included: the report covers past days.
async function attendanceReport(schoolId: string, range: Range, period: ReportPeriod, filters: ReportFilters): Promise<ReportContent> {
    const area = String(filters.area ?? '').trim();
    const shiftId = String(filters.shiftId ?? '').trim();
    if (shiftId && !isUuid(shiftId)) throw new HttpError(400, 'shiftId inválido');

    const where: WhereOptions<TimeEntryAttributes> = {
        schoolId,
        date: { [Op.between]: [range.from, range.to] },
        ...(shiftId && { shiftId }),
    };
    const staffWhere = area ? { department: area } : {};
    const countInclude = [{ model: Staff, as: 'staff', attributes: [], required: true, where: staffWhere }];

    const [entries, people, rows] = await Promise.all([
        TimeEntry.count({ where, include: countInclude }),
        TimeEntry.count({ where, include: countInclude, distinct: true, col: 'staffId' }),
        TimeEntry.findAll({
            where,
            include: [
                {
                    model: Staff,
                    as: 'staff',
                    attributes: ['id', 'department'],
                    required: true,
                    where: staffWhere,
                    include: [{ model: User, as: 'user', attributes: ['name', 'document'] }],
                },
                { model: Shift, as: 'shift', attributes: ['name', 'type', 'startTime'] },
            ],
            order: [['date', 'ASC'], ['clockInAt', 'ASC'], ['id', 'ASC']],
            limit: PREVIEW_ROWS,
        }),
    ]);

    const parts = [plural(people, 'persona', 'personas'), plural(entries, 'registro', 'registros')];
    if (period !== 'hoy' && period !== 'semana') parts.push(plural(businessDays(range), 'día hábil', 'días hábiles'));
    return {
        summary: `${range.text}: ${parts.join(', ')}.`,
        columns: ATTENDANCE_COLUMNS,
        rows: rows.map(attendanceRow),
        sheets: 'Detalle, Resumen por persona e Indicadores',
    };
}

// ---- Pickups

const PICKUP_COLUMNS = ['Fecha', 'Hora', 'Alumno', 'Grado', 'Recogido por', 'Validación', 'Estado', 'Aviso al tutor'];

const gradeText = (student?: StudentInstance) => {
    const classroom = student?.classroom;
    return classroom ? `${classroom.grade} ${classroom.section} ${LEVEL_LABELS[classroom.level] ?? classroom.level}` : '';
};

// One text for all the notices of a pickup: the urgent alert first, then the best result among the guardians
// (opened, delivered, not delivered).
function noticeText(notices: NotificationInstance[]): string {
    const first = notices[0];
    if (!first) return 'Sin aviso';
    const opened = notices.find((notice) => notice.openedAt);
    const delivered = notices.some((notice) => notice.delivered);
    const urgent = notices.some((notice) => notice.type === 'UNAUTHORIZED_ALERT');
    const prefix = urgent ? 'Alerta urgente' : 'En la app';
    if (opened) return `${prefix}, ${urgent ? 'abierta' : 'abierto'} ${limaTime(opened.openedAt!)}`;
    if (delivered) return `${prefix}, sin abrir`;
    const name = first.guardian?.name ?? 'el tutor';
    return `No entregado a ${name}${first.undeliveredReason ? `: ${first.undeliveredReason}` : ''}`;
}

async function pickupReport(schoolId: string, range: Range): Promise<ReportContent> {
    const from = limaDayStart(range.from)!;
    const to = new Date(limaDayStart(range.to)!.getTime() + DAY_MS);
    const where: WhereOptions<PickupAttributes> = { schoolId, occurredAt: { [Op.gte]: from, [Op.lt]: to } };

    const [students, exits, denied, pickups] = await Promise.all([
        Pickup.count({ where, distinct: true, col: 'studentId' }),
        Pickup.count({ where: { ...where, status: { [Op.ne]: 'DENIED' } } }),
        Pickup.count({ where: { ...where, status: 'DENIED' } }),
        Pickup.findAll({
            where,
            include: [{
                model: Student,
                as: 'student',
                attributes: ['firstName', 'lastName'],
                include: [{ model: Classroom, as: 'classroom', attributes: ['grade', 'section', 'level'] }],
            }],
            order: [['occurredAt', 'ASC'], ['id', 'ASC']],
            limit: PREVIEW_ROWS,
        }),
    ]);
    const notices = pickups.length
        ? await Notification.findAll({
            where: { pickupId: pickups.map((pickup) => pickup.id), type: ['EXIT', 'UNAUTHORIZED_ALERT'] },
            include: [{ model: Guardian, as: 'guardian', attributes: ['name'] }],
            order: [['sentAt', 'ASC'], ['id', 'ASC']],
        })
        : [];

    const parts = [plural(students, 'alumno', 'alumnos'), plural(exits, 'salida', 'salidas')];
    if (denied) parts.push(plural(denied, 'intento denegado', 'intentos denegados'));
    return {
        summary: `${range.text}: ${parts.join(', ')}.`,
        columns: PICKUP_COLUMNS,
        rows: pickups.map((pickup) => [
            limaDate(pickup.occurredAt),
            limaTime(pickup.occurredAt),
            pickup.student ? `${pickup.student.lastName}, ${pickup.student.firstName}` : '',
            gradeText(pickup.student),
            pickup.pickedUpBy,
            METHOD_LABELS[pickup.method],
            PICKUP_STATUS_LABELS[pickup.status],
            noticeText(notices.filter((notice) => notice.pickupId === pickup.id)),
        ]),
        sheets: 'Detalle, Resumen por alumno e Indicadores',
    };
}

// ---- Preview

// GET /api/reports/preview: summary and first rows of a report, plus the options of the filters and the latest
// downloads. A SUPERADMIN must send schoolId; any other role gets its own school (schoolId is ignored).
export async function preview(filters: ReportFilters = {}, currentUser?: UserInstance): Promise<ReportPreview> {
    const schoolId = resolveSchoolId(currentUser, filters.schoolId);
    const data = parseOption('data', filters.data, ReportData, 'asistencia');
    const period = parseOption('period', filters.period, ReportPeriod, 'mes-actual');
    const range = parseRange(filters, period);

    const [content, shifts, areas, downloads] = await Promise.all([
        data === 'asistencia' ? attendanceReport(schoolId, range, period, filters) : pickupReport(schoolId, range),
        Shift.findAll({ where: { schoolId }, attributes: ['id', 'name'], order: [['name', 'ASC'], ['id', 'ASC']] }),
        Staff.findAll({
            attributes: ['department'],
            include: [{ model: User, as: 'user', attributes: [], required: true, where: { schoolId } }],
            group: ['Staff.department'],
            order: [['department', 'ASC']],
        }),
        ReportDownload.findAll({
            where: { schoolId },
            include: [{ model: User, as: 'user', attributes: ['name'] }],
            order: [['createdAt', 'DESC'], ['id', 'ASC']],
            limit: RECENT_DOWNLOADS,
        }),
    ]);

    return {
        ...content,
        shifts: shifts.map((shift) => ({ value: shift.id, text: shift.name })),
        areas: areas.map(({ department }) => ({ value: department, text: department })),
        downloads: downloads.map((download) => ({
            id: download.id,
            description: download.description,
            when: [limaDate(download.createdAt), limaTime(download.createdAt), download.user?.name].filter(Boolean).join(', '),
        })),
    };
}
