# Recordatorios de recojo (pickup reminders)

Cómo el backend avisa a los apoderados cuando un alumno sigue sin ser recogido después de la salida.

> Estado: **implementado** el cálculo, el registro, la programación y el **envío por Web Push** a la app de padres (§6).

Código: `src/modules/pickup-reminder/pickup-reminder.service.ts` (función `sendDueReminders`), programado desde `src/server.ts` y, en Vercel, desde `vercel.json` (§7).

---

## 1. Resumen

Cuando cierra la ventana de recojo de un horario (`endTime + pickupTime`, ver [horarios-schedules.md](horarios-schedules.md)), se revisa qué alumnos de ese horario **no han sido recogidos en el día**. A sus apoderados se les envía:

1. Un **primer recordatorio** `reminderMinutes` minutos después de cerrar la ventana.
2. Mientras el alumno siga sin recogerse, **un recordatorio más cada `reminderIntervalMin` minutos**, hasta `reminderRepeats` repeticiones.

Todo esto solo si el colegio tiene `reminderEnabled = true`. En cuanto se registra el recojo del alumno, no se le envían más recordatorios. Si un tutor responde "Ya voy en camino", se pausan 30 minutos.

---

## 2. Configuración (`SchoolSettings`)

| Campo | Por defecto | Significado |
|---|---|---|
| `reminderEnabled` | `true` | Activa o desactiva los recordatorios del colegio. |
| `pickupTime` | `30` | Minutos tras `endTime` durante los cuales el horario está `IN_PROGRESS` (ventana de recojo). |
| `reminderMinutes` | `30` | Minutos tras el cierre de la ventana para el primer recordatorio. |
| `reminderIntervalMin` | `30` | Minutos entre un recordatorio y el siguiente. |
| `reminderRepeats` | `2` | Repeticiones tras el primero. **Total de recordatorios = 1 + `reminderRepeats`.** |

Se editan con el endpoint de configuración del colegio (`school-settings`). Un colegio sin fila en `SchoolSettings` usa estos valores por defecto.

---

## 3. Línea de tiempo

Ejemplo: horario con `endTime = 13:00` y la configuración por defecto (`pickupTime 30`, `reminderMinutes 30`, `reminderIntervalMin 30`, `reminderRepeats 2`):

| Hora | Qué pasa |
|---|---|
| 13:00 | Salida (`endTime`). El horario pasa a `IN_PROGRESS`. |
| 13:30 | Cierra la ventana de recojo (`endTime + pickupTime`). |
| 14:00 | **Recordatorio 1/3** a los apoderados de los alumnos no recogidos. |
| 14:30 | **Recordatorio 2/3**, si el alumno sigue sin recogerse. |
| 15:00 | **Recordatorio 3/3**, si sigue sin recogerse. Último del día. |

Si un tutor responde "Ya voy en camino" a las 14:05:

| Hora | Qué pasa |
|---|---|
| 14:30 | No se envía: sigue la pausa. |
| 14:35 | Termina la pausa. **Recordatorio 2/3**, si el alumno sigue sin recogerse. |
| 15:05 | **Recordatorio 3/3**, si sigue sin recogerse. Último del día. |

La pausa cuenta desde la última respuesta de cualquier tutor: cada una empieza otra de 30 minutos. No cambia el máximo del
día ni el intervalo.

Fórmulas (minutos del día, hora de Lima):

- Primer recordatorio: `endTime + pickupTime + reminderMinutes`
- Recordatorio *n* (n ≥ 2): `reminderIntervalMin` minutos después de enviado el recordatorio *n − 1*, y al menos 30 minutos
  después del último "Ya voy en camino"
- Máximo por alumno y día: `1 + reminderRepeats`

Los recordatorios solo se envían dentro del mismo día (Lima). Si el primero caería después de medianoche, no se envía.

---

## 4. Qué alumnos reciben recordatorio

Un alumno recibe un recordatorio cuando se cumple todo lo siguiente:

- Está **activo** (`Student.active`) y asignado a un **aula habilitada** (`Classroom.status = 1`).
- Su aula está vinculada (`ClassroomSchedule`) a un **horario activo** (`Schedule.status = 1`) que **aplica hoy**: hoy es uno de sus `days` y, si es temporal, está dentro de `startDate`–`endDate`.
- **Entró hoy**: tiene una entrada (`Arrival`) de hoy, igual que en `GET /api/pickups/uncollected`. Un alumno que faltó, o cualquiera en un feriado, no recibe avisos.
- **No tiene recojo registrado hoy**: no hay `Pickup` con `occurredAt` de hoy y estado `AUTHORIZED` o `MANUAL`. Un recojo `DENIED` **no** cuenta como recogido.
- **No está en pausa**: ningún tutor respondió "Ya voy en camino" en los últimos 30 minutos (`Notification.response = 'ON_MY_WAY'` en un `REMINDER` de hoy).
- Ya le toca el siguiente recordatorio (§3) y no ha llegado al máximo.

**Varios horarios el mismo día:** si el aula del alumno tiene más de un horario que aplica hoy, se usa el que **termina más tarde**.

**Alumnos que pueden salir solos (`canLeaveAlone`):** también reciben recordatorio si no se registró su salida (un `Pickup` con método `UNACCOMPANIED` cuenta como recogido).

---

## 5. Destinatarios y registro

**Destinatarios:** los apoderados del alumno con una autorización vigente que recibe notificaciones:

- `Authorization.receivesNotifications = true`
- `Authorization.revokedAt IS NULL`
- `Authorization.validUntil` nulo o igual/posterior a hoy

Si el alumno no tiene ningún apoderado así, se omite: no hay a quién avisar y `Notification.guardianId` es obligatorio, así que tampoco se registra nada.

**Registro:** cada recordatorio enviado crea una fila en `Notification` por apoderado:

| Columna | Valor |
|---|---|
| `type` | `REMINDER` |
| `attemptNumber` | 1, 2, 3… (número de recordatorio del día) |
| `studentId`, `guardianId`, `schoolId` | Alumno, apoderado y colegio |
| `sentAt` | Momento del envío |
| `delivered` | `true` si llegó por Web Push (§6) |
| `pickupId` | `NULL` (aún no hay recojo) |

Estas filas son la fuente de verdad: en cada ejecución se cuentan los recordatorios `REMINDER` del alumno desde el inicio del día (`MAX(attemptNumber)`) y la hora del último (`MAX(sentAt)`). Por eso un reinicio del servidor no repite recordatorios ya enviados.

---

## 6. Envío (Web Push)

Los recordatorios se envían por **Web Push** a los dispositivos donde el apoderado activó las notificaciones en la app de
padres (`PushSubscription`, ver [portal-padres.md](portal-padres.md) §8). Texto:

```
Recordatorio de recojo (1/3)
Juan Pérez aún no ha sido recogido(a); su salida fue a las 13:00.
```

- Las filas `Notification` se crean dentro de la transacción con `delivered = false` (`undeliveredReason = 'Pendiente de envío'`)
  y se envían **después del commit**, para no avisar de recordatorios que no quedaron registrados.
- Con el resultado se actualiza la fila: `delivered = true` y `channel = 'WEB_PUSH'`, o `delivered = false` con el motivo
  (`Sin notificaciones activadas en la app`, `Web Push no configurado`, `Suscripción vencida`…).
- Sin claves VAPID (`WEB_PUSH_PUBLIC_KEY` / `WEB_PUSH_PRIVATE_KEY`) solo se registran y se escriben en el log.
- El apoderado los ve también en la app: `GET /api/guardian-portal/notifications` y
  `GET /api/guardian-portal/students/:id/reminders`.

El conteo de recordatorios (§5) usa las filas, no si llegaron: un recordatorio no entregado cuenta igual.

---

## 7. Ejecución

- `src/server.ts` llama a `sendDueReminders()` al arrancar y luego **cada minuto**.
- Todo corre en una transacción con un **advisory lock** de Postgres (`pg_try_advisory_xact_lock`): si hay varias instancias del servidor, solo una procesa los recordatorios en cada vuelta y no se duplican.
- **Servidor caído o atrasado:** al volver se envía el recordatorio pendiente, y los siguientes respetan `reminderIntervalMin` desde el último enviado, sin mandar varios seguidos.

### Despliegue en Vercel (serverless)

El intervalo de `server.ts` solo corre con un servidor que se mantiene encendido (`npm start` / `npm run dev`). En Vercel lo reemplaza la tarea `pickup-reminders` de `vercel.json` (Vercel Schedules):

- Llama a `POST /api/internal/pickup-reminders` cada minuto, de 06:00 a 23:59 (hora de Lima). De madrugada no corre, para no mantener encendida la base de datos.
- La ruta exige `Authorization: Bearer <CRON_SECRET>`, que Vercel envía solo. Sin `CRON_SECRET` en el servidor responde **503** y no envía nada.
- Responde `{ "status": true, "data": { "reminded": 3 } }` (alumnos avisados).

**Para activarla en producción.** Mientras la estación no envíe las entradas a `POST /api/arrivals/station`, la tarea corre pero no avisa a nadie:

1. ✅ Variables en Vercel (Production), creadas el 30/12/2026: `CRON_SECRET`, `WEB_PUSH_PUBLIC_KEY`, `WEB_PUSH_PRIVATE_KEY` y `WEB_PUSH_SUBJECT`.
   Las claves `WEB_PUSH_*` no se deben cambiar: las familias tendrían que volver a activar las notificaciones.
2. ✅ Desplegado el 30/12/2026: la tarea corre cada minuto y responde 200. Las ejecuciones se ven en Vercel → Schedules.

---

## 8. Casos de ejemplo

| Situación | Resultado |
|---|---|
| `reminderEnabled = false` | No se envía ningún recordatorio en ese colegio. |
| Alumno recogido a las 14:10 (tras el recordatorio 1) | Recibió el 1/3; no recibe más. |
| Un tutor responde "Ya voy en camino" a las 14:05 | Nadie recibe recordatorios hasta las 14:35; si el alumno sigue en el colegio, se reanudan. |
| Alumno sin entrada registrada hoy (faltó, feriado) | No recibe recordatorios. |
| Recojo `DENIED` a las 13:20 | Sigue contando como no recogido; recibe los recordatorios. |
| `reminderRepeats = 0` | Solo se envía el primer recordatorio (1/1). |
| Horario inactivo, eliminado o temporal vencido | No genera recordatorios. |
| Aula inhabilitada o alumno inactivo | No genera recordatorios. |
| Alumno sin apoderados con `receivesNotifications` | Se omite (no se registra ni se envía). |
| Servidor caído de 13:50 a 15:10 | A las 15:10 se envía el 1/3; el 2/3 a las 15:40 y el 3/3 a las 16:10. |
