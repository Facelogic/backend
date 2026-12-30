import { Op, type WhereOptions } from "sequelize";
import { AlertType } from "../../db/models/enums.ts";
import { Alert, Guardian, Pickup, PickupReview, Student } from "../../db/models/index.ts";
import { isSuperadmin } from "../../helper/school-scope.helper.ts";
import type { AlertItem, AlertListFilters } from "../../interfaces/alert.interface.ts";
import type { AlertAttributes, AlertInstance } from "../../interfaces/models/alert.interface.ts";
import type { PickupReviewInstance } from "../../interfaces/models/pickup-review.interface.ts";
import type { UserInstance } from "../../interfaces/models/user.interface.ts";
import HttpError from "../../utils/http-error.ts";
import { parsePagination, toPaginated, type Paginated } from "../../utils/pagination.util.ts";
import { parseBoolean } from "../../utils/parse.util.ts";
import { isUuid } from "../../utils/text.util.ts";
import { photoUrls } from "../pickup/pickup.service.ts";

// Alerts of a school, e.g. GUARDIAN_DISPUTED: a tutor reported from the parents' web that whoever picked the student
// up wasn't authorized; it comes with the pickup and its photo.

function schoolWhere(currentUser: UserInstance, requested?: unknown): WhereOptions<AlertAttributes> {
    if (!isSuperadmin(currentUser)) {
        if (!currentUser.schoolId) throw new HttpError(403, 'La cuenta no tiene un colegio asignado');
        return { schoolId: currentUser.schoolId };
    }
    const schoolId = String(requested ?? '').trim();
    if (!schoolId) return {};
    if (!isUuid(schoolId)) throw new HttpError(400, 'schoolId inválido');
    return { schoolId };
}

// Tutors that recognize who picked the student up, by pickup, first answer first.
async function recognitionsOf(alerts: AlertInstance[]): Promise<Map<string, PickupReviewInstance[]>> {
    const pickupId = alerts.flatMap((alert) => (alert.type === 'GUARDIAN_DISPUTED' && alert.pickupId ? [alert.pickupId] : []));
    if (!pickupId.length) return new Map();
    const reviews = await PickupReview.findAll({
        where: { pickupId, authorized: true },
        include: [{ model: Guardian, as: 'guardian', attributes: ['name'] }],
        order: [['updatedAt', 'ASC']],
    });
    return Map.groupBy(reviews, (review) => review.pickupId);
}

// Only the answers given after the report: an earlier one doesn't correct it.
const correctionsOf = (alert: AlertInstance, reviews: PickupReviewInstance[] = []): AlertItem['corrections'] => reviews
    .filter((review) => alert.type === 'GUARDIAN_DISPUTED' && review.updatedAt > alert.createdAt)
    .map((review) => ({
        name: review.guardian!.name,
        answeredAt: review.updatedAt.toISOString(),
        note: review.note,
        message: `${review.guardian!.name} indicó después que sí conoce a la persona`,
    }));

// GET /api/alerts. Newest first, paginated. Filters: type, resolved (true / false) and, for SUPERADMIN, schoolId.
export async function list(filters: AlertListFilters = {}, currentUser?: UserInstance): Promise<Paginated<AlertItem>> {
    if (!currentUser) throw new HttpError(401, 'No autenticado');
    const { page, pageSize, limit, offset } = parsePagination(filters);
    const conditions: WhereOptions<AlertAttributes>[] = [schoolWhere(currentUser, filters.schoolId)];

    const type = String(filters.type ?? '').trim().toUpperCase();
    if (type) {
        if (!(AlertType as readonly string[]).includes(type)) throw new HttpError(400, `type debe ser uno de ${AlertType.join(', ')}`);
        conditions.push({ type: type as AlertAttributes['type'] });
    }
    if (String(filters.resolved ?? '').trim()) {
        conditions.push({ resolvedAt: parseBoolean('resolved', filters.resolved) ? { [Op.ne]: null } : null });
    }

    const { rows, count } = await Alert.findAndCountAll({
        where: { [Op.and]: conditions },
        include: [
            { model: Student, as: 'student', attributes: ['id', 'firstName', 'lastName'] },
            { model: Pickup, as: 'pickup', attributes: ['id', 'code', 'pickedUpBy', 'occurredAt', 'photosExpireAt'] },
        ],
        order: [['createdAt', 'DESC'], ['id', 'ASC']],
        limit,
        offset,
    });
    const [urls, recognitions] = await Promise.all([
        photoUrls(rows.flatMap((alert) => (alert.pickup ? [alert.pickup] : []))),
        recognitionsOf(rows),
    ]);

    const items = rows.map((alert): AlertItem => ({
        id: alert.id,
        type: alert.type,
        detail: alert.detail,
        createdAt: alert.createdAt.toISOString(),
        resolvedAt: alert.resolvedAt ? alert.resolvedAt.toISOString() : null,
        note: alert.note,
        student: alert.student ? { id: alert.student.id, firstName: alert.student.firstName, lastName: alert.student.lastName } : null,
        pickup: alert.pickup ? {
            id: alert.pickup.id,
            code: alert.pickup.code,
            pickedUpBy: alert.pickup.pickedUpBy,
            occurredAt: alert.pickup.occurredAt.toISOString(),
            photoUrl: urls.get(alert.pickup.id) ?? null,
        } : null,
        corrections: correctionsOf(alert, recognitions.get(alert.pickupId ?? '')),
    }));
    return toPaginated(items, count, page, pageSize);
}

// PUT /api/alerts/:id/resolve { note? }. Marks the alert as handled by the current user.
export async function resolve(id: string, input: { note?: unknown }, currentUser?: UserInstance): Promise<void> {
    if (!currentUser) throw new HttpError(401, 'No autenticado');
    const alert = isUuid(id) ? await Alert.findOne({ where: { id, ...schoolWhere(currentUser) } }) : null;
    if (!alert) throw new HttpError(404, 'Alerta no encontrada');
    if (alert.resolvedAt) throw new HttpError(409, 'La alerta ya fue resuelta');
    const note = String(input.note ?? '').trim() || null;
    if (note && note.length > 300) throw new HttpError(400, 'note debe tener como máximo 300 caracteres');
    await alert.update({ resolvedAt: new Date(), resolvedById: currentUser.id, note });
}
