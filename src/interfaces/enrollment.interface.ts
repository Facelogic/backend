import type { FacePose } from "../db/models/enums.ts";
import type { PaginationQuery } from "../utils/pagination.util.ts";

// Who the face enrollment belongs to: a staff member or a guardian (exactly one of them).
export const EnrollmentPersonType = ['STAFF', 'GUARDIAN'] as const;
export type EnrollmentPersonType = (typeof EnrollmentPersonType)[number];

// Item of GET /api/enrollments.
export interface EnrollmentListItem {
    id: string;
    personType: EnrollmentPersonType;
    personId: string;
    name: string; // full name of the person
    enrolledAt: string; // ISO timestamp
    enrolledDate: string; // dd/mm/yyyy (Lima)
    poses: number; // poses saved ("FaceTemplate" rows)
    learnedTemplates: number; // templates learned with use
    lastTemplateAt: string | null;
    schoolId: string;
    school: string;
}

// Capture quality of one pose, as measured by the front when it took it.
export interface EnrollmentPoseQuality {
    detectionScore: number; // 0..1
    yaw: number; // degrees, -90..90
    faceWidth: number; // face width / frame width, 0..1
    brightness: number; // 0..255
    real: number; // anti-spoofing score, 0..1
    live: number; // liveness score, 0..1
}

// One pose in GET /api/enrollments/:id (the descriptor itself is never returned).
export interface EnrollmentDetailPose {
    pose: FacePose;
    quality: EnrollmentPoseQuality;
    capturedAt: string;
}

// GET /api/enrollments/:id: same structure as the POST / PUT body (without descriptors) plus the enrollment's data.
export interface EnrollmentDetail {
    id: string;
    person: { kind: EnrollmentPersonType; id: string; name: string };
    consent: true;
    consentAt: string;
    engine: { name: string; version: string } | null; // null for enrollments made before descriptors were stored
    parametersVersion: number | null;
    poses: EnrollmentDetailPose[]; // FRONT, RIGHT, LEFT; empty for enrollments made before descriptors were stored
    enrolledAt: string;
    enrolledDate: string; // dd/mm/yyyy (Lima)
    learnedTemplates: number;
    lastTemplateAt: string | null;
    schoolId: string;
    school: string;
    updatedAt: string;
}

// One pose of the request body: the face descriptor (DESCRIPTOR_LENGTH numbers) and its capture quality.
export interface EnrollmentPoseInput {
    pose?: unknown; // FRONT | RIGHT | LEFT
    descriptor?: unknown;
    quality?: Partial<Record<keyof EnrollmentPoseQuality, unknown>>;
}

// Body of POST /api/enrollments and PUT /api/enrollments/:id (re-enrollment): consent, engine, parametersVersion and
// poses (FRONT, RIGHT and LEFT) required; person required on POST, optional on PUT (it can't change).
// learnedTemplates / lastTemplateAt / schoolId are only read on POST.
export interface EnrollmentInput {
    person?: { kind?: unknown; id?: unknown }; // kind: STAFF | GUARDIAN
    consent?: unknown; // true = consent given now (when consentAt isn't sent)
    consentAt?: unknown; // ISO timestamp
    engine?: { name?: unknown; version?: unknown };
    parametersVersion?: unknown; // "FaceParameters"."version" used for the capture
    poses?: unknown; // EnrollmentPoseInput[]
    enrolledAt?: unknown; // ISO timestamp; defaults to now
    learnedTemplates?: unknown;
    lastTemplateAt?: unknown;
    schoolId?: unknown; // SUPERADMIN only; defaults to the person's school
}

// Query string of GET /api/enrollments; every filter is optional.
export interface EnrollmentListFilters extends PaginationQuery {
    name?: unknown;
    personType?: unknown;
    schoolId?: unknown;
}
