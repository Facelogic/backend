import { Op } from "sequelize";
import {
    Alert,
    Arrival,
    Authorization,
    Classroom,
    FaceEnrollment,
    Guardian,
    Notification,
    Pickup,
    PickupCode,
    Schedule,
    School,
    SchoolSettings,
    Station,
    Student,
} from "../../db/models/index.ts";
import type { ValidationMethod } from "../../db/models/enums.ts";
import { checkGuardianDocument, normalizeDocument, parseRequiredText } from "../../helper/guardian.helper.ts";
import { insertPickupCode } from "../../helper/pickup-code.helper.ts";
import type { AuthorizationInstance } from "../../interfaces/models/authorization.interface.ts";
import type { GuardianInstance } from "../../interfaces/models/guardian.interface.ts";
import type { PickupInstance } from "../../interfaces/models/pickup.interface.ts";
import type { StudentInstance } from "../../interfaces/models/student.interface.ts";
import type { UserInstance } from "../../interfaces/models/user.interface.ts";
import type { EnrollmentInput } from "../../interfaces/enrollment.interface.ts";
import type {
    PickupCodeCreated,
    PickupCodeRequest,
    PickupRectifyInput,
    PickupValidation,
    StudentStatus,
    StudentStatusDetail,
    StudentStatusKind,
} from "../../interfaces/guardian-portal.interface.ts";
import { limaDayStart, limaIsoDate, limaTime } from "../../utils/date.util.ts";
import HttpError from "../../utils/http-error.ts";
import { parseBoolean } from "../../utils/parse.util.ts";
import { isUuid } from "../../utils/text.util.ts";
import * as enrollmentService from "../enrollment/enrollment.service.ts";
import { photoUrls } from "../pickup/pickup.service.ts";
import { appliesOn } from "../schedule/schedule.service.ts";

// What the logged-in guardian (parents' web) can do about one of its students:
//   - see its status today (entry/exit time, who can pick it up, in school / to pick up / picked up) and the detail of
//     its pickup; confirm or dispute who picked it up (a dispute raises an alert for the school);
//   - create a temporary pickup code for someone else when none of the authorized adults can go;
//   - save its own face enrollment, and that of the authorized adults it added.

// ---- Access

interface Link {
    guardian: GuardianInstance;
    authorization: AuthorizationInstance;
    student: StudentInstance;
}

const isCurrent = (validUntil: string | null, today: string) => validUntil === null || validUntil >= today;

async function findOwnGuardian(user?: UserInstance): Promise<GuardianInstance> {
    if (!user) throw new HttpError(401, 'No autenticado');
    const guardian = await Guardian.findOne({ where: { userId: user.id } });
    if (!guardian) throw new HttpError(404, 'La cuenta no está vinculada a un tutor');
    return guardian;
}

// The guardian's current link with an active student (with its classroom), or 404. With tutorOnly, it must be its tutor.
async function findLink(studentId: string, user: UserInstance | undefined, { tutorOnly }: { tutorOnly: boolean }): Promise<Link> {
    const guardian = await findOwnGuardian(user);
    const authorization = isUuid(studentId)
        ? await Authorization.findOne({
            where: { guardianId: guardian.id, studentId, revokedAt: null, ...(tutorOnly && { isPrimaryGuardian: true }) },
            include: [{
                model: Student,
                as: 'student',
                required: true,
                where: { active: true },
                include: [{ model: Classroom, as: 'classroom', attributes: ['id', 'grade', 'section'] }],
            }],
        })
        : null;
    if (!authorization?.student || !isCurrent(authorization.validUntil, limaIsoDate(new Date()))) {
        throw new HttpError(404, 'Estudiante no encontrado');
    }
    return { guardian, authorization, student: authorization.student };
}

const studentData = (student: StudentInstance) => ({
    id: student.id,
    firstName: student.firstName,
    lastName: student.lastName,
    grade: student.classroom?.grade ?? null,
    section: student.classroom?.section ?? null,
});

// ---- Status

const STATUS_LABELS: Record<StudentStatusKind, string> = {
    IN_SCHOOL: 'En colegio',
    PENDING_PICKUP: 'Por recoger',
    PICKED_UP: 'Recogido',
    OUT_OF_SCHEDULE: 'Fuera de horario',
};

// Entry (earliest startTime) and exit (latest endTime) of the active schedules of the student's classroom that apply
// today, as "HH:mm"; null when it has no classes today.
async function scheduleToday(student: StudentInstance, today: string): Promise<{ entryTime: string; exitTime: string } | null> {
    if (!student.classroomId) return null;
    const classroom = await Classroom.findByPk(student.classroomId, {
        attributes: ['id'],
        include: [{ model: Schedule, as: 'schedules', where: { status: 1 }, required: false }],
    });
    const schedules = (classroom?.schedules ?? []).filter((schedule) => appliesOn(schedule, today));
    if (!schedules.length) return null;
    const entryTime = schedules.map((s) => s.startTime.slice(0, 5)).sort()[0]!;
    const exitTime = schedules.map((s) => s.endTime.slice(0, 5)).sort().at(-1)!;
    return { entryTime, exitTime };
}

// The pickup of the student today (the latest one that wasn't DENIED), if any.
function pickupToday(studentId: string, dayStart: Date): Promise<PickupInstance | null> {
    return Pickup.findOne({
        where: { studentId, occurredAt: { [Op.gte]: dayStart }, status: { [Op.ne]: 'DENIED' } },
        include: [
            { model: Guardian, as: 'guardian', attributes: ['id', 'name', 'imageUseAuthorized'] },
            { model: Station, as: 'station', attributes: ['id', 'name', 'code'] },
            { model: School, as: 'school', attributes: ['name'] },
        ],
        order: [['occurredAt', 'DESC']],
    });
}

// Relationship with the student of the guardian who picked it up (from its authorization, even if revoked since).
async function relationshipOf(pickup: PickupInstance): Promise<string | null> {
    if (!pickup.guardianId) return null;
    const authorization = await Authorization.findOne({
        where: { studentId: pickup.studentId, guardianId: pickup.guardianId },
        attributes: ['relationship'],
        order: [['createdAt', 'DESC']],
    });
    return authorization?.relationship ?? null;
}

// Same rules as the EXIT notices: the school shows photos and, if a registered guardian picked the student up, it
// authorized its photo to be shown to the other guardians (always shown to that guardian itself).
async function visiblePhotoUrl(pickup: PickupInstance, viewer: GuardianInstance): Promise<string | null> {
    const settings = await SchoolSettings.findByPk(pickup.schoolId, { attributes: ['notificationShowsPhoto'] });
    if (!(settings?.notificationShowsPhoto ?? true)) return null;
    if (pickup.guardian && pickup.guardianId !== viewer.id && !pickup.guardian.imageUseAuthorized) return null;
    return (await photoUrls([pickup])).get(pickup.id) ?? null;
}

// GET /api/guardian-portal/students/:studentId/status (any guardian currently linked to the student).
// PICKED_UP once picked up today; otherwise, on a day with classes, IN_SCHOOL from the entry time (or its arrival, if
// earlier) until the exit time and PENDING_PICKUP after it; OUT_OF_SCHEDULE before the entry time or without classes.
export async function getStatus(studentId: string, user?: UserInstance): Promise<StudentStatus> {
    const { guardian, student } = await findLink(studentId, user, { tutorOnly: false });
    const now = new Date();
    const today = limaIsoDate(now);
    const dayStart = limaDayStart(today)!;

    const [schedule, arrival, pickup, authorizations] = await Promise.all([
        scheduleToday(student, today),
        Arrival.findOne({ where: { studentId: student.id, occurredAt: { [Op.gte]: dayStart } }, order: [['occurredAt', 'ASC']] }),
        pickupToday(student.id, dayStart),
        Authorization.findAll({
            where: {
                studentId: student.id,
                revokedAt: null,
                canPickUp: true,
                [Op.or]: [{ validUntil: null }, { validUntil: { [Op.gte]: today } }],
            },
            include: [{
                model: Guardian,
                as: 'guardian',
                required: true,
                attributes: ['id', 'name'],
                include: [{ model: FaceEnrollment, as: 'faceEnrollment', attributes: ['id'] }],
            }],
            order: [['isPrimaryGuardian', 'DESC'], [{ model: Guardian, as: 'guardian' }, 'name', 'ASC']],
        }),
    ]);

    let status: StudentStatusKind;
    const time = limaTime(now);
    if (pickup) status = 'PICKED_UP';
    else if (!schedule) status = 'OUT_OF_SCHEDULE';
    else if (time >= schedule.exitTime) status = 'PENDING_PICKUP';
    else if (time >= schedule.entryTime || arrival) status = 'IN_SCHOOL';
    else status = 'OUT_OF_SCHEDULE';

    return {
        student: studentData(student),
        date: today,
        entryTime: schedule?.entryTime ?? null,
        exitTime: schedule?.exitTime ?? null,
        arrivalTime: arrival ? limaTime(arrival.occurredAt) : null,
        status,
        statusLabel: STATUS_LABELS[status],
        pickupPersons: authorizations.map((authorization) => ({
            guardianId: authorization.guardian!.id,
            name: authorization.guardian!.name,
            relationship: authorization.relationship,
            type: authorization.isPrimaryGuardian ? 'TUTOR' : 'AUTHORIZED',
            hasFaceEnrollment: Boolean(authorization.guardian!.faceEnrollment),
        })),
        pickup: pickup ? {
            pickupId: pickup.id,
            pickedUpBy: pickup.pickedUpBy,
            guardianId: pickup.guardianId,
            relationship: await relationshipOf(pickup),
            occurredAt: pickup.occurredAt.toISOString(),
            time: limaTime(pickup.occurredAt),
            photoUrl: await visiblePhotoUrl(pickup, guardian),
        } : null,
    };
}

// How the pickup was validated: at a station by face recognition, with a temporary code, or by the door staff
// (ID document, manual, or the student left alone).
function validationOf(method: ValidationMethod): { validation: PickupValidation; validationLabel: string } {
    if (method === 'FACE') return { validation: 'STATION', validationLabel: 'En estación' };
    if (method === 'CODE') return { validation: 'CODE', validationLabel: 'Por código' };
    return { validation: 'MANUAL', validationLabel: 'Manual' };
}

// GET /api/guardian-portal/students/:studentId/status/detail: detail of today's pickup, or 404 if not picked up yet.
export async function getStatusDetail(studentId: string, user?: UserInstance): Promise<StudentStatusDetail> {
    const { student } = await findLink(studentId, user, { tutorOnly: false });
    const pickup = await pickupToday(student.id, limaDayStart(limaIsoDate(new Date()))!);
    if (!pickup) throw new HttpError(404, 'El alumno aún no ha sido recogido hoy');

    return {
        pickupId: pickup.id,
        code: pickup.code,
        student: studentData(student),
        pickedUpBy: pickup.pickedUpBy,
        guardianId: pickup.guardianId,
        relationship: await relationshipOf(pickup),
        occurredAt: pickup.occurredAt.toISOString(),
        time: limaTime(pickup.occurredAt),
        method: pickup.method,
        ...validationOf(pickup.method),
        station: pickup.station ? { id: pickup.station.id, name: pickup.station.name, code: pickup.station.code } : null,
        school: pickup.school?.name ?? '',
    };
}

// ---- Rectification

// POST /api/guardian-portal/students/:studentId/pickups/:pickupId/rectify (tutor only). authorized = true confirms
// who picked the student up; false disputes it: a GUARDIAN_DISPUTED alert is raised for the school, linked to the
// pickup (and so to its photo). Either way the answer is saved in the guardian's EXIT notice of that pickup, if any.
export async function rectifyPickup(studentId: string, pickupId: string, input: PickupRectifyInput, user?: UserInstance) {
    const { guardian, student } = await findLink(studentId, user, { tutorOnly: true });
    if (input.authorized === undefined) throw new HttpError(400, 'authorized es obligatorio');
    const authorized = parseBoolean('authorized', input.authorized);
    const note = String(input.note ?? '').trim().replace(/\s+/g, ' ') || null;
    if (note && note.length > 150) throw new HttpError(400, 'note debe tener como máximo 150 caracteres');

    const pickup = isUuid(pickupId)
        ? await Pickup.findOne({ where: { id: pickupId, studentId: student.id, status: { [Op.ne]: 'DENIED' } } })
        : null;
    if (!pickup) throw new HttpError(404, 'Recojo no encontrado');
    const settings = await SchoolSettings.findByPk(pickup.schoolId, { attributes: ['disputeButtonEnabled'] });
    if (!authorized && !(settings?.disputeButtonEnabled ?? true)) throw new HttpError(403, 'El colegio no permite reportar recojos');

    let alertId: string | null = null;
    if (!authorized) {
        const open = await Alert.findOne({ where: { pickupId: pickup.id, type: 'GUARDIAN_DISPUTED', resolvedAt: null }, attributes: ['id'] });
        if (open) throw new HttpError(409, 'Ya se reportó este recojo al colegio');
        const detail = `${guardian.name} reporta que ${pickup.pickedUpBy} no está autorizado a recoger a ` +
            `${student.firstName} ${student.lastName} (recojo ${pickup.code})${note ? `: ${note}` : ''}`;
        const alert = await Alert.create({
            schoolId: pickup.schoolId,
            type: 'GUARDIAN_DISPUTED',
            studentId: student.id,
            pickupId: pickup.id,
            detail: detail.slice(0, 300),
        });
        alertId = alert.id;
    }

    await Notification.update(
        { response: authorized ? 'CONFIRMED' : 'DISPUTED', respondedAt: new Date() },
        { where: { pickupId: pickup.id, guardianId: guardian.id, type: 'EXIT' } },
    );
    return { pickupId: pickup.id, authorized, alertId };
}

// ---- Temporary pickup code

// POST /api/guardian-portal/students/:studentId/pickup-codes. When none of the authorized adults can go, the guardian
// creates a code for one person (name + document) valid 12 hours; that person shows it at the door with its ID and
// the code stops working once the pickup is registered. Follows "SchoolSettings": codeEnabled, codeIssuer
// (PRIMARY_GUARDIANS = tutors only, ALL_GUARDIANS = any guardian linked to the student) and codesPerStudentPerDay.
export async function createPickupCode(studentId: string, input: PickupCodeRequest, user?: UserInstance): Promise<PickupCodeCreated> {
    const { guardian, authorization, student } = await findLink(studentId, user, { tutorOnly: false });
    const settings = await SchoolSettings.findByPk(student.schoolId, { attributes: ['codeEnabled', 'codeIssuer', 'codesPerStudentPerDay'] });
    if (!(settings?.codeEnabled ?? true)) throw new HttpError(403, 'El colegio no permite códigos de recojo');
    if ((settings?.codeIssuer ?? 'PRIMARY_GUARDIANS') === 'PRIMARY_GUARDIANS' && !authorization.isPrimaryGuardian) {
        throw new HttpError(403, 'Solo los tutores pueden generar códigos de recojo');
    }

    const recipientName = parseRequiredText('recipientName', input.recipientName, 120);
    const recipientDocumentTypeId = String(input.recipientDocumentTypeId ?? '').trim();
    if (!isUuid(recipientDocumentTypeId)) throw new HttpError(400, 'recipientDocumentTypeId inválido');
    const recipientDocument = normalizeDocument(parseRequiredText('recipientDocument', input.recipientDocument, 12));
    await checkGuardianDocument({ documentTypeId: recipientDocumentTypeId, document: recipientDocument });

    const perDay = settings?.codesPerStudentPerDay ?? 1;
    const createdToday = await PickupCode.count({
        where: { studentId: student.id, createdAt: { [Op.gte]: limaDayStart(limaIsoDate(new Date()))! }, status: { [Op.ne]: 'REVOKED' } },
    });
    if (createdToday >= perDay) throw new HttpError(409, `Ya se generó el máximo de códigos de recojo de hoy para el alumno (${perDay})`);

    const { code, pickupCode } = await insertPickupCode({
        schoolId: student.schoolId,
        studentId: student.id,
        requestedById: guardian.id,
        recipientName,
        recipientDocumentTypeId,
        recipientDocument,
    });
    return { id: pickupCode.id, code, recipientName, recipientDocument, expiresAt: pickupCode.expiresAt.toISOString() };
}

// ---- Face enrollment

// Creates or replaces (re-enrollment) the face enrollment of a guardian through the enrollment module, with the same
// body as POST /api/enrollments without `person` (fixed here).
async function saveEnrollment(guardian: GuardianInstance, input: EnrollmentInput, user: UserInstance): Promise<{ id: string; created: boolean }> {
    const body: EnrollmentInput = { ...input, person: { kind: 'GUARDIAN', id: guardian.id }, schoolId: undefined };
    const current = await FaceEnrollment.findOne({ where: { guardianId: guardian.id }, attributes: ['id'] });
    if (current) {
        await enrollmentService.update(current.id, body, user);
        return { id: current.id, created: false };
    }
    return { id: await enrollmentService.create(body, user), created: true };
}

// PUT /api/guardian-portal/me/enrollment. The guardian's own face. Requires its biometric consent: already given
// (biometricConsent in PUT /me) or sent here (consent = true / consentAt), which also records it.
export async function saveOwnEnrollment(input: EnrollmentInput, user?: UserInstance) {
    const guardian = await findOwnGuardian(user);
    const body = { ...input };
    if (body.consent === undefined && body.consentAt === undefined && guardian.consentSignedAt) {
        body.consentAt = guardian.consentSignedAt.toISOString();
    }
    return saveEnrollment(guardian, body, user!);
}

// PUT /api/guardian-portal/students/:studentId/guardians/:guardianId/enrollment (tutor only). The face of an authorized
// adult of the student who has no account of its own (one with an account enrolls itself). The body must carry that
// person's consent (consent = true / consentAt).
export async function saveGuardianEnrollment(studentId: string, guardianId: string, input: EnrollmentInput, user?: UserInstance) {
    const { student } = await findLink(studentId, user, { tutorOnly: true });
    const authorization = isUuid(guardianId)
        ? await Authorization.findOne({
            where: { studentId: student.id, guardianId, revokedAt: null },
            include: [{ model: Guardian, as: 'guardian', required: true }],
        })
        : null;
    if (!authorization?.guardian) throw new HttpError(404, 'Persona no encontrada para el estudiante');
    if (authorization.isPrimaryGuardian) throw new HttpError(403, 'Cada tutor registra su propio rostro');
    if (authorization.guardian.userId) throw new HttpError(403, 'La persona tiene su propia cuenta: debe registrar su rostro ella misma');
    return saveEnrollment(authorization.guardian, input, user!);
}
