// HTML email with the link to choose a new password (parents' web). Table-based layout with inline styles so it
// renders in Gmail, Outlook and mobile clients.

export interface PasswordResetTemplateData {
  name: string;
  email: string;
  resetUrl: string;
  expiresInMinutes: number;
}

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const expiresLabel = (minutes: number) =>
  minutes % 60 === 0 ? (minutes === 60 ? '1 hora' : `${minutes / 60} horas`) : `${minutes} minutos`;

export const passwordResetSubject = () => 'Recupera tu contraseña de Facelogic';

export function passwordResetHtml(data: PasswordResetTemplateData): string {
  const name = escapeHtml(data.name);
  const url = escapeHtml(data.resetUrl);
  const expires = expiresLabel(data.expiresInMinutes);
  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light">
  <title>Recupera tu contraseña</title>
</head>
<body style="margin:0;padding:0;background-color:#f1f5f9;font-family:'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;">Elige una nueva contraseña. El enlace vence en ${expires}.</div>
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
              <h1 style="margin:0 0 16px 0;font-size:22px;color:#0f172a;">Hola, ${name}</h1>
              <p style="margin:0 0 16px 0;font-size:15px;line-height:24px;color:#334155;">
                Recibimos una solicitud para cambiar la contraseña de tu cuenta. Para elegir una nueva, pulsa el botón:
              </p>
            </td>
          </tr>
          <tr>
            <td align="center" style="padding:8px 40px 28px 40px;">
              <a href="${url}" target="_blank" style="display:inline-block;padding:14px 40px;font-size:16px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:8px;background-color:#2563eb;">
                Cambiar contraseña
              </a>
            </td>
          </tr>
          <tr>
            <td style="padding:0 40px 32px 40px;">
              <p style="margin:0;font-size:13px;line-height:20px;color:#64748b;">
                El enlace vence en <strong>${expires}</strong> y solo puede usarse una vez. Si el botón no funciona, entra a
                <a href="${url}" target="_blank" style="color:#2563eb;word-break:break-all;">${url}</a>.
              </p>
            </td>
          </tr>
          <tr>
            <td style="background-color:#f8fafc;border-top:1px solid #e2e8f0;padding:20px 40px;">
              <p style="margin:0;font-size:12px;line-height:18px;color:#94a3b8;">
                Si no pediste este cambio, ignora este correo: tu contraseña actual sigue funcionando.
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

export function passwordResetText(data: PasswordResetTemplateData): string {
  return [
    `Hola, ${data.name}:`,
    '',
    'Recibimos una solicitud para cambiar la contraseña de tu cuenta de Facelogic. Para elegir una nueva, entra a:',
    '',
    data.resetUrl,
    '',
    `El enlace vence en ${expiresLabel(data.expiresInMinutes)} y solo puede usarse una vez.`,
    'Si no pediste este cambio, ignora este correo.',
  ].join('\n');
}
