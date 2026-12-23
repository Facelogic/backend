# Tutores y adultos autorizados

Cada alumno puede tener **tutores** y **adultos autorizados**. Ambos se guardan con las tablas existentes:

| Tabla | Qué guarda |
|---|---|
| `Guardian` | La persona, con su tipo de documento (`documentTypeId`) y número (`document`). Es única por colegio y documento (`schoolId`, `document`). Puede estar vinculada a varios alumnos (hermanos). |
| `Authorization` | El vínculo persona ↔ alumno y sus permisos. |

| `type` en la API | `Authorization.isPrimaryGuardian` | Por defecto |
|---|---|---|
| `TUTOR` | `true` | `canPickUp = true`, `receivesNotifications = true` |
| `AUTHORIZED` | `false` | `canPickUp = true`, `receivesNotifications = false` |

## Endpoints (SUPERADMIN / APP_ADMIN de su colegio)

| Método | Ruta | |
|---|---|---|
| GET | `/api/students/:id/guardians` | Lista: primero los tutores y luego los autorizados. Incluye los vencidos (`expired`). |
| POST | `/api/students/:id/guardians` | Agrega uno. Obligatorios: `type`, `name`, `documentTypeId`, `document`, `email` y `relationship`. `phone` es opcional. |
| PUT | `/api/students/:id/guardians/:guardianId` | Cambia solo los campos enviados. |
| DELETE | `/api/students/:id/guardians/:guardianId` | Revoca la autorización (`revokedAt`). La persona y su enrolamiento facial se conservan. |

## Reglas

- El `document` debe tener una longitud dentro del rango de su tipo (`minSize`–`maxSize`; DNI: 8, Pasaporte: 6 a 12), igual que en los alumnos.
- Si el colegio ya tiene una persona con ese documento, se reutiliza y se actualizan su nombre, correo, teléfono y permisos de foto. Si ese documento está registrado con otro tipo, se responde 409.
- Si la persona ya está vinculada al alumno, se responde 409. Si su vínculo había sido revocado, se restaura con los datos nuevos.
- `name`, `documentTypeId`, `document`, `email`, `phone`, `receivesPhotos` e `imageUseAuthorized` son datos de la persona: cambian para todos sus alumnos
  y, si ya tiene cuenta, también para su usuario (el correo es su login).
  `type`, `relationship`, `canPickUp`, `receivesNotifications` y `validUntil` son solo de este alumno.
- `validUntil` (opcional, no puede ser una fecha pasada) es la fecha de fin de la autorización. Una vez vencida, la persona ya no puede recoger al alumno (`POST /api/pickups`)
  ni recibe avisos ni recordatorios de recojo.
- `SchoolSettings.codeIssuer = PRIMARY_GUARDIANS` restringe a los tutores la emisión de códigos de recojo temporales desde el portal de padres
  (ver [portal-padres.md](portal-padres.md)); con `ALL_GUARDIANS` también pueden emitirlos los adultos autorizados.

## Autorizaciones de imagen

- `imageUseAuthorized`: "Autorizo que mi foto aparezca en los avisos de salida que reciben los otros tutores" (opcional,
  por defecto `false`). Si quien recoge es un tutor registrado sin esta autorización, el aviso de salida va sin foto.
- Consentimiento biométrico ("Autorizo el registro y uso de mi rostro"): `Guardian.consentSignedAt`, expuesto como
  `biometricConsentAt`. Es necesario para enrolar el rostro; el que se envía al enrolar (`consent` / `consentAt`) se guarda
  ahí. El tutor puede retirarlo desde el portal de padres, lo que elimina su enrolamiento facial.

## Datos de la persona (SUPERADMIN / APP_ADMIN de su colegio)

| Método | Ruta | |
|---|---|---|
| PUT | `/api/guardians/:id` | Cambia solo los datos de la persona enviados (`name`, `documentTypeId`, `document`, `email`, `phone`, `receivesPhotos`, `imageUseAuthorized`), sin pasar por un alumno. |
| POST | `/api/guardians/:id/invitation` | Reenvía el código de invitación (el anterior deja de funcionar). Solo si aún no tiene cuenta. |

## Invitación y cuenta en el portal de padres

1. Al registrar a la persona se envía a su `email` un **código de invitación** de 8 caracteres, válido **3 días** (`GUARDIAN_INVITATION_TTL_HOURS`).
   Se envía cuando la persona es nueva, cuando cambia su correo o cuando no tiene un código vigente, y solo si aún no tiene cuenta.
   Si el correo falla, la persona se guarda igual y la respuesta trae `invitationSent: false`.
   Solo se guarda el hash del código (`Guardian.invitationCodeHash`) y su vencimiento (`invitationExpiresAt`); `appStatus` pasa a `INVITATION_SENT`.
2. `POST /api/guardian-portal/invitation/validate` `{ document, code }` (público): valida y devuelve nombre, correo, documento y colegio.
   Tras 5 intentos fallidos para un documento (`GUARDIAN_INVITATION_MAX_ATTEMPTS`) el código se anula y hay que reenviarlo.
   Si la persona ya no está vinculada a ningún alumno, la invitación no es válida.
3. `POST /api/guardian-portal/account` `{ document, code, password, confirmPassword? }` (público): crea el `User` con rol `GUARDIAN`,
   activo, con nombre, correo, teléfono, documento y colegio del tutor, y lo vincula en `Guardian.userId`. El código queda usado y `appStatus` pasa a `INSTALLED`.
4. `POST /api/guardian-portal/login` / `logout`, y `GET` / `PUT /api/guardian-portal/me` (el tutor ve y cambia su nombre, correo, teléfono y permisos de foto).

## Personas que pueden recoger (desde el portal de padres)

El tutor (`TUTOR`, vínculo vigente) de un alumno puede gestionar quién lo recoge:

| Método | Ruta | |
|---|---|---|
| GET | `/api/guardian-portal/students` | Sus alumnos (`canManage = true` en los que es tutor). |
| GET | `/api/guardian-portal/students/:studentId/guardians` | Tutores y adultos autorizados del alumno. |
| POST | `/api/guardian-portal/students/:studentId/guardians` | Agrega un adulto autorizado: `name`, `documentTypeId`, `document`, `email`, `relationship`; `phone` y `validUntil` opcionales. |
| DELETE | `/api/guardian-portal/students/:studentId/guardians/:guardianId` | Quita a un adulto autorizado (no a un tutor). |

- Lo agregado por el padre siempre es `AUTHORIZED`, con `canPickUp = true` y `receivesNotifications = false`.
- Si la persona es nueva en el colegio recibe su código de invitación, igual que cuando la registra el colegio.
- Si el colegio ya tiene a esa persona, se vincula tal cual: el padre no puede cambiar sus datos (ni el correo de su cuenta).
- Un adulto autorizado con cuenta puede entrar al portal, pero no gestiona a nadie.

Separación de los dos webs:

- Los usuarios `GUARDIAN` solo pueden iniciar sesión en `/api/guardian-portal/login`; en `/api/auth/login` reciben 403, y al revés.
- La sesión del portal usa su propia cookie (`guardian_session`) y no es aceptada por las rutas del panel (ni la del panel por las del portal).
- El rol `GUARDIAN` no aparece en `/api/roles`, ni sus usuarios en `/api/user`, y no se puede asignar desde esos módulos.
- El dominio del portal de padres debe estar en `CORS_ORIGINS`, y `GUARDIAN_PORTAL_URL` define el enlace `/registro` del correo.

Limitación: `User.email` y `User.document` son únicos en todo el sistema, así que una persona que es tutor en dos colegios
(o que también es personal del colegio con el mismo correo o documento) solo puede tener una cuenta: la segunda recibe 409.
