# Portal de padres

API de la web de padres: registro con código de invitación, inicio de sesión, perfil y gestión de las personas que
pueden recoger a los alumnos. La gestión de tutores desde el panel del colegio está en
[tutores-autorizados.md](tutores-autorizados.md). Todas las rutas están también en Swagger (`/api/docs`, sección
**Guardian Portal**).

Todas las respuestas correctas tienen la forma `{ "status": true, "data": ... }` y los errores `{ "error": "mensaje" }`.

## Flujo completo

```
Colegio registra al tutor con su correo  ──►  correo con código de invitación (vence en 3 días)
                                                          │
Padre ingresa documento + código  ──►  POST /invitation/validate  (muestra nombre, correo y colegio)
                                                          │
Padre elige su contraseña  ──►  POST /account  (crea su usuario)
                                                          │
Padre inicia sesión con su correo  ──►  POST /login  (cookie guardian_session)
                                                          │
Perfil (/me) · rostro (/me/enrollment) · sus alumnos (/students) · quién los recoge (/students/:id/guardians)
Estado del día (/students/:id/status) · detalle del recojo · "¿lo reconoces?" · códigos de recojo temporales
Notificaciones push (/push) · mensajes (/notifications) · historial · intentos no autorizados · recordatorios
```

Prefijo de todas las rutas: `/api/guardian-portal`.

## 1. Invitación

Cuando el colegio registra a un tutor o adulto autorizado (`POST /api/students/:id/guardians`), o cuando un padre
agrega a alguien desde este portal, el sistema envía al `email` de la persona un **código de 8 caracteres**:

- Vence en **3 días** (`GUARDIAN_INVITATION_TTL_HOURS`).
- No importan mayúsculas, espacios ni guiones: `k7m2-qx9p` = `K7M2QX9P`.
- Solo funciona el último código enviado.
- Tras **5 intentos fallidos** para un documento (`GUARDIAN_INVITATION_MAX_ATTEMPTS`), el código se anula.
- Si vence o se anula, el colegio lo reenvía con `POST /api/guardians/:id/invitation`. También se envía uno nuevo cuando el
  colegio cambia el correo de una persona que aún no tiene cuenta.
- El correo incluye un botón a `<GUARDIAN_PORTAL_URL>/registro`.

### `POST /invitation/validate` (público)

Comprueba el código y devuelve a quién corresponde, para mostrarlo antes de pedir la contraseña.

```json
// Petición
{ "document": "45678912", "code": "K7M2QX9P" }

// 200
{
  "status": true,
  "data": {
    "name": "María Torres Díaz",
    "email": "maria.torres@correo.com",
    "documentType": "DNI",
    "document": "45678912",
    "school": "Colegio San Martín",
    "expiresAt": "2026-12-14T15:30:00.000Z"
  }
}
```

| Código | Cuándo |
|---|---|
| 400 | Falta `document` o `code`, o la combinación es incorrecta (cuenta como intento fallido). |
| 410 | El código expiró, o la persona ya no está vinculada a ningún alumno. |

### `POST /account` (público)

Vuelve a validar documento + código y crea la cuenta. El usuario toma del tutor su nombre, correo, teléfono, documento
y colegio, y recibe el rol `GUARDIAN`. El código queda usado y el `appStatus` del tutor pasa a `INSTALLED`.

```json
// Petición
{ "document": "45678912", "code": "K7M2QX9P", "password": "unaClaveSegura", "confirmPassword": "unaClaveSegura" }

// 201
{ "status": true, "data": { "email": "maria.torres@correo.com" } }
```

| Código | Cuándo |
|---|---|
| 400 | Contraseña de menos de 8 caracteres, `confirmPassword` distinta, o documento / código incorrecto. |
| 409 | Ya existe una cuenta con ese correo o documento. |
| 410 | El código expiró o ya fue utilizado. |

Después, el padre inicia sesión con el **correo** que se le mostró y su contraseña.

## 2. Sesión

| Método | Ruta | |
|---|---|---|
| POST | `/login` | `{ "email", "password" }`. Crea la cookie httpOnly `guardian_session`. |
| POST | `/logout` | Cierra la sesión y borra la cookie. |

La sesión dura **30 días** (`GUARDIAN_SESSION_TTL_DAYS`) y **se renueva con el uso**: al usar cualquier ruta del portal
vuelve a tener 30 días, y la respuesta trae la cookie con el nuevo vencimiento (como máximo una vez por minuto). Solo
vence si el padre no abre la app en 30 días. La sesión del panel no cambia (`SESSION_TTL_HOURS`, sin renovación).

```json
// POST /login → 200
{
  "status": true,
  "data": {
    "expiresAt": "2027-01-10T15:00:00.000Z",
    "user": { "id": "…", "email": "maria.torres@correo.com", "name": "María Torres Díaz", "roleId": "…", "role": "GUARDIAN", "schoolId": "…", "school": { "id": "…", "name": "Colegio San Martín", "slug": "san-martin" }, "status": 1, "lastLoginAt": null }
  }
}
```

| Código | Cuándo |
|---|---|
| 401 | Credenciales inválidas. |
| 403 | La cuenta no está activa, o no es de tutor (los usuarios del panel no entran aquí). |
| 423 | Cuenta bloqueada temporalmente por intentos fallidos. |

### Recuperar la contraseña (público)

| Método | Ruta | |
|---|---|---|
| POST | `/password/forgot` | `{ "email" }`. Envía un enlace a `<GUARDIAN_PORTAL_URL>/recuperar#token=<token>`. Responde lo mismo exista o no el correo. |
| POST | `/password/validate` | `{ "token" }`. Devuelve `{ name, email, expiresAt }` para mostrarlo antes de pedir la contraseña. |
| POST | `/password/reset` | `{ "token", "password", "confirmPassword" }`. Cambia la contraseña. |

- El enlace vence en **60 minutos** (`GUARDIAN_PASSWORD_RESET_TTL_MINUTES`), sirve una sola vez y solo funciona el último
  que se envió. Si se pide otro antes de 1 minuto, no se reenvía.
- El token va en el fragmento (`#token=`), así que el navegador no lo envía a ningún servidor: la página lo lee con
  `location.hash` y lo manda en el body.
- Al cambiarla se desbloquea la cuenta y **se cierran todas sus sesiones**.
- Solo funciona con cuentas de tutor activas.

| Código | Cuándo |
|---|---|
| 400 | Falta `email` / `token`, contraseña de menos de 8 caracteres o `confirmPassword` distinta. |
| 404 | El enlace no existe. |
| 410 | El enlace ya se usó, venció, o la cuenta no está activa. |
| 502 | No se pudo enviar el correo (`/password/forgot`). Se puede reintentar enseguida. |
| 503 | Falta configurar `GUARDIAN_PORTAL_URL` en el servidor (`/password/forgot`). |

Separación del panel del colegio:

- Los tutores reciben 403 en `/api/auth/login`, y los usuarios del panel en `/login` del portal.
- Cada web usa su propia cookie (`session` y `guardian_session`), así que ambas sesiones pueden convivir en el mismo navegador.
- Una sesión del portal no sirve en las rutas del panel, ni al revés.
- Clientes que no son navegador pueden enviar `Authorization: Bearer <token>`.
- El frontend debe enviar las peticiones con credenciales (`credentials: 'include'` / `withCredentials: true`).

## 3. Perfil

### `GET /me`

```json
{
  "status": true,
  "data": {
    "guardianId": "…",
    "userId": "…",
    "name": "María Torres Díaz",
    "email": "maria.torres@correo.com",
    "phone": "+51987654321",
    "documentTypeId": "…",
    "documentType": "DNI",
    "document": "45678912",
    "school": { "id": "…", "name": "Colegio San Martín", "phone": "014567890", "address": "Av. Los Olivos 123", "codeValidity": "UNTIL_18H" },
    "receivesPhotos": true,
    "imageUseAuthorized": false,
    "biometricConsent": true,
    "biometricConsentAt": "2026-12-11T15:30:00.000Z",
    "hasFaceEnrollment": true,
    "appStatus": "INSTALLED"
  }
}
```

`school.phone` es el teléfono del colegio, para que el padre pueda llamar (por ejemplo, si olvidó su contraseña o hay
un problema con un recojo). `school.codeValidity` es la vigencia de los códigos de recojo (§7): `UNTIL_18H` o `FOUR_HOURS`.

### `PUT /me`

Solo se cambian los campos enviados: `name`, `email`, `phone`, `receivesPhotos`, `biometricConsent` e
`imageUseAuthorized`. Los demás se ignoran (el documento solo lo cambia el colegio). `phone: null` o `""` lo borra.
**El correo también es el login**: si cambia, el padre inicia sesión con el nuevo. Devuelve el perfil actualizado.
Los booleanos aceptan `true`/`false` (también `"true"`/`"false"` y `1`/`0`).

```json
{ "biometricConsent": true, "imageUseAuthorized": false }
```

#### Autorizaciones

| Opción en pantalla | Campo | |
|---|---|---|
| Autorizo el registro y uso de mi rostro (dato biométrico) para el recojo de mis hijos. | `biometricConsent` | **Necesaria para registrar su rostro.** |
| Autorizo que mi foto aparezca en los avisos de salida que reciben los otros tutores. | `imageUseAuthorized` | Opcional. Por defecto `false`. |

- `biometricConsent: true` guarda la fecha de la autorización (`biometricConsentAt`, en BD `Guardian.consentSignedAt`).
  El consentimiento que el colegio registra al enrolar el rostro también queda guardado aquí.
- `biometricConsent: false` retira la autorización y **elimina su enrolamiento facial y todas sus plantillas**. Para
  volver a usar el reconocimiento facial, debe autorizar de nuevo y el colegio debe volver a enrolarlo.
- Sin `imageUseAuthorized`, los avisos de salida de un recojo hecho por esta persona se envían sin foto, aunque el
  colegio muestre fotos y el tutor que recibe el aviso tenga `receivesPhotos = true`.
- `receivesPhotos` es la preferencia contraria: si el tutor quiere recibir fotos en los avisos de salida.

| Código | Cuándo |
|---|---|
| 400 | Datos inválidos (correo o teléfono mal formado, nombre vacío o de más de 120 caracteres). |
| 409 | El correo ya pertenece a otra cuenta. |

## 4. Personas que pueden recoger a los alumnos

### `GET /students`

Alumnos activos a los que el usuario está vinculado (vínculos no revocados ni vencidos). `canManage` indica si es su
**tutor** y, por lo tanto, puede gestionar quién lo recoge.

```json
{
  "status": true,
  "data": [
    { "studentId": "…", "firstName": "Lucía", "lastName": "Torres Ramos", "type": "TUTOR", "relationship": "Madre", "canManage": true }
  ]
}
```

Las tres rutas siguientes solo funcionan para alumnos con `canManage = true`. Para cualquier otro responden 404.

### `GET /students/:studentId/guardians`

Tutores y adultos autorizados del alumno: primero los tutores y luego los autorizados, cada grupo por nombre. La
respuesta es la misma que `GET /api/students/:id/guardians` del panel (`type`, `name`, `document`, `email`, `phone`,
`relationship`, `canPickUp`, `validUntil`, `expired`, `hasAccount`, …).

### `POST /students/:studentId/guardians`

Agrega una persona que puede recoger al alumno.

```json
// Petición
{
  "name": "Jorge Ramírez Soto",
  "documentTypeId": "…",
  "document": "41234567",
  "email": "jorge.ramirez@correo.com",
  "phone": "+51987654321",
  "relationship": "Tío",
  "validUntil": "2026-12-31"
}

// 201
{ "status": true, "data": { "id": "…", "invitationSent": true } }
```

- Obligatorios: `name`, `documentTypeId` (de `GET /api/document-types`), `document` (con la longitud de su tipo),
  `email` y `relationship`. Opcionales: `phone` y `validUntil` (`YYYY-MM-DD`, no pasada; sin ella no vence).
- La persona queda siempre como adulto autorizado (`AUTHORIZED`): puede recoger (`canPickUp = true`) y no recibe avisos.
- Si la persona es nueva en el colegio, recibe su código de invitación (`invitationSent`: `true` enviado, `false` falló,
  `null` no hacía falta).
- Si el colegio ya tiene a esa persona (mismo documento), se vincula **tal cual**: sus datos no cambian con los enviados
  y no se le envía código.

| Código | Cuándo |
|---|---|
| 400 | Datos inválidos, tipo de documento inexistente o documento con longitud incorrecta. |
| 404 | El alumno no existe o el usuario no es su tutor. |
| 409 | La persona ya está registrada para el alumno, o su documento existe en el colegio con otro tipo. |

### `DELETE /students/:studentId/guardians/:guardianId`

Quita a un adulto autorizado: deja de poder recoger al alumno. La persona y su historial se conservan. **A los tutores
solo los quita el colegio** (403).

| Código | Cuándo |
|---|---|
| 403 | La persona es un tutor. |
| 404 | El alumno no existe, el usuario no es su tutor, o la persona no está vinculada al alumno. |

## 5. Registro del rostro (enrolamiento facial)

El body es el mismo que el de `POST /api/enrollments`, pero **sin `person`**, porque la persona la fija la ruta. Lleva
`consent` (o `consentAt`), `engine`, `parametersVersion` y `poses`, con las 3 poses y sus descriptores. Si la persona ya
tiene enrolamiento, se reemplaza. Responde `201 { id, created: true }` al crearlo y `200 { id, created: false }` al
reemplazarlo.

| Método | Ruta | Quién | |
|---|---|---|---|
| PUT | `/me/enrollment` | El tutor, su propio rostro. | Si ya dio `biometricConsent` en `PUT /me`, no hace falta reenviar `consent`; si lo envía, queda registrado. |
| PUT | `/students/:studentId/guardians/:guardianId/enrollment` | El tutor del alumno. | Solo para adultos autorizados (`AUTHORIZED`) **sin cuenta propia**. El body debe traer el consentimiento de esa persona. |

Un tutor no puede registrar el rostro de otro tutor, porque cada uno registra el suyo. Un adulto autorizado con cuenta
también registra su rostro él mismo.

Para calcular los descriptores, la app necesita los parámetros faciales: `GET /api/face-parameters` (y
`/api/face-parameters/:version`) acepta también la sesión del portal (`guardian_session` o Bearer). Solo lectura.

## 6. Estado del alumno

### `GET /students/:studentId/status`

Para cualquier tutor o adulto autorizado con vínculo vigente.

```json
{
  "status": true,
  "data": {
    "student": { "id": "…", "firstName": "Lucía", "lastName": "Torres Ramos", "grade": "3°", "section": "A" },
    "date": "2026-12-11",
    "entryTime": "07:45",
    "exitTime": "13:30",
    "arrivalTime": "07:38",
    "status": "PICKED_UP",
    "statusLabel": "Recogido",
    "pickupPersons": [
      { "guardianId": "…", "name": "María Torres Díaz", "relationship": "Madre", "type": "TUTOR", "hasFaceEnrollment": true },
      { "guardianId": "…", "name": "Jorge Ramírez Soto", "relationship": "Tío", "type": "AUTHORIZED", "hasFaceEnrollment": false }
    ],
    "pickup": {
      "pickupId": "…",
      "pickedUpBy": "Jorge Ramírez Soto",
      "guardianId": "…",
      "relationship": "Tío",
      "occurredAt": "2026-12-11T18:42:00.000Z",
      "time": "13:42",
      "photoUrl": "https://…",
      "recognition": {
        "answer": "CONFIRMED",
        "recognized": true,
        "note": null,
        "answeredAt": "2026-12-11T18:50:00.000Z",
        "alert": null,
        "canAnswer": true,
        "canDispute": true
      }
    }
  }
}
```

- `entryTime` / `exitTime`: hora de entrada (la más temprana) y de salida (la más tardía) de los horarios activos del
  aula del alumno que aplican hoy. Son `null` si hoy no tiene clases.
- `arrivalTime`: hora de su llegada de hoy, si se registró.
- `pickupPersons`: quiénes pueden recogerlo hoy (autorización vigente con `canPickUp`).

| `status` | `statusLabel` | Cuándo |
|---|---|---|
| `PICKED_UP` | Recogido | Ya fue recogido hoy (cualquier recojo que no sea `DENIED`). Viene `pickup`. |
| `PENDING_PICKUP` | Por recoger | Ya pasó `exitTime` y aún no lo recogen. |
| `IN_SCHOOL` | En colegio | Entre `entryTime` (o su llegada, si fue antes) y `exitTime`. |
| `OUT_OF_SCHEDULE` | Fuera de horario | Antes de la hora de entrada, o un día sin clases. |

`pickup.recognition` es la respuesta del usuario a **"¿lo reconoces?"** (ver rectificar, más abajo). También viene en
`/status/detail` y, resumida (`answer`, `answeredAt`), en `/history`:

| Campo | |
|---|---|
| `answer` | `CONFIRMED` (lo reconoce), `DISPUTED` (no lo reconoce) o `null` (aún no responde). `recognized` es lo mismo como booleano. |
| `alert` | Reporte que se creó para el colegio al responder que no: `status` `OPEN` / `RESOLVED`, y la nota del colegio al resolverlo. |
| `canAnswer` | Es tutor del alumno. Los adultos autorizados no responden. |
| `canDispute` | `canAnswer`, el colegio permite reportar (`disputeButtonEnabled`) y no hay un reporte abierto de ese recojo, salvo que el propio tutor lo haya corregido. Si es `false`, la app solo debe ofrecer "Sí". |

`pickup.photoUrl` es una URL temporal y sigue las mismas reglas que los avisos de salida: es `null` si no hay foto, si
venció, si el colegio no muestra fotos (`notificationShowsPhoto`) o si quien recogió es un tutor que no dio
`imageUseAuthorized` (salvo que sea el mismo usuario).

### `GET /students/:studentId/status/detail`

Detalle del recojo de hoy. Responde 404 si aún no lo recogen.

```json
{
  "status": true,
  "data": {
    "pickupId": "…",
    "code": "RET-20261211-000042",
    "student": { "id": "…", "firstName": "Lucía", "lastName": "Torres Ramos", "grade": "3°", "section": "A" },
    "pickedUpBy": "Jorge Ramírez Soto",
    "guardianId": "…",
    "relationship": "Tío",
    "occurredAt": "2026-12-11T18:42:00.000Z",
    "time": "13:42",
    "method": "FACE",
    "validation": "STATION",
    "validationLabel": "En estación",
    "station": { "id": "…", "name": "Puerta principal", "code": "EST-01" },
    "school": "Colegio San Martín"
  }
}
```

| `validation` | `validationLabel` | `method` del recojo |
|---|---|---|
| `STATION` | En estación | `FACE` (reconocimiento facial en una estación) |
| `CODE` | Por código | `CODE` (código de recojo temporal) |
| `MANUAL` | Manual | `NATIONAL_ID`, `MANUAL` o `UNACCOMPANIED` (lo registró el personal de puerta) |

`relationship` es `null` cuando quien recogió no es un tutor ni un adulto autorizado del alumno (por ejemplo, con
código temporal). `station` es `null` si el recojo no se registró en una estación.

### `POST /students/:studentId/pickups/:pickupId/rectify`

Solo tutores. El tutor confirma si quien recogió al alumno estaba autorizado.

```json
// Petición
{ "authorized": false, "note": "No conozco a esta persona" }

// 200
{ "status": true, "data": { "pickupId": "…", "authorized": false, "alertId": "…" } }
```

- `authorized: false` crea una alerta `GUARDIAN_DISPUTED` para el colegio, vinculada al recojo. El colegio la ve con la
  foto en `GET /api/alerts` y la cierra con `PUT /api/alerts/:id/resolve`. Solo si el colegio tiene
  `disputeButtonEnabled`; si no, responde 403. Si ya hay una alerta pendiente para ese recojo, responde 409.
- `authorized: true` se acepta **aunque haya una alerta pendiente**, la haya creado este tutor u otro. La alerta sigue
  abierta, porque solo la cierra el colegio, y muestra la respuesta en `corrections` de `GET /api/alerts` ("Ana Quispe indicó
  después que sí conoce a la persona"). El tutor que reportó conserva su `alertId`.
- Si el tutor que corrigió su reporte vuelve a responder `false`, se mantiene la misma alerta, no se crea otra.
- La respuesta se guarda en `PickupReview` (una por tutor y recojo) y se devuelve en `recognition` de `/status`,
  `/status/detail` e `/history`.
- También queda en el aviso de salida del tutor (`response`), que además se marca como leído.

## 7. Código de recojo temporal

Sirve cuando ninguna de las personas autorizadas puede recoger al alumno.

### `POST /students/:studentId/pickup-codes`

```json
// Petición
{ "recipientName": "Rosa Quispe Huamán", "recipientDocumentTypeId": "…", "recipientDocument": "43218765" }

// 201
{ "status": true, "data": { "id": "…", "code": "K7M2QX9P", "recipientName": "Rosa Quispe Huamán", "recipientDocument": "43218765", "expiresAt": "2026-12-12T02:00:00.000Z" } }
```

- **Vence según `codeValidity` del colegio:** `FOUR_HOURS`, 4 horas después de crearlo; `UNTIL_18H` (por defecto), a las
  18:00 de Lima de ese día. Con `UNTIL_18H`, desde las 18:00 responde **422** `Los códigos de hoy vencieron a las 18:00. Crea uno mañana.`
- Es para una persona concreta. El código solo se devuelve aquí, porque se guarda su hash: el padre
  se lo comparte a esa persona.
- Respeta la configuración del colegio:
  - `codeEnabled`: si es `false`, responde 403.
  - `codeIssuer`: con `PRIMARY_GUARDIANS` solo los tutores pueden generarlo; con `ALL_GUARDIANS`, cualquiera vinculado al alumno.
  - `codesPerStudentPerDay`: máximo de códigos por alumno y día; al superarlo responde 409.
- En la puerta:
  1. `POST /api/pickups/code/validate { code }` devuelve el alumno y la persona (nombre y documento) para verificar su
     identidad. No consume el código.
  2. `POST /api/pickups` con `method: "CODE"` y `pickupCode` registra el recojo y **desactiva el código** (`USED`).
     Si el código ya se usó, venció o es de otro alumno, el recojo se rechaza.

### `GET /students/:studentId/pickup-codes`

Códigos del alumno de los últimos 30 días, del más reciente al más antiguo. Filtro opcional `?status=VALID`. **El
código en sí no se devuelve** (solo se guarda su hash): la app debe guardarlo al crearlo si quiere mostrarlo de nuevo.

```json
{
  "status": true,
  "data": [
    {
      "id": "…",
      "recipientName": "Rosa Quispe Huamán",
      "recipientDocumentTypeId": "…",
      "recipientDocumentType": "DNI",
      "recipientDocument": "43218765",
      "requestedBy": { "guardianId": "…", "name": "María Torres Díaz" },
      "createdByMe": true,
      "createdAt": "2026-12-11T14:00:00.000Z",
      "expiresAt": "2026-12-12T02:00:00.000Z",
      "status": "VALID",
      "usedAt": null,
      "pickupId": null,
      "canRevoke": true
    }
  ]
}
```

`status`: `VALID`, `USED` (con `usedAt` y `pickupId`), `EXPIRED` (un `VALID` ya vencido se devuelve así) o `REVOKED`.

### `DELETE /students/:studentId/pickup-codes/:codeId`

Anula un código vigente: deja de servir en la puerta (`REVOKED`) y ya no cuenta para `codesPerStudentPerDay`. Los
tutores pueden anular cualquiera del alumno; los demás, solo los que generaron. Devuelve el código actualizado.

| Código | Cuándo |
|---|---|
| 403 | No es tutor y el código lo generó otra persona. |
| 404 | El alumno o el código no existen, o no hay vínculo vigente. |
| 409 | El código ya se usó, venció o fue anulado. |

## 8. Notificaciones push (Web Push)

La app (PWA) recibe los avisos por **Web Push** (VAPID). Flujo:

1. `GET /push/public-key` (público) → `{ "enabled": true, "publicKey": "BEl…" }`.
2. En el navegador: `registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: publicKey })`.
3. `POST /push/subscriptions` con `subscription.toJSON()`:
   ```json
   { "endpoint": "https://fcm.googleapis.com/fcm/send/…", "keys": { "p256dh": "…", "auth": "…" } }
   ```
   Responde `201 { id, appStatus: "NOTIFICATIONS_ENABLED" }`. Si el endpoint ya existe se actualiza (y pasa a este
   usuario). Cada navegador o dispositivo es una suscripción.
4. Al desactivar notificaciones o cerrar sesión: `DELETE /push/subscriptions { "endpoint" }` (sin `endpoint` quita todas).
   Sin suscripciones, `appStatus` vuelve a `INSTALLED`.

Otros: `GET /push/subscriptions` (dispositivos suscritos) y `POST /push/test` (envía una notificación de prueba; 409 si no
llegó a ningún dispositivo).

**Qué se envía.** El service worker recibe un JSON:

```json
{
  "title": "Salida del colegio",
  "body": "Jorge Ramírez Soto recogió a Lucía Torres Ramos a las 13:42. ¿Lo reconoces?",
  "url": "/alumnos/<studentId>",
  "tag": "exit-<notificationId>",
  "data": { "notificationId": "…", "type": "EXIT", "studentId": "…", "pickupId": "…", "askRecognition": true }
}
```

| `type` | Cuándo | Destinatarios |
|---|---|---|
| `EXIT` | Se registra un recojo con `guardianNotified = true`. | Tutores con `receivesNotifications`. |
| `UNAUTHORIZED_ALERT` | Se registra un recojo `DENIED` con `guardianNotified = true`. | Tutores con `receivesNotifications`. |
| `REMINDER` | El alumno sigue sin ser recogido (ver [recordatorios-recojo.md](recordatorios-recojo.md)). | Tutores con `receivesNotifications`. |

Cada aviso se guarda en `Notification` (`delivered`, `channel = WEB_PUSH`, o `undeliveredReason` si no se pudo:
`Sin notificaciones activadas en la app`, `Web Push no configurado`, `Suscripción vencida`…). Las suscripciones que el
servicio push da por vencidas (404 / 410) se borran solas. Los avisos se envían tras guardar el recojo o el
recordatorio; los no entregados siguen visibles en `/notifications`.

## 9. Mensajes, historial, intentos no autorizados y recordatorios

### `GET /notifications`

Mensajes del usuario, del más reciente al más antiguo. Filtros: `studentId`, `type` (`EXIT`, `UNAUTHORIZED_ALERT`,
`REMINDER`, `ARRIVAL`), `unread` (`true` / `false`), `page`, `pageSize`.

```json
{
  "status": true,
  "data": {
    "items": [
      {
        "id": "…",
        "type": "EXIT",
        "title": "Salida del colegio",
        "body": "Jorge Ramírez Soto recogió a Lucía Torres Ramos a las 13:42. ¿Lo reconoces?",
        "student": { "id": "…", "firstName": "Lucía", "lastName": "Torres Ramos" },
        "pickupId": "…",
        "attemptNumber": 1,
        "sentAt": "2026-12-11T18:42:05.000Z",
        "delivered": true,
        "channel": "WEB_PUSH",
        "undeliveredReason": null,
        "withPhoto": true,
        "read": false,
        "openedAt": null,
        "response": null,
        "respondedAt": null
      }
    ],
    "pagination": { "page": 1, "pageSize": 10, "total": 1, "totalPages": 1 },
    "unread": 1
  }
}
```

`unread` cuenta todos los no leídos, sin filtros (para el globo de la campana).

| Método | Ruta | |
|---|---|---|
| PUT | `/notifications/:id/read` | Marca un mensaje como leído (se guarda la primera vez). Devuelve el mensaje. |
| PUT | `/notifications/read-all` | `{ "studentId"? }`. Marca todos (o los de un alumno). Devuelve `{ updated }`. |

### `GET /messages`

Mensajes que escribe el colegio (a todo el colegio o a un aula). Solo los reciben los **tutores**. Del más reciente al más
antiguo, con `page` y `pageSize`. Van aparte de `/notifications`, y su `unread` también se cuenta aparte.

```json
{
  "status": true,
  "data": {
    "items": [
      { "id": "…", "title": "Reunión de padres", "body": "…", "sentBy": "Ana Quispe", "audience": "Todo el colegio", "sentAt": "…", "readAt": null }
    ],
    "pagination": { "page": 1, "pageSize": 10, "total": 1, "totalPages": 1 },
    "unread": 1
  }
}
```

- `audience`: "Todo el colegio" o el nombre del aula. `sentBy` es `null` si la cuenta de quien lo envió ya no existe.
- `body` es texto plano y conserva los saltos de línea.
- `POST /messages/:id/read` lo marca como leído, solo para este tutor, y lo devuelve. Repetirlo no da error.
- Si el colegio elimina el mensaje, desaparece de la lista y `/read` responde 404.
- Notificación push: `data: { type: "SCHOOL_MESSAGE", schoolMessageId }`, con `url: "/"` y el texto recortado a 200 caracteres.

### `GET /students/:studentId/history`

Recojos del alumno (sin los `DENIED`), del más reciente al más antiguo, paginados (`{ items, pagination }`). Filtros:
`dateFrom`, `dateTo` (`YYYY-MM-DD`, incluidos), `page`, `pageSize`. Cada recojo trae `code`, `date`, `time`, `status`,
`pickedUpBy`, `relationship`, `method`, `validation` / `validationLabel`, `station`, `photoUrl` (mismas reglas que en
`/status`) y `recognition: { answer, answeredAt }` del usuario.

### `GET /students/:studentId/history/days`

Historial **por día**, con la entrada y los recojos. Mismos filtros que `/history`, pero `page` / `pageSize` cuentan
días. Sin fechas devuelve los últimos 30 días (con `pageSize=30` caben en una página).

```json
{
  "date": "2026-12-22",
  "arrival": { "time": "07:45", "occurredAt": "2026-12-22T12:45:00.000Z", "droppedOffBy": "Rosa Ramos", "method": "QR", "station": null },
  "pickups": [ { "pickupId": "…", "time": "13:42", "pickedUpBy": "Jorge Ramírez Soto", "…": "igual que en /history" } ]
}
```

- `arrival`: primera entrada del día; `null` si no se registró. `droppedOffBy` puede ser `null`.
- `pickups`: del más reciente al más antiguo, sin los `DENIED`; `[]` si nadie registró la salida.
- Los días sin entrada ni recojo no aparecen.

### `GET /students/:studentId/unauthorized-attempts`

**Solo tutores.** Recojos que el colegio rechazó (`DENIED`): alguien intentó recoger al alumno y no se le permitió.
Mismos filtros y paginación que `/history`. Cada intento trae `attemptedBy`, `method`, `validationLabel`, `reason` (lo que
anotó la puerta), `station` y `photoUrl`.

### `GET /students/:studentId/reminders`

Recordatorios de recojo del alumno en un día (`?date=YYYY-MM-DD`, por defecto hoy).

```json
{
  "status": true,
  "data": {
    "student": { "id": "…", "firstName": "Lucía", "lastName": "Torres Ramos", "grade": "3°", "section": "A" },
    "date": "2026-12-11",
    "settings": { "enabled": true, "pickupWindowMinutes": 30, "firstAfterMinutes": 30, "intervalMinutes": 30, "total": 3 },
    "exitTime": "13:00",
    "firstReminderTime": "14:00",
    "onMyWay": [
      { "guardianId": "…", "name": "Lucía Rojas", "relationship": "Madre", "byMe": false, "respondedAt": "2026-12-11T19:05:00.000Z", "time": "14:05", "pausedUntil": "2026-12-11T19:35:00.000Z" }
    ],
    "items": [
      { "attemptNumber": 1, "total": 3, "sentAt": "2026-12-11T19:00:00.000Z", "time": "14:00", "receivedByMe": true, "notificationId": "…", "delivered": true, "read": false }
    ]
  }
}
```

- `items`: uno por número de recordatorio, lo haya recibido o no el usuario (`receivedByMe`; solo reciben los tutores con
  `receivesNotifications`).
- `exitTime` y `firstReminderTime` solo se calculan para hoy; `firstReminderTime` es `null` si el colegio no envía
  recordatorios o el alumno no tiene clases.
- `onMyWay`: quiénes respondieron "Ya voy en camino" ese día, cada uno con su última respuesta; `[]` si nadie.
  `pausedUntil` es hasta cuándo esa respuesta pausa los recordatorios.

### `POST /students/:studentId/reminders/on-my-way`

Responde "Ya voy en camino" al recordatorio de hoy. Sin cuerpo; devuelve la respuesta guardada, con la forma de un
elemento de `onMyWay`.

- Pausa los recordatorios **30 minutos** para **todos** los tutores del alumno. Si después sigue sin ser recogido, se
  reanudan (ver [recordatorios-recojo.md](recordatorios-recojo.md) §3).
- El colegio lo ve en las notas de `GET /api/pickups/uncollected`.
- Se puede repetir: cada respuesta empieza otra pausa de 30 minutos. No se puede deshacer.
- 409 si el usuario no recibió hoy un recordatorio de ese alumno, o si ya fue recogido.

## Configuración

| Variable | Por defecto | |
|---|---|---|
| `GUARDIAN_PORTAL_URL` | `http://localhost:5174` (desarrollo) | Dominio de la web de padres, con `https://`; los correos enlazan a `/registro` y `/recuperar`. **Obligatoria en producción.** |
| `GUARDIAN_INVITATION_TTL_HOURS` | `72` | Vigencia del código de invitación. |
| `GUARDIAN_INVITATION_MAX_ATTEMPTS` | `5` | Intentos fallidos antes de anular el código. |
| `GUARDIAN_AUTH_COOKIE_NAME` | `guardian_session` | Cookie de sesión del portal. |
| `GUARDIAN_SESSION_TTL_DAYS` | `30` | Días que dura la sesión del portal desde su último uso. |
| `GUARDIAN_PASSWORD_RESET_TTL_MINUTES` | `60` | Vigencia del enlace para recuperar la contraseña. |
| `WEB_PUSH_PUBLIC_KEY` / `WEB_PUSH_PRIVATE_KEY` | | Claves VAPID. Se generan una sola vez con `npx web-push generate-vapid-keys`. Sin ellas los avisos se guardan pero no se envían. |
| `WEB_PUSH_SUBJECT` | `mailto:<MAIL_SENDER_EMAIL>` | Contacto (`mailto:` o `https:`) para los servicios push. |
| `CORS_ORIGINS` | | Debe incluir el dominio de la web de padres. |

Base de datos (con `npm run db:migrate` o los scripts de `src/db/sql/dev/`):

- `20261211000000-add-guardian-account`: agrega a `Guardian` las columnas `email`, `userId`, `invitationCodeHash`,
  `invitationExpiresAt` e `invitationFailedAttempts`, y crea el rol `GUARDIAN`.
- `20261212000000-pickup-code-recipient-document`: en `PickupCode`, `recipientNationalId` (solo DNI) pasa a
  `recipientDocument` + `recipientDocumentTypeId`.
- `20261215000000-guardian-app-messaging`: crea `PushSubscription`, `PickupReview` y `PasswordReset`, agrega
  `Notification.channel` y copia a `PickupReview` las respuestas ya guardadas en los avisos de salida.
- `20261230000000-create-school-message`: crea `SchoolMessage` y `SchoolMessageRecipient`.

## Limitaciones

- `User.email` y `User.document` son únicos en todo el sistema. Una persona que es tutor en dos colegios, o que también es
  personal del colegio con el mismo correo o documento, solo puede tener una cuenta: la segunda recibe 409.
- Los tutores registrados antes de este cambio no tienen correo: el colegio debe agregárselo
  (`PUT /api/guardians/:id` con `email`), y en ese momento se les envía su código.
