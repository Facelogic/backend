import { ALL_LEVELS, LevelType } from "../../db/models/enums.ts";
import { Classroom, Schedule, SchoolSettings, sequelize } from "../../db/models/index.ts";
import { CLASSROOM_STATUS_LABELS } from "../../interfaces/classroom.interface.ts";
import { LEVEL_LABELS } from "../../helper/export.helper.ts";
import { isSuperadmin, resolveSchoolId } from "../../helper/school-scope.helper.ts";
import { normalizeKey, parseBulkBody, SCHEDULE_COLUMNS, parseRows, parseSheetDate, parseSheetTime, parseSpanishDays } from "../../helper/bulk-import.helper.ts";
import type { UserInstance } from "../../interfaces/models/user.interface.ts";
import type { ScheduleAttributes, ScheduleInstance } from "../../interfaces/models/schedule.interface.ts";
import {
    WeekDay,
    type ScheduleDetail,
    type ScheduleInput,
    type ScheduleType,
    type ScheduleItem,
    type ScheduleListItem,
    type ScheduleListFilters,
    type ScheduleSimpleItem,
    type ScheduleUpdateInput,
    type SchoolScheduleInput,
} from "../../interfaces/schedule.interface.ts";
import { literal, Op, type FindOptions, type Transaction, type WhereOptions } from "sequelize";
import { isUuid } from "../../utils/text.util.ts";
import { limaDayStart, limaIsoDate, limaTime } from "../../utils/date.util.ts";
import HttpError from "../../utils/http-error.ts";
import { parsePagination, toPaginated, type Paginated } from "../../utils/pagination.util.ts";

type ScheduleChanges = Partial<Omit<ScheduleAttributes, 'id' | 'createdAt' | 'updatedAt'>>;
// The fields checked together once the changes are merged over the defaults (create) or the current row (update).
type ScheduleShape = Pick<ScheduleAttributes, 'startTime' | 'endTime' | 'days' | 'startDate' | 'endDate'>;

// Monday-Friday (ISO weekdays), used when a schedule is created without `days`.
const DEFAULT_DAYS = [1, 2, 3, 4, 5];
// "SchoolSettings"."pickupTime" default, for schools without a settings row yet.
export const DEFAULT_PICKUP_TIME = 30;
const MINUTES_PER_DAY = 24 * 60;

// What the IN_PROGRESS status depends on: the school's pickup window and the current moment.
export interface ScheduleStatusContext {
    pickupTime: number;
    now: Date;
}

// Status context of one school ("SchoolSettings"."pickupTime", now).
export async function statusContext(schoolId: string, transaction?: Transaction): Promise<ScheduleStatusContext> {
    const settings = await SchoolSettings.findByPk(schoolId, { attributes: ['pickupTime'], transaction });
    return { pickupTime: settings?.pickupTime ?? DEFAULT_PICKUP_TIME, now: new Date() };
}

// Whether the schedule applies on a Lima day ("yyyy-mm-dd"): one of its days and, if temporary, within its dates.
export function appliesOn(schedule: ScheduleAttributes, day: string): boolean {
    if (!(schedule.days ?? DEFAULT_DAYS).includes(isoWeekday(day))) return false;
    return !schedule.startDate || !schedule.endDate || (schedule.startDate <= day && day <= schedule.endDate);
}

export const toMinutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

// IN_PROGRESS: an active schedule from its endTime until endTime + pickupTime minutes (Lima time), on a day it
// applies. A window that goes past midnight belongs to the day the schedule ended.
export function isInProgress(schedule: ScheduleAttributes, context: ScheduleStatusContext): boolean {
    if (schedule.status !== 1 || context.pickupTime <= 0) return false;
    const today = limaIsoDate(context.now);
    const now = toMinutes(limaTime(context.now));
    const end = toMinutes(schedule.endTime);
    const close = end + context.pickupTime;

    if (now >= end && now < Math.min(close, MINUTES_PER_DAY) && appliesOn(schedule, today)) return true;
    return close > MINUTES_PER_DAY && now < close - MINUTES_PER_DAY && appliesOn(schedule, previousDay(today));
}

// HH:MM when the pickup window of the schedule closes.
function pickupEnd(schedule: ScheduleAttributes, context: ScheduleStatusContext): string {
    const close = (toMinutes(schedule.endTime) + context.pickupTime) % MINUTES_PER_DAY;
    return `${String(Math.floor(close / 60)).padStart(2, '0')}:${String(close % 60).padStart(2, '0')}`;
}

// A schedule can't be changed or deleted while its pickup window is open.
async function assertNotInProgress(schedule: ScheduleInstance, transaction?: Transaction): Promise<void> {
    const context = await statusContext(schedule.schoolId, transaction);
    if (isInProgress(schedule, context)) {
        throw new HttpError(409, `El horario está en proceso de recojo hasta las ${pickupEnd(schedule, context)}; no se puede modificar ni eliminar`);
    }
}

// Status shown: INACTIVE (status 0), IN_PROGRESS (pickup window open, needs the context) or ACTIVE.
function statusOf(schedule: ScheduleInstance, context?: ScheduleStatusContext): ScheduleItem['status'] {
    if (schedule.status !== 1) return 'INACTIVE';
    return context && isInProgress(schedule, context) ? 'IN_PROGRESS' : 'ACTIVE';
}

// Without a context the status is only ACTIVE / INACTIVE.
export function toItem(schedule: ScheduleInstance, context?: ScheduleStatusContext): ScheduleItem {
    const days = [...(schedule.days ?? DEFAULT_DAYS)].sort((a, b) => a - b);
    return {
        id: schedule.id,
        level: schedule.level,
        school: schedule.schoolId,
        startTime: schedule.startTime.slice(0, 5),
        endTime: schedule.endTime.slice(0, 5),
        days: days.map((day) => WeekDay[day - 1]!),
        type: schedule.startDate ? 'TEMPORARY' : 'PERMANENT',
        startDate: schedule.startDate ?? null,
        endDate: schedule.endDate ?? null,
        status: statusOf(schedule, context),
    };
}

const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/;

// "TIME" columns come back from Postgres as "HH:MM:SS" strings, so times are handled as text.
// Accepts "HH:MM" / "HH:MM:SS" (also "7:45", "1:30 pm" or an Excel time fraction, as typed in the import template) or,
// for older clients, an ISO date-time (its UTC time is used).
function parseTime(field: string, raw: unknown): string {
    const value = String(raw ?? '').trim();
    const match = TIME_PATTERN.exec(value);
    if (match) return `${match[1]}:${match[2]}:${match[3] ?? '00'}`;
    if (typeof raw === 'number' || /^\d{1,2}:\d{2}(:\d{2})?(\s*[ap]\.?\s?m\.?)?$/i.test(value) || /^0?\.\d+$/.test(value)) {
        return `${parseSheetTime(field, raw)}:00`;
    }

    const date = new Date(value);
    if (!value || Number.isNaN(date.getTime())) throw new HttpError(400, `${field} debe ser una hora (HH:MM)`);
    return date.toISOString().slice(11, 19);
}

const isBlank = (value: unknown) => value === undefined || value === null || String(value).trim() === '';

// The enum value or its Spanish name (as in the import template): Inicial, Primaria, Secundaria, Todos.
const LEVEL_ALIASES: Record<string, LevelType> = {
    inicial: 'PRESCHOOL',
    primaria: 'PRIMARY',
    secundaria: 'SECONDARY',
    todos: ALL_LEVELS,
    'todos los niveles': ALL_LEVELS,
};

function parseLevel(value: unknown): LevelType {
    const text = String(value ?? '').trim().toUpperCase();
    const level = (LEVEL_ALIASES[normalizeKey(value)] ?? text) as LevelType;
    if (!LevelType.includes(level)) {
        throw new HttpError(400, `level debe ser Inicial, Primaria, Secundaria o Todos (${LevelType.join(', ')})`);
    }
    return level;
}

// ACTIVE -> 1, INACTIVE -> 0.
function parseStatus(value: unknown): number {
    const status = String(value ?? '').trim().toUpperCase();
    if (status === 'ACTIVE') return 1;
    if (status === 'INACTIVE') return 0;
    throw new HttpError(400, 'status debe ser ACTIVE o INACTIVE');
}

// Days of the week -> ISO weekdays (1 = Monday ... 7 = Sunday), sorted and without repeats.
// Accepts an array (or a comma-separated text) of names (MONDAY ... SUNDAY, case-insensitive) or numbers 1-7, or a
// text in Spanish as in the import template ("Lunes a viernes", "Lu, Mi, Vi", "Sábado", "Todos").
function parseDays(value: unknown): number[] {
    if (!Array.isArray(value)) {
        const spanish = parseSpanishDays(value);
        if (spanish) return spanish;
    }
    const items = Array.isArray(value) ? value : String(value ?? '').split(',');
    const days = new Set<number>();
    for (const item of items) {
        const text = String(item ?? '').trim().toUpperCase();
        if (!text) continue;
        const index = WeekDay.indexOf(text as WeekDay);
        const day = index >= 0 ? index + 1 : Number(text);
        if (!Number.isInteger(day) || day < 1 || day > 7) {
            throw new HttpError(400, `days debe contener días de la semana (${WeekDay.join(', ')})`);
        }
        days.add(day);
    }
    if (!days.size) throw new HttpError(400, 'days debe tener al menos un día');
    return [...days].sort((a, b) => a - b);
}

// "yyyy-mm-dd" (a real day); also "dd/mm/yyyy" as typed in the import template.
function parseDate(field: string, value: unknown): string {
    const text = String(value ?? '').trim();
    if (limaDayStart(text)) return text;
    try {
        return parseSheetDate(field, value);
    } catch {
        throw new HttpError(400, `${field} debe ser una fecha (yyyy-mm-dd o dd/mm/yyyy)`);
    }
}

// ISO weekday (1 = Monday ... 7 = Sunday) of a "yyyy-mm-dd" day.
const isoWeekday = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay() || 7;

const todayInLima = () => limaIsoDate(new Date());

// Checks the schedule as a whole: startTime < endTime; a temporary schedule needs both dates, startDate <= endDate
// and (when its dates change) an endDate not yet past; at least one of its days must fall within its dates.
// `type` is the one sent in the body, if any (TEMPORARY requires the dates to end up set).
function validateShape(shape: ScheduleShape, datesChanged: boolean, type?: ScheduleType): void {
    // Both are zero-padded "HH:MM:SS", so string comparison follows the clock.
    if (shape.startTime >= shape.endTime) throw new HttpError(400, 'startTime debe ser anterior a endTime');

    const { startDate, endDate } = shape;
    if (type === 'TEMPORARY' && !startDate) throw new HttpError(400, 'Un horario TEMPORARY necesita startDate');
    if (!startDate && !endDate) return;
    if (!startDate || !endDate) throw new HttpError(400, 'Un horario temporal necesita startDate (endDate es opcional)');
    if (startDate > endDate) throw new HttpError(400, 'startDate no puede ser posterior a endDate');
    if (datesChanged && endDate < todayInLima()) throw new HttpError(400, 'endDate no puede ser una fecha pasada');

    // Weekdays covered by the dates (all of them once the range spans a week).
    const covered = new Set<number>();
    for (let day = startDate; day <= endDate && covered.size < 7; day = nextDay(day)) covered.add(isoWeekday(day));
    if (!shape.days.some((day) => covered.has(day))) {
        throw new HttpError(400, 'Ninguno de los días (days) cae dentro de las fechas del horario temporal');
    }
}

function addDays(day: string, amount: number): string {
    const date = new Date(`${day}T12:00:00Z`);
    date.setUTCDate(date.getUTCDate() + amount);
    return date.toISOString().slice(0, 10);
}
const nextDay = (day: string) => addDays(day, 1);
const previousDay = (day: string) => addDays(day, -1);

function handleWriteError(err: unknown): never {
    if (err instanceof HttpError) throw err;
    throw new HttpError(500, (err as Error).message);
}

// PERMANENT | TEMPORARY; undefined when not sent.
function parseType(value: unknown): ScheduleType | undefined {
    if (isBlank(value)) return undefined;
    const type = String(value).trim().toUpperCase() as ScheduleType;
    if (type !== 'PERMANENT' && type !== 'TEMPORARY') throw new HttpError(400, 'type debe ser PERMANENT o TEMPORARY');
    return type;
}

// Validates the fields present in the input (each on its own; see validateShape for the checks across fields).
// type PERMANENT clears the dates (and can't be sent with them); type TEMPORARY needs startDate, sent now or
// already on the schedule (checked in validateShape). Without type it follows the dates.
// startDate null or '' makes the schedule permanent (clears both dates); a startDate without endDate is a one-day
// schedule (endDate = startDate).
function parseInput(input: Partial<ScheduleInput>): ScheduleChanges {
    const changes: ScheduleChanges = {};

    if (input.level !== undefined) changes.level = parseLevel(input.level);
    if (input.schoolId !== undefined) changes.schoolId = input.schoolId as string;
    if (input.startTime !== undefined) changes.startTime = parseTime('startTime', input.startTime);
    if (input.endTime !== undefined) changes.endTime = parseTime('endTime', input.endTime);
    // Empty days (e.g. a blank cell of the import template) keep the default: Monday to Friday.
    if (input.days !== undefined && input.days !== null && !(typeof input.days === 'string' && !input.days.trim())) {
        changes.days = parseDays(input.days);
    }

    const type = parseType(input.type);
    if (type === 'PERMANENT') {
        if (!isBlank(input.startDate) || !isBlank(input.endDate)) {
            throw new HttpError(400, 'Un horario PERMANENT no lleva startDate ni endDate');
        }
        changes.startDate = null;
        changes.endDate = null;
        return changes;
    }
    if (type === 'TEMPORARY' && input.startDate !== undefined && isBlank(input.startDate)) {
        throw new HttpError(400, 'Un horario TEMPORARY necesita startDate');
    }

    if (input.startDate !== undefined) {
        if (isBlank(input.startDate)) {
            changes.startDate = null;
            changes.endDate = null;
        } else {
            changes.startDate = parseDate('startDate', input.startDate);
            changes.endDate = isBlank(input.endDate) ? changes.startDate : parseDate('endDate', input.endDate);
        }
    } else if (!isBlank(input.endDate)) {
        changes.endDate = parseDate('endDate', input.endDate);
    }

    return changes;
}

const datesIn = (changes: ScheduleChanges) => changes.startDate !== undefined || changes.endDate !== undefined;

// Create input: level, startTime and endTime are required; days default to Monday-Friday and, without startDate,
// the schedule is permanent. When currentUser is given the school is resolved from it (APP_ADMIN: always its own
// school; SUPERADMIN: the schoolId sent); otherwise schoolId is required.
function parseCreateInput(input: ScheduleInput, currentUser?: UserInstance): ScheduleChanges {
    for (const field of ['level', 'startTime', 'endTime'] as const) {
        if (isBlank(input[field])) throw new HttpError(400, `${field} es obligatorio`);
    }
    const schoolId = currentUser ? resolveSchoolId(currentUser, input.schoolId) : String(input.schoolId ?? '').trim();
    if (!schoolId) throw new HttpError(400, 'schoolId es obligatorio');
    if (!isUuid(schoolId)) throw new HttpError(400, 'schoolId inválido');

    const changes = { days: DEFAULT_DAYS, startDate: null, endDate: null, ...parseInput(input), schoolId };
    validateShape(changes as ScheduleShape, true, parseType(input.type));
    return changes;
}

// Sets to INACTIVE (status 0) the active temporary schedules whose endDate has passed (Lima day); their classroom
// links are kept. Limited to some schools when schoolIds is given. Called before reading schedules (so the
// lists are right even without a background job) and periodically from server.ts. Returns how many expired.
export async function expireTemporary(schoolIds?: string | string[], transaction?: Transaction): Promise<number> {
    const where: WhereOptions<ScheduleAttributes> = { status: 1, endDate: { [Op.lt]: todayInLima() } };
    if (schoolIds !== undefined) {
        const ids = [...new Set(Array.isArray(schoolIds) ? schoolIds : [schoolIds])].filter(Boolean);
        if (!ids.length) return 0;
        where.schoolId = ids;
    }

    const [count] = await Schedule.update({ status: 0 }, { where, transaction });
    return count;
}

// Classrooms linked to the schedule, as an extra attribute of the query.
const CLASSROOM_COUNT = literal('(SELECT COUNT(*)::int FROM "ClassroomSchedule" cs WHERE cs."scheduleId" = "Schedule"."id")');

const DAY_SHORT = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
const dmy = (day: string) => day.split('-').reverse().join('/');

// "Primaria 08:00 - 13:00", plus the days when they aren't Monday-Friday ("(Lun, Mié, Vie)") and the dates of a
// temporary schedule ("del 01/12/2026 al 05/12/2026").
function scheduleName(schedule: ScheduleAttributes): string {
    const days = [...(schedule.days ?? DEFAULT_DAYS)].sort((a, b) => a - b);
    let name = `${LEVEL_LABELS[schedule.level] ?? schedule.level} ${schedule.startTime.slice(0, 5)} - ${schedule.endTime.slice(0, 5)}`;
    if (days.join() !== DEFAULT_DAYS.join()) name += ` (${days.map((day) => DAY_SHORT[day - 1]).join(', ')})`;
    if (schedule.startDate && schedule.endDate) {
        name += schedule.startDate === schedule.endDate
            ? ` el ${dmy(schedule.startDate)}`
            : ` del ${dmy(schedule.startDate)} al ${dmy(schedule.endDate)}`;
    }
    return name;
}

// Active schedules of one school, only id and name, by level and start time (for selects).
// A SUPERADMIN must send schoolId; any other role gets its own school.
export async function listSimple(schoolIdParam: unknown, currentUser?: UserInstance): Promise<ScheduleSimpleItem[]> {
    const schoolId = resolveSchoolId(currentUser, schoolIdParam);
    await expireTemporary(schoolId);
    const schedules = await Schedule.findAll({
        where: { schoolId, status: 1 },
        order: [['level', 'ASC'], ['startTime', 'ASC'], ['id', 'ASC']],
    });
    return schedules.map((schedule) => ({ id: schedule.id, name: scheduleName(schedule) }));
}

// Schedules of one school, by level and start time, paginated (?page=&pageSize=).
// A SUPERADMIN must send schoolId; any other role gets its own school (schoolId is ignored).
// Optional filters: level; startTime (schedules starting at or after that hour); endTime (ending at or before it);
// day (one or several, comma-separated: schedules that apply on any of them); type PERMANENT | TEMPORARY;
// status ACTIVE | IN_PROGRESS | INACTIVE | ALL. Without status: the active ones (ACTIVE and IN_PROGRESS).
export async function list(filters: ScheduleListFilters = {}, currentUser?: UserInstance): Promise<Paginated<ScheduleListItem>> {
    const schoolId = resolveSchoolId(currentUser, filters.schoolId);
    const { page, pageSize, limit, offset } = parsePagination(filters);
    const where: WhereOptions<ScheduleAttributes> = { schoolId };

    if (!isBlank(filters.level)) where.level = parseLevel(filters.level);
    if (!isBlank(filters.startTime)) where.startTime = { [Op.gte]: parseTime('startTime', filters.startTime) };
    if (!isBlank(filters.endTime)) where.endTime = { [Op.lte]: parseTime('endTime', filters.endTime) };
    if (!isBlank(filters.day)) where.days = { [Op.overlap]: parseDays(filters.day) };

    const type = parseType(filters.type);
    if (type === 'PERMANENT') where.startDate = { [Op.is]: null };
    else if (type === 'TEMPORARY') where.startDate = { [Op.not]: null };

    const status = isBlank(filters.status) ? '' : String(filters.status).trim().toUpperCase();
    if (!['', 'ACTIVE', 'IN_PROGRESS', 'INACTIVE', 'ALL'].includes(status)) {
        throw new HttpError(400, 'status debe ser ACTIVE, IN_PROGRESS, INACTIVE o ALL');
    }
    if (status === 'INACTIVE') where.status = 0;
    else if (status !== 'ALL') where.status = 1;

    await expireTemporary(schoolId);
    const query: FindOptions<ScheduleAttributes> = {
        where,
        attributes: { include: [[CLASSROOM_COUNT, 'classroomCount']] },
        order: [['level', 'ASC'], ['startTime', 'ASC'], ['id', 'ASC']],
    };
    const context = await statusContext(schoolId);
    const toListItem = (schedule: ScheduleInstance): ScheduleListItem => ({
        ...toItem(schedule, context),
        classroomCount: Number(schedule.get('classroomCount') ?? 0),
    });

    // ACTIVE vs IN_PROGRESS depends on the current time, not on a column: filter in memory, then cut the page
    // (a school has only a few schedules).
    if (status === 'ACTIVE' || status === 'IN_PROGRESS') {
        const items = (await Schedule.findAll(query)).map(toListItem).filter((item) => item.status === status);
        return toPaginated(items.slice(offset, offset + limit), items.length, page, pageSize);
    }

    const { rows, count } = await Schedule.findAndCountAll({ ...query, limit, offset });
    return toPaginated(rows.map(toListItem), count, page, pageSize);
}

// Classroom links are chosen explicitly (classroom create / update, see classroomService) and survive the schedule
// being deactivated, deleted (soft) or expired. This only drops the links whose levels stopped matching: a schedule
// whose level is neither the classroom's nor ALL. Runs for one school (or several) and is idempotent, so it's
// called after a level change of a schedule or a classroom.
export async function pruneClassroomLinks(schoolIds: string | string[], transaction?: Transaction): Promise<void> {
    const ids = [...new Set(Array.isArray(schoolIds) ? schoolIds : [schoolIds])].filter(Boolean);
    if (!ids.length) return;

    await sequelize.query(
        `DELETE FROM "ClassroomSchedule" cs
          USING "Classroom" c, "Schedule" s
          WHERE cs."schoolId" IN (:schoolIds) AND c."id" = cs."classroomId" AND s."id" = cs."scheduleId"
            AND s."level" <> :all AND s."level" <> c."level"::text`,
        { replacements: { schoolIds: ids, all: ALL_LEVELS }, transaction },
    );
}

// Creates the schedule (without classrooms: they are linked from the classroom, see classroomService).
export async function create(input: ScheduleInput, currentUser?: UserInstance, transaction?: Transaction): Promise<ScheduleItem> {
    const changes = parseCreateInput(input, currentUser);
    const schedule = await Schedule.create(changes, { transaction }).catch(handleWriteError);
    return toItem(schedule, await statusContext(schedule.schoolId, transaction));
}

// Creates the schedules (without classrooms: they are linked from the classroom, see classroomService), all or
// none: every row is checked first and, if any is wrong, a 400 lists the errors of each row ({ row, message }).
// With currentUser (API calls) an APP_ADMIN can only create schedules for its own school; without it (school
// creation) each item must carry its schoolId.
export async function bulkCreate(inputs: unknown, transaction?: Transaction, currentUser?: UserInstance): Promise<ScheduleItem[]> {
    if (!Array.isArray(inputs)) {
        throw new HttpError(400, 'El cuerpo debe ser un arreglo');
    }
    const rows = inputs.map((input, index) => {
        if (input === null || typeof input !== 'object' || Array.isArray(input)) {
            throw new HttpError(400, 'Cada horario debe ser un objeto');
        }
        const row = Number((input as { row?: unknown }).row);
        return { row: Number.isInteger(row) && row > 0 ? row : index + 2, data: input as ScheduleInput };
    });
    const changes = await parseRows(rows, (input) => parseCreateInput(input, currentUser));
    return insertSchedules(changes, transaction);
}

async function insertSchedules(changes: ScheduleChanges[], transaction?: Transaction): Promise<ScheduleItem[]> {
    const schedules = await Schedule.bulkCreate(changes, { transaction }).catch(handleWriteError);
    const schoolIds = [...new Set(schedules.map((schedule) => schedule.schoolId))];
    const contexts = new Map(await Promise.all(
        schoolIds.map(async (schoolId) => [schoolId, await statusContext(schoolId, transaction)] as const),
    ));
    return schedules.map((schedule) => toItem(schedule, contexts.get(schedule.schoolId)));
}

// POST /api/schedules/bulk. Body: an array of schedules, or { schoolId?, dryRun?, rows: [...] } with the rows of the
// import template (plantilla-horarios.xlsx) mapped to level, startTime, endTime, days, startDate, endDate:
//   Nivel "Inicial" / "Primaria" / "Secundaria" / "Todos"; Entrada / Salida "07:45"; Días "Lunes a viernes",
//   "Lu, Mi, Vi", "Sábado", "Todos" (empty: Monday to Friday); Desde / Hasta "15/12/2026" (empty: permanent;
//   Hasta empty: one day). A schoolId at the top applies to every row (SUPERADMIN). With dryRun only validates.
export async function bulkImport(body: unknown, query: { dryRun?: unknown }, currentUser?: UserInstance) {
    if (!currentUser) throw new HttpError(401, 'No autenticado');
    const { schoolId, dryRun, rows } = parseBulkBody<ScheduleInput>(body, query);
    const changes = await parseRows(rows, (input) =>
        parseCreateInput({ ...input, schoolId: input.schoolId ?? schoolId }, currentUser), SCHEDULE_COLUMNS);
    if (dryRun) return { dryRun: true, valid: changes.length, created: 0, items: [] as ScheduleItem[] };
    const items = await sequelize.transaction((transaction) => insertSchedules(changes, transaction));
    return { dryRun: false, valid: changes.length, created: items.length, items };
}

// Loads a schedule the session user can manage: APP_ADMIN only those of its school (others answer 404).
async function findManageable(id: string, currentUser?: UserInstance): Promise<ScheduleInstance> {
    if (!currentUser) throw new HttpError(401, 'No autenticado');
    const schedule = isUuid(id) ? await Schedule.findByPk(id) : null;
    if (!schedule) throw new HttpError(404, 'Horario no encontrado');
    if (!isSuperadmin(currentUser) && schedule.schoolId !== currentUser.schoolId) throw new HttpError(404, 'Horario no encontrado');
    return schedule;
}

// One schedule (any status) with the classrooms linked to it, by name. APP_ADMIN / DOOR_STAFF only see the
// schedules of their school (others answer 404).
export async function get(id: string, currentUser?: UserInstance): Promise<ScheduleDetail> {
    let schedule = await findManageable(id, currentUser);
    if (await expireTemporary(schedule.schoolId)) schedule = await schedule.reload();

    const [classrooms, context] = await Promise.all([
        Classroom.findAll({
            attributes: ['id', 'name', 'level', 'grade', 'section', 'status'],
            include: [{ model: Schedule, as: 'schedules', attributes: [], where: { id: schedule.id }, through: { attributes: [] } }],
            order: [['name', 'ASC'], ['id', 'ASC']],
        }),
        statusContext(schedule.schoolId),
    ]);
    return {
        ...toItem(schedule, context),
        classroomCount: classrooms.length,
        classrooms: classrooms.map((classroom) => ({
            id: classroom.id,
            name: classroom.name,
            level: classroom.level,
            grade: classroom.grade,
            section: classroom.section,
            status: classroom.status,
            statusLabel: CLASSROOM_STATUS_LABELS[classroom.status] ?? '',
        })),
    };
}

// The changes of an update merged over the current row, validated as a whole.
function parseUpdate(schedule: ScheduleInstance, input: Partial<ScheduleInput>): ScheduleChanges {
    const changes = parseInput({ ...input, schoolId: undefined });
    validateShape({
        startTime: changes.startTime ?? schedule.startTime,
        endTime: changes.endTime ?? schedule.endTime,
        days: changes.days ?? schedule.days,
        startDate: changes.startDate !== undefined ? changes.startDate : schedule.startDate,
        endDate: changes.endDate !== undefined ? changes.endDate : schedule.endDate,
    }, datesIn(changes), parseType(input.type));
    return changes;
}

// Partial update of level, startTime, endTime, days and the dates (startDate null makes it permanent); the school
// and the status can't change here (status: PATCH /:id/status). The result is validated as a whole and the
// classroom links that stop being valid (level change) are removed. Refused (409) while the schedule is IN_PROGRESS.
export async function update(id: string, input: ScheduleUpdateInput, currentUser?: UserInstance): Promise<ScheduleItem> {
    const schedule = await findManageable(id, currentUser);
    await assertNotInProgress(schedule);
    const changes = parseUpdate(schedule, input);

    const levelChanged = changes.level !== undefined && changes.level !== schedule.level;
    await sequelize.transaction(async (t) => {
        await schedule.update(changes, { transaction: t });
        if (levelChanged) await pruneClassroomLinks(schedule.schoolId, t);
    }).catch(handleWriteError);
    return toItem(schedule, await statusContext(schedule.schoolId));
}

// Changes only the status (ACTIVE | INACTIVE); the classroom links are kept. A temporary schedule whose endDate
// has passed can't be activated (its dates must be updated first), and one IN_PROGRESS can't be deactivated.
export async function changeStatus(id: string, statusParam: unknown, currentUser?: UserInstance): Promise<ScheduleItem> {
    const schedule = await findManageable(id, currentUser);
    const status = parseStatus(statusParam);
    if (status === 1 && schedule.endDate && schedule.endDate < todayInLima()) {
        throw new HttpError(409, 'El horario temporal ya venció: actualiza sus fechas antes de activarlo');
    }
    if (schedule.status !== status) {
        await assertNotInProgress(schedule);
        await schedule.update({ status }).catch(handleWriteError);
    }
    return toItem(schedule, await statusContext(schedule.schoolId));
}

// Soft delete (status 0), like the rest of the schedule flows; its classroom links are kept.
// Refused (409) while the schedule is IN_PROGRESS.
export async function remove(id: string, currentUser?: UserInstance): Promise<void> {
    const schedule = await findManageable(id, currentUser);
    if (schedule.status !== 1) throw new HttpError(404, 'Horario no encontrado');
    await assertNotInProgress(schedule);

    await schedule.update({ status: 0 }).catch(handleWriteError);
}

// Replaces the active schedules of a school with `inputs` (the full list, as sent by PUT /api/schools/:id):
// items with the `id` of an active schedule of the school are updated, items without `id` are created,
// and active schedules left out of the list are soft-deleted (status 0). days / startDate / endDate are optional:
// on a new item they default to Monday-Friday and permanent; on an existing one, omitted means unchanged.
// A schedule IN_PROGRESS can be sent unchanged, but changing it or leaving it out is refused (409).
export async function syncBySchool(schoolId: string, inputs: unknown, transaction?: Transaction): Promise<void> {
    if (!Array.isArray(inputs)) throw new HttpError(400, 'schedules debe ser un arreglo');

    const [current, context] = await Promise.all([
        Schedule.findAll({ where: { schoolId, status: 1 }, transaction }),
        statusContext(schoolId, transaction),
    ]);
    const assertEditable = (schedule: ScheduleInstance) => {
        if (isInProgress(schedule, context)) {
            throw new HttpError(409, `El horario ${schedule.id} está en proceso de recojo hasta las ${pickupEnd(schedule, context)}; no se puede modificar ni eliminar`);
        }
    };
    const currentById = new Map(current.map((schedule) => [schedule.id, schedule]));
    const keptIds = new Set<string>();
    const toCreate: ScheduleChanges[] = [];
    const toUpdate: [ScheduleInstance, ScheduleChanges][] = [];

    for (const input of inputs) {
        if (input === null || typeof input !== 'object' || Array.isArray(input)) {
            throw new HttpError(400, 'Cada horario debe ser un objeto');
        }
        const { id, ...fields } = input as SchoolScheduleInput;
        for (const field of ['level', 'startTime', 'endTime'] as const) {
            if (isBlank(fields[field])) throw new HttpError(400, `${field} es obligatorio en cada horario`);
        }
        const scheduleFields = {
            level: fields.level,
            startTime: fields.startTime,
            endTime: fields.endTime,
            days: fields.days,
            type: fields.type,
            startDate: fields.startDate,
            endDate: fields.endDate,
        };

        if (isBlank(id)) {
            toCreate.push(parseCreateInput({ ...scheduleFields, schoolId }));
            continue;
        }
        const schedule = currentById.get(String(id));
        if (!schedule) throw new HttpError(400, `El horario ${String(id)} no pertenece a este colegio o está inactivo`);
        if (keptIds.has(schedule.id)) throw new HttpError(400, `El horario ${schedule.id} está repetido`);
        keptIds.add(schedule.id);
        const changes = parseUpdate(schedule, scheduleFields);
        if (!changesSomething(schedule, changes)) continue;
        assertEditable(schedule);
        toUpdate.push([schedule, changes]);
    }

    const removed = current.filter((schedule) => !keptIds.has(schedule.id));
    removed.forEach(assertEditable);

    try {
        const removedIds = removed.map((schedule) => schedule.id);
        if (removedIds.length) await Schedule.update({ status: 0 }, { where: { id: removedIds }, transaction });
        for (const [schedule, changes] of toUpdate) await schedule.update(changes, { transaction });
        if (toCreate.length) await Schedule.bulkCreate(toCreate, { transaction });
        await pruneClassroomLinks(schoolId, transaction);
    } catch (err) {
        handleWriteError(err);
    }
}

// Whether applying `changes` would change any value of the schedule.
function changesSomething(schedule: ScheduleInstance, changes: ScheduleChanges): boolean {
    return Object.entries(changes).some(([key, value]) => {
        const current = schedule.get(key as keyof ScheduleAttributes);
        return Array.isArray(value) ? String(value) !== String(current) : value !== current;
    });
}

// Soft delete of every active schedule of a school (status 0), used when the school is deactivated.
// Their classroom links are kept.
export async function removeBySchool(schoolId: string, transaction?: Transaction): Promise<number> {
    const [count] = await Schedule.update({ status: 0 }, { where: { schoolId, status: 1 }, transaction });
    return count;
}
