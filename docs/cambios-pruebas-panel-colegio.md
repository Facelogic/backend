# Cambios del backend tras las pruebas del panel del colegio (APP_ADMIN)

Respuesta a los 7 puntos que reportó el frontend después de probar el panel del colegio con datos "QA". Para cada punto se
indica qué cambió, si cambia el contrato de la API y qué tiene que ajustar el panel o la app de padres.

| # | Tema | Estado | ¿Cambia el contrato? |
|---|---|---|---|
| 1 | Aula con alumnos eliminados no se puede borrar | Corregido | No |
| 2 | Aulas duplicadas | Corregido | Nuevo 409 |
| 3 | Pasaporte exige 12 caracteres | Corregido | Sí: `minSize` / `maxSize` |
| 4 | Endpoints que faltan | `GET /pickups/uncollected` creado | Endpoint nuevo |
| 5 | ¿El recojo manual avisa al tutor? | Sin cambios de comportamiento | No (se aclara el significado) |
| 6 | Personal sin cuenta de la consola | Implementado | Sí |
| 7 | Turnos flexibles y nocturnos | Implementado | Sí (reglas de validación) |

---

## 1. Borrar un aula con alumnos eliminados

**Antes:** `DELETE /api/classrooms/:id` contaba también los alumnos eliminados (`active = false`) y respondía
409 "el aula tiene 1 alumno(s)" aunque el panel mostrara "0 de 25".

**Ahora:**

- Solo bloquean el borrado los **alumnos activos**: 409 "No se puede eliminar: el aula tiene N alumno(s) activo(s)".
- Los alumnos eliminados que aún tenían el aula quedan **sin aula** (`classroomId = null`), en la misma transacción
  en la que se borra el aula. Su historial de llegadas y recojos se conserva, porque apunta al alumno y no al aula.

**Panel:** no requiere cambios. Ya se puede borrar el aula "QA aula prueba" (Secundaria 5.° QA).

---

## 2. Aulas duplicadas

**Ahora** se rechaza con **409** un aula (al crearla o al editarla) cuyo **nivel + grado + sección** ya exista en el
colegio. El grado y la sección se comparan sin distinguir mayúsculas ni espacios al inicio o al final ("5.° qa" = "5.° QA ").

Mensaje: `Ya existe el aula 5.° QA de Secundaria`.

El nombre sigue siendo único en el colegio, con su propio mensaje: `Ya existe un aula con ese nombre en el colegio`.

**Base de datos:** índice único `Classroom_schoolId_level_grade_section_key` sobre
`("schoolId", "level", lower(trim("grade")), lower(trim("section")))`.

> ⚠️ La migración **falla si ya hay aulas duplicadas** y las lista. En el colegio de prueba hay que eliminar o
> renombrar las dos "Secundaria 5.° QA" antes de migrar.

---

## 3. Longitud del documento: rango en lugar de largo fijo

**Antes:** el número debía tener exactamente `size` caracteres (Pasaporte = 12), así que no se podía registrar un
pasaporte peruano (9 caracteres).

**Ahora** cada tipo de documento define un rango:

| Tipo | `minSize` | `maxSize` |
|---|---|---|
| DNI | 8 | 8 |
| Pasaporte | 6 | 12 |

El rango se valida en alumnos (también en la importación masiva), tutores y usuarios o personal. Mensajes:

- `DNI debe tener 8 caracteres` (cuando el mínimo y el máximo son iguales)
- `Pasaporte debe tener entre 6 y 12 caracteres`

### Contrato: `GET /api/document-types`

```json
{
  "id": "uuid",
  "name": "Pasaporte",
  "minSize": 6,
  "maxSize": 12,
  "size": 12,
  "description": null
}
```

- **Nuevo:** `minSize` y `maxSize`.
- `size` se mantiene, igual a `maxSize`, solo por compatibilidad. **Está deprecado:** el panel y la app de padres
  deben pasar a usar `minSize` / `maxSize`.

---

## 4. Endpoints que faltaban

### `GET /api/pickups/uncollected` (nuevo)

Roles: SUPERADMIN (debe enviar `?schoolId=`), APP_ADMIN y DOOR_STAFF (usan su colegio).

Devuelve los alumnos que cumplen todo esto:

- **llegaron hoy** (tienen un registro de llegada);
- su **hora de salida ya pasó**: es el `endTime` del horario activo que aplica hoy y está relacionado con su aula
  habilitada (si tiene varios, el que termina más tarde);
- **aún no tienen recojo hoy** (un recojo `DENIED` no cuenta).

Vienen ordenados por mayor espera.

```json
{
  "status": true,
  "data": {
    "date": "2026-12-19T19:40:00.000Z",
    "reminder": 30,
    "pickupTime": 30,
    "rows": [
      {
        "id": "uuid",
        "name": "Rojas, Ana",
        "grade": "5.° B Primaria",
        "exit": "13:00",
        "waiting": "40 min",
        "notes": ["Se envió el recordatorio a las 13:30"],
        "call": { "name": "Lucía Rojas", "mobile": "987654321" }
      }
    ]
  }
}
```

| Campo | Descripción |
|---|---|
| `date` | Momento de la consulta (ISO). |
| `reminder` | Minutos del recordatorio automático (`reminderMinutes`); `null` si los recordatorios están apagados. |
| `pickupTime` | Tiempo de recojo del colegio, en minutos. El primer recordatorio sale a la hora de salida + `pickupTime` + `reminder`. |
| `rows[].id` | Id del alumno. |
| `rows[].name` | "Apellidos, Nombres". |
| `rows[].grade` | Grado, sección y nivel de su aula. |
| `rows[].exit` | Hora de salida (HH:mm). |
| `rows[].waiting` | Tiempo desde la salida: "40 min", "1 h", "1 h 15 min". |
| `rows[].notes` | Recordatorios enviados hoy, uno por intento. |
| `rows[].call` | Tutor principal con autorización vigente (`name`, `mobile`); `null` si no tiene. `mobile` puede ser `null`. |

### `GET /api/guardians/simple?studentId=`: no se crea

El panel sigue usando `GET /api/students/:id/guardians`, que ya devuelve `canPickUp` y `expired`.

### `GET /api/reports/preview` y la descarga en Excel: creados después

Ver [cambios-qa-consola-panel.md](cambios-qa-consola-panel.md) §3 (vista previa) y
[cambios-panel-colegio-diciembre.md](cambios-panel-colegio-diciembre.md) §1 (Excel).

---

## 5. ¿El recojo avisa al tutor?

**Decisión: el comportamiento no cambia.** El aviso se envía **solo** según el valor de `guardianNotified`, tanto en
`POST /api/pickups` (manual) como en `POST /api/pickups/station`:

| `guardianNotified` | Qué hace el backend |
|---|---|
| `true` | **Avisa ahora:** envía (Web Push) y registra una notificación `EXIT` (o `UNAUTHORIZED_ALERT` si el recojo es `DENIED`) a cada tutor con autorización vigente y "Recibe avisos" (`receivesNotifications`). |
| `false` o ausente | No avisa a nadie. |

`notifiedGuardians` en la respuesta es la cantidad de tutores avisados (0 si `guardianNotified` no era `true`).

Lo que se corrigió fue el comentario del código y la documentación Swagger, que decían "true si ya se avisó a los
apoderados" y causaron la confusión.

**Panel:** cambiar el texto de la casilla "Ya se avisó al tutor" por algo como **"Avisar a los tutores"**, porque al
marcarla el backend envía el aviso. La estación también debe enviar `guardianNotified: true` si quiere que los padres
reciban el aviso de salida.

---

## 6. Personal sin cuenta de la consola

Se agregó el rol **STAFF ("Personal sin acceso")** para el personal que solo marca asistencia en la estación, como un
docente que no usa la consola:

- **No puede iniciar sesión** en ningún portal (403 "Esta cuenta no tiene acceso a la consola").
- **No recibe invitación** y **no necesita correo**.
- Se gestiona solo desde **Personal**: no aparece en el módulo de usuarios ni se puede asignar desde
  `POST` o `PUT /api/user`.

### `POST /api/staff`

| Campo | Antes | Ahora |
|---|---|---|
| `roleId` | Obligatorio | **Opcional.** Sin él se asigna STAFF. |
| `email` | Obligatorio | **Opcional con STAFF; obligatorio con un rol con acceso** (APP_ADMIN, DOOR_STAFF). |

Errores nuevos:

- 400 `El correo electrónico es obligatorio para un rol con acceso a la consola`.

Respuesta:

```json
{ "status": true, "data": "staffId", "userId": "uuid", "consoleAccess": false, "invitationSent": null }
```

| Campo | Descripción |
|---|---|
| `consoleAccess` | **Nuevo.** `false` si el rol es STAFF. |
| `invitationSent` | `true` / `false` cuando se intentó enviar la invitación (rol con acceso); **`null` si no hay invitación** (STAFF). |

Un usuario STAFF se crea con estado `ACTIVE`; uno con acceso, con estado `INVITED`, como antes.

### `PUT /api/staff/:id`

- `roleId` puede ser STAFF.
- `email` se puede borrar (`null` o `""`) mientras el rol sea STAFF.
- **Pasar a STAFF:** se descartan las invitaciones pendientes y se cierran sus sesiones. Si estaba `INVITED`, queda
  `ACTIVE`. Nadie puede quitarse el acceso a sí mismo (400 `No puedes quitarte el acceso a la consola`).
- **Pasar de STAFF a un rol con acceso:** exige correo. Si nunca creó una contraseña, queda `INVITED` y se le envía la
  invitación; la respuesta incluye `invitationSent`:

```json
{ "status": true, "data": "staffId", "invitationSent": true }
```

(`invitationSent` solo aparece en ese caso).

### `GET /api/staff/:id`

`email` puede ser `null`.

### `GET /api/roles`

- Sin parámetros: igual que antes (sin SUPERADMIN, GUARDIAN ni STAFF).
- **`?includeStaff=true`**: incluye STAFF. Es para el selector de rol del formulario de personal.

**Panel:** en Personal, el correo y el rol pueden seguir siendo opcionales. Conviene mostrar la opción
"Sin acceso a la consola" (rol STAFF o sin rol) y exigir el correo solo cuando se elige un rol con acceso.

---

## 7. Turnos: marcado libre y turnos nocturnos

### Reglas de `POST` y `PUT /api/shifts`

| | Antes | Ahora |
|---|---|---|
| **FIXED** | Horario opcional | **`startTime` y `endTime` obligatorios.** |
| **FLEXIBLE** | Horario obligatorio | **Marcado libre: horario opcional** (las dos horas o ninguna). |
| `endTime < startTime` | 400 "endTime debe ser posterior a startTime" | **Turno que cruza la medianoche:** sale al día siguiente (por ejemplo 22:00–06:00). |
| `endTime = startTime` | 400 | 400 `endTime debe ser distinto de startTime` (un turno dura menos de 24 h). |
| Refrigerio | Dentro del horario del mismo día | Dentro del horario; **en un turno nocturno puede caer después de la medianoche** (por ejemplo 02:00–02:30, o 23:30–00:30). |

En `PUT`, para quitar el horario de un turno FLEXIBLE se envían `startTime: null` y `endTime: null`.

Mensajes nuevos:

- `startTime y endTime son obligatorios para un turno FIXED`
- `startTime y endTime deben enviarse juntos`
- `endTime debe ser distinto de startTime`
- `breakEnd debe ser distinto de breakStart`

### Cálculo de la asistencia

| Tipo de turno | Tardanza | Horas trabajadas | Horas extra (si `countOvertime`) |
|---|---|---|---|
| FIXED | Minutos después de `startTime`, si superan `graceMin` | Salida − entrada − refrigerio (si lo cubre completo) | Minutos después de `endTime` |
| FLEXIBLE con horario | No | Igual | Trabajado − duración programada |
| FLEXIBLE sin horario (marcado libre) | No | Igual | No |

En los **turnos nocturnos**, la salida y el refrigerio posteriores a la medianoche se ubican al día siguiente. Una
entrada pasada la medianoche pero antes de `endTime` (una llegada tarde) cuenta para el turno que empezó el día
anterior, y el `date` de la asistencia es ese día.

Ejemplo, turno 22:00–06:00 con refrigerio de 02:00 a 02:30 y 5 min de tolerancia:

| Entrada | Salida | Tardanza | Trabajado | Extra |
|---|---|---|---|---|
| 20/12 22:10 | 21/12 06:20 | 10 min | 460 min | 20 min |
| 21/12 00:30 | 21/12 06:20 | 150 min (`date` = 20/12) | 320 min | 20 min |

> ⚠️ Los turnos FIXED que ya existan sin horario no se podrán editar hasta que se les asigne un horario o se cambien
> a FLEXIBLE.

Limitación conocida, que ya existía antes: una asistencia **abierta** que cruza la medianoche aparece como
"Incompleta" en lugar de "En curso".

---

## Migraciones

| Migración | Cambio |
|---|---|
| `20261222000000-classroom-unique-level-grade-section` | Índice único de nivel + grado + sección por colegio. Falla si hay duplicados. |
| `20261222000001-document-type-size-range` | Columna `DocumentType.minSize` (Pasaporte = 6; los demás tipos, igual a `size`). |
| `20261222000002-staff-without-account` | `User.email` pasa a ser opcional y se crea el rol STAFF. |

Cada una tiene su script SQL para correr a mano en `src/db/sql/dev/`, con las instrucciones de rollback.

## Resumen para el frontend

1. **Documentos:** usar `minSize` / `maxSize` de `GET /api/document-types` (`size` está deprecado).
2. **Aulas:** mostrar el 409 de aula duplicada. Ya se puede borrar un aula que solo tiene alumnos eliminados.
3. **Sin recoger:** consumir `GET /api/pickups/uncollected`.
4. **Recojo:** cambiar el texto de la casilla a "Avisar a los tutores" (`guardianNotified: true` = enviar el aviso).
5. **Personal:** rol y correo opcionales (sin rol = sin acceso). Leer `consoleAccess` y aceptar `invitationSent: null`.
   Usar `GET /api/roles?includeStaff=true` en el selector.
6. **Turnos:** FIXED con horario obligatorio, FLEXIBLE sin horario permitido y turnos que cruzan la medianoche permitidos.
