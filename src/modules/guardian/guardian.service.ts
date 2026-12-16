import { Op } from "sequelize";
import { DocumentType, Guardian, sequelize } from "../../db/models/index.ts";
import {
    checkGuardianDocument,
    guardianConflict,
    issueGuardianInvitation,
    normalizeDocument,
    parseGuardianChanges,
    saveGuardianChanges,
    trySendGuardianInvitation,
} from "../../helper/guardian.helper.ts";
import { isSuperadmin } from "../../helper/school-scope.helper.ts";
import type { GuardianInstance } from "../../interfaces/models/guardian.interface.ts";
import type { UserInstance } from "../../interfaces/models/user.interface.ts";
import type { GuardianSearchItem, GuardianUpdateInput } from "../../interfaces/student-guardian.interface.ts";
import HttpError from "../../utils/http-error.ts";
import { isUuid } from "../../utils/text.util.ts";

// A guardian (the person, not its link with a student) of a school the current user can manage, or 404.
async function findManageable(id: string, currentUser?: UserInstance): Promise<GuardianInstance> {
    if (!currentUser) throw new HttpError(401, 'No autenticado');
    const guardian = isUuid(id) ? await Guardian.findByPk(id) : null;
    if (!guardian || (!isSuperadmin(currentUser) && guardian.schoolId !== currentUser.schoolId)) {
        throw new HttpError(404, 'Tutor no encontrado');
    }
    return guardian;
}

// PUT /api/guardians/:id. Updates only the fields sent: name, documentTypeId, document, email, phone,
// receivesPhotos, imageUseAuthorized. They change for every student the person is linked to and, if it already has an
// account, for its user too. A new email of a guardian without account gets a new invitation code
// (invitationSent: null when no email was needed, false when it couldn't be sent).
export async function update(id: string, input: GuardianUpdateInput, currentUser?: UserInstance): Promise<{ id: string; invitationSent: boolean | null }> {
    const guardian = await findManageable(id, currentUser);
    const changes = parseGuardianChanges(input, true);
    await checkGuardianDocument(changes, guardian);

    let invite = false;
    try {
        invite = await sequelize.transaction((transaction) => saveGuardianChanges(guardian, changes, transaction));
    } catch (err) {
        throw guardianConflict(err) ?? err;
    }
    return { id: guardian.id, invitationSent: invite ? await trySendGuardianInvitation(guardian) : null };
}

// POST /api/guardians/:id/invitation. Emails a new invitation code (the previous one stops working), e.g. when it
// expired. Only for guardians without account.
export async function resendInvitation(id: string, currentUser?: UserInstance): Promise<{ expiresAt: string }> {
    const guardian = await findManageable(id, currentUser);
    if (guardian.userId) throw new HttpError(409, 'El tutor ya creó su cuenta');
    if (!guardian.email) throw new HttpError(400, 'El tutor no tiene correo electrónico registrado');
    try {
        await issueGuardianInvitation(guardian);
    } catch (err) {
        if (err instanceof HttpError) throw err;
        console.error(`[mail] No se pudo enviar la invitación al tutor ${guardian.id}: ${err instanceof Error ? err.message : String(err)}`, err);
        throw new HttpError(502, 'No se pudo enviar el correo de invitación');
    }
    return { expiresAt: guardian.invitationExpiresAt!.toISOString() };
}

const MIN_SEARCH_LENGTH = 3;
const MAX_SEARCH_RESULTS = 20;

// GET /api/guardians/search?document=4567&schoolId=. Guardians (tutors / authorized adults) whose document starts with
// the digits sent (at least 3; spaces ignored), of the user's school (SUPERADMIN: of schoolId, or of every school).
// Only id, name, document, document type, email and phone; at most 20, ordered by document.
export async function search(filters: { document?: unknown; schoolId?: unknown }, currentUser?: UserInstance): Promise<GuardianSearchItem[]> {
    if (!currentUser) throw new HttpError(401, 'No autenticado');
    const document = normalizeDocument(filters.document);
    if (document.length < MIN_SEARCH_LENGTH) throw new HttpError(400, `document debe tener al menos ${MIN_SEARCH_LENGTH} caracteres`);
    if (document.length > 12) throw new HttpError(400, 'document debe tener como máximo 12 caracteres');

    let schoolId: string | null;
    if (isSuperadmin(currentUser)) {
        schoolId = String(filters.schoolId ?? '').trim() || null;
        if (schoolId && !isUuid(schoolId)) throw new HttpError(400, 'schoolId inválido');
    } else {
        if (!currentUser.schoolId) throw new HttpError(403, 'La cuenta no tiene un colegio asignado');
        schoolId = currentUser.schoolId;
    }

    // Escape LIKE wildcards: the document is matched literally.
    const prefix = document.replace(/[\\%_]/g, (c) => `\\${c}`);
    const guardians = await Guardian.findAll({
        where: { document: { [Op.like]: `${prefix}%` }, ...(schoolId && { schoolId }) },
        attributes: ['id', 'name', 'document', 'documentTypeId', 'email', 'phone'],
        include: [{ model: DocumentType, as: 'documentType', attributes: ['name'] }],
        order: [['document', 'ASC'], ['name', 'ASC']],
        limit: MAX_SEARCH_RESULTS,
    });
    return guardians.map((guardian) => ({
        id: guardian.id,
        name: guardian.name,
        document: guardian.document,
        documentTypeId: guardian.documentTypeId,
        documentType: guardian.documentType?.name ?? null,
        email: guardian.email,
        phone: guardian.phone,
    }));
}
