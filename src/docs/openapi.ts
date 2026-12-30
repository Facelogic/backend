// OpenAPI 3 spec served by Swagger UI at /api/docs (raw JSON at /api/docs.json).
// Keep it in sync with the routes in src/modules/*/*.routes.ts.

import { TemplateSkipReason } from '../interfaces/learned-template.interface.ts';
import { ValidationMethod } from '../db/models/enums.ts';
import { GuardianKind } from '../interfaces/student-guardian.interface.ts';
import {
  APP_ADMIN_SETTINGS_FIELDS,
  SUPERADMIN_SETTINGS_FIELDS,
  type SchoolSettingsField,
} from '../interfaces/school-settings.interface.ts';

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });

const errorResponse = (description: string) => ({
  description,
  content: { 'application/json': { schema: ref('Error') } },
});

const json = (name: string) => ({ 'application/json': { schema: ref(name) } });

// Most controllers answer `{ status: true, data: ... }`.
const envelope = (data: object) => ({
  type: 'object',
  required: ['status', 'data'],
  properties: { status: { type: 'boolean', example: true }, data },
});
const ok = (description: string, data: object) => ({
  description,
  content: { 'application/json': { schema: envelope(data) } },
});
const okId = (description: string) => ok(description, { type: 'string', format: 'uuid' });
// Paginated lists of the parents' web: `{ status: true, data: { items: [...], pagination: {...} } }`.
const okItems = (description: string, item: object, extra: Record<string, object> = {}) =>
  ok(description, { type: 'object', properties: { items: { type: 'array', items: item }, pagination: ref('Pagination'), ...extra } });

const idParam = {
  name: 'id',
  in: 'path',
  required: true,
  schema: { type: 'string', format: 'uuid' },
};

const query = (name: string, schema: object, description: string) => ({ name, in: 'query', required: false, schema, description });

// Either the session cookie (browsers, Swagger after login) or a bearer token.
const bearer = [{ cookieAuth: [] }, { bearerAuth: [] }];
const guardianBearer = [{ guardianCookieAuth: [] }, { bearerAuth: [] }];
const unauthorized = errorResponse('No autenticado / token inválido o expirado');
const forbidden = errorResponse('Rol sin permiso');

const nullableString = (extra: object = {}) => ({ type: 'string', nullable: true, ...extra });
const nullableDate = { type: 'string', format: 'date-time', nullable: true };

// ---- Enrollment (face descriptors: 1024 numbers per pose, engine "human")
const DESCRIPTOR_LENGTH = 1024;
// Deterministic fake descriptor so the Swagger example passes validation (exactly 1024 numbers).
const sampleDescriptor = (seed: number) =>
  Array.from({ length: DESCRIPTOR_LENGTH }, (_, i) => Number((Math.sin(seed * 1000 + i) * 0.05).toFixed(4)));
const sampleQuality = (yaw: number) => ({ detectionScore: 0.92, yaw, faceWidth: 0.31, brightness: 130, real: 0.8, live: 0.8 });
const samplePoses = [
  { pose: 'FRONT', descriptor: sampleDescriptor(1), quality: sampleQuality(1.5) },
  { pose: 'RIGHT', descriptor: sampleDescriptor(2), quality: sampleQuality(28) },
  { pose: 'LEFT', descriptor: sampleDescriptor(3), quality: sampleQuality(-27) },
];
const enrollmentPoseItem = {
  type: 'object',
  required: ['pose', 'descriptor', 'quality'],
  properties: {
    pose: { type: 'string', enum: ['FRONT', 'RIGHT', 'LEFT'] },
    descriptor: {
      type: 'array',
      minItems: DESCRIPTOR_LENGTH,
      maxItems: DESCRIPTOR_LENGTH,
      items: { type: 'number' },
      description: `Descriptor facial del motor: exactamente ${DESCRIPTOR_LENGTH} números finitos`,
    },
    quality: ref('EnrollmentPoseQuality'),
  },
};
const enrollmentCaptureProps = {
  engine: {
    type: 'object',
    required: ['name', 'version'],
    description: 'Motor que generó los descriptores',
    properties: {
      name: { type: 'string', maxLength: 40, example: 'human' },
      version: { type: 'string', maxLength: 20, example: '3.3.6' },
    },
  },
  parametersVersion: { type: 'integer', minimum: 1, example: 3, description: 'Versión existente de FaceParameters usada al capturar' },
  poses: {
    type: 'array',
    minItems: 3,
    maxItems: 3,
    description: 'Una captura por pose: FRONT, RIGHT y LEFT (en cualquier orden, sin repetir)',
    items: enrollmentPoseItem,
  },
};
const enrollmentDateProps = {
  enrolledAt: { type: 'string', format: 'date-time', description: 'Por defecto ahora; no puede ser futura' },
  consentAt: { type: 'string', format: 'date-time', description: 'Fecha del consentimiento; no puede ser futura' },
  learnedTemplates: { type: 'integer', minimum: 0, maximum: 1000, description: 'Plantillas aprendidas con el uso' },
  lastTemplateAt: { type: 'string', format: 'date-time', nullable: true, description: 'No puede ser anterior a enrolledAt' },
};

// Outcome of the `template` in POST /api/attendance/station and POST /api/pickups/station.
const templateResultProps = {
  templateId: { type: 'string', format: 'uuid', nullable: true, description: 'Plantilla facial guardada; null si no se envió o no se guardó' },
  templateSkipReason: {
    type: 'string',
    enum: [...TemplateSkipReason, null],
    nullable: true,
    description: 'Por qué no se guardó la plantilla enviada (el registro se guarda igual); null si se guardó o no se envió',
  },
};

const FACE_NUMERIC_FIELDS = [
  'recongnitionMinimumSimilarityStudent',
  'recongnitionMinimalLeadStudent',
  'recognitionConsecutiveMatchStudent',
  'recongnitionMinimumAntiFraudStudent',
  'recongnitionMinimumSimilarityStaff',
  'recongnitionMinimalLeadStaff',
  'recognitionConsecutiveMatchStaff',
  'recongnitionMinimumAntiFraudStaff',
  'enrollHeadOn',
  'enrollMinimalLateral',
  'enrollMaximumLateral',
  'learningTemplatePerPerson',
  'learningMinimumConfidence',
  'learningAdvantageOnSecondPlace',
  'learningMinimumSimilarityThreePoses',
  'learningMaximumSimilarityTemplates',
  'learningMinimumAntiFraud',
  'learningMaximumHeadRotation',
  'learningMinimumFaceSize',
  'learningFrequencyPerPerson',
];
const paginationParams = [
  query('page', { type: 'integer', minimum: 1, default: 1 }, 'Número de página (desde 1)'),
  query('pageSize', { type: 'integer', minimum: 1, maximum: 100, default: 10 }, 'Elementos por página (máximo 100)'),
];
// Paginated lists answer `{ status: true, data: [...], pagination: {...} }`.
const okPage = (description: string, item: object) => ({
  description,
  content: {
    'application/json': {
      schema: {
        type: 'object',
        required: ['status', 'data', 'pagination'],
        properties: {
          status: { type: 'boolean', example: true },
          data: { type: 'array', items: item },
          pagination: ref('Pagination'),
        },
      },
    },
  },
});
const schoolIdParam = { name: 'schoolId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } };
const intProp = (min: number, def: number, description: string) => ({ type: 'integer', minimum: min, default: def, description });
const boolProp = (description: string) => ({ type: 'boolean', default: true, description });
// Every editable setting; which role can change each one comes from SUPERADMIN_SETTINGS_FIELDS and
// APP_ADMIN_SETTINGS_FIELDS (src/interfaces/school-settings.interface.ts), so the docs follow the code.
const settingsProps: Record<SchoolSettingsField, object> = {
  photoOnlyWithConsent: boolProp('Solo se envían/guardan fotos de apoderados con consentimiento firmado'),
  photoRetentionDays: intProp(1, 30, 'Días que se conservan las fotos de los retiros'),
  flagUnopened: boolProp('Marcar notificaciones no abiertas'),
  unopenedMinutes: intProp(1, 10, 'Minutos sin abrir tras los que se marca una notificación'),
  disputeButtonEnabled: boolProp('Botón para que el apoderado dispute un retiro'),
  reminderEnabled: boolProp('Enviar recordatorios'),
  reminderMinutes: intProp(1, 30, 'Minutos para el primer recordatorio, desde que termina el tiempo de recojo (hora de salida + pickupTime)'),
  reminderRepeats: intProp(0, 2, 'Repeticiones del recordatorio'),
  reminderIntervalMin: intProp(1, 30, 'Minutos entre repeticiones'),
  codeEnabled: boolProp('Permitir códigos de retiro para terceros'),
  codeValidity: { type: 'string', enum: ['UNTIL_18H', 'FOUR_HOURS'], default: 'UNTIL_18H', description: 'Vigencia del código de recojo: UNTIL_18H = hasta las 18:00 de Lima del día en que se crea (después no se pueden crear); FOUR_HOURS = 4 horas' },
  codesPerStudentPerDay: intProp(1, 1, 'Códigos por alumno por día'),
  codeIssuer: {
    type: 'string',
    enum: ['PRIMARY_GUARDIANS', 'ALL_GUARDIANS'],
    default: 'PRIMARY_GUARDIANS',
    description: 'Quién puede generar códigos',
  },
  attemptsBeforeLock: intProp(1, 3, 'Intentos fallidos antes de bloquear el código'),
  validateFaceOnArrival: boolProp('Validar rostro en la llegada'),
  notifyArrival: boolProp('Notificar la llegada al apoderado'),
  allowNationalId: boolProp('Permitir DNI como método alternativo'),
  notificationShowsValidation: boolProp('La notificación muestra el método de validación'),
  notificationShowsPhoto: boolProp('La notificación incluye la foto'),
  pickupTime: {
    ...intProp(0, 30, 'Minutos de recojo tras la hora de salida de cada horario: mientras dura, el horario está IN_PROGRESS y no se puede modificar ni eliminar'),
    maximum: 720,
  },
};
const pickSettings = (fields: readonly SchoolSettingsField[]) =>
  Object.fromEntries(fields.map((field) => [field, settingsProps[field]]));
const superadminSettingsProps = pickSettings(SUPERADMIN_SETTINGS_FIELDS);
const appAdminSettingsProps = pickSettings(APP_ADMIN_SETTINGS_FIELDS);
// Fields one role can change and the other can't (both can change the ones in both lists).
const superadminOnlySettings = SUPERADMIN_SETTINGS_FIELDS.filter((f) => !(APP_ADMIN_SETTINGS_FIELDS as readonly string[]).includes(f));
const appAdminOnlySettings = APP_ADMIN_SETTINGS_FIELDS.filter((f) => !(SUPERADMIN_SETTINGS_FIELDS as readonly string[]).includes(f));
const sharedSettings = SUPERADMIN_SETTINGS_FIELDS.filter((f) => (APP_ADMIN_SETTINGS_FIELDS as readonly string[]).includes(f));
const codeList = (fields: readonly string[]) => (fields.length ? fields.map((f) => `\`${f}\``).join(', ') : 'ninguno');
const versionParam = { name: 'version', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } };
const faceParameterProps = {
  ...Object.fromEntries(FACE_NUMERIC_FIELDS.map((field) => [field, { type: 'number', example: 0.75, description: 'NUMERIC(12,4)' }])),
  autoLearning: { type: 'boolean', default: true },
  learOnlyPersonnelRecognitions: { type: 'boolean', default: true },
};

const timePattern = String.raw`^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$`;

const scheduleFields = {
  level: { type: 'string', enum: ['PRESCHOOL', 'PRIMARY', 'SECONDARY', 'ALL'], description: 'ALL (o TODOS): horario para todos los niveles' },
  startTime: {
    type: 'string',
    pattern: timePattern,
    example: '07:45',
    description: 'HH:MM o HH:MM:SS (24 h). Debe ser anterior a endTime.',
  },
  endTime: { type: 'string', pattern: timePattern, example: '13:30', description: 'HH:MM o HH:MM:SS (24 h)' },
  days: {
    type: 'array',
    items: { type: 'string', enum: ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'] },
    minItems: 1,
    example: ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY'],
    description:
      'Días de la semana en que aplica el horario (también se aceptan números 1 = lunes ... 7 = domingo). ' +
      'Por defecto, de lunes a viernes.',
  },
  type: {
    type: 'string',
    enum: ['PERMANENT', 'TEMPORARY'],
    description:
      'Tipo de horario. PERMANENT: sin fechas (si se envían startDate/endDate responde 400; al actualizar borra las ' +
      'fechas). TEMPORARY: requiere startDate (enviada o ya guardada en el horario). Si se omite, lo deciden las ' +
      'fechas: con startDate es TEMPORARY, sin ella PERMANENT.',
  },
  startDate: {
    type: 'string',
    format: 'date',
    nullable: true,
    example: '2026-12-15',
    description:
      'Primer día del horario temporal (yyyy-mm-dd, hora de Lima). Obligatorio con type TEMPORARY. Si se omite ' +
      '(y no hay type), el horario es permanente; al actualizar, null lo vuelve permanente.',
  },
  endDate: {
    type: 'string',
    format: 'date',
    nullable: true,
    example: '2026-12-15',
    description:
      'Último día del horario temporal (inclusive). Por defecto igual a startDate (un solo día). ' +
      'No puede ser una fecha pasada. Al pasar esta fecha, el horario queda INACTIVE automáticamente.',
  },
};

const schoolFields = {
  slug: {
    type: 'string',
    maxLength: 40,
    pattern: '^[a-z0-9]+(?:-[a-z0-9]+)*$',
    example: 'colegio-san-jose',
    description: 'Minúsculas, dígitos y guiones. En POST se deriva del nombre si no se envía.',
  },
  name: { type: 'string', maxLength: 120, example: 'Colegio San José' },
  modularCode: { type: 'string', pattern: '^\\d{7}$', example: '1234567', description: 'Código modular (7 dígitos), único' },
  taxId: { type: 'string', pattern: '^\\d{11}$', example: '20123456789', description: 'RUC (11 dígitos)' },
  address: nullableString({ maxLength: 200 }),
  region: { type: 'string', maxLength: 60, example: 'Lima' },
  province: { type: 'string', maxLength: 60, example: 'Lima' },
  district: { type: 'string', maxLength: 60, example: 'Miraflores' },
  phone: nullableString({
    maxLength: 15,
    example: '+5114567890',
    description: 'Dígitos con "+" opcional al inicio (6–14 dígitos). Se eliminan espacios, guiones y paréntesis. null o "" lo borra.',
  }),
  // photoService: { type: 'string', enum: ['PENDING', 'ACTIVE', 'SUSPENDED', 'INACTIVE'] },
  // photoServiceSince: nullableDate,
  // photoServiceCancelledAt: nullableDate,
  // photoServiceNote: nullableString({ maxLength: 160 }),
  // appPublishedAt: nullableDate,
  // contractSignedAt: nullableDate,
};

const userWritableFields = {
  email: { type: 'string', format: 'email' },
  name: { type: 'string' },
  phone: nullableString({
    maxLength: 15,
    example: '+51987654321',
    description: 'Dígitos con "+" opcional al inicio (6–14 dígitos). Se eliminan espacios, guiones y paréntesis. null o "" lo borra.',
  }),
  position: nullableString({ maxLength: 80, example: 'Coordinadora', description: 'Cargo (opcional). null o "" lo borra.' }),
  document: nullableString({ description: 'Número de documento; su longitud debe estar entre `minSize` y `maxSize` del tipo de documento' }),
  documentTypeId: { type: 'string', format: 'uuid', nullable: true },
  roleId: { type: 'string', format: 'uuid', description: 'No puede ser el rol SUPERADMIN' },
  schoolId: { type: 'string', format: 'uuid', nullable: true },
};

const openapi = {
  openapi: '3.0.3',
  info: {
    title: 'ReconoFacial API',
    version: '1.0.0',
    description:
      'API backend ReconoFacial.\n\n' +
      'Autenticación por cookie httpOnly `session`: `POST /api/auth/login` la crea (Set-Cookie) y `POST /api/auth/logout` la elimina. ' +
      'Desde otro dominio, el frontend debe enviar las peticiones con credenciales (`credentials: "include"` / `withCredentials: true`). ' +
      'También se acepta `Authorization: Bearer <token>` para clientes que no son navegador.\n\n' +
      'Las respuestas exitosas tienen la forma `{ "status": true, "data": ... }` (salvo `/health` y `/api/media`). ' +
      'Los errores devuelven `{ "error": "<mensaje>" }`, con el mensaje siempre en español.\n\n' +
      'Errores generales (en cualquier ruta):\n' +
      '- `400` "El cuerpo de la solicitud no es un JSON válido" — body JSON mal formado.\n' +
      '- `413` "El cuerpo de la solicitud es demasiado grande" — body por encima del límite.\n' +
      '- `404` "Recurso no encontrado" — la ruta no existe.\n' +
      '- `500` "Error interno del servidor" — el detalle solo se registra en el log del servidor.\n\n' +
      'Exportación a Excel: `GET /api/schools/export`, `GET /api/stations/export` y `GET /api/user/export` devuelven ' +
      '`{ "status": true, "data": [ ...filas ] }` sin paginar; cada fila es plana y sus claves son los encabezados de columna ' +
      '(ver el esquema `ExportRow`), lista para `XLSX.utils.json_to_sheet(data)`.',
  },
  servers: [{ url: '/', description: 'Servidor actual' }],
  tags: [
    { name: 'Health' },
    { name: 'Auth', description: 'Sesiones y cuentas' },
    { name: 'Arrivals', description: 'Entrada de los alumnos, registrada por la estación' },
    { name: 'Reports', description: 'Vista previa y exportación a Excel de los reportes de asistencia y recojos de un colegio' },
    { name: 'Internal', description: 'Tareas programadas de Vercel (`vercel.json`). No las usan el panel ni la app.' },
    { name: 'School Messages', description: 'Mensajes del colegio a los tutores (solo APP_ADMIN, siempre de su colegio). Se leen en el portal de padres.' },
    { name: 'Users', description: 'Gestión y exportación a Excel de usuarios (SUPERADMIN / APP_ADMIN)' },
    { name: 'Schools', description: 'Gestión, cambio de estado y exportación a Excel de colegios (solo SUPERADMIN)' },
    { name: 'Stations', description: 'Gestión, cambio de estado, cambio de PIN y exportación a Excel de estaciones (SUPERADMIN; el PIN también lo cambia el APP_ADMIN de su colegio)' },
    { name: 'Students', description: 'Gestión y exportación a Excel de estudiantes (SUPERADMIN: todos los colegios / APP_ADMIN: su colegio)' },
    {
      name: 'Student Guardians',
      description:
        'Tutores (`TUTOR`, apoderado principal) y adultos autorizados (`AUTHORIZED`) de un estudiante (SUPERADMIN: todos los colegios / APP_ADMIN: su colegio). ' +
        'La persona (Guardian) es única por colegio y documento y puede estar vinculada a varios alumnos (hermanos); el vínculo con cada alumno ' +
        '(Authorization) guarda sus permisos: recoger (`canPickUp`), recibir avisos (`receivesNotifications`) y vigencia (`validUntil`). ' +
        'Quitar a una persona revoca solo su autorización para ese alumno. ' +
        'Al registrarla se envía a su correo un código de invitación (vigencia 3 días) para crear su cuenta en el portal de padres.',
    },
    {
      name: 'Guardians',
      description:
        'La persona (tutor o adulto autorizado) fuera del contexto de un alumno: actualizar sus datos y reenviar su código de invitación ' +
        '(SUPERADMIN: todos los colegios / APP_ADMIN: su colegio).',
    },
    {
      name: 'Guardian Portal',
      description:
        'Portal de padres. Flujo: el colegio registra al tutor con su correo → recibe un código de invitación (3 días) → ' +
        '`POST /invitation/validate` con documento + código → `POST /account` con documento + código + contraseña → `POST /login`. ' +
        'Estas cuentas (rol GUARDIAN) solo pueden iniciar sesión aquí, y su sesión (cookie `guardian_session`) no sirve en el panel. ' +
        'El tutor de un alumno también puede ver, agregar y quitar a los adultos autorizados a recogerlo.',
    },
    { name: 'Pickups', description: 'Registro y listado de recojos de alumnos (SUPERADMIN: todos los colegios / APP_ADMIN y DOOR_STAFF: su colegio)' },
    {
      name: 'Alerts',
      description:
        'Alertas del colegio (SUPERADMIN: todos los colegios / APP_ADMIN: su colegio). P. ej. GUARDIAN_DISPUTED: un tutor reportó desde el ' +
        'portal de padres que quien recogió al alumno no estaba autorizado; incluye el recojo y su foto.',
    },
    {
      name: 'Staff',
      description:
        'Personal del colegio. Cada personal está relacionado con un usuario (`userId`), del que toma nombre, documento, correo, cargo y colegio. ' +
        'Crear: SUPERADMIN y APP_ADMIN; listado simple: también DOOR_STAFF (SUPERADMIN indica schoolId / el resto: su colegio)',
    },
    {
      name: 'Enrollments',
      description:
        'Enrolamiento facial de personal y apoderados (SUPERADMIN: todos los colegios / APP_ADMIN y DOOR_STAFF: su colegio; ' +
        'editar y eliminar solo SUPERADMIN / APP_ADMIN)',
    },
    { name: 'Attendance', description: 'Registro y listado de asistencia del personal (SUPERADMIN: todos los colegios / APP_ADMIN y DOOR_STAFF: su colegio)' },
    {
      name: 'Classrooms',
      description:
        'Aulas del colegio de la sesión (SUPERADMIN indica schoolId; APP_ADMIN: su colegio). Un alumno pertenece a una sola aula ' +
        '(`Student.classroomId`); un aula puede tener varios alumnos. Un aula puede tener varios horarios y un horario varias aulas ' +
        '(se eligen con `scheduleIds` al crear o editar el aula: horarios del mismo colegio y del mismo nivel o de nivel ALL). ' +
        'Las relaciones se mantienen aunque el horario se desactive, elimine o venza.',
    },
    {
      name: 'Shifts',
      description:
        'Turnos del personal del colegio de la sesión (SUPERADMIN indica schoolId). Gestión: SUPERADMIN y APP_ADMIN; ' +
        'listado simple: también DOOR_STAFF',
    },
    {
      name: 'Schedules',
      description:
        'Horarios por nivel de cada colegio (lectura: SUPERADMIN, APP_ADMIN y DOOR_STAFF; creación: solo SUPERADMIN). Un horario puede estar relacionado ' +
        'con varias aulas de su colegio y nivel; un horario de nivel ALL sirve para aulas de cualquier nivel (la relación se elige desde /api/classrooms).',
    },
    {
      name: 'School Settings',
      description:
        'Configuración de cada colegio. ' +
        `Solo SUPERADMIN (cualquier colegio): ${codeList(superadminOnlySettings)}. ` +
        `Solo APP_ADMIN (su colegio): ${codeList(appAdminOnlySettings)}. ` +
        `Ambos perfiles: ${codeList(sharedSettings)}.`,
    },
    { name: 'Face Parameters', description: 'Parámetros de reconocimiento facial, versionados (lectura: SUPERADMIN, APP_ADMIN y DOOR_STAFF; edición: solo SUPERADMIN)' },
    { name: 'Document Types', description: 'Catálogo de tipos de documento' },
    { name: 'Roles', description: 'Catálogo de roles asignables (GUARDIAN, el rol de los tutores, no se asigna desde el panel)' },
    { name: 'Dashboard', description: 'Indicadores de la consola del proveedor y del día en el colegio' },
    { name: 'Menus', description: 'Menú del usuario autenticado según su rol' },
    { name: 'Media', description: 'Archivos de cada colegio: subida directa (multipart) o con URL prefirmada' },
  ],
  components: {
    securitySchemes: {
      cookieAuth: { type: 'apiKey', in: 'cookie', name: 'session', description: 'Cookie httpOnly creada por /api/auth/login' },
      bearerAuth: { type: 'http', scheme: 'bearer', description: 'Token opaco de sesión (clientes que no son navegador)' },
      cronAuth: { type: 'http', scheme: 'bearer', description: 'CRON_SECRET del servidor (lo envía Vercel); no es un token de sesión' },
      guardianCookieAuth: {
        type: 'apiKey',
        in: 'cookie',
        name: 'guardian_session',
        description: 'Cookie httpOnly del portal de padres, creada por /api/guardian-portal/login (solo usuarios GUARDIAN)',
      },
    },
    schemas: {
      Error: {
        type: 'object',
        description: 'Respuesta de error; el mensaje siempre está en español.',
        properties: { error: { type: 'string', example: 'Credenciales inválidas' } },
        required: ['error'],
      },

      // ---- Auth
      PublicUser: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          email: { type: 'string', format: 'email' },
          name: { type: 'string' },
          roleId: { type: 'string', format: 'uuid' },
          role: { type: 'string', enum: ['SUPERADMIN', 'APP_ADMIN', 'DOOR_STAFF'], nullable: true },
          schoolId: { type: 'string', format: 'uuid', nullable: true },
          school: {
            type: 'object',
            nullable: true,
            description: 'Colegio del usuario (APP_ADMIN / DOOR_STAFF); null para SUPERADMIN',
            properties: {
              id: { type: 'string', format: 'uuid' },
              name: { type: 'string', example: 'Colegio San José' },
              slug: { type: 'string', example: 'colegio-san-jose' },
            },
          },
          status: { type: 'integer', enum: [0, 1, 2], description: '0 = DISABLED, 1 = ACTIVE, 2 = INVITED' },
          lastLoginAt: nullableDate,
        },
      },
      ValidateInvitationRequest: {
        type: 'object',
        required: ['token'],
        properties: { token: { type: 'string', description: 'Token recibido en el fragmento del enlace del correo (#token=...)' } },
      },
      InvitationInfo: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          email: { type: 'string', format: 'email' },
          role: nullableString(),
          school: nullableString(),
          expiresAt: { type: 'string', format: 'date-time' },
        },
      },
      AcceptInvitationRequest: {
        type: 'object',
        required: ['token', 'password'],
        properties: {
          token: { type: 'string', description: 'Token recibido en el fragmento del enlace del correo (#token=...)' },
          password: { type: 'string', format: 'password', minLength: 8 },
          confirmPassword: { type: 'string', format: 'password', description: 'Opcional; si se envía debe coincidir con password' },
        },
      },
      LoginRequest: {
        type: 'object',
        required: ['email', 'password'],
        properties: {
          email: { type: 'string', format: 'email', example: 'admin@reconofacial.local' },
          password: { type: 'string', format: 'password', example: 'ChangeMe123!' },
        },
      },
      LoginResponse: {
        type: 'object',
        properties: {
          expiresAt: { type: 'string', format: 'date-time' },
          user: ref('PublicUser'),
        },
      },
      RegisterRequest: {
        type: 'object',
        required: ['email', 'name', 'password', 'roleId'],
        properties: {
          email: { type: 'string', format: 'email' },
          name: { type: 'string' },
          password: { type: 'string', format: 'password', minLength: 8 },
          roleId: { type: 'string', format: 'uuid' },
          schoolId: {
            type: 'string',
            format: 'uuid',
            description: 'Obligatorio salvo para el rol SUPERADMIN (se ignora en ese caso)',
          },
        },
      },

      // ---- Users
      UserItem: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          name: { type: 'string', example: 'María Pérez' },
          email: { type: 'string', format: 'email' },
          phone: nullableString({ example: '+51987654321' }),
          position: nullableString({ example: 'Coordinadora', description: 'Cargo' }),
          role: { type: 'string', enum: ['APP_ADMIN', 'DOOR_STAFF'] },
          school: nullableString({ description: 'Nombre del colegio' }),
          status: { type: 'string', enum: ['DISABLED', 'ACTIVE', 'INVITED'] },
        },
      },
      UserDetail: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          name: { type: 'string', example: 'María Pérez' },
          email: { type: 'string', format: 'email' },
          phone: nullableString({ example: '+51987654321' }),
          document: nullableString({ example: '12345678', description: 'Número de documento' }),
          position: nullableString({ example: 'Coordinadora', description: 'Cargo' }),
          documentTypeId: nullableString({ format: 'uuid' }),
          roleId: { type: 'string', format: 'uuid' },
          role: { type: 'string', enum: ['APP_ADMIN', 'DOOR_STAFF'] },
          schoolId: nullableString({ format: 'uuid' }),
          school: nullableString({ description: 'Nombre del colegio' }),
          status: { type: 'string', enum: ['DISABLED', 'ACTIVE', 'INVITED'] },
          lastLoginAt: nullableDate,
          createdDate: { type: 'string', example: '11/11/2026', description: 'dd/mm/yyyy' },
        },
      },
      CreateUserRequest: {
        type: 'object',
        required: ['name', 'email', 'documentTypeId', 'document', 'roleId', 'schoolId'],
        properties: {
          name: { type: 'string', maxLength: 120, example: 'María Pérez', description: 'Nombre y apellido' },
          email: userWritableFields.email,
          documentTypeId: { type: 'string', format: 'uuid', description: 'Tipo de documento' },
          document: {
            type: 'string',
            example: '12345678',
            description: 'Número de documento; su longitud debe estar entre `minSize` y `maxSize` del tipo de documento. Único.',
          },
          phone: userWritableFields.phone,
          position: userWritableFields.position,
          roleId: userWritableFields.roleId,
          schoolId: {
            type: 'string',
            format: 'uuid',
            description: 'Un rol distinto de SUPERADMIN solo puede crear usuarios de su propio colegio',
          },
        },
      },
      CreateStaffRequest: {
        type: 'object',
        description:
          'Crea el usuario (mismos campos y reglas que POST /api/user, con `position` obligatorio) y su registro de personal. ' +
          'Staff no guarda nombre, documento, correo, cargo ni colegio: se relaciona con el usuario por `userId` y solo guarda `department`, `shiftId` y `active`. ' +
          'Sin `roleId` el personal recibe el rol STAFF (sin acceso a la consola: no inicia sesión ni recibe invitación) y `email` es opcional. ' +
          'Con un rol con acceso (APP_ADMIN, DOOR_STAFF) `email` es obligatorio y se envía la invitación.',
        required: ['name', 'documentTypeId', 'document', 'position', 'department'],
        properties: {
          name: { type: 'string', maxLength: 120, example: 'Carlos Mendoza Ríos', description: 'Nombre y apellido (se guarda en el usuario)' },
          email: { ...userWritableFields.email, nullable: true, description: 'Obligatorio solo con un rol con acceso a la consola' },
          documentTypeId: { type: 'string', format: 'uuid', description: 'Tipo de documento' },
          document: {
            type: 'string',
            example: '12345678',
            description: 'Número de documento; su longitud debe estar entre `minSize` y `maxSize` del tipo de documento. Único.',
          },
          phone: userWritableFields.phone,
          position: { type: 'string', maxLength: 80, example: 'Docente', description: 'Cargo (se guarda en el usuario)' },
          roleId: {
            type: 'string',
            format: 'uuid',
            nullable: true,
            description: 'Opcional: APP_ADMIN, DOOR_STAFF o STAFF (GET /api/roles?includeStaff=true). Sin él: STAFF (sin acceso a la consola)',
          },
          schoolId: {
            type: 'string',
            format: 'uuid',
            description: 'Colegio del usuario (y por lo tanto del personal). Obligatorio solo para SUPERADMIN; APP_ADMIN usa su colegio',
          },
          department: { type: 'string', maxLength: 60, example: 'Primaria', description: 'Área del personal' },
          shiftId: { type: 'string', format: 'uuid', nullable: true, description: 'Turno del mismo colegio (opcional)' },
        },
      },
      StaffListItem: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid', description: 'Id del personal (Staff)' },
          userId: { type: 'string', format: 'uuid' },
          name: { type: 'string', example: 'Carlos Mendoza Ríos', description: 'Nombre completo (del usuario)' },
          position: { type: 'string', example: 'Docente', description: 'Cargo (del usuario); "-" si no tiene' },
          department: { type: 'string', example: 'Primaria', description: 'Área' },
          face: { type: 'string', example: '22/11/2026', description: 'Fecha del enrolamiento facial (dd/mm/yyyy, Lima); "-" si no está enrolado' },
          faceEnrolled: { type: 'boolean', description: 'true si tiene rostro enrolado' },
        },
      },
      StaffDetail: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid', description: 'Id del personal (Staff)' },
          userId: { type: 'string', format: 'uuid' },
          name: { type: 'string' },
          email: nullableString({ format: 'email', description: 'null en personal sin acceso a la consola y sin correo' }),
          phone: nullableString(),
          position: nullableString({ description: 'Cargo' }),
          documentTypeId: nullableString({ format: 'uuid' }),
          document: nullableString(),
          roleId: { type: 'string', format: 'uuid' },
          role: { type: 'string', example: 'DOOR_STAFF', description: 'Código del rol' },
          schoolId: nullableString({ format: 'uuid' }),
          school: nullableString(),
          status: { type: 'string', enum: ['DISABLED', 'ACTIVE', 'INVITED'], description: 'Estado del usuario' },
          department: { type: 'string', description: 'Área' },
          shiftId: nullableString({ format: 'uuid' }),
          shift: nullableString({ description: 'Nombre del turno' }),
          face: { type: 'string', description: 'Fecha del enrolamiento facial (dd/mm/yyyy, Lima); "-" si no está enrolado' },
          faceEnrolled: { type: 'boolean' },
          faceEnrollmentId: nullableString({ format: 'uuid', description: 'Id del enrolamiento (para /api/enrollments/{id})' }),
        },
      },
      UpdateStaffRequest: {
        type: 'object',
        description:
          'Solo se modifican los campos enviados, en una transacción. name, email, phone, position, documentTypeId, document y roleId ' +
          'se guardan en el usuario (mismas reglas que PUT /api/user/{id}, pero `position` no se puede borrar); department y shiftId en Staff. ' +
          'roleId puede ser STAFF (sin acceso) y el correo se puede borrar mientras el rol sea STAFF; un rol con acceso exige correo. ' +
          'Al pasar a STAFF se descartan las invitaciones pendientes y se cierran sus sesiones (no puedes quitarte el acceso a ti mismo). ' +
          'Al pasar de STAFF a un rol con acceso, si nunca creó contraseña queda INVITED y se le envía la invitación (`invitationSent` en la respuesta). ' +
          'El colegio no se puede cambiar.',
        properties: {
          name: { type: 'string', maxLength: 120 },
          email: { ...userWritableFields.email, nullable: true, description: 'null o "" lo borra (solo con rol STAFF)' },
          phone: userWritableFields.phone,
          position: { type: 'string', maxLength: 80, example: 'Docente', description: 'Cargo (no se puede dejar vacío)' },
          documentTypeId: userWritableFields.documentTypeId,
          document: userWritableFields.document,
          roleId: userWritableFields.roleId,
          department: { type: 'string', maxLength: 60, example: 'Primaria', description: 'Área (no se puede dejar vacía)' },
          shiftId: { type: 'string', format: 'uuid', nullable: true, description: 'Turno del mismo colegio; null o "" lo quita' },
        },
      },
      UpdateUserRequest: {
        type: 'object',
        description:
          'Solo se modifican los campos enviados; null o "" borra los opcionales. Si se envía document o documentTypeId, ' +
          'la longitud del documento se valida contra `minSize` / `maxSize` de su tipo. Para solo activar/desactivar usar PATCH /api/user/{id}/status.',
        properties: {
          ...userWritableFields,
          status: { type: 'integer', enum: [0, 1, 2], description: '0 = DISABLED, 1 = ACTIVE, 2 = INVITED' },
        },
      },

      // ---- Schools
      SchoolOption: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          name: { type: 'string', example: 'I.E. San Martín' },
        },
      },
      SchoolItem: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          ...schoolFields,
          // Returned by the API although they can't be sent in the requests yet (see schoolFields).
          photoService: { type: 'string', enum: ['PENDING', 'ACTIVE', 'SUSPENDED', 'INACTIVE'] },
          photoServiceSince: nullableDate,
          photoServiceCancelledAt: nullableDate,
          photoServiceNote: nullableString({ maxLength: 160 }),
          appPublishedAt: nullableDate,
          contractSignedAt: nullableDate,
          status: { type: 'string', enum: ['INACTIVE', 'ACTIVE'] },
          createdDate: { type: 'string', example: '05/11/2026', description: 'dd/mm/yyyy' },
          stationCount: { type: 'integer', example: 2, description: 'Cantidad de estaciones activas del colegio' },
          totalStationCount: { type: 'integer', example: 3, description: 'Cantidad total de estaciones del colegio, activas o no' },
          sendPhotos: { type: 'string', example: '-', description: 'Solo en GET /api/schools. Por ahora siempre "-".' },
          consentingAdults: { type: 'integer', example: 0, description: 'Solo en GET /api/schools. Por ahora siempre 0.' },
          lastSync: { type: 'string', example: '-', description: 'Solo en GET /api/schools. Por ahora siempre "-".' },
          schedules: {
            type: 'array',
            items: ref('ScheduleItem'),
            description: 'Solo en GET /api/schools/{id}: horarios activos ordenados por nivel.',
          },
        },
      },
      CreateSchoolRequest: {
        type: 'object',
        required: ['name', 'modularCode', 'taxId', 'region', 'province', 'district'],
        properties: {
          ...schoolFields,
          // status: { type: 'integer', enum: [0, 1], description: '0 = INACTIVE, 1 = ACTIVE' },
          schedules: {
            type: 'array',
            description:
              'Horarios del colegio; se crean con el schoolId del colegio nuevo, en la misma transacción que el colegio. ' +
              'Se aplican a las aulas del colegio según su nivel, incluidas las que se creen después.',
            items: ref('SchoolScheduleInput'),
          },
        },
      },
      UpdateSchoolRequest: {
        type: 'object',
        description:
          'Solo se modifican los campos enviados; null o "" borra los opcionales (los obligatorios no pueden vaciarse). ' +
          'El estado no se cambia aquí (si se envía status, se ignora): usar PATCH /api/schools/{id}/status.',
        properties: {
          ...schoolFields,
          schedules: {
            type: 'array',
            description:
              'Lista completa de horarios del colegio (si se omite, no se tocan). Los que traen id de un horario activo ' +
              'del colegio se actualizan, los que no traen id se crean y los horarios activos que no aparecen pasan a status 0. ' +
              'Un arreglo vacío desactiva todos. Se aplica en la misma transacción que los datos del colegio. ' +
              'Los horarios nuevos se crean sin aulas y los desactivados mantienen sus aulas; a un horario que cambia de nivel ' +
              '(salvo a ALL) se le quitan las aulas de otro nivel.',
            items: ref('UpdateSchoolScheduleInput'),
          },
        },
      },
      ChangeUserStatusRequest: {
        type: 'object',
        required: ['status'],
        properties: {
          status: { type: 'integer', enum: [0, 1], description: '0 = DISABLED (inactivo), 1 = ACTIVE' },
        },
      },
      ChangeSchoolStatusRequest: {
        type: 'object',
        required: ['status'],
        properties: {
          status: { type: 'integer', enum: [0, 1], description: '0 = INACTIVE, 1 = ACTIVE' },
        },
      },
      ChangeStationStatusRequest: {
        type: 'object',
        required: ['status'],
        properties: {
          status: { type: 'integer', enum: [0, 1], description: '0 = INACTIVE, 1 = ACTIVE' },
        },
      },
      StudentListItem: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          firstName: { type: 'string', example: 'Lucía' },
          lastName: { type: 'string', example: 'Ramírez Torres' },
          documentType: nullableString({ example: 'DNI' }),
          document: nullableString({ example: '71234567' }),
          level: { type: 'string', enum: ['PRESCHOOL', 'PRIMARY', 'SECONDARY'], description: 'Nivel del aula' },
          age: { type: 'integer', nullable: true, example: 8, description: 'Edad en años, calculada con birthDate' },
          address: nullableString({ example: 'Av. Los Olivos 123, Lima' }),
          classroomId: nullableString({ format: 'uuid' }),
          classroom: nullableString({ example: '3° A Primaria', description: 'Nombre del aula' }),
          grade: nullableString({ example: '3', description: 'Grado del aula' }),
          section: nullableString({ example: 'A', description: 'Sección del aula' }),
          canLeaveAlone: { type: 'boolean' },
          school: { type: 'string' },
        },
      },
      StudentDetail: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          firstName: { type: 'string' },
          lastName: { type: 'string' },
          documentTypeId: nullableString({ format: 'uuid' }),
          documentType: nullableString(),
          document: nullableString(),
          level: { type: 'string', enum: ['PRESCHOOL', 'PRIMARY', 'SECONDARY'], description: 'Nivel del aula' },
          birthDate: nullableString({ format: 'date', example: '2018-04-15' }),
          age: { type: 'integer', nullable: true, example: 8, description: 'Edad en años, calculada con birthDate' },
          address: nullableString(),
          classroomId: nullableString({ format: 'uuid' }),
          classroom: nullableString({ description: 'Nombre del aula' }),
          grade: nullableString({ description: 'Grado del aula' }),
          section: nullableString({ description: 'Sección del aula' }),
          canLeaveAlone: { type: 'boolean' },
          badgeCode: { type: 'string', example: 'EST-K7M2Q9XA' },
          schoolId: { type: 'string', format: 'uuid' },
          school: { type: 'string' },
          createdDate: { type: 'string' },
        },
      },
      StudentRequest: {
        type: 'object',
        description:
          'En POST son obligatorios firstName, lastName, birthDate, address y classroomId (y schoolId si es SUPERADMIN; APP_ADMIN usa su colegio). ' +
          'Un alumno pertenece a una sola aula: debe ser un aula habilitada de su colegio con capacidad disponible; su nivel, grado y sección ' +
          'son los del aula (enviar otro classroomId en PUT lo cambia de aula). ' +
          'En PUT solo se cambian los campos enviados (schoolId se ignora); null o vacío limpia los opcionales. ' +
          'document es opcional; si se envía requiere documentTypeId y debe tener la longitud del tipo (DNI 8, ...).',
        properties: {
          firstName: { type: 'string', maxLength: 80, example: 'Lucía' },
          lastName: { type: 'string', maxLength: 80, example: 'Ramírez Torres' },
          documentTypeId: nullableString({ format: 'uuid' }),
          document: nullableString({ maxLength: 12, example: '71234567' }),
          birthDate: { type: 'string', format: 'date', example: '2018-04-15', description: 'YYYY-MM-DD, no futura; la edad se calcula con ella' },
          address: { type: 'string', maxLength: 200, example: 'Av. Los Olivos 123, Lima' },
          classroomId: { type: 'string', format: 'uuid', description: 'Aula del alumno (una sola)' },
          canLeaveAlone: { type: 'boolean', default: false, description: 'Si puede salir solo del colegio' },
          schoolId: { type: 'string', format: 'uuid', description: 'Solo SUPERADMIN, solo en POST' },
        },
      },
      GuardianType: {
        type: 'string',
        enum: [...GuardianKind],
        example: 'TUTOR',
        description:
          'Tipo de persona vinculada al alumno:\n' +
          '- `TUTOR`: tutor o apoderado principal (`Authorization.isPrimaryGuardian = true`). Por defecto puede recoger al alumno ' +
          'y recibe los avisos de llegada, salida y recordatorios de recojo.\n' +
          '- `AUTHORIZED`: adulto autorizado (`isPrimaryGuardian = false`). Por defecto puede recoger al alumno pero no recibe avisos.\n\n' +
          'En PUT, cambiar el tipo no modifica `canPickUp` ni `receivesNotifications`; envíalos si también deben cambiar.',
      },
      StudentGuardianItem: {
        type: 'object',
        properties: {
          guardianId: { type: 'string', format: 'uuid', description: 'Id de la persona (Guardian); se usa en PUT / DELETE' },
          authorizationId: { type: 'string', format: 'uuid' },
          type: ref('GuardianType'),
          name: { type: 'string', example: 'María Torres Díaz' },
          documentTypeId: { type: 'string', format: 'uuid' },
          documentType: nullableString({ example: 'DNI', description: 'Nombre del tipo de documento' }),
          document: { type: 'string', example: '45678912' },
          email: nullableString({ format: 'email', example: 'maria.torres@correo.com', description: 'null solo en registros anteriores al correo obligatorio' }),
          phone: nullableString({ example: '+51987654321' }),
          relationship: { type: 'string', example: 'Madre' },
          canPickUp: { type: 'boolean', description: 'Puede recoger al alumno' },
          receivesNotifications: { type: 'boolean', description: 'Recibe avisos de llegada, salida y recordatorios de recojo' },
          validUntil: nullableString({ format: 'date', description: 'Vigente hasta (inclusive); null = sin vencimiento' }),
          expired: { type: 'boolean', description: 'true si validUntil ya pasó: no puede recoger ni recibe avisos' },
          receivesPhotos: { type: 'boolean', description: 'Recibe las fotos en los avisos de salida' },
          imageUseAuthorized: { type: 'boolean', description: 'Autorizo que mi foto aparezca en los avisos de salida que reciben los otros tutores (opcional). Sin esta autorización, los avisos de salida de un recojo hecho por esta persona no llevan foto' },
          biometricConsentAt: nullableString({ format: 'date-time', description: 'Fecha en que autorizó el registro y uso de su rostro; null = no autorizado' }),
          appStatus: {
            type: 'string',
            enum: ['NOT_INVITED', 'INVITATION_SENT', 'INSTALLED', 'NOTIFICATIONS_ENABLED'],
            description: 'INVITATION_SENT al enviar el código de invitación; INSTALLED al crear su cuenta en el portal de padres',
          },
          hasAccount: { type: 'boolean', description: 'Ya creó su cuenta en el portal de padres' },
          invitationExpiresAt: nullableString({ format: 'date-time', description: 'Vencimiento del código pendiente; null si ya tiene cuenta o no se envió' }),
          hasFaceEnrollment: { type: 'boolean', description: 'Tiene enrolamiento facial' },
          createdDate: { type: 'string', example: '09/12/2026' },
        },
      },
      StudentGuardianRequest: {
        type: 'object',
        description:
          'En POST son obligatorios type, name, documentTypeId, document, email y relationship; phone es opcional. ' +
          'document debe tener la longitud de su tipo (DNI 8, ...). ' +
          'Si el colegio ya tiene una persona con ese documento (p. ej. el tutor de un hermano) se reutiliza (debe ser del mismo tipo) ' +
          'y se actualizan su nombre, correo, teléfono y permisos de foto con los enviados. ' +
          'Si la persona aún no tiene cuenta, se envía a su correo un código de invitación (3 días) cuando es nueva, cambió su correo ' +
          'o no tiene un código vigente. ' +
          'Por defecto canPickUp = true y receivesNotifications = true para TUTOR / false para AUTHORIZED. ' +
          'En PUT solo se cambian los campos enviados. name, documentTypeId, document, email, phone, receivesPhotos e imageUseAuthorized son de la persona ' +
          '(cambian también para los demás alumnos a los que está vinculada y, si ya tiene cuenta, para su usuario); el resto solo para este alumno. ' +
          'Un correo nuevo de una persona sin cuenta recibe un código de invitación nuevo.',
        properties: {
          type: ref('GuardianType'),
          name: { type: 'string', maxLength: 120, example: 'María Torres Díaz' },
          documentTypeId: { type: 'string', format: 'uuid', description: 'Tipo de documento (GET /api/document-types)' },
          document: { type: 'string', maxLength: 12, example: '45678912', description: 'Número de documento; longitud según su tipo' },
          email: { type: 'string', format: 'email', maxLength: 160, example: 'maria.torres@correo.com', description: 'Obligatorio en POST; no se puede borrar' },
          phone: nullableString({ example: '+51987654321', description: 'Opcional' }),
          relationship: { type: 'string', maxLength: 40, example: 'Madre' },
          canPickUp: { type: 'boolean', default: true },
          receivesNotifications: { type: 'boolean', description: 'Por defecto true para TUTOR, false para AUTHORIZED' },
          validUntil: nullableString({ format: 'date', example: '2026-12-31', description: 'YYYY-MM-DD, no pasada; null o vacío = sin vencimiento' }),
          receivesPhotos: { type: 'boolean', default: true },
          imageUseAuthorized: { type: 'boolean', default: false },
        },
      },
      GuardianSaveResult: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid', description: 'Id de la persona (guardianId)' },
          invitationSent: {
            type: 'boolean',
            nullable: true,
            description: 'true = se envió un código de invitación; false = no se pudo enviar (reenviar con POST /api/guardians/{id}/invitation); null = no hacía falta',
          },
        },
      },
      GuardianUpdateRequest: {
        type: 'object',
        description: 'Solo se cambian los campos enviados. Cambian para todos los alumnos de la persona y, si ya tiene cuenta, también para su usuario (el correo es su login).',
        properties: {
          name: { type: 'string', maxLength: 120, example: 'María Torres Díaz' },
          documentTypeId: { type: 'string', format: 'uuid' },
          document: { type: 'string', maxLength: 12, example: '45678912' },
          email: { type: 'string', format: 'email', maxLength: 160, example: 'maria.torres@correo.com' },
          phone: nullableString({ example: '+51987654321' }),
          receivesPhotos: { type: 'boolean' },
          imageUseAuthorized: { type: 'boolean' },
        },
      },
      GuardianProfileRequest: {
        type: 'object',
        description: 'Solo se cambian los campos enviados; el documento solo lo cambia el colegio. El correo también es el login.',
        properties: {
          name: { type: 'string', maxLength: 120, example: 'María Torres Díaz' },
          email: { type: 'string', format: 'email', maxLength: 160, example: 'maria.torres@correo.com' },
          phone: nullableString({ example: '+51987654321' }),
          receivesPhotos: { type: 'boolean', example: false, description: 'Recibe las fotos en los avisos de salida' },
          biometricConsent: {
            type: 'boolean',
            example: true,
            description:
              'Autorizo el registro y uso de mi rostro (dato biométrico) para el recojo de mis hijos. Necesario para que el colegio registre su rostro. ' +
              'Retirarla (false) elimina su enrolamiento facial y todas sus plantillas; el colegio tendrá que volver a enrolarlo.',
          },
          imageUseAuthorized: { type: 'boolean', example: true, description: 'Autorizo que mi foto aparezca en los avisos de salida que reciben los otros tutores (opcional). Sin esta autorización, los avisos de salida de un recojo hecho por esta persona no llevan foto' },
        },
      },
      GuardianProfile: {
        type: 'object',
        properties: {
          guardianId: { type: 'string', format: 'uuid' },
          userId: { type: 'string', format: 'uuid' },
          name: { type: 'string', example: 'María Torres Díaz' },
          email: nullableString({ format: 'email', example: 'maria.torres@correo.com' }),
          phone: nullableString({ example: '+51987654321' }),
          documentTypeId: { type: 'string', format: 'uuid' },
          documentType: nullableString({ example: 'DNI' }),
          document: { type: 'string', example: '45678912' },
          school: {
            type: 'object',
            nullable: true,
            description: 'Colegio del tutor, con su teléfono para contactarlo',
            properties: {
              id: { type: 'string', format: 'uuid' },
              name: { type: 'string', example: 'Colegio San Martín' },
              phone: nullableString({ example: '014567890' }),
              address: nullableString({ example: 'Av. Los Olivos 123' }),
              codeValidity: { type: 'string', enum: ['UNTIL_18H', 'FOUR_HOURS'], description: 'Vigencia de los códigos de recojo: hasta las 18:00 de Lima del día en que se crean, o 4 horas' },
            },
          },
          receivesPhotos: { type: 'boolean' },
          biometricConsent: { type: 'boolean', description: 'Autorizo el registro y uso de mi rostro (dato biométrico) para el recojo de mis hijos' },
          biometricConsentAt: nullableString({ format: 'date-time', description: 'Fecha de esa autorización' }),
          hasFaceEnrollment: { type: 'boolean', description: 'Tiene su rostro registrado' },
          imageUseAuthorized: { type: 'boolean', description: 'Autoriza que su foto aparezca en los avisos de salida que reciben los otros tutores' },
          appStatus: { type: 'string', enum: ['NOT_INVITED', 'INVITATION_SENT', 'INSTALLED', 'NOTIFICATIONS_ENABLED'] },
        },
      },
      PortalStudent: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          firstName: { type: 'string', example: 'Lucía' },
          lastName: { type: 'string', example: 'Torres Ramos' },
          grade: nullableString({ example: '3°' }),
          section: nullableString({ example: 'A' }),
        },
      },
      StudentStatus: {
        type: 'object',
        properties: {
          student: ref('PortalStudent'),
          date: { type: 'string', format: 'date', example: '2026-12-11', description: 'Día actual (Lima)' },
          entryTime: nullableString({ example: '07:45', description: 'Hora de entrada del horario de hoy; null si hoy no tiene clases' }),
          exitTime: nullableString({ example: '13:30', description: 'Hora de salida del horario de hoy; null si hoy no tiene clases' }),
          arrivalTime: nullableString({ example: '07:38', description: 'Hora a la que llegó hoy; null si no se registró su llegada' }),
          status: {
            type: 'string',
            enum: ['IN_SCHOOL', 'PENDING_PICKUP', 'PICKED_UP', 'OUT_OF_SCHEDULE'],
            description:
              '- `PICKED_UP` (Recogido): ya fue recogido hoy.\n' +
              '- `PENDING_PICKUP` (Por recoger): se registró su ingreso hoy, ya pasó la hora de salida y aún no lo recogen.\n' +
              '- `IN_SCHOOL` (En colegio): se registró su ingreso hoy y aún no es la hora de salida.\n' +
              '- `OUT_OF_SCHEDULE` (Fuera de horario): hoy no se registró su ingreso (a cualquier hora, haya clases o no).',
          },
          statusLabel: { type: 'string', example: 'En colegio' },
          pickupPersons: {
            type: 'array',
            description: 'Personas que hoy pueden recogerlo (autorización vigente con canPickUp): primero los tutores',
            items: {
              type: 'object',
              properties: {
                guardianId: { type: 'string', format: 'uuid' },
                name: { type: 'string', example: 'María Torres Díaz' },
                relationship: { type: 'string', example: 'Madre' },
                type: ref('GuardianType'),
                hasFaceEnrollment: { type: 'boolean' },
              },
            },
          },
          pickup: {
            type: 'object',
            nullable: true,
            description: 'Solo si ya fue recogido',
            properties: {
              pickupId: { type: 'string', format: 'uuid' },
              pickedUpBy: { type: 'string', example: 'Jorge Ramírez Soto' },
              guardianId: { type: 'string', format: 'uuid', nullable: true },
              relationship: nullableString({ example: 'Tío' }),
              occurredAt: { type: 'string', format: 'date-time' },
              time: { type: 'string', example: '13:42' },
              photoUrl: nullableString({
                description:
                  'URL temporal de la foto del recojo. null si no hay foto, venció, el colegio no muestra fotos, o quien recogió es un ' +
                  'tutor que no autorizó que su foto aparezca para los otros tutores.',
              }),
              recognition: ref('PickupRecognition'),
            },
          },
        },
      },
      PickupRecognition: {
        type: 'object',
        description: 'Respuesta del tutor autenticado a "¿lo reconoces?" sobre el recojo (POST .../pickups/{pickupId}/rectify)',
        properties: {
          answer: { type: 'string', enum: ['CONFIRMED', 'DISPUTED'], nullable: true, description: 'null: aún no responde' },
          recognized: { type: 'boolean', nullable: true, description: 'true = lo reconoce (CONFIRMED), false = no (DISPUTED), null = sin respuesta' },
          note: nullableString({ example: 'No conozco a esta persona' }),
          answeredAt: nullableString({ format: 'date-time' }),
          alert: {
            type: 'object',
            nullable: true,
            description: 'Reporte enviado al colegio al responder que no lo reconoce',
            properties: {
              id: { type: 'string', format: 'uuid' },
              status: { type: 'string', enum: ['OPEN', 'RESOLVED'] },
              resolvedAt: nullableString({ format: 'date-time' }),
              schoolNote: nullableString({ description: 'Nota del colegio al resolverlo' }),
            },
          },
          canAnswer: { type: 'boolean', description: 'Es tutor del alumno. Puede responder que sí lo reconoce aunque haya un reporte abierto' },
          canDispute: { type: 'boolean', description: 'canAnswer, el colegio permite reportar recojos (disputeButtonEnabled) y no hay un reporte abierto de este recojo (salvo que el propio tutor lo haya corregido)' },
        },
      },
      StudentStatusDetail: {
        type: 'object',
        properties: {
          pickupId: { type: 'string', format: 'uuid' },
          code: { type: 'string', example: 'RET-20261211-000042' },
          student: ref('PortalStudent'),
          pickedUpBy: { type: 'string', example: 'Jorge Ramírez Soto' },
          guardianId: { type: 'string', format: 'uuid', nullable: true },
          relationship: nullableString({ example: 'Tío', description: 'Parentesco con el alumno, si quien recogió es un tutor o adulto autorizado' }),
          occurredAt: { type: 'string', format: 'date-time' },
          time: { type: 'string', example: '13:42' },
          method: ref('ValidationMethod'),
          validation: {
            type: 'string',
            enum: ['STATION', 'CODE', 'MANUAL'],
            description: 'STATION: reconocimiento facial en estación · CODE: código de recojo temporal · MANUAL: por el personal de puerta (documento, manual o salió solo)',
          },
          validationLabel: { type: 'string', example: 'En estación' },
          station: {
            type: 'object',
            nullable: true,
            properties: { id: { type: 'string', format: 'uuid' }, name: { type: 'string', example: 'Puerta principal' }, code: { type: 'string', example: 'EST-01' } },
          },
          school: { type: 'string', example: 'Colegio San Martín' },
          recognition: ref('PickupRecognition'),
        },
      },
      PickupCodeItem: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          recipientName: { type: 'string', example: 'Rosa Quispe Huamán' },
          recipientDocumentTypeId: { type: 'string', format: 'uuid' },
          recipientDocumentType: nullableString({ example: 'DNI' }),
          recipientDocument: { type: 'string', example: '43218765' },
          requestedBy: { type: 'object', nullable: true, properties: { guardianId: { type: 'string', format: 'uuid' }, name: { type: 'string' } } },
          createdByMe: { type: 'boolean' },
          createdAt: { type: 'string', format: 'date-time' },
          expiresAt: { type: 'string', format: 'date-time' },
          status: { type: 'string', enum: ['VALID', 'USED', 'EXPIRED', 'REVOKED'], description: 'Un código VALID ya vencido se devuelve como EXPIRED' },
          usedAt: nullableString({ format: 'date-time' }),
          pickupId: nullableString({ format: 'uuid', description: 'Recojo registrado con el código' }),
          canRevoke: { type: 'boolean', description: 'Vigente y el usuario es tutor o lo generó' },
        },
      },
      GuardianMessage: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          type: { type: 'string', enum: ['ARRIVAL', 'EXIT', 'UNAUTHORIZED_ALERT', 'REMINDER'] },
          title: { type: 'string', example: 'Salida del colegio' },
          body: { type: 'string', example: 'Jorge Ramírez Soto recogió a Lucía Torres Ramos a las 13:42. ¿Lo reconoces?' },
          student: { type: 'object', properties: { id: { type: 'string', format: 'uuid' }, firstName: { type: 'string' }, lastName: { type: 'string' } } },
          pickupId: nullableString({ format: 'uuid' }),
          attemptNumber: { type: 'integer', description: 'N.º de recordatorio del día (REMINDER)' },
          sentAt: { type: 'string', format: 'date-time' },
          delivered: { type: 'boolean', description: 'Llegó al menos a un dispositivo por Web Push' },
          channel: nullableString({ example: 'WEB_PUSH' }),
          undeliveredReason: nullableString({ example: 'Sin notificaciones activadas en la app' }),
          withPhoto: { type: 'boolean' },
          read: { type: 'boolean' },
          openedAt: nullableString({ format: 'date-time' }),
          response: nullableString({ example: 'CONFIRMED' }),
          respondedAt: nullableString({ format: 'date-time' }),
        },
      },
      PickupHistoryItem: {
        type: 'object',
        properties: {
          pickupId: { type: 'string', format: 'uuid' },
          code: { type: 'string', example: 'RET-20261211-000042' },
          date: { type: 'string', format: 'date' },
          time: { type: 'string', example: '13:42' },
          occurredAt: { type: 'string', format: 'date-time' },
          status: { type: 'string', enum: ['AUTHORIZED', 'MANUAL'] },
          pickedUpBy: { type: 'string' },
          guardianId: nullableString({ format: 'uuid' }),
          relationship: nullableString({ example: 'Tío' }),
          method: ref('ValidationMethod'),
          validation: { type: 'string', enum: ['STATION', 'CODE', 'MANUAL'] },
          validationLabel: { type: 'string', example: 'En estación' },
          station: { type: 'object', nullable: true, properties: { id: { type: 'string', format: 'uuid' }, name: { type: 'string' }, code: { type: 'string' } } },
          photoUrl: nullableString({ description: 'Mismas reglas que en /status' }),
          recognition: {
            type: 'object',
            properties: { answer: { type: 'string', enum: ['CONFIRMED', 'DISPUTED'], nullable: true }, answeredAt: nullableString({ format: 'date-time' }) },
          },
        },
      },
      HistoryDay: {
        type: 'object',
        properties: {
          date: { type: 'string', format: 'date' },
          arrival: {
            type: 'object',
            nullable: true,
            properties: {
              time: { type: 'string', example: '07:45' },
              occurredAt: { type: 'string', format: 'date-time' },
              droppedOffBy: nullableString({ description: 'Quién lo dejó, si se registró' }),
              method: { type: 'string', enum: ['QR', 'NATIONAL_ID', 'MANUAL'] },
              station: { type: 'object', nullable: true, properties: { id: { type: 'string', format: 'uuid' }, name: { type: 'string' }, code: { type: 'string' } } },
            },
          },
          pickups: { type: 'array', items: ref('PickupHistoryItem') },
        },
      },
      OnMyWayAnswer: {
        type: 'object',
        properties: {
          guardianId: { type: 'string', format: 'uuid' },
          name: { type: 'string', example: 'Lucía Rojas' },
          relationship: nullableString({ example: 'Madre' }),
          byMe: { type: 'boolean' },
          respondedAt: { type: 'string', format: 'date-time' },
          time: { type: 'string', example: '14:05' },
          pausedUntil: { type: 'string', format: 'date-time', description: 'Hasta cuándo pausa los recordatorios: 30 minutos después de respondedAt' },
        },
      },
      UnauthorizedAttemptItem: {
        type: 'object',
        properties: {
          pickupId: { type: 'string', format: 'uuid' },
          code: { type: 'string' },
          date: { type: 'string', format: 'date' },
          time: { type: 'string', example: '13:20' },
          occurredAt: { type: 'string', format: 'date-time' },
          attemptedBy: { type: 'string', example: 'Persona desconocida' },
          guardianId: nullableString({ format: 'uuid' }),
          method: ref('ValidationMethod'),
          validationLabel: { type: 'string' },
          reason: nullableString({ description: 'Motivo registrado por la puerta' }),
          station: { type: 'object', nullable: true, properties: { id: { type: 'string', format: 'uuid' }, name: { type: 'string' }, code: { type: 'string' } } },
          photoUrl: nullableString(),
        },
      },
      ReminderDay: {
        type: 'object',
        properties: {
          student: ref('PortalStudent'),
          date: { type: 'string', format: 'date' },
          settings: {
            type: 'object',
            properties: {
              enabled: { type: 'boolean' },
              pickupWindowMinutes: { type: 'integer', example: 30 },
              firstAfterMinutes: { type: 'integer', example: 30, description: 'Minutos tras cerrar la ventana de recojo' },
              intervalMinutes: { type: 'integer', example: 30 },
              total: { type: 'integer', example: 3, description: 'Recordatorios por día como máximo' },
            },
          },
          exitTime: nullableString({ example: '13:00', description: 'Solo para hoy' }),
          firstReminderTime: nullableString({ example: '14:00', description: 'Hora del primer recordatorio de hoy, si aplica' }),
          onMyWay: { type: 'array', items: ref('OnMyWayAnswer'), description: 'Quiénes respondieron "Ya voy en camino" ese día, cada uno con su última respuesta' },
          items: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                attemptNumber: { type: 'integer', example: 1 },
                total: { type: 'integer', example: 3 },
                sentAt: { type: 'string', format: 'date-time' },
                time: { type: 'string', example: '14:00' },
                receivedByMe: { type: 'boolean' },
                notificationId: nullableString({ format: 'uuid' }),
                delivered: { type: 'boolean', nullable: true },
                read: { type: 'boolean', nullable: true },
              },
            },
          },
        },
      },
      PushSubscriptionRequest: {
        type: 'object',
        required: ['endpoint', 'keys'],
        description: 'Lo que devuelve `PushSubscription.toJSON()` en el navegador',
        properties: {
          endpoint: { type: 'string', format: 'uri', example: 'https://fcm.googleapis.com/fcm/send/abc123' },
          keys: { type: 'object', required: ['p256dh', 'auth'], properties: { p256dh: { type: 'string' }, auth: { type: 'string' } } },
          userAgent: { type: 'string', description: 'Opcional; por defecto el User-Agent de la petición' },
        },
      },
      PasswordResetRequest: {
        type: 'object',
        required: ['token', 'password'],
        properties: {
          token: { type: 'string', description: 'El del enlace del correo (#token=...)' },
          password: { type: 'string', minLength: 8 },
          confirmPassword: { type: 'string' },
        },
      },
      BulkImportError: {
        type: 'object',
        description: 'Respuesta 400 de una importación: no se creó ninguna fila',
        properties: {
          error: { type: 'string', example: '2 filas con errores; no se importó ninguna' },
          errors: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                row: { type: 'integer', example: 3, description: 'Fila de la hoja (`row` enviado, o posición + 2)' },
                message: { type: 'string', example: 'Aula "1 B PRIMARIA" no encontrada en el colegio' },
              },
            },
          },
        },
      },
      StudentBulkRow: {
        type: 'object',
        description: 'Una fila de plantilla-alumnos.xlsx con sus columnas mapeadas; los valores van tal como están en la hoja',
        properties: {
          row: { type: 'integer', example: 2, description: 'Número de fila en la hoja (opcional, para los mensajes de error)' },
          firstName: { type: 'string', example: 'Lucía', description: 'Nombres' },
          lastName: { type: 'string', example: 'Ramírez Torres', description: 'Apellidos' },
          classroom: { type: 'string', example: '1 B PRIMARIA', description: 'Aula: su nombre (sin importar mayúsculas, tildes ni espacios). O `classroomId`' },
          classroomId: { type: 'string', format: 'uuid' },
          birthDate: { type: 'string', example: '15/04/2018', description: 'Fecha de nacimiento: dd/mm/aaaa, aaaa-mm-dd o el número de serie de Excel' },
          address: { type: 'string', example: 'Av. Los Olivos, San Martín de Porres', description: 'Dirección' },
          documentType: { type: 'string', example: 'DNI', description: 'Tipo de documento por nombre (o `documentTypeId`). Vacío con documento: DNI' },
          documentTypeId: { type: 'string', format: 'uuid' },
          document: { type: 'string', example: '71234567', description: 'Documento (opcional)' },
          canLeaveAlone: { type: 'string', example: 'No', description: 'Sale solo: Sí / No (vacío: No). También true / false' },
        },
      },
      StudentBulkRequest: {
        type: 'object',
        required: ['rows'],
        properties: {
          schoolId: { type: 'string', format: 'uuid', description: 'Solo SUPERADMIN' },
          dryRun: { type: 'boolean', default: false, description: 'Solo valida, no crea' },
          rows: { type: 'array', items: ref('StudentBulkRow') },
        },
      },
      ScheduleBulkRow: {
        type: 'object',
        description: 'Una fila de plantilla-horarios.xlsx con sus columnas mapeadas; los valores van tal como están en la hoja',
        properties: {
          row: { type: 'integer', example: 2 },
          level: { type: 'string', example: 'Primaria', description: 'Nivel: Inicial, Primaria, Secundaria o Todos' },
          startTime: { type: 'string', example: '07:45', description: 'Entrada' },
          endTime: { type: 'string', example: '13:00', description: 'Salida' },
          days: { type: 'string', example: 'Lunes a viernes', description: 'Días: "Lunes a viernes", "Lu, Mi, Vi", "Sábado", "Todos"... Vacío: lunes a viernes' },
          startDate: { type: 'string', example: '19/12/2026', description: 'Desde (solo horario temporal). Vacío: permanente' },
          endDate: { type: 'string', example: '19/12/2026', description: 'Hasta. Vacío: solo el día de Desde' },
        },
      },
      ScheduleBulkRequest: {
        type: 'object',
        required: ['rows'],
        properties: {
          schoolId: { type: 'string', format: 'uuid', description: 'Solo SUPERADMIN' },
          dryRun: { type: 'boolean', default: false },
          rows: { type: 'array', items: ref('ScheduleBulkRow') },
        },
      },
      PickupRectifyRequest: {
        type: 'object',
        required: ['authorized'],
        properties: {
          authorized: { type: 'boolean', description: 'true = quien recogió estaba autorizado; false = no lo estaba (se envía una alerta al colegio)' },
          note: { type: 'string', maxLength: 150, example: 'No conozco a esta persona' },
        },
      },
      PickupRectifyResult: {
        type: 'object',
        properties: {
          pickupId: { type: 'string', format: 'uuid' },
          authorized: { type: 'boolean' },
          alertId: { type: 'string', format: 'uuid', nullable: true, description: 'Reporte de este tutor al colegio. Se conserva al corregirlo con authorized = true; null si nunca lo reportó' },
        },
      },
      PickupCodeRequest: {
        type: 'object',
        required: ['recipientName', 'recipientDocumentTypeId', 'recipientDocument'],
        properties: {
          recipientName: { type: 'string', maxLength: 120, example: 'Rosa Quispe Huamán', description: 'Persona que recogerá al alumno' },
          recipientDocumentTypeId: { type: 'string', format: 'uuid', description: 'Tipo de documento (GET /api/document-types)' },
          recipientDocument: { type: 'string', maxLength: 12, example: '43218765', description: 'Longitud según su tipo; lo verifica la puerta' },
        },
      },
      PickupCodeCreated: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          code: { type: 'string', example: 'K7M2QX9P', description: 'Solo se devuelve aquí (se guarda su hash)' },
          recipientName: { type: 'string', example: 'Rosa Quispe Huamán' },
          recipientDocument: { type: 'string', example: '43218765' },
          expiresAt: { type: 'string', format: 'date-time', description: 'Según codeValidity del colegio: 4 horas después de crearlo (FOUR_HOURS) o las 18:00 de Lima de ese día (UNTIL_18H)' },
        },
      },
      PickupCodeCheck: {
        type: 'object',
        properties: {
          studentId: { type: 'string', format: 'uuid' },
          firstName: { type: 'string', example: 'Lucía' },
          lastName: { type: 'string', example: 'Torres Ramos' },
          grade: nullableString({ example: '3°' }),
          section: nullableString({ example: 'A' }),
          recipientName: { type: 'string', example: 'Rosa Quispe Huamán' },
          recipientDocumentType: nullableString({ example: 'DNI' }),
          recipientDocument: { type: 'string', example: '43218765' },
          requestedBy: nullableString({ example: 'María Torres Díaz', description: 'Tutor que generó el código' }),
          expiresAt: { type: 'string', format: 'date-time' },
        },
      },
      PortalEnrollmentRequest: {
        type: 'object',
        description:
          'Mismo body que POST /api/enrollments sin `person` (la persona la fija la ruta): consentimiento (consent = true o consentAt), ' +
          'engine, parametersVersion y poses. Si la persona ya tiene enrolamiento, se reemplaza (reenrolamiento).',
        required: ['engine', 'parametersVersion', 'poses'],
        properties: {
          consent: { type: 'boolean', example: true, description: 'true = la persona da ahora su consentimiento biométrico' },
          ...enrollmentCaptureProps,
          ...enrollmentDateProps,
        },
        example: { consent: true, engine: { name: 'human', version: '3.3.6' }, parametersVersion: 3, poses: samplePoses },
      },
      PortalEnrollmentResult: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid', description: 'Id del enrolamiento' },
          created: { type: 'boolean', description: 'true = enrolamiento nuevo (201); false = reenrolamiento (200)' },
        },
      },
      AlertItem: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          type: { type: 'string', enum: ['UNREGISTERED_FACE', 'POSSIBLE_FRAUD', 'CODE_REJECTED', 'GUARDIAN_DISPUTED'] },
          detail: { type: 'string', example: 'María Torres Díaz reporta que Jorge Ramírez no está autorizado a recoger a Lucía Torres (recojo RET-20261211-000042)' },
          createdAt: { type: 'string', format: 'date-time' },
          resolvedAt: { type: 'string', format: 'date-time', nullable: true },
          note: nullableString({ description: 'Nota de quien la resolvió' }),
          student: {
            type: 'object',
            nullable: true,
            properties: { id: { type: 'string', format: 'uuid' }, firstName: { type: 'string' }, lastName: { type: 'string' } },
          },
          pickup: {
            type: 'object',
            nullable: true,
            properties: {
              id: { type: 'string', format: 'uuid' },
              code: { type: 'string', example: 'RET-20261211-000042' },
              pickedUpBy: { type: 'string' },
              occurredAt: { type: 'string', format: 'date-time' },
              photoUrl: nullableString({ description: 'URL temporal de la foto del recojo; null sin foto o si venció' }),
            },
          },
          corrections: {
            type: 'array',
            description: 'GUARDIAN_DISPUTED: tutores que, después del reporte, indicaron que sí conocen a la persona. No cierran la alerta. [] si no hay',
            items: {
              type: 'object',
              properties: {
                name: { type: 'string', example: 'Ana Quispe' },
                answeredAt: { type: 'string', format: 'date-time' },
                note: nullableString({ example: 'Es la nueva movilidad' }),
                message: { type: 'string', example: 'Ana Quispe indicó después que sí conoce a la persona' },
              },
            },
          },
        },
      },
      GuardianStudentItem: {
        type: 'object',
        properties: {
          studentId: { type: 'string', format: 'uuid' },
          firstName: { type: 'string', example: 'Lucía' },
          lastName: { type: 'string', example: 'Torres Ramos' },
          type: ref('GuardianType'),
          relationship: { type: 'string', example: 'Madre' },
          canManage: { type: 'boolean', description: 'Es su tutor: puede ver, agregar y quitar a quienes lo recogen' },
        },
      },
      AuthorizedPersonRequest: {
        type: 'object',
        required: ['name', 'documentTypeId', 'document', 'email', 'relationship'],
        description:
          'Siempre se registra como AUTHORIZED, con canPickUp = true y receivesNotifications = false; se ignoran otros campos. ' +
          'Si la persona es nueva en el colegio, recibe un código de invitación en su correo. ' +
          'Si el colegio ya la tiene registrada, se vincula tal cual: sus datos no cambian con los enviados.',
        properties: {
          name: { type: 'string', maxLength: 120, example: 'Jorge Ramírez Soto' },
          documentTypeId: { type: 'string', format: 'uuid', description: 'Tipo de documento (GET /api/document-types)' },
          document: { type: 'string', maxLength: 12, example: '41234567' },
          email: { type: 'string', format: 'email', maxLength: 160, example: 'jorge.ramirez@correo.com' },
          phone: nullableString({ example: '+51987654321', description: 'Opcional' }),
          relationship: { type: 'string', maxLength: 40, example: 'Tío' },
          validUntil: nullableString({ format: 'date', example: '2026-12-31', description: 'YYYY-MM-DD, no pasada; null o vacío = sin vencimiento' }),
        },
      },
      GuardianInvitationRequest: {
        type: 'object',
        required: ['document', 'code'],
        properties: {
          document: { type: 'string', example: '45678912', description: 'Número de documento del tutor' },
          code: { type: 'string', example: 'K7M2-QX9P', description: 'Código del correo (8 caracteres; mayúsculas, espacios y guiones no importan)' },
        },
      },
      GuardianAccountRequest: {
        type: 'object',
        required: ['document', 'code', 'password'],
        properties: {
          document: { type: 'string', example: '45678912' },
          code: { type: 'string', example: 'K7M2QX9P' },
          password: { type: 'string', format: 'password', minLength: 8 },
          confirmPassword: { type: 'string', format: 'password', description: 'Opcional; si se envía debe coincidir' },
        },
      },
      GuardianInvitationInfo: {
        type: 'object',
        properties: {
          name: { type: 'string', example: 'María Torres Díaz' },
          email: { type: 'string', format: 'email', example: 'maria.torres@correo.com', description: 'Será el login de la cuenta' },
          documentType: nullableString({ example: 'DNI' }),
          document: { type: 'string', example: '45678912' },
          school: nullableString({ example: 'Colegio San Martín' }),
          expiresAt: { type: 'string', format: 'date-time' },
        },
      },
      ValidationMethod: {
        type: 'string',
        enum: [...ValidationMethod],
        description:
          'Cómo se validó a quien recoge al alumno:\n' +
          '- `FACE`: reconocimiento facial del apoderado.\n' +
          '- `CODE`: código personal del apoderado.\n' +
          '- `NATIONAL_ID`: documento de identidad del apoderado (DNI, pasaporte, carné de extranjería…).\n' +
          '- `UNACCOMPANIED`: el alumno sale solo ("Salió solo"); no hay apoderado.\n' +
          '- `MANUAL`: registro manual del personal (status por defecto MANUAL, que exige `manualReason`).\n\n' +
          'FACE, CODE y NATIONAL_ID identifican a una persona: con status AUTHORIZED y guardianId, el apoderado debe tener una autorización vigente con canPickUp.',
      },
      PickupListItem: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          code: { type: 'string', example: 'RET-20261122-000015' },
          occurredAt: { type: 'string', format: 'date-time' },
          date: { type: 'string', example: '22/11/2026', description: 'dd/mm/yyyy (Lima)' },
          time: { type: 'string', example: '13:05', description: 'HH:mm (Lima)' },
          studentId: { type: 'string', format: 'uuid' },
          student: { type: 'string', example: 'Ramírez Torres, Lucía', description: 'Apellidos, Nombres' },
          pickedUpBy: { type: 'string', example: 'María Torres', description: 'Quién recogió al alumno' },
          guardianId: nullableString({ format: 'uuid' }),
          photoUrl: nullableString({ format: 'uri', description: 'URL temporal de la foto; null si no hay foto o ya venció su retención' }),
          guardianNotified: { type: 'boolean', description: 'true si al menos un apoderado recibió la notificación del retiro' },
          status: { type: 'string', enum: ['AUTHORIZED', 'DENIED', 'MANUAL'] },
          method: ref('ValidationMethod'),
          station: nullableString(),
          school: { type: 'string' },
        },
      },
      PickupRequest: {
        type: 'object',
        required: ['studentId', 'method'],
        description:
          'Se envía como JSON o, para adjuntar la foto, como multipart/form-data con el archivo en `photo`. ' +
          'pickedUpBy es obligatorio salvo que se envíe guardianId (se usa su nombre) o method = UNACCOMPANIED ("Salió solo").',
        properties: {
          studentId: { type: 'string', format: 'uuid' },
          schoolId: { type: 'string', format: 'uuid', description: 'Solo SUPERADMIN; por defecto el colegio del alumno' },
          stationId: { type: 'string', format: 'uuid', description: 'Estación que registró el retiro (del mismo colegio)' },
          occurredAt: { type: 'string', format: 'date-time', description: 'Hora del retiro; por defecto ahora' },
          method: ref('ValidationMethod'),
          status: {
            type: 'string',
            enum: ['AUTHORIZED', 'DENIED', 'MANUAL'],
            description: 'Por defecto MANUAL si method = MANUAL, si no AUTHORIZED. MANUAL exige manualReason. AUTHORIZED con method FACE se registra en /api/pickups/station.',
          },
          guardianId: {
            type: 'string',
            format: 'uuid',
            description:
              'Apoderado que recoge. Con status AUTHORIZED y method CODE / NATIONAL_ID debe tener una autorización vigente con canPickUp.',
          },
          pickupCode: {
            type: 'string',
            example: 'K7M2QX9P',
            description:
              'Código de recojo temporal que generó el tutor en el portal de padres. Obligatorio con method CODE y status AUTHORIZED: ' +
              'debe ser del alumno, estar vigente y sin usar. Queda usado con este recojo. pickedUpBy por defecto es la persona del código.',
          },
          pickedUpBy: { type: 'string', maxLength: 120, example: 'María Torres' },
          confidence: { type: 'number', minimum: 0, maximum: 100, description: 'Similitud del reconocimiento facial' },
          manualReason: { type: 'string', maxLength: 160 },
          noPhotoReason: { type: 'string', maxLength: 160, description: 'Motivo por el que no hay foto' },
          mediaId: { type: 'string', format: 'uuid', description: 'Imagen ya subida por /api/media (alternativa a `photo`)' },
          photo: { type: 'string', format: 'binary', description: 'Solo multipart: jpg, png o webp' },
          photoType: { type: 'string', enum: ['FACE_VALIDATION', 'QR_SCAN', 'EXIT'], default: 'EXIT' },
          guardianNotified: {
            type: 'boolean',
            default: false,
            description:
              'true = avisar ahora a los apoderados: el backend envía (Web Push) y registra una notificación EXIT (UNAUTHORIZED_ALERT si el retiro es DENIED) ' +
              'a cada apoderado con autorización vigente y receivesNotifications. false o ausente = no se avisa a nadie.',
          },
        },
      },
      StationPickupRequest: {
        type: 'object',
        required: ['studentId', 'stationId', 'guardianId', 'template'],
        description:
          'Recojo autorizado por reconocimiento facial. Se envía como JSON o, para adjuntar la foto, como multipart/form-data con el ' +
          'archivo en `photo` (y `template` como texto JSON).',
        properties: {
          studentId: { type: 'string', format: 'uuid' },
          schoolId: { type: 'string', format: 'uuid', description: 'Solo SUPERADMIN; por defecto el colegio del alumno' },
          stationId: { type: 'string', format: 'uuid', description: 'Estación que registró el retiro (del mismo colegio)' },
          guardianId: { type: 'string', format: 'uuid', description: 'Apoderado reconocido; debe tener una autorización vigente con canPickUp' },
          template: ref('LearnedTemplate'),
          occurredAt: { type: 'string', format: 'date-time', description: 'Hora del retiro; por defecto ahora' },
          method: { type: 'string', enum: ['FACE'], description: 'Opcional; siempre FACE' },
          status: { type: 'string', enum: ['AUTHORIZED'], description: 'Opcional; siempre AUTHORIZED' },
          pickedUpBy: { type: 'string', maxLength: 120, description: 'Por defecto el nombre del apoderado' },
          confidence: { type: 'number', minimum: 0, maximum: 100, description: 'Similitud del reconocimiento facial' },
          noPhotoReason: { type: 'string', maxLength: 160, description: 'Motivo por el que no hay foto' },
          mediaId: { type: 'string', format: 'uuid', description: 'Imagen ya subida por /api/media (alternativa a `photo`)' },
          photo: { type: 'string', format: 'binary', description: 'Solo multipart: jpg, png o webp' },
          photoType: { type: 'string', enum: ['FACE_VALIDATION', 'QR_SCAN', 'EXIT'], default: 'EXIT' },
          guardianNotified: {
            type: 'boolean',
            default: false,
            description:
              'true = avisar ahora a los apoderados: el backend envía (Web Push) y registra una notificación EXIT (UNAUTHORIZED_ALERT si el retiro es DENIED) ' +
              'a cada apoderado con autorización vigente y receivesNotifications. false o ausente = no se avisa a nadie.',
          },
        },
      },
      UncollectedRow: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid', description: 'Id del alumno' },
          name: { type: 'string', example: 'Rojas, Ana', description: 'Apellidos, Nombres' },
          grade: { type: 'string', example: '5.° B Primaria', description: 'Grado, sección y nivel de su aula' },
          exit: { type: 'string', example: '13:00', description: 'Hora de salida (endTime de su horario)' },
          waiting: { type: 'string', example: '40 min', description: 'Tiempo desde la hora de salida' },
          notes: { type: 'array', items: { type: 'string' }, example: ['Se envió el recordatorio a las 13:30'], description: 'Recordatorios enviados hoy y quién respondió que va en camino' },
          call: {
            type: 'object',
            nullable: true,
            description: 'Tutor principal (isPrimaryGuardian) con autorización vigente; null si no tiene',
            properties: { name: { type: 'string', example: 'Lucía Rojas' }, mobile: nullableString({ example: '987654321' }) },
          },
        },
      },
      UncollectedList: {
        type: 'object',
        properties: {
          date: { type: 'string', format: 'date-time', description: 'Momento de la consulta' },
          reminder: { type: 'integer', nullable: true, example: 30, description: 'Minutos del recordatorio automático; null si está apagado' },
          pickupTime: { type: 'integer', example: 30, description: 'Tiempo de recojo del colegio (minutos). El primer recordatorio sale a la hora de salida + pickupTime + reminder' },
          rows: { type: 'array', items: ref('UncollectedRow') },
        },
      },
      PickupCreated: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          code: { type: 'string', example: 'RET-20261122-000015' },
          photoType: { type: 'string', enum: ['FACE_VALIDATION', 'QR_SCAN', 'EXIT'], nullable: true },
          notifiedGuardians: { type: 'integer', description: 'Apoderados avisados (0 si guardianNotified no era true)' },
        },
      },
      StationPickupCreated: {
        allOf: [ref('PickupCreated'), { type: 'object', properties: { ...templateResultProps } }],
      },
      LearnedTemplate: {
        type: 'object',
        required: ['engine', 'parametersVersion', 'descriptor', 'match', 'quality'],
        description:
          'Plantilla facial aprendida del reconocimiento. Persona, colegio, estación y registro (asistencia o recojo) se toman del ' +
          'registro que la contiene. En multipart se envía como texto JSON. El descriptor nunca se devuelve. Solo se guarda si cumple los límites de aprendizaje ' +
          'de la última versión de FaceParameters (si no, templateSkipReason indica el motivo); al llegar a learningTemplatePerPerson ' +
          'se descarta la más antigua. learningFrequencyPerPerson = días mínimos entre plantillas (1 = diaria, 7 = semanal).',
        properties: {
          person: {
            type: 'object',
            description: 'Opcional; si se envía debe ser la persona del registro',
            properties: { kind: { type: 'string', enum: ['STAFF', 'GUARDIAN'] }, id: { type: 'string', format: 'uuid' } },
          },
          capturedAt: { type: 'string', format: 'date-time', description: 'Por defecto la hora del registro; no puede ser futura' },
          engine: enrollmentCaptureProps.engine,
          parametersVersion: enrollmentCaptureProps.parametersVersion,
          descriptor: enrollmentPoseItem.properties.descriptor,
          match: {
            type: 'object',
            required: ['confidence', 'margin', 'poseSimilarity'],
            properties: {
              confidence: { type: 'number', minimum: 0, maximum: 100, example: 82 },
              margin: { type: 'number', minimum: 0, maximum: 100, example: 21, description: 'Ventaja sobre el segundo lugar' },
              poseSimilarity: { type: 'number', minimum: 0, maximum: 100, example: 74, description: 'Similitud con las poses enroladas' },
            },
          },
          quality: ref('EnrollmentPoseQuality'),
        },
      },
      EnrollmentListItem: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          personType: { type: 'string', enum: ['STAFF', 'GUARDIAN'], description: 'Personal o apoderado' },
          personId: { type: 'string', format: 'uuid', description: 'Id del personal o del apoderado' },
          name: { type: 'string', example: 'Carlos Mendoza Ríos', description: 'Nombre de la persona' },
          enrolledAt: { type: 'string', format: 'date-time' },
          enrolledDate: { type: 'string', example: '23/11/2026', description: 'Fecha de enrolado dd/mm/yyyy (Lima)' },
          poses: { type: 'integer', example: 3, description: 'Cantidad de poses guardadas (plantillas con descriptor); 0 en enrolamientos anteriores' },
          learnedTemplates: { type: 'integer', example: 2, description: 'Plantillas aprendidas con el uso' },
          lastTemplateAt: nullableDate,
          schoolId: { type: 'string', format: 'uuid' },
          school: { type: 'string' },
        },
      },
      EnrollmentPoseQuality: {
        type: 'object',
        required: ['detectionScore', 'yaw', 'faceWidth', 'brightness', 'real', 'live'],
        properties: {
          detectionScore: { type: 'number', minimum: 0, maximum: 1, example: 0.92 },
          yaw: { type: 'number', minimum: -90, maximum: 90, example: 1.5, description: 'Giro de la cabeza en grados' },
          faceWidth: { type: 'number', minimum: 0, maximum: 1, example: 0.31, description: 'Ancho del rostro / ancho del cuadro' },
          brightness: { type: 'number', minimum: 0, maximum: 255, example: 130 },
          real: { type: 'number', minimum: 0, maximum: 1, example: 0.8, description: 'Anti-suplantación' },
          live: { type: 'number', minimum: 0, maximum: 1, example: 0.8, description: 'Prueba de vida' },
        },
      },
      EnrollmentDetail: {
        type: 'object',
        description:
          'Misma estructura que el body de POST / PUT (person, consent, engine, parametersVersion, poses) sin los descriptores, ' +
          'más los datos del enrolamiento.',
        properties: {
          id: { type: 'string', format: 'uuid' },
          person: {
            type: 'object',
            properties: {
              kind: { type: 'string', enum: ['STAFF', 'GUARDIAN'] },
              id: { type: 'string', format: 'uuid' },
              name: { type: 'string', example: 'Carlos Mendoza Ríos' },
            },
          },
          consent: { type: 'boolean', example: true, description: 'Siempre true: no hay enrolamiento sin consentimiento' },
          consentAt: { type: 'string', format: 'date-time' },
          engine: {
            type: 'object',
            nullable: true,
            description: 'null en enrolamientos anteriores al guardado de descriptores',
            properties: { name: { type: 'string', example: 'human' }, version: { type: 'string', example: '3.3.6' } },
          },
          parametersVersion: { type: 'integer', nullable: true, example: 3 },
          poses: {
            type: 'array',
            description: 'FRONT, RIGHT, LEFT (vacío en enrolamientos anteriores). El descriptor nunca se devuelve',
            items: {
              type: 'object',
              properties: {
                pose: { type: 'string', enum: ['FRONT', 'RIGHT', 'LEFT'] },
                quality: ref('EnrollmentPoseQuality'),
                capturedAt: { type: 'string', format: 'date-time' },
              },
            },
          },
          enrolledAt: { type: 'string', format: 'date-time' },
          enrolledDate: { type: 'string', example: '27/11/2026', description: 'dd/mm/yyyy (Lima)' },
          learnedTemplates: { type: 'integer', example: 0 },
          lastTemplateAt: nullableDate,
          schoolId: { type: 'string', format: 'uuid' },
          school: { type: 'string' },
          updatedAt: { type: 'string', format: 'date-time' },
        },
      },
      EnrollmentCreateRequest: {
        type: 'object',
        description:
          'Obligatorios: person, el consentimiento (consent = true, o consentAt), engine, parametersVersion y poses. ' +
          'La persona debe ser del colegio del usuario y solo puede tener un enrolamiento.',
        required: ['person', 'engine', 'parametersVersion', 'poses'],
        properties: {
          person: {
            type: 'object',
            required: ['kind', 'id'],
            properties: {
              kind: { type: 'string', enum: ['STAFF', 'GUARDIAN'], description: 'Personal o apoderado' },
              id: { type: 'string', format: 'uuid', description: 'Id del personal (Staff) o del apoderado (Guardian)' },
            },
          },
          consent: { type: 'boolean', example: true, description: 'true = consentimiento otorgado ahora (obligatorio si no se envía consentAt)' },
          ...enrollmentCaptureProps,
          ...enrollmentDateProps,
          schoolId: { type: 'string', format: 'uuid', description: 'Solo SUPERADMIN; por defecto el colegio de la persona (debe coincidir)' },
        },
        example: {
          person: { kind: 'STAFF', id: '3fa85f64-5717-4562-b3fc-2c963f66afa6' },
          consent: true,
          engine: { name: 'human', version: '3.3.6' },
          parametersVersion: 3,
          poses: samplePoses,
        },
      },
      EnrollmentUpdateRequest: {
        type: 'object',
        description:
          'Reenrolamiento con el mismo body que POST: obligatorios el consentimiento (consent = true, o consentAt), engine, ' +
          'parametersVersion y poses. person es opcional y, si se envía, debe ser la persona del enrolamiento (no se puede cambiar). ' +
          'Reemplaza las plantillas guardadas; enrolledAt pasa a ahora (o el enviado) y las plantillas aprendidas se reinician ' +
          '(learnedTemplates = 0, lastTemplateAt = null).',
        required: ['engine', 'parametersVersion', 'poses'],
        properties: {
          person: {
            type: 'object',
            description: 'Opcional; debe coincidir con la persona del enrolamiento',
            properties: { kind: { type: 'string', enum: ['STAFF', 'GUARDIAN'] }, id: { type: 'string', format: 'uuid' } },
          },
          consent: { type: 'boolean', example: true, description: 'true = consentimiento otorgado ahora (obligatorio si no se envía consentAt)' },
          consentAt: enrollmentDateProps.consentAt,
          ...enrollmentCaptureProps,
          enrolledAt: enrollmentDateProps.enrolledAt,
        },
        example: {
          person: { kind: 'STAFF', id: '3fa85f64-5717-4562-b3fc-2c963f66afa6' },
          consent: true,
          engine: { name: 'human', version: '3.3.6' },
          parametersVersion: 3,
          poses: samplePoses,
        },
      },
      AttendanceListItem: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          date: { type: 'string', example: '20/11/2026', description: 'dd/mm/yyyy (Lima)' },
          staffId: { type: 'string', format: 'uuid' },
          staff: { type: 'string', example: 'Carlos Mendoza Ríos', description: 'Nombre completo del personal' },
          shiftId: nullableString({ format: 'uuid', description: 'Turno de la asistencia; null solo en registros anteriores a la relación' }),
          shift: { type: 'string', example: 'Mañana', description: 'Nombre actual del turno (o el guardado al registrar, si no está relacionado)' },
          clockInAt: { type: 'string', format: 'date-time' },
          clockIn: { type: 'string', example: '08:25', description: 'Hora de entrada HH:mm (Lima)' },
          clockOutAt: nullableDate,
          clockOut: nullableString({ example: '17:30', description: 'Hora de salida HH:mm (Lima); null si aún no marca salida' }),
          isLate: { type: 'boolean', description: 'Tiene tardanza' },
          lateMin: { type: 'integer', example: 25, description: 'Minutos de tardanza' },
          workedMin: { type: 'integer', nullable: true, description: 'Minutos trabajados (descontando el refrigerio); null sin salida' },
          overtimeMin: { type: 'integer', example: 90, description: 'Minutos de horas extra' },
          overtime: { type: 'string', example: '01:30', description: 'Horas extra HH:mm' },
          status: {
            type: 'string',
            enum: ['ON_TIME', 'LATE', 'IN_PROGRESS', 'INCOMPLETE'],
            description: 'IN_PROGRESS = sin salida (hoy); INCOMPLETE = sin salida y el día ya pasó; LATE = cerrada con tardanza; ON_TIME = cerrada sin tardanza',
          },
          statusLabel: { type: 'string', enum: ['Puntual', 'Tardanza', 'En curso', 'Sin salida'] },
          remarks: nullableString({ description: 'Observación' }),
          manualReason: nullableString({ description: 'Motivo del registro manual' }),
          source: { type: 'string', enum: ['STATION', 'MANUAL'] },
          station: nullableString(),
        },
      },
      AttendanceRequest: {
        type: 'object',
        required: ['staffId', 'shiftId', 'manualReason'],
        description:
          'Registro manual. El turno se elige al registrar la asistencia (no depende del personal); tardanza, horas trabajadas y horas extra se calculan con él (hora de Lima): ' +
          'tardanza solo en turnos FIXED, cuando la demora supera graceMin (cuenta toda la demora); el refrigerio (breakDeductionMin) ' +
          'se descuenta si la asistencia lo cubre completo; horas extra (si countOvertime) = minutos después de endTime en FIXED, ' +
          'o tiempo trabajado por encima del programado en FLEXIBLE con horario (FLEXIBLE sin horario no tiene horas extra). ' +
          'En un turno nocturno (endTime < startTime) la salida y el refrigerio posteriores a la medianoche caen al día siguiente, y ' +
          'una entrada después de la medianoche (antes de endTime) cuenta para el turno que empezó el día anterior (`date` es ese día). ' +
          'No se permite cruzarse con otra asistencia del mismo personal.',
        properties: {
          staffId: { type: 'string', format: 'uuid' },
          shiftId: { type: 'string', format: 'uuid', description: 'Turno de esta asistencia (del mismo colegio)' },
          schoolId: { type: 'string', format: 'uuid', description: 'Solo SUPERADMIN; por defecto el colegio del usuario del personal' },
          stationId: { type: 'string', format: 'uuid', description: 'Opcional; estación del mismo colegio' },
          clockInAt: { type: 'string', format: 'date-time', description: 'Entrada; por defecto ahora' },
          clockOutAt: { type: 'string', format: 'date-time', description: 'Salida (opcional); posterior a la entrada y máximo 24 h después' },
          source: { type: 'string', enum: ['MANUAL'], description: 'Opcional; siempre MANUAL' },
          manualReason: { type: 'string', maxLength: 120, example: 'Olvidó marcar' },
          remarks: { type: 'string', maxLength: 300, description: 'Observación' },
        },
      },
      StationAttendanceRequest: {
        type: 'object',
        required: ['staffId', 'shiftId', 'stationId', 'template'],
        description: 'Registro por reconocimiento facial. Los cálculos y la regla de cruces son los mismos que en AttendanceRequest.',
        properties: {
          staffId: { type: 'string', format: 'uuid' },
          shiftId: { type: 'string', format: 'uuid', description: 'Turno de esta asistencia (del mismo colegio)' },
          schoolId: { type: 'string', format: 'uuid', description: 'Solo SUPERADMIN; por defecto el colegio del usuario del personal' },
          stationId: { type: 'string', format: 'uuid', description: 'Estación que registró la marcación (del mismo colegio)' },
          clockInAt: { type: 'string', format: 'date-time', description: 'Entrada; por defecto ahora' },
          clockOutAt: { type: 'string', format: 'date-time', description: 'Salida (opcional); posterior a la entrada y máximo 24 h después' },
          source: { type: 'string', enum: ['STATION'], description: 'Opcional; siempre STATION' },
          remarks: { type: 'string', maxLength: 300, description: 'Observación' },
          confidence: { type: 'number', minimum: 0, maximum: 100, description: 'Similitud del reconocimiento facial' },
          template: ref('LearnedTemplate'),
        },
      },
      AttendanceCreated: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          lateMin: { type: 'integer' },
          workedMin: { type: 'integer', nullable: true },
          overtimeMin: { type: 'integer' },
          status: { type: 'string', enum: ['ON_TIME', 'LATE', 'IN_PROGRESS', 'INCOMPLETE'] },
        },
      },
      StationAttendanceCreated: {
        allOf: [ref('AttendanceCreated'), { type: 'object', properties: { ...templateResultProps } }],
      },
      ClassroomItem: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          name: { type: 'string', example: '1° A Primaria' },
          level: { type: 'string', enum: ['PRESCHOOL', 'PRIMARY', 'SECONDARY'] },
          grade: { type: 'string', example: '1°' },
          section: { type: 'string', example: 'A' },
          staffId: { type: 'string', format: 'uuid', nullable: true, description: 'Tutor (personal del colegio)' },
          tutor: { type: 'string', nullable: true, example: 'Carlos Mendoza Ríos', description: 'Nombre completo del tutor' },
          students: { type: 'integer', example: 25, description: 'Total de alumnos activos del aula' },
          scheduleCount: { type: 'integer', example: 2, description: 'Total de horarios relacionados al aula' },
          capacity: { type: 'integer', nullable: true, example: 30, description: 'Máximo de alumnos permitidos' },
          status: { type: 'integer', enum: [0, 1], description: '0 = inhabilitado, 1 = habilitado' },
          statusLabel: { type: 'string', example: 'Habilitado' },
        },
      },
      ClassroomDetail: {
        allOf: [
          ref('ClassroomItem'),
          {
            type: 'object',
            properties: {
              schedules: { type: 'array', items: ref('ScheduleItem'), description: 'Horarios relacionados, por hora de inicio' },
              schoolId: { type: 'string', format: 'uuid' },
              createdAt: { type: 'string', format: 'date-time' },
              updatedAt: { type: 'string', format: 'date-time' },
            },
          },
        ],
      },
      ClassroomRequest: {
        type: 'object',
        description:
          'POST: obligatorios name, level, grade y section (y schoolId para SUPERADMIN). ' +
          'PUT: solo se cambian los campos enviados; schoolId se ignora.',
        properties: {
          name: { type: 'string', maxLength: 60, example: '1° A Primaria', description: 'Único dentro del colegio' },
          level: { type: 'string', enum: ['PRESCHOOL', 'PRIMARY', 'SECONDARY', 'INICIAL', 'PRIMARIA', 'SECUNDARIA'] },
          grade: { type: 'string', maxLength: 20, example: '1°' },
          section: { type: 'string', maxLength: 10, example: 'A' },
          staffId: {
            type: 'string',
            format: 'uuid',
            nullable: true,
            description: 'Tutor: personal activo del mismo colegio (opcional; null o vacío lo quita)',
          },
          capacity: {
            type: 'integer',
            minimum: 1,
            maximum: 1000,
            nullable: true,
            description: 'Máximo de alumnos (opcional; null o vacío lo quita). No puede ser menor que los alumnos activos del aula.',
          },
          scheduleIds: {
            type: 'array',
            items: { type: 'string', format: 'uuid' },
            nullable: true,
            description:
              'Horarios del aula (opcional): del mismo colegio y del mismo nivel que el aula (o de nivel ALL). ' +
              'Un horario nuevo para el aula debe estar activo; uno ya relacionado se puede mantener aunque esté inactivo. ' +
              'En PUT reemplaza los horarios relacionados ([] o null los quita todos; sin enviar, no cambian).',
          },
          status: { type: 'integer', enum: [0, 1], default: 1, description: '0 = inhabilitado, 1 = habilitado' },
          schoolId: { type: 'string', format: 'uuid', description: 'Solo SUPERADMIN (obligatorio en POST)' },
        },
      },
      ShiftItem: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          name: { type: 'string', example: 'Administrativo mañana' },
          type: { type: 'string', enum: ['FIXED', 'FLEXIBLE'] },
          startTime: nullableString({ example: '07:30' }),
          endTime: nullableString({ example: '16:00' }),
          includesBreak: { type: 'boolean' },
          breakStart: nullableString({ example: '12:30' }),
          breakEnd: nullableString({ example: '13:30' }),
          breakDeductionMin: { type: 'integer', example: 45 },
          graceMin: { type: 'integer', example: 10 },
          countOvertime: { type: 'boolean' },
        },
      },
      ShiftRequest: {
        type: 'object',
        required: ['name', 'type'],
        description:
          'El colegio se toma de la sesión (APP_ADMIN); SUPERADMIN debe enviar schoolId. ' +
          'FIXED exige startTime y endTime. FLEXIBLE es marcado libre (sin tardanza): startTime y endTime son opcionales (van juntos); ' +
          'sin ellos solo se suman las horas trabajadas, con ellos se calculan horas extra sobre la duración programada. ' +
          'endTime < startTime es un turno que cruza la medianoche (sale al día siguiente, p. ej. 22:00–06:00); endTime no puede ser igual a startTime. ' +
          'Si includesBreak es true son obligatorios breakStart, breakEnd y breakDeductionMin; ' +
          'el refrigerio debe estar dentro del horario (en un turno nocturno puede caer después de la medianoche) y los minutos no pueden superar la duración del refrigerio.',
        properties: {
          name: { type: 'string', maxLength: 60, example: 'Administrativo mañana' },
          type: { type: 'string', enum: ['FIXED', 'FLEXIBLE'] },
          startTime: { type: 'string', nullable: true, pattern: '^([01]\\d|2[0-3]):[0-5]\\d$', example: '07:30', description: 'Hora de entrada (HH:mm). Obligatoria en FIXED' },
          endTime: { type: 'string', nullable: true, pattern: '^([01]\\d|2[0-3]):[0-5]\\d$', example: '16:00', description: 'Hora de salida (HH:mm); menor que startTime = sale al día siguiente. Obligatoria en FIXED' },
          includesBreak: { type: 'boolean', default: false, description: 'Incluye refrigerio' },
          breakStart: { type: 'string', example: '12:30', description: 'Inicio del refrigerio (HH:mm)' },
          breakEnd: { type: 'string', example: '13:30', description: 'Fin del refrigerio (HH:mm)' },
          breakDeductionMin: { type: 'integer', minimum: 1, example: 45, description: 'Minutos de descanso que se descuentan' },
          graceMin: { type: 'integer', minimum: 0, maximum: 240, default: 0, description: 'Tolerancia de tardanza (minutos)' },
          countOvertime: { type: 'boolean', default: true, description: 'Contabilizar horas extras' },
          schoolId: { type: 'string', format: 'uuid', description: 'Solo SUPERADMIN' },
        },
      },
      ExportRow: {
        type: 'object',
        description:
          'Fila plana para Excel: cada clave es el encabezado de la columna (en español) y su valor la celda. ' +
          'Las fechas van como dd/mm/aaaa y los estados como texto ("Activo" / "Inactivo").',
        additionalProperties: { oneOf: [{ type: 'string' }, { type: 'number' }] },
      },
      UpdateSchoolScheduleInput: {
        type: 'object',
        required: ['level', 'startTime', 'endTime'],
        properties: {
          id: { type: 'string', format: 'uuid', description: 'Id del horario a actualizar; omitir para crear uno nuevo' },
          ...scheduleFields,
        },
      },

      Pagination: {
        type: 'object',
        properties: {
          page: { type: 'integer', example: 1 },
          pageSize: { type: 'integer', example: 10 },
          total: { type: 'integer', example: 42, description: 'Total de elementos que cumplen los filtros' },
          totalPages: { type: 'integer', example: 5 },
        },
      },

      // ---- School Settings
      SchoolSettings: {
        type: 'object',
        description: 'Configuración completa del colegio; ambos perfiles reciben todos los campos.',
        properties: {
          schoolId: { type: 'string', format: 'uuid' },
          ...settingsProps,
          updatedAt: { type: 'string', format: 'date-time' },
        },
      },
      UpdateSchoolSettingsSuperadminRequest: {
        type: 'object',
        properties: superadminSettingsProps,
        description:
          `Campos que puede modificar el SUPERADMIN: ${codeList(SUPERADMIN_SETTINGS_FIELDS)}. ` +
          'Solo se modifican los campos enviados; cualquier otro campo se ignora.',
      },
      UpdateSchoolSettingsAppAdminRequest: {
        type: 'object',
        properties: appAdminSettingsProps,
        description:
          `Campos que puede modificar el APP_ADMIN: ${codeList(APP_ADMIN_SETTINGS_FIELDS)}. ` +
          `Solo se modifican los campos enviados; los exclusivos del SUPERADMIN (${codeList(superadminOnlySettings)}) se ignoran.`,
      },

      // ---- Face Parameters
      FaceParameters: {
        type: 'object',
        properties: {
          version: { type: 'integer', example: 1 },
          ...faceParameterProps,
        },
      },
      CreateFaceParametersRequest: {
        type: 'object',
        required: [...FACE_NUMERIC_FIELDS],
        properties: faceParameterProps,
        description: 'Crea una nueva versión. Los numéricos admiten máximo 4 decimales; los booleanos son opcionales (por defecto true).',
      },
      UpdateFaceParametersRequest: {
        type: 'object',
        properties: faceParameterProps,
        description: 'Solo se modifican los campos enviados.',
      },

      // ---- Schedules
      SchoolScheduleInput: {
        type: 'object',
        required: ['level', 'startTime', 'endTime'],
        properties: scheduleFields,
      },
      CreateScheduleRequest: {
        type: 'object',
        required: ['schoolId', 'level', 'startTime', 'endTime'],
        properties: {
          schoolId: { type: 'string', format: 'uuid' },
          ...scheduleFields,
        },
      },
      ScheduleItem: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          level: scheduleFields.level,
          school: { type: 'string', format: 'uuid', description: 'Id del colegio' },
          startTime: { type: 'string', example: '07:45', description: 'HH:MM' },
          endTime: { type: 'string', example: '13:30', description: 'HH:MM' },
          days: { ...scheduleFields.days, description: 'Días de la semana en que aplica el horario' },
          type: {
            type: 'string',
            enum: ['PERMANENT', 'TEMPORARY'],
            description: 'TEMPORARY: solo aplica entre startDate y endDate; al vencer pasa a INACTIVE',
          },
          startDate: { type: 'string', format: 'date', nullable: true, example: '2026-12-15' },
          endDate: { type: 'string', format: 'date', nullable: true, example: '2026-12-15' },
          status: {
            type: 'string',
            enum: ['ACTIVE', 'IN_PROGRESS', 'INACTIVE'],
            description:
              'IN_PROGRESS: horario activo desde su endTime hasta endTime + pickupTime (configuración del colegio), ' +
              'en un día en que aplica (hora de Lima). Mientras tanto no se puede modificar, cambiar de estado ni eliminar.',
          },
        },
      },
      ScheduleListItem: {
        allOf: [
          ref('ScheduleItem'),
          {
            type: 'object',
            properties: { classroomCount: { type: 'integer', example: 4, description: 'Total de aulas relacionadas al horario' } },
          },
        ],
      },
      ScheduleDetail: {
        allOf: [
          ref('ScheduleListItem'),
          {
            type: 'object',
            properties: {
              classrooms: {
                type: 'array',
                description: 'Aulas relacionadas, por nombre',
                items: {
                  type: 'object',
                  properties: {
                    id: { type: 'string', format: 'uuid' },
                    name: { type: 'string', example: '1° A Primaria' },
                    level: { type: 'string', enum: ['PRESCHOOL', 'PRIMARY', 'SECONDARY'] },
                    grade: { type: 'string', example: '1°' },
                    section: { type: 'string', example: 'A' },
                    status: { type: 'integer', enum: [0, 1], description: '0 = inhabilitado, 1 = habilitado' },
                    statusLabel: { type: 'string', example: 'Habilitado' },
                  },
                },
              },
            },
          },
        ],
      },
      UpdateScheduleRequest: {
        type: 'object',
        properties: scheduleFields,
        description:
          'Solo se modifican los campos enviados. schoolId no se puede cambiar; el estado se cambia con PATCH /api/schedules/{id}/status.',
      },
      ScheduleStatusRequest: {
        type: 'object',
        required: ['status'],
        properties: { status: { type: 'string', enum: ['ACTIVE', 'INACTIVE'] } },
      },

      // ---- Document types
      DocumentTypeItem: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          name: { type: 'string', example: 'DNI' },
          minSize: { type: 'integer', example: 6, description: 'Longitud mínima del número de documento' },
          maxSize: { type: 'integer', example: 12, description: 'Longitud máxima del número de documento' },
          size: { type: 'integer', example: 12, deprecated: true, description: 'Igual a maxSize (se mantiene por compatibilidad); usa minSize / maxSize' },
          description: nullableString(),
        },
      },

      // ---- Dashboard
      SchoolSummary: {
        type: 'object',
        properties: {
          totalSchools: { type: 'integer', example: 12, description: 'Colegios activos' },
          photoNotifications: { type: 'integer', example: 340, description: 'Avisos enviados con foto' },
          inactiveStations: { type: 'integer', example: 1, description: 'Estaciones inactivas' },
          stationsNeedingAttention: {
            type: 'integer',
            example: 0,
            description: 'Por ahora siempre 0 (criterio pendiente de definir)',
          },
        },
      },

      StationArrivalRequest: {
        type: 'object',
        required: ['stationId'],
        properties: {
          stationId: { type: 'string', format: 'uuid' },
          method: { type: 'string', enum: ['QR', 'NATIONAL_ID'], default: 'QR' },
          badgeCode: { type: 'string', example: 'EST-K7M2Q9XA', description: 'Código del carné; obligatorio con QR' },
          document: { type: 'string', example: '78451236', description: 'Documento del alumno; obligatorio con NATIONAL_ID' },
          guardianId: { type: 'string', format: 'uuid', description: 'Quién lo dejó, si la estación reconoció a un adulto vinculado' },
          droppedOffBy: { type: 'string', maxLength: 120, description: 'Nombre de quien lo dejó; por defecto, el de guardianId' },
          occurredAt: { type: 'string', format: 'date-time', description: 'Por defecto, ahora' },
        },
      },
      StationArrival: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          alreadyRegistered: { type: 'boolean', description: 'true si ya estaba en el colegio: se devuelve la entrada existente' },
          occurredAt: { type: 'string', format: 'date-time' },
          time: { type: 'string', example: '07:45' },
          method: { type: 'string', enum: ['QR', 'NATIONAL_ID', 'MANUAL'] },
          droppedOffBy: nullableString(),
          student: ref('PortalStudent'),
          notifiedGuardians: { type: 'integer', example: 2 },
        },
      },
      ReportOption: {
        type: 'object',
        properties: { value: { type: 'string' }, text: { type: 'string' } },
      },
      ReportPreview: {
        type: 'object',
        properties: {
          summary: { type: 'string', example: 'Diciembre 2026 hasta hoy: 12 personas, 180 registros, 17 días hábiles.' },
          columns: { type: 'array', items: { type: 'string' }, example: ['Fecha', 'Documento', 'Nombres'] },
          rows: {
            type: 'array',
            description: 'Primeras 5 filas; cada celda es un texto, en el orden de `columns`',
            items: { type: 'array', items: { type: 'string' } },
          },
          sheets: { type: 'string', example: 'Detalle, Resumen por persona e Indicadores', description: 'Hojas previstas del Excel' },
          shifts: { type: 'array', items: ref('ReportOption'), description: 'Turnos del colegio (value = id)' },
          areas: { type: 'array', items: ref('ReportOption'), description: 'Áreas del personal del colegio' },
          downloads: {
            type: 'array',
            description: 'Últimas 5 descargas (GET /api/reports/export)',
            items: {
              type: 'object',
              properties: { id: { type: 'string', format: 'uuid' }, description: { type: 'string' }, when: { type: 'string' } },
            },
          },
        },
      },
      ReportExport: {
        type: 'object',
        description:
          'Filas de cada hoja; las claves son los nombres de las columnas, en orden. Cantidades y minutos son números (las horas trabajadas y extras, en minutos); null = no aplica.',
        properties: {
          detail: {
            type: 'array',
            items: { type: 'object', additionalProperties: true },
            example: [{ 'Fecha': '01/12/2026', 'Documento': '45678912', 'Nombres': 'Ana Quispe', 'Tardanza (min)': 5 }],
          },
          summary: {
            type: 'array',
            items: { type: 'object', additionalProperties: true },
            example: [{ 'Documento': '45678912', 'Nombres': 'Ana Quispe', 'Días asistidos': 20 }],
          },
          indicators: {
            type: 'array',
            items: { type: 'object', properties: { Indicador: { type: 'string', example: 'Registros' }, Valor: { type: 'number', example: 412 } } },
          },
        },
      },
      SchoolMessageRequest: {
        type: 'object',
        required: ['title', 'body'],
        properties: {
          title: { type: 'string', maxLength: 100, example: 'Reunión de padres' },
          body: { type: 'string', maxLength: 2000, description: 'Conserva los saltos de línea' },
          classroomId: nullableString({ format: 'uuid', description: 'null o ausente = todo el colegio' }),
        },
      },
      SchoolMessageClassroom: {
        type: 'object',
        nullable: true,
        description: 'null = todo el colegio',
        properties: { id: { type: 'string', format: 'uuid' }, name: { type: 'string', example: '5.° B Primaria' } },
      },
      SchoolMessage: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          title: { type: 'string', example: 'Reunión de padres' },
          body: { type: 'string' },
          classroom: ref('SchoolMessageClassroom'),
          sentBy: nullableString({ example: 'Rosa Díaz', description: 'Nombre de quien lo envió' }),
          sentAt: { type: 'string', format: 'date-time' },
        },
      },
      ReceivedSchoolMessage: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          title: { type: 'string', example: 'Reunión de padres' },
          body: { type: 'string' },
          sentBy: nullableString({ example: 'Ana Quispe', description: 'Nombre de quien lo envió; null si su cuenta ya no existe' }),
          audience: { type: 'string', example: 'Todo el colegio', description: '"Todo el colegio" o el nombre del aula' },
          sentAt: { type: 'string', format: 'date-time' },
          readAt: nullableString({ format: 'date-time', description: 'Cuándo lo leyó este tutor; null si no lo ha leído' }),
        },
      },
      UserSummary: {
        type: 'object',
        description: 'Mismas cuentas que GET /api/user: sin SUPERADMIN, GUARDIAN ni STAFF, y solo de colegios activos',
        properties: {
          total: { type: 'integer', example: 40 },
          active: { type: 'integer', example: 30, description: 'Estado ACTIVE' },
          pending: { type: 'integer', example: 7, description: 'Estado INVITED' },
          inactive: { type: 'integer', example: 3, description: 'Estado DISABLED' },
        },
      },
      StationSummary: {
        type: 'object',
        properties: {
          total: { type: 'integer', example: 15 },
          active: { type: 'integer', example: 14 },
          inactive: { type: 'integer', example: 1 },
        },
      },
      AttendanceSummary: {
        type: 'object',
        description:
          'Personal activo de un colegio en el día actual (Lima); cada persona se cuenta una vez. ' +
          'totalStaff = arrivals + pending + absences; arrivals = onTime + late',
        properties: {
          date: { type: 'string', example: '30/11/2026', description: 'dd/mm/yyyy (Lima)' },
          updatedAt: { type: 'string', format: 'date-time', description: 'Momento del cálculo' },
          schoolId: { type: 'string', format: 'uuid' },
          totalStaff: { type: 'integer', example: 40, description: 'Personal activo del colegio' },
          arrivals: { type: 'integer', example: 34, description: 'Personal con ingreso hoy' },
          onTime: { type: 'integer', example: 29, description: 'Ingresos puntuales (según el primer ingreso del día)' },
          late: { type: 'integer', example: 5, description: 'Ingresos con tardanza (según el primer ingreso del día)' },
          pending: {
            type: 'integer',
            example: 2,
            description: 'Sin ingreso, pero aún no pasa la hora de inicio de su turno asignado más la tolerancia',
          },
          absences: {
            type: 'integer',
            example: 4,
            description:
              'Faltas: sin ingreso y ya pasó la hora de inicio de su turno más la tolerancia (o no tiene turno u hora de inicio). ' +
              'No considera días no laborables',
          },
        },
      },
      PickupSummary: {
        type: 'object',
        description: 'Día actual (Lima). Cada alumno se cuenta una sola vez en cada indicador',
        properties: {
          date: { type: 'string', example: '30/11/2026', description: 'dd/mm/yyyy (Lima)' },
          updatedAt: { type: 'string', format: 'date-time', description: 'Momento del cálculo' },
          arrivals: { type: 'integer', example: 250, description: 'Alumnos con ingreso hoy' },
          exits: { type: 'integer', example: 180, description: 'Alumnos con salida hoy (AUTHORIZED o MANUAL; DENIED no cuenta)' },
          inSchool: {
            type: 'integer',
            example: 70,
            description: 'Alumnos activos que siguen en el colegio: su último ingreso de hoy no tiene una salida posterior',
          },
          manualExits: { type: 'integer', example: 5, description: 'Alumnos con salida manual hoy (incluidos en exits)' },
        },
      },

      // ---- Stations
      StationListItem: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          name: { type: 'string', example: 'Puerta principal' },
          code: { type: 'string', example: 'EST-001' },
          school: { type: 'string', description: 'Nombre del colegio' },
          version: { type: 'string', example: '1.0.0', description: 'Por ahora siempre "1.0.0"' },
          lastCommunication: { type: 'string', example: '-', description: 'Por ahora siempre "-"' },
          status: { type: 'string', enum: ['INACTIVE', 'ACTIVE'] },
        },
      },
      StationItem: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          name: { type: 'string', example: 'Puerta principal' },
          code: { type: 'string', example: 'EST-001' },
          schoolId: { type: 'string', format: 'uuid' },
          school: { type: 'string', description: 'Nombre del colegio' },
          version: nullableString({ example: '1.0.0' }),
          serialNumber: nullableString(),
          lastSyncAt: nullableDate,
          status: { type: 'string', enum: ['INACTIVE', 'ACTIVE'] },
          createdDate: { type: 'string', example: '11/11/2026', description: 'dd/mm/yyyy' },
        },
      },
      CreateStationRequest: {
        type: 'object',
        required: ['name', 'code', 'schoolId'],
        properties: {
          name: { type: 'string', maxLength: 80, example: 'Puerta principal' },
          code: { type: 'string', maxLength: 20, example: 'EST-001', description: 'Único entre todas las estaciones' },
          schoolId: { type: 'string', format: 'uuid' },
          version: nullableString({ maxLength: 20 }),
          serialNumber: nullableString({ maxLength: 60 }),
        },
        description:
          'La estación se crea siempre ACTIVE (1); si se envía status, se ignora. El PIN de 6 dígitos se genera ' +
          'automáticamente (si se envía pin, se ignora) y solo se devuelve en esta respuesta.',
      },
      StationCreated: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          pin: {
            type: 'string',
            pattern: '^\\d{6}$',
            example: '048213',
            description: 'PIN generado. Única vez que se devuelve: después solo se puede cambiar, no consultar.',
          },
        },
      },
      ChangeStationPinRequest: {
        type: 'object',
        required: ['pin'],
        properties: {
          pin: { type: 'string', pattern: '^\\d{6}$', example: '123456', description: 'Exactamente 6 dígitos, como texto' },
        },
      },
      UpdateStationRequest: {
        type: 'object',
        description: 'Solo se modifican los campos enviados; null o "" borra los opcionales.',
        properties: {
          name: { type: 'string', maxLength: 80 },
          code: { type: 'string', maxLength: 20 },
          schoolId: { type: 'string', format: 'uuid' },
          version: nullableString({ maxLength: 20 }),
          serialNumber: nullableString({ maxLength: 60 }),
          status: { type: 'integer', enum: [0, 1], description: '0 = INACTIVE, 1 = ACTIVE' },
        },
      },

      // ---- Roles
      RoleItem: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          name: { type: 'string', example: 'Portería' },
          code: { type: 'string', example: 'DOOR_STAFF' },
        },
      },

      // ---- Menus
      MenuItem: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          code: { type: 'string' },
          name: { type: 'string' },
          title: { type: 'string' },
          description: nullableString(),
          path: { type: 'string', example: '/proveedor/colegios' },
          area: { type: 'string', enum: ['provider', 'school'] },
          section: { type: 'string', example: 'colegios' },
        },
      },

      // ---- Media
      CreateUploadRequest: {
        type: 'object',
        required: ['mimeType'],
        properties: {
          mimeType: {
            type: 'string',
            enum: ['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/webm', 'video/quicktime'],
            example: 'image/jpeg',
          },
          originalName: { type: 'string', example: 'foto.jpg' },
          schoolId: { type: 'string', format: 'uuid', description: 'SUPERADMIN: obligatorio salvo que envíe stationId (se usa su colegio). Otros roles: se usa su propio colegio (se ignora)' },
          stationId: { type: 'string', format: 'uuid', description: 'Opcional; estación que capturó el archivo (debe ser del mismo colegio)' },
        },
      },
      CreateUploadResponse: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          storageKey: { type: 'string' },
          uploadUrl: { type: 'string', format: 'uri', description: 'Hacer PUT del archivo a esta URL' },
          method: { type: 'string', enum: ['PUT'] },
        },
      },
      Media: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          kind: { type: 'string', enum: ['image', 'video'] },
          status: { type: 'string', enum: ['pending', 'uploaded', 'processing', 'ready', 'failed'] },
          bucket: { type: 'string' },
          storageKey: { type: 'string' },
          originalName: nullableString(),
          mimeType: { type: 'string' },
          sizeBytes: { type: 'integer', nullable: true },
          checksumSha256: nullableString(),
          width: { type: 'integer', nullable: true },
          height: { type: 'integer', nullable: true },
          durationMs: { type: 'integer', nullable: true },
          variants: { type: 'object', additionalProperties: { type: 'string' } },
          ownerId: { type: 'string', format: 'uuid', description: 'Usuario que subió el archivo' },
          schoolId: { type: 'string', format: 'uuid', description: 'Colegio al que pertenece el archivo' },
          stationId: { type: 'string', format: 'uuid', nullable: true, description: 'Estación que capturó el archivo (opcional)' },
          serialCode: { type: 'string', example: 'RC-20261119-000123', description: 'Código único autogenerado: RC + fecha de guardado (yyyymmdd) + número de 6 dígitos' },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' },
        },
      },
      MediaListItem: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          thumbnailUrl: {
            type: 'string',
            format: 'uri',
            nullable: true,
            description:
              'URL prefirmada (temporal) de la miniatura de la imagen o del poster del video; el original si aún no se procesó; null si está pending',
          },
          serialCode: { type: 'string', example: 'RC-20261119-000123', description: 'Código único: RC + fecha de guardado (yyyymmdd) + número de 6 dígitos' },
          code: { type: 'string', example: 'CSJ20261119', description: 'Iniciales del colegio + fecha de guardado (yyyymmdd)' },
          savedAt: { type: 'string', format: 'date-time', description: 'Fecha y hora de guardado' },
          date: { type: 'string', example: '19/11/2026', description: 'Fecha de guardado (dd/mm/yyyy, hora de Lima)' },
          time: { type: 'string', example: '14:35', description: 'Hora de guardado (HH:mm, hora de Lima)' },
          school: { type: 'string', description: 'Nombre del colegio' },
          station: { type: 'string', nullable: true, description: 'Nombre de la estación; null si no tiene' },
          status: { type: 'string', enum: ['pending', 'uploaded', 'processing', 'ready', 'failed'] },
        },
      },
      MediaWithUrl: {
        allOf: [
          ref('Media'),
          {
            type: 'object',
            properties: {
              url: { type: 'string', format: 'uri', nullable: true, description: 'URL prefirmada de descarga; null si está pending' },
            },
          },
        ],
      },
    },
  },
  paths: {
    '/health': {
      get: {
        tags: ['Health'],
        summary: 'Estado del servicio',
        responses: {
          200: {
            description: 'OK',
            content: { 'application/json': { schema: { type: 'object', properties: { status: { type: 'string', example: 'ok' } } } } },
          },
        },
      },
    },

    // ---- Auth
    '/api/auth/login': {
      post: {
        tags: ['Auth'],
        summary: 'Iniciar sesión',
        description: 'Panel del colegio. Los tutores (rol GUARDIAN) no pueden iniciar sesión aquí: usan POST /api/guardian-portal/login.',
        requestBody: { required: true, content: json('LoginRequest') },
        responses: {
          200: {
            ...ok('Sesión creada; el token va en la cookie httpOnly `session`', ref('LoginResponse')),
            headers: { 'Set-Cookie': { schema: { type: 'string', example: 'session=abc123; Path=/; HttpOnly; Secure; SameSite=None' } } },
          },
          400: errorResponse('Faltan email o password'),
          401: errorResponse('Credenciales inválidas'),
          403: errorResponse('Cuenta no activa, o cuenta de tutor (solo puede entrar al portal de padres)'),
          423: errorResponse('Cuenta bloqueada temporalmente'),
        },
      },
    },
    '/api/auth/register': {
      post: {
        tags: ['Auth'],
        summary: 'Crear una cuenta con contraseña (SUPERADMIN / APP_ADMIN)',
        description: 'No admite el rol GUARDIAN: las cuentas de tutor solo se crean con su código de invitación (POST /api/guardian-portal/account).',
        security: bearer,
        requestBody: { required: true, content: json('RegisterRequest') },
        responses: {
          201: ok('Usuario creado', ref('PublicUser')),
          400: errorResponse('Datos inválidos'),
          401: unauthorized,
          403: forbidden,
          409: errorResponse('Email ya registrado'),
        },
      },
    },
    '/api/auth/logout': {
      post: {
        tags: ['Auth'],
        summary: 'Cerrar la sesión actual y eliminar la cookie',
        security: bearer,
        responses: {
          200: {
            ...ok('Sesión cerrada; la cookie `session` se elimina (también si ya había expirado)', { type: 'string' }),
            headers: { 'Set-Cookie': { schema: { type: 'string', example: 'session=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT' } } },
          },
        },
      },
    },
    '/api/auth/me': {
      get: {
        tags: ['Auth'],
        summary: 'Usuario autenticado',
        security: bearer,
        responses: {
          200: ok('Usuario', ref('PublicUser')),
          401: unauthorized,
        },
      },
    },

    '/api/auth/invitation/validate': {
      post: {
        tags: ['Auth'],
        summary: 'Validar invitación (público)',
        description: 'Lo usa la página de establecer contraseña para comprobar el token del correo y mostrar a quién se invita.',
        requestBody: { required: true, content: json('ValidateInvitationRequest') },
        responses: {
          200: ok('Invitación vigente', ref('InvitationInfo')),
          400: errorResponse('Falta el token'),
          404: errorResponse('Invitación inexistente'),
          410: errorResponse('Invitación usada, expirada o usuario ya no invitado'),
        },
      },
    },
    '/api/auth/invitation/accept': {
      post: {
        tags: ['Auth'],
        summary: 'Aceptar invitación y establecer contraseña (público)',
        description: 'Guarda la contraseña, activa la cuenta (status ACTIVE) y marca la invitación como usada. Luego el usuario inicia sesión con /api/auth/login.',
        requestBody: { required: true, content: json('AcceptInvitationRequest') },
        responses: {
          200: ok('Cuenta activada', { type: 'object', properties: { email: { type: 'string', format: 'email' } } }),
          400: errorResponse('Token faltante, contraseña corta o no coincide'),
          404: errorResponse('Invitación inexistente'),
          410: errorResponse('Invitación usada, expirada o usuario ya no invitado'),
        },
      },
    },

    // ---- Users
    '/api/user': {
      get: {
        tags: ['Users'],
        summary: 'Listar usuarios',
        description:
          'Excluye a los SUPERADMIN y a los tutores (GUARDIAN). Un SUPERADMIN ve todos los colegios; otro rol solo ve los usuarios de su colegio ' +
          '(el filtro `schoolId` se ignora). Solo incluye usuarios con rol y colegio activos.',
        security: bearer,
        parameters: [
          query('name', { type: 'string' }, 'Parte del nombre (sin distinguir mayúsculas)'),
          query('roleId', { type: 'string', format: 'uuid' }, 'Rol exacto'),
          query('schoolId', { type: 'string', format: 'uuid' }, 'Colegio exacto (solo SUPERADMIN)'),
          query('status', { type: 'integer', enum: [0, 1, 2] }, '0 = DISABLED, 1 = ACTIVE, 2 = INVITED'),
          ...paginationParams,
        ],
        responses: {
          200: okPage('Página de usuarios ordenados por fecha de creación', ref('UserItem')),
          400: errorResponse('Filtro o paginación inválidos'),
          401: unauthorized,
          403: errorResponse('Rol sin permiso o cuenta sin colegio asignado'),
        },
      },
      post: {
        tags: ['Users'],
        summary: 'Crear usuario',
        description:
          'El usuario se crea como INVITED (sin contraseña) y se le envía por Brevo un correo con el botón "Aceptar invitación", ' +
          'que lleva a la página de establecer contraseña. `invitationSent` es false si el correo no se pudo enviar ' +
          '(reintentar con POST /api/user/{id}/invitation).',
        security: bearer,
        requestBody: { required: true, content: json('CreateUserRequest') },
        responses: {
          200: {
            description: 'Id del usuario creado',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['status', 'data', 'invitationSent'],
                  properties: {
                    status: { type: 'boolean', example: true },
                    data: { type: 'string', format: 'uuid' },
                    invitationSent: { type: 'boolean', example: true },
                  },
                },
              },
            },
          },
          400: errorResponse('Datos inválidos, documento con longitud incorrecta o FK inexistente'),
          401: unauthorized,
          403: errorResponse('Rol sin permiso, intento de asignar el rol SUPERADMIN o colegio ajeno'),
          409: errorResponse('Email o documento ya registrado'),
        },
      },
    },
    '/api/user/export': {
      get: {
        tags: ['Users'],
        summary: 'Exportar usuarios (Excel)',
        description:
          'Todos los usuarios que cumplen los filtros, sin paginar, como filas planas listas para una hoja de Excel. ' +
          'Mismas reglas que el listado: nunca incluye al SUPERADMIN ni a los tutores (GUARDIAN); un SUPERADMIN ve todos los colegios y otro rol solo el suyo ' +
          '(el filtro `schoolId` se ignora); solo usuarios con rol y colegio activos. ' +
          'Columnas: Nombre, Correo electrónico, Tipo de documento, Documento, Teléfono, Cargo, Rol, Colegio, Estado, ' +
          'Último acceso, Fecha de registro.',
        security: bearer,
        parameters: [
          query('name', { type: 'string' }, 'Parte del nombre (sin distinguir mayúsculas)'),
          query('roleId', { type: 'string', format: 'uuid' }, 'Rol exacto'),
          query('schoolId', { type: 'string', format: 'uuid' }, 'Colegio exacto (solo SUPERADMIN)'),
          query('status', { type: 'integer', enum: [0, 1, 2] }, '0 = DISABLED, 1 = ACTIVE, 2 = INVITED'),
        ],
        responses: {
          200: ok('Filas ordenadas por nombre', { type: 'array', items: ref('ExportRow') }),
          400: errorResponse('Filtro inválido'),
          401: unauthorized,
          403: errorResponse('Rol sin permiso o cuenta sin colegio asignado'),
        },
      },
    },
    '/api/user/{id}': {
      get: {
        tags: ['Users'],
        summary: 'Obtener usuario',
        description: 'No devuelve SUPERADMIN. Un rol distinto de SUPERADMIN solo puede ver usuarios de su colegio.',
        security: bearer,
        parameters: [idParam],
        responses: {
          200: ok('Usuario', ref('UserDetail')),
          401: unauthorized,
          403: forbidden,
          404: errorResponse('Usuario no encontrado'),
        },
      },
      put: {
        tags: ['Users'],
        summary: 'Actualizar usuario',
        security: bearer,
        parameters: [idParam],
        requestBody: { required: true, content: json('UpdateUserRequest') },
        responses: {
          200: okId('Id del usuario actualizado'),
          400: errorResponse('Datos inválidos, documento con longitud incorrecta o FK inexistente'),
          401: unauthorized,
          403: errorResponse('Rol sin permiso o intento de asignar el rol SUPERADMIN'),
          404: errorResponse('Usuario no encontrado'),
          409: errorResponse('Email o documento ya registrado'),
        },
      },
      delete: {
        tags: ['Users'],
        summary: 'Deshabilitar usuario (soft delete)',
        description: 'Marca la cuenta como DISABLED y cierra todas sus sesiones. No se puede eliminar la propia cuenta.',
        security: bearer,
        parameters: [idParam],
        responses: {
          200: okId('Id del usuario deshabilitado'),
          400: errorResponse('No puedes eliminar tu propia cuenta'),
          401: unauthorized,
          403: forbidden,
          404: errorResponse('Usuario no encontrado'),
        },
      },
    },

    '/api/user/{id}/status': {
      patch: {
        tags: ['Users'],
        summary: 'Cambiar estado del usuario',
        description:
          'Activa (1) o desactiva (0) la cuenta. Al desactivarla también cierra todas sus sesiones. ' +
          'No se acepta INVITED (2) ni cambiar el estado de la propia cuenta. Un rol distinto de SUPERADMIN ' +
          'solo puede cambiar usuarios de su colegio.',
        security: bearer,
        parameters: [idParam],
        requestBody: { required: true, content: json('ChangeUserStatusRequest') },
        responses: {
          200: okId('Id del usuario'),
          400: errorResponse('Estado inválido o intento de cambiar la propia cuenta'),
          401: unauthorized,
          403: forbidden,
          404: errorResponse('Usuario no encontrado'),
        },
      },
    },

    '/api/user/{id}/invitation': {
      post: {
        tags: ['Users'],
        summary: 'Reenviar correo de invitación',
        description:
          'Genera un nuevo enlace (el anterior deja de funcionar) y lo envía por correo. Solo para usuarios INVITED. ' +
          'Un rol distinto de SUPERADMIN solo puede reenviar invitaciones de su colegio.',
        security: bearer,
        parameters: [idParam],
        responses: {
          200: okId('Id del usuario'),
          401: unauthorized,
          403: forbidden,
          404: errorResponse('Usuario no encontrado'),
          409: errorResponse('El usuario ya activó su cuenta o está deshabilitado'),
          502: errorResponse('No se pudo enviar el correo'),
        },
      },
    },

    // ---- Schools
    '/api/schools': {
      get: {
        tags: ['Schools'],
        summary: 'Listar colegios',
        security: bearer,
        parameters: [
          query('name', { type: 'string' }, 'Parte del nombre (sin distinguir mayúsculas)'),
          query('status', { type: 'integer', enum: [0, 1] }, '0 = INACTIVE, 1 = ACTIVE'),
          ...paginationParams,
        ],
        responses: {
          200: okPage('Página de colegios ordenados por nombre', ref('SchoolItem')),
          400: errorResponse('Filtro o paginación inválidos'),
          401: unauthorized,
          403: forbidden,
        },
      },
      post: {
        tags: ['Schools'],
        summary: 'Crear colegio (y opcionalmente sus horarios)',
        description:
          'Crea el colegio, su configuración por defecto y sus horarios en una sola transacción (si algo falla no se crea nada). ' +
          'Los horarios se aplicarán a las aulas del colegio según su nivel, también a las que se creen después.',
        security: bearer,
        requestBody: { required: true, content: json('CreateSchoolRequest') },
        responses: {
          201: okId('Id del colegio creado'),
          400: errorResponse('Datos inválidos del colegio o de algún horario (level, startTime/endTime HH:MM, startTime < endTime)'),
          401: unauthorized,
          403: forbidden,
          409: errorResponse('Código modular o slug ya registrado'),
        },
      },
    },
    '/api/schools/simple': {
      get: {
        tags: ['Schools'],
        summary: 'Listar colegios activos (solo id y nombre)',
        security: bearer,
        responses: {
          200: ok('Colegios activos ordenados por nombre', { type: 'array', items: ref('SchoolOption') }),
          401: unauthorized,
          403: forbidden,
        },
      },
    },
    '/api/schools/export': {
      get: {
        tags: ['Schools'],
        summary: 'Exportar colegios (Excel)',
        description:
          'Todos los colegios que cumplen los filtros, sin paginar, como filas planas listas para una hoja de Excel. ' +
          'Columnas: Nombre, Slug, Código modular, RUC, Dirección, Región, Provincia, Distrito, Teléfono, Servicio de fotos, ' +
          'Estaciones activas, Estaciones totales, Estado, Fecha de registro.',
        security: bearer,
        parameters: [
          query('name', { type: 'string' }, 'Parte del nombre (sin distinguir mayúsculas)'),
          query('status', { type: 'integer', enum: [0, 1] }, '0 = INACTIVE, 1 = ACTIVE'),
        ],
        responses: {
          200: ok('Filas ordenadas por nombre', { type: 'array', items: ref('ExportRow') }),
          400: errorResponse('Filtro inválido'),
          401: unauthorized,
          403: forbidden,
        },
      },
    },
    '/api/schools/{id}': {
      get: {
        tags: ['Schools'],
        summary: 'Obtener colegio con sus horarios',
        security: bearer,
        parameters: [idParam],
        responses: {
          200: ok('Colegio', ref('SchoolItem')),
          401: unauthorized,
          403: forbidden,
          404: errorResponse('Colegio no encontrado'),
        },
      },
      put: {
        tags: ['Schools'],
        summary: 'Actualizar colegio',
        security: bearer,
        parameters: [idParam],
        requestBody: { required: true, content: json('UpdateSchoolRequest') },
        responses: {
          200: okId('Id del colegio actualizado'),
          400: errorResponse('Datos inválidos'),
          401: unauthorized,
          403: forbidden,
          404: errorResponse('Colegio no encontrado'),
          409: errorResponse('Código modular o slug ya registrado, o se intenta cambiar/quitar un horario IN_PROGRESS'),
        },
      },
      delete: {
        tags: ['Schools'],
        summary: 'Desactivar colegio y sus horarios (soft delete)',
        description:
          'Marca el colegio como INACTIVE y sus horarios (Schedule) con status 0, en una sola transacción, y quita esos ' +
          'horarios de las aulas; las filas se conservan porque otras tablas referencian al colegio.',
        security: bearer,
        parameters: [idParam],
        responses: {
          200: okId('Id del colegio desactivado'),
          401: unauthorized,
          403: forbidden,
          404: errorResponse('Colegio no encontrado'),
        },
      },
    },
    '/api/schools/{id}/status': {
      patch: {
        tags: ['Schools'],
        summary: 'Cambiar estado del colegio',
        description:
          'Activa (1) o desactiva (0) el colegio. Al desactivarlo también pasa sus horarios a status 0 y los quita de las aulas, ' +
          'en una sola transacción; ' +
          'al activarlo los horarios no se reactivan (se vuelven a cargar con PUT /api/schools/{id}).',
        security: bearer,
        parameters: [idParam],
        requestBody: { required: true, content: json('ChangeSchoolStatusRequest') },
        responses: {
          200: okId('Id del colegio'),
          400: errorResponse('Estado inválido'),
          401: unauthorized,
          403: forbidden,
          404: errorResponse('Colegio no encontrado'),
        },
      },
    },

    // ---- Stations
    // ---- Shifts
    // ---- Classrooms
    '/api/classrooms/simple': {
      get: {
        tags: ['Classrooms'],
        summary: 'Listado simple de aulas del colegio',
        description:
          'Aulas habilitadas del colegio (las que se pueden asignar a un alumno), solo id y nombre, ordenadas por nombre (sin paginar). ' +
          'APP_ADMIN / DOOR_STAFF reciben las de su colegio (`schoolId` se ignora); SUPERADMIN debe enviar `schoolId`.',
        security: bearer,
        parameters: [query('schoolId', { type: 'string', format: 'uuid' }, 'Obligatorio solo para SUPERADMIN')],
        responses: {
          200: ok('Aulas habilitadas del colegio', {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string', format: 'uuid' },
                name: { type: 'string', example: '3° A Primaria' },
              },
            },
          }),
          400: errorResponse('schoolId faltante o inválido (SUPERADMIN)'),
          401: unauthorized,
          403: errorResponse('Rol sin permiso o cuenta sin colegio asignado'),
        },
      },
    },
    '/api/classrooms': {
      get: {
        tags: ['Classrooms'],
        summary: 'Listar aulas del colegio (paginado)',
        description:
          'Aulas del colegio de la sesión ordenadas por nombre, con el tutor, el total de alumnos y el total de horarios relacionados. SUPERADMIN debe indicar `schoolId`.',
        security: bearer,
        parameters: [
          query('name', { type: 'string' }, 'Parte del nombre del aula (sin distinguir mayúsculas)'),
          query('tutor', { type: 'string' }, 'Parte del nombre del tutor (sin distinguir mayúsculas)'),
          query('staffId', { type: 'string', format: 'uuid' }, 'Tutor exacto'),
          query('level', { type: 'string', enum: ['PRESCHOOL', 'PRIMARY', 'SECONDARY', 'INICIAL', 'PRIMARIA', 'SECUNDARIA'] }, 'Nivel'),
          query('status', { type: 'integer', enum: [0, 1] }, '0 = inhabilitado, 1 = habilitado'),
          query('schoolId', { type: 'string', format: 'uuid' }, 'Colegio (obligatorio y solo para SUPERADMIN)'),
          ...paginationParams,
        ],
        responses: {
          200: okPage('Página de aulas', ref('ClassroomItem')),
          400: errorResponse('Filtro, paginación o schoolId inválidos'),
          401: unauthorized,
          403: errorResponse('Rol sin permiso o cuenta sin colegio asignado'),
        },
      },
      post: {
        tags: ['Classrooms'],
        summary: 'Crear aula',
        description: 'Opcionalmente se relaciona con horarios (`scheduleIds`): activos, del mismo colegio y del mismo nivel que el aula (o de nivel ALL).',
        security: bearer,
        requestBody: { required: true, content: json('ClassroomRequest') },
        responses: {
          201: okId('Id del aula creada'),
          400: errorResponse('Datos inválidos o colegio inexistente'),
          401: unauthorized,
          403: errorResponse('Rol sin permiso o cuenta sin colegio asignado'),
          404: errorResponse('Tutor u horario no encontrado en el colegio'),
          409: errorResponse('Ya existe un aula con ese nombre, o con el mismo nivel, grado y sección, en el colegio (p. ej. "Ya existe el aula 5.° QA de Secundaria")'),
        },
      },
    },
    '/api/classrooms/{id}': {
      get: {
        tags: ['Classrooms'],
        summary: 'Obtener aula',
        description: 'Incluye los horarios relacionados al aula (`schedules`).',
        security: bearer,
        parameters: [idParam],
        responses: {
          200: ok('Aula', ref('ClassroomDetail')),
          401: unauthorized,
          403: forbidden,
          404: errorResponse('Aula no encontrada (o de otro colegio)'),
        },
      },
      put: {
        tags: ['Classrooms'],
        summary: 'Actualizar aula',
        description:
          'Solo se cambian los campos enviados (staffId / capacity en null o vacío los quitan). El colegio no se puede cambiar. ' +
          '`scheduleIds` reemplaza los horarios relacionados ([] o null los quita). Si cambia el nivel sin enviar `scheduleIds`, ' +
          'se quitan los horarios del nivel anterior (los de nivel ALL se mantienen).',
        security: bearer,
        parameters: [idParam],
        requestBody: { required: true, content: json('ClassroomRequest') },
        responses: {
          200: okId('Id del aula actualizada'),
          400: errorResponse('Datos inválidos'),
          401: unauthorized,
          403: forbidden,
          404: errorResponse('Aula, tutor u horario no encontrado (o de otro colegio)'),
          409: errorResponse('Nombre o nivel + grado + sección repetidos en el colegio, o capacidad menor que los alumnos activos'),
        },
      },
      delete: {
        tags: ['Classrooms'],
        summary: 'Eliminar aula',
        description:
          'Eliminación definitiva. No se permite mientras el aula tenga alumnos activos; los alumnos eliminados (inactivos) que ' +
          'aún la tenían quedan sin aula (su historial de llegadas y recojos se conserva). También se eliminan los mensajes enviados a esa aula.',
        security: bearer,
        parameters: [idParam],
        responses: {
          200: okId('Id del aula eliminada'),
          401: unauthorized,
          403: forbidden,
          404: errorResponse('Aula no encontrada (o de otro colegio)'),
          409: errorResponse('El aula tiene alumnos activos'),
        },
      },
    },

    '/api/shifts': {
      get: {
        tags: ['Shifts'],
        summary: 'Listar turnos del colegio (paginado)',
        description: 'Turnos del colegio de la sesión, ordenados por nombre. SUPERADMIN debe indicar `schoolId`.',
        security: bearer,
        parameters: [
          query('name', { type: 'string' }, 'Parte del nombre (sin distinguir mayúsculas)'),
          query('type', { type: 'string', enum: ['FIXED', 'FLEXIBLE'] }, 'Tipo de turno'),
          query('schoolId', { type: 'string', format: 'uuid' }, 'Colegio (obligatorio y solo para SUPERADMIN)'),
          ...paginationParams,
        ],
        responses: {
          200: okPage('Página de turnos', ref('ShiftItem')),
          400: errorResponse('Filtro, paginación o schoolId inválidos'),
          401: unauthorized,
          403: errorResponse('Rol sin permiso o cuenta sin colegio asignado'),
        },
      },
      post: {
        tags: ['Shifts'],
        summary: 'Registrar turno',
        security: bearer,
        requestBody: { required: true, content: json('ShiftRequest') },
        responses: {
          201: okId('Id del turno creado'),
          400: errorResponse('Datos inválidos (horas, refrigerio, tolerancia) o colegio inexistente'),
          401: unauthorized,
          403: errorResponse('Rol sin permiso o cuenta sin colegio asignado'),
          409: errorResponse('Ya existe un turno con ese nombre en el colegio'),
        },
      },
    },

    '/api/shifts/simple': {
      get: {
        tags: ['Shifts'],
        summary: 'Listado simple de turnos del colegio',
        description:
          'Todos los turnos del colegio, solo id y nombre, ordenados por nombre (sin paginar). ' +
          'APP_ADMIN / DOOR_STAFF reciben los de su colegio (`schoolId` se ignora); SUPERADMIN debe enviar `schoolId`.',
        security: bearer,
        parameters: [query('schoolId', { type: 'string', format: 'uuid' }, 'Obligatorio solo para SUPERADMIN')],
        responses: {
          200: ok('Turnos del colegio', {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string', format: 'uuid' },
                name: { type: 'string', example: 'Mañana' },
              },
            },
          }),
          400: errorResponse('schoolId faltante o inválido (SUPERADMIN)'),
          401: unauthorized,
          403: errorResponse('Rol sin permiso o cuenta sin colegio asignado'),
        },
      },
    },
    '/api/shifts/{id}': {
      get: {
        tags: ['Shifts'],
        summary: 'Obtener turno',
        security: bearer,
        parameters: [idParam],
        responses: {
          200: ok('Turno', ref('ShiftItem')),
          401: unauthorized,
          403: forbidden,
          404: errorResponse('Turno no encontrado (o de otro colegio)'),
        },
      },
      put: {
        tags: ['Shifts'],
        summary: 'Actualizar turno',
        description:
          'Solo se cambian los campos enviados; el resultado se valida con las mismas reglas que al crear ' +
          '(p. ej. pasar a FIXED exige horas; startTime y endTime en null quitan el horario de un FLEXIBLE; includesBreak false borra el refrigerio). schoolId se ignora.',
        security: bearer,
        parameters: [idParam],
        requestBody: { required: true, content: json('ShiftRequest') },
        responses: {
          200: okId('Id del turno actualizado'),
          400: errorResponse('Datos inválidos (horas, refrigerio, tolerancia)'),
          401: unauthorized,
          403: forbidden,
          404: errorResponse('Turno no encontrado (o de otro colegio)'),
          409: errorResponse('Ya existe un turno con ese nombre en el colegio'),
        },
      },
      delete: {
        tags: ['Shifts'],
        summary: 'Eliminar turno',
        description: 'Eliminación definitiva. No se permite si hay personal activo asignado al turno o asistencias registradas con él. El personal eliminado que lo tenía queda sin turno.',
        security: bearer,
        parameters: [idParam],
        responses: {
          200: okId('Id del turno eliminado'),
          401: unauthorized,
          403: forbidden,
          404: errorResponse('Turno no encontrado (o de otro colegio)'),
          409: errorResponse('El turno tiene personal activo asignado o asistencias registradas'),
        },
      },
    },

    // ---- Pickups
    '/api/pickups': {
      get: {
        tags: ['Pickups'],
        summary: 'Listar recojos de alumnos (paginado)',
        description:
          'Del más reciente al más antiguo: hora, alumno, quién lo recogió, enlace de la foto y si se avisó al apoderado. ' +
          'Un SUPERADMIN ve todos los colegios; otro rol solo el suyo (el filtro `schoolId` se ignora).',
        security: bearer,
        parameters: [
          query('studentName', { type: 'string' }, 'Parte de los nombres, apellidos o nombre completo del alumno'),
          query('studentId', { type: 'string', format: 'uuid' }, 'Alumno exacto'),
          query('dateFrom', { type: 'string', format: 'date' }, 'Desde (yyyy-mm-dd, Lima, inclusive)'),
          query('dateTo', { type: 'string', format: 'date' }, 'Hasta (yyyy-mm-dd, Lima, inclusive)'),
          query('status', { type: 'string', enum: ['AUTHORIZED', 'DENIED', 'MANUAL'] }, 'Estado'),
          query('method', ref('ValidationMethod'), 'Método de validación (ver el schema ValidationMethod)'),
          query('guardianNotified', { type: 'boolean' }, 'Solo avisados (true) o no avisados (false)'),
          query('stationId', { type: 'string', format: 'uuid' }, 'Estación'),
          query('schoolId', { type: 'string', format: 'uuid' }, 'Colegio exacto (solo SUPERADMIN)'),
          ...paginationParams,
        ],
        responses: {
          200: okPage('Página de recojos', ref('PickupListItem')),
          400: errorResponse('Filtro o paginación inválidos'),
          401: unauthorized,
          403: errorResponse('Rol sin permiso o cuenta sin colegio asignado'),
        },
      },
      post: {
        tags: ['Pickups'],
        summary: 'Registrar recojo de alumno (sin reconocimiento facial)',
        description:
          'Si se envía template, o method FACE con status AUTHORIZED, responde 400: usar /api/pickups/station. ' +
          'Genera el código `RET-{yyyymmdd}-{######}` (correlativo por día). La foto se envía como archivo `photo` (multipart) ' +
          'o como `mediaId`; su vencimiento sigue `photoRetentionDays` de la configuración del colegio.',
        security: bearer,
        requestBody: {
          required: true,
          content: { 'application/json': { schema: ref('PickupRequest') }, 'multipart/form-data': { schema: ref('PickupRequest') } },
        },
        responses: {
          201: ok('Recojo registrado', ref('PickupCreated')),
          400: errorResponse('Datos inválidos, apoderado no autorizado o estación/apoderado/imagen de otro colegio'),
          401: unauthorized,
          403: errorResponse('Rol sin permiso o cuenta sin colegio asignado'),
          404: errorResponse('Estudiante no encontrado (o de otro colegio)'),
          415: errorResponse('La foto no es jpg, png o webp'),
        },
      },
    },
    '/api/pickups/uncollected': {
      get: {
        tags: ['Pickups'],
        summary: 'Alumnos sin recoger',
        description:
          'Alumnos que llegaron hoy (Arrival), cuya hora de salida ya pasó y que aún no tienen recojo hoy (uno DENIED no cuenta). ' +
          'La hora de salida es el endTime del horario activo que aplica hoy y está relacionado con su aula habilitada (con varios, el que termina más tarde). ' +
          'Ordenados por mayor espera. SUPERADMIN debe enviar schoolId; los demás roles usan su colegio.',
        security: bearer,
        parameters: [query('schoolId', { type: 'string', format: 'uuid' }, 'Solo SUPERADMIN')],
        responses: {
          200: ok('Alumnos sin recoger', ref('UncollectedList')),
          400: errorResponse('schoolId faltante o inválido (SUPERADMIN)'),
          401: unauthorized,
          403: errorResponse('Rol sin permiso o cuenta sin colegio asignado'),
        },
      },
    },
    '/api/pickups/station': {
      post: {
        tags: ['Pickups'],
        summary: 'Registrar recojo de alumno desde una estación (reconocimiento facial)',
        description:
          'Se guarda con method FACE y status AUTHORIZED, junto con la plantilla facial si cumple los límites de aprendizaje. Si no los ' +
          'cumple, el recojo se registra igual y templateSkipReason indica el motivo. Con learOnlyPersonnelRecognitions = true la ' +
          'plantilla no se guarda (STAFF_ONLY). Código y foto funcionan igual que en /api/pickups.',
        security: bearer,
        requestBody: {
          required: true,
          content: { 'application/json': { schema: ref('StationPickupRequest') }, 'multipart/form-data': { schema: ref('StationPickupRequest') } },
        },
        responses: {
          201: ok('Recojo registrado', ref('StationPickupCreated')),
          400: errorResponse('Datos o plantilla inválidos, apoderado no autorizado o estación/apoderado/imagen de otro colegio'),
          401: unauthorized,
          403: errorResponse('Rol sin permiso o cuenta sin colegio asignado'),
          404: errorResponse('Estudiante no encontrado (o de otro colegio)'),
          415: errorResponse('La foto no es jpg, png o webp'),
        },
      },
    },
    '/api/pickups/code/validate': {
      post: {
        tags: ['Pickups'],
        summary: 'Verificar un código de recojo temporal',
        description:
          'La puerta comprueba el código que muestra la persona: devuelve el alumno y a quién corresponde, para verificar su documento. ' +
          'No consume el código: queda usado al registrar el recojo con POST /api/pickups (method CODE, pickupCode).',
        security: bearer,
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['code'],
                properties: { code: { type: 'string', example: 'K7M2QX9P' }, schoolId: { type: 'string', format: 'uuid', description: 'Solo SUPERADMIN' } },
              },
            },
          },
        },
        responses: {
          200: ok('Código vigente', ref('PickupCodeCheck')),
          400: errorResponse('Falta el código'),
          401: unauthorized,
          403: errorResponse('Rol sin permiso o cuenta sin colegio asignado'),
          404: errorResponse('Código inexistente en el colegio'),
          410: errorResponse('Código ya usado, anulado o expirado'),
        },
      },
    },

    // ---- Alerts
    '/api/alerts': {
      get: {
        tags: ['Alerts'],
        summary: 'Listar alertas (paginado)',
        description: 'Más recientes primero. Las de un recojo incluyen su foto.',
        security: bearer,
        parameters: [
          query('type', { type: 'string', enum: ['UNREGISTERED_FACE', 'POSSIBLE_FRAUD', 'CODE_REJECTED', 'GUARDIAN_DISPUTED'] }, 'Tipo exacto'),
          query('resolved', { type: 'boolean' }, 'true = resueltas, false = pendientes'),
          query('schoolId', { type: 'string', format: 'uuid' }, 'Colegio exacto (solo SUPERADMIN)'),
          ...paginationParams,
        ],
        responses: {
          200: okPage('Página de alertas', ref('AlertItem')),
          400: errorResponse('Filtro o paginación inválidos'),
          401: unauthorized,
          403: forbidden,
        },
      },
    },
    '/api/alerts/{id}/resolve': {
      put: {
        tags: ['Alerts'],
        summary: 'Marcar una alerta como resuelta',
        security: bearer,
        parameters: [idParam],
        requestBody: { content: { 'application/json': { schema: { type: 'object', properties: { note: { type: 'string', maxLength: 300 } } } } } },
        responses: {
          200: okId('Id de la alerta'),
          400: errorResponse('Nota demasiado larga'),
          401: unauthorized,
          403: forbidden,
          404: errorResponse('Alerta no encontrada (o de otro colegio)'),
          409: errorResponse('La alerta ya fue resuelta'),
        },
      },
    },

    // ---- Staff
    '/api/staff': {
      get: {
        tags: ['Staff'],
        summary: 'Listar personal (paginado)',
        description:
          'Personal activo ordenado por nombre: nombre, cargo, área y rostro (fecha del enrolamiento facial o "-"). ' +
          'Un SUPERADMIN ve todos los colegios (filtro `schoolId` opcional); APP_ADMIN solo el suyo (`schoolId` se ignora).',
        security: bearer,
        parameters: [
          query('name', { type: 'string' }, 'Parte del nombre (sin distinguir mayúsculas)'),
          query('department', { type: 'string' }, 'Parte del área (sin distinguir mayúsculas)'),
          query('shiftId', { type: 'string', format: 'uuid' }, 'Turno exacto'),
          query('schoolId', { type: 'string', format: 'uuid' }, 'Colegio exacto (solo SUPERADMIN)'),
          ...paginationParams,
        ],
        responses: {
          200: okPage('Página de personal ordenado por nombre', ref('StaffListItem')),
          400: errorResponse('Filtro o paginación inválidos'),
          401: unauthorized,
          403: errorResponse('Rol sin permiso o cuenta sin colegio asignado'),
        },
      },
      post: {
        tags: ['Staff'],
        summary: 'Crear personal',
        description:
          'Crea el usuario (sin contraseña) y el registro de personal relacionado por `userId`, en una sola transacción. ' +
          'Con un rol con acceso el usuario queda INVITED y se le envía el correo de invitación; `invitationSent` es false si no se pudo enviar ' +
          '(reintentar con POST /api/user/{userId}/invitation). Sin roleId (rol STAFF, sin acceso) queda ACTIVE, `consoleAccess` es false ' +
          'e `invitationSent` null. Solo SUPERADMIN y APP_ADMIN.',
        security: bearer,
        requestBody: { required: true, content: json('CreateStaffRequest') },
        responses: {
          200: {
            description: 'Id del personal creado y de su usuario',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['status', 'data', 'userId', 'consoleAccess', 'invitationSent'],
                  properties: {
                    status: { type: 'boolean', example: true },
                    data: { type: 'string', format: 'uuid', description: 'Id del personal (Staff)' },
                    userId: { type: 'string', format: 'uuid', description: 'Id del usuario creado' },
                    consoleAccess: { type: 'boolean', example: false, description: 'false = rol STAFF (no inicia sesión)' },
                    invitationSent: { type: 'boolean', nullable: true, example: null, description: 'null si no hay invitación (sin acceso)' },
                  },
                },
              },
            },
          },
          400: errorResponse('Datos inválidos, documento con longitud incorrecta o FK inexistente'),
          401: unauthorized,
          403: errorResponse('Rol sin permiso, intento de asignar el rol SUPERADMIN o cuenta sin colegio asignado'),
          404: errorResponse('Turno no encontrado (o de otro colegio)'),
          409: errorResponse('Email o documento ya registrado'),
        },
      },
    },
    '/api/staff/simple': {
      get: {
        tags: ['Staff'],
        summary: 'Listado simple del personal del colegio',
        description:
          'Personal activo del colegio (según el colegio de su usuario), solo id y nombre completo del usuario, ordenado por nombre (sin paginar). ' +
          'APP_ADMIN / DOOR_STAFF reciben el de su colegio (`schoolId` se ignora); SUPERADMIN debe enviar `schoolId`.',
        security: bearer,
        parameters: [query('schoolId', { type: 'string', format: 'uuid' }, 'Obligatorio solo para SUPERADMIN')],
        responses: {
          200: ok('Personal del colegio', {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string', format: 'uuid' },
                name: { type: 'string', example: 'Carlos Mendoza Ríos', description: 'Nombre completo' },
              },
            },
          }),
          400: errorResponse('schoolId faltante o inválido (SUPERADMIN)'),
          401: unauthorized,
          403: errorResponse('Rol sin permiso o cuenta sin colegio asignado'),
        },
      },
    },
    '/api/staff/{id}': {
      get: {
        tags: ['Staff'],
        summary: 'Obtener personal (SUPERADMIN / APP_ADMIN)',
        description: 'Datos del personal y de su usuario, para llenar el formulario de edición.',
        security: bearer,
        parameters: [idParam],
        responses: {
          200: ok('Personal', ref('StaffDetail')),
          401: unauthorized,
          403: forbidden,
          404: errorResponse('Personal no encontrado (inactivo o de otro colegio)'),
        },
      },
      put: {
        tags: ['Staff'],
        summary: 'Actualizar personal (SUPERADMIN / APP_ADMIN)',
        security: bearer,
        parameters: [idParam],
        requestBody: { required: true, content: json('UpdateStaffRequest') },
        responses: {
          200: {
            description: 'Id del personal actualizado; `invitationSent` solo cuando acaba de recibir acceso y se le invitó',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    status: { type: 'boolean', example: true },
                    data: { type: 'string', format: 'uuid' },
                    invitationSent: { type: 'boolean' },
                  },
                },
              },
            },
          },
          400: errorResponse('Datos inválidos, rol con acceso sin correo, documento con longitud incorrecta o intento de cambiar el colegio'),
          401: unauthorized,
          403: errorResponse('Rol sin permiso o intento de asignar el rol SUPERADMIN'),
          404: errorResponse('Personal o turno no encontrado (o de otro colegio)'),
          409: errorResponse('Email o documento ya registrado'),
        },
      },
      delete: {
        tags: ['Staff'],
        summary: 'Eliminar personal (SUPERADMIN / APP_ADMIN)',
        description:
          'Eliminación lógica (sus marcaciones lo referencian): el personal queda inactivo, su usuario se deshabilita y se cierran sus sesiones, ' +
          'y deja de ser tutor de sus aulas. El enrolamiento facial se conserva. No se puede eliminar el de la propia cuenta.',
        security: bearer,
        parameters: [idParam],
        responses: {
          200: okId('Id del personal eliminado'),
          400: errorResponse('Intento de eliminar la propia cuenta'),
          401: unauthorized,
          403: forbidden,
          404: errorResponse('Personal no encontrado (inactivo o de otro colegio)'),
        },
      },
    },

    // ---- Enrollments
    '/api/enrollments': {
      get: {
        tags: ['Enrollments'],
        summary: 'Listar enrolamientos (paginado)',
        description:
          'Del más reciente al más antiguo: nombre de la persona, fecha de enrolado, poses guardadas (plantillas con descriptor) y ' +
          'plantillas aprendidas con el uso. ' +
          'Un SUPERADMIN ve todos los colegios; otro rol solo el suyo (el filtro `schoolId` se ignora).',
        security: bearer,
        parameters: [
          query('name', { type: 'string' }, 'Parte del nombre de la persona (sin distinguir mayúsculas)'),
          query('personType', { type: 'string', enum: ['STAFF', 'GUARDIAN'] }, 'Personal o apoderado'),
          query('schoolId', { type: 'string', format: 'uuid' }, 'Colegio exacto (solo SUPERADMIN)'),
          ...paginationParams,
        ],
        responses: {
          200: okPage('Página de enrolamientos', ref('EnrollmentListItem')),
          400: errorResponse('Filtro o paginación inválidos'),
          401: unauthorized,
          403: errorResponse('Rol sin permiso o cuenta sin colegio asignado'),
        },
      },
      post: {
        tags: ['Enrollments'],
        summary: 'Registrar enrolamiento',
        description:
          'Guarda el enrolamiento y sus 3 plantillas (FRONT, RIGHT, LEFT) en una sola transacción. Cada pose lleva su descriptor ' +
          `(${DESCRIPTOR_LENGTH} números) y la calidad de la captura. Roles: SUPERADMIN, APP_ADMIN y DOOR_STAFF.`,
        security: bearer,
        requestBody: { required: true, content: json('EnrollmentCreateRequest') },
        responses: {
          201: okId('Id del enrolamiento creado'),
          400: errorResponse(
            'Datos inválidos: falta el consentimiento, person/engine inválidos, poses faltantes o repetidas, descriptor que no tiene ' +
              `${DESCRIPTOR_LENGTH} números, calidad fuera de rango o versión de parámetros inexistente`,
          ),
          401: unauthorized,
          403: errorResponse('Rol sin permiso o cuenta sin colegio asignado'),
          404: errorResponse('Personal o apoderado no encontrado (o de otro colegio)'),
          409: errorResponse('La persona ya tiene un enrolamiento registrado'),
        },
      },
    },
    '/api/enrollments/{id}': {
      get: {
        tags: ['Enrollments'],
        summary: 'Obtener enrolamiento',
        description: 'Incluye el motor, la versión de parámetros y la calidad de cada pose. Los descriptores nunca se devuelven.',
        security: bearer,
        parameters: [idParam],
        responses: {
          200: ok('Enrolamiento', ref('EnrollmentDetail')),
          401: unauthorized,
          403: forbidden,
          404: errorResponse('Enrolamiento no encontrado (o de otro colegio)'),
        },
      },
      put: {
        tags: ['Enrollments'],
        summary: 'Reenrolar (SUPERADMIN / APP_ADMIN)',
        description:
          'Mismo body que POST. Reemplaza las 3 plantillas, el motor, la versión de parámetros y el consentimiento en una sola ' +
          'transacción, y reinicia las plantillas aprendidas.',
        security: bearer,
        parameters: [idParam],
        requestBody: { required: true, content: json('EnrollmentUpdateRequest') },
        responses: {
          200: okId('Id del enrolamiento actualizado'),
          400: errorResponse(
            'Datos inválidos: falta el consentimiento, engine o parametersVersion, poses faltantes o repetidas, descriptor que no ' +
              `tiene ${DESCRIPTOR_LENGTH} números, calidad fuera de rango, o person distinta a la del enrolamiento`,
          ),
          401: unauthorized,
          403: forbidden,
          404: errorResponse('Enrolamiento no encontrado (o de otro colegio)'),
        },
      },
      delete: {
        tags: ['Enrollments'],
        summary: 'Eliminar enrolamiento (SUPERADMIN / APP_ADMIN)',
        description:
          'Eliminación definitiva, en una sola transacción: se borran el enrolamiento y sus datos asociados (las plantillas con ' +
          'los descriptores de cada pose y las aprendidas).',
        security: bearer,
        parameters: [idParam],
        responses: {
          200: okId('Id del enrolamiento eliminado'),
          401: unauthorized,
          403: forbidden,
          404: errorResponse('Enrolamiento no encontrado (o de otro colegio)'),
        },
      },
    },

    // ---- Attendance
    '/api/attendance': {
      get: {
        tags: ['Attendance'],
        summary: 'Listar asistencia del personal (paginado)',
        description:
          'De la más reciente a la más antigua: personal, turno, entrada, salida, tardanza, horas extra, estado y observación. ' +
          'Un SUPERADMIN ve todos los colegios; otro rol solo el suyo (el filtro `schoolId` se ignora).',
        security: bearer,
        parameters: [
          query('staffName', { type: 'string' }, 'Parte del nombre del personal (sin distinguir mayúsculas)'),
          query('staffId', { type: 'string', format: 'uuid' }, 'Personal exacto'),
          query('shiftId', { type: 'string', format: 'uuid' }, 'Turno exacto'),
          query('shift', { type: 'string' }, 'Parte del nombre del turno'),
          query('dateFrom', { type: 'string', format: 'date' }, 'Desde (yyyy-mm-dd, Lima, inclusive)'),
          query('dateTo', { type: 'string', format: 'date' }, 'Hasta (yyyy-mm-dd, Lima, inclusive)'),
          query('status', { type: 'string', enum: ['ON_TIME', 'LATE', 'IN_PROGRESS', 'INCOMPLETE'] }, 'Estado de la asistencia'),
          query('late', { type: 'boolean' }, 'Solo con tardanza (true) o sin tardanza (false)'),
          query('schoolId', { type: 'string', format: 'uuid' }, 'Colegio exacto (solo SUPERADMIN)'),
          ...paginationParams,
        ],
        responses: {
          200: okPage('Página de asistencias', ref('AttendanceListItem')),
          400: errorResponse('Filtro o paginación inválidos'),
          401: unauthorized,
          403: errorResponse('Rol sin permiso o cuenta sin colegio asignado'),
        },
      },
      post: {
        tags: ['Attendance'],
        summary: 'Registrar asistencia del personal (manual)',
        description: 'Se guarda con source MANUAL. Si se envía template o source STATION responde 400: usar /api/attendance/station.',
        security: bearer,
        requestBody: { required: true, content: json('AttendanceRequest') },
        responses: {
          201: ok('Asistencia registrada', ref('AttendanceCreated')),
          400: errorResponse('Datos inválidos, o turno / estación de otro colegio'),
          401: unauthorized,
          403: errorResponse('Rol sin permiso o cuenta sin colegio asignado'),
          404: errorResponse('Personal no encontrado (o de otro colegio)'),
          409: errorResponse('El personal ya tiene una asistencia abierta o que se cruza con ese horario'),
        },
      },
    },
    '/api/attendance/station': {
      post: {
        tags: ['Attendance'],
        summary: 'Registrar asistencia del personal desde una estación (reconocimiento facial)',
        description:
          'Se guarda con source STATION, junto con la plantilla facial si cumple los límites de aprendizaje. Si no los cumple, la ' +
          'asistencia se registra igual y templateSkipReason indica el motivo.',
        security: bearer,
        requestBody: { required: true, content: json('StationAttendanceRequest') },
        responses: {
          201: ok('Asistencia registrada', ref('StationAttendanceCreated')),
          400: errorResponse('Datos o plantilla inválidos, o turno / estación de otro colegio'),
          401: unauthorized,
          403: errorResponse('Rol sin permiso o cuenta sin colegio asignado'),
          404: errorResponse('Personal no encontrado (o de otro colegio)'),
          409: errorResponse('El personal ya tiene una asistencia abierta o que se cruza con ese horario'),
        },
      },
    },

    // ---- Students
    '/api/students/bulk': {
      post: {
        tags: ['Students'],
        summary: 'Importar alumnos desde plantilla-alumnos.xlsx (SUPERADMIN / APP_ADMIN)',
        description:
          'El front lee el archivo y envía cada fila con sus columnas mapeadas y los valores tal como están en la hoja. ' +
          'Todos o ninguno: se validan todas las filas (también documentos repetidos en el archivo o ya registrados en el colegio, ' +
          'y la capacidad de las aulas) y, si alguna falla, responde 400 con `errors: [{ row, message }]` sin crear ninguno. ' +
          'Con `dryRun` solo valida (200). APP_ADMIN importa siempre en su colegio. También acepta el arreglo de filas directamente.',
        security: bearer,
        parameters: [query('dryRun', { type: 'boolean' }, 'Solo validar (también en el body)')],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: ref('StudentBulkRequest'),
              example: {
                rows: [
                  { row: 2, firstName: 'Lucía', lastName: 'Ramírez Torres', classroom: '1 B PRIMARIA', birthDate: '15/04/2018', address: 'Av. Los Olivos, San Martín de Porres', documentType: 'DNI', document: '71234567', canLeaveAlone: 'No' },
                  { row: 3, firstName: 'Mateo', lastName: 'Quispe Soto', classroom: '1 secundaria', birthDate: '02/09/2017', address: 'Jr. Las Flores, Los Olivos', canLeaveAlone: 'No' },
                ],
              },
            },
          },
        },
        responses: {
          200: ok('Validación (dryRun)', { type: 'object', properties: { dryRun: { type: 'boolean', example: true }, valid: { type: 'integer' }, created: { type: 'integer', example: 0 }, ids: { type: 'array', items: { type: 'string' } } } }),
          201: ok('Alumnos creados', { type: 'object', properties: { dryRun: { type: 'boolean', example: false }, valid: { type: 'integer' }, created: { type: 'integer' }, ids: { type: 'array', items: { type: 'string', format: 'uuid' } } } }),
          400: { description: 'Filas con errores; no se crea ninguno', content: json('BulkImportError') },
          401: unauthorized,
          403: forbidden,
        },
      },
    },
    '/api/students': {
      get: {
        tags: ['Students'],
        summary: 'Listar estudiantes (paginado)',
        description:
          'Solo estudiantes activos, ordenados por apellidos y nombres. Un SUPERADMIN ve todos los colegios; ' +
          'otro rol solo el suyo (el filtro `schoolId` se ignora).',
        security: bearer,
        parameters: [
          query('name', { type: 'string' }, 'Parte de los nombres, apellidos o nombre completo (sin distinguir mayúsculas)'),
          query('level', { type: 'string', enum: ['PRESCHOOL', 'PRIMARY', 'SECONDARY', 'INICIAL', 'PRIMARIA', 'SECUNDARIA'] }, 'Nivel'),
          query('classroomId', { type: 'string', format: 'uuid' }, 'Aula exacta'),
          query('schoolId', { type: 'string', format: 'uuid' }, 'Colegio exacto (solo SUPERADMIN)'),
          ...paginationParams,
        ],
        responses: {
          200: okPage('Página de estudiantes', ref('StudentListItem')),
          400: errorResponse('Filtro o paginación inválidos'),
          401: unauthorized,
          403: errorResponse('Rol sin permiso o cuenta sin colegio asignado'),
        },
      },
      post: {
        tags: ['Students'],
        summary: 'Registrar estudiante',
        description: 'El código de carné (`badgeCode`) se genera automáticamente.',
        security: bearer,
        requestBody: { required: true, content: json('StudentRequest') },
        responses: {
          201: okId('Id del estudiante creado'),
          400: errorResponse('Datos inválidos, documento con longitud incorrecta, aula inexistente / de otro colegio / inhabilitada o FK inexistente'),
          401: unauthorized,
          403: errorResponse('Rol sin permiso o cuenta sin colegio asignado'),
          409: errorResponse('Documento ya registrado en el colegio o aula sin capacidad'),
        },
      },
    },
    '/api/students/export': {
      get: {
        tags: ['Students'],
        summary: 'Exportar estudiantes (Excel)',
        description:
          'Todos los estudiantes que cumplen los filtros, sin paginar, como filas planas listas para una hoja de Excel. ' +
          'Mismas reglas que el listado. Columnas: Apellidos, Nombres, Tipo de documento, Documento, Nivel, Aula, Grado, Sección, Fecha de nacimiento, ' +
          'Edad, Dirección, ' +
          'Puede salir solo, Código de carné, Colegio, Fecha de registro.',
        security: bearer,
        parameters: [
          query('name', { type: 'string' }, 'Parte de los nombres, apellidos o nombre completo'),
          query('level', { type: 'string', enum: ['PRESCHOOL', 'PRIMARY', 'SECONDARY', 'INICIAL', 'PRIMARIA', 'SECUNDARIA'] }, 'Nivel'),
          query('classroomId', { type: 'string', format: 'uuid' }, 'Aula exacta'),
          query('schoolId', { type: 'string', format: 'uuid' }, 'Colegio exacto (solo SUPERADMIN)'),
        ],
        responses: {
          200: ok('Filas ordenadas por apellidos y nombres', { type: 'array', items: ref('ExportRow') }),
          400: errorResponse('Filtro inválido'),
          401: unauthorized,
          403: errorResponse('Rol sin permiso o cuenta sin colegio asignado'),
        },
      },
    },
    '/api/students/{id}': {
      get: {
        tags: ['Students'],
        summary: 'Obtener estudiante',
        security: bearer,
        parameters: [idParam],
        responses: {
          200: ok('Estudiante', ref('StudentDetail')),
          401: unauthorized,
          403: forbidden,
          404: errorResponse('Estudiante no encontrado (o de otro colegio)'),
        },
      },
      put: {
        tags: ['Students'],
        summary: 'Actualizar estudiante',
        security: bearer,
        parameters: [idParam],
        requestBody: { required: true, content: json('StudentRequest') },
        responses: {
          200: okId('Id del estudiante actualizado'),
          400: errorResponse('Datos inválidos, documento con longitud incorrecta, aula inexistente / de otro colegio / inhabilitada o FK inexistente'),
          401: unauthorized,
          403: forbidden,
          404: errorResponse('Estudiante no encontrado (o de otro colegio)'),
          409: errorResponse('Documento ya registrado en el colegio o aula sin capacidad'),
        },
      },
      delete: {
        tags: ['Students'],
        summary: 'Eliminar estudiante (soft delete)',
        description: 'Lo marca como inactivo: deja de aparecer en el listado y la exportación; su historial se conserva.',
        security: bearer,
        parameters: [idParam],
        responses: {
          200: okId('Id del estudiante eliminado'),
          401: unauthorized,
          403: forbidden,
          404: errorResponse('Estudiante no encontrado (o de otro colegio)'),
        },
      },
    },
    '/api/students/{id}/guardians': {
      get: {
        tags: ['Student Guardians'],
        summary: 'Listar tutores y adultos autorizados del estudiante',
        description: 'Primero los tutores y luego los adultos autorizados, cada grupo por nombre. Incluye los vencidos (expired = true); no los eliminados.',
        security: bearer,
        parameters: [idParam],
        responses: {
          200: ok('Tutores y adultos autorizados', { type: 'array', items: ref('StudentGuardianItem') }),
          401: unauthorized,
          403: forbidden,
          404: errorResponse('Estudiante no encontrado (o de otro colegio)'),
        },
      },
      post: {
        tags: ['Student Guardians'],
        summary: 'Agregar tutor o adulto autorizado',
        description:
          'Si el colegio ya tiene una persona con ese documento se reutiliza (se actualizan nombre, correo, teléfono y permisos de foto). ' +
          'Si la persona tenía una autorización revocada para este alumno, se restaura con los datos enviados. ' +
          'Si aún no tiene cuenta, se le envía por correo un código de invitación al portal de padres (vigencia 3 días); ' +
          'si el correo falla la persona se registra igual (`invitationSent = false`).',
        security: bearer,
        parameters: [idParam],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: ref('StudentGuardianRequest'),
              examples: {
                tutor: {
                  summary: 'Tutor (recoge y recibe avisos)',
                  value: { type: 'TUTOR', name: 'María Torres Díaz', documentTypeId: '00000000-0000-0000-0000-000000000000', document: '45678912', email: 'maria.torres@correo.com', relationship: 'Madre' },
                },
                authorized: {
                  summary: 'Adulto autorizado temporal (solo recoge)',
                  value: { type: 'AUTHORIZED', name: 'Jorge Ramírez Soto', documentTypeId: '00000000-0000-0000-0000-000000000000', document: '41234567', email: 'jorge.ramirez@correo.com', phone: '+51987654321', relationship: 'Tío', validUntil: '2026-12-31' },
                },
              },
            },
          },
        },
        responses: {
          201: ok('Persona registrada', ref('GuardianSaveResult')),
          400: errorResponse('Datos inválidos, tipo de documento inexistente o documento con longitud incorrecta'),
          401: unauthorized,
          403: forbidden,
          404: errorResponse('Estudiante no encontrado (o de otro colegio)'),
          409: errorResponse('La persona ya está registrada para el estudiante, el documento existe en el colegio con otro tipo, o el correo ya es de otra cuenta'),
        },
      },
    },
    '/api/students/{id}/guardians/{guardianId}': {
      put: {
        tags: ['Student Guardians'],
        summary: 'Actualizar tutor o adulto autorizado',
        description: 'Solo se cambian los campos enviados. Ejemplo: pasar a un adulto autorizado a tutor con `{ "type": "TUTOR", "receivesNotifications": true }`.',
        security: bearer,
        parameters: [idParam, { name: 'guardianId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: ref('StudentGuardianRequest'),
              example: { type: 'TUTOR', receivesNotifications: true, phone: '+51912345678' },
            },
          },
        },
        responses: {
          200: ok('Persona actualizada', ref('GuardianSaveResult')),
          400: errorResponse('Datos inválidos, tipo de documento inexistente o documento con longitud incorrecta'),
          401: unauthorized,
          403: forbidden,
          404: errorResponse('Estudiante o persona no encontrada'),
          409: errorResponse('El documento ya está registrado para otra persona del colegio, o el correo ya es de otra cuenta'),
        },
      },
      delete: {
        tags: ['Student Guardians'],
        summary: 'Quitar tutor o adulto autorizado',
        description: 'Revoca su autorización para este estudiante: ya no puede recogerlo ni recibe sus avisos. La persona, su enrolamiento facial y el historial se conservan.',
        security: bearer,
        parameters: [idParam, { name: 'guardianId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        responses: {
          200: okId('Id de la persona (guardianId)'),
          401: unauthorized,
          403: forbidden,
          404: errorResponse('Estudiante o persona no encontrada'),
        },
      },
    },

    // ---- Guardians (admin)
    '/api/guardians/search': {
      get: {
        tags: ['Guardians'],
        summary: 'Buscar padres de familia por número de documento (SUPERADMIN / APP_ADMIN)',
        description:
          'Tutores y adultos autorizados cuyo documento **empieza** con el texto enviado (mínimo 3 caracteres; se ignoran espacios). ' +
          'APP_ADMIN busca en su colegio; SUPERADMIN en el `schoolId` enviado o en todos. Máximo 20, ordenados por documento. ' +
          '`name` es el nombre completo (nombres y apellidos están en una sola columna).',
        security: bearer,
        parameters: [
          { name: 'document', in: 'query', required: true, schema: { type: 'string', minLength: 3, maxLength: 12 }, example: '4567' },
          query('schoolId', { type: 'string', format: 'uuid' }, 'Solo SUPERADMIN'),
        ],
        responses: {
          200: ok('Coincidencias', {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string', format: 'uuid' },
                name: { type: 'string', example: 'María Torres Díaz' },
                document: { type: 'string', example: '45678912' },
                documentTypeId: { type: 'string', format: 'uuid' },
                documentType: nullableString({ example: 'DNI' }),
                email: nullableString({ format: 'email', example: 'maria.torres@correo.com' }),
                phone: nullableString({ example: '987654321' }),
              },
            },
          }),
          400: errorResponse('document con menos de 3 o más de 12 caracteres, o schoolId inválido'),
          401: unauthorized,
          403: forbidden,
        },
      },
    },
    '/api/guardians/{id}': {
      put: {
        tags: ['Guardians'],
        summary: 'Actualizar los datos de un tutor (la persona)',
        description:
          'Solo se cambian los campos enviados. Cambian para todos los alumnos de la persona y, si ya tiene cuenta, para su usuario. ' +
          'Si la persona aún no tiene cuenta y cambia su correo, se le envía un código de invitación nuevo.',
        security: bearer,
        parameters: [idParam],
        requestBody: { required: true, content: { 'application/json': { schema: ref('GuardianUpdateRequest'), example: { email: 'maria.torres@nuevo.com', phone: null } } } },
        responses: {
          200: ok('Tutor actualizado', ref('GuardianSaveResult')),
          400: errorResponse('Datos inválidos, tipo de documento inexistente o documento con longitud incorrecta'),
          401: unauthorized,
          403: forbidden,
          404: errorResponse('Tutor no encontrado (o de otro colegio)'),
          409: errorResponse('El documento ya está registrado para otra persona del colegio, o el correo ya es de otra cuenta'),
        },
      },
    },
    '/api/guardians/{id}/invitation': {
      post: {
        tags: ['Guardians'],
        summary: 'Reenviar el código de invitación',
        description: 'Envía un código nuevo (vigencia 3 días) al correo del tutor; el anterior deja de funcionar. Solo para tutores sin cuenta.',
        security: bearer,
        parameters: [idParam],
        responses: {
          200: ok('Código enviado', { type: 'object', properties: { expiresAt: { type: 'string', format: 'date-time' } } }),
          400: errorResponse('El tutor no tiene correo'),
          401: unauthorized,
          403: forbidden,
          404: errorResponse('Tutor no encontrado (o de otro colegio)'),
          409: errorResponse('El tutor ya creó su cuenta'),
          502: errorResponse('No se pudo enviar el correo'),
        },
      },
    },

    // ---- Guardian Portal (parents' web)
    '/api/guardian-portal/invitation/validate': {
      post: {
        tags: ['Guardian Portal'],
        summary: 'Validar documento y código de invitación (público)',
        description:
          'Devuelve a quién corresponde la invitación para mostrarlo antes de pedir la contraseña. ' +
          'Tras 5 intentos fallidos para un documento, su código se anula y el colegio debe reenviarlo.',
        requestBody: { required: true, content: json('GuardianInvitationRequest') },
        responses: {
          200: ok('Invitación vigente', ref('GuardianInvitationInfo')),
          400: errorResponse('Faltan datos, o documento / código incorrecto'),
          410: errorResponse('Código expirado, o la persona ya no está vinculada a ningún alumno'),
        },
      },
    },
    '/api/guardian-portal/account': {
      post: {
        tags: ['Guardian Portal'],
        summary: 'Crear la cuenta del tutor (público)',
        description:
          'Valida documento + código y crea el usuario (rol GUARDIAN, activo) con los datos del tutor: nombre, correo, teléfono, documento y colegio, ' +
          'más la contraseña enviada. El código queda usado. Luego el tutor inicia sesión con POST /api/guardian-portal/login.',
        requestBody: { required: true, content: json('GuardianAccountRequest') },
        responses: {
          201: ok('Cuenta creada', { type: 'object', properties: { email: { type: 'string', format: 'email' } } }),
          400: errorResponse('Contraseña corta o no coincide, faltan datos, o documento / código incorrecto'),
          409: errorResponse('Ya existe una cuenta con ese correo o documento'),
          410: errorResponse('Código expirado o ya utilizado'),
        },
      },
    },
    '/api/guardian-portal/login': {
      post: {
        tags: ['Guardian Portal'],
        summary: 'Iniciar sesión en el portal de padres',
        description:
          'Solo usuarios GUARDIAN. Los usuarios del panel reciben 403 (y los tutores reciben 403 en /api/auth/login). ' +
          'La sesión dura 30 días y se renueva con el uso: las rutas del portal vuelven a enviar la cookie con el nuevo vencimiento, como máximo una vez por minuto.',
        requestBody: { required: true, content: json('LoginRequest') },
        responses: {
          200: {
            ...ok('Sesión creada; el token va en la cookie httpOnly `guardian_session`', ref('LoginResponse')),
            headers: { 'Set-Cookie': { schema: { type: 'string', example: 'guardian_session=abc123; Path=/; HttpOnly; Secure; SameSite=None' } } },
          },
          400: errorResponse('Faltan email o password'),
          401: errorResponse('Credenciales inválidas'),
          403: errorResponse('Cuenta no activa o que no es de tutor'),
          423: errorResponse('Cuenta bloqueada temporalmente'),
        },
      },
    },
    '/api/guardian-portal/logout': {
      post: {
        tags: ['Guardian Portal'],
        summary: 'Cerrar la sesión del portal de padres',
        security: guardianBearer,
        responses: { 200: ok('Sesión cerrada; la cookie `guardian_session` se elimina', { type: 'string' }) },
      },
    },
    '/api/guardian-portal/me': {
      get: {
        tags: ['Guardian Portal'],
        summary: 'Perfil del tutor autenticado',
        security: guardianBearer,
        responses: {
          200: ok('Perfil', ref('GuardianProfile')),
          401: unauthorized,
          404: errorResponse('La cuenta no está vinculada a un tutor'),
        },
      },
      put: {
        tags: ['Guardian Portal'],
        summary: 'Actualizar el perfil del tutor autenticado',
        description:
          'Cambia solo los campos enviados: name, email (también su login), phone, receivesPhotos y las dos autorizaciones: ' +
          '`biometricConsent` (registro y uso de su rostro, necesaria para registrarlo; retirarla elimina su enrolamiento facial) e ' +
          '`imageUseAuthorized` (su foto en los avisos de salida que reciben los otros tutores, opcional). ' +
          'Se ignoran otros campos (el documento solo lo cambia el colegio).',
        security: guardianBearer,
        requestBody: { required: true, content: { 'application/json': { schema: ref('GuardianProfileRequest'), example: { biometricConsent: true, imageUseAuthorized: false } } } },
        responses: {
          200: ok('Perfil actualizado', ref('GuardianProfile')),
          400: errorResponse('Datos inválidos'),
          401: unauthorized,
          404: errorResponse('La cuenta no está vinculada a un tutor'),
          409: errorResponse('El correo ya está registrado en otra cuenta'),
        },
      },
    },
    '/api/guardian-portal/face-parameters': {
      get: {
        tags: ['Guardian Portal'],
        summary: 'Parámetros de reconocimiento facial (última versión)',
        description: 'Para calcular los descriptores al registrar un rostro desde la app. Mismos datos que GET /api/face-parameters (que también acepta esta sesión).',
        security: guardianBearer,
        responses: { 200: ok('Última versión', ref('FaceParameters')), 401: unauthorized, 404: errorResponse('No hay parámetros registrados') },
      },
    },
    '/api/guardian-portal/face-parameters/{version}': {
      get: {
        tags: ['Guardian Portal'],
        summary: 'Parámetros de reconocimiento facial de una versión',
        security: guardianBearer,
        parameters: [versionParam],
        responses: { 200: ok('Versión', ref('FaceParameters')), 400: errorResponse('Versión inválida'), 401: unauthorized, 404: errorResponse('Versión no encontrada') },
      },
    },
    '/api/guardian-portal/me/enrollment': {
      put: {
        tags: ['Guardian Portal'],
        summary: 'Guardar mi rostro (enrolamiento facial)',
        description:
          'Crea el enrolamiento del tutor autenticado o lo reemplaza. Requiere su consentimiento biométrico: ya dado (biometricConsent en PUT /me) ' +
          'o enviado aquí (consent = true), que también lo registra.',
        security: guardianBearer,
        requestBody: { required: true, content: json('PortalEnrollmentRequest') },
        responses: {
          200: ok('Enrolamiento reemplazado', ref('PortalEnrollmentResult')),
          201: ok('Enrolamiento creado', ref('PortalEnrollmentResult')),
          400: errorResponse('Falta el consentimiento, o captura inválida (engine, parametersVersion, poses)'),
          401: unauthorized,
          404: errorResponse('La cuenta no está vinculada a un tutor'),
        },
      },
    },
    '/api/guardian-portal/students': {
      get: {
        tags: ['Guardian Portal'],
        summary: 'Mis alumnos',
        description: 'Alumnos activos a los que el tutor autenticado está vinculado (vínculos no revocados ni vencidos).',
        security: guardianBearer,
        responses: {
          200: ok('Alumnos', { type: 'array', items: ref('GuardianStudentItem') }),
          401: unauthorized,
          404: errorResponse('La cuenta no está vinculada a un tutor'),
        },
      },
    },
    '/api/guardian-portal/students/{studentId}/guardians': {
      get: {
        tags: ['Guardian Portal'],
        summary: 'Tutores y adultos autorizados de mi alumno',
        description: 'Solo si el usuario es tutor (TUTOR) del alumno. Misma respuesta que GET /api/students/{id}/guardians.',
        security: guardianBearer,
        parameters: [{ name: 'studentId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        responses: {
          200: ok('Tutores y adultos autorizados', { type: 'array', items: ref('StudentGuardianItem') }),
          401: unauthorized,
          404: errorResponse('Alumno no encontrado o el usuario no es su tutor'),
        },
      },
      post: {
        tags: ['Guardian Portal'],
        summary: 'Agregar una persona que puede recoger a mi alumno',
        description: 'Solo si el usuario es tutor (TUTOR) del alumno. La persona queda como adulto autorizado (AUTHORIZED).',
        security: guardianBearer,
        parameters: [{ name: 'studentId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: ref('AuthorizedPersonRequest'),
              example: { name: 'Jorge Ramírez Soto', documentTypeId: '00000000-0000-0000-0000-000000000000', document: '41234567', email: 'jorge.ramirez@correo.com', relationship: 'Tío' },
            },
          },
        },
        responses: {
          201: ok('Persona agregada', ref('GuardianSaveResult')),
          400: errorResponse('Datos inválidos, tipo de documento inexistente o documento con longitud incorrecta'),
          401: unauthorized,
          404: errorResponse('Alumno no encontrado o el usuario no es su tutor'),
          409: errorResponse('La persona ya está registrada para el alumno, o el documento existe en el colegio con otro tipo'),
        },
      },
    },
    '/api/guardian-portal/students/{studentId}/guardians/{guardianId}': {
      delete: {
        tags: ['Guardian Portal'],
        summary: 'Quitar a un adulto autorizado de mi alumno',
        description: 'Solo si el usuario es tutor (TUTOR) del alumno. Solo se pueden quitar adultos autorizados; a los tutores los quita el colegio.',
        security: guardianBearer,
        parameters: [
          { name: 'studentId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
          { name: 'guardianId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
        ],
        responses: {
          200: okId('Id de la persona (guardianId)'),
          401: unauthorized,
          403: errorResponse('La persona es un tutor'),
          404: errorResponse('Alumno no encontrado, el usuario no es su tutor, o la persona no está vinculada al alumno'),
        },
      },
    },
    '/api/guardian-portal/students/{studentId}/guardians/{guardianId}/enrollment': {
      put: {
        tags: ['Guardian Portal'],
        summary: 'Guardar el rostro de un adulto autorizado de mi alumno',
        description:
          'Solo si el usuario es tutor del alumno, y para adultos autorizados (AUTHORIZED) que no tienen cuenta propia (los que tienen cuenta ' +
          'registran su rostro ellos mismos). El body debe traer el consentimiento de esa persona. Crea el enrolamiento o lo reemplaza.',
        security: guardianBearer,
        parameters: [{ name: 'studentId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }, { name: 'guardianId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        requestBody: { required: true, content: json('PortalEnrollmentRequest') },
        responses: {
          200: ok('Enrolamiento reemplazado', ref('PortalEnrollmentResult')),
          201: ok('Enrolamiento creado', ref('PortalEnrollmentResult')),
          400: errorResponse('Falta el consentimiento, o captura inválida (engine, parametersVersion, poses)'),
          401: unauthorized,
          403: errorResponse('La persona es un tutor o tiene su propia cuenta'),
          404: errorResponse('Alumno no encontrado, el usuario no es su tutor, o la persona no está vinculada al alumno'),
        },
      },
    },
    '/api/guardian-portal/students/{studentId}/status': {
      get: {
        tags: ['Guardian Portal'],
        summary: 'Estado del alumno hoy',
        description:
          'Para cualquier tutor o adulto autorizado vigente del alumno. Hora de entrada y de salida del horario de hoy, hora de llegada, ' +
          'quiénes pueden recogerlo y su estado: En colegio, Por recoger o Recogido (con quién lo recogió, parentesco, hora y foto).',
        security: guardianBearer,
        parameters: [{ name: 'studentId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        responses: {
          200: ok('Estado', ref('StudentStatus')),
          401: unauthorized,
          404: errorResponse('Alumno no encontrado o sin vínculo vigente'),
        },
      },
    },
    '/api/guardian-portal/students/{studentId}/status/detail': {
      get: {
        tags: ['Guardian Portal'],
        summary: 'Detalle del recojo de hoy',
        description: 'Datos del alumno, quién lo recogió y su parentesco, cómo se validó (estación, código o manual), la estación y el colegio.',
        security: guardianBearer,
        parameters: [{ name: 'studentId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        responses: {
          200: ok('Detalle', ref('StudentStatusDetail')),
          401: unauthorized,
          404: errorResponse('Alumno no encontrado, sin vínculo vigente, o aún no recogido hoy'),
        },
      },
    },
    '/api/guardian-portal/students/{studentId}/pickups/{pickupId}/rectify': {
      post: {
        tags: ['Guardian Portal'],
        summary: 'Rectificar un recojo (confirmar o reportar a quien recogió)',
        description:
          'Solo tutores del alumno. authorized = false crea una alerta GUARDIAN_DISPUTED para el colegio con el recojo y su foto ' +
          '(GET /api/alerts), si el colegio lo permite (disputeButtonEnabled). La respuesta se devuelve en `recognition` de /status, /status/detail ' +
          'e /history, y queda también en el aviso de salida del tutor. ' +
          'authorized = true se acepta aunque haya un reporte abierto, de este u otro tutor: la alerta sigue abierta y muestra la corrección (`corrections`).',
        security: guardianBearer,
        parameters: [{ name: 'studentId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }, { name: 'pickupId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        requestBody: { required: true, content: json('PickupRectifyRequest') },
        responses: {
          200: ok('Rectificación registrada', ref('PickupRectifyResult')),
          400: errorResponse('Falta authorized o nota demasiado larga'),
          401: unauthorized,
          403: errorResponse('El colegio no permite reportar recojos'),
          404: errorResponse('Alumno o recojo no encontrado, o el usuario no es su tutor'),
          409: errorResponse('Con authorized = false: el recojo ya fue reportado y la alerta sigue pendiente'),
        },
      },
    },
    '/api/guardian-portal/students/{studentId}/pickup-codes': {
      get: {
        tags: ['Guardian Portal'],
        summary: 'Listar los códigos de recojo del alumno',
        description: 'Códigos de los últimos 30 días, del más reciente al más antiguo. El código en sí no se devuelve (solo se guarda su hash).',
        security: guardianBearer,
        parameters: [
          { name: 'studentId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
          query('status', { type: 'string', enum: ['VALID', 'USED', 'EXPIRED', 'REVOKED'] }, 'Solo los de un estado'),
        ],
        responses: {
          200: ok('Códigos', { type: 'array', items: ref('PickupCodeItem') }),
          400: errorResponse('status inválido'),
          401: unauthorized,
          404: errorResponse('Alumno no encontrado o sin vínculo vigente'),
        },
      },
      post: {
        tags: ['Guardian Portal'],
        summary: 'Generar un código de recojo temporal',
        description:
          'Cuando ninguna de las personas autorizadas puede recoger al alumno: código para una persona concreta (nombre y documento), ' +
          'de un solo uso (se desactiva al registrar el recojo). Sigue la configuración del colegio: codeValidity (vigencia), codeEnabled, ' +
          'codeIssuer (PRIMARY_GUARDIANS = solo tutores) y codesPerStudentPerDay.',
        security: guardianBearer,
        parameters: [{ name: 'studentId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        requestBody: { required: true, content: json('PickupCodeRequest') },
        responses: {
          201: ok('Código generado', ref('PickupCodeCreated')),
          400: errorResponse('Datos inválidos, tipo de documento inexistente o documento con longitud incorrecta'),
          401: unauthorized,
          403: errorResponse('El colegio no usa códigos o solo los tutores pueden generarlos'),
          404: errorResponse('Alumno no encontrado o sin vínculo vigente'),
          409: errorResponse('Se alcanzó el máximo de códigos de hoy para el alumno'),
          422: errorResponse('Con codeValidity UNTIL_18H, ya pasaron las 18:00: no se pueden crear códigos hasta mañana'),
        },
      },
    },
    '/api/guardian-portal/students/{studentId}/pickup-codes/{codeId}': {
      delete: {
        tags: ['Guardian Portal'],
        summary: 'Anular un código de recojo',
        description: 'Solo códigos vigentes. Los tutores pueden anular cualquiera del alumno; los demás, solo los que generaron. Deja de servir en la puerta (REVOKED).',
        security: guardianBearer,
        parameters: [{ name: 'studentId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }, { name: 'codeId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        responses: {
          200: ok('Código anulado', ref('PickupCodeItem')),
          401: unauthorized,
          403: errorResponse('Solo puede anular los códigos que generó'),
          404: errorResponse('Alumno o código no encontrado'),
          409: errorResponse('El código ya se usó, venció o fue anulado'),
        },
      },
    },
    '/api/guardian-portal/students/{studentId}/history': {
      get: {
        tags: ['Guardian Portal'],
        summary: 'Historial de recojos del alumno',
        description: 'Recojos (no incluye los DENIED: ver unauthorized-attempts), del más reciente al más antiguo, con la respuesta del tutor a "¿lo reconoces?".',
        security: guardianBearer,
        parameters: [
          { name: 'studentId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
          query('dateFrom', { type: 'string', format: 'date' }, 'Desde (yyyy-mm-dd, Lima, incluido)'),
          query('dateTo', { type: 'string', format: 'date' }, 'Hasta (yyyy-mm-dd, Lima, incluido)'),
          ...paginationParams,
        ],
        responses: {
          200: okItems('Página de recojos', ref('PickupHistoryItem')),
          400: errorResponse('Filtros inválidos'),
          401: unauthorized,
          404: errorResponse('Alumno no encontrado o sin vínculo vigente'),
        },
      },
    },
    '/api/guardian-portal/students/{studentId}/history/days': {
      get: {
        tags: ['Guardian Portal'],
        summary: 'Historial del alumno por día: entrada y recojos',
        description:
          'Un elemento por día (Lima) con entrada o recojo registrado, del más reciente al más antiguo y paginado por días. Sin fechas, los últimos 30 días. ' +
          '`arrival` es la primera entrada del día (null si no se registró) y `pickups` los recojos (sin DENIED; vacío si no hubo).',
        security: guardianBearer,
        parameters: [
          { name: 'studentId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
          query('dateFrom', { type: 'string', format: 'date' }, 'Desde (yyyy-mm-dd, Lima, incluido)'),
          query('dateTo', { type: 'string', format: 'date' }, 'Hasta (yyyy-mm-dd, Lima, incluido)'),
          ...paginationParams,
        ],
        responses: {
          200: okItems('Página de días', ref('HistoryDay')),
          400: errorResponse('Filtros inválidos'),
          401: unauthorized,
          404: errorResponse('Alumno no encontrado o sin vínculo vigente'),
        },
      },
    },
    '/api/guardian-portal/students/{studentId}/reminders/on-my-way': {
      post: {
        tags: ['Guardian Portal'],
        summary: 'Responder "Ya voy en camino" al recordatorio de hoy',
        description:
          'Sin cuerpo. Guarda quién respondió y a qué hora, y pausa 30 minutos los recordatorios de ese alumno para todos sus tutores. ' +
          'Se puede repetir: cada respuesta empieza otra pausa.',
        security: guardianBearer,
        parameters: [{ name: 'studentId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        responses: {
          200: ok('Respuesta guardada', ref('OnMyWayAnswer')),
          401: unauthorized,
          404: errorResponse('Alumno no encontrado o sin vínculo vigente'),
          409: errorResponse('El usuario no recibió recordatorios hoy, o el alumno ya fue recogido'),
        },
      },
    },
    '/api/guardian-portal/students/{studentId}/unauthorized-attempts': {
      get: {
        tags: ['Guardian Portal'],
        summary: 'Intentos de recojo no autorizados (solo tutores)',
        description: 'Recojos que el colegio rechazó (status DENIED), del más reciente al más antiguo.',
        security: guardianBearer,
        parameters: [
          { name: 'studentId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
          query('dateFrom', { type: 'string', format: 'date' }, 'Desde (yyyy-mm-dd)'),
          query('dateTo', { type: 'string', format: 'date' }, 'Hasta (yyyy-mm-dd)'),
          ...paginationParams,
        ],
        responses: {
          200: okItems('Página de intentos', ref('UnauthorizedAttemptItem')),
          400: errorResponse('Filtros inválidos'),
          401: unauthorized,
          404: errorResponse('Alumno no encontrado o el usuario no es su tutor'),
        },
      },
    },
    '/api/guardian-portal/students/{studentId}/reminders': {
      get: {
        tags: ['Guardian Portal'],
        summary: 'Recordatorios de recojo del alumno en un día',
        description: 'Un elemento por número de recordatorio (lo haya recibido o no el usuario) y la configuración de recordatorios del colegio.',
        security: guardianBearer,
        parameters: [
          { name: 'studentId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
          query('date', { type: 'string', format: 'date' }, 'Día (yyyy-mm-dd); por defecto hoy'),
        ],
        responses: {
          200: ok('Recordatorios', ref('ReminderDay')),
          400: errorResponse('Fecha inválida'),
          401: unauthorized,
          404: errorResponse('Alumno no encontrado o sin vínculo vigente'),
        },
      },
    },
    '/api/guardian-portal/notifications': {
      get: {
        tags: ['Guardian Portal'],
        summary: 'Mensajes recibidos',
        description: 'Avisos de salida, intentos no autorizados y recordatorios del tutor, del más reciente al más antiguo. `unread` cuenta todos los no leídos.',
        security: guardianBearer,
        parameters: [
          query('studentId', { type: 'string', format: 'uuid' }, 'Solo de un alumno'),
          query('type', { type: 'string', enum: ['ARRIVAL', 'EXIT', 'UNAUTHORIZED_ALERT', 'REMINDER'] }, 'Tipo de mensaje'),
          query('unread', { type: 'boolean' }, 'true = solo no leídos; false = solo leídos'),
          ...paginationParams,
        ],
        responses: {
          200: okItems('Página de mensajes', ref('GuardianMessage'), { unread: { type: 'integer', example: 2 } }),
          400: errorResponse('Filtros inválidos'),
          401: unauthorized,
        },
      },
    },
    '/api/guardian-portal/notifications/read-all': {
      put: {
        tags: ['Guardian Portal'],
        summary: 'Marcar todos los mensajes como leídos',
        security: guardianBearer,
        requestBody: { required: false, content: { 'application/json': { schema: { type: 'object', properties: { studentId: { type: 'string', format: 'uuid', description: 'Solo los de un alumno' } } } } } },
        responses: { 200: ok('Mensajes marcados', { type: 'object', properties: { updated: { type: 'integer' } } }), 401: unauthorized },
      },
    },
    '/api/guardian-portal/notifications/{id}/read': {
      put: {
        tags: ['Guardian Portal'],
        summary: 'Marcar un mensaje como leído',
        security: guardianBearer,
        parameters: [idParam],
        responses: { 200: ok('Mensaje', ref('GuardianMessage')), 401: unauthorized, 404: errorResponse('Mensaje no encontrado') },
      },
    },
    '/api/guardian-portal/push/public-key': {
      get: {
        tags: ['Guardian Portal'],
        summary: 'Clave pública VAPID para Web Push (público)',
        description: 'Úsala como `applicationServerKey` en `pushManager.subscribe({ userVisibleOnly: true, applicationServerKey })`. `enabled = false` si el servidor no tiene claves.',
        responses: {
          200: ok('Clave', { type: 'object', properties: { enabled: { type: 'boolean' }, publicKey: nullableString() } }),
        },
      },
    },
    '/api/guardian-portal/push/subscriptions': {
      get: {
        tags: ['Guardian Portal'],
        summary: 'Dispositivos con notificaciones activadas',
        security: guardianBearer,
        responses: { 200: ok('Suscripciones', { type: 'array', items: { type: 'object', properties: { id: { type: 'string', format: 'uuid' }, endpoint: { type: 'string' }, userAgent: nullableString(), createdAt: { type: 'string', format: 'date-time' }, lastSuccessAt: nullableString({ format: 'date-time' }) } } }), 401: unauthorized },
      },
      post: {
        tags: ['Guardian Portal'],
        summary: 'Guardar la suscripción Web Push del dispositivo',
        description: 'Envía `subscription.toJSON()`. Si el endpoint ya existe se actualiza (y pasa a este tutor). El appStatus del tutor pasa a NOTIFICATIONS_ENABLED.',
        security: guardianBearer,
        requestBody: { required: true, content: json('PushSubscriptionRequest') },
        responses: {
          201: ok('Suscripción guardada', { type: 'object', properties: { id: { type: 'string', format: 'uuid' }, appStatus: { type: 'string' } } }),
          400: errorResponse('endpoint o keys inválidos'),
          401: unauthorized,
        },
      },
      delete: {
        tags: ['Guardian Portal'],
        summary: 'Quitar la suscripción Web Push',
        description: 'Con `endpoint` quita ese dispositivo; sin él, todos los del tutor. Sin suscripciones, el appStatus vuelve a INSTALLED.',
        security: guardianBearer,
        requestBody: { required: false, content: { 'application/json': { schema: { type: 'object', properties: { endpoint: { type: 'string' } } } } } },
        responses: { 200: ok('Quitadas', { type: 'object', properties: { removed: { type: 'integer' }, appStatus: { type: 'string' } } }), 401: unauthorized },
      },
    },
    '/api/guardian-portal/push/test': {
      post: {
        tags: ['Guardian Portal'],
        summary: 'Enviar una notificación de prueba a los dispositivos del tutor',
        security: guardianBearer,
        responses: {
          200: ok('Enviada', { type: 'object', properties: { sent: { type: 'boolean' }, reason: nullableString() } }),
          401: unauthorized,
          409: errorResponse('Sin dispositivos suscritos, Web Push no configurado o el servicio push falló'),
        },
      },
    },
    '/api/guardian-portal/password/forgot': {
      post: {
        tags: ['Guardian Portal'],
        summary: 'Recuperar contraseña: enviar enlace por correo (público)',
        description:
          'Envía a `<GUARDIAN_PORTAL_URL>/recuperar#token=...` (vence en 60 min, solo el último enlace sirve). La respuesta es la misma exista o no el correo. ' +
          'No reenvía si se pidió otro hace menos de 1 minuto.',
        requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['email'], properties: { email: { type: 'string', format: 'email' } } } } } },
        responses: {
          200: ok('Solicitud recibida', { type: 'object', properties: { message: { type: 'string' } } }),
          400: errorResponse('Falta email'),
          502: errorResponse('No se pudo enviar el correo'),
          503: errorResponse('Recuperación no disponible: falta configurar GUARDIAN_PORTAL_URL en el servidor'),
        },
      },
    },
    '/api/guardian-portal/password/validate': {
      post: {
        tags: ['Guardian Portal'],
        summary: 'Validar el enlace de recuperación (público)',
        requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['token'], properties: { token: { type: 'string' } } } } } },
        responses: {
          200: ok('Enlace vigente', { type: 'object', properties: { name: { type: 'string' }, email: { type: 'string', format: 'email' }, expiresAt: { type: 'string', format: 'date-time' } } }),
          400: errorResponse('Falta token'),
          404: errorResponse('Enlace inexistente'),
          410: errorResponse('Enlace usado o vencido, o cuenta inactiva'),
        },
      },
    },
    '/api/guardian-portal/password/reset': {
      post: {
        tags: ['Guardian Portal'],
        summary: 'Cambiar la contraseña con el enlace (público)',
        description: 'El enlace queda usado, se desbloquea la cuenta y se cierran todas sus sesiones. Luego inicia sesión con la nueva contraseña.',
        requestBody: { required: true, content: json('PasswordResetRequest') },
        responses: {
          200: ok('Contraseña cambiada', { type: 'object', properties: { email: { type: 'string', format: 'email' } } }),
          400: errorResponse('Contraseña corta, no coincide o falta token'),
          404: errorResponse('Enlace inexistente'),
          410: errorResponse('Enlace usado o vencido'),
        },
      },
    },

    '/api/stations': {
      get: {
        tags: ['Stations'],
        summary: 'Listar estaciones',
        security: bearer,
        parameters: [
          query('name', { type: 'string' }, 'Parte del nombre (sin distinguir mayúsculas)'),
          query('schoolId', { type: 'string', format: 'uuid' }, 'Colegio exacto'),
          query('status', { type: 'integer', enum: [0, 1] }, '0 = INACTIVE, 1 = ACTIVE'),
          ...paginationParams,
        ],
        responses: {
          200: okPage('Página de estaciones ordenadas por nombre', ref('StationListItem')),
          400: errorResponse('Filtro o paginación inválidos'),
          401: unauthorized,
          403: forbidden,
        },
      },
      post: {
        tags: ['Stations'],
        summary: 'Crear estación',
        description: 'Genera el PIN de 6 dígitos de la estación y lo devuelve en texto plano. No se puede volver a consultar.',
        security: bearer,
        requestBody: { required: true, content: json('CreateStationRequest') },
        responses: {
          201: ok('Estación creada y su PIN', ref('StationCreated')),
          400: errorResponse('Datos inválidos o colegio inexistente'),
          401: unauthorized,
          403: forbidden,
          409: errorResponse('Código ya registrado'),
        },
      },
    },
    '/api/stations/simple': {
      get: {
        tags: ['Stations'],
        summary: 'Listado simple de estaciones del colegio',
        description:
          'Estaciones activas del colegio, solo id y nombre, ordenadas por nombre (sin paginar). ' +
          'Accesible para SUPERADMIN, APP_ADMIN y DOOR_STAFF. APP_ADMIN / DOOR_STAFF reciben las de su colegio ' +
          '(`schoolId` se ignora); SUPERADMIN debe enviar `schoolId`.',
        security: bearer,
        parameters: [query('schoolId', { type: 'string', format: 'uuid' }, 'Obligatorio solo para SUPERADMIN')],
        responses: {
          200: ok('Estaciones del colegio', {
            type: 'array',
            items: {
              type: 'object',
              properties: { id: { type: 'string', format: 'uuid' }, name: { type: 'string', example: 'Puerta principal' } },
            },
          }),
          400: errorResponse('schoolId faltante o inválido (SUPERADMIN)'),
          401: unauthorized,
          403: errorResponse('Rol sin permiso o cuenta sin colegio asignado'),
        },
      },
    },
    '/api/stations/export': {
      get: {
        tags: ['Stations'],
        summary: 'Exportar estaciones (Excel)',
        description:
          'Todas las estaciones que cumplen los filtros, sin paginar, como filas planas listas para una hoja de Excel. ' +
          'Columnas: Nombre, Código, Colegio, Versión, Número de serie, Última sincronización, Estado, Fecha de registro.',
        security: bearer,
        parameters: [
          query('name', { type: 'string' }, 'Parte del nombre (sin distinguir mayúsculas)'),
          query('schoolId', { type: 'string', format: 'uuid' }, 'Colegio exacto'),
          query('status', { type: 'integer', enum: [0, 1] }, '0 = INACTIVE, 1 = ACTIVE'),
        ],
        responses: {
          200: ok('Filas ordenadas por nombre', { type: 'array', items: ref('ExportRow') }),
          400: errorResponse('Filtro inválido'),
          401: unauthorized,
          403: forbidden,
        },
      },
    },
    '/api/stations/{id}/pin': {
      patch: {
        tags: ['Stations'],
        summary: 'Cambiar el PIN de la estación',
        description:
          'SUPERADMIN: cualquier estación. APP_ADMIN: solo estaciones de su colegio. El PIN nuevo no se devuelve ' +
          'y no existe forma de consultar el PIN actual.',
        security: bearer,
        parameters: [idParam],
        requestBody: { required: true, content: json('ChangeStationPinRequest') },
        responses: {
          200: okId('Id de la estación'),
          400: errorResponse('pin no tiene exactamente 6 dígitos'),
          401: unauthorized,
          403: forbidden,
          404: errorResponse('Estación no encontrada (o de otro colegio)'),
        },
      },
    },
    '/api/stations/{id}/status': {
      patch: {
        tags: ['Stations'],
        summary: 'Cambiar estado de la estación',
        description: 'Activa (1) o desactiva (0) la estación.',
        security: bearer,
        parameters: [idParam],
        requestBody: { required: true, content: json('ChangeStationStatusRequest') },
        responses: {
          200: okId('Id de la estación'),
          400: errorResponse('Estado inválido'),
          401: unauthorized,
          403: forbidden,
          404: errorResponse('Estación no encontrada'),
        },
      },
    },

    '/api/stations/{id}': {
      get: {
        tags: ['Stations'],
        summary: 'Obtener estación',
        security: bearer,
        parameters: [idParam],
        responses: {
          200: ok('Estación', ref('StationItem')),
          401: unauthorized,
          403: forbidden,
          404: errorResponse('Estación no encontrada'),
        },
      },
      put: {
        tags: ['Stations'],
        summary: 'Actualizar estación',
        security: bearer,
        parameters: [idParam],
        requestBody: { required: true, content: json('UpdateStationRequest') },
        responses: {
          200: okId('Id de la estación actualizada'),
          400: errorResponse('Datos inválidos o colegio inexistente'),
          401: unauthorized,
          403: forbidden,
          404: errorResponse('Estación no encontrada'),
          409: errorResponse('Código ya registrado'),
        },
      },
      delete: {
        tags: ['Stations'],
        summary: 'Desactivar estación (soft delete)',
        description:
          'Marca la estación como INACTIVE; la fila se conserva porque llegadas, retiros y marcaciones la referencian. ' +
          'Para reactivarla usa PATCH /api/stations/{id}/status con status 1.',
        security: bearer,
        parameters: [idParam],
        responses: {
          200: okId('Id de la estación desactivada'),
          401: unauthorized,
          403: forbidden,
          404: errorResponse('Estación no encontrada'),
        },
      },
    },

    // ---- School Settings
    '/api/school-settings': {
      get: {
        tags: ['School Settings'],
        summary: 'Obtener la configuración de mi colegio (APP_ADMIN)',
        security: bearer,
        responses: {
          200: ok('Configuración del colegio del usuario', ref('SchoolSettings')),
          401: unauthorized,
          403: errorResponse('Rol sin permiso o cuenta sin colegio asignado'),
          404: errorResponse('Colegio no encontrado'),
        },
      },
      put: {
        tags: ['School Settings'],
        summary: 'Actualizar la configuración de mi colegio (APP_ADMIN)',
        description: `Modifica solo los campos del APP_ADMIN: ${codeList(APP_ADMIN_SETTINGS_FIELDS)}. Cualquier otro campo se ignora.`,
        security: bearer,
        requestBody: { required: true, content: json('UpdateSchoolSettingsAppAdminRequest') },
        responses: {
          200: okId('Id del colegio'),
          400: errorResponse('Datos inválidos'),
          401: unauthorized,
          403: errorResponse('Rol sin permiso o cuenta sin colegio asignado'),
          404: errorResponse('Colegio no encontrado'),
        },
      },
    },
    '/api/school-settings/{schoolId}': {
      get: {
        tags: ['School Settings'],
        summary: 'Obtener la configuración de un colegio (SUPERADMIN)',
        security: bearer,
        parameters: [schoolIdParam],
        responses: {
          200: ok('Configuración del colegio', ref('SchoolSettings')),
          401: unauthorized,
          403: forbidden,
          404: errorResponse('Colegio no encontrado'),
        },
      },
      put: {
        tags: ['School Settings'],
        summary: 'Actualizar la configuración de un colegio (SUPERADMIN)',
        description: `Modifica solo los campos del SUPERADMIN: ${codeList(SUPERADMIN_SETTINGS_FIELDS)}. Cualquier otro campo se ignora.`,
        security: bearer,
        parameters: [schoolIdParam],
        requestBody: { required: true, content: json('UpdateSchoolSettingsSuperadminRequest') },
        responses: {
          200: okId('Id del colegio'),
          400: errorResponse('Datos inválidos'),
          401: unauthorized,
          403: forbidden,
          404: errorResponse('Colegio no encontrado'),
        },
      },
    },

    // ---- Face Parameters
    '/api/face-parameters': {
      get: {
        tags: ['Face Parameters'],
        summary: 'Obtener la última versión de parámetros (SUPERADMIN / APP_ADMIN / DOOR_STAFF / GUARDIAN)',
        description: 'También acepta la sesión del portal de padres (cookie `guardian_session`), para registrar el rostro desde la app.',
        security: [...bearer, ...guardianBearer],
        responses: {
          200: ok('Última versión (la de mayor "version")', ref('FaceParameters')),
          401: unauthorized,
          403: forbidden,
          404: errorResponse('No hay parámetros registrados'),
        },
      },
      post: {
        tags: ['Face Parameters'],
        summary: 'Crear nueva versión de parámetros (SUPERADMIN)',
        security: bearer,
        requestBody: { required: true, content: json('CreateFaceParametersRequest') },
        responses: {
          201: ok('Número de versión creada', { type: 'integer', example: 2 }),
          400: errorResponse('Datos inválidos'),
          401: unauthorized,
          403: forbidden,
        },
      },
    },
    '/api/face-parameters/{version}': {
      get: {
        tags: ['Face Parameters'],
        summary: 'Obtener una versión de parámetros (SUPERADMIN / APP_ADMIN / DOOR_STAFF / GUARDIAN)',
        security: [...bearer, ...guardianBearer],
        parameters: [versionParam],
        responses: {
          200: ok('Versión solicitada', ref('FaceParameters')),
          400: errorResponse('Versión inválida'),
          401: unauthorized,
          403: forbidden,
          404: errorResponse('Versión no encontrada'),
        },
      },
      put: {
        tags: ['Face Parameters'],
        summary: 'Actualizar una versión de parámetros (SUPERADMIN)',
        security: bearer,
        parameters: [versionParam],
        requestBody: { required: true, content: json('UpdateFaceParametersRequest') },
        responses: {
          200: ok('Número de versión actualizada', { type: 'integer', example: 1 }),
          400: errorResponse('Datos o versión inválidos'),
          401: unauthorized,
          403: forbidden,
          404: errorResponse('Versión no encontrada'),
        },
      },
    },

    // ---- Schedules
    '/api/schedules/simple': {
      get: {
        tags: ['Schedules'],
        summary: 'Listado simple de horarios del colegio',
        description:
          'Horarios activos del colegio, solo id y nombre, ordenados por nivel y hora de inicio (sin paginar). ' +
          'El nombre se arma con el nivel y las horas, más los días si no son lunes a viernes y las fechas si es temporal ' +
          '(p. ej. `Primaria 08:00 - 13:00`, `Inicial 08:00 - 12:00 (Lun, Mié, Vie) del 10/12/2026 al 20/12/2026`). ' +
          'APP_ADMIN / DOOR_STAFF reciben los de su colegio (`schoolId` se ignora); SUPERADMIN debe enviar `schoolId`.',
        security: bearer,
        parameters: [query('schoolId', { type: 'string', format: 'uuid' }, 'Obligatorio solo para SUPERADMIN')],
        responses: {
          200: ok('Horarios activos del colegio', {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string', format: 'uuid' },
                name: { type: 'string', example: 'Primaria 08:00 - 13:00' },
              },
            },
          }),
          400: errorResponse('schoolId faltante o inválido (SUPERADMIN)'),
          401: unauthorized,
          403: errorResponse('Rol sin permiso o cuenta sin colegio asignado'),
        },
      },
    },
    '/api/schedules': {
      get: {
        tags: ['Schedules'],
        summary: 'Listar horarios de un colegio (SUPERADMIN / APP_ADMIN / DOOR_STAFF)',
        description:
          'Horarios ordenados por nivel y hora de inicio, paginados. Por defecto solo los activos. ' +
          'Los filtros `startTime` y `endTime` forman un rango: devuelven los horarios que caen completos dentro de la franja ' +
          '(inicio >= startTime y fin <= endTime); se puede enviar solo uno para dejar el otro extremo abierto. ' +
          'SUPERADMIN debe enviar `schoolId`; otro rol recibe los de su colegio (`schoolId` se ignora).',
        security: bearer,
        parameters: [
          query('schoolId', { type: 'string', format: 'uuid' }, 'Obligatorio solo para SUPERADMIN'),
          query('level', scheduleFields.level, 'Nivel exacto'),
          query('startTime', { type: 'string', pattern: timePattern, example: '07:00' }, 'Inicio del rango: horarios que empiezan a esa hora o después (HH:MM, inclusive)'),
          query('endTime', { type: 'string', pattern: timePattern, example: '14:00' }, 'Fin del rango: horarios que terminan a esa hora o antes (HH:MM, inclusive)'),
          query(
            'day',
            { type: 'string', example: 'MONDAY,FRIDAY' },
            'Día de la semana (MONDAY ... SUNDAY o 1-7). Varios separados por coma: horarios que aplican en cualquiera de ellos',
          ),
          query('type', { type: 'string', enum: ['PERMANENT', 'TEMPORARY'] }, 'Permanente o temporal'),
          query(
            'status',
            { type: 'string', enum: ['ACTIVE', 'IN_PROGRESS', 'INACTIVE', 'ALL'] },
            'Estado del horario. Sin enviar: los activos (ACTIVE e IN_PROGRESS)',
          ),
          ...paginationParams,
        ],
        responses: {
          200: okPage('Página de horarios del colegio, con el total de aulas relacionadas', ref('ScheduleListItem')),
          400: errorResponse('schoolId faltante o inválido (SUPERADMIN), o filtro o paginación inválidos (level, hora, day, type, status, page, pageSize)'),
          401: unauthorized,
          403: errorResponse('Rol sin permiso o cuenta sin colegio asignado'),
        },
      },
      post: {
        tags: ['Schedules'],
        summary: 'Crear horario (SUPERADMIN / APP_ADMIN)',
        description:
          'Se crea sin aulas: las aulas se relacionan con el horario desde POST/PUT /api/classrooms (`scheduleIds`). ' +
          'SUPERADMIN debe enviar `schoolId`; APP_ADMIN crea siempre en su colegio (`schoolId` se ignora). ' +
          'Sin `days` aplica de lunes a viernes; sin `startDate` es permanente. Con `startDate` (y opcionalmente ' +
          '`endDate`) es temporal: solo aplica en esas fechas y al pasar `endDate` queda INACTIVE. ' +
          'Al menos uno de los `days` debe caer dentro de las fechas.',
        security: bearer,
        requestBody: { required: true, content: json('CreateScheduleRequest') },
        responses: {
          201: ok('Horario creado', ref('ScheduleItem')),
          400: errorResponse('Datos inválidos (level, startTime/endTime HH:MM, startTime < endTime, days, fechas)'),
          401: unauthorized,
          403: forbidden,
        },
      },
    },
    '/api/schedules/bulk': {
      post: {
        tags: ['Schedules'],
        summary: 'Crear varios horarios (SUPERADMIN / APP_ADMIN)',
        description:
          'Todos o ninguno (una sola transacción). Se crean sin aulas (se relacionan desde /api/classrooms). ' +
          'APP_ADMIN crea siempre en su colegio (`schoolId` se ignora).\n\n' +
          'Dos formas de body:\n' +
          '- Un **arreglo** de horarios (`data` = horarios creados).\n' +
          '- **Importación** desde plantilla-horarios.xlsx: `{ schoolId?, dryRun?, rows }`, con los valores como en la hoja ' +
          '("Primaria", "07:45", "Lunes a viernes", "19/12/2026"). `data` = `{ dryRun, valid, created, items }`; con `dryRun` solo valida (200).\n\n' +
          'Si alguna fila es inválida responde 400 con `errors: [{ row, message }]` (todas las filas con error) y no crea ninguna.',
        security: bearer,
        parameters: [query('dryRun', { type: 'boolean' }, 'Solo validar (también en el body)')],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { oneOf: [{ type: 'array', items: ref('CreateScheduleRequest') }, ref('ScheduleBulkRequest')] },
              example: {
                rows: [
                  { row: 2, level: 'Inicial', startTime: '08:00', endTime: '12:30', days: 'Lunes a viernes' },
                  { row: 4, level: 'Secundaria', startTime: '07:30', endTime: '14:00', days: 'Lu, Mi, Vi' },
                  { row: 5, level: 'Todos', startTime: '08:00', endTime: '12:00', days: 'Sábado', startDate: '19/12/2026' },
                ],
              },
            },
          },
        },
        responses: {
          200: ok('Validación (dryRun)', { type: 'object', properties: { dryRun: { type: 'boolean' }, valid: { type: 'integer' }, created: { type: 'integer' }, items: { type: 'array', items: ref('ScheduleItem') } } }),
          201: ok('Horarios creados (arreglo, o { dryRun, valid, created, items } en la importación)', { type: 'array', items: ref('ScheduleItem') }),
          400: { description: 'Filas con errores; no se crea ninguno', content: json('BulkImportError') },
          401: unauthorized,
          403: forbidden,
        },
      },
    },
    '/api/schedules/{id}': {
      get: {
        tags: ['Schedules'],
        summary: 'Obtener horario (SUPERADMIN / APP_ADMIN / DOOR_STAFF)',
        description: 'Horario (cualquier estado) con las aulas relacionadas (`classrooms`).',
        security: bearer,
        parameters: [idParam],
        responses: {
          200: ok('Horario', ref('ScheduleDetail')),
          401: unauthorized,
          403: forbidden,
          404: errorResponse('Horario no encontrado (o de otro colegio)'),
        },
      },
      put: {
        tags: ['Schedules'],
        summary: 'Actualizar horario (SUPERADMIN / APP_ADMIN)',
        description:
          'Solo se cambian los campos enviados (level, startTime, endTime, days, startDate, endDate); el resultado se ' +
          'valida completo; si cambia el nivel (y no es ALL) se quitan las aulas relacionadas de otro nivel. `startDate: null` lo vuelve ' +
          'permanente. El colegio no se puede cambiar; el estado se cambia con PATCH /api/schedules/{id}/status. ' +
          'No se permite mientras el horario está IN_PROGRESS (recojo en curso).',
        security: bearer,
        parameters: [idParam],
        requestBody: { required: true, content: json('UpdateScheduleRequest') },
        responses: {
          200: ok('Horario actualizado', ref('ScheduleItem')),
          400: errorResponse('Datos inválidos (level, startTime/endTime HH:MM, startTime < endTime, days, fechas)'),
          401: unauthorized,
          403: forbidden,
          404: errorResponse('Horario no encontrado (o de otro colegio)'),
          409: errorResponse('El horario está IN_PROGRESS (recojo en curso)'),
        },
      },
      delete: {
        tags: ['Schedules'],
        summary: 'Eliminar horario (SUPERADMIN / APP_ADMIN)',
        description:
          'Eliminación lógica (status INACTIVE); sus relaciones con las aulas se mantienen. ' +
          'No se permite mientras el horario está IN_PROGRESS (recojo en curso).',
        security: bearer,
        parameters: [idParam],
        responses: {
          200: okId('Id del horario eliminado'),
          401: unauthorized,
          403: forbidden,
          404: errorResponse('Horario no encontrado, ya inactivo o de otro colegio'),
          409: errorResponse('El horario está IN_PROGRESS (recojo en curso)'),
        },
      },
    },
    '/api/schedules/{id}/status': {
      patch: {
        tags: ['Schedules'],
        summary: 'Cambiar estado de un horario (SUPERADMIN / APP_ADMIN)',
        description:
          'Activa o desactiva el horario; sus aulas relacionadas se mantienen. Un horario temporal cuyo endDate ya pasó no se ' +
          'puede activar (primero hay que actualizar sus fechas), y uno IN_PROGRESS no se puede desactivar.',
        security: bearer,
        parameters: [idParam],
        requestBody: { required: true, content: json('ScheduleStatusRequest') },
        responses: {
          200: ok('Horario con su nuevo estado', ref('ScheduleItem')),
          400: errorResponse('status debe ser ACTIVE o INACTIVE'),
          401: unauthorized,
          403: forbidden,
          404: errorResponse('Horario no encontrado (o de otro colegio)'),
          409: errorResponse('El horario temporal ya venció, o está IN_PROGRESS (recojo en curso)'),
        },
      },
    },

    // ---- Document types
    '/api/document-types': {
      get: {
        tags: ['Document Types'],
        summary: 'Listar tipos de documento (panel y portal de padres)',
        description: 'También acepta la sesión del portal de padres (cookie `guardian_session`).',
        security: [...bearer, ...guardianBearer],
        responses: {
          200: ok('Tipos de documento ordenados por nombre', { type: 'array', items: ref('DocumentTypeItem') }),
          401: unauthorized,
        },
      },
    },

    // ---- Dashboard
    '/api/dashboard/school-summary': {
      get: {
        tags: ['Dashboard'],
        summary: 'Resumen de colegios y estaciones',
        security: bearer,
        responses: {
          200: ok('Indicadores', ref('SchoolSummary')),
          401: unauthorized,
          403: forbidden,
        },
      },
    },

    '/api/arrivals/station': {
      post: {
        tags: ['Arrivals'],
        summary: 'Registrar la entrada de un alumno desde una estación',
        description:
          'Identifica al alumno por su carné (QR) o su documento (si el colegio tiene `allowNationalId`). Con `notifyArrival` avisa a los tutores ' +
          '(ARRIVAL), salvo que el evento sea de un día anterior. Se puede reenviar: si el alumno ya entró y no ha salido, devuelve la entrada existente (200).',
        security: bearer,
        requestBody: { required: true, content: { 'application/json': { schema: ref('StationArrivalRequest') } } },
        responses: {
          200: ok('La entrada ya estaba registrada', ref('StationArrival')),
          201: ok('Entrada registrada', ref('StationArrival')),
          400: errorResponse('Datos inválidos, estación de otro colegio o apoderado no vinculado'),
          401: unauthorized,
          403: errorResponse('Rol sin permiso, o el colegio no permite el documento'),
          404: errorResponse('Estudiante no encontrado (o de otro colegio)'),
        },
      },
    },
    '/api/reports/preview': {
      get: {
        tags: ['Reports'],
        summary: 'Vista previa de un reporte (SUPERADMIN / APP_ADMIN / DOOR_STAFF)',
        description:
          'Resumen y primeras 5 filas del reporte de asistencia o de recojos en un periodo (días de Lima). `mes` termina hoy si es el mes actual; ' +
          'en `rango` las fechas invertidas se ordenan. Los parámetros que no usa el periodo o el tipo de datos se ignoran.',
        security: bearer,
        parameters: [
          query('data', { type: 'string', enum: ['asistencia', 'recojos'], default: 'asistencia' }, 'Datos del reporte'),
          query('period', { type: 'string', enum: ['hoy', 'semana', 'mes-actual', 'mes', 'rango'], default: 'mes-actual' }, 'Periodo'),
          query('month', { type: 'integer', minimum: 1, maximum: 12 }, 'Obligatorio con period = mes'),
          query('year', { type: 'integer', minimum: 2000, maximum: 2100 }, 'Obligatorio con period = mes'),
          query('from', { type: 'string', format: 'date' }, 'Obligatorio con period = rango (inclusive)'),
          query('to', { type: 'string', format: 'date' }, 'Obligatorio con period = rango (inclusive)'),
          query('area', { type: 'string' }, 'Área exacta del personal (solo asistencia)'),
          query('shiftId', { type: 'string', format: 'uuid' }, 'Turno con el que se registró la asistencia (solo asistencia)'),
          query('schoolId', { type: 'string', format: 'uuid' }, 'Obligatorio solo para SUPERADMIN'),
        ],
        responses: {
          200: ok('Vista previa', ref('ReportPreview')),
          400: errorResponse('Parámetro inválido o faltante'),
          401: unauthorized,
          403: errorResponse('Rol sin permiso o cuenta sin colegio asignado'),
        },
      },
    },
    '/api/reports/export': {
      get: {
        tags: ['Reports'],
        summary: 'Filas del Excel de un reporte (SUPERADMIN / APP_ADMIN / DOOR_STAFF)',
        description:
          'Mismos filtros que la vista previa, con todas las filas del periodo (máximo 12 meses). El panel arma el .xlsx. Cada descarga se registra ' +
          'y aparece en `downloads` de la vista previa.',
        security: bearer,
        parameters: [
          query('data', { type: 'string', enum: ['asistencia', 'recojos'], default: 'asistencia' }, 'Datos del reporte'),
          query('period', { type: 'string', enum: ['hoy', 'semana', 'mes-actual', 'mes', 'rango'], default: 'mes-actual' }, 'Periodo'),
          query('month', { type: 'integer', minimum: 1, maximum: 12 }, 'Obligatorio con period = mes'),
          query('year', { type: 'integer', minimum: 2000, maximum: 2100 }, 'Obligatorio con period = mes'),
          query('from', { type: 'string', format: 'date' }, 'Obligatorio con period = rango (inclusive)'),
          query('to', { type: 'string', format: 'date' }, 'Obligatorio con period = rango (inclusive)'),
          query('area', { type: 'string' }, 'Área exacta del personal (solo asistencia)'),
          query('shiftId', { type: 'string', format: 'uuid' }, 'Turno con el que se registró la asistencia (solo asistencia)'),
          query('schoolId', { type: 'string', format: 'uuid' }, 'Obligatorio solo para SUPERADMIN'),
        ],
        responses: {
          200: ok('Hojas del Excel', ref('ReportExport')),
          400: errorResponse('Parámetro inválido o faltante, o periodo mayor de 12 meses'),
          401: unauthorized,
          403: errorResponse('Rol sin permiso o cuenta sin colegio asignado'),
        },
      },
    },
    '/api/internal/pickup-reminders': {
      post: {
        tags: ['Internal'],
        summary: 'Enviar los recordatorios de recojo pendientes',
        description:
          'La llama Vercel cada minuto, de 06:00 a 23:59 (hora de Lima). Avisa por los alumnos con entrada de hoy, sin recojo y a los que ya les toca un recordatorio. ' +
          'Repetir la llamada no duplica avisos.',
        security: [{ cronAuth: [] }],
        responses: {
          200: ok('Recordatorios enviados', { type: 'object', properties: { reminded: { type: 'integer', example: 3, description: 'Alumnos por los que se avisó' } } }),
          401: errorResponse('CRON_SECRET ausente o incorrecto en la petición'),
          503: errorResponse('El servidor no tiene CRON_SECRET: tareas desactivadas'),
        },
      },
    },
    '/api/school-messages': {
      get: {
        tags: ['School Messages'],
        summary: 'Mensajes enviados por el colegio, del más reciente al más antiguo (APP_ADMIN)',
        security: bearer,
        parameters: [...paginationParams],
        responses: { 200: okItems('Página de mensajes', ref('SchoolMessage')), 400: errorResponse('Paginación inválida'), 401: unauthorized, 403: forbidden },
      },
      post: {
        tags: ['School Messages'],
        summary: 'Enviar un mensaje a los tutores de todo el colegio o de un aula (APP_ADMIN)',
        description:
          'Lo reciben los tutores con autorización vigente de alumnos activos, no los autorizados a recoger. La notificación al celular ' +
          'solo llega a quienes tienen `receivesNotifications`; los demás lo ven en la app.',
        security: bearer,
        requestBody: { required: true, content: json('SchoolMessageRequest') },
        responses: {
          201: ok('Mensaje enviado', {
            allOf: [ref('SchoolMessage'), { type: 'object', properties: { recipients: { type: 'integer', example: 120, description: 'Tutores que lo reciben' } } }],
          }),
          400: errorResponse('title o body faltante o demasiado largo'),
          401: unauthorized,
          403: forbidden,
          404: errorResponse('Aula no encontrada (o de otro colegio)'),
        },
      },
    },
    '/api/school-messages/{id}': {
      delete: {
        tags: ['School Messages'],
        summary: 'Eliminar un mensaje: deja de verse en la app de las familias (APP_ADMIN)',
        description: 'La notificación que ya llegó al celular no se puede retirar.',
        security: bearer,
        parameters: [idParam],
        responses: { 200: okId('Mensaje eliminado'), 401: unauthorized, 403: forbidden, 404: errorResponse('Mensaje no encontrado (o de otro colegio)') },
      },
    },
    '/api/guardian-portal/messages': {
      get: {
        tags: ['Guardian Portal'],
        summary: 'Mensajes del colegio recibidos como tutor',
        description: 'Del más reciente al más antiguo. `unread` cuenta todos los no leídos.',
        security: guardianBearer,
        parameters: [...paginationParams],
        responses: {
          200: okItems('Página de mensajes', ref('ReceivedSchoolMessage'), { unread: { type: 'integer', example: 1 } }),
          400: errorResponse('Paginación inválida'),
          401: unauthorized,
        },
      },
    },
    '/api/guardian-portal/messages/{id}/read': {
      post: {
        tags: ['Guardian Portal'],
        summary: 'Marcar un mensaje del colegio como leído',
        description: 'Solo para este tutor. Repetirlo no da error y conserva la primera fecha.',
        security: guardianBearer,
        parameters: [idParam],
        responses: { 200: ok('Mensaje', ref('ReceivedSchoolMessage')), 401: unauthorized, 404: errorResponse('Mensaje no encontrado') },
      },
    },
    '/api/dashboard/user-summary': {
      get: {
        tags: ['Dashboard'],
        summary: 'Resumen de usuarios por estado',
        security: bearer,
        responses: {
          200: ok('Indicadores', ref('UserSummary')),
          401: unauthorized,
          403: forbidden,
        },
      },
    },
    '/api/dashboard/station-summary': {
      get: {
        tags: ['Dashboard'],
        summary: 'Resumen de estaciones por estado',
        security: bearer,
        responses: {
          200: ok('Indicadores', ref('StationSummary')),
          401: unauthorized,
          403: forbidden,
        },
      },
    },
    '/api/dashboard/attendance-summary': {
      get: {
        tags: ['Dashboard'],
        summary: 'Asistencia del personal del día (SUPERADMIN / APP_ADMIN / DOOR_STAFF)',
        description:
          'Cantidad de personal, ingresos, puntuales, tardanzas, pendientes y faltas de hoy (Lima) de un colegio, calculados en cada petición y sin caché. ' +
          'SUPERADMIN debe enviar `schoolId`; otro rol recibe el suyo (`schoolId` se ignora).',
        security: bearer,
        parameters: [query('schoolId', { type: 'string', format: 'uuid' }, 'Obligatorio solo para SUPERADMIN')],
        responses: {
          200: ok('Indicadores del día', ref('AttendanceSummary')),
          400: errorResponse('schoolId faltante o inválido (SUPERADMIN)'),
          401: unauthorized,
          403: errorResponse('Rol sin permiso o cuenta sin colegio asignado'),
        },
      },
    },
    '/api/dashboard/pickup-summary': {
      get: {
        tags: ['Dashboard'],
        summary: 'Recojos del día en tiempo real (SUPERADMIN / APP_ADMIN / DOOR_STAFF)',
        description:
          'Ingresos, salidas, alumnos que siguen en el colegio y salidas manuales de hoy (Lima), calculados en cada petición y sin caché: ' +
          'el front la consulta periódicamente. Un SUPERADMIN ve todos los colegios (filtro `schoolId` opcional); ' +
          'otro rol solo el suyo (`schoolId` se ignora).',
        security: bearer,
        parameters: [query('schoolId', { type: 'string', format: 'uuid' }, 'Colegio exacto (solo SUPERADMIN)')],
        responses: {
          200: ok('Indicadores del día', ref('PickupSummary')),
          400: errorResponse('schoolId inválido'),
          401: unauthorized,
          403: errorResponse('Rol sin permiso o cuenta sin colegio asignado'),
        },
      },
    },

    // ---- Roles
    '/api/roles': {
      get: {
        tags: ['Roles'],
        summary: 'Listar roles asignables (excluye SUPERADMIN y GUARDIAN)',
        description: 'STAFF (personal sin acceso a la consola) solo se asigna desde Personal: se incluye con ?includeStaff=true.',
        security: bearer,
        parameters: [query('includeStaff', { type: 'boolean', default: false }, 'Incluir el rol STAFF (formulario de personal)')],
        responses: {
          200: ok('Roles activos ordenados por nombre', { type: 'array', items: ref('RoleItem') }),
          401: unauthorized,
        },
      },
    },
    '/api/roles/staff': {
      get: {
        tags: ['Roles'],
        summary: 'Listar roles por debajo de APP_ADMIN (excluye SUPERADMIN, APP_ADMIN y GUARDIAN)',
        security: bearer,
        responses: {
          200: ok('Roles activos ordenados por nombre', { type: 'array', items: ref('RoleItem') }),
          401: unauthorized,
        },
      },
    },

    // ---- Menus
    '/api/menus': {
      get: {
        tags: ['Menus'],
        summary: 'Menú del usuario según su rol',
        security: bearer,
        responses: {
          200: ok('Items de menú activos', { type: 'array', items: ref('MenuItem') }),
          401: unauthorized,
          403: errorResponse('La cuenta no tiene rol asignado'),
        },
      },
    },

    // ---- Media (respuestas sin envoltorio { status, data })
    '/api/media': {
      get: {
        tags: ['Media'],
        summary: 'Listar media (paginado)',
        security: bearer,
        description:
          'A diferencia del resto de /api/media, responde con el envoltorio `{ status, data, pagination }`. ' +
          'Ordenado del más reciente al más antiguo. Un usuario que no es SUPERADMIN solo ve los archivos de su colegio (se ignora schoolId).',
        parameters: [
          query('serialCode', { type: 'string' }, 'Parte del código (sin distinguir mayúsculas), ej. RC-20261119'),
          query('schoolId', { type: 'string', format: 'uuid' }, 'Solo SUPERADMIN: colegio exacto'),
          query('stationId', { type: 'string', format: 'uuid' }, 'Estación exacta'),
          query('dateFrom', { type: 'string', format: 'date', example: '2026-11-01' }, 'Fecha de guardado desde (yyyy-mm-dd, hora de Lima, inclusive)'),
          query('dateTo', { type: 'string', format: 'date', example: '2026-11-30' }, 'Fecha de guardado hasta (yyyy-mm-dd, hora de Lima, inclusive)'),
          query('status', { type: 'string', enum: ['pending', 'uploaded', 'processing', 'ready', 'failed'] }, 'Estado'),
          ...paginationParams,
        ],
        responses: {
          200: okPage('Página de media ordenada por fecha de guardado (desc)', ref('MediaListItem')),
          400: errorResponse('Filtro o paginación inválidos (uuid, fecha yyyy-mm-dd, dateFrom > dateTo, status)'),
          401: unauthorized,
          403: errorResponse('Cuenta sin colegio asignado'),
        },
      },
      post: {
        tags: ['Media'],
        summary: 'Subir archivo (multipart/form-data)',
        security: bearer,
        description:
          'Sube el archivo a través del API y crea la media ya en estado `uploaded` (se encola su procesamiento). ' +
          'Útil para probar desde Swagger y para archivos pequeños: en Vercel el body está limitado a 4,5 MB, ' +
          'así que para videos usar el flujo con URL prefirmada (`/api/media/uploads` + `/confirm`). ' +
          'El tipo se toma de `mimeType` o, si no se envía, de la extensión del archivo.',
        requestBody: {
          required: true,
          content: {
            'multipart/form-data': {
              schema: {
                type: 'object',
                required: ['file'],
                properties: {
                  file: { type: 'string', format: 'binary', description: 'jpg, png, webp, mp4, webm o mov' },
                  mimeType: {
                    type: 'string',
                    enum: ['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/webm', 'video/quicktime'],
                    description: 'Opcional; por defecto se deduce de la extensión',
                  },
                  originalName: { type: 'string', description: 'Opcional; nombre con el que se registra el archivo' },
                  schoolId: { type: 'string', format: 'uuid', description: 'SUPERADMIN: obligatorio salvo que envíe stationId (se usa su colegio). Otros roles: se usa su propio colegio (se ignora)' },
                  stationId: { type: 'string', format: 'uuid', description: 'Opcional; estación que capturó el archivo (debe ser del mismo colegio)' },
                },
              },
            },
          },
        },
        responses: {
          201: { description: 'Media creada en estado uploaded', content: json('Media') },
          400: errorResponse('Falta el archivo o está vacío; schoolId/stationId inválidos, inexistentes o de colegios distintos'),
          401: unauthorized,
          403: errorResponse('Cuenta sin colegio asignado'),
          415: errorResponse('Tipo de archivo no soportado'),
        },
      },
    },
    '/api/media/uploads': {
      post: {
        tags: ['Media'],
        summary: '1. Solicitar URL prefirmada de subida',
        security: bearer,
        requestBody: { required: true, content: json('CreateUploadRequest') },
        responses: {
          201: { description: 'Registro creado en estado pending', content: json('CreateUploadResponse') },
          400: errorResponse('schoolId/stationId inválidos, inexistentes o de colegios distintos'),
          401: unauthorized,
          403: errorResponse('Cuenta sin colegio asignado'),
          415: errorResponse('Tipo de archivo no soportado'),
        },
      },
    },
    '/api/media/{id}/confirm': {
      post: {
        tags: ['Media'],
        summary: '2. Confirmar la subida tras el PUT al storage',
        security: bearer,
        parameters: [idParam],
        responses: {
          200: { description: 'Media marcada como uploaded y encolada para procesamiento', content: json('Media') },
          401: unauthorized,
          404: errorResponse('Media no encontrada (o de otro colegio)'),
          409: errorResponse('El objeto aún no existe en el storage'),
        },
      },
    },
    '/api/media/{id}': {
      get: {
        tags: ['Media'],
        summary: 'Obtener media con URL de descarga',
        security: bearer,
        parameters: [idParam],
        responses: {
          200: { description: 'Media', content: json('MediaWithUrl') },
          401: unauthorized,
          404: errorResponse('Media no encontrada (o de otro colegio)'),
        },
      },
    },
  },
};

// Swagger UI shows the sections (tags), the endpoints of each one (by path) and the schemas in the order of the
// spec, so they're sorted alphabetically here instead of by hand.
const byName = (a: string, b: string) => a.localeCompare(b, 'es', { sensitivity: 'base' });
const sortKeys = <T extends Record<string, unknown>>(object: T): T =>
  Object.fromEntries(Object.entries(object).sort(([a], [b]) => byName(a, b))) as T;

openapi.tags.sort((a, b) => byName(a.name, b.name));
openapi.paths = sortKeys(openapi.paths);
openapi.components.schemas = sortKeys(openapi.components.schemas);

export default openapi;
