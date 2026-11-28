# Comparación entre `src/` y `docs/openapi-a.yml`

## Resumen

`src/` está **bastante alineado** con `docs/openapi-a.yml`: los **10 endpoints del contrato están implementados** con los mismos verbos y rutas, y el flujo de negocio (reserva en M4 → oferta en M3 → aceptación única → viaje en M6 → eventos en M8/M9) coincide. Las diferencias están más en **detalles de contrato** (formatos de error, campos de respuesta, códigos extra) que en la lógica.

## Rutas del contrato vs. código

| OpenAPI | Implementación | Estado |
|---|---|---|
| `POST /solicitudes/estimacion` | `src/main.js:503` | ✅ |
| `POST /solicitudes` | `src/main.js:531` | ✅ |
| `POST /solicitudes/desde-reserva` | `src/main.js:628` | ✅ |
| `GET /solicitudes/{id}` | `src/main.js:750` | ✅ |
| `POST /solicitudes/{id}/cancelar` | `src/main.js:760` | ✅ |
| `GET /solicitudes/{id}/ofertas` | `src/main.js:712` | ✅ |
| `GET /conductores/{id}/ofertas` | `src/main.js:734` | ✅ |
| `POST /api/v1/offers/{offerId}/driver-response` | `src/respuesta/rutas.js:67` | ✅ |
| `POST /api/v1/ofertas/{oferta_id}/responder` | `src/respuesta/rutas.js:75` | ✅ |
| `GET /solicitudes/{id}/historial` | `src/main.js:723` | ✅ |

**Rutas extra** (no están en el OpenAPI):

- `GET /solicitudes` — listado para el panel administrativo del frontend.
- `DELETE /solicitudes/:id` — no forma parte del contrato; es la más delicada.
- `GET /health` y `GET /health/ready` — sondas operativas.
- `POST /ofertas/:ofertaId/respuesta` — alias de compatibilidad interna.

## Diferencias que sí conviene corregir

### 1. Formato de errores `problem+json` incompleto

`src/main.js:434-450` solo convierte a `application/problem+json` las rutas que empiezan con `/solicitudes`, `/conductores/` o `/api/v1/ofertas/`. La ruta vigente de M3 es `/api/v1/offers/...`, por lo que sus `401/403` responden JSON simple, no `application/problem+json` como exige el contrato.

### 2. `ConflictoRespuestaOferta` pierde `motivo`

El wrapper copia `codigo` desde `body.error.codigo`, pero `motivo` lo busca en `body.motivo` y el código lo devuelve dentro de `body.error.motivo` (`src/asignacion/resultados.js:94-97`). El `409` queda sin el campo obligatorio `motivo`. Además se emite `solicitud_no_buscando`, que no está en el enum del contrato (`ya_asignada | solicitud_cancelada | ya_aceptada`).

### 3. `503` de `/api/v1/ofertas/{id}/responder`

El contrato pide `application/json` con `{ error, codigo }`, pero el wrapper lo convierte a `problem+json` por ser una ruta del contrato. En cambio, el `503` de `driver-response` sí queda como JSON simple.

### 4. Códigos `502` no documentados

`estimarTarifa` y el alta de solicitud devuelven `502` cuando M4/M7 responden de forma incompleta (`src/main.js:389`, `517`, `569`). El OpenAPI solo lista `400/401/403/409/422/503` para esas operaciones.

### 5. `Solicitud` responde un formato híbrido

`mapSolicitud` (`src/main.js:41-71`) devuelve los campos `snake_case` del contrato **más** campos internos (`solicitudId`, `clienteId`, `origen: {lat,lng}`, `costo`, `tipoActivacion`, `creadaEn`, etc.). El esquema no tiene `additionalProperties: false`, así que no rompe, pero expone campos no documentados. Faltan campos opcionales previstos:

- `estado_busqueda` — el contrato dice que se informa desde el inicio del despacho; no aparece en `src/`.
- `nombre_cliente`, `nombre_conductor`, `actualizada_en` — tampoco aparecen en `src/`.

### 6. Auditoría incompleta

`mapEventoContrato` mapea los 7 tipos internos a los 13 del enum, pero nunca se emiten `CONDUCTOR_ASIGNADO`, `VIAJE_CREADO` ni `VIAJE_CANCELADO`. `BUSQUEDA_AGOTADA` y `ERROR_INTEGRACION` se infieren del texto de `detalle`, lo cual es frágil.

## Diferencias menores / aceptables

- **Autenticación dual**: además del JWT, se admite `x-m5-internal-token` para el BFF. Es una extensión deliberada, no está en el contrato. `POST /solicitudes` exige `Idempotency-Key` solo para JWT; con token interno se genera una clave nueva (pierde idempotencia).
- **Cuerpos más permisivos**: se aceptan `origen: {lat,lng}` y `tipoVehiculo` junto a los campos `snake_case`, aunque los esquemas dicen `additionalProperties: false`.
- **Estado `PENDIENTE_ASIGNACION`** en la cancelación (`src/main.js:770`) no existe en `EstadoSolicitud`.
- **M2 en desarrollo**: `src/comun/tokenM2.js` firma un token HS256 local; el contrato describe un JWT de Keycloak con rol `SERVICIO` (se puede configurar con `M2_TOKEN`).
- **Código legacy**: `src/clientes/ClienteM3M4.js` usa rutas viejas (`POST /buscar`, `/conductores`) y solo aparece en tests y en un fallback de `busquedaService.js`; no se usa en el flujo real de `main.js`.
- **M7**: no se envía explícitamente el scope `tarifas:read`, se usa un token configurado por entorno.

## Integraciones (`x-integraciones`)

Coinciden con el contrato:

- **M2**: `GET /api/v1/clientes/{clienteId}/estado-cuenta`.
- **M3**: `POST /api/v1/integration/m5/offers` y `POST /api/v1/integration/drivers/dispatch-info`.
- **M4**: `GET /api/v1/conductores/cercanos?limite=100` y `POST /api/v1/conductores/{id}/reserva` con `RESERVADO` / `LIBERADO`.
- **M6**: `POST /trips` con `requestId` persistido por intento y rotado en redespacho.
- **RabbitMQ**: `movilidad.eventos` / `trips.trip.cancelled`, cola `m5.trip.cancelled` y DLQ.
- **M7**: `POST /api/v1/tarifas/estimaciones` con `auto|moto` y `duracion_estimada_min = ceil(eta)`.
- **M8**: outbox con `VIAJE_SOLICITADO` y `VIAJE_ASIGNADO`, mismo `eventoId` en reintentos.
- **M9**: callback `CONFIRMADA/VENCIDA`, sin cola durable (según el contrato).

## Prioridad sugerida

1. Arreglar el wrapper de errores: propagar `motivo` e incluir `/api/v1/offers`.
2. Reemplazar los `502` por `503` (o documentarlos en el OpenAPI).
3. Decidir si se mantienen los campos internos en `Solicitud` o se exponen solo los del contrato.
4. Completar los tipos de eventos de auditoría que faltan.
