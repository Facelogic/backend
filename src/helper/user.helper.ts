import { UserStatus, type UserStatusKey } from "../constants/user-status.ts";

const STATUS_BY_VALUE = Object.fromEntries(
    Object.entries(UserStatus).map(([key, value]) => [value, key]),
) as Record<UserStatus, UserStatusKey>;

export function toUserStatusKey(value: number): UserStatusKey {
    const key = STATUS_BY_VALUE[value as UserStatus];
    if (!key) throw new Error(`Unknown user status: ${value}`);
    return key;
}
// Role of staff members without access to the console (e.g. teachers that only clock in at the station): they can't
// log in to any portal, get no invitation and may have no email. Managed only from the staff module.
export const STAFF_ROLE_CODE = 'STAFF';
