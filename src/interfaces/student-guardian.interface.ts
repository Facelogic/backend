import type { AppStatus, CodeValidity } from "../db/models/enums.ts";

// TUTOR = the student's primary guardian ("Authorization"."isPrimaryGuardian" = true);
// AUTHORIZED = another adult authorized for the student (isPrimaryGuardian = false).
export const GuardianKind = ['TUTOR', 'AUTHORIZED'] as const;
export type GuardianKind = (typeof GuardianKind)[number];

// Item of GET /api/students/:id/guardians: the guardian with its authorization for this student.
export interface StudentGuardianItem {
    guardianId: string;
    authorizationId: string;
    type: GuardianKind;
    name: string;
    documentTypeId: string;
    documentType: string | null;
    document: string;
    email: string | null;
    phone: string | null;
    relationship: string;
    canPickUp: boolean;
    receivesNotifications: boolean;
    validUntil: string | null;
    expired: boolean;
    receivesPhotos: boolean;
    imageUseAuthorized: boolean;
    // When it authorized the registration and use of its face (biometric data); null = not authorized.
    biometricConsentAt: string | null;
    appStatus: AppStatus;
    // The guardian created its account in the parents' web.
    hasAccount: boolean;
    // Expiry of the pending invitation code (null once it has an account or if none was sent).
    invitationExpiresAt: string | null;
    hasFaceEnrollment: boolean;
    createdDate: string;
}

// Body of POST /api/students/:id/guardians (type, name, documentTypeId, document, email and relationship required) and
// PUT /api/students/:id/guardians/:guardianId (only the fields sent are changed).
export interface StudentGuardianInput {
    type?: unknown;
    name?: unknown;
    documentTypeId?: unknown;
    document?: unknown;
    email?: unknown;
    phone?: unknown;
    relationship?: unknown;
    canPickUp?: unknown;
    receivesNotifications?: unknown;
    validUntil?: unknown;
    receivesPhotos?: unknown;
    imageUseAuthorized?: unknown;
}

// Body of PUT /api/guardians/:id (admin): only the fields sent are changed.
export interface GuardianUpdateInput {
    name?: unknown;
    documentTypeId?: unknown;
    document?: unknown;
    email?: unknown;
    phone?: unknown;
    receivesPhotos?: unknown;
    imageUseAuthorized?: unknown;
}

// Body of PUT /api/guardian-portal/me (the logged-in guardian): only the fields sent are changed.
// biometricConsent: "Autorizo el registro y uso de mi rostro (dato biométrico) para el recojo de mis hijos" (required to
// enroll its face). imageUseAuthorized: "Autorizo que mi foto aparezca en los avisos de salida que reciben los otros tutores".
export interface GuardianProfileInput extends Pick<GuardianUpdateInput, 'name' | 'email' | 'phone' | 'receivesPhotos' | 'imageUseAuthorized'> {
    biometricConsent?: unknown;
}

// Body of POST /api/guardian-portal/invitation/validate and (with password) POST /api/guardian-portal/account.
export interface GuardianInvitationInput {
    document?: unknown;
    code?: unknown;
}

export interface GuardianAccountInput extends GuardianInvitationInput {
    password?: unknown;
    confirmPassword?: unknown;
}

// Profile of the logged-in guardian (GET /api/guardian-portal/me).
export interface GuardianProfile {
    guardianId: string;
    userId: string;
    name: string;
    email: string | null;
    phone: string | null;
    documentTypeId: string;
    documentType: string | null;
    document: string;
    // codeValidity: how long a pickup code created now would last.
    school: { id: string; name: string; phone: string | null; address: string | null; codeValidity: CodeValidity } | null;
    receivesPhotos: boolean;
    imageUseAuthorized: boolean;
    biometricConsent: boolean;
    biometricConsentAt: string | null;
    hasFaceEnrollment: boolean;
    appStatus: AppStatus;
}

// Item of GET /api/guardian-portal/students: a child the logged-in guardian is linked to.
export interface GuardianStudentItem {
    studentId: string;
    firstName: string;
    lastName: string;
    type: GuardianKind;
    relationship: string;
    // Is its tutor: can list, add and remove the people who pick it up.
    canManage: boolean;
}

// Item of GET /api/guardians/search. "Guardian" keeps the full name in a single column (name).
export interface GuardianSearchItem {
    id: string;
    name: string;
    document: string;
    documentTypeId: string;
    documentType: string | null;
    email: string | null;
    phone: string | null;
}
