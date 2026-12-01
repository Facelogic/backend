import { Op, QueryTypes } from "sequelize";
import { SchoolStatus } from "../../constants/school-status.ts";
import { StationStatus } from "../../constants/station-status.ts";
import { UserStatus } from "../../constants/user-status.ts";
import { Notification, School, sequelize, Station, User } from "../../db/models/index.ts";
import { isSuperadmin, resolveSchoolId } from "../../helper/school-scope.helper.ts";
import type { AttendanceSummary, PickupSummary, SchoolSummary, StationSummary, UserSummary } from "../../interfaces/dashboard.interface.ts";
import type { UserInstance } from "../../interfaces/models/user.interface.ts";
import { LIMA_TIME_ZONE, limaDate, limaDayStart, limaIsoDate } from "../../utils/date.util.ts";
import HttpError from "../../utils/http-error.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

// Headline numbers of the provider console:
// - totalSchools: active schools (inactive ones are soft-deleted).
// - photoNotifications: notifications sent with a photo.
// - inactiveStations: stations with status INACTIVE.
// - stationsNeedingAttention: static 0 for now (criteria not defined yet).
export async function schoolSummary(): Promise<SchoolSummary> {
    const [totalSchools, photoNotifications, inactiveStations] = await Promise.all([
        School.count({ where: { status: SchoolStatus.ACTIVE } }),
        Notification.count({ where: { withPhoto: true } }),
        Station.count({ where: { status: StationStatus.INACTIVE } }),
    ]);

    // TODO: compute once "needs attention" is defined.
    const stationsNeedingAttention = 0;

    return { totalSchools, photoNotifications, inactiveStations, stationsNeedingAttention };
}

// User accounts by status, without the SUPERADMIN ones (same scope as GET /api/user):
// active = ACTIVE, pending = INVITED, inactive = DISABLED.
export async function userSummary(): Promise<UserSummary> {
    const notSuperadmin = { roleId: { [Op.ne]: process.env.SUPERADMIN_ROLE_ID } };
    const countWith = (status: UserStatus) => User.count({ where: { ...notSuperadmin, status } });

    const [total, active, pending, inactive] = await Promise.all([
        User.count({ where: notSuperadmin }),
        countWith(UserStatus.ACTIVE),
        countWith(UserStatus.INVITED),
        countWith(UserStatus.DISABLED),
    ]);

    return { total, active, pending, inactive };
}

// Stations by status.
export async function stationSummary(): Promise<StationSummary> {
    const [total, active, inactive] = await Promise.all([
        Station.count(),
        Station.count({ where: { status: StationStatus.ACTIVE } }),
        Station.count({ where: { status: StationStatus.INACTIVE } }),
    ]);

    return { total, active, inactive };
}

// Students of today (Lima day), in one query so the numbers are consistent with each other. Each student counts once:
// - arrivals: with an arrival today.
// - exits: with a pickup today (AUTHORIZED or MANUAL; DENIED is an attempt, the student didn't leave).
// - manualExits: with a MANUAL pickup today (also part of exits).
// - inSchool: active students whose last arrival today has no later exit. Not simply arrivals - exits: a student may
//   come back after leaving, or leave without a recorded arrival.
// A SUPERADMIN gets every school, or the one in schoolId; any other role its own (schoolId is ignored).
export async function pickupSummary(schoolIdFilter: unknown, currentUser?: UserInstance): Promise<PickupSummary> {
    if (!currentUser) throw new HttpError(401, 'No autenticado');
    const requested = String(schoolIdFilter ?? '').trim();
    const schoolId = isSuperadmin(currentUser) && !requested ? null : resolveSchoolId(currentUser, requested);

    const now = new Date();
    const from = limaDayStart(limaIsoDate(now))!;
    const to = new Date(from.getTime() + DAY_MS);
    const bySchool = schoolId ? 'AND "schoolId" = :schoolId' : '';

    const [counts] = await sequelize.query<Pick<PickupSummary, 'arrivals' | 'exits' | 'inSchool' | 'manualExits'>>(
        `WITH arrived AS (
           SELECT "studentId", MAX("occurredAt") AS "lastAt"
             FROM "Arrival"
            WHERE "occurredAt" >= :from AND "occurredAt" < :to ${bySchool}
            GROUP BY "studentId"
         ), left_school AS (
           SELECT "studentId", MAX("occurredAt") AS "lastAt", BOOL_OR("status" = 'MANUAL') AS "manual"
             FROM "Pickup"
            WHERE "status" <> 'DENIED' AND "occurredAt" >= :from AND "occurredAt" < :to ${bySchool}
            GROUP BY "studentId"
         )
         SELECT (SELECT COUNT(*)::int FROM arrived) AS "arrivals",
                (SELECT COUNT(*)::int FROM left_school) AS "exits",
                (SELECT COUNT(*)::int FROM left_school WHERE "manual") AS "manualExits",
                (SELECT COUNT(*)::int
                   FROM arrived a
                   JOIN "Student" s ON s."id" = a."studentId" AND s."active"
                   LEFT JOIN left_school l ON l."studentId" = a."studentId"
                  WHERE l."lastAt" IS NULL OR l."lastAt" < a."lastAt") AS "inSchool"`,
        { replacements: { from, to, schoolId }, type: QueryTypes.SELECT },
    );
    const { arrivals, exits, inSchool, manualExits } = counts!;
    return { date: limaDate(now), updatedAt: now.toISOString(), arrivals, exits, inSchool, manualExits };
}

// Attendance today (Lima day) of the active staff of one school, each person counted once:
// - arrivals: with an attendance entry today; onTime / late by the lateMin of the FIRST entry of the day (a person
//   can have several), whether or not it has a clock-out.
// - pending: without an entry, while the startTime + graceMin of their assigned shift ("Staff"."shiftId") hasn't
//   passed. The minute of the tolerance limit still counts as pending, as it isn't late either (see computeTimes).
// - absences: without an entry and not pending (people without a shift or start time are never pending).
//   Non-working days are not modeled.
// A SUPERADMIN must send schoolId; any other role gets its own school (schoolId is ignored).
export async function attendanceSummary(schoolIdParam: unknown, currentUser?: UserInstance): Promise<AttendanceSummary> {
    const schoolId = resolveSchoolId(currentUser, schoolIdParam);
    const now = new Date();

    const [counts] = await sequelize.query<Pick<AttendanceSummary, 'totalStaff' | 'arrivals' | 'onTime' | 'late' | 'pending'>>(
        `WITH first_entry AS (
           SELECT DISTINCT ON ("staffId") "staffId", "lateMin"
             FROM "TimeEntry"
            WHERE "schoolId" = :schoolId AND "date" = :today
            ORDER BY "staffId", "clockInAt"
         )
         SELECT COUNT(*)::int AS "totalStaff",
                COUNT(e."staffId")::int AS "arrivals",
                (COUNT(*) FILTER (WHERE e."lateMin" = 0))::int AS "onTime",
                (COUNT(*) FILTER (WHERE e."lateMin" > 0))::int AS "late",
                (COUNT(*) FILTER (WHERE e."staffId" IS NULL
                  AND CAST(:today || ' ' || sh."startTime" AS timestamp) AT TIME ZONE :timeZone
                      + make_interval(mins => sh."graceMin" + 1) > :now))::int AS "pending"
           FROM "Staff" s
           JOIN "User" u ON u."id" = s."userId" AND u."schoolId" = :schoolId
           LEFT JOIN "Shift" sh ON sh."id" = s."shiftId"
           LEFT JOIN first_entry e ON e."staffId" = s."id"
          WHERE s."active"`,
        { replacements: { schoolId, today: limaIsoDate(now), now, timeZone: LIMA_TIME_ZONE }, type: QueryTypes.SELECT },
    );
    const { totalStaff, arrivals, onTime, late, pending } = counts!;
    return {
        date: limaDate(now),
        updatedAt: now.toISOString(),
        schoolId,
        totalStaff,
        arrivals,
        onTime,
        late,
        pending,
        absences: totalStaff - arrivals - pending,
    };
}
