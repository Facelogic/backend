import { ForeignKeyConstraintError, Op, type WhereOptions } from "sequelize";
import { UserStatus } from "../../constants/user-status.ts";
import { Classroom, FaceEnrollment, Invitation, Role, School, sequelize, Session, Shift, Staff, User } from "../../db/models/index.ts";
import { isSuperadmin, resolveSchoolId } from "../../helper/school-scope.helper.ts";
import { STAFF_ROLE_CODE, toUserStatusKey } from "../../helper/user.helper.ts";
import type { StaffAttributes, StaffInstance } from "../../interfaces/models/staff.interface.ts";
import type { UserAttributes, UserInstance } from "../../interfaces/models/user.interface.ts";
import type {
    CreateStaffInput,
    StaffCreated,
    StaffDetail,
    StaffListFilters,
    StaffListItem,
    StaffSimpleItem,
    StaffUpdated,
    UpdateStaffInput,
} from "../../interfaces/staff.interface.ts";
import { limaDate } from "../../utils/date.util.ts";
import HttpError from "../../utils/http-error.ts";
import { parsePagination, toPaginated, type Paginated } from "../../utils/pagination.util.ts";
import { containsPattern, isUuid } from "../../utils/text.util.ts";
import { insertUser, parseNewUser, parseUserChanges, saveUserChanges, sendInvitation } from "../user/user.service.ts";

const EMPTY = '-';

// ---- Parsing helpers

function parseDepartment(raw: unknown): string {
    const department = String(raw ?? '').trim();
    if (!department) throw new HttpError(400, 'El área (department) es obligatoria');
    if (department.length > 60) throw new HttpError(400, 'department debe tener como máximo 60 caracteres');
    return department;
}

// Optional shift; it must belong to the given school. '' / null means no shift.
async function parseShiftId(raw: unknown, schoolId: string): Promise<string | null> {
    const shiftId = String(raw ?? '').trim();
    if (!shiftId) return null;
    if (!isUuid(shiftId)) throw new HttpError(400, 'shiftId inválido');
    const shift = await Shift.findOne({ where: { id: shiftId, schoolId }, attributes: ['id'] });
    if (!shift) throw new HttpError(404, 'Turno no encontrado');
    return shift.id;
}

// ---- Mapping

// Date of the face enrollment (dd/mm/yyyy, Lima) or "-" when the staff member isn't enrolled.
const faceDate = (staff: StaffInstance) => (staff.faceEnrollment ? limaDate(staff.faceEnrollment.enrolledAt) : EMPTY);

function toListItem(staff: StaffInstance): StaffListItem {
    return {
        id: staff.id,
        userId: staff.userId,
        name: staff.user?.name ?? '',
        position: staff.user?.position || EMPTY,
        department: staff.department,
        face: faceDate(staff),
        faceEnrolled: Boolean(staff.faceEnrollment),
    };
}

function toDetail(staff: StaffInstance): StaffDetail {
    const user = staff.user!;
    return {
        id: staff.id,
        userId: user.id,
        name: user.name,
        email: user.email,
        phone: user.phone,
        position: user.position,
        documentTypeId: user.documentTypeId,
        document: user.document,
        roleId: user.roleId,
        role: user.role?.code ?? '',
        schoolId: user.schoolId,
        school: user.school?.name ?? null,
        status: toUserStatusKey(user.status),
        department: staff.department,
        shiftId: staff.shiftId,
        shift: staff.shift?.name ?? null,
        face: faceDate(staff),
        faceEnrolled: Boolean(staff.faceEnrollment),
        faceEnrollmentId: staff.faceEnrollment?.id ?? null,
    };
}

// Loads an active staff member the current user can manage (same school unless SUPERADMIN), or 404.
// The school of a staff member is the one of its user.
async function findManageable(id: string, currentUser?: UserInstance): Promise<StaffInstance> {
    if (!currentUser) throw new HttpError(401, 'No autenticado');
    const staff = isUuid(id)
        ? await Staff.findOne({
            where: { id, active: true },
            include: [
                {
                    model: User,
                    as: 'user',
                    required: true,
                    include: [
                        { model: Role, as: 'role', attributes: ['code'] },
                        { model: School, as: 'school', attributes: ['name'] },
                    ],
                },
                { model: Shift, as: 'shift', attributes: ['name'] },
                { model: FaceEnrollment, as: 'faceEnrollment', attributes: ['id', 'enrolledAt'] },
            ],
        })
        : null;
    if (!staff?.user) throw new HttpError(404, 'Personal no encontrado');
    if (!isSuperadmin(currentUser) && staff.user.schoolId !== currentUser.schoolId) throw new HttpError(404, 'Personal no encontrado');
    return staff;
}

// ---- List

// Active staff ordered by name, paginated: name, position (cargo), department (área) and face enrollment
// ("-" when not enrolled). A SUPERADMIN sees every school (optional schoolId filter); any other role only its own.
export async function list(filters: StaffListFilters = {}, currentUser?: UserInstance): Promise<Paginated<StaffListItem>> {
    if (!currentUser) throw new HttpError(401, 'No autenticado');
    const { page, pageSize, limit, offset } = parsePagination(filters);

    const userWhere: WhereOptions<UserAttributes>[] = [];
    if (isSuperadmin(currentUser)) {
        const schoolId = String(filters.schoolId ?? '').trim();
        if (schoolId) {
            if (!isUuid(schoolId)) throw new HttpError(400, 'schoolId inválido');
            userWhere.push({ schoolId });
        }
    } else {
        userWhere.push({ schoolId: resolveSchoolId(currentUser) });
    }
    const name = String(filters.name ?? '').trim().replace(/\s+/g, ' ');
    if (name) userWhere.push({ name: { [Op.iLike]: containsPattern(name) } });

    const staffWhere: WhereOptions<StaffAttributes>[] = [{ active: true }];
    const department = String(filters.department ?? '').trim();
    if (department) staffWhere.push({ department: { [Op.iLike]: containsPattern(department) } });
    const shiftId = String(filters.shiftId ?? '').trim();
    if (shiftId) {
        if (!isUuid(shiftId)) throw new HttpError(400, 'shiftId inválido');
        staffWhere.push({ shiftId });
    }

    const { rows, count } = await Staff.findAndCountAll({
        where: { [Op.and]: staffWhere },
        attributes: ['id', 'userId', 'department'],
        include: [
            { model: User, as: 'user', attributes: ['name', 'position'], required: true, where: { [Op.and]: userWhere } },
            { model: FaceEnrollment, as: 'faceEnrollment', attributes: ['id', 'enrolledAt'] },
        ],
        order: [[{ model: User, as: 'user' }, 'name', 'ASC'], ['id', 'ASC']],
        distinct: true,
        limit,
        offset,
    });
    return toPaginated(rows.map(toListItem), count, page, pageSize);
}

// Active staff of one school, only id and full name (for selects/filters). APP_ADMIN / DOOR_STAFF always get
// their own school; a SUPERADMIN must send schoolId. The school and name come from the staff member's user.
export async function listSimple(schoolIdParam: unknown, currentUser?: UserInstance): Promise<StaffSimpleItem[]> {
    const schoolId = resolveSchoolId(currentUser, schoolIdParam);
    const items = await Staff.findAll({
        where: { active: true },
        attributes: ['id'],
        include: [{ model: User, as: 'user', attributes: ['name'], required: true, where: { schoolId } }],
        order: [[{ model: User, as: 'user' }, 'name', 'ASC'], ['id', 'ASC']],
    });
    return items.map((staff) => ({ id: staff.id, name: staff.user?.name ?? '' }));
}

// Detail of one staff member with its user's data (to fill the edit form).
export async function get(id: string, currentUser?: UserInstance): Promise<StaffDetail> {
    return toDetail(await findManageable(id, currentUser));
}

// ---- Create / update / delete

// Creates a staff member: first its user (same fields and rules as POST /api/user, position required) and then the
// Staff row linked to it by userId, both in one transaction. Staff only stores department and shiftId (optional,
// must belong to the user's school); the school is the one of its user.
// roleId is optional: without it the staff member gets the STAFF role (no console access, e.g. a teacher that only
// clocks in at the station) and email is optional too. With a role with access (APP_ADMIN, DOOR_STAFF) email is
// required and, after the commit, the user gets the invitation email; if it can't be sent invitationSent is false
// and it can be resent with POST /api/user/:userId/invitation. Without access invitationSent is null.
// APP_ADMIN always creates in its own school; a SUPERADMIN must send schoolId.
export async function create(input: CreateStaffInput, currentUser?: UserInstance): Promise<StaffCreated> {
    const schoolId = resolveSchoolId(currentUser, input.schoolId);
    const userData = await parseNewUser({ ...input, schoolId }, currentUser, { requirePosition: true, staff: true });
    const department = parseDepartment(input.department);
    const shiftId = await parseShiftId(input.shiftId, schoolId);

    const { user, staff } = await sequelize.transaction(async (transaction) => {
        const user = await insertUser(userData, transaction);
        try {
            const staff = await Staff.create({ userId: user.id, department, shiftId }, { transaction });
            return { user, staff };
        } catch (err) {
            if (err instanceof ForeignKeyConstraintError) throw new HttpError(400, 'Turno no encontrado');
            throw new HttpError(500, (err as Error).message);
        }
    });

    const consoleAccess = user.status === UserStatus.INVITED;
    return { id: staff.id, userId: user.id, consoleAccess, invitationSent: consoleAccess ? await sendInvitation(user) : null };
}

// Updates only the fields sent, in one transaction. User fields (name, email, phone, position, documentTypeId,
// document, roleId) follow the rules of PUT /api/user/:id, except that position can't be cleared, roleId may be the
// STAFF role (no console access) and email can be cleared while the role is STAFF; department and shiftId
// ('' / null removes the shift; it must belong to the staff member's school) are saved in Staff.
// Changing the access:
//   - to STAFF: pending invitations are discarded, sessions closed and an INVITED user becomes ACTIVE (it can't log in).
//   - from STAFF to a role with access: a user that never set a password becomes INVITED and gets the invitation
//     after the commit (the result says whether it was sent); one that already had access keeps its password.
// The school can't be changed here.
export async function update(id: string, input: UpdateStaffInput, currentUser?: UserInstance): Promise<StaffUpdated> {
    const staff = await findManageable(id, currentUser);
    const user = staff.user!;
    if (input.schoolId !== undefined && String(input.schoolId ?? '').trim() !== (user.schoolId ?? '')) {
        throw new HttpError(400, 'No se puede cambiar el colegio del personal');
    }

    const { name, email, phone, position, documentTypeId, document, roleId } = input;
    const userChanges = await parseUserChanges(user, { name, email, phone, position, documentTypeId, document, roleId }, { staff: true });
    if (position !== undefined && !userChanges.position) throw new HttpError(400, 'El cargo (position) es obligatorio');

    // Access change (STAFF <-> a role with console access).
    const wasStaff = user.role?.code === STAFF_ROLE_CODE;
    const newRole = userChanges.roleId && userChanges.roleId !== user.roleId
        ? await Role.findByPk(userChanges.roleId, { attributes: ['code'] })
        : null;
    const losesAccess = Boolean(newRole) && !wasStaff && newRole!.code === STAFF_ROLE_CODE;
    const getsAccess = Boolean(newRole) && wasStaff && newRole!.code !== STAFF_ROLE_CODE;
    if (losesAccess && user.id === currentUser!.id) throw new HttpError(400, 'No puedes quitarte el acceso a la consola');
    if (losesAccess && user.status === UserStatus.INVITED) userChanges.status = UserStatus.ACTIVE;
    if (getsAccess && !user.passwordHash && user.status !== UserStatus.DISABLED) userChanges.status = UserStatus.INVITED;

    const staffChanges: Partial<StaffAttributes> = {};
    if (input.department !== undefined) staffChanges.department = parseDepartment(input.department);
    if (input.shiftId !== undefined) {
        if (!user.schoolId) throw new HttpError(400, 'El personal no tiene colegio asignado');
        staffChanges.shiftId = await parseShiftId(input.shiftId, user.schoolId);
    }

    await sequelize.transaction(async (transaction) => {
        await saveUserChanges(user, userChanges, transaction);
        if (losesAccess) {
            await Invitation.destroy({ where: { userId: user.id, usedAt: null }, transaction });
            await Session.destroy({ where: { userId: user.id }, transaction });
        }
        if (!Object.keys(staffChanges).length) return;
        try {
            await staff.update(staffChanges, { transaction });
        } catch (err) {
            if (err instanceof ForeignKeyConstraintError) throw new HttpError(400, 'Turno no encontrado');
            throw new HttpError(500, (err as Error).message);
        }
    });

    return { invitationSent: getsAccess && user.status === UserStatus.INVITED ? await sendInvitation(user) : null };
}

// Soft delete (time entries reference the row, so it can't be removed): the staff member is marked inactive, its
// user is disabled and its sessions are closed, and it stops being the tutor of its classrooms. The face
// enrollment is kept. Nobody can delete the staff record of their own account.
export async function remove(id: string, currentUser?: UserInstance): Promise<void> {
    const staff = await findManageable(id, currentUser);
    if (staff.userId === currentUser!.id) throw new HttpError(400, 'No puedes eliminar tu propia cuenta');

    await sequelize.transaction(async (transaction) => {
        await staff.update({ active: false }, { transaction });
        await Classroom.update({ staffId: null }, { where: { staffId: staff.id }, transaction });
        await User.update({ status: UserStatus.DISABLED }, { where: { id: staff.userId }, transaction });
        await Session.destroy({ where: { userId: staff.userId }, transaction });
    });
}
