import { Guardian, PushSubscription, sequelize } from "../../db/models/index.ts";
import type { UserInstance } from "../../interfaces/models/user.interface.ts";
import { isPushConfigured, pushPublicKey, sendPushToGuardian } from "../../services/push/index.ts";
import HttpError from "../../utils/http-error.ts";
import { findOwnGuardian } from "./guardian-portal-student.service.ts";

// Web Push subscriptions of the parents' app. Flow in the app:
//   1. GET /push/public-key -> VAPID key for pushManager.subscribe({ userVisibleOnly: true, applicationServerKey }).
//   2. POST /push/subscriptions with subscription.toJSON() -> the guardian's appStatus becomes NOTIFICATIONS_ENABLED.
//   3. DELETE /push/subscriptions { endpoint } when the user turns notifications off (or on logout).

export interface PushSubscriptionInput {
    endpoint?: unknown;
    keys?: { p256dh?: unknown; auth?: unknown } | unknown;
    userAgent?: unknown;
}

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');

export function getPublicKey() {
    return { enabled: isPushConfigured, publicKey: pushPublicKey() };
}

// The guardian's appStatus follows its subscriptions: NOTIFICATIONS_ENABLED while it has any, INSTALLED without them.
async function syncAppStatus(guardianId: string): Promise<'NOTIFICATIONS_ENABLED' | 'INSTALLED'> {
    const count = await PushSubscription.count({ where: { guardianId } });
    const appStatus = count ? 'NOTIFICATIONS_ENABLED' : 'INSTALLED';
    await Guardian.update({ appStatus }, { where: { id: guardianId } });
    return appStatus;
}

// POST /api/guardian-portal/push/subscriptions. Saves (or moves to this guardian) the browser's subscription; the same
// endpoint is one row, so re-subscribing only refreshes its keys.
export async function subscribe(input: PushSubscriptionInput, userAgent: string | undefined, user?: UserInstance) {
    const guardian = await findOwnGuardian(user);
    const endpoint = text(input.endpoint);
    const keys = (typeof input.keys === 'object' && input.keys ? input.keys : {}) as { p256dh?: unknown; auth?: unknown };
    const p256dh = text(keys.p256dh);
    const auth = text(keys.auth);

    let url: URL;
    try {
        url = new URL(endpoint);
    } catch {
        throw new HttpError(400, 'endpoint inválido');
    }
    if (url.protocol !== 'https:' || endpoint.length > 1000) throw new HttpError(400, 'endpoint inválido');
    if (!p256dh || p256dh.length > 200 || !auth || auth.length > 100) throw new HttpError(400, 'keys.p256dh y keys.auth son obligatorios');
    const agent = (text(input.userAgent) || userAgent || '').slice(0, 300) || null;

    const subscription = await sequelize.transaction(async (transaction) => {
        const current = await PushSubscription.findOne({ where: { endpoint }, transaction, lock: transaction.LOCK.UPDATE });
        if (current) return current.update({ guardianId: guardian.id, p256dh, auth, userAgent: agent }, { transaction });
        return PushSubscription.create({ guardianId: guardian.id, endpoint, p256dh, auth, userAgent: agent }, { transaction });
    });
    const appStatus = await syncAppStatus(guardian.id);
    return { id: subscription.id, appStatus };
}

// DELETE /api/guardian-portal/push/subscriptions { endpoint } (without endpoint: every subscription of the guardian).
export async function unsubscribe(input: { endpoint?: unknown }, user?: UserInstance) {
    const guardian = await findOwnGuardian(user);
    const endpoint = text(input.endpoint);
    const removed = await PushSubscription.destroy({ where: { guardianId: guardian.id, ...(endpoint && { endpoint }) } });
    const appStatus = await syncAppStatus(guardian.id);
    return { removed, appStatus };
}

// GET /api/guardian-portal/push/subscriptions. Devices with notifications enabled (without their keys).
export async function listSubscriptions(user?: UserInstance) {
    const guardian = await findOwnGuardian(user);
    const rows = await PushSubscription.findAll({ where: { guardianId: guardian.id }, order: [['createdAt', 'DESC']] });
    return rows.map((row) => ({
        id: row.id,
        endpoint: row.endpoint,
        userAgent: row.userAgent,
        createdAt: row.createdAt.toISOString(),
        lastSuccessAt: row.lastSuccessAt ? row.lastSuccessAt.toISOString() : null,
    }));
}

// POST /api/guardian-portal/push/test. Sends a test notification to every device of the guardian.
export async function sendTest(user?: UserInstance) {
    const guardian = await findOwnGuardian(user);
    const result = await sendPushToGuardian(guardian.id, {
        title: 'Facelogic',
        body: 'Las notificaciones están activadas en este dispositivo.',
        url: '/',
        tag: 'test',
        data: { type: 'TEST' },
    });
    if (!result.sent) throw new HttpError(409, result.reason ?? 'No se pudo enviar la notificación');
    return result;
}
