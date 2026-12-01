import type { EnrollmentPersonType, EnrollmentPoseQuality } from "./enrollment.interface.ts";

// How the descriptor matched the enrolled person, as measured by the front (0..100).
export interface LearnedTemplateMatch {
    confidence: number;
    margin: number; // advantage over the second place
    poseSimilarity: number; // similarity with the enrolled poses
}

// `template` of POST /api/attendance/station and POST /api/pickups/station (an object, or its JSON text in a multipart body).
// The school, station, event and person are taken from the attendance / pickup being recorded.
export interface LearnedTemplateInput {
    person?: { kind?: unknown; id?: unknown }; // optional; if sent it must be the person of the event
    capturedAt?: unknown; // ISO timestamp; defaults to the time of the event
    engine?: { name?: unknown; version?: unknown };
    parametersVersion?: unknown;
    descriptor?: unknown; // DESCRIPTOR_LENGTH numbers
    match?: Partial<Record<keyof LearnedTemplateMatch, unknown>>;
    quality?: Partial<Record<keyof EnrollmentPoseQuality, unknown>>;
}

// Validated template, ready to be saved with its event.
export interface LearnedTemplateData extends LearnedTemplateMatch, EnrollmentPoseQuality {
    person: { kind: EnrollmentPersonType; id: string };
    capturedAt: Date;
    engineName: string;
    engineVersion: string;
    parametersVersion: number;
    descriptor: number[];
}

// Why a valid template wasn't saved; the attendance / pickup is recorded anyway.
export const TemplateSkipReason = [
    'NOT_ENROLLED', // the person has no enrollment in the school
    'LEARNING_DISABLED', // autoLearning = false, learningTemplatePerPerson < 1 or no face parameters
    'STAFF_ONLY', // learOnlyPersonnelRecognitions: pickups don't teach
    'LOW_CONFIDENCE',
    'LOW_MARGIN',
    'LOW_POSE_SIMILARITY',
    'LOW_ANTI_FRAUD',
    'HEAD_TURNED',
    'FACE_TOO_SMALL',
    'TOO_FREQUENT', // learned one less than learningFrequencyPerPerson days ago
    'DUPLICATE', // too similar to one already saved
] as const;
export type TemplateSkipReason = (typeof TemplateSkipReason)[number];

// Outcome of the template in the response of POST /api/attendance/station and POST /api/pickups/station.
export interface LearnedTemplateResult {
    templateId: string | null; // learned face template saved with it
    templateSkipReason: TemplateSkipReason | null; // set when a template was sent but not saved
}

// Attendance or pickup the template is saved with.
export interface LearnedTemplateEvent {
    schoolId: string;
    stationId: string | null;
    attendanceId?: string; // person STAFF
    pickupId?: string; // person GUARDIAN
}
