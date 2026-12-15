# Horarios (Schedules): endpoints

Referencia de la API de horarios de un colegio: qué hace cada endpoint, quién puede usarlo, qué recibe y qué devuelve.

Base: `/api/schedules`. Todas las rutas requieren `Authorization: Bearer <token>`.

---

## 1. Conceptos

### Qué es un horario

Un horario define la **hora de entrada (`startTime`) y de salida (`endTime`)** de un **nivel** (`PRESCHOOL`, `PRIMARY`, `SECONDARY`) de un colegio, en ciertos **días de la semana**. Con `level: "ALL"` (o `"TODOS"`) el horario es para **todos los niveles**.

Un aula puede tener varios horarios y un horario puede estar relacionado con varias aulas (tabla `ClassroomSchedule`). La relación se elige desde el aula: `scheduleIds` en `POST /api/classrooms` y `PUT /api/classrooms/:id` (ver [aulas-classrooms.md](aulas-classrooms.md)). Solo se pueden relacionar horarios del **mismo colegio** y del **mismo nivel** que el aula, o de nivel **`ALL`**. Un horario nuevo para el aula debe estar **activo**; uno ya relacionado se puede mantener aunque esté inactivo. Un horario nuevo se crea sin aulas.

Las relaciones **se mantienen** al desactivar, eliminar o vencer un horario. Solo se quitan solas cuando cambia el nivel del horario o del aula y deja de coincidir (las de un horario `ALL` nunca).

### Días de la semana (`days`)

- Lista de días en que aplica el horario: `MONDAY`, `TUESDAY`, `WEDNESDAY`, `THURSDAY`, `FRIDAY`, `SATURDAY`, `SUNDAY`.
- También se aceptan números: `1` = lunes … `7` = domingo. La respuesta siempre usa los nombres.
- **Por defecto, de lunes a viernes.**

### Permanente o temporal (`type`)

| Tipo | Cómo se crea | Comportamiento |
|---|---|---|
| `PERMANENT` | `type: "PERMANENT"`, o sin `type` ni `startDate` (**por defecto**) | Aplica siempre, en sus `days`. No lleva fechas. |
| `TEMPORARY` | `type: "TEMPORARY"` + `startDate` (y opcionalmente `endDate`), o solo `startDate` | Aplica solo entre `startDate` y `endDate` (inclusive), en sus `days`. Si no se envía `endDate`, dura un solo día (`endDate = startDate`). |

El campo `type` puede enviarse al crear y al actualizar:

- **`PERMANENT`:** el horario queda sin fechas. Si se envía junto con `startDate` o `endDate`, responde `400`. Al actualizar, borra las fechas que tuviera.
- **`TEMPORARY`:** requiere `startDate`. Al crear, `startDate` debe venir en el body. Al actualizar, puede venir en el body o estar ya guardada en el horario. Sin `startDate`, responde `400`.
- **Sin `type`:** lo deciden las fechas. Con `startDate` el horario es `TEMPORARY`; sin ella, `PERMANENT`.

Reglas de un horario temporal:

- `endDate` no puede ser una fecha pasada ni anterior a `startDate`.
- Al menos uno de los `days` debe caer dentro de las fechas. Por ejemplo, un horario solo para el sábado `2026-12-05` necesita `days: ["SATURDAY"]`, porque con el valor por defecto (lunes a viernes) responde 400.
- **Vencimiento:** cuando pasa su `endDate` (hora de Lima), el horario pasa a `INACTIVE` automáticamente (sus relaciones con las aulas se mantienen).

### Estados (`status`)

| Estado | Significado |
|---|---|
| `ACTIVE` | Horario vigente. |
| `IN_PROGRESS` | **Recojo en curso.** El horario está activo y la hora actual está entre `endTime` y `endTime + pickupTime`, en un día en que aplica. |
| `INACTIVE` | Desactivado, eliminado o temporal vencido. |

`IN_PROGRESS` no se guarda: se calcula con la hora de Lima en cada consulta. Ejemplo: con salida a las `13:00` y `pickupTime = 30`, el horario está `IN_PROGRESS` de 13:00 a 13:29 y vuelve a `ACTIVE` a las 13:30.

- `pickupTime` es un campo de la configuración del colegio (`/api/school-settings`): un entero de 0 a 720 minutos, 30 por defecto. Con 0 nunca hay `IN_PROGRESS`.
- Si el recojo pasa de la medianoche (por ejemplo, salida a las 23:50), cuenta para el día en que terminó la clase.
- **Mientras está `IN_PROGRESS`, el horario no se puede modificar, cambiar de estado ni eliminar** (responde `409`).

### Alcance por rol

| Rol | Colegio sobre el que trabaja |
|---|---|
| `SUPERADMIN` | El que indique con `schoolId` (obligatorio en listar y crear). |
| `APP_ADMIN` | Siempre el suyo. Si envía `schoolId`, se ignora. Un horario de otro colegio responde `404`. |
| `DOOR_STAFF` | El suyo. Solo puede listar. |

### Formatos

- Horas: `HH:MM` o `HH:MM:SS`, en formato de 24 h. La respuesta usa `HH:MM`. `startTime` debe ser anterior a `endTime`.
- Fechas: `yyyy-mm-dd`, día de Lima.

---

## 2. Resumen de endpoints

| Método | Ruta | Roles | Descripción |
|---|---|---|---|
| `GET` | `/api/schedules` | SUPERADMIN, APP_ADMIN, DOOR_STAFF | Listar horarios de un colegio (paginado, con filtros y total de aulas) |
| `GET` | `/api/schedules/:id` | SUPERADMIN, APP_ADMIN, DOOR_STAFF | Obtener un horario con sus aulas |
| `POST` | `/api/schedules` | SUPERADMIN, APP_ADMIN | Crear un horario |
| `POST` | `/api/schedules/bulk` | SUPERADMIN, APP_ADMIN | Crear varios horarios (todos o ninguno) |
| `PUT` | `/api/schedules/:id` | SUPERADMIN, APP_ADMIN | Actualizar un horario (parcial) |
| `PATCH` | `/api/schedules/:id/status` | SUPERADMIN, APP_ADMIN | Activar o desactivar un horario |
| `DELETE` | `/api/schedules/:id` | SUPERADMIN, APP_ADMIN | Eliminar un horario (lógico) |

Formato de las respuestas:

- **Éxito:** `{ "status": true, "data": ... }`. El listado paginado agrega `pagination`.
- **Error:** `{ "error": "mensaje" }`, con el código HTTP correspondiente.

### Objeto `ScheduleItem` (respuesta)

```json
{
  "id": "6f1c2a9e-1b2c-4d3e-8f90-123456789abc",
  "level": "PRIMARY",
  "school": "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d",
  "startTime": "07:45",
  "endTime": "13:00",
  "days": ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY"],
  "type": "PERMANENT",
  "startDate": null,
  "endDate": null,
  "status": "ACTIVE"
}
```

| Campo | Tipo | Descripción |
|---|---|---|
| `id` | uuid | Id del horario |
| `level` | `PRESCHOOL` \| `PRIMARY` \| `SECONDARY` \| `ALL` | Nivel (`ALL` = todos los niveles) |
| `school` | uuid | Id del colegio |
| `startTime` / `endTime` | `HH:MM` | Entrada / salida |
| `days` | string[] | Días en que aplica, ordenados de lunes a domingo |
| `type` | `PERMANENT` \| `TEMPORARY` | Permanente o temporal |
| `startDate` / `endDate` | `yyyy-mm-dd` \| null | Fechas del horario temporal (`null` si es permanente) |
| `status` | `ACTIVE` \| `IN_PROGRESS` \| `INACTIVE` | Estado actual |

---

## 3. Endpoints

### 3.1 `GET /api/schedules`: listar

Devuelve los horarios de un colegio, **paginados** y ordenados por nivel y hora de entrada. Antes de responder, desactiva los horarios temporales vencidos de ese colegio.

**Query params** (todos opcionales, salvo `schoolId` para el SUPERADMIN):

| Param | Ejemplo | Descripción |
|---|---|---|
| `schoolId` | `0a1b…` | Obligatorio solo para SUPERADMIN. Los demás roles lo tienen ignorado. |
| `level` | `PRIMARY` | Nivel exacto |
| `startTime` | `07:00` | **Inicio del rango:** horarios que empiezan a esa hora o después (inclusive) |
| `endTime` | `14:00` | **Fin del rango:** horarios que terminan a esa hora o antes (inclusive) |
| `day` | `MONDAY` o `MONDAY,FRIDAY` | Horarios que aplican en **alguno** de esos días (nombres o `1`–`7`) |
| `type` | `TEMPORARY` | `PERMANENT` o `TEMPORARY` |
| `status` | `IN_PROGRESS` | `ACTIVE`, `IN_PROGRESS`, `INACTIVE` o `ALL`. **Sin enviar:** los activos (`ACTIVE` + `IN_PROGRESS`) |
| `page` | `1` | Página, desde 1. Por defecto `1`. |
| `pageSize` | `10` | Tamaño de página. Por defecto `10`, máximo `100`. |

`startTime` y `endTime` forman un rango: con los dos se obtienen los horarios que caben completos dentro de la franja. Con solo uno, el otro extremo queda abierto.

**Ejemplo:**

```
GET /api/schedules?level=PRIMARY&startTime=07:00&endTime=14:00&day=MONDAY&page=1&pageSize=20
```

**Respuesta `200`:**

```json
{
  "status": true,
  "data": [ { "id": "…", "level": "PRIMARY", "startTime": "07:45", "classroomCount": 3, "…": "…" } ],
  "pagination": { "page": 1, "pageSize": 20, "total": 4, "totalPages": 1 }
}
```

**Respuestas:**

| Código | Cuándo |
|---|---|
| `200` | `data`: `ScheduleItem[]`, cada uno con `classroomCount` (total de aulas relacionadas), más `pagination` |
| `400` | `schoolId` faltante o inválido (SUPERADMIN), o filtro o paginación inválidos (`level`, hora, `day`, `type`, `status`, `page`, `pageSize`) |
| `401` | Sin token o token inválido |
| `403` | Rol sin permiso o cuenta sin colegio asignado |

---

### 3.1.1 `GET /api/schedules/:id`: obtener

Devuelve un horario (en cualquier estado) como `ScheduleItem`, más `classroomCount` y `classrooms`: las aulas relacionadas, ordenadas por nombre (`id`, `name`, `level`, `grade`, `section`, `status`, `statusLabel`). Un horario de otro colegio responde `404` (salvo para SUPERADMIN).

### 3.2 `POST /api/schedules`: crear

Crea un horario, sin aulas. Las aulas se relacionan con el horario desde el aula (`scheduleIds`).

**Body:**

| Campo | Obligatorio | Descripción |
|---|---|---|
| `schoolId` | Solo SUPERADMIN | APP_ADMIN siempre crea en su colegio |
| `level` | Sí | `PRESCHOOL`, `PRIMARY`, `SECONDARY` o `ALL` (todos los niveles; también `TODOS`) |
| `startTime` | Sí | `HH:MM` |
| `endTime` | Sí | `HH:MM`, posterior a `startTime` |
| `days` | No | Por defecto, lunes a viernes |
| `type` | No | `PERMANENT` o `TEMPORARY`. Sin enviar, lo deciden las fechas. |
| `startDate` | Con `type: TEMPORARY` | Si se envía, el horario es temporal |
| `endDate` | No | Por defecto, igual a `startDate` |

**Ejemplo (horario permanente):**

```json
{
  "level": "PRIMARY",
  "startTime": "07:45",
  "endTime": "13:00"
}
```

**Ejemplo (horario temporal de un día, un sábado):**

```json
{
  "level": "SECONDARY",
  "startTime": "08:00",
  "endTime": "12:00",
  "type": "TEMPORARY",
  "days": ["SATURDAY"],
  "startDate": "2026-12-12"
}
```

**Respuestas:**

| Código | Cuándo |
|---|---|
| `201` | `data`: el `ScheduleItem` creado |
| `400` | Faltan campos o son inválidos (`level`, horas, `startTime >= endTime`, `days`, `type`, fechas, ningún día cae en las fechas, `endDate` pasada), `TEMPORARY` sin `startDate`, `PERMANENT` con fechas, o falta `schoolId` (SUPERADMIN) |
| `401` / `403` | Sin autenticación o rol sin permiso |

---

### 3.3 `POST /api/schedules/bulk`: crear varios

Mismo body que el endpoint de crear, pero como **arreglo**. Se crean **todos o ninguno**, en una sola transacción. El APP_ADMIN crea siempre en su colegio.

```json
[
  { "level": "PRESCHOOL", "startTime": "08:00", "endTime": "12:30" },
  { "level": "PRIMARY", "startTime": "07:45", "endTime": "13:00" },
  { "level": "SECONDARY", "startTime": "07:30", "endTime": "14:00", "days": ["MONDAY", "WEDNESDAY", "FRIDAY"] }
]
```

| Código | Cuándo |
|---|---|
| `201` | `data`: `ScheduleItem[]` |
| `400` | El body no es un arreglo o algún horario es inválido. En ese caso no se crea ninguno, y `errors` lista cada fila con error (`{ row, message }`). |
| `401` / `403` | Sin autenticación o rol sin permiso |

#### Importación desde `plantilla-horarios.xlsx`

El mismo endpoint acepta las filas de la plantilla. El front lee el archivo y envía cada fila con sus columnas mapeadas,
con los valores tal como están en la hoja:

| Columna | Campo | Valores |
|---|---|---|
| Nivel | `level` | Inicial, Primaria, Secundaria o Todos (también los valores de la API). |
| Entrada | `startTime` | `07:45`, `7:45`, `1:30 pm` o la fracción de hora de Excel. |
| Salida | `endTime` | Igual; posterior a la entrada. |
| Días | `days` | `Lunes a viernes`, `Lu, Mi, Vi`, `Lunes y miércoles`, `Lu-Vi`, `Sábado`, `Todos`. Vacío: lunes a viernes. |
| Desde | `startDate` | `19/12/2026` (o `2026-12-19`). Vacío: horario permanente. |
| Hasta | `endDate` | Vacío: solo el día de Desde. |

```json
{
  "schoolId": "…",
  "dryRun": false,
  "rows": [
    { "row": 2, "level": "Inicial", "startTime": "08:00", "endTime": "12:30", "days": "Lunes a viernes" },
    { "row": 5, "level": "Todos", "startTime": "08:00", "endTime": "12:00", "days": "Sábado", "startDate": "19/12/2026" }
  ]
}
```

- `schoolId` solo lo usa el SUPERADMIN. `row` (opcional) es el número de fila en la hoja; sin él se usa la posición + 2.
- `dryRun: true` (o `?dryRun=true`) solo valida: responde `200 { dryRun: true, valid, created: 0, items: [] }`.
- Si todo es correcto: `201 { dryRun: false, valid, created, items }`.
- Con errores, `400` con todas las filas que fallaron, usando los nombres de columna de la plantilla:

```json
{
  "error": "2 filas con errores; no se importó ninguna",
  "errors": [
    { "row": 3, "message": "Entrada debe ser anterior a Salida" },
    { "row": 4, "message": "Nivel debe ser Inicial, Primaria, Secundaria o Todos (PRESCHOOL, PRIMARY, SECONDARY, ALL)" }
  ]
}
```

Además, todos los endpoints de horarios aceptan ahora esos mismos formatos (niveles en español, días en texto y
fechas `dd/mm/aaaa`).

---

### 3.4 `PUT /api/schedules/:id`: actualizar

Actualización **parcial**: solo cambian los campos enviados. El resultado se valida completo, con las mismas reglas que al crear.

**Body** (todos opcionales):

| Campo | Descripción |
|---|---|
| `level` | Nuevo nivel. Se quitan las aulas relacionadas que no son del nuevo nivel (con `ALL` se mantienen todas). |
| `startTime` / `endTime` | Nuevas horas |
| `days` | Nuevos días (reemplaza la lista completa) |
| `type` | `PERMANENT` borra las fechas. `TEMPORARY` requiere `startDate` (enviada o ya guardada). |
| `startDate` / `endDate` | Fechas del horario temporal. **`startDate: null`** lo vuelve permanente. |

No se pueden cambiar:

- `schoolId`: se ignora.
- `status`: se cambia con `PATCH /:id/status`.

**Ejemplo:** pasar un horario a lunes, miércoles y viernes, con salida a las 13:30.

```json
{
  "days": ["MONDAY", "WEDNESDAY", "FRIDAY"],
  "endTime": "13:30"
}
```

**Ejemplo:** convertir un horario permanente en temporal, del 15 al 19 de diciembre.

```json
{
  "type": "TEMPORARY",
  "startDate": "2026-12-15",
  "endDate": "2026-12-19"
}
```

**Ejemplo:** volver permanente un horario temporal.

```json
{ "type": "PERMANENT" }
```

| Código | Cuándo |
|---|---|
| `200` | `data`: el `ScheduleItem` actualizado |
| `400` | Datos inválidos (incluye `TEMPORARY` sin `startDate` y `PERMANENT` con fechas) |
| `401` / `403` | Sin autenticación o rol sin permiso |
| `404` | No existe o es de otro colegio |
| `409` | El horario está `IN_PROGRESS` |

---

### 3.5 `PATCH /api/schedules/:id/status`: cambiar estado

```json
{ "status": "INACTIVE" }
```

`status` acepta `ACTIVE` o `INACTIVE`. `IN_PROGRESS` no se puede asignar, porque es un estado calculado. Sus relaciones con las aulas se mantienen. Si el horario ya tiene ese estado, no se modifica y se devuelve tal cual.

| Código | Cuándo |
|---|---|
| `200` | `data`: el `ScheduleItem` con su nuevo estado |
| `400` | `status` inválido |
| `401` / `403` | Sin autenticación o rol sin permiso |
| `404` | No existe o es de otro colegio |
| `409` | Se intenta activar un horario temporal **vencido** (primero hay que actualizar sus fechas con `PUT`), o desactivar uno `IN_PROGRESS` |

---

### 3.6 `DELETE /api/schedules/:id`: eliminar

Eliminación **lógica**: el horario pasa a `INACTIVE`; sus relaciones con las aulas se mantienen. Sigue apareciendo con `?status=INACTIVE` o `?status=ALL`.

| Código | Cuándo |
|---|---|
| `200` | `data`: id del horario eliminado |
| `401` / `403` | Sin autenticación o rol sin permiso |
| `404` | No existe, ya estaba inactivo o es de otro colegio |
| `409` | El horario está `IN_PROGRESS` |

---

## 4. Horarios desde el endpoint de colegios

Los horarios también se gestionan desde los endpoints de colegios:

- **`POST /api/schools`:** `schedules` (opcional) crea los horarios del nuevo colegio, con las mismas reglas que `POST /api/schedules`.
- **`PUT /api/schools/:id`:** `schedules` (opcional) es la **lista completa** de horarios activos del colegio:
  - Un ítem con `id` actualiza ese horario. Si no se envían `days`, `type` o las fechas, se mantienen como estaban.
  - Un ítem sin `id` crea un horario nuevo.
  - Los horarios activos que no aparecen en la lista se desactivan.
  - Un horario `IN_PROGRESS` puede enviarse **sin cambios**. Si se modifica o se quita de la lista, responde `409`.
- **`GET /api/schools/:id`:** incluye `schedules` con los horarios activos y su estado (`ACTIVE` / `IN_PROGRESS`).
- **Desactivar o eliminar un colegio** desactiva todos sus horarios, aunque alguno esté `IN_PROGRESS`.

---

## 5. Notas de implementación

- **Código:**
  - `src/modules/schedule/`: rutas, controlador y servicio.
  - `src/interfaces/schedule.interface.ts`: tipos de la API.
- **Base de datos:**
  - Tabla `Schedule`: `days SMALLINT[]` (por defecto `{1,2,3,4,5}`), `startDate DATE` y `endDate DATE` (ambas nulas en un horario permanente).
  - `SchoolSettings.pickupTime INTEGER` (por defecto 30).
  - Migraciones `20261202000001-add-days-and-dates-to-schedule` y `20261202000002-add-pickup-time-to-school-settings`.
- **Vencimiento de temporales** (`scheduleService.expireTemporary`):
  - Se ejecuta antes de listar horarios y al cargar un colegio, así funciona también en despliegues serverless.
  - Si el servidor corre de forma continua (`src/server.ts`), también al arrancar y luego cada hora.
- **`IN_PROGRESS`:** se calcula en `scheduleService.isInProgress` con la hora de Lima (UTC-5) y el `pickupTime` del colegio.
- **Swagger:** la referencia completa está en `/api/docs` (fuente: `src/docs/openapi.ts`).
