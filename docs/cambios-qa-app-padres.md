# Cambios del backend tras la QA de la app de padres (23/12/2026)

| # | Tema | Estado |
|---|---|---|
| 1 | "Olvidé mi contraseña" responde 500 | Corregido y desplegado; falta probarlo con una cuenta real |
| 2 | Entradas en el historial | Rutas nuevas `GET .../history/days` y `POST /api/arrivals/station`; **falta que la estación la use** |
| 3 | "Ya voy en camino" | Ruta nueva `POST .../reminders/on-my-way` |
| 4 | Mensajes del colegio | Creados: rutas `/messages` |

Solo el punto 4 tiene migración. El detalle de cada ruta está en [portal-padres.md](portal-padres.md).
Las respuestas al documento del 28/12/2026 están en [cambios-app-padres-diciembre.md](cambios-app-padres-diciembre.md).

## 1. `POST /guardian-portal/password/forgot`

- Sin `GUARDIAN_PORTAL_URL` (o con una URL inválida) responde **503** con un mensaje para el usuario. Responde lo mismo
  exista o no la cuenta; antes, el 500 solo salía con cuentas existentes y las delataba.
- El 502 (falla del correo) ahora muestra su mensaje en vez de "Error interno del servidor".
- Si el correo falla se puede reintentar enseguida. Antes, un reintento en menos de 1 minuto decía que se había enviado.
- En producción, el servidor registra al arrancar qué variables de correo o de enlaces faltan.

**Causa confirmada (28/12/2026):** `GUARDIAN_PORTAL_URL` no estaba en las variables de producción de Vercel. Ya se agregó con
`https://app-de-padres.vercel.app`; se aplica en el próximo despliegue. Las de Brevo sí estaban.

**Después de desplegar:** probar la recuperación con una cuenta real.

## 2. `GET /guardian-portal/students/:studentId/history/days`

Un elemento por día con `arrival` y `pickups`, paginado por días; sin fechas, los últimos 30. `/history` no cambia.

Hasta ahora **ninguna ruta registraba entradas**: solo se leían. Por eso `/status` no daba `arrivalTime` y
`GET /api/pickups/uncollected` salía vacío. Ahora las registra la estación:

### `POST /api/arrivals/station`

Con la misma sesión que `POST /api/pickups/station`.

```json
// Petición
{ "stationId": "…", "badgeCode": "EST-K7M2Q9XA", "guardianId": "…", "occurredAt": "2026-12-28T12:45:00.000Z" }

// 201 (200 si ya estaba registrada)
{ "status": true, "data": { "id": "…", "alreadyRegistered": false, "occurredAt": "…", "time": "07:45", "method": "QR", "droppedOffBy": "Lucía Rojas", "student": { "id": "…", "firstName": "Ana", "lastName": "Rojas", "grade": "5.°", "section": "B" }, "notifiedGuardians": 2 } }
```

- `method`: `QR` (por defecto, con `badgeCode`) o `NATIONAL_ID` (con `document`; 403 si el colegio tiene
  `allowNationalId = false`).
- Quién lo dejó es opcional: `guardianId` (un adulto vinculado al alumno) o `droppedOffBy` (un nombre).
- `occurredAt` es opcional, para los eventos guardados sin conexión.
- **Se puede reenviar.** Si el alumno ya entró y no ha salido, devuelve la entrada existente y no avisa de nuevo. Si salió
  y volvió, se registra otra entrada.
- Avisa a los tutores (`ARRIVAL`) según `notifyArrival`. Un evento de un día anterior se registra sin avisar.
- `validateFaceOnArrival` lo aplica la estación: el backend no rechaza una entrada sin `guardianId`, porque el alumno
  puede llegar solo.

## 3. `POST /guardian-portal/students/:studentId/reminders/on-my-way`

- Guarda quién respondió y a qué hora, y pausa 30 minutos los recordatorios para todos los tutores (al principio los detenía todo el día).
- `GET .../reminders` trae `onMyWay`, y el colegio lo ve en las notas de `GET /api/pickups/uncollected`.
- Solo puede responder quien recibió un recordatorio ese día; los demás reciben 409.

> **Actualización (30/12/2026):** las claves `WEB_PUSH_*` y la tarea que envía los recordatorios ya están en producción. Los recordatorios exigen ahora que el alumno tenga una
> entrada de hoy (ver [recordatorios-recojo.md](recordatorios-recojo.md) §7).

## 4. Mensajes del colegio

Escribe solo el administrador del colegio, a todo el colegio o a un aula, y los reciben solo los tutores. No hay
respuestas, adjuntos ni edición; el colegio puede eliminar un mensaje y deja de verse en la app.

La app usa `GET /guardian-portal/messages` y `POST /guardian-portal/messages/:id/read` (ver [portal-padres.md](portal-padres.md) §9). Requieren la migración `20261230000000-create-school-message`.
