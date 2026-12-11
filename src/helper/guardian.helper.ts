import crypto from 'node:crypto';
import { UniqueConstraintError, type Transaction } from 'sequelize';
import config from '../config/index.ts';
import { DocumentType, School, User } from '../db/models/index.ts';
import type { GuardianAttributes, GuardianInstance } from '../interfaces/models/guardian.interface.ts';
import { sendGuardianInvitationEmail } from '../services/mail/index.ts';
import type { GuardianUpdateInput } from '../interfaces/student-guardian.interface.ts';
import HttpError from '../utils/http-error.ts';
import { parseBoolean } from '../utils/parse.util.ts';
import { isUuid } from '../utils/text.util.ts';
import { hashToken, isValidEmail, normalizeEmail } from './auth.helper.ts';
import { parsePhone } from './phone.helper.ts';

// Data of the person (shared by every student the guardian is linked to). When the guardian already has an account,
// name, email, phone and document are copied to its "User" too, so the login email always matches.
export type GuardianChanges = Partial<Pick<GuardianAttributes,
    'name' | 'documentTypeId' | 'document' | 'email' | 'phone' | 'receivesPhotos' | 'imageUseAuthorized'>>;

export const DUPLICATED_DOCUMENT = 'El documento ya está registrado para otra persona del colegio';

// Role of the users created for guardians ("Role"."code"). They can only log in to the parents' web.
export const GUARDIAN_ROLE_CODE = 'GUARDIAN';

export function parseRequiredText(field: string, value: unknown, max: number): string {
    const text = String(value ?? '').trim().replace(/\s+/g, ' ');
    if (!text) throw new HttpError(400, `${field} es obligatorio`);
    if (text.length > max) throw new HttpError(400, `${field} debe tener como máximo ${max} caracteres`);
    return text;
}

export function parseGuardianEmail(value: unknown): string {
    const email = normalizeEmail(value);
    if (!email) throw new HttpError(400, 'email es obligatorio');
    if (email.length > 160 || !isValidEmail(email)) throw new HttpError(400, 'Correo electrónico inválido');
    return email;
}

// Documents are stored without spaces (and the parent types it the same way at the invitation step).
export const normalizeDocument = (value: unknown) => String(value ?? '').replace(/\s/g, '');

function parseDocumentTypeId(value: unknown): string {
    const text = String(value ?? '').trim();
    if (!text) throw new HttpError(400, 'documentTypeId es obligatorio');
    if (!isUuid(text)) throw new HttpError(400, 'documentTypeId inválido');
    return text;
}

// The person's fields present in the body. With partial = false (new guardian) name, documentTypeId, document and
// email are required; phone is always optional (null or '' clears it). Email can't be cleared: it is where the
// invitation code and the account login go.
export function parseGuardianChanges(input: GuardianUpdateInput, partial: boolean): GuardianChanges {
    const changes: GuardianChanges = {};
    if (input.name !== undefined || !partial) changes.name = parseRequiredText('name', input.name, 120);
    if (input.documentTypeId !== undefined || !partial) changes.documentTypeId = parseDocumentTypeId(input.documentTypeId);
    if (input.document !== undefined || !partial) changes.document = normalizeDocument(parseRequiredText('document', input.document, 12));
    if (input.email !== undefined || !partial) changes.email = parseGuardianEmail(input.email);
    if (input.phone !== undefined) changes.phone = parsePhone(input.phone);
    if (input.receivesPhotos !== undefined) changes.receivesPhotos = parseBoolean('receivesPhotos', input.receivesPhotos);
    if (input.imageUseAuthorized !== undefined) changes.imageUseAuthorized = parseBoolean('imageUseAuthorized', input.imageUseAuthorized);
    return changes;
}

// The document must match the length of its type (DNI 8, ...). On update only checked when one of the two changes.
export async function checkGuardianDocument(changes: GuardianChanges, current?: GuardianInstance): Promise<void> {
    if (changes.document === undefined && changes.documentTypeId === undefined) return;
    const document = changes.document ?? current!.document;
    const documentTypeId = changes.documentTypeId ?? current!.documentTypeId;
    const type = await DocumentType.findByPk(documentTypeId, { attributes: ['id', 'name', 'size'] });
    if (!type) throw new HttpError(400, 'Tipo de documento no encontrado');
    if (document.length !== type.size) throw new HttpError(400, `${type.name} debe tener ${type.size} caracteres`);
}

// Translates the unique violations of Guardian (schoolId, document) and User (email / document) into a 409.
export function guardianConflict(err: unknown): HttpError | null {
    if (!(err instanceof UniqueConstraintError)) return null;
    const field = err.errors[0]?.path ?? Object.keys(err.fields ?? {})[0];
    if (field === 'email') return new HttpError(409, 'El correo electrónico ya está registrado en otra cuenta');
    if (field === 'userId') return new HttpError(409, 'El tutor ya tiene una cuenta');
    return new HttpError(409, DUPLICATED_DOCUMENT);
}

// Saves the person's changes and, if it has an account, mirrors them to its user. Returns true when the email
// changed and the guardian has no account yet, i.e. a new invitation code must be sent to the new address.
export async function saveGuardianChanges(guardian: GuardianInstance, changes: GuardianChanges, transaction?: Transaction): Promise<boolean> {
    if (!Object.keys(changes).length) return false;
    const emailChanged = changes.email !== undefined && changes.email !== guardian.email;
    await guardian.update(changes, { transaction });

    if (guardian.userId) {
        const userChanges: Record<string, unknown> = {};
        for (const field of ['name', 'email', 'phone', 'document', 'documentTypeId'] as const) {
            if (changes[field] !== undefined) userChanges[field] = changes[field];
        }
        if (Object.keys(userChanges).length) await User.update(userChanges, { where: { id: guardian.userId }, transaction });
    }
    return emailChanged && !guardian.userId;
}

export const hasPendingInvitation = (guardian: GuardianInstance) =>
    Boolean(guardian.invitationCodeHash && guardian.invitationExpiresAt && guardian.invitationExpiresAt > new Date());

// 8 characters without look-alikes (no 0/O, 1/I/L): 32^8 ≈ 10^12 combinations.
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 8;

function generateInvitationCode(): string {
    let code = '';
    for (let i = 0; i < CODE_LENGTH; i++) code += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
    return code;
}

// What the parent types: case and separators (spaces, hyphens) don't matter.
export const normalizeInvitationCode = (value: unknown) => String(value ?? '').toUpperCase().replace(/[\s-]/g, '');

export const hashInvitationCode = (code: string) => hashToken(normalizeInvitationCode(code));

function registerUrl(): string | null {
    if (!config.guardianPortal.url) return null;
    try {
        return new URL('/registro', config.guardianPortal.url).toString();
    } catch {
        return null;
    }
}

// Emails a new invitation code (valid config.guardianPortal.invitationTtlHours, 3 days by default) and stores its
// hash; any previous code stops working. The code is saved only after the email was accepted by the provider.
export async function issueGuardianInvitation(guardian: GuardianInstance): Promise<void> {
    if (guardian.userId) throw new HttpError(409, 'El tutor ya creó su cuenta');
    if (!guardian.email) throw new HttpError(400, 'El tutor no tiene correo electrónico registrado');

    const { invitationTtlHours } = config.guardianPortal;
    const code = generateInvitationCode();
    const school = await School.findByPk(guardian.schoolId, { attributes: ['name'] });

    await sendGuardianInvitationEmail({
        name: guardian.name,
        email: guardian.email,
        code,
        schoolName: school?.name ?? null,
        registerUrl: registerUrl(),
        expiresInHours: invitationTtlHours,
    });

    const now = new Date();
    await guardian.update({
        invitationCodeHash: hashInvitationCode(code),
        invitationExpiresAt: new Date(now.getTime() + invitationTtlHours * 3_600_000),
        invitationFailedAttempts: 0,
        appStatus: 'INVITATION_SENT',
        appInvitedAt: now,
    });
}

// Same, but a mail failure is logged and reported as false instead of failing the request (the guardian is kept and
// the code can be resent with POST /api/guardians/:id/invitation).
export async function trySendGuardianInvitation(guardian: GuardianInstance): Promise<boolean> {
    try {
        await issueGuardianInvitation(guardian);
        return true;
    } catch (err) {
        console.error(`[mail] No se pudo enviar la invitación al tutor ${guardian.id}: ${err instanceof Error ? err.message : String(err)}`, err);
        return false;
    }
}
