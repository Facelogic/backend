import { Op } from 'sequelize';
import config from '../config/index.ts';
import { Invitation, Role, School } from '../db/models/index.ts';
import type { UserInstance } from '../interfaces/models/user.interface.ts';
import { sendInvitationEmail } from '../services/mail/index.ts';
import { generateToken, hashToken } from './auth.helper.ts';

// Frontend page where an invited user sets its password and activates the account.
const ACTIVATE_PATH = '/activar';

// Link of the invitation email: <FRONTEND_URL>/activar#token=<token>
// Browsers never send the fragment to a server, so the token stays out of server logs and Referer headers.
export function buildAcceptUrl(token: string): string {
  if (!config.frontendUrl) throw new Error('FRONTEND_URL no está configurado');
  const url = new URL(ACTIVATE_PATH, config.frontendUrl);
  url.hash = new URLSearchParams({ token }).toString();
  return url.toString();
}

// Creates a fresh invitation for the user (previous pending ones are discarded, so only the
// latest link works) and emails it. Only the token hash is stored.
export async function issueInvitation(user: UserInstance): Promise<void> {
  // Staff without console access (role STAFF) may have no email; they are never invited.
  if (!user.email) throw new Error('El usuario no tiene correo electrónico');
  const email = user.email;
  const { ttlHours } = config.invitation;
  const token = generateToken();
  // Built first: a missing or invalid FRONTEND_URL must not discard the pending invitation.
  const acceptUrl = buildAcceptUrl(token);

  await Invitation.destroy({ where: { userId: user.id, usedAt: { [Op.is]: null } } });
  await Invitation.create({
    userId: user.id,
    tokenHash: hashToken(token),
    expiresAt: new Date(Date.now() + ttlHours * 3_600_000),
  });

  const [role, school] = await Promise.all([
    Role.findByPk(user.roleId, { attributes: ['name'] }),
    user.schoolId ? School.findByPk(user.schoolId, { attributes: ['name'] }) : null,
  ]);

  await sendInvitationEmail({
    name: user.name,
    email,
    roleName: role?.name ?? null,
    schoolName: school?.name ?? null,
    acceptUrl,
    expiresInHours: ttlHours,
  });
}
