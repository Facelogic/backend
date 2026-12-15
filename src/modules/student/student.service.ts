import crypto from "node:crypto";
import { col, fn, ForeignKeyConstraintError, Op, UniqueConstraintError, where as sqlWhere, type WhereOptions } from "sequelize";
import { ClassroomStatus } from "../../constants/classroom-status.ts";
import { Classroom, DocumentType, School, sequelize, Student } from "../../db/models/index.ts";
import { bulkError, collectRows, normalizeKey, STUDENT_COLUMNS, parseBulkBody, parseSheetDate, parseYesNo } from "../../helper/bulk-import.helper.ts";
import { dateOrEmpty, LEVEL_LABELS, textOrEmpty, yesNo, type ExportRow } from "../../helper/export.helper.ts";
import type { StudentAttributes, StudentCreationAttributes, StudentInstance } from "../../interfaces/models/student.interface.ts";
import type { UserInstance } from "../../interfaces/models/user.interface.ts";
import type {
    StudentBulkResult,
    StudentBulkRow,
    StudentDetail,
    StudentInput,
    StudentListFilters,
    StudentListItem,
} from "../../interfaces/student.interface.ts";
import { formattedDate, limaIsoDate } from "../../utils/date.util.ts";
import HttpError from "../../utils/http-error.ts";
import { parsePagination, toPaginated, type Paginated } from "../../utils/pagination.util.ts";
import { containsPattern, isUuid } from "../../utils/text.util.ts";
import { parseBoolean } from "../../utils/parse.util.ts";
import { isSuperadmin, resolveSchoolId } from "../../helper/school-scope.helper.ts";
import { parseLevel } from "../../helper/level.helper.ts";

type StudentChanges = Partial<Omit<StudentAttributes, 'id' | 'createdAt' | 'updatedAt'>>;

// Text columns: max length = column size.
const TEXT_FIELDS = {
    firstName: { max: 80, required: true },
    lastName: { max: 80, required: true },
    address: { max: 200, required: true },
} as const satisfies Record<string, { max: number; required: boolean }>;

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MAX_AGE = 30;

// "YYYY-MM-DD", a real date, not in the future and at most MAX_AGE years ago (Lima's today).
function parseBirthDate(value: unknown): string {
    const text = String(value ?? '').trim();
    if (!text) throw new HttpError(400, 'birthDate es obligatorio');
    const match = DATE_RE.exec(text);
    const date = match ? new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))) : null;
    if (!date || date.toISOString().slice(0, 10) !== text) throw new HttpError(400, 'birthDate debe tener el formato YYYY-MM-DD');
    const today = limaIsoDate(new Date());
    if (text > today) throw new HttpError(400, 'birthDate no puede ser una fecha futura');
    if (ageOn(text, today) > MAX_AGE) throw new HttpError(400, `birthDate no puede ser de hace más de ${MAX_AGE} años`);
    return text;
}

// Whole years between two "YYYY-MM-DD" dates.
function ageOn(birthDate: string, today: string): number {
    const years = Number(today.slice(0, 4)) - Number(birthDate.slice(0, 4));
    return today.slice(5) < birthDate.slice(5) ? years - 1 : years;
}

const ageOf = (birthDate: string | null) => (birthDate ? ageOn(birthDate, limaIsoDate(new Date())) : null);

// Validates the fields present in the body. With partial = false (create) the required ones must be there.
function parseInput(input: StudentInput, partial: boolean): StudentChanges {
    const changes: Record<string, unknown> = {};

    for (const [field, rule] of Object.entries(TEXT_FIELDS) as [keyof typeof TEXT_FIELDS, (typeof TEXT_FIELDS)[keyof typeof TEXT_FIELDS]][]) {
        const raw = input[field];
        if (raw === undefined && partial) continue;
        const value = String(raw ?? '').trim();
        if (!value) {
            if (rule.required) throw new HttpError(400, `${field} es obligatorio`);
            changes[field] = null;
            continue;
        }
        if (value.length > rule.max) throw new HttpError(400, `${field} debe tener como máximo ${rule.max} caracteres`);
        changes[field] = value;
    }

    if (input.birthDate !== undefined || !partial) changes.birthDate = parseBirthDate(input.birthDate);
    if (input.classroomId !== undefined || !partial) {
        const classroomId = String(input.classroomId ?? '').trim();
        if (!classroomId) throw new HttpError(400, 'classroomId es obligatorio');
        if (!isUuid(classroomId)) throw new HttpError(400, 'classroomId inválido');
        changes.classroomId = classroomId;
    }
    if (input.canLeaveAlone !== undefined) changes.canLeaveAlone = parseBoolean('canLeaveAlone', input.canLeaveAlone);
    else if (!partial) changes.canLeaveAlone = false;

    if (input.document !== undefined) changes.document = String(input.document ?? '').trim() || null;
    if (input.documentTypeId !== undefined) {
        const documentTypeId = String(input.documentTypeId ?? '').trim() || null;
        if (documentTypeId && !isUuid(documentTypeId)) throw new HttpError(400, 'documentTypeId inválido');
        changes.documentTypeId = documentTypeId;
    }

    return changes as StudentChanges;
}

// The document is optional, but when present it needs its type and must match the type's length (DNI 8, ...).
// Clearing the document also clears its type.
async function checkDocument(changes: StudentChanges, current?: StudentInstance): Promise<void> {
    if (changes.document === undefined && changes.documentTypeId === undefined) return;
    const document = changes.document !== undefined ? changes.document : current?.document ?? null;
    const documentTypeId = changes.documentTypeId !== undefined ? changes.documentTypeId : current?.documentTypeId ?? null;

    if (!document) {
        changes.document = null;
        changes.documentTypeId = null;
        return;
    }
    if (!documentTypeId) throw new HttpError(400, 'documentTypeId es obligatorio cuando se envía document');
    const type = await DocumentType.findByPk(documentTypeId);
    if (!type) throw new HttpError(400, 'Tipo de documento no encontrado');
    if (document.length !== type.size) throw new HttpError(400, `${type.name} debe tener ${type.size} caracteres`);
}

// The classroom must be an enabled one of the student's school with room left (the student itself not counted).
// A student belongs to a single classroom; its level is the classroom's.
async function checkClassroom(changes: StudentChanges, schoolId: string, current?: StudentInstance): Promise<void> {
    if (!changes.classroomId || changes.classroomId === current?.classroomId) return;
    const classroom = await Classroom.findByPk(changes.classroomId);
    if (!classroom || classroom.schoolId !== schoolId) throw new HttpError(400, 'Aula no encontrada en el colegio');
    if (classroom.status !== ClassroomStatus.ENABLED) throw new HttpError(400, 'El aula está inhabilitada');
    if (classroom.capacity !== null) {
        const students = await Student.count({ where: { classroomId: classroom.id, active: true } });
        if (students >= classroom.capacity) {
            throw new HttpError(409, `El aula ${classroom.name} ya tiene ${students} alumno(s) (capacidad ${classroom.capacity})`);
        }
    }
    changes.level = classroom.level;
}

function handleWriteError(err: unknown): never {
    if (err instanceof HttpError) throw err;
    if (err instanceof UniqueConstraintError) throw new HttpError(409, 'El documento ya está registrado en el colegio');
    if (err instanceof ForeignKeyConstraintError) throw new HttpError(400, 'Colegio, aula o tipo de documento no encontrado');
    throw new HttpError(500, (err as Error).message);
}

// Code printed on the student's badge / QR: "EST-" + 8 characters without look-alikes (0/O, 1/I).
const BADGE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function generateBadgeCode(): string {
    const bytes = crypto.randomBytes(8);
    return 'EST-' + Array.from(bytes, (b) => BADGE_ALPHABET[b % BADGE_ALPHABET.length]).join('');
}

const includes = [
    { model: School, as: 'school', attributes: ['name'] },
    { model: DocumentType, as: 'documentType', attributes: ['name'] },
    { model: Classroom, as: 'classroom', attributes: ['name', 'grade', 'section'] },
];

// Loads an active student the current user can manage (same school unless SUPERADMIN), or 404.
async function findManageable(id: string, currentUser: UserInstance): Promise<StudentInstance> {
    const student = isUuid(id) ? await Student.findByPk(id, { include: includes }) : null;
    if (!student || !student.active) throw new HttpError(404, 'Estudiante no encontrado');
    if (!isSuperadmin(currentUser) && student.schoolId !== currentUser.schoolId) throw new HttpError(404, 'Estudiante no encontrado');
    return student;
}

// Filters shared by list and exportAll. Only active students. "name" matches part of the first name, last name
// or full name (case-insensitive); "level" accepts the enum value or its Spanish name.
// A non-SUPERADMIN only sees its own school (its "schoolId" filter is ignored).
function buildConditions(filters: StudentListFilters, currentUser: UserInstance): WhereOptions<StudentAttributes>[] {
    const conditions: WhereOptions<StudentAttributes>[] = [{ active: true }];

    if (isSuperadmin(currentUser)) {
        const schoolId = String(filters.schoolId ?? '').trim();
        if (schoolId) {
            if (!isUuid(schoolId)) throw new HttpError(400, 'schoolId inválido');
            conditions.push({ schoolId });
        }
    } else {
        if (!currentUser.schoolId) throw new HttpError(403, 'La cuenta no tiene un colegio asignado');
        conditions.push({ schoolId: currentUser.schoolId });
    }

    const name = String(filters.name ?? '').trim().replace(/\s+/g, ' ');
    if (name) {
        const pattern = containsPattern(name);
        conditions.push({
            [Op.or]: [
                { firstName: { [Op.iLike]: pattern } },
                { lastName: { [Op.iLike]: pattern } },
                sqlWhere(fn('concat', col('Student.firstName'), ' ', col('Student.lastName')), { [Op.iLike]: pattern }),
                sqlWhere(fn('concat', col('Student.lastName'), ' ', col('Student.firstName')), { [Op.iLike]: pattern }),
            ],
        } as WhereOptions<StudentAttributes>);
    }

    if (String(filters.level ?? '').trim()) conditions.push({ level: parseLevel(filters.level) });

    const classroomId = String(filters.classroomId ?? '').trim();
    if (classroomId) {
        if (!isUuid(classroomId)) throw new HttpError(400, 'classroomId inválido');
        conditions.push({ classroomId });
    }

    return conditions;
}

const ORDER: [string, string][] = [['lastName', 'ASC'], ['firstName', 'ASC'], ['id', 'ASC']];

function toListItem(student: StudentInstance): StudentListItem {
    return {
        id: student.id,
        firstName: student.firstName,
        lastName: student.lastName,
        documentType: student.documentType?.name ?? null,
        document: student.document,
        level: student.level,
        age: ageOf(student.birthDate),
        address: student.address,
        classroomId: student.classroomId,
        classroom: student.classroom?.name ?? null,
        grade: student.classroom?.grade ?? null,
        section: student.classroom?.section ?? null,
        canLeaveAlone: student.canLeaveAlone,
        school: student.school?.name ?? '',
    };
}

export async function list(filters: StudentListFilters = {}, currentUser?: UserInstance): Promise<Paginated<StudentListItem>> {
    if (!currentUser) throw new HttpError(401, 'No autenticado');
    const { page, pageSize, limit, offset } = parsePagination(filters);

    const { rows, count } = await Student.findAndCountAll({
        where: { [Op.and]: buildConditions(filters, currentUser) },
        include: includes,
        order: ORDER,
        distinct: true,
        limit,
        offset,
    });
    return toPaginated(rows.map(toListItem), count, page, pageSize);
}

// Every student matching the list filters (no pagination), as rows ready for an Excel sheet.
export async function exportAll(filters: StudentListFilters = {}, currentUser?: UserInstance): Promise<ExportRow[]> {
    if (!currentUser) throw new HttpError(401, 'No autenticado');

    const students = await Student.findAll({
        where: { [Op.and]: buildConditions(filters, currentUser) },
        include: includes,
        order: ORDER,
    });
    return students.map((student) => ({
        'Apellidos': student.lastName,
        'Nombres': student.firstName,
        'Tipo de documento': student.documentType?.name ?? '',
        'Documento': textOrEmpty(student.document),
        'Nivel': LEVEL_LABELS[student.level] ?? student.level,
        'Aula': textOrEmpty(student.classroom?.name),
        'Grado': textOrEmpty(student.classroom?.grade),
        'Sección': textOrEmpty(student.classroom?.section),
        'Fecha de nacimiento': student.birthDate ? student.birthDate.split('-').reverse().join('/') : '',
        'Edad': ageOf(student.birthDate) ?? '',
        'Dirección': textOrEmpty(student.address),
        'Puede salir solo': yesNo(student.canLeaveAlone),
        'Código de carné': student.badgeCode,
        'Colegio': student.school?.name ?? '',
        'Fecha de registro': dateOrEmpty(student.createdAt),
    }));
}

export async function get(id: string, currentUser?: UserInstance): Promise<StudentDetail> {
    if (!currentUser) throw new HttpError(401, 'No autenticado');
    const student = await findManageable(id, currentUser);
    return {
        id: student.id,
        firstName: student.firstName,
        lastName: student.lastName,
        documentTypeId: student.documentTypeId,
        documentType: student.documentType?.name ?? null,
        document: student.document,
        level: student.level,
        birthDate: student.birthDate,
        age: ageOf(student.birthDate),
        address: student.address,
        classroomId: student.classroomId,
        classroom: student.classroom?.name ?? null,
        grade: student.classroom?.grade ?? null,
        section: student.classroom?.section ?? null,
        canLeaveAlone: student.canLeaveAlone,
        badgeCode: student.badgeCode,
        schoolId: student.schoolId,
        school: student.school?.name ?? '',
        createdDate: formattedDate(student.createdAt),
    };
}

// Required: firstName, lastName, birthDate, address, classroomId (and schoolId for SUPERADMIN; other roles use their
// own school). Optional: documentTypeId + document, canLeaveAlone (false by default). The level comes from the
// classroom and the badge code is generated.
export async function create(input: StudentInput, currentUser?: UserInstance): Promise<string> {
    if (!currentUser) throw new HttpError(401, 'No autenticado');
    const data = parseInput(input, false);
    data.schoolId = resolveSchoolId(currentUser, input.schoolId);
    await checkDocument(data);
    await checkClassroom(data, data.schoolId);

    // Retry on the (very unlikely) badge code collision.
    for (let attempt = 0; ; attempt++) {
        try {
            const student = await Student.create({ ...data, badgeCode: generateBadgeCode() } as StudentCreationAttributes);
            return student.id;
        } catch (err) {
            const badgeClash = err instanceof UniqueConstraintError && err.errors.some((e) => e.path === 'badgeCode');
            if (badgeClash && attempt < 3) continue;
            handleWriteError(err);
        }
    }
}

// Updates only the fields present in the body. The school can't be changed here; sending another classroomId moves
// the student to that classroom.
export async function update(id: string, input: StudentInput, currentUser?: UserInstance): Promise<void> {
    if (!currentUser) throw new HttpError(401, 'No autenticado');
    const student = await findManageable(id, currentUser);
    const changes = parseInput({ ...input, schoolId: undefined }, true);
    await checkDocument(changes, student);
    await checkClassroom(changes, student.schoolId, student);
    if (!Object.keys(changes).length) return;

    try {
        await student.update(changes);
    } catch (err) {
        handleWriteError(err);
    }
}

// Soft delete: arrivals, pickups and notifications keep pointing at the student, so it is only marked inactive
// (it disappears from the list, export and detail).
export async function remove(id: string, currentUser?: UserInstance): Promise<void> {
    if (!currentUser) throw new HttpError(401, 'No autenticado');
    const student = await findManageable(id, currentUser);
    await student.update({ active: false });
}

// ---- Bulk import (plantilla-alumnos.xlsx)

// POST /api/students/bulk. Body: { schoolId? (SUPERADMIN), dryRun?, rows: [...] } (or just the array of rows); each
// row is a line of the template with its columns mapped:
//   Nombres -> firstName · Apellidos -> lastName · Aula -> classroom (its name, as in the Aulas sheet; or classroomId)
//   Fecha de nacimiento -> birthDate ("15/04/2018") · Dirección -> address
//   Tipo de documento -> documentType (DNI, Pasaporte...; or documentTypeId; empty with a document: DNI)
//   Documento -> document (optional) · Sale solo -> canLeaveAlone ("Sí" / "No"; empty: No)
// All or nothing: every row is checked (also documents repeated in the file or already in the school, and the
// classrooms' capacity) and if any is wrong nothing is created: 400 with errors [{ row, message }].
// With dryRun only validates.
export async function bulkCreate(body: unknown, query: { dryRun?: unknown }, currentUser?: UserInstance): Promise<StudentBulkResult> {
    if (!currentUser) throw new HttpError(401, 'No autenticado');
    const { schoolId: requestedSchoolId, dryRun, rows } = parseBulkBody<StudentBulkRow>(body, query);
    const schoolId = resolveSchoolId(currentUser, requestedSchoolId);

    const [classrooms, documentTypes] = await Promise.all([
        Classroom.findAll({ where: { schoolId }, attributes: ['id', 'name', 'level', 'status', 'capacity'] }),
        DocumentType.findAll({ attributes: ['id', 'name', 'size'] }),
    ]);
    const classroomByName = new Map(classrooms.map((c) => [normalizeKey(c.name), c]));
    const classroomById = new Map(classrooms.map((c) => [c.id, c]));
    const typeByName = new Map(documentTypes.map((t) => [normalizeKey(t.name), t]));
    const typeById = new Map(documentTypes.map((t) => [t.id, t]));
    const defaultType = typeByName.get('dni') ?? null;
    const typeNames = documentTypes.map((t) => t.name).join(', ');

    const { items, errors } = await collectRows(rows, (row) => {
        const classroomText = String(row.classroom ?? '').trim();
        const classroomId = String(row.classroomId ?? '').trim();
        const classroom = classroomId ? classroomById.get(classroomId) : classroomByName.get(normalizeKey(classroomText));
        if (!classroomId && !classroomText) throw new HttpError(400, 'Aula es obligatoria');
        if (!classroom) throw new HttpError(400, `Aula "${classroomText || classroomId}" no encontrada en el colegio`);
        if (classroom.status !== ClassroomStatus.ENABLED) throw new HttpError(400, `El aula ${classroom.name} está inhabilitada`);

        const document = String(row.document ?? '').trim().replace(/\s+/g, '') || null;
        let documentTypeId: string | null = null;
        if (document) {
            const typeText = String(row.documentType ?? '').trim();
            const type = row.documentTypeId
                ? typeById.get(String(row.documentTypeId).trim())
                : typeText ? typeByName.get(normalizeKey(typeText)) : defaultType;
            if (!type) throw new HttpError(400, `Tipo de documento "${typeText || row.documentTypeId}" no válido (${typeNames})`);
            if (document.length !== type.size) throw new HttpError(400, `${type.name} debe tener ${type.size} caracteres`);
            documentTypeId = type.id;
        }

        if (row.birthDate === undefined || row.birthDate === null || String(row.birthDate).trim() === '') {
            throw new HttpError(400, 'Fecha de nacimiento es obligatoria');
        }
        const changes = parseInput({
            firstName: row.firstName,
            lastName: row.lastName,
            address: row.address,
            birthDate: parseSheetDate('Fecha de nacimiento', row.birthDate),
            classroomId: classroom.id,
            canLeaveAlone: parseYesNo('Sale solo', row.canLeaveAlone),
        }, false);
        return { ...changes, schoolId, level: classroom.level, document, documentTypeId } as StudentChanges;
    }, STUDENT_COLUMNS);

    // Across rows (the valid ones): documents repeated in the file or already registered in the school, and the
    // classrooms' capacity.
    const documents = items.flatMap(({ value }) => (value.document ? [value.document] : []));
    const existing = documents.length
        ? new Set((await Student.findAll({ where: { schoolId, document: documents }, attributes: ['document'] })).map((st) => st.document))
        : new Set<string | null>();
    const seen = new Map<string, number>();
    for (const { row, value } of items) {
        if (!value.document) continue;
        if (existing.has(value.document)) errors.push({ row, message: `El documento ${value.document} ya está registrado en el colegio` });
        else if (seen.has(value.document)) errors.push({ row, message: `El documento ${value.document} se repite (fila ${seen.get(value.document)})` });
        else seen.set(value.document, row);
    }

    const rowsByClassroom = new Map<string, number[]>();
    for (const { row, value } of items) rowsByClassroom.set(value.classroomId!, [...(rowsByClassroom.get(value.classroomId!) ?? []), row]);
    for (const [classroomId, classroomRows] of rowsByClassroom) {
        const classroom = classroomById.get(classroomId)!;
        if (classroom.capacity === null) continue;
        const current = await Student.count({ where: { classroomId, active: true } });
        if (current + classroomRows.length > classroom.capacity) {
            errors.push({
                row: classroomRows[0]!,
                message: `El aula ${classroom.name} tiene ${current} alumno(s) y capacidad ${classroom.capacity}: ` +
                    `no caben ${classroomRows.length} más (filas ${classroomRows.join(', ')})`,
            });
        }
    }
    if (errors.length) throw bulkError(errors.sort((a, b) => a.row - b.row));
    const parsed = items.map((item) => item.value);
    if (dryRun) return { dryRun: true, valid: parsed.length, created: 0, ids: [] };

    // Retry on the (very unlikely) badge code collision.
    for (let attempt = 0; ; attempt++) {
        try {
            const students = await sequelize.transaction((transaction) => Student.bulkCreate(
                parsed.map((data) => ({ ...data, badgeCode: generateBadgeCode() }) as StudentCreationAttributes),
                { transaction },
            ));
            return { dryRun: false, valid: parsed.length, created: students.length, ids: students.map((st) => st.id) };
        } catch (err) {
            const badgeClash = err instanceof UniqueConstraintError && err.errors.some((e) => e.path === 'badgeCode');
            if (badgeClash && attempt < 3) continue;
            handleWriteError(err);
        }
    }
}
