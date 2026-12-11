import { sendMail } from './brevo.mail.ts';
import {
  guardianInvitationHtml,
  guardianInvitationSubject,
  guardianInvitationText,
  type GuardianInvitationTemplateData,
} from './templates/guardian-invitation.template.ts';
import { invitationHtml, invitationSubject, invitationText, type InvitationTemplateData } from './templates/invitation.template.ts';

export async function sendInvitationEmail(data: InvitationTemplateData): Promise<string> {
  return sendMail({
    to: { email: data.email, name: data.name },
    subject: invitationSubject(),
    html: invitationHtml(data),
    text: invitationText(data),
    tags: ['invitation'],
  });
}

export async function sendGuardianInvitationEmail(data: GuardianInvitationTemplateData): Promise<string> {
  return sendMail({
    to: { email: data.email, name: data.name },
    subject: guardianInvitationSubject(data),
    html: guardianInvitationHtml(data),
    text: guardianInvitationText(data),
    tags: ['guardian-invitation'],
  });
}
