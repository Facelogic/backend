# Aulas (Classrooms): endpoints

Referencia de la API de aulas de un colegio: qué hace cada endpoint, quién puede usarlo, qué recibe y qué devuelve.

Base: `/api/classrooms`. Todas las rutas requieren `Authorization: Bearer <token>` (o la cookie de sesión).

---

## 1. Conceptos

### Qué es un aula

Un aula pertenece a un **colegio** y tiene un **nivel** (`PRESCHOOL`, `PRIMARY`, `SECONDARY`), un **grado** y una **sección**. Opcionalmente tiene un **tutor** (personal del colegio) y una **capacidad** máxima de alumnos.

- El **nombre** es único dentro del colegio.
- **Nivel + grado + sección** también son únicos en el colegio (el grado y la sección sin distinguir mayúsculas ni espacios al inicio o al final): no puede haber dos "Secundaria 5.° QA". Se responde `409` "Ya existe el aula 5.° QA de Secundaria".
- El colegio del aula no se puede cambiar.

### Alumnos

- Un alumno pertenece a **una sola aula** (`Student.classroomId`) y un aula puede tener varios alumnos.
- El **nivel del alumno es el de su aula**: si cambia el nivel del aula, cambia el de todos sus alumnos.
- Solo se pueden asignar alumnos a aulas **habilitadas** y con capacidad libre (ver la API de alumnos).
- La **capacidad** y el campo `students` cuentan solo los alumnos **activos**. Los inactivos siguen vinculados al aula, pero no ocupan lugar.

### Horarios

Un aula puede tener **varios horarios** y un horario puede estar relacionado con **varias aulas** (tabla `ClassroomSchedule`). La relación se elige desde el aula, con `scheduleIds` al crearla o actualizarla.

- Solo se pueden relacionar horarios del **mismo colegio** y del **mismo nivel** que el aula, o horarios de nivel **`ALL`** (para todos los niveles).
- Un horario que se relaciona por primera vez debe estar **activo**. Uno que ya estaba relacionado se puede mantener aunque esté inactivo.
- Las relaciones **se mantienen** cuando el horario se desactiva, se elimina o vence.
- Si cambia el nivel del aula (o del horario) y deja de coincidir, la relación se quita sola. Las relaciones con horarios `ALL` nunca se quitan.

La API de horarios está documentada en [horarios-schedules.md](horarios-schedules.md).

### Estados (`status`)

| Valor | Etiqueta (`statusLabel`) | Significado |
|---|---|---|
| `1` | `Habilitado` | **Por defecto.** Se le pueden asignar alumnos. |
| `0` | `Inhabilitado` | No aparece en el listado simple ni se le pueden asignar alumnos nuevos. Los que ya tiene se mantienen. |

### Niveles (`level`)

Se acepta el valor del enum o su nombre en español, sin distinguir mayúsculas:

| Enum | En español |
|---|---|
| `PRESCHOOL` | `INICIAL` |
| `PRIMARY` | `PRIMARIA` |
| `SECONDARY` | `SECUNDARIA` |

La respuesta siempre usa el valor del enum.

### Alcance por rol

| Rol | Colegio sobre el que trabaja |
|---|---|
| `SUPERADMIN` | El que indique con `schoolId` (obligatorio en listar, listado simple y crear). Puede ver y editar aulas de cualquier colegio. |
| `APP_ADMIN` | Siempre el suyo. Si envía `schoolId`, se ignora. Un aula de otro colegio responde `404`. |
| `DOOR_STAFF` | El suyo. Solo puede usar el listado simple. |

---

## 2. Resumen de endpoints

| Método | Ruta | Roles | Descripción |
|---|---|---|---|
| `GET` | `/api/classrooms` | SUPERADMIN, APP_ADMIN | Listar aulas (paginado, con filtros) |
| `GET` | `/api/classrooms/simple` | SUPERADMIN, APP_ADMIN, DOOR_STAFF | Aulas habilitadas: solo id y nombre |
| `GET` | `/api/classrooms/:id` | SUPERADMIN, APP_ADMIN | Obtener un aula con sus horarios |
| `POST` | `/api/classrooms` | SUPERADMIN, APP_ADMIN | Crear un aula |
| `PUT` | `/api/classrooms/:id` | SUPERADMIN, APP_ADMIN | Actualizar un aula (parcial) |
| `DELETE` | `/api/classrooms/:id` | SUPERADMIN, APP_ADMIN | Eliminar un aula (definitivo) |

Formato de las respuestas:

- **Éxito:** `{ "status": true, "data": ... }`. El listado paginado agrega `pagination`.
- **Error:** `{ "error": "mensaje" }`, con el código HTTP correspondiente.

### Objeto `ClassroomItem` (respuesta)

```json
{
  "id": "3b9d6c1e-2f4a-4b8c-9d0e-1f2a3b4c5d6e",
  "name": "1° A Primaria",
  "level": "PRIMARY",
  "grade": "1°",
  "section": "A",
  "staffId": "7a8b9c0d-1e2f-4a3b-8c4d-5e6f7a8b9c0d",
  "tutor": "Carlos Mendoza Ríos",
  "students": 25,
  "scheduleCount": 2,
  "capacity": 30,
  "status": 1,
  "statusLabel": "Habilitado"
}
```

| Campo | Tipo | Descripción |
|---|---|---|
| `id` | uuid | Id del aula |
| `name` | string | Nombre (único en el colegio) |
| `level` | `PRESCHOOL` \| `PRIMARY` \| `SECONDARY` | Nivel |
| `grade` / `section` | string | Grado y sección |
| `staffId` | uuid \| null | Tutor (personal del colegio) |
| `tutor` | string \| null | Nombre completo del tutor |
| `students` | integer | Total de alumnos **activos** del aula |
| `scheduleCount` | integer | Total de horarios relacionados (de cualquier estado) |
| `capacity` | integer \| null | Máximo de alumnos (`null` = sin límite) |
| `status` | `0` \| `1` | Estado |
| `statusLabel` | string | `Habilitado` o `Inhabilitado` |

---

## 3. Endpoints

### 3.1 `GET /api/classrooms`: listar

Devuelve las aulas del colegio, **paginadas** y ordenadas por nombre, con el tutor, el total de alumnos y el total de horarios relacionados.

**Query params** (todos opcionales, salvo `schoolId` para el SUPERADMIN):

| Param | Ejemplo | Descripción |
|---|---|---|
| `schoolId` | `0a1b…` | Obligatorio solo para SUPERADMIN. Los demás roles lo tienen ignorado. |
| `name` | `primaria` | Parte del nombre del aula (sin distinguir mayúsculas) |
| `tutor` | `mendoza` | Parte del nombre del tutor (sin distinguir mayúsculas) |
| `staffId` | `7a8b…` | Tutor exacto |
| `level` | `PRIMARY` o `PRIMARIA` | Nivel |
| `status` | `1` | `0` (inhabilitado) o `1` (habilitado) |
| `page` | `1` | Página, desde 1. Por defecto `1`. |
| `pageSize` | `10` | Tamaño de página. Por defecto `10`, máximo `100`. |

**Ejemplo:**

```
GET /api/classrooms?level=PRIMARY&status=1&page=1&pageSize=20
```

**Respuesta `200`:**

```json
{
  "status": true,
  "data": [ { "id": "…", "name": "1° A Primaria", "scheduleCount": 2, "…": "…" } ],
  "pagination": { "page": 1, "pageSize": 20, "total": 12, "totalPages": 1 }
}
```

| Código | Cuándo |
|---|---|
| `200` | `data`: `ClassroomItem[]`, más `pagination` |
| `400` | Filtro o paginación inválidos, o `schoolId` faltante o inválido (SUPERADMIN) |
| `401` | Sin token o token inválido |
| `403` | Rol sin permiso o cuenta sin colegio asignado |

---

### 3.2 `GET /api/classrooms/simple`: listado simple

Aulas **habilitadas** del colegio (las que se pueden asignar a un alumno), solo `id` y `name`, ordenadas por nombre y sin paginar. Pensado para selects.

| Param | Descripción |
|---|---|
| `schoolId` | Obligatorio solo para SUPERADMIN |

```json
{ "status": true, "data": [ { "id": "3b9d…", "name": "1° A Primaria" } ] }
```

| Código | Cuándo |
|---|---|
| `200` | `data`: `{ id, name }[]` |
| `400` | `schoolId` faltante o inválido (SUPERADMIN) |
| `401` / `403` | Sin autenticación, rol sin permiso o cuenta sin colegio asignado |

---

### 3.3 `GET /api/classrooms/:id`: obtener

Devuelve un aula (sirve para llenar el formulario de edición): todos los campos de `ClassroomItem`, más:

| Campo | Tipo | Descripción |
|---|---|---|
| `schedules` | `ScheduleItem[]` | Horarios relacionados, ordenados por hora de entrada. Incluye los inactivos, con su `status`. |
| `schoolId` | uuid | Colegio del aula |
| `createdAt` / `updatedAt` | ISO date-time | Fechas de creación y última modificación |

Antes de responder, desactiva los horarios temporales vencidos del colegio, para que el estado de cada horario sea el actual. El objeto `ScheduleItem` se describe en [horarios-schedules.md](horarios-schedules.md#objeto-scheduleitem-respuesta).

**Ejemplo de respuesta:**

```json
{
  "status": true,
  "data": {
    "id": "3b9d6c1e-2f4a-4b8c-9d0e-1f2a3b4c5d6e",
    "name": "1° A Primaria",
    "level": "PRIMARY",
    "grade": "1°",
    "section": "A",
    "staffId": null,
    "tutor": null,
    "students": 25,
    "scheduleCount": 2,
    "capacity": 30,
    "status": 1,
    "statusLabel": "Habilitado",
    "schedules": [
      {
        "id": "6f1c…",
        "level": "PRIMARY",
        "school": "0a1b…",
        "startTime": "07:45",
        "endTime": "13:00",
        "days": ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY"],
        "type": "PERMANENT",
        "startDate": null,
        "endDate": null,
        "status": "ACTIVE"
      },
      {
        "id": "9d2e…",
        "level": "ALL",
        "school": "0a1b…",
        "startTime": "15:00",
        "endTime": "17:00",
        "days": ["SATURDAY"],
        "type": "PERMANENT",
        "startDate": null,
        "endDate": null,
        "status": "ACTIVE"
      }
    ],
    "schoolId": "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d",
    "createdAt": "2026-11-23T15:04:05.000Z",
    "updatedAt": "2026-12-03T10:20:30.000Z"
  }
}
```

| Código | Cuándo |
|---|---|
| `200` | `data`: el aula |
| `401` / `403` | Sin autenticación o rol sin permiso |
| `404` | No existe, el id no es un uuid o es de otro colegio |

---

### 3.4 `POST /api/classrooms`: crear

**Body:**

| Campo | Obligatorio | Descripción |
|---|---|---|
| `schoolId` | Solo SUPERADMIN | APP_ADMIN siempre crea en su colegio |
| `name` | Sí | Máximo 60 caracteres. Único en el colegio. |
| `level` | Sí | `PRESCHOOL`, `PRIMARY`, `SECONDARY` (o en español) |
| `grade` | Sí | Máximo 20 caracteres |
| `section` | Sí | Máximo 10 caracteres |
| `staffId` | No | Tutor: personal **activo** del mismo colegio |
| `capacity` | No | Entero de 1 a 1000. Sin enviar, sin límite. |
| `status` | No | `1` (por defecto) o `0` |
| `scheduleIds` | No | Ids de horarios **activos** del colegio, del mismo nivel o de nivel `ALL`. Arreglo o texto separado por comas; los repetidos se ignoran. |

**Ejemplo:**

```json
{
  "name": "1° A Primaria",
  "level": "PRIMARIA",
  "grade": "1°",
  "section": "A",
  "staffId": "7a8b9c0d-1e2f-4a3b-8c4d-5e6f7a8b9c0d",
  "capacity": 30,
  "scheduleIds": ["6f1c2a9e-1b2c-4d3e-8f90-123456789abc", "9d2e3f4a-5b6c-4d7e-8f90-abcdef012345"]
}
```

El aula y sus relaciones con los horarios se guardan en la misma transacción.

| Código | Cuándo |
|---|---|
| `201` | `data`: id del aula creada |
| `400` | Faltan campos o son inválidos (longitudes, `level`, `capacity`, `status`, `staffId` o algún `scheduleIds` que no es uuid), un horario está inactivo o es de otro nivel, falta `schoolId` (SUPERADMIN) o el colegio no existe |
| `401` / `403` | Sin autenticación, rol sin permiso o cuenta sin colegio asignado |
| `404` | Tutor no encontrado en el colegio (o inactivo), u horario no encontrado en el colegio |
| `409` | Ya existe un aula con ese nombre, o con el mismo nivel, grado y sección, en el colegio |

---

### 3.5 `PUT /api/classrooms/:id`: actualizar

Actualización **parcial**: solo cambian los campos enviados. El colegio no se puede cambiar (`schoolId` se ignora).

**Body** (todos opcionales):

| Campo | Descripción |
|---|---|
| `name` / `grade` / `section` | Nuevos valores (no pueden quedar vacíos) |
| `level` | Nuevo nivel. Cambia también el nivel de todos los alumnos del aula. Si no se envía `scheduleIds`, se quitan los horarios del nivel anterior (los de nivel `ALL` se mantienen). |
| `staffId` | Nuevo tutor. `null` o `""` lo quita. |
| `capacity` | Nueva capacidad. `null` o `""` la quita. **No puede ser menor que el número de alumnos activos del aula.** |
| `status` | `0` o `1` |
| `scheduleIds` | **Reemplaza** los horarios del aula. `[]` o `null` los quita todos. Sin enviar, no cambian. Los horarios se validan con el nivel final del aula. |

**Ejemplo (cambiar de tutor y dejar un solo horario):**

```json
{
  "staffId": "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f",
  "scheduleIds": ["6f1c2a9e-1b2c-4d3e-8f90-123456789abc"]
}
```

| Código | Cuándo |
|---|---|
| `200` | `data`: id del aula |
| `400` | Datos inválidos, o un horario nuevo está inactivo o no es del nivel del aula |
| `401` / `403` | Sin autenticación o rol sin permiso |
| `404` | Aula, tutor u horario no encontrado (o de otro colegio) |
| `409` | Nombre o nivel + grado + sección repetidos en el colegio, o capacidad menor que los alumnos activos |

---

### 3.6 `DELETE /api/classrooms/:id`: eliminar

Eliminación **definitiva**. Solo se permite si el aula **no tiene alumnos activos**: primero hay que moverlos a otra aula. Los alumnos eliminados (inactivos) que aún la tenían quedan sin aula (`classroomId = null`, en la misma transacción); su historial de llegadas y recojos se conserva porque apunta al alumno. Sus relaciones con los horarios se borran junto con el aula; los horarios no cambian. También se eliminan los mensajes del colegio enviados a esa aula.

| Código | Cuándo |
|---|---|
| `200` | `data`: id del aula eliminada |
| `401` / `403` | Sin autenticación o rol sin permiso |
| `404` | No existe o es de otro colegio |
| `409` | El aula tiene alumnos activos |

---

## 4. Notas de implementación

- **Código:**
  - `src/modules/classroom/`: rutas, controlador y servicio.
  - `src/interfaces/classroom.interface.ts`: tipos de la API.
  - `scheduleService.pruneClassroomLinks`: quita las relaciones cuyos niveles dejaron de coincidir.
- **Base de datos:**
  - Tabla `Classroom`: nombre único por colegio, nivel + grado + sección únicos por colegio (`Classroom_schoolId_level_grade_section_key`, migración `20261222000000`), `status SMALLINT` (`0` / `1`), `capacity` y `staffId` opcionales.
  - Tabla `ClassroomSchedule` (`classroomId`, `scheduleId`, `schoolId`): relación muchos a muchos con `Schedule`. Las claves foráneas compuestas con `schoolId` impiden relacionar un aula y un horario de colegios distintos.
  - Migraciones `20261123000002-create-classroom`, `20261123000003-create-classroom-schedule`, `20261124000000-add-school-to-classroom-schedule` y `20261203000001-add-all-level-to-schedule`.
- **Swagger:** la referencia completa está en `/api/docs` (fuente: `src/docs/openapi.ts`).
