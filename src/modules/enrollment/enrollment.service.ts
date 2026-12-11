import { ForeignKeyConstraintError, literal, Op, UniqueConstraintError, type Transaction, type WhereOptions } from "sequelize";
import { FacePose } from "../../db/models/enums.ts";
import { FaceEnrollment, FaceParameters, FaceTemplate, Guardian, LearnedFaceTemplate, School, sequelize, Staff, User } from "../../db/models/index.ts";
import { isSuperadmin, resolveSchoolId } from "../../helper/school-scope.helper.ts";
import {
    EnrollmentPersonType,
    type EnrollmentDetail,
    type EnrollmentInput,
    type EnrollmentListFilters,
    type EnrollmentListItem,
    type EnrollmentPoseInput,
    type EnrollmentPoseQuality,
} from "../../interfaces/enrollment.interface.ts";
import type { FaceEnrollmentAttributes, FaceEnrollmentInstance } from "../../interfaces/models/face-enrollment.interface.ts";
import type { FaceTemplateCreationAttributes } from "../../interfaces/models/face-template.interface.ts";
import type { UserInstance } from "../../interfaces/models/user.interface.ts";
import { limaDate } from "../../utils/date.util.ts";
import HttpError from "../../utils/http-error.ts";
import { parsePagination, toPaginated, type Paginated } from "../../utils/pagination.util.ts";
import { parseBoolean, parseInteger } from "../../utils/parse.util.ts";
import { containsPattern, isUuid } from "../../utils/text.util.ts";

type EnrollmentChanges = Partial<
    Pick<
        FaceEnrollmentAttributes,
        'poses' | 'enrolledAt' | 'consentAt' | 'learnedTemplates' | 'lastTemplateAt' | 'engineName' | 'engineVersion' | 'parametersVersion'
    >
>;
type TemplateData = Omit<FaceTemplateCreationAttributes, 'faceEnrollmentId'>;
interface Capture {
    engineName: string;
    engineVersion: string;
    parametersVersion: number;
    templates: TemplateData[];
}

// Length of the engine's face descriptor (human: 1024). Must match the "FaceTemplate_descriptor_check" constraint.
export const DESCRIPTOR_LENGTH = 1024;
const MAX_LEARNED_TEMPLATES = 1000;
const MAX_FUTURE_MS = 5 * 60 * 1000; // clock skew tolerated for timestamps sent by a station

// Accepted range of each quality value of a pose.
const QUALITY_RANGES: Record<keyof EnrollmentPoseQuality, [number, number]> = {
    detectionScore: [0, 1],
    yaw: [-90, 90],
    faceWidth: [0, 1],
    brightness: [0, 255],
    real: [0, 1],
    live: [0, 1],
};

export const isBlank = (value: unknown) => value === undefined || value === null || String(value).trim() === '';
export const isObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

// ---- Parsing helpers

function parseUuid(field: string, raw: unknown): string | null {
    if (isBlank(raw)) return null;
    const value = String(raw).trim();
    if (!isUuid(value)) throw new HttpError(400, `${field} inválido`);
    return value;
}

export function parseInstant(field: string, raw: unknown): Date {
    const date = new Date(String(raw ?? '').trim());
    if (Number.isNaN(date.getTime())) throw new HttpError(400, `${field} debe ser una fecha ISO 8601 válida`);
    if (date.getTime() > Date.now() + MAX_FUTURE_MS) throw new HttpError(400, `${field} no puede ser una fecha futura`);
    return date;
}

function parseText(field: string, raw: unknown, max: number): string {
    const value = typeof raw === 'string' || typeof raw === 'number' ? String(raw).trim() : '';
    if (!value || value.length > max) throw new HttpError(400, `${field} es obligatorio (máximo ${max} caracteres)`);
    return value;
}

export function parseNumber(field: string, raw: unknown, min: number, max: number): number {
    const value = typeof raw === 'number' ? raw : isBlank(raw) ? NaN : Number(raw);
    if (!Number.isFinite(value) || value < min || value > max) throw new HttpError(400, `${field} debe ser un número entre ${min} y ${max}`);
    return value;
}

// "person": { kind: STAFF | GUARDIAN, id }.
export function parsePerson(raw: unknown, at = 'person'): { kind: EnrollmentPersonType; id: string } {
    if (!isObject(raw)) throw new HttpError(400, `${at} es obligatorio: { kind, id }`);
    const kind = String(raw.kind ?? '').trim().toUpperCase();
    if (!(EnrollmentPersonType as readonly string[]).includes(kind)) {
        throw new HttpError(400, `${at}.kind debe ser uno de ${EnrollmentPersonType.join(', ')}`);
    }
    const id = parseUuid(`${at}.id`, raw.id);
    if (!id) throw new HttpError(400, `${at}.id es obligatorio`);
    return { kind: kind as EnrollmentPersonType, id };
}

// "engine": { name, version } (e.g. human 3.3.6).
export function parseEngine(raw: unknown, at = 'engine'): { engineName: string; engineVersion: string } {
    if (!isObject(raw)) throw new HttpError(400, `${at} es obligatorio: { name, version }`);
    return { engineName: parseText(`${at}.name`, raw.name, 40), engineVersion: parseText(`${at}.version`, raw.version, 20) };
}

// "parametersVersion": an existing "FaceParameters" version.
export async function parseParametersVersion(raw: unknown, field = 'parametersVersion'): Promise<number> {
    const version = parseInteger(field, raw, 1, 2147483647);
    if (!(await FaceParameters.findByPk(version, { attributes: ['version'] }))) {
        throw new HttpError(400, `No existe la versión ${version} de los parámetros faciales`);
    }
    return version;
}

export function parseDescriptor(field: string, raw: unknown): number[] {
    if (!Array.isArray(raw) || raw.length !== DESCRIPTOR_LENGTH) {
        throw new HttpError(400, `${field} debe ser un arreglo de ${DESCRIPTOR_LENGTH} números`);
    }
    if (!raw.every((n) => typeof n === 'number' && Number.isFinite(n))) {
        throw new HttpError(400, `${field} solo puede contener números`);
    }
    return raw as number[];
}

export function parseQuality(field: string, raw: unknown): EnrollmentPoseQuality {
    if (!isObject(raw)) throw new HttpError(400, `${field} es obligatorio`);
    const values = {} as EnrollmentPoseQuality;
    for (const [key, [min, max]] of Object.entries(QUALITY_RANGES) as [keyof EnrollmentPoseQuality, [number, number]][]) {
        values[key] = parseNumber(`${field}.${key}`, raw[key], min, max);
    }
    return values;
}

function parsePose(raw: unknown, index: number): TemplateData {
    const at = `poses[${index}]`;
    if (!isObject(raw)) throw new HttpError(400, `${at} debe ser un objeto { pose, descriptor, quality }`);
    const { pose: rawPose, descriptor, quality } = raw as EnrollmentPoseInput;

    const pose = String(rawPose ?? '').trim().toUpperCase();
    if (!(FacePose as readonly string[]).includes(pose)) throw new HttpError(400, `${at}.pose debe ser uno de ${FacePose.join(', ')}`);

    return {
        pose: pose as FacePose,
        descriptor: parseDescriptor(`${at}.descriptor`, descriptor),
        ...parseQuality(`${at}.quality`, quality),
    };
}

// "poses": exactly one capture per pose (FRONT, RIGHT and LEFT), in any order.
function parsePoses(raw: unknown): TemplateData[] {
    if (!Array.isArray(raw)) throw new HttpError(400, 'poses debe ser un arreglo');
    const templates = raw.map(parsePose);
    const seen = new Set(templates.map((t) => t.pose));
    if (seen.size !== templates.length) throw new HttpError(400, 'poses no puede repetir una pose');
    const missing = FacePose.filter((pose) => !seen.has(pose));
    if (missing.length) throw new HttpError(400, `Faltan las poses: ${missing.join(', ')}`);
    return templates;
}

// The captured face data: engine, parametersVersion and poses, all required (POST and PUT).
async function parseCapture(input: EnrollmentInput): Promise<Capture> {
    const templates = parsePoses(input.poses);
    const engine = parseEngine(input.engine);
    const parametersVersion = await parseParametersVersion(input.parametersVersion);
    return { ...engine, parametersVersion, templates };
}

// Validates the editable fields of the enrollment row present in the body.
function parseChanges(input: EnrollmentInput): EnrollmentChanges {
    const changes: EnrollmentChanges = {};
    if (!isBlank(input.enrolledAt)) changes.enrolledAt = parseInstant('enrolledAt', input.enrolledAt);
    if (!isBlank(input.consentAt)) changes.consentAt = parseInstant('consentAt', input.consentAt);
    if (!isBlank(input.learnedTemplates)) {
        changes.learnedTemplates = parseInteger('learnedTemplates', input.learnedTemplates, 0, MAX_LEARNED_TEMPLATES);
    }
    if (input.lastTemplateAt !== undefined) {
        changes.lastTemplateAt = isBlank(input.lastTemplateAt) ? null : parseInstant('lastTemplateAt', input.lastTemplateAt);
    }
    return changes;
}

// Consent: consentAt (ISO) or consent = true (given now). Required on POST and PUT.
function parseConsent(input: EnrollmentInput): Date {
    if (!isBlank(input.consentAt)) return parseInstant('consentAt', input.consentAt);
    if (isBlank(input.consent) || !parseBoolean('consent', input.consent)) {
        throw new HttpError(400, 'Se requiere el consentimiento: envía consent = true o consentAt');
    }
    return new Date();
}

// The consent given when enrolling a guardian's face is its biometric consent ("Guardian"."consentSignedAt", the same
// one it gives or withdraws from the parents' web). Kept if it had already given it.
async function recordGuardianConsent(guardianId: string, consentAt: Date, transaction: Transaction): Promise<void> {
    await Guardian.update({ consentSignedAt: consentAt }, { where: { id: guardianId, consentSignedAt: null }, transaction });
}

function handleWriteError(err: unknown): never {
    if (err instanceof HttpError) throw err;
    if (err instanceof UniqueConstraintError) throw new HttpError(409, 'La persona ya tiene un enrolamiento registrado');
    if (err instanceof ForeignKeyConstraintError) throw new HttpError(400, 'Colegio, persona o versión de parámetros no encontrada');
    throw err;
}

// Replaces the templates of an enrollment (inside the caller's transaction).
async function saveTemplates(faceEnrollmentId: string, templates: TemplateData[], transaction: Transaction) {
    await FaceTemplate.destroy({ where: { faceEnrollmentId }, transaction });
    await FaceTemplate.bulkCreate(templates.map((t) => ({ ...t, faceEnrollmentId })), { transaction });
}

// ---- Mapping

const includes = [
    { model: Staff, as: 'staff', attributes: ['id'], include: [{ model: User, as: 'user', attributes: ['name'] }] },
    { model: Guardian, as: 'guardian', attributes: ['id', 'name'] },
    { model: School, as: 'school', attributes: ['name'] },
];
// The descriptor is never returned by this API.
const TEMPLATE_ATTRIBUTES = ['pose', 'detectionScore', 'yaw', 'faceWidth', 'brightness', 'real', 'live', 'createdAt'];
const POSE_ORDER = new Map<string, number>(FacePose.map((pose, i) => [pose, i]));
// Number of poses actually saved ("FaceTemplate" rows) of each enrollment: what the list shows as "poses".
const SAVED_POSES = literal('(SELECT COUNT(*)::int FROM "FaceTemplate" AS t WHERE t."faceEnrollmentId" = "FaceEnrollment"."id")');

// "poses" = saved poses: the "savedPoses" count of the list query, or the loaded templates in the detail.
function toListItem(enrollment: FaceEnrollmentInstance, poses = Number(enrollment.get('savedPoses') ?? 0)): EnrollmentListItem {
    const isStaff = enrollment.staffId !== null;
    return {
        id: enrollment.id,
        personType: isStaff ? 'STAFF' : 'GUARDIAN',
        personId: (enrollment.staffId ?? enrollment.guardianId)!,
        name: (isStaff ? enrollment.staff?.user?.name : enrollment.guardian?.name) ?? '',
        enrolledAt: enrollment.enrolledAt.toISOString(),
        enrolledDate: limaDate(enrollment.enrolledAt),
        poses,
        learnedTemplates: enrollment.learnedTemplates,
        lastTemplateAt: enrollment.lastTemplateAt?.toISOString() ?? null,
        schoolId: enrollment.schoolId,
        school: enrollment.school?.name ?? '',
    };
}

// Same structure as the POST / PUT body (person, consent, engine, parametersVersion, poses), without the descriptors,
// plus the enrollment's own data.
function toDetail(enrollment: FaceEnrollmentInstance): EnrollmentDetail {
    const item = toListItem(enrollment);
    const templates = [...(enrollment.templates ?? [])].sort((a, b) => POSE_ORDER.get(a.pose)! - POSE_ORDER.get(b.pose)!);
    return {
        id: enrollment.id,
        person: { kind: item.personType, id: item.personId, name: item.name },
        consent: true, // an enrollment can't exist without consent
        consentAt: enrollment.consentAt.toISOString(),
        engine: enrollment.engineName ? { name: enrollment.engineName, version: enrollment.engineVersion ?? '' } : null,
        parametersVersion: enrollment.parametersVersion,
        poses: templates.map((t) => ({
            pose: t.pose,
            quality: {
                detectionScore: t.detectionScore,
                yaw: t.yaw,
                faceWidth: t.faceWidth,
                brightness: t.brightness,
                real: t.real,
                live: t.live,
            },
            capturedAt: t.createdAt.toISOString(),
        })),
        enrolledAt: item.enrolledAt,
        enrolledDate: item.enrolledDate,
        learnedTemplates: item.learnedTemplates,
        lastTemplateAt: item.lastTemplateAt,
        schoolId: item.schoolId,
        school: item.school,
        updatedAt: enrollment.updatedAt.toISOString(),
    };
}

// Loads an enrollment the current user can manage (same school unless SUPERADMIN), or 404.
async function findManageable(id: string, currentUser?: UserInstance): Promise<FaceEnrollmentInstance> {
    if (!currentUser) throw new HttpError(401, 'No autenticado');
    const enrollment = isUuid(id) ? await FaceEnrollment.findByPk(id, { include: includes }) : null;
    if (!enrollment) throw new HttpError(404, 'Enrolamiento no encontrado');
    if (!isSuperadmin(currentUser) && enrollment.schoolId !== currentUser.schoolId) throw new HttpError(404, 'Enrolamiento no encontrado');
    return enrollment;
}

// ---- List

function buildWhere(filters: EnrollmentListFilters, currentUser: UserInstance): WhereOptions<FaceEnrollmentAttributes> {
    const conditions: WhereOptions<FaceEnrollmentAttributes>[] = [];

    if (isSuperadmin(currentUser)) {
        const schoolId = parseUuid('schoolId', filters.schoolId);
        if (schoolId) conditions.push({ schoolId });
    } else {
        if (!currentUser.schoolId) throw new HttpError(403, 'La cuenta no tiene un colegio asignado');
        conditions.push({ schoolId: currentUser.schoolId });
    }

    if (!isBlank(filters.personType)) {
        const type = String(filters.personType).trim().toUpperCase();
        if (type === 'STAFF') conditions.push({ staffId: { [Op.ne]: null } });
        else if (type === 'GUARDIAN') conditions.push({ guardianId: { [Op.ne]: null } });
        else throw new HttpError(400, `personType debe ser uno de ${EnrollmentPersonType.join(', ')}`);
    }

    const name = String(filters.name ?? '').trim().replace(/\s+/g, ' ');
    if (name) {
        const pattern = containsPattern(name);
        conditions.push({
            [Op.or]: [{ '$staff.user.name$': { [Op.iLike]: pattern } }, { '$guardian.name$': { [Op.iLike]: pattern } }],
        } as WhereOptions<FaceEnrollmentAttributes>);
    }

    return { [Op.and]: conditions };
}

// Newest enrollment first, paginated. A non-SUPERADMIN only sees its own school (its "schoolId" filter is ignored).
export async function list(filters: EnrollmentListFilters = {}, currentUser?: UserInstance): Promise<Paginated<EnrollmentListItem>> {
    if (!currentUser) throw new HttpError(401, 'No autenticado');
    const { page, pageSize, limit, offset } = parsePagination(filters);

    const { rows, count } = await FaceEnrollment.findAndCountAll({
        where: buildWhere(filters, currentUser),
        attributes: { include: [[SAVED_POSES, 'savedPoses']] },
        include: includes,
        order: [['enrolledAt', 'DESC'], ['id', 'ASC']],
        distinct: true,
        subQuery: false,
        limit,
        offset,
    });
    return toPaginated(rows.map((row) => toListItem(row)), count, page, pageSize);
}

// Detail in the structure of the POST / PUT body: person, consent, engine, parametersVersion and the quality of each
// pose (never the descriptors).
export async function get(id: string, currentUser?: UserInstance): Promise<EnrollmentDetail> {
    const enrollment = await findManageable(id, currentUser);
    enrollment.templates = await FaceTemplate.findAll({ where: { faceEnrollmentId: enrollment.id }, attributes: TEMPLATE_ATTRIBUTES });
    return toDetail(enrollment);
}

// ---- Create / update / delete

// Body: person { kind, id }, consent = true (or consentAt), engine { name, version }, parametersVersion and poses
// (FRONT, RIGHT and LEFT, each with a DESCRIPTOR_LENGTH descriptor and its quality). enrolledAt defaults to now;
// learnedTemplates starts at 0. The school is the person's (it must be the session user's school; a SUPERADMIN may
// send schoolId, which must match). One enrollment per person (409 otherwise). Row + templates in one transaction.
export async function create(input: EnrollmentInput, currentUser?: UserInstance): Promise<string> {
    if (!currentUser) throw new HttpError(401, 'No autenticado');

    const person = parsePerson(input.person);
    const staffId = person.kind === 'STAFF' ? person.id : null;
    const guardianId = person.kind === 'GUARDIAN' ? person.id : null;

    let personSchoolId: string;
    if (staffId) {
        const staff = await Staff.findByPk(staffId, {
            attributes: ['id', 'active'],
            include: [{ model: User, as: 'user', attributes: ['schoolId'], required: true }],
        });
        if (!staff || !staff.active || !staff.user?.schoolId) throw new HttpError(404, 'Personal no encontrado');
        personSchoolId = staff.user.schoolId;
    } else {
        const guardian = await Guardian.findByPk(guardianId!, { attributes: ['id', 'schoolId'] });
        if (!guardian) throw new HttpError(404, 'Apoderado no encontrado');
        personSchoolId = guardian.schoolId;
    }
    const schoolId = isSuperadmin(currentUser)
        ? resolveSchoolId(currentUser, isBlank(input.schoolId) ? personSchoolId : input.schoolId)
        : resolveSchoolId(currentUser);
    if (personSchoolId !== schoolId) throw new HttpError(404, staffId ? 'Personal no encontrado' : 'Apoderado no encontrado');

    const data = parseChanges(input);
    const consentAt = parseConsent(input);
    const { templates, ...capture } = await parseCapture(input);
    const enrolledAt = data.enrolledAt ?? new Date();
    if (data.lastTemplateAt && data.lastTemplateAt < enrolledAt) throw new HttpError(400, 'lastTemplateAt no puede ser anterior a enrolledAt');

    try {
        return await sequelize.transaction(async (transaction) => {
            const enrollment = await FaceEnrollment.create(
                {
                    schoolId,
                    staffId,
                    guardianId,
                    poses: templates.length,
                    enrolledAt,
                    consentAt,
                    learnedTemplates: data.learnedTemplates ?? 0,
                    lastTemplateAt: data.lastTemplateAt ?? null,
                    ...capture,
                },
                { transaction },
            );
            await saveTemplates(enrollment.id, templates, transaction);
            if (guardianId) await recordGuardianConsent(guardianId, consentAt, transaction);
            return enrollment.id;
        });
    } catch (err) {
        handleWriteError(err);
    }
}

// Re-enrollment with the same body as POST: consent (consent = true or consentAt), engine, parametersVersion and poses
// (FRONT, RIGHT and LEFT) are required; person is optional and, if sent, must be the enrollment's person (it can't
// change: delete and enroll again instead). The saved templates are replaced and, since the face data is new,
// enrolledAt becomes now (or the one sent) and the learned templates start over (learnedTemplates = 0,
// lastTemplateAt = null, and the saved ones are deleted). All in one transaction.
export async function update(id: string, input: EnrollmentInput, currentUser?: UserInstance): Promise<void> {
    const enrollment = await findManageable(id, currentUser);
    if (input.person !== undefined) {
        const person = parsePerson(input.person);
        const current = enrollment.staffId ? { kind: 'STAFF', id: enrollment.staffId } : { kind: 'GUARDIAN', id: enrollment.guardianId };
        if (person.kind !== current.kind || person.id !== current.id) {
            throw new HttpError(400, 'No se puede cambiar la persona del enrolamiento; elimínalo y vuelve a enrolar');
        }
    }
    const consentAt = parseConsent(input);
    const enrolledAt = isBlank(input.enrolledAt) ? new Date() : parseInstant('enrolledAt', input.enrolledAt);
    const { templates, ...capture } = await parseCapture(input);

    try {
        await sequelize.transaction(async (transaction) => {
            await saveTemplates(enrollment.id, templates, transaction);
            if (enrollment.guardianId) await recordGuardianConsent(enrollment.guardianId, consentAt, transaction);
            await LearnedFaceTemplate.destroy({ where: { faceEnrollmentId: enrollment.id }, transaction });
            await enrollment.update(
                { ...capture, poses: templates.length, consentAt, enrolledAt, learnedTemplates: 0, lastTemplateAt: null },
                { transaction },
            );
        });
    } catch (err) {
        handleWriteError(err);
    }
}

// Hard delete (the table has no status column): the person is no longer enrolled. Its associated data (the
// "FaceTemplate" and "LearnedFaceTemplate" rows with the descriptors) is deleted explicitly in the same transaction, so nothing is left even
// if the ON DELETE CASCADE foreign key is missing in some database.
export async function remove(id: string, currentUser?: UserInstance): Promise<void> {
    const enrollment = await findManageable(id, currentUser);
    await sequelize.transaction(async (transaction) => {
        await FaceTemplate.destroy({ where: { faceEnrollmentId: enrollment.id }, transaction });
        await LearnedFaceTemplate.destroy({ where: { faceEnrollmentId: enrollment.id }, transaction });
        await enrollment.destroy({ transaction });
    });
}
