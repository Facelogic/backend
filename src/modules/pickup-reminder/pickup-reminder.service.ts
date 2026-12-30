import { QueryTypes, type Transaction } from "sequelize";
import { Notification, Schedule, SchoolSettings, sequelize } from "../../db/models/index.ts";
import { deliverMessages, PENDING_REASON, type MessageSource } from "../../helper/notification-message.helper.ts";
import type { ScheduleInstance } from "../../interfaces/models/schedule.interface.ts";
import type { UncollectedList, UncollectedRow } from "../../interfaces/pickup.interface.ts";
import type { UserInstance } from "../../interfaces/models/user.interface.ts";
import { LEVEL_LABELS } from "../../helper/export.helper.ts";
import { resolveSchoolId } from "../../helper/school-scope.helper.ts";
import { limaDayStart, limaIsoDate, limaTime } from "../../utils/date.util.ts";
import { appliesOn, DEFAULT_PICKUP_TIME, toMinutes } from "../schedule/schedule.service.ts";

// Pickup reminders: once a schedule's pickup window closes (endTime + "SchoolSettings"."pickupTime"), the guardians
// of each student of its classrooms that arrived and wasn't picked up yet that day are reminded:
//   - the first reminder reminderMinutes after the window closes;
//   - then one every reminderIntervalMin, up to reminderRepeats more (1 + reminderRepeats reminders in all);
//   - only while the school has reminderEnabled, and they stop as soon as the student is picked up;
//   - each time a guardian answers "Ya voy en camino" (ON_MY_WAY) they are paused ON_MY_WAY_PAUSE_MIN minutes.
// Each reminder sent is stored as a "Notification" (type REMINDER, attemptNumber 1, 2, ...), which is what the next
// runs count, so a restart doesn't send them again. They are sent by Web Push once the transaction commits; the
// result is saved in the same row (delivered / channel / undeliveredReason).

// Defaults of "SchoolSettings", for schools without a settings row yet.
export const DEFAULT_SETTINGS = {
    reminderEnabled: true,
    reminderMinutes: 30,
    reminderRepeats: 2,
    reminderIntervalMin: 30,
    pickupTime: DEFAULT_PICKUP_TIME,
};
export type ReminderSettings = typeof DEFAULT_SETTINGS;

// "Notification"."response" of a REMINDER whose guardian answered "Ya voy en camino".
export const ON_MY_WAY = 'ON_MY_WAY';
const ON_MY_WAY_PAUSE_MIN = 30;

// Until when an answer given at `respondedAt` pauses the reminders of the student.
export const onMyWayPauseEnd = (respondedAt: Date) => new Date(respondedAt.getTime() + ON_MY_WAY_PAUSE_MIN * MINUTE_MS);

// Key of the transaction-level advisory lock that keeps two instances from sending the same reminder.
const LOCK_KEY = 726_310_001;

interface PendingStudent {
    studentId: string;
    schoolId: string;
    firstName: string;
    lastName: string;
    scheduleId: string;
    // Reminders sent today and when the last one was sent.
    sent: number;
    lastSentAt: Date | null;
    // Latest "Ya voy en camino" of today, by any guardian.
    lastAnswerAt: Date | null;
}

interface Reminder {
    student: PendingStudent;
    schedule: ScheduleInstance;
    attempt: number;
    total: number;
}

// Minute of the day (Lima) when the first reminder of the schedule is due.
const firstReminderAt = (schedule: ScheduleInstance, settings: ReminderSettings) =>
    toMinutes(schedule.endTime) + settings.pickupTime + settings.reminderMinutes;

const MINUTE_MS = 60 * 1000;
// Small margin so a run a few seconds early doesn't push a repeat to the next minute.
const INTERVAL_TOLERANCE_MS = 5 * 1000;

export const totalReminders = (settings: ReminderSettings) => 1 + Math.max(0, settings.reminderRepeats);

// Whether the student is owed a reminder at `now` (`minute`: its minute of the day in Lima): the first one once
// firstReminderAt is reached; each repeat reminderIntervalMin after the previous one, up to totalReminders. None while paused by an answer.
function isDue(student: PendingStudent, schedule: ScheduleInstance, settings: ReminderSettings, now: Date, minute: number): boolean {
    if (minute < firstReminderAt(schedule, settings) || student.sent >= totalReminders(settings)) return false;
    if (!student.sent || !student.lastSentAt) return true;
    if (student.lastAnswerAt && now.getTime() < onMyWayPauseEnd(new Date(student.lastAnswerAt)).getTime() - INTERVAL_TOLERANCE_MS) return false;
    const interval = Math.max(1, settings.reminderIntervalMin) * MINUTE_MS;
    return now.getTime() - new Date(student.lastSentAt).getTime() >= interval - INTERVAL_TOLERANCE_MS;
}

// Sends the reminders due at `now`. Returns how many students were reminded. Meant to run every minute
// (server.ts, or POST /api/internal/pickup-reminders on Vercel); safe to run concurrently from several instances (only one does the work at a time).
export async function sendDueReminders(now = new Date()): Promise<number> {
    // Recorded inside the transaction, sent once it commits.
    const outbox: { guardianId: string; source: MessageSource }[] = [];
    const reminded = await sequelize.transaction(async (transaction) => {
        const [lock] = await sequelize.query<{ locked: boolean }>(
            'SELECT pg_try_advisory_xact_lock(:key) AS locked',
            { replacements: { key: LOCK_KEY }, type: QueryTypes.SELECT, transaction },
        );
        if (!lock?.locked) return 0;

        const reminders = await findDueReminders(now, transaction);
        if (!reminders.length) return 0;

        const studentIds = [...new Set(reminders.map((r) => r.student.studentId))];
        const recipients = await recipientsOf(studentIds, transaction);
        const sentAt = new Date();
        let reminded = 0;

        for (const reminder of reminders) {
            const guardians = recipients.get(reminder.student.studentId) ?? [];
            // Without guardians that receive notifications there is no one to remind (nor a row to record it).
            if (!guardians.length) continue;

            const rows = await Notification.bulkCreate(guardians.map((guardian) => ({
                schoolId: reminder.student.schoolId,
                studentId: reminder.student.studentId,
                guardianId: guardian.id,
                type: 'REMINDER' as const,
                attemptNumber: reminder.attempt,
                sentAt,
                delivered: false,
                undeliveredReason: PENDING_REASON,
            })), { transaction, returning: true });
            for (const row of rows) {
                outbox.push({
                    guardianId: row.guardianId,
                    source: {
                        id: row.id,
                        type: 'REMINDER',
                        attemptNumber: reminder.attempt,
                        totalReminders: reminder.total,
                        exitTime: reminder.schedule.endTime.slice(0, 5),
                        student: { id: reminder.student.studentId, firstName: reminder.student.firstName, lastName: reminder.student.lastName },
                    },
                });
            }
            reminded++;
        }
        return reminded;
    });
    await deliverMessages(outbox);
    return reminded;
}

// The students that are owed a reminder now: in an enabled classroom linked to an active schedule that applies
// today, that arrived today ("Arrival", same rule as listUncollected: absent students and holidays get none), not picked
// up today (a DENIED pickup doesn't count) and due a reminder by now (see isDue).
// A student with several schedules today follows the one that ends last.
export async function findDueReminders(now: Date, transaction: Transaction): Promise<Reminder[]> {
    const today = limaIsoDate(now);
    const dayStart = limaDayStart(today)!;
    const minute = toMinutes(limaTime(now));

    const schedules = (await Schedule.findAll({ where: { status: 1 }, transaction }))
        .filter((schedule) => appliesOn(schedule, today));
    if (!schedules.length) return [];

    const settingsBySchool = await settingsOf([...new Set(schedules.map((s) => s.schoolId))], transaction);
    const scheduleById = new Map(schedules
        .filter((schedule) => settingsBySchool.get(schedule.schoolId)!.reminderEnabled)
        .map((schedule) => [schedule.id, schedule]));
    if (!scheduleById.size) return [];

    const rows = await sequelize.query<PendingStudent>(
        `SELECT st."id" AS "studentId", st."schoolId", st."firstName", st."lastName", cs."scheduleId",
                COALESCE(r."sent", 0) AS "sent", r."lastSentAt", r."lastAnswerAt"
           FROM "ClassroomSchedule" cs
           JOIN "Classroom" c ON c."id" = cs."classroomId" AND c."status" = 1
           JOIN "Student" st ON st."classroomId" = c."id" AND st."schoolId" = cs."schoolId" AND st."active"
          LEFT JOIN LATERAL (SELECT MAX(n."attemptNumber")::int AS "sent", MAX(n."sentAt") AS "lastSentAt",
                                    MAX(n."respondedAt") FILTER (WHERE n."response" = :onMyWay) AS "lastAnswerAt"
                               FROM "Notification" n
                              WHERE n."studentId" = st."id" AND n."type" = 'REMINDER' AND n."sentAt" >= :dayStart) r ON true
          WHERE cs."scheduleId" IN (:scheduleIds)
            AND EXISTS (SELECT 1 FROM "Arrival" a WHERE a."studentId" = st."id" AND a."occurredAt" >= :dayStart)
            AND NOT EXISTS (SELECT 1 FROM "Pickup" p
                             WHERE p."studentId" = st."id" AND p."occurredAt" >= :dayStart AND p."status" <> 'DENIED')`,
        { replacements: { scheduleIds: [...scheduleById.keys()], dayStart, onMyWay: ON_MY_WAY }, type: QueryTypes.SELECT, transaction },
    );

    // One row per student: the schedule that ends last.
    const byStudent = new Map<string, { student: PendingStudent; schedule: ScheduleInstance }>();
    for (const row of rows) {
        const schedule = scheduleById.get(row.scheduleId)!;
        const current = byStudent.get(row.studentId);
        if (!current || schedule.endTime > current.schedule.endTime) byStudent.set(row.studentId, { student: row, schedule });
    }

    const reminders: Reminder[] = [];
    for (const { student, schedule } of byStudent.values()) {
        const settings = settingsBySchool.get(schedule.schoolId)!;
        if (isDue(student, schedule, settings, now, minute)) {
            reminders.push({ student, schedule, attempt: student.sent + 1, total: totalReminders(settings) });
        }
    }
    return reminders;
}

async function settingsOf(schoolIds: string[], transaction?: Transaction): Promise<Map<string, ReminderSettings>> {
    const rows = await SchoolSettings.findAll({
        where: { schoolId: schoolIds },
        attributes: ['schoolId', 'reminderEnabled', 'reminderMinutes', 'reminderRepeats', 'reminderIntervalMin', 'pickupTime'],
        transaction,
    });
    const found = new Map(rows.map((row) => [row.schoolId, row]));
    return new Map(schoolIds.map((schoolId) => {
        const row = found.get(schoolId);
        return [schoolId, row ? {
            reminderEnabled: row.reminderEnabled,
            reminderMinutes: row.reminderMinutes,
            reminderRepeats: row.reminderRepeats,
            reminderIntervalMin: row.reminderIntervalMin,
            pickupTime: row.pickupTime,
        } : DEFAULT_SETTINGS];
    }));
}

interface Recipient {
    id: string;
    name: string;
    phone: string | null;
}

// Guardians of each student with an active authorization that receives notifications.
async function recipientsOf(studentIds: string[], transaction: Transaction): Promise<Map<string, Recipient[]>> {
    const today = limaIsoDate(new Date());
    const authorizations = await sequelize.query<{ studentId: string } & Recipient>(
        `SELECT DISTINCT a."studentId", g."id", g."name", g."phone"
           FROM "Authorization" a
           JOIN "Guardian" g ON g."id" = a."guardianId"
          WHERE a."studentId" IN (:studentIds) AND a."receivesNotifications" AND a."revokedAt" IS NULL
            AND (a."validUntil" IS NULL OR a."validUntil" >= :today)`,
        { replacements: { studentIds, today }, type: QueryTypes.SELECT, transaction },
    );

    const byStudent = new Map<string, Recipient[]>();
    for (const { studentId, ...guardian } of authorizations) {
        byStudent.set(studentId, [...(byStudent.get(studentId) ?? []), guardian]);
    }
    return byStudent;
}

// ---- Students not picked up (GET /api/pickups/uncollected)

interface UncollectedStudent {
    studentId: string;
    firstName: string;
    lastName: string;
    level: string;
    grade: string;
    section: string;
    scheduleId: string;
}

// "40 min", "1 h", "1 h 15 min".
function formatWaiting(minutes: number): string {
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    if (!hours) return `${rest} min`;
    return rest ? `${hours} h ${rest} min` : `${hours} h`;
}

// Students of one school that arrived today ("Arrival"), whose exit time already passed and that have no pickup yet
// today (a DENIED one doesn't count). The exit time is the endTime of the schedule (active, applying today) linked to
// their enabled classroom; with several, the one that ends last. Longest waiting first.
// Each row has the reminders sent today and who answered to be on the way (notes), and the primary guardian to call (call; null without one).
// reminder: minutes of the automatic reminder ("SchoolSettings"."reminderMinutes"), null when reminders are off.
// pickupTime: the first reminder goes out at exit + pickupTime + reminder.
// A SUPERADMIN must send schoolId; any other role gets its own school.
export async function listUncollected(schoolIdParam: unknown, currentUser?: UserInstance): Promise<UncollectedList> {
    const schoolId = resolveSchoolId(currentUser, schoolIdParam);
    const now = new Date();
    const today = limaIsoDate(now);
    const dayStart = limaDayStart(today)!;
    const minute = toMinutes(limaTime(now));

    const settings = (await settingsOf([schoolId])).get(schoolId)!;
    const result: UncollectedList = { date: now.toISOString(), reminder: settings.reminderEnabled ? settings.reminderMinutes : null, pickupTime: settings.pickupTime, rows: [] };

    const schedules = (await Schedule.findAll({ where: { schoolId, status: 1 } })).filter((schedule) => appliesOn(schedule, today));
    if (!schedules.length) return result;
    const scheduleById = new Map(schedules.map((schedule) => [schedule.id, schedule]));

    const students = await sequelize.query<UncollectedStudent>(
        `SELECT st."id" AS "studentId", st."firstName", st."lastName", c."level", c."grade", c."section", cs."scheduleId"
           FROM "ClassroomSchedule" cs
           JOIN "Classroom" c ON c."id" = cs."classroomId" AND c."status" = 1
           JOIN "Student" st ON st."classroomId" = c."id" AND st."schoolId" = cs."schoolId" AND st."active"
          WHERE cs."schoolId" = :schoolId AND cs."scheduleId" IN (:scheduleIds)
            AND EXISTS (SELECT 1 FROM "Arrival" a WHERE a."studentId" = st."id" AND a."occurredAt" >= :dayStart)
            AND NOT EXISTS (SELECT 1 FROM "Pickup" p
                             WHERE p."studentId" = st."id" AND p."occurredAt" >= :dayStart AND p."status" <> 'DENIED')`,
        { replacements: { schoolId, scheduleIds: [...scheduleById.keys()], dayStart }, type: QueryTypes.SELECT },
    );

    // One row per student: the schedule that ends last, kept only once its exit time has passed.
    const byStudent = new Map<string, { student: UncollectedStudent; schedule: ScheduleInstance }>();
    for (const student of students) {
        const schedule = scheduleById.get(student.scheduleId)!;
        const current = byStudent.get(student.studentId);
        if (!current || schedule.endTime > current.schedule.endTime) byStudent.set(student.studentId, { student, schedule });
    }
    const pending = [...byStudent.values()].filter(({ schedule }) => toMinutes(schedule.endTime) <= minute);
    if (!pending.length) return result;
    const studentIds = pending.map(({ student }) => student.studentId);

    const [reminders, answers, primaries] = await Promise.all([
        sequelize.query<{ studentId: string; attemptNumber: number; sentAt: Date }>(
            `SELECT n."studentId", n."attemptNumber", MIN(n."sentAt") AS "sentAt"
               FROM "Notification" n
              WHERE n."studentId" IN (:studentIds) AND n."type" = 'REMINDER' AND n."sentAt" >= :dayStart
              GROUP BY n."studentId", n."attemptNumber"
              ORDER BY "sentAt"`,
            { replacements: { studentIds, dayStart }, type: QueryTypes.SELECT },
        ),
        sequelize.query<{ studentId: string; name: string; respondedAt: Date }>(
            `SELECT n."studentId", g."name", n."respondedAt"
               FROM "Notification" n
               JOIN "Guardian" g ON g."id" = n."guardianId"
              WHERE n."studentId" IN (:studentIds) AND n."type" = 'REMINDER' AND n."sentAt" >= :dayStart AND n."response" = :onMyWay
              ORDER BY n."respondedAt"`,
            { replacements: { studentIds, dayStart, onMyWay: ON_MY_WAY }, type: QueryTypes.SELECT },
        ),
        sequelize.query<{ studentId: string; name: string; phone: string | null }>(
            `SELECT DISTINCT ON (a."studentId") a."studentId", g."name", g."phone"
               FROM "Authorization" a
               JOIN "Guardian" g ON g."id" = a."guardianId"
              WHERE a."studentId" IN (:studentIds) AND a."isPrimaryGuardian" AND a."revokedAt" IS NULL
                AND (a."validUntil" IS NULL OR a."validUntil" >= :today)
              ORDER BY a."studentId", g."name"`,
            { replacements: { studentIds, today }, type: QueryTypes.SELECT },
        ),
    ]);
    const notesByStudent = new Map<string, string[]>();
    const addNote = (studentId: string, note: string) => notesByStudent.set(studentId, [...(notesByStudent.get(studentId) ?? []), note]);
    for (const { studentId, sentAt } of reminders) addNote(studentId, `Se envió el recordatorio a las ${limaTime(new Date(sentAt))}`);
    for (const { studentId, name, respondedAt } of answers) {
        addNote(studentId, `${name} respondió a las ${limaTime(new Date(respondedAt))} que va en camino`);
    }
    const callByStudent = new Map(primaries.map(({ studentId, name, phone }) => [studentId, { name, mobile: phone }]));

    result.rows = pending
        .map(({ student, schedule }): UncollectedRow & { waitingMin: number } => {
            const waitingMin = minute - toMinutes(schedule.endTime);
            return {
                id: student.studentId,
                name: `${student.lastName}, ${student.firstName}`,
                grade: `${student.grade} ${student.section} ${LEVEL_LABELS[student.level] ?? student.level}`,
                exit: schedule.endTime.slice(0, 5),
                waiting: formatWaiting(waitingMin),
                notes: notesByStudent.get(student.studentId) ?? [],
                call: callByStudent.get(student.studentId) ?? null,
                waitingMin,
            };
        })
        .sort((a, b) => b.waitingMin - a.waitingMin || a.name.localeCompare(b.name, 'es'))
        .map(({ waitingMin: _waitingMin, ...row }) => row);
    return result;
}
