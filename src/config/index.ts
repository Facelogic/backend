import 'dotenv/config';

const env = process.env;
const isProduction = env.NODE_ENV === 'production';

// Without them the API works, but its emails or their links don't. Logged at startup instead of failing on the first request.
if (isProduction) {
  const missing = ['FRONTEND_URL', 'GUARDIAN_PORTAL_URL', 'BREVO_API_KEY', 'MAIL_SENDER_EMAIL'].filter((name) => !env[name]?.trim());
  if (missing.length) console.error(`[config] Faltan variables de entorno: ${missing.join(', ')}. Los correos o sus enlaces no funcionarán`);
}

export default {
  env: env.NODE_ENV || 'development',
  port: Number(env.PORT) || 3000,
  db: {
    // FACELOIGC_DATABASE_URL (Neon/Supabase/etc.) takes precedence over the discrete DB_* vars.
    url: env.FACELOIGC_DATABASE_URL || undefined,
    host: env.FACELOIGC_POSTGRES_HOST,
    port: Number(env.DB_PORT) || 5432,
    database: env.DB_NAME,
    username: env.FACELOIGC_POSTGRES_USER,
    password: env.FACELOIGC_PGPASSWORD,
    ssl: env.DB_SSL === 'true',
    poolMax: Number(env.DB_POOL_MAX) || 5,
  },
  auth: {
    sessionTtlHours: Number(env.SESSION_TTL_HOURS) || 12,
    maxFailedAttempts: Number(env.AUTH_MAX_FAILED_ATTEMPTS) || 5,
    lockMinutes: Number(env.AUTH_LOCK_MINUTES) || 15,
    cookie: {
      name: env.AUTH_COOKIE_NAME || 'session',
      secure: env.AUTH_COOKIE_SECURE ? env.AUTH_COOKIE_SECURE === 'true' : isProduction,
      sameSite: (env.AUTH_COOKIE_SAMESITE || (isProduction ? 'none' : 'lax')) as 'lax' | 'strict' | 'none',
      domain: env.AUTH_COOKIE_DOMAIN || undefined,
    },
  },
  cors: {
    origins: (env.CORS_ORIGINS || '').split(',').map((o) => o.trim()).filter(Boolean),
    allowAnyOrigin: !isProduction,
  },
  docs: {
    // Swagger UI at /api/docs; set SWAGGER_ENABLED=false to hide it.
    enabled: env.SWAGGER_ENABLED !== 'false',
  },
  // Transactional email through Brevo (https://developers.brevo.com/reference/sendtransacemail).
  mail: {
    brevoApiKey: env.BREVO_API_KEY || '',
    senderEmail: env.MAIL_SENDER_EMAIL || '',
    senderName: env.MAIL_SENDER_NAME || 'Facelogic',
  },
  // Domain of the frontend panel, used to build the links sent by email. Required in production.
  frontendUrl: env.FRONTEND_URL?.trim() || (isProduction ? '' : 'http://localhost:5173'),
  invitation: {
    ttlHours: Number(env.INVITATION_TTL_HOURS) || 72,
  },
  // Parents' web: where guardians (tutors) create their account and log in. Their invitation code lasts 3 days.
  guardianPortal: {
    url: env.GUARDIAN_PORTAL_URL?.trim() || (isProduction ? '' : 'http://localhost:5174'),
    invitationTtlHours: Number(env.GUARDIAN_INVITATION_TTL_HOURS) || 72,
    invitationMaxAttempts: Number(env.GUARDIAN_INVITATION_MAX_ATTEMPTS) || 5,
    // Own cookie, so a parent session never replaces (or is taken for) a panel session in the same browser.
    cookieName: env.GUARDIAN_AUTH_COOKIE_NAME || 'guardian_session',
    // A parent session lasts this long since it was last used (it is renewed with use).
    sessionTtlDays: Number(env.GUARDIAN_SESSION_TTL_DAYS) || 30,
    // Password recovery link (<GUARDIAN_PORTAL_URL>/recuperar#token=...).
    passwordResetTtlMinutes: Number(env.GUARDIAN_PASSWORD_RESET_TTL_MINUTES) || 60,
  },
  // Web Push (VAPID) for the parents' app. Generate the keys once with `npx web-push generate-vapid-keys`.
  // Without them messages are only recorded (and logged), not sent.
  webPush: {
    publicKey: env.WEB_PUSH_PUBLIC_KEY?.trim() || '',
    privateKey: env.WEB_PUSH_PRIVATE_KEY?.trim() || '',
    // mailto: or https: URL the push services can contact; defaults to the mail sender.
    subject: env.WEB_PUSH_SUBJECT?.trim() || (env.MAIL_SENDER_EMAIL ? `mailto:${env.MAIL_SENDER_EMAIL}` : ''),
  },
  // Bearer token of the scheduled tasks (/api/internal/*); Vercel sends it on its own. Without it they are disabled.
  cronSecret: env.CRON_SECRET?.trim() || '',
  redisUrl: env.REDIS_URL || undefined,
  // 'blob' = Vercel Blob; 's3' (default) = S3-compatible (MinIO / R2 / S3).
  storageDriver: env.STORAGE_DRIVER === 'blob' ? 'blob' : 's3',
  blob: {
    // Set automatically when the Blob store is connected to the Vercel project.
    storeId: env.BLOB_STORE_ID || undefined,
    presignExpires: Number(env.BLOB_PRESIGN_EXPIRES) || 900,
  },
  s3: {
    endpoint: env.S3_ENDPOINT || undefined,
    region: env.S3_REGION || 'us-east-1',
    bucket: env.S3_BUCKET,
    accessKeyId: env.S3_ACCESS_KEY ?? '',
    secretAccessKey: env.S3_SECRET_KEY ?? '',
    forcePathStyle: env.S3_FORCE_PATH_STYLE === 'true',
    presignExpires: Number(env.S3_PRESIGN_EXPIRES) || 900,
  },
};
