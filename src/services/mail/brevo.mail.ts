import config from '../../config/index.ts';

const BREVO_URL = 'https://api.brevo.com/v3/smtp/email';

export interface MailRecipient {
  email: string;
  name?: string;
}

export interface SendMailInput {
  to: MailRecipient | MailRecipient[];
  subject: string;
  html: string;
  text?: string;
  tags?: string[];
}

// Brevo rejected the request: keeps its answer so the log shows the exact reason.
class BrevoError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly responseBody: string;

  constructor(status: number, responseBody: string, code?: string, detail?: string) {
    super(`Brevo respondió ${status}: ${detail ?? code ?? 'error desconocido'}`);
    this.name = 'BrevoError';
    this.status = status;
    this.code = code;
    this.responseBody = responseBody;
  }
}

// What is known about a failure: Brevo's answer, or the real reason behind fetch's generic "fetch failed".
function errorDetail(err: unknown): Record<string, unknown> {
  if (err instanceof BrevoError) {
    return { error: err.message, status: err.status, code: err.code, responseBody: err.responseBody };
  }
  if (!(err instanceof Error)) return { error: String(err) };
  const detail: Record<string, unknown> = { error: err.message, type: err.name };
  if (err.cause instanceof Error) {
    detail.cause = err.cause.message;
    detail.causeCode = (err.cause as NodeJS.ErrnoException).code;
  }
  return detail;
}

// Logs never carry the full address, the body (it holds the activation link) or the API key.
function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  return at < 1 ? '***' : `${email[0]}***${email.slice(at)}`;
}

// Sends a transactional email through Brevo's REST API. Throws if Brevo isn't configured or rejects the request.
// Returns Brevo's messageId. Every attempt is logged with its outcome.
export async function sendMail(input: SendMailInput): Promise<string> {
  const recipients = Array.isArray(input.to) ? input.to : [input.to];
  const context = { to: recipients.map(({ email }) => maskEmail(email)), subject: input.subject, tags: input.tags ?? [] };
  const startedAt = Date.now();

  console.log('[mail] Enviando correo', context);
  try {
    const messageId = await postToBrevo(input, recipients);
    console.log('[mail] Correo aceptado por Brevo', { ...context, messageId, durationMs: Date.now() - startedAt });
    return messageId;
  } catch (err) {
    const { error, ...detail } = errorDetail(err);
    console.error(`[mail] NO ENVIADO: ${error}`, { ...context, ...detail, durationMs: Date.now() - startedAt });
    throw err;
  }
}

interface BrevoResponse {
  messageId?: string;
  message?: string;
  code?: string;
}

// The answer may not be JSON (e.g. an HTML page from a proxy).
function parseBody(raw: string): BrevoResponse {
  try {
    return (JSON.parse(raw) ?? {}) as BrevoResponse;
  } catch {
    return {};
  }
}

async function postToBrevo({ subject, html, text, tags }: SendMailInput, to: MailRecipient[]): Promise<string> {
  const { brevoApiKey, senderEmail, senderName } = config.mail;
  if (!brevoApiKey || !senderEmail) throw new Error('Brevo no está configurado (BREVO_API_KEY / MAIL_SENDER_EMAIL)');

  const response = await fetch(BREVO_URL, {
    method: 'POST',
    headers: {
      'api-key': brevoApiKey,
      'content-type': 'application/json',
      accept: 'application/json',
    },
    body: JSON.stringify({
      sender: { email: senderEmail, name: senderName },
      to,
      subject,
      htmlContent: html,
      ...(text ? { textContent: text } : {}),
      ...(tags?.length ? { tags } : {}),
    }),
    signal: AbortSignal.timeout(15_000),
  });

  // An unreadable body must not turn an accepted email into a failure.
  const raw = await response.text().catch(() => '');
  const body = parseBody(raw);
  if (!response.ok) throw new BrevoError(response.status, raw.slice(0, 1000), body.code, body.message);
  return body.messageId ?? '';
}
