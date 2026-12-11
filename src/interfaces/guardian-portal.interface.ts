import type { ValidationMethod } from "../db/models/enums.ts";
import type { GuardianKind } from "./student-guardian.interface.ts";

// Student data shown in the parents' web.
export interface PortalStudent {
    id: string;
    firstName: string;
    lastName: string;
    grade: string | null;
    section: string | null;
}

// IN_SCHOOL "En colegio" · PENDING_PICKUP "Por recoger" · PICKED_UP "Recogido" · OUT_OF_SCHEDULE "Fuera de horario"
// (before its entry time or on a day without classes).
export const StudentStatusKind = ['IN_SCHOOL', 'PENDING_PICKUP', 'PICKED_UP', 'OUT_OF_SCHEDULE'] as const;
export type StudentStatusKind = (typeof StudentStatusKind)[number];

// STATION: face recognition at a station · CODE: temporary pickup code · MANUAL: by the door staff (ID document,
// manual record, or the student left alone).
export const PickupValidation = ['STATION', 'CODE', 'MANUAL'] as const;
export type PickupValidation = (typeof PickupValidation)[number];

// Response of GET /api/guardian-portal/students/:studentId/status.
export interface StudentStatus {
    student: PortalStudent;
    date: string; // yyyy-mm-dd (Lima)
    entryTime: string | null; // HH:mm of today's schedule
    exitTime: string | null; // HH:mm of today's schedule
    arrivalTime: string | null; // HH:mm when it arrived today
    status: StudentStatusKind;
    statusLabel: string;
    pickupPersons: {
        guardianId: string;
        name: string;
        relationship: string;
        type: GuardianKind;
        hasFaceEnrollment: boolean;
    }[];
    pickup: {
        pickupId: string;
        pickedUpBy: string;
        guardianId: string | null;
        relationship: string | null;
        occurredAt: string;
        time: string; // HH:mm (Lima)
        photoUrl: string | null;
    } | null;
}

// Response of GET /api/guardian-portal/students/:studentId/status/detail.
export interface StudentStatusDetail {
    pickupId: string;
    code: string;
    student: PortalStudent;
    pickedUpBy: string;
    guardianId: string | null;
    relationship: string | null;
    occurredAt: string;
    time: string;
    method: ValidationMethod;
    validation: PickupValidation;
    validationLabel: string;
    station: { id: string; name: string; code: string } | null;
    school: string;
}

// Body of POST /api/guardian-portal/students/:studentId/pickups/:pickupId/rectify.
export interface PickupRectifyInput {
    authorized?: unknown; // true = the person was authorized; false = it wasn't (alert for the school)
    note?: unknown;
}

// Body of POST /api/guardian-portal/students/:studentId/pickup-codes.
export interface PickupCodeRequest {
    recipientName?: unknown;
    recipientDocumentTypeId?: unknown;
    recipientDocument?: unknown;
}

// Response of POST /api/guardian-portal/students/:studentId/pickup-codes. The code is only returned here.
export interface PickupCodeCreated {
    id: string;
    code: string;
    recipientName: string;
    recipientDocument: string;
    expiresAt: string;
}
