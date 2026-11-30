# Alineación de `src/main.js` (y módulos) con `docs/openapi-m5-actualizado-v1.5.3.yml`

Última revisión: 2026-11-29. El contrato v1.5.3 es la fuente de verdad; este archivo registra qué está
resuelto, qué decisiones se tomaron y qué queda para seguimiento.

## Resumen

- Ya estaba implementado en `HEAD`: prefijo `/api/v1` para las operaciones del contrato, errores
  `application/problem+json`, respuesta `{ repetida }` en `/api/v1/ofertas/:ofertaId/responder`,
  lote único de ofertas a M3, consulta del vehículo activo, `POST /api/v1/trips` con
  `CAR`/`MOTORCYCLE`, reintento en segundo plano del alta en M6, `TripCancelled` con redespacho y
  los cuatro hitos de M8.
- Resuelto en esta revisión: `requestIdM6 = solicitud_id`, persistencia tolerante con filas antiguas,
  evento `VIAJE_CREADO` idempotente, `CONDUCTOR_ASIGNADO`, campos `viaje_id` / `estado_busqueda` /
  `actualizada_en`, esquemas Zod estrictos, autorización de M3 por scope, `problem+json` en
  `/offers/`, restricción de `DELETE /solicitudes/:id` y propagación de `viajeId` al outbox de M8.

## Decisiones acordadas

1. `POST /api/v1/offers/:offerId/driver-response` se conserva como alias de compatibilidad de M3,
   pero responde `{ repetida }` igual que el endpoint del contrato. No devuelve `503` si M6 falla
   después de confirmar la asignación: el alta se reintenta en segundo plano.
2. `actualizada_en` se **deriva del último evento** de la solicitud (con `creada_en` como valor de
   fallback). No se agregó una columna ni se migró la base.
3. `CONDUCTOR_ASIGNADO` y `VIAJE_CREADO` se guardan con un prefijo fijo en `detalle` sobre el tipo
   interno `OFERTA`; `tipoEventoContrato` los traduce al `EventoAuditoria.tipo` del contrato. No se
   modificó el enum `TipoEvento` de Prisma.
4. Los alias en raíz (`/solicitudes`, `/conductores/:id/ofertas`) se mantienen por compatibilidad con
   el BFF y los tests existentes; las operaciones del contrato viven bajo `/api/v1`.

## 1. Enrutamiento y seguridad

| Aspecto | Estado |
| :--- | :--- |
| Prefijo `/api/v1` | Resuelto para todas las operaciones publicadas. Los alias en raíz son intencionales (decisión 4). |
| Operaciones duplicadas | Un solo router por operación; los alias apuntan al mismo handler. |
| `401` vs `403` en consultas | Resuelto: sin token devuelve `401`, con token sin permiso devuelve `403`. |
| Rutas fuera del contrato | `DELETE /api/v1/solicitudes/:id` restringido a token interno del BFF o rol operador/servicio. `/offers/:offerId/driver-response` se documenta como alias (decisión 1). |

## 2. Errores y validación

- **RFC 7807**: el filtro de `src/main.js` cubre `solicitudes/`, `conductores/`, `ofertas/` y
  `offers/`, con y sin `/api/v1`. Se conserva `error` como campo de compatibilidad para el BFF.
- **Cuerpos estrictos**: `src/comun/esquemasContrato.js` define `TrayectoEstimacion`,
  `SolicitudInmediataCreate`, `SolicitudDesdeReservaCreate` y `CancelacionRequest` con
  `additionalProperties: false`. Se aplican a quien viene con JWT Bearer; el token interno del BFF
  conserva sus alias `camelCase` históricos.
- **Respuesta de ofertas**: `/ofertas/:ofertaId/responder` y su alias `/offers/.../driver-response`
  devuelven `200 { repetida }`. Los conflictos siguen siendo `409` y las ofertas no vigentes `410`.

## 3. Representación de solicitudes y auditoría

- `mapSolicitud` expone `viaje_id`, `estado_busqueda` y `actualizada_en` además del formato interno
  del BFF. `estado_busqueda` se toma de la última ronda y, si no hay ronda, se deriva del estado de
  la solicitud; `actualizada_en` se deriva del último evento (decisión 2).
- `tipoEventoContrato` cubre los 13 tipos de `EventoAuditoria`, incluidos `CONDUCTOR_ASIGNADO`,
  `VIAJE_CREADO` y `VIAJE_CANCELADO` (decisión 3). El evento `VIAJE_CREADO` se escribe como máximo
  una vez por solicitud/viaje, aunque M6 deduplique y devuelva el mismo `id` en un reintento.

## 4. Integraciones (`x-integraciones`)

| Módulo | Estado |
| :--- | :--- |
| M3 | Lote único en `/api/v1/solicitudes/ofertas/lotes`; vehículo activo por `GET /api/v1/conductores/{id}/estado` leyendo `id_vehiculo_activo`. |
| M4 | Búsqueda en `GET /conductores/cercanos`, reserva en `POST /reserva` y liberación con `{ conductor_id, solicitud_id }`. Rutas configurables por entorno. |
| M6 | `POST /api/v1/trips` con `requestId = solicitud_id`, `vehicleType` `CAR`/`MOTORCYCLE`, deduplicación, `409` no reintentable y job de reintento. En las filas anteriores a v1.5.3 se acepta el `requestIdM6` antiguo además del `solicitudId`. |
| M6 → M5 | `TripCancelled` validado sin `correlationId`, `tripId` en la raíz, `cancelledBy`/`CLIENT_NO_SHOW` respetados y redespacho con solicitud nueva. |
| M8 | Los cuatro hitos se encolan en su momento correspondiente; `solicitudId` siempre presente, conductor y `canalesPreferidos` completos, 4xx no reintentables y `viajeId` incluido en `VIAJE_ASIGNADO` cuando ya existe. |

## 5. Seguimiento (no son brechas funcionales conocidas)

- [x] Unificar operaciones del contrato bajo `/api/v1` y corregir `401` en consultas.
- [x] Cubrir `application/problem+json` también en `/offers/`.
- [x] Alinear la respuesta M3 → M5 con `{ repetida }` y sin `503` post-asignación.
- [x] Completar `mapSolicitud`, `tipoEventoContrato` y eventos de auditoría.
- [x] Alinear M3, M4, M6 y M8 con el contrato v1.5.3.
- [x] Endurecer validaciones de entrada con esquemas estrictos para JWT externo.
- [ ] Cotejar las rutas por defecto contra los despliegues reales de M3, M4, M6 y M8 antes de release.
- [ ] Si el volumen de `GET /solicitudes` crece, reemplazar las dos consultas por fila de
      `enriquecerSolicitud` por una única agregación (hoy es N+1, funcional pero no óptimo).
