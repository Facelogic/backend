import { Op, type Transaction } from "sequelize";
import { ArrivalMethod } from "../../db/models/enums.ts";
import { Arrival, Authorization, Classroom, Guardian, Notification, Pickup, SchoolSettings, sequelize, Station, Student } from "../../db/models/index.ts";
import { normalizeDocument } from "../../helper/guardian.helper.ts";
import { deliverMessages, PENDING_REASON, type MessageSource } from "../../helper/notification-message.helper.ts";
import { isSuperadmin, resolveSchoolId } from "../../helper/school-scope.helper.ts";
import type { StationArrival, StationArrivalInput } from "../../interfaces/arrival.interface.ts";
import type { ArrivalInstance } from "../../interfaces/models/arrival.interface.ts";
import type { StudentInstance } from "../../interfaces/models/student.interface.ts";
import type { UserInstance } from "../../interfaces/models/user.interface.ts";
import { limaDayStart, limaIsoDate, limaTime } from "../../utils/date.util.ts";
import HttpError from "../../utils/http-error.ts";
import { isUuid } from "../../utils/text.util.ts";

const DAY_MS = 24 * 60 * 60 * 1000;
// Clock skew tolerated for an occurredAt sent by a station.
const MAX_FUTURE_MS = 5 * 60 * 1000;

const text = (raw: unknown) => String(raw ?? '').trim();

function parseUuid(field: string, raw: unknown): string | null {
    const value = text(raw);
    if (value && !isUuid(value)) throw new HttpError(400, `${field} inválido`);
    return value || null;
}

function parseOccurredAt(raw: unknown): Date {
    if (!text(raw)) return new Date();
    const date = new Date(text(raw));
    if (Number.isNaN(date.getTime())) throw new HttpError(400, 'occurredAt debe ser una fecha ISO 8601 válida');
    if (date.getTime() > Date.now() + MAX_FUTURE_MS) throw new HttpError(400, 'occurredAt no puede ser una fecha futura');
    return date;
}

// MANUAL is not for stations: they read the badge or the document.
function parseMethod(raw: unknown): ArrivalMethod {
    const method = (text(raw).toUpperCase() || 'QR') as ArrivalMethod;
    if (method !== 'QR' && method !== 'NATIONAL_ID') throw new HttpError(400, 'method debe ser uno de QR, NATIONAL_ID');
    return method;
}

// Active student of the school with that badge code (QR) or document (NATIONAL_ID, only if the school allows it).
async function findStudent(schoolId: string, method: ArrivalMethod, input: StationArrivalInput, allowNationalId: boolean): Promise<StudentInstance> {
    const badgeCode = text(input.badgeCode).toUpperCase();
    const document = normalizeDocument(input.document);
    if (method === 'QR' && !badgeCode) throw new HttpError(400, 'badgeCode es obligatorio');
    if (method === 'NATIONAL_ID') {
        if (!allowNationalId) throw new HttpError(403, 'El colegio no permite registrar la entrada con el documento');
        if (!document) throw new HttpError(400, 'document es obligatorio');
    }
    const student = await Student.findOne({
        where: { schoolId, active: true, ...(method === 'QR' ? { badgeCode } : { document }) },
        include: [{ model: Classroom, as: 'classroom', attributes: ['grade', 'section'] }],
    });
    if (!student) throw new HttpError(404, 'Estudiante no encontrado');
    return student;
}

// Authorizations of the student that are current today (not revoked nor past validUntil).
const currentAuthorization = (studentId: string) => ({
    studentId,
    revokedAt: null,
    [Op.or]: [{ validUntil: null }, { validUntil: { [Op.gte]: limaIsoDate(new Date()) } }],
});

// Who dropped the student off: the text sent, or the name of the guardian the station recognized.
async function parseDroppedOffBy(studentId: string, input: StationArrivalInput): Promise<string | null> {
    const name = text(input.droppedOffBy);
    if (name.length > 120) throw new HttpError(400, 'droppedOffBy debe tener como máximo 120 caracteres');
    const guardianId = parseUuid('guardianId', input.guardianId);
    if (!guardianId) return name || null;
    const authorization = await Authorization.findOne({
        where: { ...currentAuthorization(studentId), guardianId },
        include: [{ model: Guardian, as: 'guardian', attributes: ['name'], required: true }],
    });
    if (!authorization) throw new HttpError(400, 'El apoderado no está vinculado al estudiante');
    return name || authorization.guardian!.name;
}

// The arrival of the same stay: one of that Lima day without an exit between both moments. Without it, the badge read
// twice (or an event resent by the station) would be recorded as another arrival.
async function findSameStay(studentId: string, occurredAt: Date, transaction: Transaction): Promise<ArrivalInstance | null> {
    const dayStart = limaDayStart(limaIsoDate(occurredAt))!;
    const sameDay = { [Op.gte]: dayStart, [Op.lt]: new Date(dayStart.getTime() + DAY_MS) };
    const [arrivals, exits] = await Promise.all([
        Arrival.findAll({ where: { studentId, occurredAt: sameDay }, order: [['occurredAt', 'ASC']], transaction }),
        Pickup.findAll({
            where: { studentId, occurredAt: sameDay, status: { [Op.ne]: 'DENIED' } },
            attributes: ['occurredAt'],
            transaction,
        }),
    ]);
    const at = occurredAt.getTime();
    return arrivals.find((arrival) => {
        const other = arrival.occurredAt.getTime();
        return !exits.some((exit) => {
            const left = exit.occurredAt.getTime();
            return left >= Math.min(at, other) && left <= Math.max(at, other);
        });
    }) ?? null;
}

// POST /api/arrivals/station: arrival of a student recorded by a station, identified by its badge (QR) or document.
// The guardians that receive notifications get an ARRIVAL notice when the school has notifyArrival, unless the event
// is from a previous day (sent late by a station that was offline). Safe to repeat: see findSameStay.
export async function createFromStation(input: StationArrivalInput, currentUser?: UserInstance): Promise<StationArrival> {
    const stationId = parseUuid('stationId', input.stationId);
    if (!stationId) throw new HttpError(400, 'stationId es obligatorio');
    const station = await Station.findByPk(stationId, { attributes: ['id', 'schoolId'] });
    // A SUPERADMIN has no school: the station's is used.
    const schoolId = resolveSchoolId(currentUser, isSuperadmin(currentUser!) ? station?.schoolId : undefined);
    if (!station || station.schoolId !== schoolId) throw new HttpError(400, 'Estación no encontrada en el colegio');

    const settings = await SchoolSettings.findByPk(schoolId, { attributes: ['notifyArrival', 'allowNationalId'] });
    const method = parseMethod(input.method);
    const occurredAt = parseOccurredAt(input.occurredAt);
    const student = await findStudent(schoolId, method, input, settings?.allowNationalId ?? true);
    const droppedOffBy = await parseDroppedOffBy(student.id, input);
    const notifies = (settings?.notifyArrival ?? true) && limaIsoDate(occurredAt) === limaIsoDate(new Date());

    // Messages recorded with the arrival, sent once it commits.
    const outbox: { guardianId: string; source: MessageSource }[] = [];
    const { arrival, alreadyRegistered } = await sequelize.transaction(async (transaction) => {
        // Serializes the arrivals of the student, so two simultaneous reads don't record it twice.
        await Student.findByPk(student.id, { attributes: ['id'], transaction, lock: transaction.LOCK.UPDATE });
        const existing = await findSameStay(student.id, occurredAt, transaction);
        if (existing) return { arrival: existing, alreadyRegistered: true };

        const arrival = await Arrival.create({ schoolId, stationId, studentId: student.id, occurredAt, method, droppedOffBy }, { transaction });
        if (notifies) {
            const recipients = await Authorization.findAll({
                where: { ...currentAuthorization(student.id), receivesNotifications: true },
                attributes: ['guardianId'],
                transaction,
            });
            const sentAt = new Date();
            const rows = await Notification.bulkCreate([...new Set(recipients.map((a) => a.guardianId))].map((guardianId) => ({
                schoolId,
                studentId: student.id,
                guardianId,
                type: 'ARRIVAL' as const,
                sentAt,
                delivered: false,
                undeliveredReason: PENDING_REASON,
            })), { transaction, returning: true });
            rows.forEach((row) => outbox.push({
                guardianId: row.guardianId,
                source: {
                    id: row.id,
                    type: 'ARRIVAL',
                    attemptNumber: 1,
                    student: { id: student.id, firstName: student.firstName, lastName: student.lastName },
                },
            }));
        }
        return { arrival, alreadyRegistered: false };
    });
    await deliverMessages(outbox);

    return {
        id: arrival.id,
        alreadyRegistered,
        occurredAt: arrival.occurredAt.toISOString(),
        time: limaTime(arrival.occurredAt),
        method: arrival.method,
        droppedOffBy: arrival.droppedOffBy,
        student: {
            id: student.id,
            firstName: student.firstName,
            lastName: student.lastName,
            grade: student.classroom?.grade ?? null,
            section: student.classroom?.section ?? null,
        },
        notifiedGuardians: outbox.length,
    };
}
