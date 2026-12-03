# Identidad y autenticación de estaciones (tablets)

Diseño de cómo el backend identifica de forma fiable que una request proviene de la tablet vinculada a una estación concreta.

> Estado: el **PIN de estación** está implementado (§3). El *device binding*, la autenticación por *challenge-response* y el middleware de estación están **propuestos, pendientes de implementar** (§4). §6 y §7 describen la implementación paso a paso para las dos opciones viables.

---

## 1. Requisitos (documento de infraestructura, §4–§6)

- **La IP no es un identificador válido.** La operadora asigna IP privada detrás de **CGNAT**: dinámica y compartida entre suscriptores. No se usa para identificación ni para *allowlisting*.
- **Identidad del dispositivo = par de claves en el Android Keystore + credencial emitida por el servidor.** La clave privada es *non-exportable* (respaldada por hardware: TEE/StrongBox cuando esté disponible).
- **Red:** preferir siempre la red celular (`ConnectivityManager.requestNetwork` con `TRANSPORT_CELLULAR` + `bindProcessToNetwork`); usar Wi-Fi solo como *fallback*.
- **Transporte:** solo salida por el puerto 443, TLS 1.2/1.3 con **public-key pinning** (pin principal y pin de respaldo para rotar el certificado).
- **Conexión persistente:** WebSocket con ping cada 25–30 s; reconexión con *exponential backoff* (1, 2, 4… hasta 60 s) y *jitter* para evitar el *thundering herd* tras una caída de red. La app corre como **foreground service** y está exenta de la optimización de batería.
- **Heartbeat** cada 60 s con telemetría (RSRP/RSRQ/SINR, batería, cola, versiones, *clock skew*). Sin heartbeat durante 5 min → la estación se marca como inactiva y, en horario de entrada o salida, se alerta al APP_ADMIN.
- **Operación offline:** eventos en SQLite cifrado; cada evento lleva un **ID idempotente** para la deduplicación en el servidor.

---

## 2. Conceptos: PIN vs. par de claves

| | **PIN** | **Par de claves (device key)** |
|---|---|---|
| Qué es | Secreto de 6 dígitos que conoce una persona | Par de claves asimétrico (ECDSA P-256) generado en la tablet; ninguna persona lo ve |
| Dónde vive | Backend, como hash scrypt (`Station.pinHash`) | Privada: en la tablet (*non-exportable*). Pública: en el backend |
| Uso | **Pairing**: vincular una tablet a la estación, una sola vez | **Autenticación**: demostrar en cada sesión que es esa tablet (firma de un nonce) |
| ¿Se puede perder? | No. Si se olvida, el admin lo rota | Sí: *factory reset*, desinstalar la app, borrar sus datos |
| ¿Se recupera? | Se rota con `PATCH /api/stations/:id/pin` | **Nunca.** Se genera un par nuevo y se vuelve a hacer el pairing (§5) |

---

## 3. Implementado: PIN de estación

### Modelo

| Columna | Tipo | Notas |
|---|---|---|
| `Station.pinHash` | `VARCHAR(200) NULL` | Hash **scrypt** con salt aleatorio (`src/utils/password.ts`, formato `scrypt$N$r$p$salt$hash`). El PIN en texto plano nunca se persiste. |

- Migración: `src/db/migrations/20261202000000-add-pin-to-station.ts`
- SQL manual para dev/prod: `src/db/sql/dev/20261202000000-add-pin-to-station.sql`
- Las estaciones creadas antes de la migración quedan con `pinHash = NULL` hasta que se les asigne un PIN.

### Reglas

- **Generación server-side** en `POST /api/stations` con un CSPRNG: `crypto.randomInt(0, 1_000_000)` con *zero-padding* a 6 dígitos. El campo `pin` del body se ignora.
- **Write-only:** el PIN en claro se devuelve **solo** en la respuesta del create (`data: { id, pin }`). No se expone en `GET /:id`, list, `/simple` ni export.
- **Rotación:** `PATCH /api/stations/:id/pin` con body `{ "pin": "123456" }`.
  - Validación: `string` que cumpla `/^\d{6}$/`. Se rechaza `number` porque perdería los ceros a la izquierda.
  - RBAC: `SUPERADMIN` sobre cualquier estación; `APP_ADMIN` solo sobre estaciones de su `schoolId`. Las de otro colegio responden **404**, no 403, para no confirmar que el recurso existe.
  - La respuesta no incluye el PIN.
- `PUT /api/stations/:id` no modifica el PIN (`pinHash` está excluido de `StationChanges`).

> **Breaking change:** `POST /api/stations` antes devolvía `data: "<uuid>"`; ahora devuelve `data: { id, pin }`.

---

## 4. Propuesto: pairing y autenticación del dispositivo (backend)

Es común a las dos opciones de cliente (§6 y §7). Lo único que cambia entre ellas es **cómo** la tablet prueba que posee su clave.

### 4.1 Pairing (una sola vez por tablet)

```
Tablet                                    Backend
  |-- POST /api/stations/pair/challenge --->| { code }
  |<-- { nonce, expiresAt } ----------------| nonce de un solo uso, TTL ~5 min
  |  genera el par de claves (attestation   |
  |  challenge = nonce)                     |
  |  el técnico ingresa el PIN              |
  |-- POST /api/stations/pair ------------->|
  |   { code, pin, publicKey,               |
  |     attestationChain?, deviceInfo }     |
  |                                         | verifyPassword(pin, pinHash)
  |                                         | devicePublicKey == null ? si no → 409
  |                                         | valida la attestation (si aplica)
  |                                         | persiste publicKey, deviceInfo, pairedAt
  |<-- 200 { stationId } -------------------|
```

- Endpoints públicos (sin sesión de usuario) con **rate limiting** por `code` e IP, y **lockout** tras N intentos fallidos. El espacio de 10⁶ combinaciones es atacable por fuerza bruta online si no hay límite.
- Si la estación ya tiene `devicePublicKey`, el pairing responde **409**. Nunca se sobrescribe una vinculación existente: primero hay que hacer *unpair* (§4.4). Así se evita que alguien con el PIN secuestre la estación.

### 4.2 Autenticación por challenge-response (cada sesión)

```
Tablet                                    Backend
  |-- POST /api/stations/auth/challenge --->| { stationId }
  |<-- { nonce, expiresAt } ----------------| nonce de un solo uso, TTL ~60 s
  |  firma el nonce con la clave privada    |
  |-- POST /api/stations/auth/verify ------>| { stationId, nonce, signature }
  |                                         | crypto.verify('sha256', nonce,
  |                                         |   devicePublicKey, signature)
  |<-- { accessToken (JWT, 15–60 min) } ----|
```

- Claims del JWT: `sub = stationId`, `schoolId`, `typ = "station"`, `pv` (*pairing version*, ver §4.4).
- El nonce se invalida al usarse para evitar *replay attacks*.
- El mismo token autentica el handshake del WebSocket.

### 4.3 Middleware `authenticateStation`

- Valida el JWT con `typ = "station"`, `Station.status = ACTIVE` y que `pv` coincida con `Station.pairingVersion`. Expone `req.station`.
- Las rutas de estación (`POST /api/attendance/station`, `POST /api/pickups/station`, heartbeat, sync del padrón) toman `stationId` y `schoolId` **del token, no del body**. Así una tablet no puede suplantar a otra estación (*confused deputy*).

### 4.4 Unpairing / revocación

- `DELETE /api/stations/:id/device`, con el mismo RBAC que el cambio de PIN.
- Pone `devicePublicKey = NULL` (o `deviceCertSubject = NULL` en la opción mTLS), incrementa `pairingVersion` y fuerza la rotación del PIN.
- Al incrementar `pairingVersion`, todos los JWT emitidos antes dejan de ser válidos de inmediato.

### 4.5 Cambios de esquema

| Columna | Tipo | Uso |
|---|---|---|
| `devicePublicKey` | `TEXT NULL` | Clave pública (SPKI DER, base64) — opción Capacitor |
| `deviceCertSubject` | `VARCHAR(255) NULL` | Subject/SAN del certificado de cliente — opción mTLS |
| `deviceInfo` | `JSONB NULL` | Modelo, versión de Android, versión de la app, serial o ID del MDM |
| `pairedAt` | `TIMESTAMPTZ(3) NULL` | Fecha del pairing |
| `pairingVersion` | `INTEGER NOT NULL DEFAULT 0` | Se incrementa en cada *unpair*; invalida los tokens |
| `lastHeartbeatAt` | `TIMESTAMPTZ(3) NULL` | Para detectar estaciones inactivas (5 min) |

Los nonces (pairing y auth) se guardan en una tabla `StationNonce (nonce PK, stationId/code, purpose, expiresAt, usedAt)` o en un store con TTL.

### 4.6 Endpoints nuevos

| Método | Ruta | Auth | Descripción |
|---|---|---|---|
| POST | `/api/stations/pair/challenge` | pública + rate limit | Nonce para el pairing (y para la attestation) |
| POST | `/api/stations/pair` | pública + rate limit | Vincula la tablet con código + PIN |
| POST | `/api/stations/auth/challenge` | pública + rate limit | Nonce de sesión |
| POST | `/api/stations/auth/verify` | pública | Verifica la firma y emite el JWT de estación |
| POST | `/api/stations/heartbeat` | `authenticateStation` | Telemetría y actualización de `lastHeartbeatAt` |
| DELETE | `/api/stations/:id/device` | SUPERADMIN / APP_ADMIN | *Unpair* |

---

## 5. Pérdida de la clave y recuperación

### Robustez por opción

| Opción | La clave se pierde si... | Robustez |
|---|---|---|
| PWA pura (WebCrypto + IndexedDB) | Se borran los datos de Chrome, el navegador libera espacio (*storage eviction*), se reinstala Chrome o hay *factory reset* | Baja — **no recomendada** |
| **Capacitor + Android Keystore** (§6) | Se desinstala la app, se borran sus datos o hay *factory reset*. Sobrevive a reinicios y updates de la app | Alta, con el MDM bloqueando las tres situaciones |
| **Certificado del MDM / mTLS** (§7) | *Factory reset*, pero el MDM vuelve a emitir un certificado solo al reinscribir la tablet | La más alta: se recupera sin intervención |

Ninguna opción es 100 % a prueba de pérdida: un *factory reset* borra cualquier clave del dispositivo. Por diseño, la clave privada **no es recuperable**: si se pudiera extraer para tener un respaldo, también se podría robar.

### Procedimiento de recuperación (re-pairing)

1. El admin hace **unpair** de la estación desde el panel (`DELETE /api/stations/:id/device`).
2. El admin **rota el PIN** (`PATCH /api/stations/:id/pin`).
3. La tablet (la misma restaurada o una nueva) genera un **par de claves nuevo** y hace el pairing con `code + PIN` (§4.1).
4. La estación queda vinculada otra vez. El historial (arrivals, pickups, time entries, padrón) pertenece a la **estación**, no a la tablet, y queda intacto.

> No se permite un *re-pair* automático con solo el PIN mientras exista una vinculación activa: cualquiera que conozca el PIN podría reemplazar a la tablet legítima sin que nadie lo note.

---

## 6. Opción A: Capacitor + Android Keystore (recomendada)

La PWA (Vite + React) se empaqueta como APK nativo con **Capacitor**. El código web se reutiliza sin cambios; las capacidades nativas se exponen mediante plugins.

### 6.1 Por qué no basta una PWA pura

| Requisito | PWA pura | Capacitor |
|---|---|---|
| Android Keystore / Key Attestation | ❌ | ✅ |
| Forzar la red celular (`bindProcessToNetwork`) | ❌ | ✅ |
| Foreground service (WebSocket vivo en segundo plano) | ❌ | ✅ |
| Public-key pinning | ❌ | ✅ (ver la nota de §6.4) |
| RSRP/RSRQ/SINR, temperatura de batería, estado de la cámara | ❌ | ✅ |
| SQLite cifrado nativo | ⚠️ wasm + OPFS, desalojable | ✅ |

Una TWA (Trusted Web Activity) **no** resuelve nada de esto: sigue siendo Chrome por dentro.

### 6.2 Setup del proyecto (frontend)

1. Instalar Capacitor en el proyecto Vite:
   ```bash
   npm i @capacitor/core @capacitor/android
   npm i -D @capacitor/cli
   npx cap init "FaceLogic Estación" com.facelogic.station --web-dir dist
   npx cap add android
   ```
2. Ciclo de build: `npm run build && npx cap sync android`, y luego generar el APK/AAB firmado desde Android Studio o Gradle (`./gradlew assembleRelease`).
3. **Keystore de firma del APK** (no confundir con el Android Keystore del dispositivo): guardarlo de forma segura y respaldarlo. El backend validará el digest del certificado de firma en la attestation (§6.5).
4. Si el service worker de la PWA se mantiene, verificar que no cachee respuestas de la API de forma que interfiera con el WebView.

### 6.3 Plugin nativo de identidad (Kotlin)

Crear un plugin propio, `StationIdentityPlugin`, con tres métodos. Es poco código y evita depender de plugins de terceros para algo crítico.

| Método JS | Implementación Android |
|---|---|
| `generateKey({ challenge })` → `{ publicKey, attestationChain[] }` | `KeyPairGenerator.getInstance(KEY_ALGORITHM_EC, "AndroidKeyStore")` con `KeyGenParameterSpec.Builder(alias, PURPOSE_SIGN)` → `setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))`, `setDigests(DIGEST_SHA256)`, `setAttestationChallenge(challenge)`, `setIsStrongBoxBacked(true)` (con *fallback* a TEE si lanza `StrongBoxUnavailableException`). Devuelve la clave pública en SPKI DER base64 y la cadena de `keyStore.getCertificateChain(alias)`. |
| `sign({ data })` → `{ signature }` | `Signature.getInstance("SHA256withECDSA")` con la clave privada del alias; firma DER en base64. |
| `hasKey()` / `deleteKey()` | `keyStore.containsAlias(alias)` / `keyStore.deleteEntry(alias)` |

- Alias fijo, por ejemplo `facelogic_station_key`. Solo se genera si `hasKey()` es `false`.
- No usar `setUserAuthenticationRequired(true)`: la estación firma sin interacción humana.

### 6.4 Otros plugins nativos requeridos

| Plugin | API Android | Notas |
|---|---|---|
| Red celular | `ConnectivityManager.requestNetwork(NetworkRequest` con `TRANSPORT_CELLULAR` + `NET_CAPABILITY_INTERNET)` → `bindProcessToNetwork(network)` en `onAvailable`; si en `onLost` o por timeout no hay internet, `bindProcessToNetwork(null)` (Wi-Fi) | **Validar en el piloto** que el tráfico del WebView respeta el binding del proceso |
| Foreground service | `Service` con `startForeground()` y notificación persistente; `foregroundServiceType="dataSync"` (Android 14+) | Mantiene vivo el proceso, el WebSocket y la cola |
| Telemetría de red | `TelephonyManager.getSignalStrength()` → `CellSignalStrengthLte.getRsrp() / getRsrq() / getRssnr()`, `getNetworkOperatorName()` | Requiere `READ_PHONE_STATE` (el MDM la concede) |
| Batería | `BatteryManager` / `ACTION_BATTERY_CHANGED` (nivel, carga, `EXTRA_TEMPERATURE`) | |
| Pinning | `res/xml/network_security_config.xml` con `<pin-set>` (pin principal + pin de respaldo) | El pinning de `network_security_config` aplica a las conexiones nativas; **verificar** si aplica al tráfico del WebView. Si no, enrutar las llamadas críticas por HTTP nativo (`CapacitorHttp`) y el WebSocket por un cliente nativo (OkHttp con `CertificatePinner`) |
| SQLite cifrado | `@capacitor-community/sqlite` con cifrado (SQLCipher), clave protegida por el Keystore | |

### 6.5 Validación de la attestation en el backend

En `POST /api/stations/pair`, si se recibe `attestationChain`:

1. Verificar la cadena X.509 hasta la **raíz de Google Hardware Attestation**, y revisar el estado de revocación de los certificados contra la lista publicada por Google.
2. Parsear la extensión `KeyDescription` (OID `1.3.6.1.4.1.11129.2.1.17`) del certificado hoja y comprobar:
   - `attestationChallenge` == nonce emitido en `/pair/challenge`;
   - `attestationSecurityLevel` ∈ {`TrustedEnvironment`, `StrongBox`};
   - `attestationApplicationId`: `packageName = com.facelogic.station` y el digest del certificado de firma del APK coincide con el esperado (§6.2, paso 3);
   - opcional: `rootOfTrust.verifiedBootState = Verified` (dispositivo no rooteado ni con bootloader desbloqueado).
3. Verificar que la clave pública de la hoja coincide con `publicKey`.

Librerías Node posibles: `@peculiar/x509` + `@peculiar/asn1-android` para la cadena y la extensión. La verificación de firmas diaria (§4.2) usa solo `node:crypto`.

### 6.6 Política del MDM para la opción A

1. Instalar el APK como **app administrada** (*managed app*) y fijar la versión; las actualizaciones se publican por el MDM fuera del horario de clases.
2. **Lock task mode** (kiosco) con la app de la estación como única app permitida.
3. **Bloquear la desinstalación** y el **borrado de datos** de la app (políticas `uninstallBlocked`, impedir *clear data*).
4. Bloquear el *factory reset* desde Ajustes (`DISALLOW_FACTORY_RESET`) y desactivar la depuración USB.
5. Conceder los permisos en tiempo de ejecución por política: `CAMERA`, `READ_PHONE_STATE`, `POST_NOTIFICATIONS`.
6. Excluir la app de la optimización de batería.
7. El resto de la configuración de red de §4 del documento de infraestructura (datos móviles, *tethering* desactivado, zona horaria America/Lima, etc.).

### 6.7 Flujo de instalación de una tablet (opción A)

1. El MDM inscribe la tablet (*fully managed / device owner*) y aplica la política §6.6.
2. Se instala el APK; la app arranca en kiosco y muestra la pantalla de pairing.
3. El técnico ingresa el **código de estación** y el **PIN** entregado al crear la estación.
4. La app pide `/pair/challenge`, genera el par de claves con la attestation (§6.3) y llama a `/pair`.
5. Pairing exitoso → la app hace `/auth/challenge` + `/auth/verify`, obtiene el JWT, abre el WebSocket y descarga el padrón completo.
6. A partir de aquí, cada reconexión repite solo el paso de `/auth/*`; el PIN ya no se usa.

---

## 7. Opción B: certificado de cliente emitido por el MDM (mTLS)

La identidad la resuelve la capa TLS: cada tablet tiene un **certificado de cliente** con su clave en el KeyChain de Android (respaldado por hardware), emitido y renovado por el MDM.

### 7.1 Infraestructura de certificados (PKI)

1. Crear una **CA privada** (raíz offline + CA intermedia para dispositivos), o usar el conector SCEP/PKI que ofrezca el MDM.
2. Configurar en el MDM un **perfil de certificado** (SCEP o equivalente):
   - la clave se genera **en el dispositivo** (no la genera la CA ni el MDM);
   - Subject/SAN con un identificador estable del dispositivo, por ejemplo `CN=<deviceId del MDM>` o el número de serie;
   - validez de 1 año con **renovación automática** antes del vencimiento.

### 7.2 Terminación TLS en el servidor

1. El *edge* que termina TLS debe validar certificados de cliente, por ejemplo nginx/Envoy/Caddy delante del backend:
   ```nginx
   ssl_client_certificate /etc/ssl/facelogic-device-ca.pem;
   ssl_verify_client optional;   # las rutas de usuario no llevan certificado
   ssl_crl /etc/ssl/facelogic-device-ca.crl;
   proxy_set_header X-Client-Verify  $ssl_client_verify;
   proxy_set_header X-Client-Subject $ssl_client_s_dn;
   ```
2. El backend Node **solo confía** en `X-Client-*` si la request viene del proxy (red privada o secreto compartido) y **sobrescribe o elimina** esos headers si llegan desde fuera.
3. **Hosting:** el proyecto despliega en Vercel, que hasta donde sabemos no expone la validación de certificados de cliente en sus funciones. **Confirmar antes de elegir esta opción**; si no está disponible, hace falta un proxy propio (o un *edge* que sí lo soporte) delante de la API de estaciones.

### 7.3 Binding certificado → estación

1. Primer arranque: la tablet llama a `POST /api/stations/pair` **con el certificado presentado** y `code + PIN`.
2. El backend toma `X-Client-Subject` (verificado), valida el PIN y guarda `deviceCertSubject` en la estación (409 si ya tiene uno).
3. Peticiones siguientes: `authenticateStation` resuelve la estación por `deviceCertSubject`. No hace falta *challenge-response*: el handshake TLS ya prueba que la tablet posee la clave.
4. Se hace el binding por **Subject**, no por *fingerprint*: así la renovación automática del certificado (que cambia el *fingerprint*) no rompe la vinculación.

### 7.4 Cliente

- **PWA en Chrome administrado:** política `AutoSelectCertificateForUrls` para el dominio de la API, de modo que Chrome presenta el certificado sin preguntar. Pero con PWA pura siguen faltando la red celular forzada, el foreground service y la telemetría de señal (§6.1).
- **Capacitor:** el WebView no presenta certificados de cliente automáticamente. Hay que implementar `onReceivedClientCertRequest` con `KeyChain.getPrivateKey()` / `getCertificateChain()` (el alias lo concede el MDM), o hacer las llamadas por un cliente HTTP nativo con ese `KeyManager`.

### 7.5 Recuperación (opción B)

1. *Factory reset* → el MDM reinscribe la tablet y emite un **certificado nuevo automáticamente**.
2. Si el nuevo certificado conserva el mismo Subject (mismo `deviceId` o serial), la estación lo reconoce **sin intervención**.
3. Si es una tablet distinta (Subject nuevo): *unpair* + rotación del PIN + pairing, igual que en §5.
4. **Revocación** (robo o baja): revocar el certificado en la CA/MDM (CRL/OCSP) y hacer *unpair* en el backend.

---

## 8. Recomendación

- **Opción A (Capacitor + Keystore)** es la base recomendada: es la única que cumple el documento de infraestructura completo (red celular forzada, foreground service, telemetría, pinning) y no depende de que el hosting soporte mTLS.
- **Opción B (mTLS por MDM)** ofrece la mejor recuperación automática, pero exige una PKI, un proxy que valide certificados de cliente y, con PWA pura, deja sin cubrir los requisitos de red y de ejecución en segundo plano. Puede sumarse más adelante sobre la opción A como segundo factor.
- **PWA pura con WebCrypto** solo es aceptable para un piloto corto, asumiendo que la clave puede perderse y que no se cumplen los requisitos de red ni de segundo plano.

---

## 9. Decisión pendiente: uso del PIN

El PIN se definió como "inicio de sesión para un evento de la estación". Hay que confirmar cuál de estos dos usos tendrá:

1. **Credencial de pairing** (§4.1): se usa una vez para vincular la tablet. La validación es solo server-side y el hash nunca sale del backend.
2. **Desbloqueo local** (acceso a configuración o salida del kiosco): debe funcionar **offline**, así que la tablet necesitaría el hash sincronizado. Con 10⁶ combinaciones, un hash extraído del dispositivo se rompe offline por fuerza bruta. Si se elige esta opción, conviene un PIN más largo o un secreto de desbloqueo distinto del de pairing.
