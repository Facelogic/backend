# Servicio de mensajería (propuesta)

Diseño del servicio que envía mensajes a los apoderados (llegada, salida, recordatorios y alertas) por push, WhatsApp o SMS.

> Estado: **parcialmente implementado**. Ya existe el canal **Web Push** (`src/services/push`, suscripciones en `PushSubscription`) y los avisos de salida, intentos no autorizados y recordatorios se envían tras el commit del evento, guardando el resultado en `Notification` (`delivered`, `channel`, `undeliveredReason`). Ver [portal-padres.md](portal-padres.md) §8. Falta lo de esta propuesta: cola con reintentos, barrido de pendientes, WhatsApp / SMS y webhooks de estado.

---

## 1. Objetivos

- **No perder mensajes:** si un evento (por ejemplo un recojo) se guarda, su mensaje se envía tarde o temprano, aunque el proveedor o el servidor fallen.
- **No inventar mensajes:** si el evento no se guarda, no se avisa nada.
- **No duplicar:** un reintento no debe llegar dos veces al apoderado.
- **Saber qué pasó con cada mensaje:** enviado, entregado, leído o fallido, y por qué.
- **Cambiar de proveedor sin tocar la lógica de negocio.**

---

## 2. Piezas que ya existen

| Pieza | Dónde | Uso en la mensajería |
|---|---|---|
| Tabla `Notification` | `src/db/models/notification.ts` | Registro de cada mensaje (`type`, `attemptNumber`, `delivered`, `undeliveredReason`, `openedAt`, `response`, `respondedAt`). |
| BullMQ + worker | `src/services/queue/media.queue.ts`, `src/workers/media.worker.ts` | Cola y procesamiento en segundo plano. |
| Patrón de adaptadores | `src/services/storage`, `src/services/mail` | Una interfaz común y una implementación por proveedor. |
| Configuración del colegio | `SchoolSettings` | `flagUnopened`, `unopenedMinutes`, `notificationShowsPhoto`, `disputeButtonEnabled`, `notifyArrival`, `reminder*`. |
| Estado de la app del apoderado | `Guardian.appStatus` | `NOTIFICATIONS_ENABLED` indica que se le puede enviar push. |

---

## 3. Flujo (outbox + worker)

```
Evento (recojo, llegada, recordatorio)
   │  misma transacción
   ▼
Notification  status = PENDING           ← outbox: si el evento se guarda, el mensaje también
   │  después del commit
   ▼
Cola (BullMQ)  job = notificationId
   │
   ▼
Worker → elige canal → adaptador (push / WhatsApp / SMS)
   │         ├─ ok    → SENT + providerMessageId
   │         └─ error → reintento con backoff → FAILED + motivo
   ▼
Webhook del proveedor → DELIVERED / READ (openedAt)
   │
   ▼
Sin abrir tras unopenedMinutes → reenvío por otro canal o alerta al colegio
```

### 3.1 El evento solo registra

El servicio que produce el evento (`pickup.service`, `pickup-reminder.service`, llegadas) **no envía nada**. Crea las filas `Notification` con `status = PENDING` dentro de su propia transacción, una por apoderado destinatario, con el contenido ya armado en `payload`.

Así el mensaje y el evento se guardan juntos o no se guarda ninguno (*transactional outbox*).

### 3.2 Encolado

Tras el commit se encola un job por fila (`jobId = notificationId`; BullMQ descarta un `jobId` repetido).

Si el encolado falla (por ejemplo, Redis caído), la fila queda `PENDING`. La recoge el **barrido** (§3.5).

### 3.3 Worker

Por cada job:

1. Carga la fila. Si ya no está `PENDING` (otro intento la envió), termina sin hacer nada (**idempotencia**).
2. Elige el canal (§5) y llama al adaptador.
3. Éxito: `status = SENT`, `channel`, `providerMessageId`, `sentAt`.
4. Error temporal (timeout, 5xx, límite de tasa): lanza el error para que BullMQ reintente con **backoff exponencial** (por ejemplo 5 intentos: 30 s, 1 min, 2 min, 4 min, 8 min). Incrementa `attempts` y guarda `lastError`.
5. Error permanente (número inválido, usuario bloqueado, plantilla rechazada): `status = FAILED` con `undeliveredReason`, sin reintentar. Si hay otro canal disponible, puede pasar a él (§5).

### 3.4 Webhooks de estado

Los proveedores avisan por webhook cuando el mensaje se entrega o se lee. Un endpoint por proveedor (por ejemplo `POST /api/webhooks/whatsapp`):

- **Verifica la firma** del proveedor.
- Busca la fila por `providerMessageId`.
- Actualiza `status` a `DELIVERED` o `READ`; en `READ` llena `openedAt`.
- Ignora estados que retroceden (un `DELIVERED` que llega después de `READ`).

### 3.5 Barrido

Cada minuto, un proceso vuelve a encolar las filas `PENDING` con más de 1 a 2 minutos de antigüedad. Cubre los encolados perdidos. Como el `jobId` es el `notificationId`, no se duplican.

### 3.6 Escalamiento por mensaje no abierto

Si el colegio tiene `flagUnopened = true` y un mensaje de salida (`EXIT`) sigue sin `openedAt` tras `unopenedMinutes`:

- se reenvía por el siguiente canal disponible, o
- se marca para el colegio (alerta en el panel).

### 3.7 Respuestas del apoderado

Con `disputeButtonEnabled`, el mensaje de salida lleva un botón "No fui yo / no autoricé". La respuesta llega por webhook (WhatsApp) o por la app (push), se guarda en `response` y `respondedAt` y crea un `Alert` de tipo `GUARDIAN_DISPUTED`.

---

## 4. Cambios al modelo `Notification`

| Columna | Tipo | Para qué |
|---|---|---|
| `status` | enum `PENDING`, `SENT`, `DELIVERED`, `READ`, `FAILED` | Reemplaza el booleano `delivered` (se puede mantener derivado mientras se migra). |
| `channel` | enum `PUSH`, `WHATSAPP`, `SMS` (nullable hasta enviar) | Canal por el que salió. |
| `providerMessageId` | `VARCHAR(120)`, índice único | Relacionar los webhooks con la fila. |
| `attempts` | `INTEGER` default 0 | Reintentos técnicos. |
| `lastError` | `VARCHAR(300)` | Último error, para depurar. |
| `payload` | `JSONB` | Texto y variables ya armados al crear la fila: un reintento envía exactamente lo mismo. |
| `sentAt` | pasa a nullable | Se llena cuando realmente se envía. |

Índices sugeridos: `(status, createdAt)` para el barrido y `providerMessageId` para los webhooks.

> `attemptNumber` mantiene su significado actual (número de recordatorio del día, ver [recordatorios-recojo.md](recordatorios-recojo.md)). Los reintentos técnicos van en `attempts`; no se mezclan.

---

## 5. Canales

### 5.1 Interfaz común

```ts
// src/services/messaging/channel.interface.ts
export interface OutgoingMessage {
    to: { guardianId: string; phone: string | null; pushTokens: string[] };
    type: NotificationType;           // ARRIVAL | EXIT | UNAUTHORIZED_ALERT | REMINDER
    template: string;                 // plantilla (WhatsApp) o clave de texto
    variables: Record<string, string>;
    photoUrl?: string;                // solo si notificationShowsPhoto y el apoderado recibe fotos
    actions?: { id: string; label: string }[]; // p. ej. botón de disputa
}

export interface MessageChannel {
    readonly name: 'PUSH' | 'WHATSAPP' | 'SMS' | 'CONSOLE';
    canSend(message: OutgoingMessage): boolean;
    send(message: OutgoingMessage): Promise<{ providerMessageId: string }>;
}
```

Implementaciones en `src/services/messaging/`: `console.channel.ts` (desarrollo; reemplaza los `console.log` actuales), `fcm.channel.ts`, `whatsapp.channel.ts` y `sms.channel.ts`. Igual que en `storage`, un `index.ts` elige según configuración (`MESSAGING_CHANNELS=push,whatsapp,sms`).

### 5.2 Prioridad sugerida

| Orden | Canal | Ventajas | A considerar |
|---|---|---|---|
| 1 | **Push (FCM)** | Gratis, inmediato, foto y botones. | Solo si el apoderado tiene la app con notificaciones activas (`appStatus = NOTIFICATIONS_ENABLED`). Hay que guardar los tokens del dispositivo. |
| 2 | **WhatsApp** (Meta Cloud API o un BSP como Twilio) | Es el canal más leído en Perú; confirma entrega y lectura. | Los mensajes iniciados por la empresa requieren **plantillas aprobadas por Meta** y se cobran por conversación. |
| 3 | **SMS** | Llega a cualquier teléfono. | Más caro, sin foto, sin confirmación de lectura fiable. |

La elección vive en el worker (`pickChannel(guardian, message)`): el primer canal cuyo `canSend` sea verdadero. Si falla de forma permanente, prueba el siguiente.

### 5.3 Plantillas

Pocas y genéricas, con variables, para reducir el trámite de aprobación de WhatsApp:

| Plantilla | Tipo | Variables |
|---|---|---|
| `llegada_alumno` | `ARRIVAL` | alumno, hora |
| `salida_alumno` | `EXIT` | alumno, hora, quién recogió, método de validación |
| `recordatorio_recojo` | `REMINDER` | alumno, hora de salida, n.º de recordatorio |
| `alerta_no_autorizado` | `UNAUTHORIZED_ALERT` | alumno, hora, motivo |

---

## 6. Reglas operativas

- **Límites de tasa:** configurar el `limiter` de BullMQ según el proveedor (por ejemplo, WhatsApp limita mensajes por segundo por número).
- **Ventana horaria:** los recordatorios no se envían fuera del día (ya contemplado); otros tipos se envían siempre.
- **Datos personales:** no registrar en logs el número completo ni el contenido; guardar solo lo necesario en `payload`.
- **Retención:** las fotos de los mensajes respetan `photoRetentionDays` (ya aplicado a `PickupPhoto`).
- **Observabilidad:** contar enviados, fallidos y leídos por canal y tipo; alertar si la cola crece o los `FAILED` se disparan.

---

## 7. Despliegue

`src/workers/` está excluido en `.vercelignore`: el worker de BullMQ corre fuera de Vercel, con Redis.

| Opción | Cómo | Ventajas | Desventajas |
|---|---|---|---|
| **A. BullMQ (recomendada para empezar)** | Una cola `notifications` y su worker, junto al worker de media. El mismo proceso ejecuta el barrido y `sendDueReminders` cada minuto. | Reutiliza lo que ya existe; el recordatorio deja de depender de `server.ts`. | Hay que mantener Redis y un servidor o contenedor para los workers. |
| **B. Todo en Vercel** | Vercel Queues para la cola y Vercel Schedules para el barrido y los recordatorios. | Sin Redis ni servidor aparte. | Implica migrar también el worker de media. |

Los webhooks (§3.4) sí viven en la API (Express), en cualquiera de las dos opciones.

---

## 8. Orden de implementación

1. **Migración de `Notification`:** `status`, `channel`, `providerMessageId`, `attempts`, `lastError`, `payload`; `sentAt` nullable. Regenerar modelos (`npm run db:models`).
2. **`src/services/messaging`:** interfaz, `console.channel.ts` y selección de canal.
3. **Cola `notifications` y su worker:** reintentos con backoff, idempotencia y barrido de `PENDING`.
4. **Productores:** `pickup.service` y `pickup-reminder.service` pasan a crear filas `PENDING` en lugar de enviar o marcar `delivered: true`.
5. **Primer canal real** (WhatsApp o FCM, según el estado de la app) y su **webhook de estados**.
6. **Escalamiento** por `flagUnopened` y **respuestas** (`disputeButtonEnabled` → `Alert`).
7. Resto de canales y métricas.

Con los pasos 1 a 4 el flujo completo funciona con el canal de consola; desde ahí, sumar un proveedor es solo agregar un adaptador.
