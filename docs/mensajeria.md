# Mensajería sincrónica y asincrónica en M5

Este documento describe cómo se comunican los componentes de `src/` entre sí y con los demás módulos (M2, M3, M4, M6, M7, M8, M9), qué mecanismo usa cada flujo y qué garantías ofrece el código actual.

La idea central es:

> **M5 confirma primero en su base de datos y recién después avisa a otros módulos.**  
> Un fallo externo no revierte la operación local: se registra y se reintenta por otro mecanismo.

---

## 1. Resumen

En `src/` conviven dos estilos de comunicación:

| Estilo | Mecanismo | Ejemplos |
|---|---|---|
| **Sincrónico** | HTTP request/response con timeout y reintentos | validar cliente en M2, buscar candidatos en M4, estimar tarifa en M7, enviar ofertas a M3, crear viaje en M6, notificar a M9 |
| **Asincrónico** | RabbitMQ, outbox y jobs periódicos | cancelaciones de M6, hitos hacia M8, tandas de ofertas, vencimientos, reintento de alta de viaje |

Además, el frontend no recibe notificaciones push: consulta el estado con **polling** cada pocos segundos.

```mermaid
flowchart LR
  FE[Frontend / BFF] -->|HTTP| M5[M5 - API]
  M9[M9] -->|HTTP desde-reserva| M5

  M5 -->|HTTP sync| M2[M2]
  M5 -->|HTTP sync| M3[M3]
  M5 -->|HTTP sync| M4[M4]
  M5 -->|HTTP sync| M6[M6]
  M5 -->|HTTP sync| M7[M7]
  M5 -->|HTTP sync| M9

  M6 -->|RabbitMQ TripCancelled| M5
  M5 -->|Outbox + job| M8[M8]

  subgraph Jobs internos
    J1[Tandas]
    J2[Vencimientos]
    J3[Viajes pendientes]
    J4[Recuperar despachos]
  end
  J1 --> M5
  J2 --> M5
  J3 --> M5
  J4 --> M5
```

---

## 2. Mensajería sincrónica (HTTP)

### 2.1 Entradas

M5 expone endpoints REST y responde en el momento:

| Endpoint | Origen | Comportamiento |
|---|---|---|
| `POST /api/v1/solicitudes/estimacion` | Frontend / BFF | Consulta M4 y M7 y devuelve la tarifa estimada |
| `POST /api/v1/solicitudes` | Frontend / BFF | Valida, persiste y responde `201`; el despacho sigue en segundo plano |
| `POST /api/v1/solicitudes/desde-reserva` | M9 | Activa una reserva y crea la solicitud |
| `POST /api/v1/solicitudes/:id/cancelar` | Frontend / BFF | Cancela mientras la solicitud no esté asignada |
| `GET /api/v1/solicitudes/:id` | Frontend / BFF | Devuelve el estado actual (polling) |
| `POST /api/v1/offers/:offerId/driver-response` | M3 | Recibe `ACCEPTED` o `REJECTED` del conductor |
| `POST /api/v1/ofertas/:ofertaId/responder` | Compatibilidad interna | Alias del anterior con el modelo interno de M5 |

La autenticación se resuelve en `src/main.js`:

- El BFF usa el secreto interno `x-m5-internal-token`.
- Los consumidores del contrato usan JWT de Keycloak.
- M9 y M3 usan JWT de servicio con rol o scope específico.

### 2.2 Salidas

Los clientes HTTP se construyen en `crearDependencias()` (`src/main.js:347-366`):

| Destino | Operación | ¿Reintenta? | Idempotencia |
|---|---|---|---|
| M2 | `GET /api/v1/clientes/{id}/estado-cuenta` | Sí (GET) | No aplica |
| M4 | `GET /conductores/cercanos` | Sí, con lógica propia en `busquedaService` | No aplica |
| M4 | `GET /rutas/estimacion` | Sí (GET) | No aplica |
| M4 | `POST /reserva` | Solo con clave de idempotencia | `reservar:{solicitudId}:{conductorId}` |
| M4 | `POST` de liberación | Solo con clave de idempotencia | `liberar:{solicitudId}:{conductorId}` |
| M7 | `POST /api/v1/tarifas/estimaciones` | No, porque el POST no lleva clave | No aplica |
| M3 | `POST /api/v1/solicitudes/ofertas/lotes` | Solo con clave de idempotencia | `ofertas:{solicitudId}:{huella}` |
| M3 | `GET /conductores/{id}/estado` | Sí (GET) | No aplica |
| M6 | `POST /api/v1/trips` | Solo con clave de idempotencia | `viaje:{requestId}` |
| M9 | `POST /reservas/{id}/despacho` | Solo con clave de idempotencia | Hash de `reservaId:solicitudId:resultado` |
| M8 | `POST /api/v1/eventos` | Lo maneja el outbox, no el request | `eventoId` |

### 2.3 Cliente HTTP (`src/comun/clienteHttp.js`)

Reglas que aplica el cliente:

1. **Siempre hay timeout.** Por defecto 2 s; en `main.js` se configuran 3 s para los módulos externos.
2. **Solo se reintenta lo reintentable:**
   - errores de red,
   - timeout,
   - `429`,
   - `5xx`.
3. **Un `4xx` no se reintenta.**
4. **Un POST solo se reintenta si trae `Idempotency-Key`.** Así un reintento no duplica efectos.
5. **Backoff exponencial con jitter:** `esperaBase * 2^(intento-1) + jitter`.
6. **Respeta `Retry-After`** cuando el otro servicio lo informa.

El cliente devuelve el JSON parseado o el texto de la respuesta, y lanza `ErrorServicioExterno` con `estado`, `intentos` y `retryAfterMs`.

### 2.4 Idempotencia

Los puntos principales:

| Flujo | Clave / mecanismo |
|---|---|
| Alta de solicitud | `Idempotency-Key` del cliente + huella SHA-256 de los datos; tabla `IdempotenciaSolicitud` con clave única `(clave, operacion, identidadId)` |
| Ofertas a M3 | Hash de los `ofertaId` ordenados |
| Reserva y liberación en M4 | `solicitudId` + `conductorId` |
| Alta del viaje en M6 | `requestId = solicitudId` |
| Hitos a M8 | `eventoId` UUID generado por M5 |
| Eventos de cancelación M6 | `eventId` + `payloadHash` en `EventoM6Procesado` |
| Resultado de reserva a M9 | Hash de `reservaId:solicitudId:resultado` |

Si se repite la misma clave con los mismos datos, M5 devuelve el resultado existente. Si se repite con datos distintos, responde `409`.

### 2.5 La regla “primero la base, después los avisos”

En los flujos críticos, M5 hace una transacción local y, **después del commit**, ejecuta los avisos externos:

- Confirmar la asignación del conductor.
- Consultar el vehículo activo en M3.
- Crear el viaje en M6.
- Encolar el hito para M8.
- Liberar reservas en M4.
- Notificar a M9 el resultado de la reserva.

Cada aviso se ejecuta con timeout y, si falla, se acumula en `avisosFallidos` y se registra en el historial/metricas. **La asignación ya confirmada no se deshace.**

Ejemplo: `src/asignacion/procesarAceptacion.js:194-228`.

---

## 3. Mensajería asincrónica

### 3.1 RabbitMQ: cancelaciones de M6

Archivos:

- `src/integraciones/m6Consumer.js`
- `src/integraciones/m6Cancelaciones.js`

#### Configuración actual del consumidor

| Elemento | Valor en el código |
|---|---|
| Exchange | `movilidad.eventos` (topic, durable) |
| Routing key | `trips.trip.cancelled` |
| Cola | `m5.trip.cancelled` (durable) |
| Dead Letter Queue | `m5.trip.cancelled.dlq` |
| Prefetch | `1` |
| Reconexión | cada 3 s |

> ⚠️ Ver la sección de observaciones: la documentación OpenAPI menciona otros nombres (`m6.events`, `trip.cancelled`, `m5.trips`).

#### Procesamiento y ACK

| Situación | Acción |
|---|---|
| Mensaje procesado correctamente | `ack` |
| JSON inválido | `nack(mensaje, false, false)` → DLQ |
| Error con `noReintentar` | `nack(mensaje, false, false)` → DLQ |
| Error reintentable | `nack(mensaje, false, true)` → vuelve a la cola; además cierra la conexión y reconecta |

El consumidor usa `prefetch(1)`: procesa un mensaje por vez para no saturar las llamadas externas.

#### Deduplicación

Cada evento se registra en la tabla `EventoM6Procesado` dentro de la misma transacción que aplica los cambios:

- Si el `eventId` ya existe con el mismo `payloadHash`, se devuelve `duplicado` sin repetir efectos.
- Si el `eventId` existe con otro contenido, se lanza un error `noReintentar` y el mensaje va a la DLQ.

#### Redespacho

Si el evento `TripCancelled` cumple:

```text
requiresRedispatch === true
cancelledBy === "DRIVER"
reason !== "CLIENT_NO_SHOW"
```

M5, en una transacción:

1. Cancela la solicitud anterior.
2. Registra el evento de cancelación.
3. Crea una **nueva** solicitud con un nuevo `solicitudId` y `requestIdM6`.
4. Registra el evento de solicitud creada.

Después del commit:

1. Informa la métrica de solicitud creada.
2. Encola el hito `VIAJE_SOLICITADO` para M8.
3. Inicia el despacho de la nueva solicitud.

Si no corresponde redespacho, la solicitud queda cancelada y no se inicia otra búsqueda.

### 3.2 Outbox hacia M8

Archivo: `src/integraciones/m8Outbox.js`.

M5 informa a M8 estos hitos:

- `VIAJE_SOLICITADO`
- `VIAJE_ASIGNADO`
- `SOLICITUD_CANCELADA`
- `BUSQUEDA_SIN_CONDUCTOR`

#### Encolado

`encolarHito()` hace un `upsert` en la tabla `NotificacionM8` con clave única:

```text
(solicitudId, requestIdM6, tipo)
```

Esto lo hace idempotente: encolar dos veces el mismo hito no genera dos avisos.

El cuerpo del evento incluye:

- `eventoId` UUID,
- `tipo`,
- `origen: "M5"`,
- `ocurridoEn`,
- `solicitudId`,
- `viajeId` cuando ya existe,
- `reservaId` cuando corresponde,
- destinatarios,
- detalle (tipo de vehículo, importe, motivo).

#### Envío

Un ciclo cada 2 s:

1. Toma hasta 25 filas `PENDIENTE` con `proximoIntento <= ahora`.
2. Hace `POST /api/v1/eventos` con `Idempotency-Key = eventoId`.
3. Marca `ENVIADA` o reprograma el siguiente intento.
4. Ante error definitivo, marca `FALLIDA` y registra `ERROR_INTEGRACION`.

Reintentos:

- máximo **8 intentos**,
- backoff exponencial,
- espera máxima **5 minutos**,
- respeta `Retry-After`.

Orden:

- `VIAJE_ASIGNADO` espera mientras `VIAJE_SOLICITADO` siga `PENDIENTE`.
- Los demás hitos no tienen ordenamiento estricto entre sí.

Si `M8_URL` no está configurada, el outbox no se crea y M5 arranca con un warning.

### 3.3 Jobs internos

Los jobs usan la base de datos como reloj y como fuente de verdad. No hay un `setTimeout` por solicitud, así que un reinicio no pierde trabajo.

| Job | Frecuencia | Lote | Qué hace |
|---|---:|---:|---|
| `jobTandas` | 2 s | 50 | Envía la siguiente tanda de ofertas |
| `jobVencimientos` | 5 s | 100 | Marca ofertas vencidas, libera conductores y evalúa búsqueda agotada |
| `jobViajesPendientes` | 15 s | — | Reintenta el alta en M6 de solicitudes `asignada` sin `viajeId` |
| `recuperarDespachos` | 5 s | — | Reintenta despachos `buscando` sin búsqueda activa |

#### `jobTandas`

- Busca búsquedas activas con `proximaTandaEn <= ahora`.
- Procesa una por una, porque cada tanda hace llamadas a M4 y M3.
- La concurrencia se resuelve con `reclamarTanda`, una escritura condicional que garantiza que solo una instancia envíe cada tanda.

#### `jobVencimientos`

- Marca cada oferta vencida con una escritura condicional (`PENDIENTE` + vencida).
- Libera al conductor en M4.
- Evalúa si la búsqueda quedó agotada.
- Una falla en una oferta no frena al resto.

#### `jobViajesPendientes`

- Busca solicitudes `asignada` con `conductorId` pero sin `viajeId`.
- Reintenta `notificaciones.conductorAsignado()`.
- Backoff: 5 s, 10 s, 20 s… hasta 5 minutos.
- Máximo 20 intentos.
- Un error `noReintentar` (por ejemplo, `409` de M6) lo deja terminal.
- El estado de reintentos vive en memoria, pero la base sigue siendo la fuente de verdad: al reiniciar, la consulta se reconstruye desde “asignada sin viaje”.

### 3.4 Fire-and-forget y polling

- `informarHito()` (`src/main.js:520-525`) encola el hito a M8 sin bloquear la respuesta HTTP.
- `despacharSolicitud()` se invoca con `void` (`src/main.js:740-746`): el cliente recibe `201` y el despacho continúa en segundo plano.
- Un `Set` en memoria (`despachosEnCurso`) evita disparar dos veces el mismo despacho dentro del mismo proceso.
- El frontend consulta `GET /api/v1/solicitudes/:id` cada ~4 s. No hay WebSocket ni SSE.

---

## 4. Garantías del conjunto

| Garantía | Cómo se logra |
|---|---|
| **At-least-once** | Reintentos HTTP, reencolado en RabbitMQ y outbox con reintentos |
| **Efectos únicos** | Claves de idempotencia, `eventId`, `requestId`, `reservaId`, huellas y tablas de deduplicación |
| **Asignación única** | `updateMany` condicional sobre la solicitud (`buscando` → `asignada`) |
| **Tandas únicas** | `reclamarTanda` condicional sobre `proximaTandaEn` |
| **Consistencia local** | Transacciones Prisma para solicitud, oferta, búsqueda y eventos |
| **Tolerancia a fallos externos** | Timeout, reintentos acotados, DLQ, jobs de recuperación y `ERROR_INTEGRACION` |
| **Desacople del request** | El usuario no espera a M6, M8 ni al despacho completo |
| **Backpressure** | `prefetch(1)` en RabbitMQ y lotes de 25/50/100 en los jobs |

Lo que **no** hay:

- No hay transacción distribuida entre módulos.
- No hay garantía de orden total entre todos los eventos de M8.
- No hay reintento dedicado para la notificación a M9; si falla, queda como aviso fallido.

---

## 5. Flujos de ejemplo

### 5.1 Alta de una solicitud inmediata

```mermaid
sequenceDiagram
  participant FE as Frontend/BFF
  participant M5 as M5
  participant M2 as M2
  participant M4 as M4
  participant M7 as M7
  participant DB as MySQL
  participant M8 as M8 (outbox)

  FE->>M5: POST /solicitudes (Idempotency-Key)
  M5->>M5: valida token, datos e idempotencia
  M5->>M2: GET estado-cuenta
  M2-->>M5: ACTIVO
  M5->>M4: GET rutas/estimacion
  M4-->>M5: distancia + ETA
  M5->>M7: POST tarifas/estimaciones
  M7-->>M5: tarifa
  M5->>DB: transacción (solicitud + idempotencia + evento)
  M5-->>FE: 201 Created
  M5->>M8: encola VIAJE_SOLICITADO (async)
  M5->>M5: inicia despacho (async)
```

Etapas del despacho posterior:

1. M5 pide candidatos a M4.
2. Abre la búsqueda en la base.
3. Reserva conductores de a uno en M4.
4. Guarda las ofertas en una transacción.
5. Envía el lote a M3.
6. Si M3 falla, las ofertas quedan pendientes y vencen; el job de vencimientos limpia y adelanta la siguiente tanda.

### 5.2 Aceptación de una oferta

```mermaid
sequenceDiagram
  participant M3 as M3
  participant M5 as M5
  participant DB as MySQL
  participant M4 as M4
  participant M6 as M6
  participant M8 as M8 (outbox)
  participant M9 as M9

  M3->>M5: POST /offers/:id/driver-response (ACCEPTED)
  M5->>M5: valida JWT, oferta y Idempotency-Key
  M5->>DB: transacción (asignar + aceptar + cancelar hermanas + cerrar búsqueda + eventos)
  M5->>M3: GET vehículo activo
  M5->>M6: POST /trips (requestId = solicitudId)
  M6-->>M5: tripId
  M5->>DB: guarda viajeId
  M5->>M8: encola VIAJE_ASIGNADO
  M5->>M4: libera reservas restantes
  M5->>M9: notifica resultado de reserva (si aplica)
  M5-->>M3: 200 { repetida }
```

Si falla M6:

- La asignación queda firme.
- Se registra `ERROR_INTEGRACION`.
- `jobViajesPendientes` reintenta el alta.
- Un `409` de M6 no se reintenta.

### 5.3 Cancelación notificada por M6

```mermaid
sequenceDiagram
  participant M6 as M6
  participant RMQ as RabbitMQ
  participant M5 as M5
  participant DB as MySQL

  M6->>RMQ: TripCancelled
  RMQ->>M5: consume
  M5->>M5: valida evento
  M5->>DB: transacción (dedup eventId + cancelar)
  alt requiresRedispatch
    M5->>DB: crea nueva solicitud
    M5->>M5: encola VIAJE_SOLICITADO y despacha
  end
  M5-->>RMQ: ack
```

Si el evento es inválido o no debe reintentarse, M5 hace `nack` y el mensaje va a la DLQ.

---

## 6. Configuración

| Variable | Uso | Valor por defecto |
|---|---|---|
| `M6_RABBITMQ_URL` | Activa el consumidor de cancelaciones | Sin valor: no se consume |
| `M8_URL` | Activa el outbox hacia M8 | Sin valor: no se envía |
| `M2_URL` | Validación de cuenta | Obligatoria |
| `M3_URL`, `M4_URL`, `M6_URL`, `M7_URL`, `M9_URL` | Integraciones HTTP | Según entorno |
| `TAMANO_TANDA` | Conductores por tanda | `3` |
| `ESPERA_TANDA_MS` | Espera entre tandas | `20000` |
| `VIGENCIA_OFERTA_MS` | Vida de una oferta | `30000` |
| `PLAZO_BUSQUEDA_MS` | Plazo total de búsqueda | `180000` |
| `REINTENTO_DESPACHO_MS` | Recuperación de despachos | `5000` |

También se pueden cambiar las rutas de integración con `M3_RUTA_ENVIAR_OFERTAS`, `M6_RUTA_CREAR_VIAJE`, `M4_RUTA_RESERVAR`, `M4_RUTA_LIBERAR`, etc.

---

## 7. Observaciones y discrepancias

1. **Nombres de RabbitMQ distintos entre código y documentación.**
   - Código: `movilidad.eventos` / `trips.trip.cancelled` / `m5.trip.cancelled`.
   - OpenAPI (`docs/openapi-m5-actualizado-v1.5.3.yml`): `m6.events` / `trip.cancelled` / `m5.trips`.
   - Si M6 publica según el OpenAPI, el consumidor actual no recibiría los eventos. Conviene unificar.

2. **El outbox no es estrictamente transaccional.**
   - El hito se encola después del commit, no dentro de la misma transacción.
   - Si el proceso cae entre el commit y el `upsert`, el hito puede perderse.
   - Es un outbox de reintento, no un outbox transaccional estricto.

3. **M9 no tiene job de reintento dedicado.**
   - Si falla la notificación del resultado de la reserva, queda registrada como aviso fallido, pero no se reintenta automáticamente.

4. **El estado de `jobViajesPendientes` vive en memoria.**
   - Al reiniciar se pierde el backoff, pero la base permite reconstruir las solicitudes pendientes.

5. **El orden en M8 es parcial.**
   - Solo `VIAJE_ASIGNADO` espera a `VIAJE_SOLICITADO`.
   - Otros hitos pueden enviarse en cualquier orden.

6. **La tabla `Evento` no es mensajería.**
   - Es historial/auditoría de la solicitud, no una cola ni un outbox.

7. **M7 no se reintenta ante error.**
   - Su `POST` no lleva clave de idempotencia, por lo que `clienteHttp` no lo reintenta.

8. **Redespacho: documento y código pueden diferir.**
   - El código crea una solicitud nueva con `intentoDespacho: 1`.
   - Alguna documentación describe “incrementar el intento”; conviene alinear el texto con la implementación.

---

## 8. Mapa de archivos

| Archivo | Rol |
|---|---|
| `src/main.js` | API, autenticación, arranque de jobs, outbox y consumidor |
| `src/comun/clienteHttp.js` | Cliente HTTP con timeout, reintentos e idempotencia |
| `src/comun/tokenServicio.js` | Token M2M de Keycloak para llamadas salientes |
| `src/integraciones/m6Consumer.js` | Consumidor RabbitMQ de cancelaciones |
| `src/integraciones/m6Cancelaciones.js` | Validación, deduplicación y redespacho |
| `src/integraciones/m8Outbox.js` | Outbox de hitos hacia M8 |
| `src/integraciones/jobViajesPendientes.js` | Reintento del alta de viaje en M6 |
| `src/ofertas/despacho.js` | Despacho por tandas |
| `src/ofertas/jobTandas.js` | Job de tandas siguientes |
| `src/respuesta/jobVencimientos.js` | Job de ofertas vencidas |
| `src/respuesta/rutas.js` | Entrada de respuestas de M3 |
| `src/asignacion/procesarAceptacion.js` | Asignación única y avisos post-commit |
| `src/asignacion/notificaciones.js` | Adaptadores hacia M3, M4 y M6 |
| `src/asignacion/procesarCancelacion.js` | Cancelación iniciada por el cliente |
| `src/busqueda/busquedaService.js` | Consulta y reintento de candidatos en M4 |
| `bd/prisma/schema.prisma` | Tablas `NotificacionM8`, `EventoM6Procesado`, `IdempotenciaSolicitud`, etc. |

---

## 9. Regla para nuevos flujos

Al agregar una integración nueva, conviene mantener este orden:

1. Validar y persistir localmente en una transacción.
2. Responder al llamador.
3. Ejecutar los avisos externos después del commit.
4. Usar timeout y reintentos acotados.
5. Enviar una clave de idempotencia en todo lo que no sea `GET`.
6. Si el aviso puede fallar y no se puede perder, encolarlo en una tabla y procesarlo con un job.
7. Registrar el error en el historial y en las métricas cuando el aviso falle de forma definitiva.
