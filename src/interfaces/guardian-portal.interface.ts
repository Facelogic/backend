import type { ArrivalMethod, CodeStatus, NotificationType, PickupStatus, ValidationMethod } from "../db/models/enums.ts";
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
// (no arrival registered today). IN_SCHOOL and PENDING_PICKUP need an arrival registered today.
export const StudentStatusKind = ['IN_SCHOOL', 'PENDING_PICKUP', 'PICKED_UP', 'OUT_OF_SCHEDULE'] as const;
export type StudentStatusKind = (typeof StudentStatusKind)[number];

// STATION: face recognition at a station · CODE: temporary pickup code · MANUAL: by the door staff (ID document,
// manual record, or the student left alone).
export const PickupValidation = ['STATION', 'CODE', 'MANUAL'] as const;
export type PickupValidation = (typeof PickupValidation)[number];

// The logged-in guardian's answer to "¿lo reconoces?" about a pickup (POST .../pickups/:pickupId/rectify).
export interface PickupRecognition {
    answer: 'CONFIRMED' | 'DISPUTED' | null; // null: not answered yet
    recognized: boolean | null; // same as answer: true = CONFIRMED, false = DISPUTED
    note: string | null;
    answeredAt: string | null;
    // Report sent to the school when disputed.
    alert: { id: string; status: 'OPEN' | 'RESOLVED'; resolvedAt: string | null; schoolNote: string | null } | null;
    canAnswer: boolean; // it is a tutor of the student
    canDispute: boolean; // canAnswer, the school has disputeButtonEnabled and the pickup has no open report (except one this guardian corrected)
}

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
        recognition: PickupRecognition;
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
    recognition: PickupRecognition;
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

// Item of GET /api/guardian-portal/students/:studentId/pickup-codes (the code itself is never returned again).
export interface PickupCodeItem {
    id: string;
    recipientName: string;
    recipientDocumentTypeId: string;
    recipientDocumentType: string | null;
    recipientDocument: string;
    requestedBy: { guardianId: string; name: string } | null;
    createdByMe: boolean;
    createdAt: string;
    expiresAt: string;
    status: CodeStatus; // a VALID code past expiresAt is returned as EXPIRED
    usedAt: string | null;
    pickupId: string | null; // pickup registered with the code
    canRevoke: boolean;
}

// Item of GET /api/guardian-portal/notifications (the guardian's messages).
export interface GuardianMessage {
    id: string;
    type: NotificationType;
    title: string;
    body: string;
    student: { id: string; firstName: string; lastName: string };
    pickupId: string | null;
    attemptNumber: number;
    sentAt: string;
    delivered: boolean;
    channel: string | null;
    undeliveredReason: string | null;
    withPhoto: boolean;
    read: boolean;
    openedAt: string | null;
    response: string | null;
    respondedAt: string | null;
}

// Item of GET /api/guardian-portal/students/:studentId/history.
export interface PickupHistoryItem {
    pickupId: string;
    code: string;
    date: string; // yyyy-mm-dd (Lima)
    time: string; // HH:mm (Lima)
    occurredAt: string;
    status: PickupStatus;
    pickedUpBy: string;
    guardianId: string | null;
    relationship: string | null;
    method: ValidationMethod;
    validation: PickupValidation;
    validationLabel: string;
    station: { id: string; name: string; code: string } | null;
    photoUrl: string | null;
    recognition: { answer: 'CONFIRMED' | 'DISPUTED' | null; answeredAt: string | null };
}

// Item of GET /api/guardian-portal/students/:studentId/history/days: a day with an arrival or a pickup.
export interface HistoryDay {
    date: string; // yyyy-mm-dd (Lima)
    arrival: {
        time: string; // HH:mm (Lima)
        occurredAt: string;
        droppedOffBy: string | null;
        method: ArrivalMethod;
        station: { id: string; name: string; code: string } | null;
    } | null;
    pickups: PickupHistoryItem[]; // newest first
}

// A guardian that answered "Ya voy en camino" to a reminder (POST and GET .../reminders): its latest answer of the day.
export interface OnMyWayAnswer {
    guardianId: string;
    name: string;
    relationship: string | null;
    byMe: boolean;
    respondedAt: string;
    time: string; // HH:mm (Lima)
    pausedUntil: string; // no reminders are sent until then
}

// Item of GET /api/guardian-portal/students/:studentId/unauthorized-attempts: a pickup the school DENIED.
export interface UnauthorizedAttemptItem {
    pickupId: string;
    code: string;
    date: string;
    time: string;
    occurredAt: string;
    attemptedBy: string;
    guardianId: string | null;
    method: ValidationMethod;
    validationLabel: string;
    reason: string | null;
    station: { id: string; name: string; code: string } | null;
    photoUrl: string | null;
}
