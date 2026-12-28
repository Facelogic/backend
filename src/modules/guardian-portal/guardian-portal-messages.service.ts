import { Op, QueryTypes, type WhereOptions } from "sequelize";
import { NotificationType } from "../../db/models/enums.ts";
import { Arrival, Authorization, Guardian, Notification, Pickup, PickupReview, SchoolSettings, sequelize, Station, Student } from "../../db/models/index.ts";
import { messageText } from "../../helper/notification-message.helper.ts";
import type {
    GuardianMessage,
    HistoryDay,
    OnMyWayAnswer,
    PickupHistoryItem,
    UnauthorizedAttemptItem,
} from "../../interfaces/guardian-portal.interface.ts";
import type { ArrivalInstance } from "../../interfaces/models/arrival.interface.ts";
import type { NotificationAttributes, NotificationInstance } from "../../interfaces/models/notification.interface.ts";
import type { PickupAttributes, PickupInstance } from "../../interfaces/models/pickup.interface.ts";
import type { StudentInstance } from "../../interfaces/models/student.interface.ts";
import type { GuardianInstance } from "../../interfaces/models/guardian.interface.ts";
import type { UserInstance } from "../../interfaces/models/user.interface.ts";
import { LIMA_TIME_ZONE, limaDayStart, limaInstant, limaIsoDate, limaTime } from "../../utils/date.util.ts";
import HttpError from "../../utils/http-error.ts";
import { parsePagination, toPaginated, type Paginated, type PaginationQuery } from "../../utils/pagination.util.ts";
import { parseBoolean } from "../../utils/parse.util.ts";
import { isUuid } from "../../utils/text.util.ts";
import { photoUrls } from "../pickup/pickup.service.ts";
import { DEFAULT_SETTINGS as REMINDER_DEFAULTS, ON_MY_WAY, totalReminders } from "../pickup-reminder/pickup-reminder.service.ts";
import { findLink, findOwnGuardian, scheduleToday, studentData, validationOf } from "./guardian-portal-student.service.ts";

// What the parents' app shows besides today's status:
//   - messages: the notices the guardian received (exit, unauthorized attempt, reminders), read / unread;
//   - reminders of a day for a student, how the school sends them, and the answer "Ya voy en camino";
//   - history by day (arrival and pickups), pickup history and the unauthorized pickup attempts (DENIED pickups) of a student.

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

// Latest relationship of each guardian with the student (from its authorizations, even if revoked since).
async function relationshipsOf(studentId: string, guardianIds: string[]): Promise<Map<string, string>> {
    if (!guardianIds.length) return new Map();
    const authorizations = await Authorization.findAll({
        where: { studentId, guardianId: [...new Set(guardianIds)] },
        attributes: ['guardianId', 'relationship', 'createdAt'],
        order: [['createdAt', 'ASC']],
    });
    return new Map(authorizations.map((a) => [a.guardianId, a.relationship]));
}

// Reminders with their guardian -> who answered "Ya voy en camino", first answer first.
async function onMyWayAnswers(reminders: NotificationInstance[], studentId: string, viewerId: string): Promise<OnMyWayAnswer[]> {
    const answers = reminders
        .filter((n) => n.response === ON_MY_WAY && n.respondedAt)
        .sort((a, b) => a.respondedAt!.getTime() - b.respondedAt!.getTime());
    const relationships = await relationshipsOf(studentId, answers.map((n) => n.guardianId));
    return answers.map((n) => ({
        guardianId: n.guardianId,
        name: n.guardian?.name ?? '',
        relationship: relationships.get(n.guardianId) ?? null,
        byMe: n.guardianId === viewerId,
        respondedAt: n.respondedAt!.toISOString(),
        time: limaTime(n.respondedAt!),
    }));
}

// POST /api/guardian-portal/students/:studentId/reminders/on-my-way. The guardian answers today's reminder: it is
// saved in the latest one it received, no more reminders are sent today for the student, and the other guardians
// (GET /reminders) and the school (GET /api/pickups/uncollected) see it. Idempotent: keeps the first answer.
export async function answerOnMyWay(studentId: string, user?: UserInstance): Promise<OnMyWayAnswer> {
    const { guardian, student } = await findLink(studentId, user, { tutorOnly: false });
    const dayStart = limaDayStart(limaIsoDate(new Date()))!;

    const answer = await sequelize.transaction(async (transaction) => {
        // Locked so two concurrent answers (double tap) keep only the first one.
        const reminders = await Notification.findAll({
            where: { studentId: student.id, guardianId: guardian.id, type: 'REMINDER', sentAt: { [Op.gte]: dayStart } },
            order: [['sentAt', 'DESC'], ['id', 'ASC']],
            transaction,
            lock: transaction.LOCK.UPDATE,
        });
        const answered = reminders.find((n) => n.response === ON_MY_WAY);
        if (answered) return answered;

        const latest = reminders[0];
        if (!latest) throw new HttpError(409, 'Hoy no has recibido recordatorios de recojo de este alumno');
        const pickedUp = await Pickup.count({
            where: { studentId: student.id, occurredAt: { [Op.gte]: dayStart }, status: { [Op.ne]: 'DENIED' } },
            transaction,
        });
        if (pickedUp) throw new HttpError(409, 'El alumno ya fue recogido');

        const now = new Date();
        return latest.update({ response: ON_MY_WAY, respondedAt: now, openedAt: latest.openedAt ?? now }, { transaction });
    });
    answer.guardian = guardian;
    return (await onMyWayAnswers([answer], student.id, guardian.id))[0]!;
}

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
            include: [{ model: Guardian, as: 'guardian', attributes: ['name'] }],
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
        onMyWay: await onMyWayAnswers(rows, student.id, guardian.id),
        items,
    };
}

// ---- Pickups of a student

interface PickupListFilters extends PaginationQuery {
    dateFrom?: unknown;
    dateTo?: unknown;
}

const STATION_ATTRIBUTES = ['id', 'name', 'code'];
const stationOf = ({ station }: PickupInstance | ArrivalInstance) =>
    station ? { id: station.id, name: station.name, code: station.code } : null;
const PICKUP_INCLUDE = [
    { model: Guardian, as: 'guardian', attributes: ['id', 'name', 'imageUseAuthorized'] },
    { model: Station, as: 'station', attributes: STATION_ATTRIBUTES },
];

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
        include: PICKUP_INCLUDE,
        order: [['occurredAt', 'DESC'], ['id', 'ASC']],
        limit,
        offset,
    });
    return { rows, count, page, pageSize };
}

// Pickups (loaded with PICKUP_INCLUDE) as history items, with the guardian's answer to "¿lo reconoces?".
async function toHistoryItems(rows: PickupInstance[], student: StudentInstance, guardian: GuardianInstance): Promise<PickupHistoryItem[]> {
    const ids = rows.map((p) => p.id);
    const [urls, reviews, relationshipOf] = await Promise.all([
        visiblePhotoUrls(rows, student.schoolId, guardian.id),
        ids.length ? PickupReview.findAll({ where: { pickupId: ids, guardianId: guardian.id } }) : [],
        relationshipsOf(student.id, rows.flatMap((p) => (p.guardianId ? [p.guardianId] : []))),
    ]);
    const reviewOf = new Map(reviews.map((r) => [r.pickupId, r]));

    return rows.map((pickup): PickupHistoryItem => {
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
}

// GET /api/guardian-portal/students/:studentId/history?dateFrom&dateTo&page&pageSize. Pickups of the student (not the
// DENIED ones: see unauthorized-attempts), newest first.
export async function listHistory(studentId: string, filters: PickupListFilters, user?: UserInstance): Promise<Paginated<PickupHistoryItem>> {
    const { guardian, student } = await findLink(studentId, user, { tutorOnly: false });
    const { rows, count, page, pageSize } = await findPickups(student.id, { status: { [Op.ne]: 'DENIED' } }, filters);
    return toPaginated(await toHistoryItems(rows, student, guardian), count, page, pageSize);
}

const HISTORY_DAYS = 30;

// GET /api/guardian-portal/students/:studentId/history/days?dateFrom&dateTo&page&pageSize. One item per Lima day with
// an arrival or a pickup (not DENIED), newest first and paginated by days: the first arrival of the day (null when it
// wasn't registered) and its pickups, newest first (empty when none was registered). Without dates, the last 30 days.
export async function listHistoryDays(studentId: string, filters: PickupListFilters, user?: UserInstance): Promise<Paginated<HistoryDay>> {
    const { guardian, student } = await findLink(studentId, user, { tutorOnly: false });
    const { page, pageSize, limit, offset } = parsePagination(filters);
    const today = limaDayStart(limaIsoDate(new Date()))!;
    const range = dateRange(filters) ?? { [Op.gte]: new Date(today.getTime() - (HISTORY_DAYS - 1) * DAY_MS) };
    const from = range[Op.gte] ?? null;
    const to = range[Op.lt] ?? null;

    const inRange = `"studentId" = :studentId ${from ? 'AND "occurredAt" >= :from' : ''} ${to ? 'AND "occurredAt" < :to' : ''}`;
    const daysSql = `SELECT ("occurredAt" AT TIME ZONE :timeZone)::date AS "day" FROM "Arrival" WHERE ${inRange}
                      UNION
                     SELECT ("occurredAt" AT TIME ZONE :timeZone)::date FROM "Pickup" WHERE ${inRange} AND "status" <> 'DENIED'`;
    const replacements = { studentId: student.id, from, to, timeZone: LIMA_TIME_ZONE, limit, offset };
    const [days, [counted]] = await Promise.all([
        sequelize.query<{ day: string }>(
            `SELECT to_char(d."day", 'YYYY-MM-DD') AS "day" FROM (${daysSql}) d ORDER BY d."day" DESC LIMIT :limit OFFSET :offset`,
            { replacements, type: QueryTypes.SELECT },
        ),
        sequelize.query<{ total: number }>(`SELECT COUNT(*)::int AS "total" FROM (${daysSql}) d`, { replacements, type: QueryTypes.SELECT }),
    ]);
    const total = counted!.total;
    if (!days.length) return toPaginated<HistoryDay>([], total, page, pageSize);

    // The days of the page are consecutive in the list, so everything between the oldest and the newest belongs to it.
    const occurredAt = {
        [Op.gte]: limaDayStart(days.at(-1)!.day)!,
        [Op.lt]: new Date(limaDayStart(days[0]!.day)!.getTime() + DAY_MS),
    };
    const [arrivals, pickups] = await Promise.all([
        Arrival.findAll({
            where: { studentId: student.id, occurredAt },
            include: [{ model: Station, as: 'station', attributes: STATION_ATTRIBUTES }],
            order: [['occurredAt', 'ASC'], ['id', 'ASC']],
        }),
        Pickup.findAll({
            where: { studentId: student.id, occurredAt, status: { [Op.ne]: 'DENIED' } },
            include: PICKUP_INCLUDE,
            order: [['occurredAt', 'DESC'], ['id', 'ASC']],
        }),
    ]);
    const items = await toHistoryItems(pickups, student, guardian);

    return toPaginated(days.map(({ day }): HistoryDay => {
        const arrival = arrivals.find((a) => limaIsoDate(a.occurredAt) === day);
        return {
            date: day,
            arrival: arrival ? {
                time: limaTime(arrival.occurredAt),
                occurredAt: arrival.occurredAt.toISOString(),
                droppedOffBy: arrival.droppedOffBy,
                method: arrival.method,
                station: stationOf(arrival),
            } : null,
            pickups: items.filter((item) => item.date === day),
        };
    }), total, page, pageSize);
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
