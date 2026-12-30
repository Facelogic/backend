import { QueryTypes, type Transaction } from "sequelize";
import { Classroom, School, SchoolMessage, SchoolMessageRecipient, sequelize, User } from "../../db/models/index.ts";
import { parseRequiredText } from "../../helper/guardian.helper.ts";
import { resolveSchoolId } from "../../helper/school-scope.helper.ts";
import type { SchoolMessageInstance } from "../../interfaces/models/school-message.interface.ts";
import type { SchoolMessageRecipientInstance } from "../../interfaces/models/school-message-recipient.interface.ts";
import type { UserInstance } from "../../interfaces/models/user.interface.ts";
import type {
    ReceivedSchoolMessage,
    SchoolMessageCreated,
    SchoolMessageInput,
    SchoolMessageItem,
} from "../../interfaces/school-message.interface.ts";
import { sendPushToGuardian } from "../../services/push/index.ts";
import { limaIsoDate } from "../../utils/date.util.ts";
import HttpError from "../../utils/http-error.ts";
import { parsePagination, toPaginated, type Paginated, type PaginationQuery } from "../../utils/pagination.util.ts";
import { isUuid } from "../../utils/text.util.ts";
import { findOwnGuardian } from "../guardian-portal/guardian-portal-student.service.ts";

// Messages the school writes to the families: to all the school or to one classroom. Only the tutors of the students
// receive them (not the adults authorized to pick up). They can't be edited: to fix one, it is deleted and sent again.

const MAX_TITLE = 100;
const MAX_BODY = 2000;
// A push payload is limited to about 4 KB; the whole text is read in the app.
const MAX_PUSH_BODY = 200;
// Pushes sent at the same time (each one reads its subscriptions from the database).
const PUSH_BATCH = 20;

const MESSAGE_INCLUDE = [
    { model: Classroom, as: 'classroom', attributes: ['id', 'name'] },
    { model: User, as: 'sentBy', attributes: ['name'] },
];

const classroomOf = ({ classroom }: SchoolMessageInstance) => (classroom ? { id: classroom.id, name: classroom.name } : null);

const toItem = (message: SchoolMessageInstance): SchoolMessageItem => ({
    id: message.id,
    title: message.title,
    body: message.body,
    classroom: classroomOf(message),
    sentBy: message.sentBy?.name ?? null,
    sentAt: message.sentAt.toISOString(),
});

// Unlike the title, the body keeps its line breaks.
function parseBody(value: unknown): string {
    const text = String(value ?? '').replace(/\r\n?/g, '\n').trim();
    if (!text) throw new HttpError(400, 'body es obligatorio');
    if (text.length > MAX_BODY) throw new HttpError(400, `body debe tener como máximo ${MAX_BODY} caracteres`);
    return text;
}

async function findClassroom(value: unknown, schoolId: string) {
    if (value === undefined || value === null || value === '') return null;
    const classroom = isUuid(value) ? await Classroom.findOne({ where: { id: value, schoolId }, attributes: ['id', 'name'] }) : null;
    if (!classroom) throw new HttpError(404, 'Aula no encontrada');
    return classroom;
}

// Tutors (current authorization) of the active students of the school or classroom. `notify`: receives notifications
// for at least one of them; the others only see the message in the app.
function tutorsOf(schoolId: string, classroomId: string | null, transaction: Transaction) {
    return sequelize.query<{ guardianId: string; notify: boolean }>(
        `SELECT a."guardianId", bool_or(a."receivesNotifications") AS "notify"
           FROM "Authorization" a
           JOIN "Student" st ON st."id" = a."studentId" AND st."active" AND st."schoolId" = :schoolId
          WHERE a."isPrimaryGuardian" AND a."revokedAt" IS NULL AND (a."validUntil" IS NULL OR a."validUntil" >= :today)
            ${classroomId ? 'AND st."classroomId" = :classroomId' : ''}
          GROUP BY a."guardianId"`,
        { replacements: { schoolId, classroomId, today: limaIsoDate(new Date()) }, type: QueryTypes.SELECT, transaction },
    );
}

// Never throws (see sendPushToGuardian, whose database errors are caught here): the message is already in the app.
async function push(message: SchoolMessageInstance, guardianIds: string[]): Promise<void> {
    const body = message.body.length > MAX_PUSH_BODY ? `${message.body.slice(0, MAX_PUSH_BODY - 1)}…` : message.body;
    const payload = {
        title: message.title,
        body,
        url: '/',
        tag: `msg-${message.id.replaceAll('-', '').slice(0, 28)}`,
        data: { type: 'SCHOOL_MESSAGE', schoolMessageId: message.id },
    };
    for (let i = 0; i < guardianIds.length; i += PUSH_BATCH) {
        await Promise.all(guardianIds.slice(i, i + PUSH_BATCH).map((id) =>
            sendPushToGuardian(id, payload).catch((err) => console.error(`[school-message] ${message.id}:`, err))));
    }
}

// POST /api/school-messages { title, body, classroomId }. The recipients are fixed now: a tutor registered later doesn't
// get it. The pushes are sent before answering, since on Vercel nothing is guaranteed to run after the response.
export async function create(input: SchoolMessageInput, currentUser?: UserInstance): Promise<SchoolMessageCreated> {
    const schoolId = resolveSchoolId(currentUser);
    const title = parseRequiredText('title', input.title, MAX_TITLE);
    const body = parseBody(input.body);
    const classroom = await findClassroom(input.classroomId, schoolId);

    const { message, tutors } = await sequelize.transaction(async (transaction) => {
        const message = await SchoolMessage.create(
            { schoolId, classroomId: classroom?.id ?? null, title, body, sentById: currentUser!.id },
            { transaction },
        );
        const tutors = await tutorsOf(schoolId, message.classroomId, transaction);
        await SchoolMessageRecipient.bulkCreate(
            tutors.map(({ guardianId }) => ({ schoolMessageId: message.id, guardianId })),
            { transaction },
        );
        return { message, tutors };
    });
    await push(message, tutors.filter((tutor) => tutor.notify).map((tutor) => tutor.guardianId));

    if (classroom) message.classroom = classroom;
    message.sentBy = currentUser!;
    return { ...toItem(message), recipients: tutors.length };
}

// GET /api/school-messages?page&pageSize. Messages sent by the school, newest first.
export async function list(filters: PaginationQuery, currentUser?: UserInstance): Promise<Paginated<SchoolMessageItem>> {
    const schoolId = resolveSchoolId(currentUser);
    const { page, pageSize, limit, offset } = parsePagination(filters);
    const { rows, count } = await SchoolMessage.findAndCountAll({
        where: { schoolId },
        include: MESSAGE_INCLUDE,
        order: [['sentAt', 'DESC'], ['id', 'ASC']],
        limit,
        offset,
    });
    return toPaginated(rows.map(toItem), count, page, pageSize);
}

// DELETE /api/school-messages/:id. Hard delete, with its recipients: it disappears from the parents' app.
export async function remove(id: string, currentUser?: UserInstance): Promise<void> {
    const schoolId = resolveSchoolId(currentUser);
    const removed = isUuid(id) ? await SchoolMessage.destroy({ where: { id, schoolId } }) : 0;
    if (!removed) throw new HttpError(404, 'Mensaje no encontrado');
}

// ---- Parents' app

const RECEIVED_INCLUDE = [{
    model: SchoolMessage,
    as: 'schoolMessage',
    required: true,
    include: [
        { model: Classroom, as: 'classroom', attributes: ['id', 'name'] },
        { model: School, as: 'school', attributes: ['name'] },
    ],
}];

function toReceived(recipient: SchoolMessageRecipientInstance): ReceivedSchoolMessage {
    const message = recipient.schoolMessage!;
    return {
        id: message.id,
        title: message.title,
        body: message.body,
        school: message.school?.name ?? '',
        classroom: classroomOf(message),
        sentAt: message.sentAt.toISOString(),
        read: recipient.readAt !== null,
        readAt: recipient.readAt ? recipient.readAt.toISOString() : null,
    };
}

// GET /api/guardian-portal/school-messages?page&pageSize. Newest first, with the number of unread ones.
export async function listReceived(filters: PaginationQuery, user?: UserInstance): Promise<Paginated<ReceivedSchoolMessage> & { unread: number }> {
    const guardian = await findOwnGuardian(user);
    const { page, pageSize, limit, offset } = parsePagination(filters);
    const [{ rows, count }, unread] = await Promise.all([
        SchoolMessageRecipient.findAndCountAll({
            where: { guardianId: guardian.id },
            include: RECEIVED_INCLUDE,
            order: [[{ model: SchoolMessage, as: 'schoolMessage' }, 'sentAt', 'DESC'], ['schoolMessageId', 'ASC']],
            limit,
            offset,
        }),
        SchoolMessageRecipient.count({ where: { guardianId: guardian.id, readAt: null } }),
    ]);
    return { ...toPaginated(rows.map(toReceived), count, page, pageSize), unread };
}

// PUT /api/guardian-portal/school-messages/:id/read. Idempotent: keeps the first readAt.
export async function markRead(id: string, user?: UserInstance): Promise<ReceivedSchoolMessage> {
    const guardian = await findOwnGuardian(user);
    const recipient = isUuid(id)
        ? await SchoolMessageRecipient.findOne({ where: { schoolMessageId: id, guardianId: guardian.id }, include: RECEIVED_INCLUDE })
        : null;
    if (!recipient) throw new HttpError(404, 'Mensaje no encontrado');
    if (!recipient.readAt) await recipient.update({ readAt: new Date() });
    return toReceived(recipient);
}
