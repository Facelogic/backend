import type { UserStatus } from "../constants/user-status.ts";
import type { PaginationQuery } from "../utils/pagination.util.ts";
import type { CreateUserInput } from "./user.interface.ts";

// Item of GET /api/staff/simple.
export interface StaffSimpleItem {
    id: string;
    name: string; // full name (from its user)
}

// Body of POST /api/staff. Creates the user (same fields and rules as POST /api/user, with position required)
// and its staff record. Staff only keeps department and shiftId; the personal data lives in the user.
// roleId and email are optional: without roleId the staff member gets the STAFF role (no console access); a role
// with access requires email.
// schoolId is required for SUPERADMIN; APP_ADMIN always uses its own school.
export interface CreateStaffInput extends CreateUserInput {
    department?: unknown;
    shiftId?: unknown;
}

// Response of POST /api/staff.
export interface StaffCreated {
    id: string; // Staff id
    userId: string;
    consoleAccess: boolean; // false: STAFF role (no login, no invitation)
    invitationSent: boolean | null; // null when there is no invitation to send (no console access)
}

// Result of PUT /api/staff/:id.
export interface StaffUpdated {
    invitationSent: boolean | null; // set only when the staff member just got console access and was invited
}

// Query of GET /api/staff: ?name=&department=&shiftId=&schoolId=&page=&pageSize=
// schoolId is only used by a SUPERADMIN (optional filter); other roles always get their own school.
export interface StaffListFilters extends PaginationQuery {
    name?: unknown;
    department?: unknown;
    shiftId?: unknown;
    schoolId?: unknown;
}

// Item of GET /api/staff.
export interface StaffListItem {
    id: string; // Staff id
    userId: string;
    name: string; // full name (from its user)
    position: string; // job title (from its user); "-" when empty
    department: string;
    face: string; // date of the face enrollment (dd/mm/yyyy, Lima); "-" when not enrolled
    faceEnrolled: boolean;
}

// GET /api/staff/:id: everything needed to fill the edit form.
export interface StaffDetail {
    id: string;
    userId: string;
    name: string;
    email: string | null; // null for staff without console access and no email
    phone: string | null;
    position: string | null;
    documentTypeId: string | null;
    document: string | null;
    roleId: string;
    role: string;
    schoolId: string | null;
    school: string | null;
    status: keyof typeof UserStatus;
    department: string;
    shiftId: string | null;
    shift: string | null;
    face: string;
    faceEnrolled: boolean;
    faceEnrollmentId: string | null;
}

// Body of PUT /api/staff/:id: only the fields sent are changed. User fields (name, email, phone, position,
// documentTypeId, document, roleId) are saved in its user; department and shiftId in the staff row.
// The school can't be changed.
export interface UpdateStaffInput {
    name?: unknown;
    email?: unknown;
    phone?: unknown;
    position?: unknown;
    documentTypeId?: unknown;
    document?: unknown;
    roleId?: unknown;
    department?: unknown;
    shiftId?: unknown;
    schoolId?: unknown;
}
