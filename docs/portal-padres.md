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
Perfil (/me) · sus alumnos (/students) · quién los recoge (/students/:id/guardians)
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

```json
// POST /login → 200
{
  "status": true,
  "data": {
    "expiresAt": "2026-12-12T03:00:00.000Z",
    "user": { "id": "…", "email": "maria.torres@correo.com", "name": "María Torres Díaz", "roleId": "…", "role": "GUARDIAN", "schoolId": "…", "school": { "id": "…", "name": "Colegio San Martín", "slug": "san-martin" }, "status": 1, "lastLoginAt": null }
  }
}
```

| Código | Cuándo |
|---|---|
| 401 | Credenciales inválidas. |
| 403 | La cuenta no está activa, o no es de tutor (los usuarios del panel no entran aquí). |
| 423 | Cuenta bloqueada temporalmente por intentos fallidos. |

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
    "school": { "id": "…", "name": "Colegio San Martín" },
    "receivesPhotos": true,
    "imageUseAuthorized": false,
    "appStatus": "INSTALLED"
  }
}
```

### `PUT /me`

Solo se cambian los campos enviados: `name`, `email`, `phone`, `receivesPhotos`, `imageUseAuthorized`. Los demás se
ignoran (el documento solo lo cambia el colegio). `phone: null` o `""` lo borra. **El correo también es el login**:
si cambia, el padre inicia sesión con el nuevo. Devuelve el perfil actualizado.

```json
{ "phone": "+51912345678", "receivesPhotos": false }
```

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

## Configuración

| Variable | Por defecto | |
|---|---|---|
| `GUARDIAN_PORTAL_URL` | `http://localhost:5174` (desarrollo) | Dominio de la web de padres; el correo enlaza a `/registro`. |
| `GUARDIAN_INVITATION_TTL_HOURS` | `72` | Vigencia del código de invitación. |
| `GUARDIAN_INVITATION_MAX_ATTEMPTS` | `5` | Intentos fallidos antes de anular el código. |
| `GUARDIAN_AUTH_COOKIE_NAME` | `guardian_session` | Cookie de sesión del portal. |
| `CORS_ORIGINS` | | Debe incluir el dominio de la web de padres. |

Base de datos: migración `20261211000000-add-guardian-account` (o el script `src/db/sql/dev/20261211000000-add-guardian-account.sql`).
Agrega a `Guardian` las columnas `email`, `userId`, `invitationCodeHash`, `invitationExpiresAt` e `invitationFailedAttempts`,
y crea el rol `GUARDIAN`.

## Limitaciones

- `User.email` y `User.document` son únicos en todo el sistema. Una persona que es tutor en dos colegios, o que también es
  personal del colegio con el mismo correo o documento, solo puede tener una cuenta: la segunda recibe 409.
- Los tutores registrados antes de este cambio no tienen correo: el colegio debe agregárselo
  (`PUT /api/guardians/:id` con `email`), y en ese momento se les envía su código.
