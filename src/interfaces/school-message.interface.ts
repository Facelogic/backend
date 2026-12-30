// Body of POST /api/school-messages.
export interface SchoolMessageInput {
    title?: unknown;
    body?: unknown;
    classroomId?: unknown; // null or absent = all the school
}

// Item of GET /api/school-messages.
export interface SchoolMessageItem {
    id: string;
    title: string;
    body: string;
    classroom: { id: string; name: string } | null; // null = all the school
    sentBy: string | null; // name of the user; null if it no longer exists
    sentAt: string;
}

// Response of POST /api/school-messages.
export interface SchoolMessageCreated extends SchoolMessageItem {
    recipients: number; // tutors that will see it in the app
}

// Item of GET /api/guardian-portal/messages.
export interface ReceivedSchoolMessage {
    id: string;
    title: string;
    body: string;
    sentBy: string | null;
    audience: string; // "Todo el colegio" or the name of the classroom
    sentAt: string;
    readAt: string | null; // of this tutor only
}
