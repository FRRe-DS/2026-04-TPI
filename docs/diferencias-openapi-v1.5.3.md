# Alineación de `src/main.js` (y módulos) con `docs/openapi-m5-actualizado-v1.5.3.yml`

Última revisión: 2026-11-29. Verificación de pendientes contra el código: 2026-11-30. Verificación
de campos de solicitud contra el contrato: 2026-11-30. El contrato v1.5.3 es la fuente de verdad;
este archivo registra qué está resuelto, qué decisiones se tomaron y qué queda para seguimiento.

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

## ⚠️ Pendientes activos (verificado contra el código el 2026-11-30)

> Los dos puntos de seguimiento siguen **sin implementar**. Se revisaron `src/main.js`,
> `src/comun/`, `src/integraciones/`, `src/respuesta/` y `.env.example`.
>
> La verificación de campos de solicitud del 2026-11-30 sumó las divergencias de la sección 5
> (`cliente_email`, `moneda`, roles, audience y estados legacy). No son brechas funcionales
> confirmadas, pero conviene resolverlas antes de release.

1. **[ ] Cotejar las rutas por defecto contra los despliegues reales de M3, M4, M6 y M8 antes de release.**
   No hay en el repo registro de ese cotejo. Las URLs y rutas siguen siendo configurables por
   entorno, con defaults locales (`src/main.js:352-362`, rutas en `src/main.js:369-397` y
   `.env.example:45-57`). La verificación requiere confirmación externa de cada módulo.
2. **[ ] Reemplazar las dos consultas por fila de `enriquecerSolicitud` por una única agregación.**
   El N+1 sigue vigente: `GET /api/v1/solicitudes` hace un `findMany` y luego llama a
   `enriquecerSolicitud` por cada fila (`src/main.js:838-839`), y esa función ejecuta dos
   `findFirst` por solicitud (`src/main.js:89-110`).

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

## 5. Divergencias de campos de solicitud vs. contrato (verificado 2026-11-30)

Se contrastó el cuerpo y las respuestas de `POST /api/v1/solicitudes/desde-reserva` (y las
representaciones de `Solicitud`) contra `SolicitudDesdeReservaCreate`, `ActivacionReserva`,
`Solicitud` y los esquemas de `Latitud`, `Longitud` y `Moneda`.

**`validarPunto` no se aleja del contrato.** `src/main.js:175` valida latitud `-90..90` y longitud
`-180..180` y responde `400`, igual que `Latitud`/`Longitud` del YAML. El único matiz es que usa
`Number(...)`: `null`, `""` o `true` se convierten en `0`/`1` y pasarían el rango. Hoy no se observa
porque el esquema Zod (`z.number()`) valida antes en las rutas del contrato; es una laxitud latente
si se llamara a `validarPunto` sin esa capa.

### Divergencias reales

| Tema | Código | Contrato | Impacto |
| :--- | :--- | :--- | :--- |
| `cliente_email` | El handler lo lee y valida (`src/main.js:763`, `src/main.js:768`) | `SolicitudDesdeReservaCreate` tiene `additionalProperties: false` y no define el campo | Un llamador externo que lo envíe recibe `400` por Zod `.strict()`; la rama del handler es inalcanzable |
| `moneda` | `^[A-Z]{3}$` (`src/comun/esquemasContrato.js:10`) | `Moneda` solo exige `minLength: 1` | El código es más estricto: `"ars"` o `"PESO"` son válidos para el YAML y `400` en M5 |
| Roles de `desde-reserva` | Acepta `SERVICIO` o `reservas-be` (`src/main.js:755`) | `security: bearerAuth: [SERVICIO]` | El código es más permisivo que el contrato |
| Audience JWT | Solo valida `aud` si `JWT_AUDIENCE` está definido (`src/main.js:1032`) | El contrato indica que M5 valida la audiencia | Con `JWT_AUDIENCE` vacío no se valida `aud` (figura como pendiente con M1) |
| Estados legacy | La cancelación contempla `PENDIENTE_ASIGNACION` (`src/main.js:867`) | `EstadoSolicitud` es solo minúscula (`pendiente`, `buscando`, ...) | Si existen filas antiguas con ese estado, `mapSolicitud` lo devuelve fuera del enum |

### Diferencias que no violan el contrato

- `mapSolicitud` (`src/main.js:113`) agrega campos `camelCase` y extras (`solicitudId`, `origen`,
  `destino`, `vehiculo_id`, `costo`, `moneda`, `tipoActivacion`, etc.). El esquema `Solicitud` no
  define `additionalProperties: false`, por lo que la respuesta sigue siendo válida, pero expone más
  campos que el contrato.
- `nombre_cliente` y `nombre_conductor` son opcionales en el contrato y el código no los completa.
- La respuesta `201`/`200` de `desde-reserva` devuelve exactamente `{ reserva_id, solicitud_id, estado }`,
  alineada con `ActivacionReserva` (`additionalProperties: false`).

## 6. Seguimiento (no son brechas funcionales conocidas)

- [x] Unificar operaciones del contrato bajo `/api/v1` y corregir `401` en consultas.
- [x] Cubrir `application/problem+json` también en `/offers/`.
- [x] Alinear la respuesta M3 → M5 con `{ repetida }` y sin `503` post-asignación.
- [x] Completar `mapSolicitud`, `tipoEventoContrato` y eventos de auditoría.
- [x] Alinear M3, M4, M6 y M8 con el contrato v1.5.3.
- [x] Endurecer validaciones de entrada con esquemas estrictos para JWT externo.
- [ ] **Definir `cliente_email` para `desde-reserva`**: el handler lo soporta (`src/main.js:763`) pero
      el contrato no lo admite (`additionalProperties: false`). Quitar la rama o agregar el campo al
      contrato v1.5.3. _Verificado 2026-11-30: hoy es contradictorio._
- [ ] **Alinear la validación de `moneda`**: el código exige `^[A-Z]{3}$`
      (`src/comun/esquemasContrato.js:10`) y el contrato solo `minLength: 1`. Relajar o documentar
      que M5 exige ISO-4217 de tres letras.
- [ ] **Definir si `reservas-be` es un alias válido** de `SERVICIO` o quitarlo de
      `requerirRol("SERVICIO", "reservas-be")` (`src/main.js:755`); el contrato solo declara
      `SERVICIO`.
- [ ] **Definir si `JWT_AUDIENCE` es obligatorio**: si queda vacío, M5 no valida `aud`
      (`src/main.js:1032`), a diferencia de lo que describe el contrato.
- [ ] **Revisar estados legacy** (`PENDIENTE_ASIGNACION`) para que las respuestas respeten el enum
      `EstadoSolicitud` (`src/main.js:867`).
- [ ] **Cotejar las rutas por defecto contra los despliegues reales de M3, M4, M6 y M8 antes de release.**
      _Verificado 2026-11-30: sigue pendiente._ No hay evidencia en el repo de un cotejo contra
      despliegues reales; solo existen defaults por entorno en `src/main.js:352-362` y rutas
      configurables en `src/main.js:369-397` / `.env.example:45-57`.
- [ ] **Si el volumen de `GET /solicitudes` crece, reemplazar las dos consultas por fila de
      `enriquecerSolicitud` por una única agregación (hoy es N+1, funcional pero no óptimo).**
      _Verificado 2026-11-30: sigue pendiente._ El listado sigue siendo N+1: `src/main.js:838-839`
      llama a `enriquecerSolicitud` por fila y `src/main.js:89-110` hace dos `findFirst` por solicitud.
