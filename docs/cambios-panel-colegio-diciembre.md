# Cambios del backend para el panel del colegio (30/12/2026)

Respuesta al documento "Respuestas al backend: panel del colegio" del 28/12/2026.

| # | Tema | Estado | ¿Cambia el contrato? |
|---|---|---|---|
| 1 | Excel de Reportes | Creado | Ruta nueva |
| 2 | Mensajes a las familias | Creado | Rutas nuevas |
| 3 | Vigencia del código de recojo | Corregido | 422 nuevo |
| 4 | Tiempo de recojo | Agregado | Campo nuevo |
| 5 | "DNI" en Validación | Corregido | Solo el texto |
| 6 | Recordatorios de recojo | Corregido; **falta desplegar** | No |
| 7 | Fecha de registro | Corregido | No |

**Antes de desplegar:** aplicar la migración `20261230000000-create-school-message` (o su SQL en `src/db/sql/dev/`).

## 1. `GET /api/reports/export`

Con la forma propuesta: `detail`, `summary` e `indicators`, y los mismos roles y filtros que la vista previa.

- Las columnas de `detail` son las de la vista previa. "Horas trabajadas" y "Horas extras" van en **minutos** en las tres hojas.
- Un número que no aplica llega como `null` (celda vacía): por ejemplo, la tardanza de un turno flexible o las horas de una
  asistencia sin salida. En la vista previa se ve "—".
- Un periodo de más de 12 meses responde 400. Del 01/01 al 31/12 está permitido.
- "Salidas manuales" cuenta los recojos con estado `MANUAL`.
- Cada descarga aparece en `downloads`, por ejemplo "Asistencia: Noviembre 2026".

## 2. Mensajes a las familias

`POST`, `GET` y `DELETE /api/school-messages`, como se propusieron. Solo APP_ADMIN.

- `title`: máximo 100 caracteres. `body`: máximo 2000; conserva los saltos de línea.
- `sentBy` es el nombre de quien lo envió. `POST` devuelve además `recipients`, la cantidad de tutores que lo reciben.
- La lista devuelve `{ items, pagination }`, como las demás.
- Los destinatarios se fijan al enviar: un tutor registrado después no ve los mensajes anteriores.
- Todos los tutores lo ven en la app. La notificación al celular solo llega a quienes tienen `receivesNotifications`.
- Si se elimina un aula, se eliminan también sus mensajes.

La app los lee con `GET /api/guardian-portal/school-messages` y `PUT .../:id/read` (ver [portal-padres.md](portal-padres.md) §9).
Estas dos rutas son una **propuesta** por confirmar con la app de padres.

## 3. Vigencia del código de recojo

Vale `codeValidity`, con el 422 y el mensaje propuestos. Un colegio que nunca la configuró usa `UNTIL_18H`, así que sus
códigos pasan de durar 12 horas a vencer a las 18:00. Los ya creados conservan su vencimiento.

## 4. `GET /api/pickups/uncollected`

`reminder` es un número, no un objeto, y el panel ya lo usa así. Para no romperlo, `pickupTime` va **al lado**:

```json
{ "date": "…", "reminder": 30, "pickupTime": 30, "rows": [] }
```

El primer recordatorio sale `pickupTime + reminder` minutos después de la salida.

## 5. "Documento" en la columna Validación

Cambiado en la vista previa de recojos y en su Excel.

## 6. Recordatorios de recojo

- Solo se avisa por alumnos con entrada de hoy, igual que en `/pickups/uncollected`.
- La tarea (`vercel.json`) llama a una ruta protegida cada minuto, de 06:00 a 23:59.
- `CRON_SECRET` y las claves `WEB_PUSH_*` ya están en Vercel (Production); se aplican en el próximo despliegue. Detalle: [recordatorios-recojo.md](recordatorios-recojo.md) §7.

## 7. Fecha de registro

Todos los `createdDate` y las fechas de las exportaciones usan la hora de Lima. Se eliminó `formattedDate`.
