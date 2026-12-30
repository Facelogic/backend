import crypto from "node:crypto";
import { Op, UniqueConstraintError, type Transaction } from "sequelize";
import config from "../../config/index.ts";
import { UserStatus } from "../../constants/user-status.ts";
import {
    Authorization,
    DocumentType,
    FaceEnrollment,
    FaceTemplate,
    Guardian,
    LearnedFaceTemplate,
    PasswordReset,
    Role,
    School,
    SchoolSettings,
    sequelize,
    Session,
    Student,
    User,
} from "../../db/models/index.ts";
import { generateToken, hashToken, normalizeEmail } from "../../helper/auth.helper.ts";
import { DEFAULT_CODE_VALIDITY } from "../../helper/pickup-code.helper.ts";
import { sendPasswordResetEmail } from "../../services/mail/index.ts";
import {
    GUARDIAN_ROLE_CODE,
    guardianConflict,
    hashInvitationCode,
    normalizeDocument,
    normalizeInvitationCode,
    parseGuardianChanges,
    saveGuardianChanges,
} from "../../helper/guardian.helper.ts";
import type { GuardianInstance } from "../../interfaces/models/guardian.interface.ts";
import type { StudentInstance } from "../../interfaces/models/student.interface.ts";
import type { UserInstance } from "../../interfaces/models/user.interface.ts";
import type {
    GuardianAccountInput,
    GuardianInvitationInput,
    GuardianProfile,
    GuardianProfileInput,
    GuardianStudentItem,
    StudentGuardianInput,
    StudentGuardianItem,
} from "../../interfaces/student-guardian.interface.ts";
import { limaIsoDate } from "../../utils/date.util.ts";
import { isUuid } from "../../utils/text.util.ts";
import { addGuardian, listForStudent, parseAuthorizedPersonInput, revokeGuardian } from "../student/student-guardian.service.ts";
import HttpError from "../../utils/http-error.ts";
import { parseBoolean } from "../../utils/parse.util.ts";
import { hashPassword } from "../../utils/password.ts";

// Parents' web (public part + the logged-in guardian). Flow:
//   1. The school registers the guardian with its email -> an invitation code (3 days) is emailed.
//   2. POST /invitation/validate { document, code } -> who is invited (the page shows it before asking a password).
//   3. POST /account { document, code, password } -> creates the GUARDIAN user from the guardian's data.
//   4. POST /login -> session only valid in this portal (own cookie).

const MIN_PASSWORD = 8;
const INVALID_CODE = 'Documento o código de invitación incorrecto';

const sameHash = (a: string, b: string) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

// The guardian without account whose pending code matches the document + code, or throws. The same person can be a
// guardian in several schools (one row per school), so every row with that document is checked. A wrong code counts
// as a failed attempt for that document's pending codes; after config.guardianPortal.invitationMaxAttempts the code
// is discarded and the school must send a new one.
async function findInvitedGuardian(input: GuardianInvitationInput): Promise<GuardianInstance> {
    const document = normalizeDocument(input.document);
    const code = normalizeInvitationCode(input.code);
    if (!document || !code) throw new HttpError(400, 'document y code son obligatorios');

    const candidates = await Guardian.findAll({
        where: { document, userId: null, invitationCodeHash: { [Op.ne]: null } },
        include: [
            { model: School, as: 'school', attributes: ['id', 'name'] },
            { model: DocumentType, as: 'documentType', attributes: ['name'] },
        ],
    });
    const hash = hashInvitationCode(code);
    const guardian = candidates.find((candidate) => sameHash(candidate.invitationCodeHash!, hash));

    if (!guardian) {
        const ids = candidates.map((candidate) => candidate.id);
        if (ids.length) {
            await Guardian.increment('invitationFailedAttempts', { where: { id: ids } });
            await Guardian.update(
                { invitationCodeHash: null, invitationExpiresAt: null },
                { where: { id: ids, invitationFailedAttempts: { [Op.gte]: config.guardianPortal.invitationMaxAttempts } } },
            );
        }
        throw new HttpError(400, INVALID_CODE);
    }
    if (!guardian.invitationExpiresAt || guardian.invitationExpiresAt <= new Date()) {
        throw new HttpError(410, 'El código de invitación ha expirado, solicita uno nuevo al colegio');
    }
    // Removed from every student meanwhile: the invitation is no longer valid.
    const links = await Authorization.count({ where: { guardianId: guardian.id, revokedAt: null } });
    if (!links) throw new HttpError(410, 'La invitación ya no es válida');
    return guardian;
}

// Public. Data shown by the registration page before the parent chooses its password.
export async function validateInvitation(input: GuardianInvitationInput) {
    const guardian = await findInvitedGuardian(input);
    return {
        name: guardian.name,
        email: guardian.email,
        documentType: guardian.documentType?.name ?? null,
        document: guardian.document,
        school: guardian.school?.name ?? null,
        expiresAt: guardian.invitationExpiresAt!.toISOString(),
    };
}

// Public. Creates the guardian's user (role GUARDIAN, active) from its data (name, email, phone, document, school) with
// the password sent, and links it to the guardian. The code can only be used once. The parent then logs in.
export async function createAccount(input: GuardianAccountInput): Promise<{ email: string }> {
    const { password, confirmPassword } = input;
    if (typeof password !== 'string' || password.length < MIN_PASSWORD) {
        throw new HttpError(400, `La contraseña debe tener al menos ${MIN_PASSWORD} caracteres`);
    }
    if (confirmPassword !== undefined && confirmPassword !== password) throw new HttpError(400, 'Las contraseñas no coinciden');

    const guardian = await findInvitedGuardian(input);
    if (!guardian.email) throw new HttpError(400, 'El tutor no tiene correo electrónico registrado');
    const role = await Role.findOne({ where: { code: GUARDIAN_ROLE_CODE }, attributes: ['id'] });
    if (!role) throw new Error('No existe el rol GUARDIAN: ejecuta la migración 20261211000000-add-guardian-account');
    const passwordHash = await hashPassword(password);

    try {
        await sequelize.transaction(async (transaction) => {
            const user = await User.create({
                email: guardian.email!,
                name: guardian.name,
                phone: guardian.phone,
                documentTypeId: guardian.documentTypeId,
                document: guardian.document,
                schoolId: guardian.schoolId,
                roleId: role.id,
                status: UserStatus.ACTIVE,
                passwordHash,
            }, { transaction });
            // Guarded so two concurrent submits can't both use the same code.
            const [linked] = await Guardian.update(
                { userId: user.id, invitationCodeHash: null, invitationExpiresAt: null, invitationFailedAttempts: 0, appStatus: 'INSTALLED' },
                { where: { id: guardian.id, userId: null, invitationCodeHash: guardian.invitationCodeHash }, transaction },
            );
            if (!linked) throw new HttpError(410, 'La invitación ya fue utilizada');
        });
    } catch (err) {
        if (err instanceof UniqueConstraintError && err.errors[0]?.path === 'document') {
            throw new HttpError(409, 'Ya existe una cuenta registrada con ese documento');
        }
        throw guardianConflict(err) ?? err;
    }
    return { email: guardian.email };
}

async function findOwnGuardian(user?: UserInstance): Promise<GuardianInstance> {
    if (!user) throw new HttpError(401, 'No autenticado');
    const guardian = await Guardian.findOne({
        where: { userId: user.id },
        include: [
            {
                model: School,
                as: 'school',
                attributes: ['id', 'name', 'phone', 'address'],
                include: [{ model: SchoolSettings, as: 'settings', attributes: ['schoolId', 'codeValidity'] }],
            },
            { model: DocumentType, as: 'documentType', attributes: ['name'] },
            { model: FaceEnrollment, as: 'faceEnrollment', attributes: ['id'] },
        ],
    });
    if (!guardian) throw new HttpError(404, 'La cuenta no está vinculada a un tutor');
    return guardian;
}

function toProfile(guardian: GuardianInstance): GuardianProfile {
    return {
        guardianId: guardian.id,
        userId: guardian.userId!,
        name: guardian.name,
        email: guardian.email,
        phone: guardian.phone,
        documentTypeId: guardian.documentTypeId,
        documentType: guardian.documentType?.name ?? null,
        document: guardian.document,
        school: guardian.school
            ? {
                id: guardian.school.id,
                name: guardian.school.name,
                phone: guardian.school.phone,
                address: guardian.school.address,
                codeValidity: guardian.school.settings?.codeValidity ?? DEFAULT_CODE_VALIDITY,
            }
            : null,
        receivesPhotos: guardian.receivesPhotos,
        imageUseAuthorized: guardian.imageUseAuthorized,
        biometricConsent: guardian.consentSignedAt !== null,
        biometricConsentAt: guardian.consentSignedAt ? guardian.consentSignedAt.toISOString() : null,
        hasFaceEnrollment: Boolean(guardian.faceEnrollment),
        appStatus: guardian.appStatus,
    };
}

export async function getProfile(user?: UserInstance): Promise<GuardianProfile> {
    return toProfile(await findOwnGuardian(user));
}

// PUT /api/guardian-portal/me. The guardian can change its name, email (also its login), phone, photo preferences and
// its two authorizations; the document is only changed by the school. Other fields in the body are ignored.
//   - biometricConsent: registration and use of its face for pickups. Required for the school to enroll its face.
//     Withdrawing it deletes its face enrollment and every template (the school must enroll it again after a new
//     consent). The date of the consent is kept in "Guardian"."consentSignedAt".
//   - imageUseAuthorized (optional): its photo can appear in the exit notices the other guardians receive.
export async function updateProfile(input: GuardianProfileInput, user?: UserInstance): Promise<GuardianProfile> {
    const guardian = await findOwnGuardian(user);
    const { name, email, phone, receivesPhotos, imageUseAuthorized } = input;
    const changes = parseGuardianChanges({ name, email, phone, receivesPhotos, imageUseAuthorized }, true);
    const biometricConsent = input.biometricConsent === undefined ? undefined : parseBoolean('biometricConsent', input.biometricConsent);

    try {
        await sequelize.transaction(async (transaction) => {
            await saveGuardianChanges(guardian, changes, transaction);
            if (biometricConsent === true && !guardian.consentSignedAt) {
                await guardian.update({ consentSignedAt: new Date() }, { transaction });
            } else if (biometricConsent === false && guardian.consentSignedAt) {
                await guardian.update({ consentSignedAt: null }, { transaction });
                await deleteFaceData(guardian.id, transaction);
            }
        });
    } catch (err) {
        throw guardianConflict(err) ?? err;
    }
    return toProfile(await findOwnGuardian(user));
}

// Without biometric consent no face data of the guardian may be kept: its enrollment, templates and learned templates.
async function deleteFaceData(guardianId: string, transaction: Transaction): Promise<void> {
    const enrollment = await FaceEnrollment.findOne({ where: { guardianId }, attributes: ['id'], transaction });
    if (enrollment) await FaceTemplate.destroy({ where: { faceEnrollmentId: enrollment.id }, transaction });
    await LearnedFaceTemplate.destroy({ where: { guardianId }, transaction });
    if (enrollment) await enrollment.destroy({ transaction });
}

// ---- People who can pick up the guardian's children ----------------------------------------------------------------

// A link is current while it isn't revoked nor past its validUntil (Lima date).
const isCurrent = (validUntil: string | null, today: string) => validUntil === null || validUntil >= today;

// GET /api/guardian-portal/students. Active students the guardian is currently linked to. canManage = it is their
// tutor, so it can see and change who picks them up.
export async function listStudents(user?: UserInstance): Promise<GuardianStudentItem[]> {
    const guardian = await findOwnGuardian(user);
    const today = limaIsoDate(new Date());
    const authorizations = await Authorization.findAll({
        where: { guardianId: guardian.id, revokedAt: null },
        include: [{ model: Student, as: 'student', required: true, where: { active: true }, attributes: ['id', 'firstName', 'lastName'] }],
        order: [[{ model: Student, as: 'student' }, 'firstName', 'ASC'], [{ model: Student, as: 'student' }, 'lastName', 'ASC']],
    });
    return authorizations
        .filter((authorization) => isCurrent(authorization.validUntil, today))
        .map((authorization) => ({
            studentId: authorization.student!.id,
            firstName: authorization.student!.firstName,
            lastName: authorization.student!.lastName,
            type: authorization.isPrimaryGuardian ? 'TUTOR' : 'AUTHORIZED',
            relationship: authorization.relationship,
            canManage: authorization.isPrimaryGuardian,
        }));
}

// A student of whom the logged-in guardian is a current tutor, or 404. Authorized adults can't manage anyone.
async function findOwnStudent(studentId: string, user?: UserInstance): Promise<StudentInstance> {
    const guardian = await findOwnGuardian(user);
    const authorization = isUuid(studentId)
        ? await Authorization.findOne({
            where: { guardianId: guardian.id, studentId, revokedAt: null, isPrimaryGuardian: true },
            include: [{ model: Student, as: 'student', required: true, where: { active: true }, attributes: ['id', 'schoolId', 'active'] }],
        })
        : null;
    if (!authorization?.student || !isCurrent(authorization.validUntil, limaIsoDate(new Date()))) {
        throw new HttpError(404, 'Estudiante no encontrado');
    }
    return authorization.student;
}

export async function listStudentGuardians(studentId: string, user?: UserInstance): Promise<StudentGuardianItem[]> {
    return listForStudent(await findOwnStudent(studentId, user));
}

// POST /api/guardian-portal/students/:studentId/guardians. The tutor adds an adult who can pick the student up
// (AUTHORIZED, without notifications). Like the school, it gets an invitation code if it is new to the school. If the
// school already has that person, it is linked as it is (its data is not changed with what the parent sent).
export async function addStudentGuardian(studentId: string, input: StudentGuardianInput, user?: UserInstance) {
    const student = await findOwnStudent(studentId, user);
    return addGuardian(student, parseAuthorizedPersonInput(input), { updateExisting: false });
}

// DELETE /api/guardian-portal/students/:studentId/guardians/:guardianId. Only authorized adults; tutors are removed by
// the school.
export async function removeStudentGuardian(studentId: string, guardianId: string, user?: UserInstance): Promise<void> {
    const student = await findOwnStudent(studentId, user);
    await revokeGuardian(student, guardianId, { onlyAuthorized: true });
}

// ---- Password recovery -----------------------------------------------------------------------------------------------
//   1. POST /password/forgot { email } -> emails a link <GUARDIAN_PORTAL_URL>/recuperar#token=<token> (1 hour). The
//      answer is the same whether the email exists or not, so it can't be used to find accounts.
//   2. POST /password/validate { token } -> who it is for (the page shows it before asking the new password).
//   3. POST /password/reset { token, password, confirmPassword } -> new password; every session of the user is closed.

const RESET_PATH = '/recuperar';
// A new link is not emailed again within this time (repeated clicks, abuse).
const RESET_COOLDOWN_MS = 60 * 1000;
const FORGOT_MESSAGE = 'Si el correo pertenece a una cuenta, te enviamos un enlace para cambiar la contraseña';

function buildResetUrl(token: string): string {
    const base = config.guardianPortal.url;
    if (!URL.canParse(RESET_PATH, base)) {
        console.error('[config] GUARDIAN_PORTAL_URL falta o no es una URL válida: no se puede enviar el enlace de recuperación');
        throw new HttpError(503, 'La recuperación de contraseña no está disponible por el momento, comunícate con el colegio');
    }
    const url = new URL(RESET_PATH, base);
    url.hash = new URLSearchParams({ token }).toString();
    return url.toString();
}

// Active GUARDIAN user with that email, or null.
async function findGuardianUser(email: string) {
    if (!email) return null;
    const user = await User.findOne({ where: { email, status: UserStatus.ACTIVE }, include: [{ model: Role, as: 'role', attributes: ['code'] }] });
    return user?.role?.code === GUARDIAN_ROLE_CODE ? user : null;
}

export async function forgotPassword(input: { email?: unknown }): Promise<{ message: string }> {
    const email = normalizeEmail(input.email);
    if (!email) throw new HttpError(400, 'email es obligatorio');
    // Before looking for the account: a configuration error must not reveal which emails have one.
    const token = generateToken();
    const resetUrl = buildResetUrl(token);
    const user = await findGuardianUser(email);
    if (!user) return { message: FORGOT_MESSAGE };

    const recent = await PasswordReset.findOne({
        where: { userId: user.id, usedAt: null, createdAt: { [Op.gt]: new Date(Date.now() - RESET_COOLDOWN_MS) } },
        attributes: ['id'],
    });
    if (recent) return { message: FORGOT_MESSAGE };

    const { passwordResetTtlMinutes } = config.guardianPortal;
    // Only the latest link works.
    await PasswordReset.destroy({ where: { userId: user.id, usedAt: null } });
    const reset = await PasswordReset.create({
        userId: user.id,
        tokenHash: hashToken(token),
        expiresAt: new Date(Date.now() + passwordResetTtlMinutes * 60_000),
    });
    try {
        await sendPasswordResetEmail({ name: user.name, email, resetUrl, expiresInMinutes: passwordResetTtlMinutes });
    } catch (err) {
        console.error('Failed to send the password reset email:', err);
        // Otherwise a retry within the cooldown would answer that the link was sent.
        await reset.destroy();
        throw new HttpError(502, 'No se pudo enviar el correo, inténtalo más tarde');
    }
    return { message: FORGOT_MESSAGE };
}

async function findPendingReset(token: unknown) {
    if (typeof token !== 'string' || !token.trim()) throw new HttpError(400, 'token es obligatorio');
    const reset = await PasswordReset.findOne({
        where: { tokenHash: hashToken(token.trim()) },
        include: [{ model: User, as: 'user', include: [{ model: Role, as: 'role', attributes: ['code'] }] }],
    });
    if (!reset?.user || reset.user.role?.code !== GUARDIAN_ROLE_CODE) throw new HttpError(404, 'El enlace no existe o ya no es válido');
    if (reset.usedAt) throw new HttpError(410, 'El enlace ya fue utilizado');
    if (reset.expiresAt <= new Date()) throw new HttpError(410, 'El enlace ha expirado, solicita uno nuevo');
    if (reset.user.status !== UserStatus.ACTIVE) throw new HttpError(410, 'La cuenta no está activa');
    return reset as typeof reset & { user: NonNullable<typeof reset.user> };
}

export async function validatePasswordReset(input: { token?: unknown }) {
    const reset = await findPendingReset(input.token);
    return { name: reset.user.name, email: reset.user.email, expiresAt: reset.expiresAt.toISOString() };
}

export async function resetPassword(input: { token?: unknown; password?: unknown; confirmPassword?: unknown }): Promise<{ email: string }> {
    const { password, confirmPassword } = input;
    if (typeof password !== 'string' || password.length < MIN_PASSWORD) {
        throw new HttpError(400, `La contraseña debe tener al menos ${MIN_PASSWORD} caracteres`);
    }
    if (confirmPassword !== undefined && confirmPassword !== password) throw new HttpError(400, 'Las contraseñas no coinciden');

    const reset = await findPendingReset(input.token);
    const passwordHash = await hashPassword(password);
    await sequelize.transaction(async (transaction) => {
        // Guarded so two concurrent submits can't both use the same link.
        const [used] = await PasswordReset.update({ usedAt: new Date() }, { where: { id: reset.id, usedAt: null }, transaction });
        if (!used) throw new HttpError(410, 'El enlace ya fue utilizado');
        await reset.user.update({ passwordHash, failedAttempts: 0, lockedUntil: null }, { transaction });
        await Session.destroy({ where: { userId: reset.user.id }, transaction });
    });
    return { email: reset.user.email ?? '' }; // GUARDIAN users always have an email
}
