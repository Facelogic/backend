import { Op, type Transaction } from "sequelize";
import {
    Alert,
    Arrival,
    Authorization,
    Classroom,
    DocumentType,
    FaceEnrollment,
    Guardian,
    Notification,
    Pickup,
    PickupCode,
    PickupReview,
    Schedule,
    School,
    SchoolSettings,
    sequelize,
    Station,
    Student,
} from "../../db/models/index.ts";
import { CodeStatus, type ValidationMethod } from "../../db/models/enums.ts";
import { checkGuardianDocument, normalizeDocument, parseRequiredText } from "../../helper/guardian.helper.ts";
import { DEFAULT_CODE_VALIDITY, insertPickupCode, pickupCodeExpiry } from "../../helper/pickup-code.helper.ts";
import type { AlertInstance } from "../../interfaces/models/alert.interface.ts";
import type { AuthorizationInstance } from "../../interfaces/models/authorization.interface.ts";
import type { GuardianInstance } from "../../interfaces/models/guardian.interface.ts";
import type { PickupCodeInstance } from "../../interfaces/models/pickup-code.interface.ts";
import type { PickupReviewInstance } from "../../interfaces/models/pickup-review.interface.ts";
import type { PickupInstance } from "../../interfaces/models/pickup.interface.ts";
import type { StudentInstance } from "../../interfaces/models/student.interface.ts";
import type { UserInstance } from "../../interfaces/models/user.interface.ts";
import type { EnrollmentInput } from "../../interfaces/enrollment.interface.ts";
import type {
    PickupCodeCreated,
    PickupCodeItem,
    PickupCodeRequest,
    PickupRecognition,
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
//   - create a temporary pickup code for someone else when none of the authorized adults can go, list and revoke them;
//   - save its own face enrollment, and that of the authorized adults it added.

// ---- Access

export interface Link {
    guardian: GuardianInstance;
    authorization: AuthorizationInstance;
    student: StudentInstance;
}

const DAY_MS = 24 * 60 * 60 * 1000;
// Codes listed by GET /pickup-codes.
const CODE_HISTORY_DAYS = 30;

const isCurrent = (validUntil: string | null, today: string) => validUntil === null || validUntil >= today;

export async function findOwnGuardian(user?: UserInstance): Promise<GuardianInstance> {
    if (!user) throw new HttpError(401, 'No autenticado');
    const guardian = await Guardian.findOne({ where: { userId: user.id } });
    if (!guardian) throw new HttpError(404, 'La cuenta no está vinculada a un tutor');
    return guardian;
}

// The guardian's current link with an active student (with its classroom), or 404. With tutorOnly, it must be its tutor.
export async function findLink(studentId: string, user: UserInstance | undefined, { tutorOnly }: { tutorOnly: boolean }): Promise<Link> {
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

export const studentData = (student: StudentInstance) => ({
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
export async function scheduleToday(student: StudentInstance, today: string): Promise<{ entryTime: string; exitTime: string } | null> {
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
export async function relationshipOf(pickup: PickupInstance): Promise<string | null> {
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
export async function visiblePhotoUrl(pickup: PickupInstance, viewer: GuardianInstance): Promise<string | null> {
    const settings = await SchoolSettings.findByPk(pickup.schoolId, { attributes: ['notificationShowsPhoto'] });
    if (!(settings?.notificationShowsPhoto ?? true)) return null;
    if (pickup.guardian && pickup.guardianId !== viewer.id && !pickup.guardian.imageUseAuthorized) return null;
    return (await photoUrls([pickup])).get(pickup.id) ?? null;
}

// The report of a pickup the school hasn't resolved yet, if any.
const openDispute = (pickupId: string, transaction?: Transaction) => Alert.findOne({
    where: { pickupId, type: 'GUARDIAN_DISPUTED', resolvedAt: null },
    attributes: ['id'],
    ...(transaction && { transaction, lock: transaction.LOCK.UPDATE }),
});

// Whether the guardian reported the pickup and then corrected it while its report is still open: only it can dispute
// the pickup again, and that same report is kept.
const correctedDispute = (open: AlertInstance | null, review: PickupReviewInstance | null) =>
    Boolean(open && review?.authorized && review.alertId === open.id);

// The logged-in guardian's answer to "¿lo reconoces?" about a pickup. canAnswer: it is the student's tutor (it can
// recognize the person at any time). canDispute: also, the school has disputeButtonEnabled and there is no open report.
async function recognitionOf(pickup: PickupInstance, guardian: GuardianInstance, isTutor: boolean): Promise<PickupRecognition> {
    const [review, settings, open] = await Promise.all([
        PickupReview.findOne({
            where: { pickupId: pickup.id, guardianId: guardian.id },
            include: [{ model: Alert, as: 'alert', attributes: ['id', 'resolvedAt', 'note'] }],
        }),
        SchoolSettings.findByPk(pickup.schoolId, { attributes: ['disputeButtonEnabled'] }),
        openDispute(pickup.id),
    ]);
    const canAnswer = isTutor && pickup.status !== 'DENIED';
    return {
        answer: review ? (review.authorized ? 'CONFIRMED' : 'DISPUTED') : null,
        recognized: review ? review.authorized : null,
        note: review?.note ?? null,
        answeredAt: review ? review.updatedAt.toISOString() : null,
        alert: review?.alert ? {
            id: review.alert.id,
            status: review.alert.resolvedAt ? 'RESOLVED' : 'OPEN',
            resolvedAt: review.alert.resolvedAt ? review.alert.resolvedAt.toISOString() : null,
            schoolNote: review.alert.note,
        } : null,
        canAnswer,
        canDispute: canAnswer && (settings?.disputeButtonEnabled ?? true) && (!open || correctedDispute(open, review)),
    };
}

// GET /api/guardian-portal/students/:studentId/status (any guardian currently linked to the student).
// PICKED_UP once picked up today; otherwise only an arrival registered today puts the student in school: IN_SCHOOL
// until the exit time and PENDING_PICKUP after it. Without an arrival (whatever the time), OUT_OF_SCHEDULE.
export async function getStatus(studentId: string, user?: UserInstance): Promise<StudentStatus> {
    const { guardian, authorization, student } = await findLink(studentId, user, { tutorOnly: false });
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
    else if (!arrival) status = 'OUT_OF_SCHEDULE';
    else if (schedule && time >= schedule.exitTime) status = 'PENDING_PICKUP';
    else status = 'IN_SCHOOL';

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
            recognition: await recognitionOf(pickup, guardian, authorization.isPrimaryGuardian),
        } : null,
    };
}

// How the pickup was validated: at a station by face recognition, with a temporary code, or by the door staff
// (ID document, manual, or the student left alone).
export function validationOf(method: ValidationMethod): { validation: PickupValidation; validationLabel: string } {
    if (method === 'FACE') return { validation: 'STATION', validationLabel: 'En estación' };
    if (method === 'CODE') return { validation: 'CODE', validationLabel: 'Por código' };
    return { validation: 'MANUAL', validationLabel: 'Manual' };
}

// GET /api/guardian-portal/students/:studentId/status/detail: detail of today's pickup, or 404 if not picked up yet.
export async function getStatusDetail(studentId: string, user?: UserInstance): Promise<StudentStatusDetail> {
    const { guardian, authorization, student } = await findLink(studentId, user, { tutorOnly: false });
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
        recognition: await recognitionOf(pickup, guardian, authorization.isPrimaryGuardian),
    };
}

// ---- Rectification

// POST /api/guardian-portal/students/:studentId/pickups/:pickupId/rectify (tutor only): the answer to "¿lo reconoces?".
// authorized = true confirms who picked the student up; false disputes it: a GUARDIAN_DISPUTED alert is raised for the
// school, linked to the pickup (and so to its photo). The answer is saved in "PickupReview" (one per guardian and
// pickup, returned by /status and /status/detail) and in the guardian's EXIT notice of that pickup, if any.
// Any tutor can answer true while a report is open: the alert stays open, since only the school closes it, and shows
// the correction (see alert.service). The guardian that reported keeps its alertId.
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

    const respondedAt = new Date();
    const alertId = await sequelize.transaction(async (transaction) => {
        const open = await openDispute(pickup.id, transaction);
        const previous = await PickupReview.findOne({ where: { pickupId: pickup.id, guardianId: guardian.id }, transaction });
        if (!authorized && open && !correctedDispute(open, previous)) throw new HttpError(409, 'Ya se reportó este recojo al colegio');

        let alertId = previous?.alertId ?? null;
        if (!authorized && !open) {
            const detail = `${guardian.name} reporta que ${pickup.pickedUpBy} no está autorizado a recoger a ` +
                `${student.firstName} ${student.lastName} (recojo ${pickup.code})${note ? `: ${note}` : ''}`;
            const alert = await Alert.create({
                schoolId: pickup.schoolId,
                type: 'GUARDIAN_DISPUTED',
                studentId: student.id,
                pickupId: pickup.id,
                detail: detail.slice(0, 300),
            }, { transaction });
            alertId = alert.id;
        }

        const [review] = await PickupReview.findOrCreate({
            where: { pickupId: pickup.id, guardianId: guardian.id },
            defaults: { pickupId: pickup.id, guardianId: guardian.id, authorized, note, alertId },
            transaction,
        });
        review.set({ authorized, note, alertId });
        // Saved even if the answer is the same: updatedAt tells the school when it was given.
        review.changed('updatedAt', true);
        await review.save({ transaction });
        // Answering also means the notice was read.
        await Notification.update(
            { openedAt: respondedAt },
            { where: { pickupId: pickup.id, guardianId: guardian.id, type: 'EXIT', openedAt: null }, transaction },
        );
        await Notification.update(
            { response: authorized ? 'CONFIRMED' : 'DISPUTED', respondedAt },
            { where: { pickupId: pickup.id, guardianId: guardian.id, type: 'EXIT' }, transaction },
        );
        return alertId;
    });
    return { pickupId: pickup.id, authorized, alertId };
}

// ---- Temporary pickup code

// POST /api/guardian-portal/students/:studentId/pickup-codes. When none of the authorized adults can go, the guardian
// creates a code for one person (name + document) valid for the school's codeValidity; that person shows it at the door with its ID and
// the code stops working once the pickup is registered. Follows "SchoolSettings": codeEnabled, codeIssuer
// (PRIMARY_GUARDIANS = tutors only, ALL_GUARDIANS = any guardian linked to the student) and codesPerStudentPerDay.
export async function createPickupCode(studentId: string, input: PickupCodeRequest, user?: UserInstance): Promise<PickupCodeCreated> {
    const { guardian, authorization, student } = await findLink(studentId, user, { tutorOnly: false });
    const settings = await SchoolSettings.findByPk(student.schoolId, { attributes: ['codeEnabled', 'codeIssuer', 'codesPerStudentPerDay', 'codeValidity'] });
    if (!(settings?.codeEnabled ?? true)) throw new HttpError(403, 'El colegio no permite códigos de recojo');
    if ((settings?.codeIssuer ?? 'PRIMARY_GUARDIANS') === 'PRIMARY_GUARDIANS' && !authorization.isPrimaryGuardian) {
        throw new HttpError(403, 'Solo los tutores pueden generar códigos de recojo');
    }
    const now = new Date();
    const expiresAt = pickupCodeExpiry(settings?.codeValidity ?? DEFAULT_CODE_VALIDITY, now);

    const recipientName = parseRequiredText('recipientName', input.recipientName, 120);
    const recipientDocumentTypeId = String(input.recipientDocumentTypeId ?? '').trim();
    if (!isUuid(recipientDocumentTypeId)) throw new HttpError(400, 'recipientDocumentTypeId inválido');
    const recipientDocument = normalizeDocument(parseRequiredText('recipientDocument', input.recipientDocument, 12));
    await checkGuardianDocument({ documentTypeId: recipientDocumentTypeId, document: recipientDocument });

    const perDay = settings?.codesPerStudentPerDay ?? 1;
    const createdToday = await PickupCode.count({
        where: { studentId: student.id, createdAt: { [Op.gte]: limaDayStart(limaIsoDate(now))! }, status: { [Op.ne]: 'REVOKED' } },
    });
    if (createdToday >= perDay) throw new HttpError(409, `Ya se generó el máximo de códigos de recojo de hoy para el alumno (${perDay})`);

    const { code, pickupCode } = await insertPickupCode({
        schoolId: student.schoolId,
        studentId: student.id,
        requestedById: guardian.id,
        recipientName,
        recipientDocumentTypeId,
        recipientDocument,
        expiresAt,
    });
    return { id: pickupCode.id, code, recipientName, recipientDocument, expiresAt: pickupCode.expiresAt.toISOString() };
}

// A VALID code past its expiresAt is shown as EXPIRED (the row is only updated when someone tries to use it).
const codeStatus = (pickupCode: PickupCodeInstance, now: Date) =>
    pickupCode.status === 'VALID' && pickupCode.expiresAt <= now ? 'EXPIRED' : pickupCode.status;

// Tutors can revoke any code of the student; any other guardian only the ones it created.
const canRevoke = (pickupCode: PickupCodeInstance, link: Link, now: Date) =>
    codeStatus(pickupCode, now) === 'VALID' && (link.authorization.isPrimaryGuardian || pickupCode.requestedById === link.guardian.id);

function toCodeItem(pickupCode: PickupCodeInstance, link: Link, now: Date): PickupCodeItem {
    return {
        id: pickupCode.id,
        recipientName: pickupCode.recipientName,
        recipientDocumentTypeId: pickupCode.recipientDocumentTypeId,
        recipientDocumentType: pickupCode.recipientDocumentType?.name ?? null,
        recipientDocument: pickupCode.recipientDocument,
        requestedBy: pickupCode.requestedBy ? { guardianId: pickupCode.requestedBy.id, name: pickupCode.requestedBy.name } : null,
        createdByMe: pickupCode.requestedById === link.guardian.id,
        createdAt: pickupCode.createdAt.toISOString(),
        expiresAt: pickupCode.expiresAt.toISOString(),
        status: codeStatus(pickupCode, now),
        usedAt: pickupCode.usedAt ? pickupCode.usedAt.toISOString() : null,
        pickupId: pickupCode.pickup?.id ?? null,
        canRevoke: canRevoke(pickupCode, link, now),
    };
}

const CODE_INCLUDE = [
    { model: DocumentType, as: 'recipientDocumentType', attributes: ['name'] },
    { model: Guardian, as: 'requestedBy', attributes: ['id', 'name'] },
    { model: Pickup, as: 'pickup', attributes: ['id'] },
];

// GET /api/guardian-portal/students/:studentId/pickup-codes?status=VALID. Temporary codes of the student, newest first
// (the last 30 days). The code itself isn't returned: only its hash is stored (it was shown once, when created).
export async function listPickupCodes(studentId: string, filters: { status?: unknown }, user?: UserInstance): Promise<PickupCodeItem[]> {
    const link = await findLink(studentId, user, { tutorOnly: false });
    const status = String(filters.status ?? '').trim().toUpperCase();
    if (status && !(CodeStatus as readonly string[]).includes(status)) {
        throw new HttpError(400, `status debe ser uno de ${CodeStatus.join(', ')}`);
    }
    const now = new Date();
    const codes = await PickupCode.findAll({
        where: { studentId: link.student.id, createdAt: { [Op.gte]: new Date(now.getTime() - CODE_HISTORY_DAYS * DAY_MS) } },
        include: CODE_INCLUDE,
        order: [['createdAt', 'DESC']],
    });
    return codes
        .map((pickupCode) => toCodeItem(pickupCode, link, now))
        .filter((item) => !status || item.status === status);
}

// DELETE /api/guardian-portal/students/:studentId/pickup-codes/:codeId. Revokes a code that is still valid: it stops
// working at the door (REVOKED). It no longer counts for codesPerStudentPerDay.
export async function revokePickupCode(studentId: string, codeId: string, user?: UserInstance): Promise<PickupCodeItem> {
    const link = await findLink(studentId, user, { tutorOnly: false });
    const pickupCode = isUuid(codeId)
        ? await PickupCode.findOne({ where: { id: codeId, studentId: link.student.id }, include: CODE_INCLUDE })
        : null;
    if (!pickupCode) throw new HttpError(404, 'Código de recojo no encontrado');
    const now = new Date();
    const current = codeStatus(pickupCode, now);
    if (current !== 'VALID') {
        const reasons: Record<string, string> = { USED: 'ya fue utilizado', EXPIRED: 'ya venció', REVOKED: 'ya fue anulado' };
        throw new HttpError(409, `El código ${reasons[current] ?? 'no está vigente'}`);
    }
    if (!canRevoke(pickupCode, link, now)) throw new HttpError(403, 'Solo puedes anular los códigos que generaste');

    // Guarded so it can't revoke a code used at the door in the meantime.
    const [revoked] = await PickupCode.update(
        { status: 'REVOKED' },
        { where: { id: pickupCode.id, status: 'VALID', expiresAt: { [Op.gt]: now } } },
    );
    if (!revoked) throw new HttpError(409, 'El código ya no está vigente');
    await pickupCode.reload({ include: CODE_INCLUDE });
    return toCodeItem(pickupCode, link, now);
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
