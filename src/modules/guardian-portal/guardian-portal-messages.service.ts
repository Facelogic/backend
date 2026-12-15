import { Op, type WhereOptions } from "sequelize";
import { NotificationType } from "../../db/models/enums.ts";
import { Authorization, Guardian, Notification, Pickup, PickupReview, SchoolSettings, Station, Student } from "../../db/models/index.ts";
import { messageText } from "../../helper/notification-message.helper.ts";
import type {
    GuardianMessage,
    PickupHistoryItem,
    UnauthorizedAttemptItem,
} from "../../interfaces/guardian-portal.interface.ts";
import type { NotificationAttributes, NotificationInstance } from "../../interfaces/models/notification.interface.ts";
import type { PickupAttributes, PickupInstance } from "../../interfaces/models/pickup.interface.ts";
import type { UserInstance } from "../../interfaces/models/user.interface.ts";
import { limaDayStart, limaInstant, limaIsoDate, limaTime } from "../../utils/date.util.ts";
import HttpError from "../../utils/http-error.ts";
import { parsePagination, toPaginated, type Paginated, type PaginationQuery } from "../../utils/pagination.util.ts";
import { parseBoolean } from "../../utils/parse.util.ts";
import { isUuid } from "../../utils/text.util.ts";
import { photoUrls } from "../pickup/pickup.service.ts";
import { DEFAULT_SETTINGS as REMINDER_DEFAULTS, totalReminders } from "../pickup-reminder/pickup-reminder.service.ts";
import { findLink, findOwnGuardian, scheduleToday, studentData, validationOf } from "./guardian-portal-student.service.ts";

// What the parents' app shows besides today's status:
//   - messages: the notices the guardian received (exit, unauthorized attempt, reminders), read / unread;
//   - reminders of a day for a student, and how the school sends them;
//   - pickup history and the unauthorized pickup attempts (DENIED pickups) of a student.

const DAY_MS = 24 * 60 * 60 * 1000;

function parseDay(field: string, raw: unknown): string | null {
    const text = String(raw ?? '').trim();
    if (!text) return null;
    if (!limaDayStart(text)) throw new HttpError(400, `${field} debe tener el formato yyyy-mm-dd`);
    return text;
}

// dateFrom / dateTo (yyyy-mm-dd, Lima, both included) -> occurredAt range.
function dateRange(filters: { dateFrom?: unknown; dateTo?: unknown }) {
    const from = parseDay('dateFrom', filters.dateFrom);
    const to = parseDay('dateTo', filters.dateTo);
    if (from && to && from > to) throw new HttpError(400, 'dateFrom no puede ser posterior a dateTo');
    if (!from && !to) return null;
    return {
        ...(from && { [Op.gte]: limaDayStart(from)! }),
        ...(to && { [Op.lt]: new Date(limaDayStart(to)!.getTime() + DAY_MS) }),
    };
}

// ---- Messages

export interface MessageFilters extends PaginationQuery {
    studentId?: unknown;
    type?: unknown;
    unread?: unknown;
}

function toMessage(notification: NotificationInstance): GuardianMessage {
    const student = notification.student!;
    const { title, body } = messageText({
        id: notification.id,
        type: notification.type,
        attemptNumber: notification.attemptNumber,
        student: { id: student.id, firstName: student.firstName, lastName: student.lastName },
        pickup: notification.pickup ?? null,
    });
    return {
        id: notification.id,
        type: notification.type,
        title,
        body,
        student: { id: student.id, firstName: student.firstName, lastName: student.lastName },
        pickupId: notification.pickupId,
        attemptNumber: notification.attemptNumber,
        sentAt: notification.sentAt.toISOString(),
        delivered: notification.delivered,
        channel: notification.channel,
        undeliveredReason: notification.undeliveredReason,
        withPhoto: notification.withPhoto,
        read: notification.openedAt !== null,
        openedAt: notification.openedAt ? notification.openedAt.toISOString() : null,
        response: notification.response,
        respondedAt: notification.respondedAt ? notification.respondedAt.toISOString() : null,
    };
}

// GET /api/guardian-portal/notifications?studentId&type&unread&page&pageSize. The guardian's messages, newest first,
// with the number of unread ones (all of them, regardless of the filters).
export async function listMessages(filters: MessageFilters, user?: UserInstance): Promise<Paginated<GuardianMessage> & { unread: number }> {
    const guardian = await findOwnGuardian(user);
    const { page, pageSize, limit, offset } = parsePagination(filters);
    const conditions: WhereOptions<NotificationAttributes>[] = [{ guardianId: guardian.id }];

    const studentId = String(filters.studentId ?? '').trim();
    if (studentId) {
        if (!isUuid(studentId)) throw new HttpError(400, 'studentId inválido');
        conditions.push({ studentId });
    }
    const type = String(filters.type ?? '').trim().toUpperCase();
    if (type) {
        if (!(NotificationType as readonly string[]).includes(type)) throw new HttpError(400, `type debe ser uno de ${NotificationType.join(', ')}`);
        conditions.push({ type: type as NotificationAttributes['type'] });
    }
    if (String(filters.unread ?? '').trim()) {
        conditions.push({ openedAt: parseBoolean('unread', filters.unread) ? null : { [Op.ne]: null } });
    }

    const [{ rows, count }, unread] = await Promise.all([
        Notification.findAndCountAll({
            where: { [Op.and]: conditions },
            include: [
                { model: Student, as: 'student', required: true, attributes: ['id', 'firstName', 'lastName'] },
                { model: Pickup, as: 'pickup', attributes: ['id', 'pickedUpBy', 'occurredAt'] },
            ],
            order: [['sentAt', 'DESC'], ['id', 'ASC']],
            limit,
            offset,
        }),
        Notification.count({ where: { guardianId: guardian.id, openedAt: null } }),
    ]);
    return { ...toPaginated(rows.map(toMessage), count, page, pageSize), unread };
}

// PUT /api/guardian-portal/notifications/:id/read. Idempotent: keeps the first openedAt.
export async function markMessageRead(id: string, user?: UserInstance): Promise<GuardianMessage> {
    const guardian = await findOwnGuardian(user);
    const notification = isUuid(id)
        ? await Notification.findOne({
            where: { id, guardianId: guardian.id },
            include: [
                { model: Student, as: 'student', required: true, attributes: ['id', 'firstName', 'lastName'] },
                { model: Pickup, as: 'pickup', attributes: ['id', 'pickedUpBy', 'occurredAt'] },
            ],
        })
        : null;
    if (!notification) throw new HttpError(404, 'Mensaje no encontrado');
    if (!notification.openedAt) await notification.update({ openedAt: new Date() });
    return toMessage(notification);
}

// PUT /api/guardian-portal/notifications/read-all { studentId? }. Returns how many were marked.
export async function markAllMessagesRead(input: { studentId?: unknown }, user?: UserInstance): Promise<{ updated: number }> {
    const guardian = await findOwnGuardian(user);
    const studentId = String(input.studentId ?? '').trim();
    if (studentId && !isUuid(studentId)) throw new HttpError(400, 'studentId inválido');
    const [updated] = await Notification.update(
        { openedAt: new Date() },
        { where: { guardianId: guardian.id, openedAt: null, ...(studentId && { studentId }) } },
    );
    return { updated };
}

// ---- Reminders

// GET /api/guardian-portal/students/:studentId/reminders?date=yyyy-mm-dd (default today). The pickup reminders of the
// student that day (one per reminder number, whoever received it) and the school's reminder settings; for today, also
// when the first one is due given today's exit time.
export async function listReminders(studentId: string, filters: { date?: unknown }, user?: UserInstance) {
    const { guardian, student } = await findLink(studentId, user, { tutorOnly: false });
    const today = limaIsoDate(new Date());
    const date = parseDay('date', filters.date) ?? today;
    const dayStart = limaDayStart(date)!;

    const [row, rows, schedule] = await Promise.all([
        SchoolSettings.findByPk(student.schoolId, {
            attributes: ['reminderEnabled', 'reminderMinutes', 'reminderRepeats', 'reminderIntervalMin', 'pickupTime'],
        }),
        Notification.findAll({
            where: { studentId: student.id, type: 'REMINDER', sentAt: { [Op.gte]: dayStart, [Op.lt]: new Date(dayStart.getTime() + DAY_MS) } },
            order: [['attemptNumber', 'ASC'], ['sentAt', 'ASC']],
        }),
        date === today ? scheduleToday(student, today) : null,
    ]);
    const settings = row ?? REMINDER_DEFAULTS;
    const total = totalReminders(settings);

    const byAttempt = new Map<number, NotificationInstance[]>();
    rows.forEach((n) => byAttempt.set(n.attemptNumber, [...(byAttempt.get(n.attemptNumber) ?? []), n]));
    const items = [...byAttempt.entries()].map(([attemptNumber, group]) => {
        const mine = group.find((n) => n.guardianId === guardian.id) ?? null;
        return {
            attemptNumber,
            total,
            sentAt: group[0]!.sentAt.toISOString(),
            time: limaTime(group[0]!.sentAt),
            receivedByMe: Boolean(mine),
            notificationId: mine?.id ?? null,
            delivered: mine?.delivered ?? null,
            read: mine ? mine.openedAt !== null : null,
        };
    });

    let firstReminderTime: string | null = null;
    if (schedule && settings.reminderEnabled) {
        const first = limaInstant(today, schedule.exitTime);
        first.setMinutes(first.getMinutes() + settings.pickupTime + settings.reminderMinutes);
        if (limaIsoDate(first) === today) firstReminderTime = limaTime(first);
    }

    return {
        student: studentData(student),
        date,
        settings: {
            enabled: settings.reminderEnabled,
            pickupWindowMinutes: settings.pickupTime,
            firstAfterMinutes: settings.reminderMinutes,
            intervalMinutes: settings.reminderIntervalMin,
            total,
        },
        exitTime: schedule?.exitTime ?? null,
        firstReminderTime,
        items,
    };
}

// ---- Pickups of a student

interface PickupListFilters extends PaginationQuery {
    dateFrom?: unknown;
    dateTo?: unknown;
}

const STATION_ATTRIBUTES = ['id', 'name', 'code'];
const stationOf = (pickup: PickupInstance) =>
    pickup.station ? { id: pickup.station.id, name: pickup.station.name, code: pickup.station.code } : null;

// Photo URLs following the rules of the EXIT notices (see visiblePhotoUrl): the school shows photos and the guardian
// who picked up (other than the viewer) authorized its image.
async function visiblePhotoUrls(pickups: PickupInstance[], schoolId: string, viewerId: string): Promise<Map<string, string>> {
    const settings = await SchoolSettings.findByPk(schoolId, { attributes: ['notificationShowsPhoto'] });
    if (!(settings?.notificationShowsPhoto ?? true)) return new Map();
    return photoUrls(pickups.filter((p) => !p.guardian || p.guardianId === viewerId || p.guardian.imageUseAuthorized));
}

async function findPickups(studentId: string, status: WhereOptions<PickupAttributes>, filters: PickupListFilters) {
    const { page, pageSize, limit, offset } = parsePagination(filters);
    const range = dateRange(filters);
    const { rows, count } = await Pickup.findAndCountAll({
        where: { studentId, ...status, ...(range && { occurredAt: range }) },
        include: [
            { model: Guardian, as: 'guardian', attributes: ['id', 'name', 'imageUseAuthorized'] },
            { model: Station, as: 'station', attributes: STATION_ATTRIBUTES },
        ],
        order: [['occurredAt', 'DESC'], ['id', 'ASC']],
        limit,
        offset,
    });
    return { rows, count, page, pageSize };
}

// GET /api/guardian-portal/students/:studentId/history?dateFrom&dateTo&page&pageSize. Pickups of the student (not the
// DENIED ones: see unauthorized-attempts), newest first, with the guardian's answer to "¿lo reconoces?".
export async function listHistory(studentId: string, filters: PickupListFilters, user?: UserInstance): Promise<Paginated<PickupHistoryItem>> {
    const { guardian, student } = await findLink(studentId, user, { tutorOnly: false });
    const { rows, count, page, pageSize } = await findPickups(student.id, { status: { [Op.ne]: 'DENIED' } }, filters);
    const ids = rows.map((p) => p.id);
    const guardianIds = [...new Set(rows.flatMap((p) => (p.guardianId ? [p.guardianId] : [])))];

    const [urls, reviews, relationships] = await Promise.all([
        visiblePhotoUrls(rows, student.schoolId, guardian.id),
        ids.length ? PickupReview.findAll({ where: { pickupId: ids, guardianId: guardian.id } }) : [],
        guardianIds.length
            ? Authorization.findAll({ where: { studentId: student.id, guardianId: guardianIds }, attributes: ['guardianId', 'relationship', 'createdAt'], order: [['createdAt', 'ASC']] })
            : [],
    ]);
    const reviewOf = new Map(reviews.map((r) => [r.pickupId, r]));
    // Latest authorization wins (same rule as relationshipOf).
    const relationshipOf = new Map(relationships.map((a) => [a.guardianId, a.relationship]));

    const items = rows.map((pickup): PickupHistoryItem => {
        const review = reviewOf.get(pickup.id);
        return {
            pickupId: pickup.id,
            code: pickup.code,
            date: limaIsoDate(pickup.occurredAt),
            time: limaTime(pickup.occurredAt),
            occurredAt: pickup.occurredAt.toISOString(),
            status: pickup.status,
            pickedUpBy: pickup.pickedUpBy,
            guardianId: pickup.guardianId,
            relationship: pickup.guardianId ? relationshipOf.get(pickup.guardianId) ?? null : null,
            method: pickup.method,
            ...validationOf(pickup.method),
            station: stationOf(pickup),
            photoUrl: urls.get(pickup.id) ?? null,
            recognition: {
                answer: review ? (review.authorized ? 'CONFIRMED' : 'DISPUTED') : null,
                answeredAt: review ? review.updatedAt.toISOString() : null,
            },
        };
    });
    return toPaginated(items, count, page, pageSize);
}

// GET /api/guardian-portal/students/:studentId/unauthorized-attempts?dateFrom&dateTo&page&pageSize (tutors only).
// Pickups the school DENIED: someone tried to pick the student up and wasn't allowed.
export async function listUnauthorizedAttempts(
    studentId: string,
    filters: PickupListFilters,
    user?: UserInstance,
): Promise<Paginated<UnauthorizedAttemptItem>> {
    const { guardian, student } = await findLink(studentId, user, { tutorOnly: true });
    const { rows, count, page, pageSize } = await findPickups(student.id, { status: 'DENIED' }, filters);
    const urls = await visiblePhotoUrls(rows, student.schoolId, guardian.id);

    const items = rows.map((pickup): UnauthorizedAttemptItem => ({
        pickupId: pickup.id,
        code: pickup.code,
        date: limaIsoDate(pickup.occurredAt),
        time: limaTime(pickup.occurredAt),
        occurredAt: pickup.occurredAt.toISOString(),
        attemptedBy: pickup.pickedUpBy,
        guardianId: pickup.guardianId,
        method: pickup.method,
        validationLabel: validationOf(pickup.method).validationLabel,
        reason: pickup.manualReason,
        station: stationOf(pickup),
        photoUrl: urls.get(pickup.id) ?? null,
    }));
    return toPaginated(items, count, page, pageSize);
}
