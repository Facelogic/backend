import type { ClassroomStatus } from "../constants/classroom-status.ts";
import type { Level, LevelType } from "../db/models/enums.ts";
import type { PaginationQuery } from "../utils/pagination.util.ts";

// Days of the week in ISO order: index + 1 is the value stored in "Schedule"."days" (1 = Monday ... 7 = Sunday).
export const WeekDay = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'] as const;
export type WeekDay = (typeof WeekDay)[number];

/** PERMANENT: no dates. TEMPORARY: valid from startDate to endDate (inclusive), then set to INACTIVE. */
export type ScheduleType = 'PERMANENT' | 'TEMPORARY';

export interface ScheduleItem {
    id: string;
    level: LevelType;
    school: string;
    startTime: string;
    endTime: string;
    days: WeekDay[];
    type: ScheduleType;
    startDate: string | null;
    endDate: string | null;
    /** IN_PROGRESS: active, from endTime until endTime + "SchoolSettings"."pickupTime" (can't be changed then). */
    status: 'ACTIVE' | 'IN_PROGRESS' | 'INACTIVE';
}

// Item of GET /api/schedules.
export interface ScheduleListItem extends ScheduleItem {
    /** Classrooms linked to the schedule. */
    classroomCount: number;
}

// Classroom linked to a schedule (GET /api/schedules/:id).
export interface ScheduleClassroomItem {
    id: string;
    name: string;
    level: Level;
    grade: string;
    section: string;
    status: ClassroomStatus;
    statusLabel: string;
}

// GET /api/schedules/:id.
export interface ScheduleDetail extends ScheduleListItem {
    classrooms: ScheduleClassroomItem[];
}

// Item of GET /api/schedules/simple.
export interface ScheduleSimpleItem {
    id: string;
    /** Built from the level, hours, days (when not Monday-Friday) and dates (temporary). */
    name: string;
}

export interface ScheduleInput {
    schoolId: unknown;
    level: unknown;
    startTime: unknown;
    endTime: unknown;
    /** Optional: days of the week (names or 1-7). Default Monday-Friday. */
    days?: unknown;
    /** Optional: PERMANENT | TEMPORARY. Without it, the dates decide (startDate sent = TEMPORARY). */
    type?: unknown;
    /** Optional: "yyyy-mm-dd". Required for TEMPORARY; omitted = permanent. */
    startDate?: unknown;
    /** Optional: "yyyy-mm-dd", default startDate (a one-day schedule). */
    endDate?: unknown;
}

// Query of GET /api/schedules (raw values; validated in the service).
export interface ScheduleListFilters extends PaginationQuery {
    schoolId?: unknown;
    level?: unknown;
    startTime?: unknown;
    endTime?: unknown;
    day?: unknown;
    type?: unknown;
    status?: unknown;
}

// Body of PUT /api/schedules/:id: only the fields sent change (schoolId and status can't).
// type PERMANENT (or startDate null) makes the schedule permanent; type TEMPORARY needs startDate.
export interface ScheduleUpdateInput {
    level?: unknown;
    startTime?: unknown;
    endTime?: unknown;
    days?: unknown;
    type?: unknown;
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
    type?: unknown;
    startDate?: unknown;
    endDate?: unknown;
}
