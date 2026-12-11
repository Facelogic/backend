import { Op, UniqueConstraintError, type Transaction } from 'sequelize';
import { Classroom, DocumentType, Guardian, PickupCode, Student } from '../db/models/index.ts';
import type { PickupCodeInstance } from '../interfaces/models/pickup-code.interface.ts';
import { generateReadableCode, normalizeReadableCode } from '../utils/code.util.ts';
import HttpError from '../utils/http-error.ts';
import { hashToken } from './auth.helper.ts';

// Temporary pickup code: created by a guardian from the parents' web when none of the authorized adults can pick the
// student up, for one specific person (name + document). It lasts 12 hours and works once: the pickup registered with
// it (POST /api/pickups, method CODE) marks it USED. Only its SHA-256 ("fingerprint") is stored.
export const PICKUP_CODE_TTL_HOURS = 12;

export const pickupCodeFingerprint = (code: string) => hashToken(normalizeReadableCode(code));

// Inserts the code with a fresh random value (retried on the unlikely clash with an existing fingerprint).
export async function insertPickupCode(
    data: { schoolId: string; studentId: string; requestedById: string; recipientName: string; recipientDocumentTypeId: string; recipientDocument: string },
    transaction?: Transaction,
): Promise<{ code: string; pickupCode: PickupCodeInstance }> {
    for (let attempt = 0; attempt < 5; attempt++) {
        const code = generateReadableCode();
        try {
            const pickupCode = await PickupCode.create({
                ...data,
                fingerprint: pickupCodeFingerprint(code),
                expiresAt: new Date(Date.now() + PICKUP_CODE_TTL_HOURS * 3_600_000),
            }, { transaction });
            return { code, pickupCode };
        } catch (err) {
            if (!(err instanceof UniqueConstraintError)) throw err;
        }
    }
    throw new Error('No se pudo generar un código de recojo único');
}

// The VALID, unexpired code of the school that matches the text typed at the door, with its student and recipient,
// or throws. A VALID code found past its expiry is marked EXPIRED.
export async function findUsablePickupCode(schoolId: string, raw: unknown, transaction?: Transaction): Promise<PickupCodeInstance> {
    const text = normalizeReadableCode(raw);
    if (!text) throw new HttpError(400, 'pickupCode es obligatorio');
    const pickupCode = await PickupCode.findOne({
        where: { fingerprint: pickupCodeFingerprint(text), schoolId },
        include: [
            {
                model: Student,
                as: 'student',
                attributes: ['id', 'firstName', 'lastName', 'active'],
                include: [{ model: Classroom, as: 'classroom', attributes: ['grade', 'section'] }],
            },
            { model: DocumentType, as: 'recipientDocumentType', attributes: ['name'] },
            { model: Guardian, as: 'requestedBy', attributes: ['id', 'name'] },
        ],
        transaction,
    });
    if (!pickupCode) throw new HttpError(404, 'Código de recojo no encontrado');
    if (pickupCode.status === 'USED') throw new HttpError(410, 'El código de recojo ya fue utilizado');
    if (pickupCode.status === 'REVOKED') throw new HttpError(410, 'El código de recojo fue anulado');
    if (pickupCode.status === 'EXPIRED' || pickupCode.expiresAt <= new Date()) {
        if (pickupCode.status === 'VALID') await pickupCode.update({ status: 'EXPIRED' }, { transaction });
        throw new HttpError(410, 'El código de recojo ha expirado');
    }
    if (!pickupCode.student?.active) throw new HttpError(404, 'Estudiante no encontrado');
    return pickupCode;
}

// Marks the code USED (guarded, so two pickups can't use it at the same time).
export async function consumePickupCode(pickupCodeId: string, transaction: Transaction): Promise<void> {
    const [used] = await PickupCode.update(
        { status: 'USED', usedAt: new Date() },
        { where: { id: pickupCodeId, status: 'VALID', expiresAt: { [Op.gt]: new Date() } }, transaction },
    );
    if (!used) throw new HttpError(410, 'El código de recojo ya fue utilizado o ha expirado');
}
