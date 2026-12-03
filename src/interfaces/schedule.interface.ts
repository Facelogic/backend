import type { LevelType } from "../db/models/enums.ts";

// Days of the week in ISO order: index + 1 is the value stored in "Schedule"."days" (1 = Monday ... 7 = Sunday).
export const WeekDay = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'] as const;
export type WeekDay = (typeof WeekDay)[number];

export interface ScheduleItem {
    id: string;
    level: LevelType;
    school: string;
    startTime: string;
    endTime: string;
    days: WeekDay[];
    /** PERMANENT: no dates. TEMPORARY: valid from startDate to endDate (inclusive), then set to INACTIVE. */
    type: 'PERMANENT' | 'TEMPORARY';
    startDate: string | null;
    endDate: string | null;
    /** IN_PROGRESS: active, from endTime until endTime + "SchoolSettings"."pickupTime" (can't be changed then). */
    status: 'ACTIVE' | 'IN_PROGRESS' | 'INACTIVE';
}

export interface ScheduleInput {
    schoolId: unknown;
    level: unknown;
    startTime: unknown;
    endTime: unknown;
    /** Optional: days of the week (names or 1-7). Default Monday-Friday. */
    days?: unknown;
    /** Optional: "yyyy-mm-dd". Sent = temporary schedule; omitted = permanent. */
    startDate?: unknown;
    /** Optional: "yyyy-mm-dd", default startDate (a one-day schedule). */
    endDate?: unknown;
}

// Query of GET /api/schedules (raw values; validated in the service).
export interface ScheduleListFilters {
    schoolId?: unknown;
    level?: unknown;
    startTime?: unknown;
    endTime?: unknown;
    day?: unknown;
    type?: unknown;
    status?: unknown;
}

// Body of PUT /api/schedules/:id: only the fields sent change (schoolId and status can't).
// startDate null makes the schedule permanent.
export interface ScheduleUpdateInput {
    level?: unknown;
    startTime?: unknown;
    endTime?: unknown;
    days?: unknown;
    startDate?: unknown;
    endDate?: unknown;
}

// Item of `schedules` in PUT /api/schools/:id: with `id` it updates that schedule, without it creates one.
export interface SchoolScheduleInput {
    id?: unknown;
    level?: unknown;
    startTime?: unknown;
    endTime?: unknown;
    days?: unknown;
    startDate?: unknown;
    endDate?: unknown;
}
