import type { PhotoType, PickupStatus, ValidationMethod } from "../db/models/enums.ts";
import type { PaginationQuery } from "../utils/pagination.util.ts";
import type { LearnedTemplateResult } from "./learned-template.interface.ts";

// Item of GET /api/pickups.
export interface PickupListItem {
    id: string;
    code: string; // "RET-{yyyymmdd}-{######}"
    occurredAt: string; // ISO timestamp
    date: string; // dd/mm/yyyy (Lima)
    time: string; // HH:mm (Lima)
    studentId: string;
    student: string; // "Apellidos, Nombres"
    pickedUpBy: string; // who picked the student up
    guardianId: string | null;
    photoUrl: string | null; // temporary URL of the first photo; null without photo or once expired
    guardianNotified: boolean; // at least one delivered notification to a guardian
    status: PickupStatus;
    method: ValidationMethod;
    station: string | null;
    school: string;
}

// Body of POST /api/pickups (JSON or multipart/form-data when a `photo` file is sent).
export interface PickupInput {
    studentId?: unknown;
    schoolId?: unknown; // SUPERADMIN only
    stationId?: unknown;
    occurredAt?: unknown; // ISO timestamp; defaults to now
    method?: unknown;
    status?: unknown;
    guardianId?: unknown;
    pickedUpBy?: unknown;
    confidence?: unknown;
    manualReason?: unknown;
    noPhotoReason?: unknown;
    mediaId?: unknown; // photo already uploaded through /api/media
    photoType?: unknown;
    guardianNotified?: unknown;
    pickupCode?: unknown; // temporary code typed at the door; required for an AUTHORIZED pickup by CODE
    template?: unknown; // rejected: only POST /api/pickups/station takes it
}

// Body of POST /api/pickups/code/validate.
export interface PickupCodeCheckInput {
    code?: unknown;
    schoolId?: unknown; // SUPERADMIN only
}

// Response of POST /api/pickups/code/validate: who the code lets pick up which student.
export interface PickupCodeCheck {
    studentId: string;
    firstName: string;
    lastName: string;
    grade: string | null;
    section: string | null;
    recipientName: string;
    recipientDocumentType: string | null;
    recipientDocument: string;
    requestedBy: string | null;
    expiresAt: string;
}

// Body of POST /api/pickups/station (JSON or multipart/form-data): stationId, guardianId and template (LearnedTemplateInput,
// JSON text in multipart) are required; method and status are optional (only FACE / AUTHORIZED); manualReason is not used.
export type StationPickupInput = Omit<PickupInput, 'manualReason'>;

// Photo file received in the multipart body.
export interface PickupPhotoFile {
    buffer: Buffer;
    mimeType: string;
    originalName: string;
}

// Response of POST /api/pickups.
export interface PickupCreated {
    id: string;
    code: string;
    photoType: PhotoType | null;
    notifiedGuardians: number;
}

// Response of POST /api/pickups/station.
export interface StationPickupCreated extends PickupCreated, LearnedTemplateResult {}

// Query string of GET /api/pickups; every filter is optional.
export interface PickupListFilters extends PaginationQuery {
    studentName?: unknown;
    studentId?: unknown;
    schoolId?: unknown;
    stationId?: unknown;
    dateFrom?: unknown; // yyyy-mm-dd (Lima), inclusive
    dateTo?: unknown; // yyyy-mm-dd (Lima), inclusive
    status?: unknown;
    method?: unknown;
    guardianNotified?: unknown;
}

// Row of GET /api/pickups/uncollected: a student that arrived today, whose exit time passed and has no pickup yet.
export interface UncollectedRow {
    id: string; // student id
    name: string; // "Apellidos, Nombres"
    grade: string; // "5.° B Primaria" (grade, section and level of its classroom)
    exit: string; // HH:mm, endTime of its schedule
    waiting: string; // time since the exit: "40 min", "1 h 15 min"
    notes: string[]; // reminders sent today: "Se envió el recordatorio a las 13:30"
    call: { name: string; mobile: string | null } | null; // primary guardian (tutor) to call
}

// GET /api/pickups/uncollected.
export interface UncollectedList {
    date: string; // ISO timestamp of the query
    reminder: number | null; // minutes of the automatic reminder; null when reminders are off
    pickupTime: number; // pickup window, in minutes: the first reminder goes out at exit + pickupTime + reminder
    rows: UncollectedRow[];
}
