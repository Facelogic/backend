import type { NotificationType } from '../db/models/enums.ts';
import { Notification } from '../db/models/index.ts';
import { sendPushToGuardian, WEB_PUSH_CHANNEL, type PushMessage } from '../services/push/index.ts';
import { limaTime } from '../utils/date.util.ts';

// Text of the messages the guardians receive (Web Push) and see in the parents' app (GET /notifications). Built from
// the "Notification" row and its student / pickup, so the app shows the same text the push carried.

// Reason stored while a recorded message hasn't been sent yet (replaced once it is sent or fails).
export const PENDING_REASON = 'Pendiente de envío';

export interface MessageSource {
    id: string;
    type: NotificationType;
    attemptNumber: number;
    student: { id: string; firstName: string; lastName: string };
    pickup?: { id: string; pickedUpBy: string; occurredAt: Date } | null;
    // Reminders: total of the day and exit time ("HH:mm"), when known.
    totalReminders?: number;
    exitTime?: string | null;
}

export const MESSAGE_TITLES: Record<NotificationType, string> = {
    ARRIVAL: 'Llegada al colegio',
    EXIT: 'Salida del colegio',
    UNAUTHORIZED_ALERT: 'Intento de recojo no autorizado',
    REMINDER: 'Recordatorio de recojo',
};

export function messageText(source: MessageSource): { title: string; body: string } {
    const name = `${source.student.firstName} ${source.student.lastName}`;
    const at = source.pickup ? limaTime(source.pickup.occurredAt) : null;
    const title = MESSAGE_TITLES[source.type];
    switch (source.type) {
        case 'EXIT':
            return { title, body: `${source.pickup?.pickedUpBy ?? 'Alguien'} recogió a ${name}${at ? ` a las ${at}` : ''}. ¿Lo reconoces?` };
        case 'UNAUTHORIZED_ALERT':
            return { title, body: `${source.pickup?.pickedUpBy ?? 'Una persona'} intentó recoger a ${name}${at ? ` a las ${at}` : ''} y el colegio no lo permitió.` };
        case 'REMINDER': {
            const count = source.totalReminders ? ` (${source.attemptNumber}/${source.totalReminders})` : '';
            const exit = source.exitTime ? `; su salida fue a las ${source.exitTime}` : '';
            return { title: `${title}${count}`, body: `${name} aún no ha sido recogido(a)${exit}.` };
        }
        case 'ARRIVAL':
            return { title, body: `${name} llegó al colegio.` };
    }
}

export function pushMessage(source: MessageSource): PushMessage {
    return {
        ...messageText(source),
        url: `/alumnos/${source.student.id}`,
        tag: source.type === 'REMINDER' ? `reminder-${source.student.id}` : `${source.type.toLowerCase()}-${source.id}`,
        data: {
            notificationId: source.id,
            type: source.type,
            studentId: source.student.id,
            pickupId: source.pickup?.id ?? null,
            // EXIT: the app asks "¿lo reconoces?" (POST /students/:studentId/pickups/:pickupId/rectify).
            askRecognition: source.type === 'EXIT',
        },
    };
}

// Sends recorded messages (rows created with delivered = false, undeliveredReason = PENDING_REASON) and stores the
// result: channel + delivered, or why it couldn't be sent. Call it after the transaction that created the rows
// commits. Never throws.
export async function deliverMessages(items: { guardianId: string; source: MessageSource }[]): Promise<void> {
    await Promise.all(items.map(async ({ guardianId, source }) => {
        try {
            const result = await sendPushToGuardian(guardianId, pushMessage(source));
            await Notification.update(
                result.sent
                    ? { delivered: true, channel: WEB_PUSH_CHANNEL, undeliveredReason: null }
                    : { delivered: false, channel: null, undeliveredReason: result.reason?.slice(0, 120) ?? 'No enviado' },
                { where: { id: source.id } },
            );
        } catch (err) {
            console.error(`[notification] ${source.id}:`, err);
        }
    }));
}
