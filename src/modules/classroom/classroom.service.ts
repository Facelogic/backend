import { ForeignKeyConstraintError, literal, Op, UniqueConstraintError, type Includeable, type Transaction, type WhereOptions } from "sequelize";
import { ClassroomStatus } from "../../constants/classroom-status.ts";
import { ALL_LEVELS, type Level } from "../../db/models/enums.ts";
import { Classroom, ClassroomSchedule, Schedule, sequelize, Staff, Student, User } from "../../db/models/index.ts";
import { expireTemporary, pruneClassroomLinks, statusContext, toItem as toScheduleItem } from "../schedule/schedule.service.ts";
import { LEVEL_LABELS } from "../../helper/export.helper.ts";
import { parseLevel } from "../../helper/level.helper.ts";
import { isSuperadmin, resolveSchoolId } from "../../helper/school-scope.helper.ts";
import {
    CLASSROOM_STATUS_LABELS,
    type ClassroomDetail,
    type ClassroomInput,
    type ClassroomListFilters,
    type ClassroomListItem,
    type ClassroomSimpleItem,
} from "../../interfaces/classroom.interface.ts";
import type { ClassroomAttributes, ClassroomInstance } from "../../interfaces/models/classroom.interface.ts";
import type { UserInstance } from "../../interfaces/models/user.interface.ts";
import HttpError from "../../utils/http-error.ts";
import { parsePagination, toPaginated, type Paginated } from "../../utils/pagination.util.ts";
import { parseInteger } from "../../utils/parse.util.ts";
import { containsPattern, isUuid } from "../../utils/text.util.ts";

type ClassroomChanges = Partial<Pick<ClassroomAttributes, 'name' | 'level' | 'grade' | 'section' | 'staffId' | 'capacity' | 'status'>>;

const MAX_CAPACITY = 1000;
const STATUS_VALUES = Object.values(ClassroomStatus) as number[];

const isBlank = (value: unknown) => value === undefined || value === null || String(value).trim() === '';

// Text columns (all required): max length = column size.
const TEXT_FIELDS = { name: 60, grade: 20, section: 10 } as const;

// Active students of the classroom (the ones that use its capacity), as an extra attribute of the query.
const STUDENT_COUNT = literal('(SELECT COUNT(*)::int FROM "Student" s WHERE s."classroomId" = "Classroom"."id" AND s."active")');

// Schedules linked to the classroom (any status: links are kept when a schedule is deactivated).
const SCHEDULE_COUNT = literal('(SELECT COUNT(*)::int FROM "ClassroomSchedule" cs WHERE cs."classroomId" = "Classroom"."id")');

// Tutor (staff member) with the name of its user. With a tutor name filter both joins become required.
function tutorInclude(tutorName?: string): Includeable {
    return {
        model: Staff,
        as: 'staff',
        attributes: ['id'],
        required: Boolean(tutorName),
        include: [{
            model: User,
            as: 'user',
            attributes: ['name'],
            required: Boolean(tutorName),
            ...(tutorName && { where: { name: { [Op.iLike]: containsPattern(tutorName) } } }),
        }],
    };
}

// Enabled classrooms of one school (the ones a student can be assigned to), only id and name, by name.
// A SUPERADMIN must send schoolId; any other role gets its own school.
export async function listSimple(schoolIdParam: unknown, currentUser?: UserInstance): Promise<ClassroomSimpleItem[]> {
    const schoolId = resolveSchoolId(currentUser, schoolIdParam);
    return Classroom.findAll({
        where: { schoolId, status: ClassroomStatus.ENABLED },
        attributes: ['id', 'name'],
        order: [['name', 'ASC'], ['id', 'ASC']],
        raw: true,
    });
}

// ---- Parsing

function parseStatus(value: unknown): ClassroomStatus {
    const status = isBlank(value) ? NaN : Number(value);
    if (!STATUS_VALUES.includes(status)) {
        throw new HttpError(400, `status debe ser uno de ${STATUS_VALUES.join(', ')} (0 = inhabilitado, 1 = habilitado)`);
    }
    return status as ClassroomStatus;
}

// Validates the fields present in the body. With partial = false (create) the required ones must be there.
function parseInput(input: ClassroomInput, partial: boolean): ClassroomChanges {
    const changes: ClassroomChanges = {};

    for (const [field, max] of Object.entries(TEXT_FIELDS) as [keyof typeof TEXT_FIELDS, number][]) {
        if (input[field] === undefined && partial) continue;
        const value = String(input[field] ?? '').trim();
        if (!value) throw new HttpError(400, `${field} es obligatorio`);
        if (value.length > max) throw new HttpError(400, `${field} debe tener como máximo ${max} caracteres`);
        changes[field] = value;
    }

    if (input.level !== undefined || !partial) changes.level = parseLevel(input.level);

    if (input.staffId !== undefined) {
        const staffId = String(input.staffId ?? '').trim();
        if (staffId && !isUuid(staffId)) throw new HttpError(400, 'staffId inválido');
        changes.staffId = staffId || null;
    }

    if (input.capacity !== undefined) {
        changes.capacity = isBlank(input.capacity) ? null : parseInteger('capacity', input.capacity, 1, MAX_CAPACITY);
    }

    if (input.status !== undefined) changes.status = parseStatus(input.status);

    return changes;
}

// scheduleIds: an array (or comma-separated text) of schedule ids, without repeats. null or '' / [] = none.
// undefined when not sent.
function parseScheduleIds(value: unknown): string[] | undefined {
    if (value === undefined) return undefined;
    const items = Array.isArray(value) ? value : String(value ?? '').split(',');
    const ids = new Set<string>();
    for (const item of items) {
        const id = String(item ?? '').trim();
        if (!id) continue;
        if (!isUuid(id)) throw new HttpError(400, `scheduleIds contiene un id inválido: ${id}`);
        ids.add(id);
    }
    return [...ids];
}

// Every schedule must be of the classroom's school and of its level (or ALL levels). A new link needs an active
// schedule; a schedule already linked to the classroom (classroomId, on update) can be kept even if inactive.
async function checkSchedules(scheduleIds: string[], schoolId: string, level: Level, classroomId?: string): Promise<void> {
    if (!scheduleIds.length) return;
    await expireTemporary(schoolId);
    const [schedules, linked] = await Promise.all([
        Schedule.findAll({ where: { id: scheduleIds, schoolId }, attributes: ['id', 'level', 'status'] }),
        classroomId ? ClassroomSchedule.findAll({ where: { classroomId }, attributes: ['scheduleId'] }) : [],
    ]);
    const found = new Set(schedules.map((schedule) => schedule.id));
    const missing = scheduleIds.filter((id) => !found.has(id));
    if (missing.length) throw new HttpError(404, `Horario no encontrado en el colegio: ${missing.join(', ')}`);
    const linkedIds = new Set(linked.map((link) => link.scheduleId));
    const inactive = schedules.filter((schedule) => schedule.status !== 1 && !linkedIds.has(schedule.id));
    if (inactive.length) {
        throw new HttpError(400, `No se puede relacionar un horario inactivo: ${inactive.map((schedule) => schedule.id).join(', ')}`);
    }
    const otherLevel = schedules.filter((schedule) => schedule.level !== ALL_LEVELS && schedule.level !== level);
    if (otherLevel.length) {
        throw new HttpError(400, `Los horarios deben ser del nivel del aula (${level}) o de todos los niveles: ${otherLevel.map((schedule) => schedule.id).join(', ')}`);
    }
}

// Replaces the schedules linked to the classroom with scheduleIds (already checked).
async function setSchedules(classroomId: string, schoolId: string, scheduleIds: string[], transaction: Transaction): Promise<void> {
    await ClassroomSchedule.destroy({ where: { classroomId }, transaction });
    if (!scheduleIds.length) return;
    await ClassroomSchedule.bulkCreate(
        scheduleIds.map((scheduleId) => ({ classroomId, scheduleId, schoolId })),
        { transaction },
    );
}

// The tutor must be an active staff member whose user belongs to the classroom's school.
async function checkTutor(staffId: string, schoolId: string): Promise<void> {
    const staff = await Staff.findByPk(staffId, {
        attributes: ['id', 'active'],
        include: [{ model: User, as: 'user', attributes: ['schoolId'], required: true }],
    });
    if (!staff || !staff.active || staff.user?.schoolId !== schoolId) throw new HttpError(404, 'Tutor no encontrado en el colegio');
}

// Unique index on (schoolId, level, lower(trim(grade)), lower(trim(section))): one classroom per level, grade and section.
const LEVEL_GRADE_SECTION_KEY = 'Classroom_schoolId_level_grade_section_key';

// `classroom`: level, grade and section of the classroom being saved, for the duplicate message.
function handleWriteError(err: unknown, classroom?: Pick<ClassroomAttributes, 'level' | 'grade' | 'section'>): never {
    if (err instanceof HttpError) throw err;
    if (err instanceof UniqueConstraintError) {
        const constraint = (err.parent as { constraint?: string } | undefined)?.constraint;
        if (constraint === LEVEL_GRADE_SECTION_KEY) {
            throw new HttpError(409, classroom
                ? `Ya existe el aula ${classroom.grade} ${classroom.section} de ${LEVEL_LABELS[classroom.level] ?? classroom.level}`
                : 'Ya existe un aula con ese nivel, grado y sección en el colegio');
        }
        throw new HttpError(409, 'Ya existe un aula con ese nombre en el colegio');
    }
    if (err instanceof ForeignKeyConstraintError) throw new HttpError(400, 'Colegio o tutor no encontrado');
    throw new HttpError(500, (err as Error).message);
}

// ---- Mapping

function toListItem(classroom: ClassroomInstance): ClassroomListItem {
    return {
        id: classroom.id,
        name: classroom.name,
        level: classroom.level,
        grade: classroom.grade,
        section: classroom.section,
        staffId: classroom.staffId,
        tutor: classroom.staff?.user?.name ?? null,
        students: Number(classroom.get('students') ?? 0),
        scheduleCount: Number(classroom.get('scheduleCount') ?? 0),
        capacity: classroom.capacity,
        status: classroom.status,
        statusLabel: CLASSROOM_STATUS_LABELS[classroom.status] ?? '',
    };
}

// Loads a classroom the session user can manage (APP_ADMIN: only its school; others answer 404).
// withDetail also loads the tutor and the number of students and schedules.
async function findManageable(id: string, currentUser?: UserInstance, withDetail = false): Promise<ClassroomInstance> {
    if (!currentUser) throw new HttpError(401, 'No autenticado');
    const options = withDetail ? { attributes: { include: [[STUDENT_COUNT, 'students'], [SCHEDULE_COUNT, 'scheduleCount']] }, include: [tutorInclude()] } : {};
    const classroom = isUuid(id) ? await Classroom.findByPk(id, options as object) : null;
    if (!classroom) throw new HttpError(404, 'Aula no encontrada');
    if (!isSuperadmin(currentUser) && classroom.schoolId !== currentUser.schoolId) throw new HttpError(404, 'Aula no encontrada');
    return classroom;
}

// ---- CRUD

// The classroom with its tutor, counts and linked schedules (by start time).
export async function get(id: string, currentUser?: UserInstance): Promise<ClassroomDetail> {
    const classroom = await findManageable(id, currentUser, true);
    await expireTemporary(classroom.schoolId);
    const [schedules, context] = await Promise.all([
        Schedule.findAll({
            include: [{ model: Classroom, as: 'classrooms', attributes: [], where: { id: classroom.id }, through: { attributes: [] } }],
            order: [['startTime', 'ASC'], ['id', 'ASC']],
        }),
        statusContext(classroom.schoolId),
    ]);
    return {
        ...toListItem(classroom),
        schedules: schedules.map((schedule) => toScheduleItem(schedule, context)),
        schoolId: classroom.schoolId,
        createdAt: classroom.createdAt.toISOString(),
        updatedAt: classroom.updatedAt.toISOString(),
    };
}

// Required: name (unique within the school), level (enum or INICIAL/PRIMARIA/SECUNDARIA), grade and section (level +
// grade + section are unique within the school, ignoring case and outer spaces).
// Optional: staffId (tutor: active staff of the same school), capacity (max students, 1..1000) and status
// (1 = ENABLED by default, 0 = DISABLED) and scheduleIds (active schedules of the school with the same level or ALL).
// APP_ADMIN uses its own school; a SUPERADMIN must send schoolId.
export async function create(input: ClassroomInput, currentUser?: UserInstance): Promise<string> {
    const schoolId = resolveSchoolId(currentUser, input.schoolId);
    const data = parseInput(input, false);
    if (data.staffId) await checkTutor(data.staffId, schoolId);
    const scheduleIds = parseScheduleIds(input.scheduleIds) ?? [];
    await checkSchedules(scheduleIds, schoolId, data.level!);

    try {
        return await sequelize.transaction(async (transaction) => {
            const classroom = await Classroom.create({
                schoolId,
                name: data.name!,
                level: data.level!,
                grade: data.grade!,
                section: data.section!,
                staffId: data.staffId ?? null,
                capacity: data.capacity ?? null,
                status: data.status ?? ClassroomStatus.ENABLED,
            }, { transaction });
            await setSchedules(classroom.id, schoolId, scheduleIds, transaction);
            return classroom.id;
        });
    } catch (err) {
        handleWriteError(err, { level: data.level!, grade: data.grade!, section: data.section! });
    }
}

// Partial update: only the fields sent change (staffId / capacity null or '' clear them). The school can't be
// changed. The capacity can't be lower than the students already linked to the classroom.
// scheduleIds (when sent) replaces the linked schedules ([] or null unlinks all). Changing the level changes its
// students' level and, unless scheduleIds is sent too, unlinks the schedules of the old level (ALL ones stay).
export async function update(id: string, input: ClassroomInput, currentUser?: UserInstance): Promise<void> {
    const classroom = await findManageable(id, currentUser);
    const changes = parseInput(input, true);

    if (changes.staffId) await checkTutor(changes.staffId, classroom.schoolId);
    const scheduleIds = parseScheduleIds(input.scheduleIds);
    if (scheduleIds) await checkSchedules(scheduleIds, classroom.schoolId, changes.level ?? classroom.level, classroom.id);
    if (changes.capacity) {
        const students = await Student.count({ where: { classroomId: classroom.id, active: true } });
        if (changes.capacity < students) {
            throw new HttpError(409, `La capacidad no puede ser menor que los ${students} alumno(s) activo(s) del aula`);
        }
    }
    if (!Object.keys(changes).length && !scheduleIds) return;

    const levelChanged = changes.level !== undefined && changes.level !== classroom.level;
    try {
        await sequelize.transaction(async (transaction) => {
            if (Object.keys(changes).length) await classroom.update(changes, { transaction });
            if (scheduleIds) await setSchedules(classroom.id, classroom.schoolId, scheduleIds, transaction);
            if (levelChanged) {
                if (!scheduleIds) await pruneClassroomLinks(classroom.schoolId, transaction);
                // A student's level is its classroom's.
                await Student.update({ level: changes.level! }, { where: { classroomId: classroom.id }, transaction });
            }
        });
    } catch (err) {
        handleWriteError(err, classroom);
    }
}

// Hard delete. Refused while the classroom has active students (they must be moved or unlinked first). Deleted
// (inactive) students lose their classroom ("Student"."classroomId" = null, in the same transaction): the foreign
// key is ON DELETE RESTRICT and their history (arrivals, pickups) points to the student, not to the classroom.
export async function remove(id: string, currentUser?: UserInstance): Promise<void> {
    const classroom = await findManageable(id, currentUser);
    const students = await Student.count({ where: { classroomId: classroom.id, active: true } });
    if (students) throw new HttpError(409, `No se puede eliminar: el aula tiene ${students} alumno(s) activo(s)`);

    try {
        await sequelize.transaction(async (transaction) => {
            await Student.update({ classroomId: null }, { where: { classroomId: classroom.id, active: false }, transaction });
            await classroom.destroy({ transaction });
        });
    } catch (err) {
        if (err instanceof ForeignKeyConstraintError) throw new HttpError(409, 'No se puede eliminar: el aula tiene alumnos');
        throw new HttpError(500, (err as Error).message);
    }
}

// ---- List

// Classrooms of the session user's school (SUPERADMIN: ?schoolId=), by name, paginated, with the tutor's name and
// the number of students and of linked schedules. Optional filters: name (part of the name), tutor (part of the tutor's name), staffId
// (exact tutor), level (enum or INICIAL/PRIMARIA/SECUNDARIA) and status (0 | 1). Text filters ignore case.
export async function list(filters: ClassroomListFilters = {}, currentUser?: UserInstance): Promise<Paginated<ClassroomListItem>> {
    const schoolId = resolveSchoolId(currentUser, filters.schoolId);
    const { page, pageSize, limit, offset } = parsePagination(filters);

    const where: WhereOptions<ClassroomAttributes> = { schoolId };
    const name = String(filters.name ?? '').trim().replace(/\s+/g, ' ');
    if (name) where.name = { [Op.iLike]: containsPattern(name) };
    if (!isBlank(filters.level)) where.level = parseLevel(filters.level);
    if (!isBlank(filters.status)) where.status = parseStatus(filters.status);
    if (!isBlank(filters.staffId)) {
        const staffId = String(filters.staffId).trim();
        if (!isUuid(staffId)) throw new HttpError(400, 'staffId inválido');
        where.staffId = staffId;
    }
    const tutor = String(filters.tutor ?? '').trim().replace(/\s+/g, ' ');

    const { rows, count } = await Classroom.findAndCountAll({
        where,
        attributes: { include: [[STUDENT_COUNT, 'students'], [SCHEDULE_COUNT, 'scheduleCount']] },
        include: [tutorInclude(tutor || undefined)],
        order: [['name', 'ASC'], ['id', 'ASC']],
        distinct: true,
        limit,
        offset,
    });
    return toPaginated(rows.map(toListItem), count, page, pageSize);
}
