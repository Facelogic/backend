import { sendNotification, setVapidDetails, WebPushError } from 'web-push';
import config from '../../config/index.ts';
import { PushSubscription } from '../../db/models/index.ts';

// Web Push (VAPID) to the parents' app: every browser / installed PWA where the guardian enabled notifications has a
// row in "PushSubscription". The service worker of the app receives the JSON payload (PushMessage) and shows it.

export const WEB_PUSH_CHANNEL = 'WEB_PUSH';

export interface PushMessage {
    title: string;
    body: string;
    // Page of the parents' app to open when the notification is clicked (relative path).
    url: string;
    // Notifications with the same tag replace each other on the device (e.g. the reminders of a student).
    tag?: string;
    // Extra data for the app: type, notificationId, studentId, pickupId...
    data?: Record<string, unknown>;
}

export interface PushResult {
    sent: boolean;
    // Why it wasn't sent (stored in "Notification"."undeliveredReason").
    reason: string | null;
}

const { publicKey, privateKey, subject } = config.webPush;
export const isPushConfigured = Boolean(publicKey && privateKey && subject);
if (isPushConfigured) setVapidDetails(subject, publicKey, privateKey);

export const pushPublicKey = () => (isPushConfigured ? publicKey : null);

// Push services keep a message up to this long while the device is offline.
const TTL_SECONDS = 12 * 60 * 60;

// Sends the message to every subscription of the guardian. Subscriptions the push service reports as gone
// (404 / 410) are deleted. Never throws: the result says whether at least one device accepted it.
export async function sendPushToGuardian(guardianId: string, message: PushMessage): Promise<PushResult> {
    if (!isPushConfigured) {
        console.log(`[push] (sin VAPID) ${guardianId}: ${message.title} - ${message.body}`);
        return { sent: false, reason: 'Web Push no configurado' };
    }
    const subscriptions = await PushSubscription.findAll({ where: { guardianId } });
    if (!subscriptions.length) return { sent: false, reason: 'Sin notificaciones activadas en la app' };

    const payload = JSON.stringify(message);
    let sent = false;
    let lastError: string | null = null;
    await Promise.all(subscriptions.map(async (subscription) => {
        try {
            await sendNotification(
                { endpoint: subscription.endpoint, keys: { p256dh: subscription.p256dh, auth: subscription.auth } },
                payload,
                { TTL: TTL_SECONDS, urgency: 'high', ...(message.tag && { topic: topicOf(message.tag) }) },
            );
            sent = true;
            await subscription.update({ lastSuccessAt: new Date() }).catch(() => undefined);
        } catch (err) {
            if (err instanceof WebPushError && (err.statusCode === 404 || err.statusCode === 410)) {
                await subscription.destroy().catch(() => undefined);
                lastError = 'Suscripción vencida';
            } else {
                lastError = err instanceof WebPushError ? `Error del servicio push (${err.statusCode})` : 'Error al enviar push';
                console.error(`[push] ${guardianId}:`, err instanceof Error ? err.message : err);
            }
        }
    }));
    return sent ? { sent, reason: null } : { sent, reason: lastError };
}

// The Topic header only allows up to 32 URL-safe base64 characters.
const topicOf = (tag: string) => tag.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32);
