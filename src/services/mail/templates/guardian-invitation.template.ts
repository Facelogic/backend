// HTML email with the invitation code a guardian (tutor) uses to create its account in the parents' web.
// Table-based layout with inline styles so it renders in Gmail, Outlook and mobile clients.

export interface GuardianInvitationTemplateData {
  name: string;
  email: string;
  code: string;
  schoolName?: string | null;
  // Registration page of the parents' web; omitted from the email when not configured.
  registerUrl?: string | null;
  expiresInHours: number;
}

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

function expiresLabel(hours: number): string {
  if (hours % 24 === 0) {
    const days = hours / 24;
    return days === 1 ? '24 horas' : `${days} días`;
  }
  return hours === 1 ? '1 hora' : `${hours} horas`;
}

export function guardianInvitationSubject(data: GuardianInvitationTemplateData): string {
  return data.schoolName
    ? `${data.schoolName} te invita a Facelogic: tu código de invitación`
    : 'Tu código de invitación a Facelogic';
}

export function guardianInvitationHtml(data: GuardianInvitationTemplateData): string {
  const name = escapeHtml(data.name);
  const code = escapeHtml(data.code);
  const school = data.schoolName ? escapeHtml(data.schoolName) : null;
  const url = data.registerUrl ? escapeHtml(data.registerUrl) : null;
  const expires = expiresLabel(data.expiresInHours);

  const button = url
    ? `
          <tr>
            <td align="center" style="padding:0 40px 28px 40px;">
              <a href="${url}" target="_blank" style="display:inline-block;padding:14px 40px;font-size:16px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:8px;background-color:#2563eb;">
                Crear mi cuenta
              </a>
            </td>
          </tr>`
    : '';

  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light">
  <title>Invitación a Facelogic</title>
</head>
<body style="margin:0;padding:0;background-color:#f1f5f9;font-family:'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;">Tu código de invitación es ${code}. Vence en ${expires}.</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f1f5f9;">
    <tr>
      <td align="center" style="padding:32px 16px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;background-color:#ffffff;border-radius:12px;overflow:hidden;box-shadow:0 1px 3px rgba(15,23,42,0.08);">
          <tr>
            <td align="center" style="background-color:#1e3a8a;background-image:linear-gradient(135deg,#1e3a8a,#2563eb);padding:32px 24px;">
              <div style="font-size:26px;font-weight:700;color:#ffffff;letter-spacing:0.5px;">Facelogic</div>
              <div style="font-size:14px;color:#bfdbfe;margin-top:6px;">Portal de padres</div>
            </td>
          </tr>
          <tr>
            <td style="padding:36px 40px 8px 40px;">
              <h1 style="margin:0 0 16px 0;font-size:22px;color:#0f172a;">¡Hola, ${name}!</h1>
              <p style="margin:0 0 16px 0;font-size:15px;line-height:24px;color:#334155;">
                ${school ? `<strong>${school}</strong> te registró` : 'Fuiste registrado'} como tutor en <strong>Facelogic</strong>.
                Para crear tu cuenta en el portal de padres, ingresa tu número de documento y este código de invitación:
              </p>
            </td>
          </tr>
          <tr>
            <td align="center" style="padding:8px 40px 28px 40px;">
              <div style="display:inline-block;padding:16px 28px;font-size:30px;font-weight:700;letter-spacing:6px;color:#0f172a;background-color:#f8fafc;border:1px dashed #94a3b8;border-radius:8px;font-family:Consolas,'Courier New',monospace;">${code}</div>
            </td>
          </tr>${button}
          <tr>
            <td style="padding:0 40px 32px 40px;">
              <p style="margin:0;font-size:13px;line-height:20px;color:#64748b;">
                El código es personal y vence en <strong>${expires}</strong>. Si vence, pide al colegio que te envíe uno nuevo.${
                  url ? ` Si el botón no funciona, entra a <a href="${url}" target="_blank" style="color:#2563eb;">${url}</a>.` : ''
                }
              </p>
            </td>
          </tr>
          <tr>
            <td style="background-color:#f8fafc;border-top:1px solid #e2e8f0;padding:20px 40px;">
              <p style="margin:0;font-size:12px;line-height:18px;color:#94a3b8;">
                Si no esperabas este correo, puedes ignorarlo; no se creará ninguna cuenta.
              </p>
              <p style="margin:8px 0 0 0;font-size:12px;line-height:18px;color:#94a3b8;">
                © ${new Date().getFullYear()} Facelogic. Este es un mensaje automático, por favor no respondas.
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

export function guardianInvitationText(data: GuardianInvitationTemplateData): string {
  return [
    `Hola, ${data.name}:`,
    '',
    `${data.schoolName ? `${data.schoolName} te registró` : 'Fuiste registrado'} como tutor en Facelogic.`,
    'Para crear tu cuenta en el portal de padres, ingresa tu número de documento y este código de invitación:',
    '',
    data.code,
    '',
    ...(data.registerUrl ? [data.registerUrl, ''] : []),
    `El código vence en ${expiresLabel(data.expiresInHours)}.`,
    'Si no esperabas este correo, ignóralo.',
  ].join('\n');
}
