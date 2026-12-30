# Cambios del backend para la app de padres (30/12/2026)

Respuesta al documento "Respuestas al backend: app de padres" del 28/12/2026 (actualizado el 29/12).

| # | Tema | Estado | ¿Cambia el contrato? |
|---|---|---|---|
| 1 | Mensajes del colegio | Con las rutas y campos propuestos | Rutas nuevas |
| 2 | "Ya voy en camino" y no llega | Pausa de 30 minutos | Campo nuevo `pausedUntil`; se puede repetir |
| 3 | Vigencia del código de recojo | `codeValidity` en el perfil | Campo nuevo |
| 4 | Reportar y luego reconocer | Se acepta la corrección | `canAnswer` y `canDispute` cambian |
| 5 | Sesión de los padres | 30 días, se renueva con el uso | No |
| 6 | Error 500 en `GET /me` | Causa encontrada y corregida | No |

**Falta desplegar.** No hay migraciones nuevas, pero los mensajes usan la de `20261230000000-create-school-message`. La app
pidió aviso **antes** de desplegar el punto 2. Detalle de cada ruta: [portal-padres.md](portal-padres.md).

## 1. Mensajes del colegio

`GET /guardian-portal/messages` y `POST /guardian-portal/messages/:id/read`, con los campos propuestos. Reemplazan a
`/guardian-portal/school-messages`, que se quitó.

- La lista devuelve `{ items, pagination, unread }`; `unread` es el total sin leer.
- `/read` devuelve el mensaje, o 404 si el colegio lo eliminó: sirve para abrirlo desde la notificación.
- `sentBy` puede ser `null` si la cuenta de quien lo envió ya no existe.
- La notificación trae `data: { type: "SCHOOL_MESSAGE", schoolMessageId }` y `url: "/"`.
- Las claves `WEB_PUSH_*` ya están en producción: `push/public-key` responde `enabled: true`.

## 2. "Ya voy en camino"

Según la regla y el ejemplo del documento. Cada respuesta, de cualquier tutor, empieza otra pausa de 30 minutos.

- Cada respuesta trae `pausedUntil`. La app puede volver a ofrecer el botón cuando pase esa hora.
- `onMyWay` tiene un elemento por tutor, con su última respuesta.
- Si el alumno ya fue recogido, repetir la respuesta da 409 (antes devolvía la primera).

## 3. Vigencia del código

`GET /guardian-portal/me` devuelve `school.codeValidity`: `UNTIL_18H` o `FOUR_HOURS`. El 422 después de las 18:00 ya está.

## 4. Reportar y luego reconocer

- `authorized: true` se acepta con la alerta abierta, del tutor que reportó o de otro.
- La alerta sigue abierta y conserva el vínculo. El colegio ve la corrección en `corrections` de `GET /api/alerts`.
- `canAnswer` es `true` para cualquier tutor del alumno.
- `canDispute` es `false` mientras haya una alerta abierta; antes llegaba en `true` al otro tutor y luego recibía 409.
- Si quien corrigió se arrepiente, puede volver a reportar: se mantiene la misma alerta.

## 5. Sesión

Variable nueva y opcional: `GUARDIAN_SESSION_TTL_DAYS` (30 por defecto). Las sesiones ya abiertas también se renuevan al
usarlas. Cerrar sesión y cambiar la contraseña cierran las sesiones como antes. La sesión del panel no cambia.

El `expiresAt` que devuelve `/login` es el inicial: la app no debe cerrar la sesión por esa fecha, sino al recibir un 401.

## 6. Error 500 en `GET /me`

**Causa:** `Connection terminated unexpectedly`, en los dos casos (11:37:01 y 11:40:54, hora de Lima). Cuando no hay tráfico,
Vercel congela el servidor. La base de datos cierra la conexión, y la primera consulta al volver usaba esa conexión ya
cerrada. Llegaron tras 47 y 32 segundos sin peticiones. Podía pasarle a cualquier ruta; le tocó a `/me` por ser la primera
que pide la app.

**Corrección** (`src/config/database.ts`): una conexión sin uso por 5 segundos o más se descarta y se abre otra.
