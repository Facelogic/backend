import { UniqueConstraintError } from "sequelize";
import { Authorization, DocumentType, FaceEnrollment, Guardian, sequelize, Student } from "../../db/models/index.ts";
import {
    checkGuardianDocument,
    DUPLICATED_DOCUMENT,
    guardianConflict,
    hasPendingInvitation,
    parseGuardianChanges,
    parseRequiredText,
    saveGuardianChanges,
    trySendGuardianInvitation,
    type GuardianChanges,
} from "../../helper/guardian.helper.ts";
import { isSuperadmin } from "../../helper/school-scope.helper.ts";
import type { AuthorizationAttributes, AuthorizationInstance } from "../../interfaces/models/authorization.interface.ts";
import type { GuardianInstance } from "../../interfaces/models/guardian.interface.ts";
import type { StudentInstance } from "../../interfaces/models/student.interface.ts";
import type { UserInstance } from "../../interfaces/models/user.interface.ts";
import { GuardianKind, type StudentGuardianInput, type StudentGuardianItem } from "../../interfaces/student-guardian.interface.ts";
import { formattedDate, limaIsoDate } from "../../utils/date.util.ts";
import HttpError from "../../utils/http-error.ts";
import { parseBoolean } from "../../utils/parse.util.ts";
import { isUuid } from "../../utils/text.util.ts";

// Tutors and authorized adults of a student. A person is a "Guardian" of the school (unique by document), so the
// same adult can be linked to several students (siblings); the link with each student is an "Authorization":
//   - TUTOR      -> isPrimaryGuardian = true  (by default picks up and receives notifications)
//   - AUTHORIZED -> isPrimaryGuardian = false (by default picks up, no notifications)
// Removing one revokes the authorization ("revokedAt"); the guardian, its face enrollment and history stay.
// The guardian's email gets an invitation code to create its account in the parents' web (see guardian.helper.ts).

export type AuthorizationChanges = Partial<Pick<AuthorizationAttributes,
    'relationship' | 'canPickUp' | 'receivesNotifications' | 'isPrimaryGuardian' | 'validUntil'>>;

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function parseKind(value: unknown): GuardianKind {
    const text = String(value ?? '').trim().toUpperCase();
    if (!text) throw new HttpError(400, 'type es obligatorio');
    if (!(GuardianKind as readonly string[]).includes(text)) throw new HttpError(400, `type debe ser ${GuardianKind.join(' o ')}`);
    return text as GuardianKind;
}

// "YYYY-MM-DD", a real date not before today (Lima); null or '' means no expiry.
function parseValidUntil(value: unknown): string | null {
    const text = String(value ?? '').trim();
    if (!text) return null;
    const match = DATE_RE.exec(text);
    const date = match ? new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))) : null;
    if (!date || date.toISOString().slice(0, 10) !== text) throw new HttpError(400, 'validUntil debe tener el formato YYYY-MM-DD');
    if (text < limaIsoDate(new Date())) throw new HttpError(400, 'validUntil no puede ser una fecha pasada');
    return text;
}

// Splits the body into guardian and authorization changes. With partial = false (create) the required fields must
// be there and the defaults are filled in.
function parseInput(input: StudentGuardianInput, partial: boolean) {
    const guardian = parseGuardianChanges(input, partial);
    const authorization: AuthorizationChanges = {};

    let kind: GuardianKind | undefined;
    if (input.type !== undefined || !partial) {
        kind = parseKind(input.type);
        authorization.isPrimaryGuardian = kind === 'TUTOR';
    }
    if (input.relationship !== undefined || !partial) authorization.relationship = parseRequiredText('relationship', input.relationship, 40);
    if (input.canPickUp !== undefined) authorization.canPickUp = parseBoolean('canPickUp', input.canPickUp);
    else if (!partial) authorization.canPickUp = true;
    if (input.receivesNotifications !== undefined) {
        authorization.receivesNotifications = parseBoolean('receivesNotifications', input.receivesNotifications);
    } else if (!partial) authorization.receivesNotifications = kind === 'TUTOR';
    if (input.validUntil !== undefined) authorization.validUntil = parseValidUntil(input.validUntil);

    return { guardian, authorization };
}

// An active student the current user can manage (same school unless SUPERADMIN), or 404.
async function findStudent(id: string, currentUser: UserInstance): Promise<StudentInstance> {
    const student = isUuid(id) ? await Student.findByPk(id, { attributes: ['id', 'schoolId', 'active'] }) : null;
    if (!student || !student.active) throw new HttpError(404, 'Estudiante no encontrado');
    if (!isSuperadmin(currentUser) && student.schoolId !== currentUser.schoolId) throw new HttpError(404, 'Estudiante no encontrado');
    return student;
}

// The current (not revoked) authorization of a guardian for the student, with its guardian, or 404.
async function findAuthorization(student: StudentInstance, guardianId: string): Promise<AuthorizationInstance> {
    const authorization = isUuid(guardianId)
        ? await Authorization.findOne({
            where: { studentId: student.id, guardianId, revokedAt: null },
            include: [{ model: Guardian, as: 'guardian', include: [{ model: DocumentType, as: 'documentType', attributes: ['name'] }] }],
        })
        : null;
    if (!authorization?.guardian) throw new HttpError(404, 'Tutor o adulto autorizado no encontrado para el estudiante');
    return authorization;
}

function toItem(authorization: AuthorizationInstance, today: string): StudentGuardianItem {
    const guardian = authorization.guardian!;
    return {
        guardianId: guardian.id,
        authorizationId: authorization.id,
        type: authorization.isPrimaryGuardian ? 'TUTOR' : 'AUTHORIZED',
        name: guardian.name,
        documentTypeId: guardian.documentTypeId,
        documentType: guardian.documentType?.name ?? null,
        document: guardian.document,
        email: guardian.email,
        phone: guardian.phone,
        relationship: authorization.relationship,
        canPickUp: authorization.canPickUp,
        receivesNotifications: authorization.receivesNotifications,
        validUntil: authorization.validUntil,
        expired: authorization.validUntil !== null && authorization.validUntil < today,
        receivesPhotos: guardian.receivesPhotos,
        imageUseAuthorized: guardian.imageUseAuthorized,
        biometricConsentAt: guardian.consentSignedAt ? guardian.consentSignedAt.toISOString() : null,
        appStatus: guardian.appStatus,
        hasAccount: guardian.userId !== null,
        invitationExpiresAt: guardian.userId === null && guardian.invitationExpiresAt ? guardian.invitationExpiresAt.toISOString() : null,
        hasFaceEnrollment: Boolean(guardian.faceEnrollment),
        createdDate: formattedDate(authorization.createdAt),
    };
}

// A person added by a parent from the parents' web: always AUTHORIZED, can pick up, no notifications. Only name,
// documentTypeId, document, email, phone, relationship and validUntil are taken from the body.
export function parseAuthorizedPersonInput(input: StudentGuardianInput) {
    const { name, documentTypeId, document, email, phone, relationship, validUntil } = input;
    return parseInput(
        { name, documentTypeId, document, email, phone, relationship, validUntil, type: 'AUTHORIZED', canPickUp: true, receivesNotifications: false },
        false,
    );
}

// Tutors first, then authorized adults; each group by name. Expired ones are listed (expired = true).
export async function list(studentId: string, currentUser?: UserInstance): Promise<StudentGuardianItem[]> {
    if (!currentUser) throw new HttpError(401, 'No autenticado');
    return listForStudent(await findStudent(studentId, currentUser));
}

// Same, for a student already checked by the caller (also used by the parents' web).
export async function listForStudent(student: StudentInstance): Promise<StudentGuardianItem[]> {
    const authorizations = await Authorization.findAll({
        where: { studentId: student.id, revokedAt: null },
        include: [{
            model: Guardian,
            as: 'guardian',
            required: true,
            include: [
                { model: DocumentType, as: 'documentType', attributes: ['name'] },
                { model: FaceEnrollment, as: 'faceEnrollment', attributes: ['id'] },
            ],
        }],
        order: [['isPrimaryGuardian', 'DESC'], [{ model: Guardian, as: 'guardian' }, 'name', 'ASC'], ['id', 'ASC']],
    });
    const today = limaIsoDate(new Date());
    return authorizations.map((authorization) => toItem(authorization, today));
}

// Adds a tutor or authorized adult to the student. If the school already has a guardian with that document (e.g. a
// sibling's tutor) it is reused and its name/email/phone/photo flags are updated with the ones sent; its document type
// must be the same. A previously removed authorization for the same person is restored with the new data.
// Unless the guardian already has an account, an invitation code is emailed when the guardian is new, its email
// changed or it has no valid pending code. invitationSent is null when no email was needed and false when it failed.
export async function create(studentId: string, input: StudentGuardianInput, currentUser?: UserInstance): Promise<{ id: string; invitationSent: boolean | null }> {
    if (!currentUser) throw new HttpError(401, 'No autenticado');
    const student = await findStudent(studentId, currentUser);
    return addGuardian(student, parseInput(input, false), { updateExisting: true });
}

// Links a person to a student already checked by the caller. With updateExisting = false (a parent adding someone from
// the parents' web) an existing guardian of the school is linked as it is: its data (and its account's email) is
// never changed by the data sent, and no invitation is sent to it.
export async function addGuardian(
    student: StudentInstance,
    changes: { guardian: GuardianChanges; authorization: AuthorizationChanges },
    { updateExisting }: { updateExisting: boolean },
): Promise<{ id: string; invitationSent: boolean | null }> {
    await checkGuardianDocument(changes.guardian);
    const { documentTypeId, document } = changes.guardian as Required<GuardianChanges>;

    let result: { guardian: GuardianInstance; invite: boolean };
    try {
        result = await sequelize.transaction(async (transaction) => {
            let guardian = await Guardian.findOne({ where: { schoolId: student.schoolId, document }, transaction });
            let invite: boolean;
            if (guardian && guardian.documentTypeId !== documentTypeId) throw new HttpError(409, `${DUPLICATED_DOCUMENT} con otro tipo de documento`);
            if (guardian && !updateExisting) {
                invite = false;
            } else if (guardian) {
                const emailChanged = await saveGuardianChanges(guardian, changes.guardian, transaction);
                invite = !guardian.userId && (emailChanged || !hasPendingInvitation(guardian));
            } else {
                guardian = await Guardian.create({ ...changes.guardian, name: changes.guardian.name!, documentTypeId, document, schoolId: student.schoolId }, { transaction });
                invite = true;
            }

            const current = await Authorization.findOne({ where: { studentId: student.id, guardianId: guardian.id }, transaction });
            if (current && !current.revokedAt) throw new HttpError(409, 'La persona ya está registrada como tutor o adulto autorizado del estudiante');
            const data = { validUntil: null, ...changes.authorization, revokedAt: null } as AuthorizationChanges & { revokedAt: null };
            if (current) await current.update(data, { transaction });
            else await Authorization.create({ ...data, studentId: student.id, guardianId: guardian.id, relationship: data.relationship! }, { transaction });

            return { guardian, invite };
        });
    } catch (err) {
        // (studentId, guardianId) of Authorization: the same person added twice at once. The rest are person conflicts.
        if (err instanceof UniqueConstraintError && ['studentId', 'guardianId'].includes(err.errors[0]?.path ?? '')) {
            throw new HttpError(409, 'La persona ya está registrada como tutor o adulto autorizado del estudiante');
        }
        throw guardianConflict(err) ?? err;
    }

    // After the commit: a mail failure must not undo the registration.
    const invitationSent = result.invite ? await trySendGuardianInvitation(result.guardian) : null;
    return { id: result.guardian.id, invitationSent };
}

// Updates only the fields sent. Name, document, email, phone and photo flags belong to the person, so they also change for
// the other students it is linked to (and for its account, if it has one); type, relationship, canPickUp,
// receivesNotifications and validUntil only for this one. A new email of a guardian without account gets a new
// invitation code (invitationSent as in create).
export async function update(studentId: string, guardianId: string, input: StudentGuardianInput, currentUser?: UserInstance): Promise<{ invitationSent: boolean | null }> {
    if (!currentUser) throw new HttpError(401, 'No autenticado');
    const student = await findStudent(studentId, currentUser);
    const authorization = await findAuthorization(student, guardianId);
    const guardian = authorization.guardian!;
    const changes = parseInput(input, true);
    await checkGuardianDocument(changes.guardian, guardian);

    let invite = false;
    try {
        await sequelize.transaction(async (transaction) => {
            invite = await saveGuardianChanges(guardian, changes.guardian, transaction);
            if (Object.keys(changes.authorization).length) await authorization.update(changes.authorization, { transaction });
        });
    } catch (err) {
        throw guardianConflict(err) ?? err;
    }
    return { invitationSent: invite ? await trySendGuardianInvitation(guardian) : null };
}

// Revokes the authorization: the person can no longer pick up the student nor receives its notifications.
export async function remove(studentId: string, guardianId: string, currentUser?: UserInstance): Promise<void> {
    if (!currentUser) throw new HttpError(401, 'No autenticado');
    await revokeGuardian(await findStudent(studentId, currentUser), guardianId, { onlyAuthorized: false });
}

// Same, for a student already checked by the caller. With onlyAuthorized (parents' web) tutors can't be removed.
export async function revokeGuardian(student: StudentInstance, guardianId: string, { onlyAuthorized }: { onlyAuthorized: boolean }): Promise<void> {
    const authorization = await findAuthorization(student, guardianId);
    if (onlyAuthorized && authorization.isPrimaryGuardian) throw new HttpError(403, 'Solo el colegio puede quitar a un tutor');
    await authorization.update({ revokedAt: new Date() });
}
