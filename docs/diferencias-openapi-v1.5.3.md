# Diferencias y tareas pendientes: `src/main.js` (y módulos asociados) vs `docs/openapi-m5-actualizado-v1.5.3.yml`

Este documento detalla las brechas detectadas entre la implementación actual en `src/main.js` (junto con los módulos que orquesta en `src/`) y el contrato definido en `docs/openapi-m5-actualizado-v1.5.3.yml`.

---

## 1. Enrutamiento, prefijo `/api/v1` y seguridad

| Aspecto | Contrato OpenAPI (`v1.5.3`) | Estado actual en `src/main.js` | Qué falta hacer |
| :--- | :--- | :--- | :--- |
| **Prefijo base** | `servers: [{ url: /api/v1 }]` para todos los endpoints (`/solicitudes/*`, `/conductores/*`, `/ofertas/*`). | `/solicitudes/*` y `/conductores/:conductorId/ofertas` están montados en la raíz (`/`). Solo `rutas.js` y `rutasConsulta.js` están bajo `/api/v1`. | Montar las rutas del contrato bajo `/api/v1` (manteniendo alias de compatibilidad para el BFF si hiciera falta). |
| **Rutas duplicadas** | Una única definición por operación (`listarOfertasSolicitud`, `listarOfertasConductor`, `obtenerHistorialSolicitud`). | Existen definiciones duplicadas: una en `src/main.js` (en `/`) y otra en `src/respuesta/rutasConsulta.js` (en `/api/v1`). | Unificar en un solo router bajo `/api/v1` y eliminar la duplicación. |
| **Autenticación en `/solicitudes/:id/ofertas` y `/solicitudes/:id/historial`** | Requiere JWT Bearer válido (`401` si falta o es inválido, `403` si no tiene rol/permiso). | El middleware de `app.use("/solicitudes", ...)` excluye `GET /^\/[^/]+\/(ofertas|historial)$/` de `autenticarApi`. Sin token, `req.identidad` queda `undefined` y devuelve `403` en vez de `401`. | Quitar esa exclusión del middleware para que exija autenticación y responda `401` cuando falte el token. |
| **Rutas fuera del contrato** | No existen en el OpenAPI. | `GET /solicitudes`, `DELETE /solicitudes/:id` y `POST /api/v1/offers/:offerId/driver-response`. | Documentarlas como endpoints internos/BFF o restringir su exposición en el API Gateway. |

---

## 2. Formato de errores (`application/problem+json`) y validaciones

1. **Cobertura del formateador RFC 7807 (`application/problem+json`)**:
   - En `src/main.js`, el middleware que convierte errores a `application/problem+json` filtra por:
     `req.path.startsWith("/solicitudes") || req.path.startsWith("/conductores/") || req.path.startsWith("/api/v1/ofertas/")`.
   - Si las rutas se sirven bajo `/api/v1/solicitudes` o `/api/v1/conductores/`, dejarán de coincidir con ese filtro y devolverán `{ error, codigo }` en `application/json`.
   - **Pendiente**: actualizar el filtro para cubrir `/api/v1/solicitudes`, `/api/v1/conductores/` y `/api/v1/ofertas/`.

2. **Validación estricta de esquemas (`additionalProperties: false`)**:
   - El OpenAPI exige `additionalProperties: false` y campos estrictos en `TrayectoEstimacion`, `SolicitudInmediataCreate`, `SolicitudDesdeReservaCreate` y `CancelacionRequest`.
   - `src/main.js` valida manualmente algunos campos, acepta propiedades extra y permite alias `camelCase` (`origen`, `destino`, `tipoVehiculo`, `idCliente`, `cliente_email`).
   - **Pendiente**: validar los payloads del contrato con esquemas estrictos (Zod) cuando el consumidor sea externo (JWT Bearer).

3. **Contrato de `POST /ofertas/{oferta_id}/responder` (`src/respuesta/rutas.js`)**:
   - **Autorización**: el OpenAPI indica que llama el **servicio M3 autenticado** (`operación M3 a M5`). `rutas.js` exige `requerirScope("m5:offers:respond")` o rol `CONDUCTOR` y ejecuta `verificarConductorDeOferta` contra `req.identidad`, lo que falla si el caller es un token de servicio de M3 sin `conductor_id` en el JWT.
   - **Cuerpo de respuesta**: el OpenAPI espera `{ repetida: boolean }` (`ResultadoRespuestaOferta`). `rutas.js` agrega `status: "ACCEPTED" | "REJECTED"` y `tripId`.
   - **Fallo de M6 al aceptar**: el OpenAPI establece que la aceptación confirma la asignación (`200`) y que, si M6 falla o no responde, la solicitud queda `asignada` y M5 reintenta de forma idempotente. `rutas.js` devuelve `503` cuando `!resultado.tripId`.

---

## 3. Esquemas de respuesta y auditoría

### `mapSolicitud` en `src/main.js`
- Mezcla propiedades `camelCase` del BFF (`solicitudId`, `clienteId`, `origen`, `destino`, `tipoVehiculo`, `costo`, `moneda`, `creadaEn`, etc.) con `snake_case` del contrato.
- **Faltan campos definidos en el esquema `Solicitud` del OpenAPI**:
  - `viaje_id` (`row.viajeId` no se incluye en el mapeo).
  - `estado_busqueda` (requerido desde el inicio del despacho: `activa`, `agotada`, `finalizada`).
  - `actualizada_en`.

### `mapEventoContrato` en `src/main.js` y `rutasConsulta.js`
- El enum `EventoAuditoria.tipo` del OpenAPI incluye:
  `SOLICITUD_CREADA`, `BUSQUEDA_INICIADA`, `OFERTA_EMITIDA`, `OFERTA_ACEPTADA`, `OFERTA_RECHAZADA`, `OFERTA_VENCIDA`, `OFERTA_CANCELADA`, `CONDUCTOR_ASIGNADO`, `SOLICITUD_CANCELADA`, `BUSQUEDA_AGOTADA`, `VIAJE_CREADO`, `VIAJE_CANCELADO`, `ERROR_INTEGRACION`.
- Actualmente en `src/main.js`, `CONDUCTOR_ASIGNADO`, `VIAJE_CREADO` y `VIAJE_CANCELADO` no están contemplados en el diccionario `tipos` y caen en `"ERROR_INTEGRACION"` (o `"SOLICITUD_CANCELADA"` cuando `tipo === "CANCELACION"` por evento M6).
- En `rutasConsulta.js` falta distinguir `BUSQUEDA_AGOTADA` de `BUSQUEDA_INICIADA` y mapear `VIAJE_CANCELADO` / `CONDUCTOR_ASIGNADO` / `VIAJE_CREADO`.

---

## 4. Brechas en integraciones externas (`x-integraciones`)

### 4.1. M3 (Ofertas y vehículo activo)
| Operación | Contrato OpenAPI (`v1.5.3`) | Implementación actual (`src/main.js` y `src/asignacion/notificaciones.js`) | Qué falta hacer |
| :--- | :--- | :--- | :--- |
| **Envío de ofertas** | `POST /api/v1/solicitudes/ofertas/lotes` con un único lote por solicitud (`LoteOfertasM3`: `solicitud_id`, coordenadas, `tipo_vehiculo`, `ofertas: [{ oferta_id, conductor_id }]`, `vence_en`). | Envía una petición HTTP por cada oferta a `/api/v1/integration/m5/offers` con payload en inglés (`offerId`, `driverId`, `requestId`, `pickupAddress`, `destinationAddress`, `vehicleType`, `expiresAt`). | Adaptar `enviarOfertas` y `M3_RUTA_ENVIAR_OFERTAS` al esquema `LoteOfertasM3` y envío por lote. |
| **Vehículo activo del conductor** | `GET /conductores/{id_conductor}/estado`, leyendo `id_vehiculo_activo`. | `POST /api/v1/integration/drivers/dispatch-info` con `{ conductor_id }` leyendo `vehiculo.vehiculo_id`. | Cambiar a `GET /conductores/{id_conductor}/estado` y leer `id_vehiculo_activo`. |

### 4.2. M4 (Reserva y liberación de conductores)
| Operación | Contrato OpenAPI (`v1.5.3`) | Implementación actual | Qué falta hacer |
| :--- | :--- | :--- | :--- |
| **Candidatos cercanos** | `GET /conductores/cercanos` | `GET /api/v1/conductores/cercanos` (configurable vía `M4_RUTA_BUSCAR`). | Cotejar ruta final con M4 y ajustar valor por defecto. |
| **Reservar conductor** | `POST /reserva` con `{ conductor_id }`. | `POST /api/v1/conductores/{conductorId}/reserva` con `{ estado_temporal: "RESERVADO", solicitud_id }`. | Alinear ruta y payload según acuerdo final con M4. |
| **Liberar conductor** | `POST` (ruta a acordar) con `{ conductor_id, solicitud_id }`. | `POST /api/v1/conductores/{conductorId}/reserva` con `{ estado_temporal: "LIBERADO", solicitud_id }`. | Alinear ruta y payload (`{ conductor_id, solicitud_id }`) con M4. |

### 4.3. M6 (Alta de viaje y cancelaciones por RabbitMQ)
1. **Creación de viaje (`POST /api/v1/trips`)**:
   - **Ruta por defecto**: `src/main.js` usa `"/trips"` en lugar de `"/api/v1/trips"`.
   - **Mapeo de `vehicleType`**: `notificaciones.js` envía `datosViaje.tipoVehiculo` (`AUTO`/`MOTO`) directamente, pero M6 exige `CAR` / `MOTORCYCLE`.
   - **`requestId` vs `solicitud_id`**: el contrato indica enviar `solicitud_id` como `requestId`. Actualmente se genera un `requestIdM6` separado en `src/main.js`.
   - **Errores 409 de M6 y reintentos**: verificar que ante `409` de M6 no se reintente y se registre `ERROR_INTEGRACION`, y que si M6 falla temporalmente la solicitud quede `asignada` y exista un mecanismo de reintento en segundo plano.

2. **Evento RabbitMQ `TripCancelled` (`src/integraciones/m6Cancelaciones.js`)**:
   - **Validación del evento**: `validarEventoCancelado` exige `evento.correlationId` y `payload.tripId`, campos que **no están** en `TripCancelledEvent` del OpenAPI (`tripId` está en la raíz del envelope y no hay `correlationId`). Mensajes válidos de M6 serían rechazados.
   - **Redespacho obligatorio con nueva solicitud**: ante `requiresRedispatch: true` (y cancelación del conductor), el OpenAPI exige **crear una nueva solicitud con un nuevo `solicitud_id`** e iniciar el despacho. `m6Cancelaciones.js` actualmente **reutiliza la misma solicitud**, incrementando `intentoDespacho` y cambiando `requestIdM6`.
   - **Reglas de `cancelledBy` y `CLIENT_NO_SHOW`**: no se debe redespachar si `reason === "CLIENT_NO_SHOW"` o si `cancelledBy !== "DRIVER"`. `m6Cancelaciones.js` solo evalúa `payload.requiresRedispatch`.
   - **Historial**: debe registrar `VIAJE_CANCELADO` en el historial de la solicitud (hoy registra `CANCELACION`, mapeado como `SOLICITUD_CANCELADA`).


### 4.4. M8 (Notificaciones / Eventos `POST /api/v1/eventos`)
En `src/integraciones/m8Outbox.js` y `src/main.js`:
1. **Momento de encolado**: hoy solo se encolan `VIAJE_SOLICITADO` y `VIAJE_ASIGNADO` **después** de que M6 crea el viaje (`conductorAsignado`). El contrato exige:
   - `VIAJE_SOLICITADO`: al registrar la solicitud (sin esperar a M6 ni a la asignación).
   - `VIAJE_ASIGNADO`: al confirmar al conductor ganador (sin esperar a M6; lleva `solicitudId`, y suma `viajeId` solo si ya existe).
   - `SOLICITUD_CANCELADA`: cuando el cliente cancela antes de la asignación (`POST /solicitudes/:id/cancelar`), incluyendo `detalle.motivo`.
   - `BUSQUEDA_SIN_CONDUCTOR`: cuando la búsqueda se agota (`sin_disponibilidad`).
2. **Campo obligatorio `solicitudId`**: `EventoM8Request` requiere `solicitudId` en todos los eventos. `m8Outbox.js` actualmente omite `solicitudId` y solo envía `viajeId`.
3. **Destinatarios y `canalesPreferidos`**:
   - En `VIAJE_ASIGNADO` falta incluir al conductor ganador (`rol: "CONDUCTOR"`, `canalesPreferidos: ["PUSH"]`).
   - En `CLIENTE` falta `canalesPreferidos`: `["PUSH", "EMAIL"]` para viajes inmediatos y `["PUSH"]` para reservas.
4. **Manejo de errores 4xx no reintentables**: ante `400`, `401`, `403`, `413`, `415` o `422` no debe reintentar y debe registrar `ERROR_INTEGRACION` en el historial (`Evento`).

---

## 5. Checklist priorizado de lo que falta hacer

- [ ] **Unificar rutas bajo `/api/v1`** y corregir el middleware de autenticación de `/solicitudes/:id/ofertas` e `/historial` para devolver `401` sin token.
- [ ] **Actualizar el middleware de `application/problem+json`** para cubrir `/api/v1/solicitudes`, `/api/v1/conductores/` y `/api/v1/ofertas/`.
- [ ] **Alinear `POST /api/v1/ofertas/:oferta_id/responder`** al contrato M3 → M5: autorización para servicio M3, respuesta `{ repetida }`, y no devolver `503` si M6 falla tras asignar.
- [ ] **Completar `mapSolicitud` y `mapEventoContrato`** (`viaje_id`, `estado_busqueda`, `CONDUCTOR_ASIGNADO`, `VIAJE_CREADO`, `VIAJE_CANCELADO`).
- [ ] **Corregir integración M6**: ruta `/api/v1/trips`, mapeo `CAR`/`MOTORCYCLE`, `solicitud_id` como `requestId`, reintento en segundo plano, y en `m6Cancelaciones.js` corregir validación de `TripCancelledEvent`, `CLIENT_NO_SHOW` y creación de nueva solicitud al redespachar.
- [ ] **Corregir integración M8 (`m8Outbox.js`)**: agregar `solicitudId`, encolar los 4 hitos en su momento correspondiente, sumar destinatario `CONDUCTOR` y `canalesPreferidos`, y registrar `ERROR_INTEGRACION` ante 4xx.
- [ ] **Alinear M3 y M4**: envío de ofertas por lote y consulta de vehículo activo en M3; rutas y payloads de reserva/liberación en M4.
- [ ] **Endurecer validaciones de entrada** (`additionalProperties: false`) en los endpoints públicos del contrato.

