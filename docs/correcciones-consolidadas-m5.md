# Correcciones pendientes en código — M5 (verificado contra el repo)

- **Fecha de la revisión:** 2026-11-30
- **Qué se revisó:** `src/`, `front/`, `iniciar-servidor.js`, `.env.example`, `bd/docker-compose.yml`, `Dockerfile`, `tests/` y el estado de `git ls-files`. **No se modificó código**; este archivo es solo el inventario resultante.
- **Referencias usadas:** `docs/openapi-m5-actualizado-v1.5.3.yml` (contrato vigente) y `docs/README.md` (RF/RNF).
- **Cambio de alcance respecto de la versión anterior:** se eliminaron los ítems puramente documentales y los hallazgos que el código **ya tiene resueltos**. Lo que queda aquí es trabajo real sobre archivos del repositorio.
- **Etiquetas:** `[Externo]` requiere acuerdo con otro módulo · `[Config]` afecta archivos de configuración/entregable, no lógica · `[Test]` requiere cambiar o agregar pruebas.

> Los números de línea corresponden al árbol de trabajo revisado el 2026-11-30 y pueden moverse al aplicar los cambios.

---

## 1. Bloqueantes (P0)

| ID | Archivo / líneas | Situación verificada | Cambio concreto | Criterio de aceptación |
|---|---|---|---|---|
| **P0-01** | `.env.example:3` y `:68`; `iniciar-servidor.js:58-65`; `front/.env`; `front/node_modules/` | `.env.example` define `INTERNAL_API_TOKEN` **dos veces**: la línea 3 es un placeholder y la línea 68 tiene un valor hexadecimal de 64 caracteres. `dotenv` se queda con la última definición. Además, `fijar()` reemplaza solo la **primera** coincidencia, así que una instalación nueva puede dejar al BFF y a la API con tokens distintos. `front/.env` y parte de `front/node_modules/` siguen trackeados aunque `.gitignore` ya los excluye. | Borrar la definición duplicada de `.env.example`; rotar el valor real; hacer que `fijar()` actualice **todas** las apariciones de una clave (o deduplicar el archivo antes de escribirlo); `git rm --cached front/.env front/node_modules`; rotar también cualquier secreto de Keycloak que haya quedado en archivos trackeados. | Una sola definición por clave; `git ls-files` no lista `front/.env` ni `front/node_modules`; el job `secrets` de CI deja de fallar; el token interno es el mismo en BFF y API. `[Config]` |
| **P0-02** | `src/integraciones/m6Consumer.js:3-6,93-102`; `tests/integraciones/m6Consumer.test.js:34-48` | Las constantes son `movilidad.eventos`, `trips.trip.cancelled`, `m5.trip.cancelled` y `m5.trip.cancelled.dlq`. El contrato v1.5.3 (`x-integraciones.M6`, líneas 681-704) exige `m6.events`, `trip.cancelled`, `m5.trips`. Si M6 publica según el contrato, M5 **no consume nada**. | Parametrizar por entorno con esos valores por defecto: `M6_RABBITMQ_EXCHANGE`, `M6_RABBITMQ_ROUTING_KEY`, `M6_RABBITMQ_QUEUE`, `M6_RABBITMQ_DLQ`. Declarar exchange/cola/DLQ con las mismas propiedades que M6 para evitar `PRECONDITION_FAILED`. Actualizar los tests para verificar los valores literales del contrato, no solo las constantes exportadas. `[Test]` | Un `TripCancelled` publicado en `m6.events`/`trip.cancelled` llega a `m5.trips` y se consume; hay prueba de integración con RabbitMQ real, no solo con `amqpFalso`. |
| **P0-03** | `bd/docker-compose.yml:1-10`; `iniciar-servidor.js:119`; `src/main.js:604-611`; `src/comun/salud.js:15-33` | El compose solo levanta MySQL. `iniciar-servidor.js` **borra** `M6_RABBITMQ_URL` cuando vale `amqp://m6:m6@localhost:5672` (que es justo el valor de `.env.example:56`). `/health/ready` solo consulta MySQL. Existe `crearRouterSalud()`, que acepta chequeos arbitrarios, pero `main.js` no la usa. | Agregar servicio `rabbitmq:3-management` con healthcheck y volumen al compose; dejar de vaciar `M6_RABBITMQ_URL`; esperar al broker con backoff antes de iniciar el consumidor; montar `crearRouterSalud({ chequeos: { mysql, rabbitmq, outboxM8 } })` en `main.js` (o ampliar el handler actual). | `arrancar-todo.bat` levanta RabbitMQ; `/health/ready` devuelve `degradado` con componentes si RabbitMQ o el outbox fallan; el consumidor se reconecta sin caer el proceso. |
| **P0-04** | `src/integraciones/m6Consumer.js:41-67,93-114` | Ante un fallo reintentable hace `nack(..., true)` y cierra/reabre la conexión: **reintento infinito**. La DLQ se usa solo para JSON inválido o errores con `noReintentar`. | Limitar a N intentos usando `x-death` o una retry queue con TTL/DLX; backoff 5 s / 30 s / 2 min con jitter; mover a `m5.trips.dlq` al agotar; conservar dedup por `eventId` + `payloadHash`; exponer métrica de reintentos y DLQ. `[Test]` | Un mensaje con fallo reintentable se procesa como máximo N veces, termina en DLQ y no crece `unacked`. |
| **P0-05** | `src/main.js:739,808,879`; `src/asignacion/procesarAceptacion.js:212-214`; `src/asignacion/busquedaAgotada.js:72-79`; `src/integraciones/m6Cancelaciones.js:146-151`; `src/integraciones/m8Outbox.js:66-71` | El outbox de M8 ya tiene dedup, reintentos y `ERROR_INTEGRACION`, **pero el alta de la fila `NotificacionM8` ocurre después del commit** que cambia el estado de la solicitud. Si el proceso muere en ese intervalo, el hito se pierde. | Aceptar `tx` en `encolarHito()` y escribir la fila del outbox **dentro de la misma transacción** que crea/asigna/cancela/agota/redespacha. El job que envía a M8 sigue separado. Actualizar `tests/integraciones/m8Outbox.test.js`. `[Test]` | Matar el proceso justo después del commit deja la fila en `PENDIENTE`; dos ejecuciones del job no duplican el aviso. **No reagregar reintentos: ya existen.** |
| **P0-06** | `src/integraciones/m6Cancelaciones.js:74-77,94-107,133-144`; `bd/prisma/schema.prisma:24`; `docs/openapi-m5-actualizado-v1.5.3.yml:225-228,692-695`; `tests/integraciones/m6Cancelaciones.test.js:120-126` | **Hallazgo nuevo.** El `updateMany` pone `reservaId: null` en la fila vieja, pero no muta el objeto `solicitud`; la creación de la nueva usa `solicitud.reservaId` (stale). Como `reservaId` es `@unique` en MySQL, el `create` falla con `P2002`, se revierte toda la transacción (incluido `eventoM6Procesado`) y el `catch` vuelve a lanzar: el evento queda en reintento infinito (P0-04). El test existente usa `crearPrismaFalso()`, que no aplica el índice único, por eso no lo detecta. | Usar `solicitud.reservaId = null` (o reler la fila / guardar el valor antes de limpiarlo) y decidir explícitamente: **no** propagar `reservaId` a la nueva solicitud, o propagarlo solo si se liberó el constraint. Agregar prueba de redespacho contra **MySQL real** con una solicitud originada en reserva. `[Test]` | Un `TripCancelled` con redespacho de una solicitud con reserva crea exactamente una solicitud nueva sin violar `@unique`; el evento se marca procesado y no entra en retry. |

---

## 2. Contrato HTTP, seguridad y validación

| ID | Archivo / líneas | Situación verificada | Cambio concreto | Prio. |
|---|---|---|---|---|
| **C-01** | `src/main.js:488,636,692,787` | Se responden `502` ante respuestas inválidas de M4/M7. El contrato solo publica `ServiceUnavailable` (`503`, líneas 951-956) y no define `502`; el convertidor `problem+json` de `main.js:546` tampoco tiene título para 502. | Normalizar esos cuatro casos a `503`, o agregar explícitamente el `502` al OpenAPI y al mapa de títulos. Recomendado: `503`. | P1 |
| **C-02** | `src/main.js:1032,1045`; `.env.example:37` | `JWT_AUDIENCE` es opcional: si está vacío, `jwtVerify` no valida `aud`. El contrato (`securitySchemes.bearerAuth`) dice que M5 valida emisor, audiencia, vencimiento y permisos. | Definir `JWT_AUDIENCE` como obligatorio en el verificador de Keycloak (o documentar la excepción acordada con M1). `[Externo]` | P1 |
| **C-03** | `src/main.js:755`; `src/comun/roles.js:9-11` | `POST /api/v1/solicitudes/desde-reserva` acepta `SERVICIO` **y** `reservas-be` (normalizado a `RESERVAS-BE`). El contrato declara solo `bearerAuth: [SERVICIO]`. | Decidir si `reservas-be` es alias legítimo de M9: si lo es, agrégarlo al OpenAPI y a `keycloak.md`; si no, quitarlo del `requerirRol`. | P2 |
| **C-04** | `src/main.js:674-675,763-768`; `src/comun/esquemasContrato.js:31-42` | El handler lee `cliente_email`, pero `esquemaSolicitudDesdeReservaCreate` es `.strict()` y no define ese campo: para llamadores con JWT el cuerpo ni siquiera llega al handler. El BFF tampoco lo envía. Es código muerto / contradictorio. | Quitar las ramas de `cliente_email`, o agregar el campo al esquema Zod y al contrato si realmente M9 debe informarlo. | P2 |
| **C-05** | `src/comun/esquemasContrato.js:10`; `src/main.js:691,786` | El código exige `^[A-Z]{3}$` para `moneda`; el esquema `Moneda` del contrato solo pide `minLength: 1`. | Relajar la validación al contrato o documentar/acordar que M5 exige ISO-4217 y reflejarlo en el OpenAPI. `[Externo]` | P2 |
| **C-06** | `src/main.js:867`; `src/comun/estados.js:4-10` | La cancelación todavía filtra por `PENDIENTE_ASIGNACION`, estado que no está en `EstadoSolicitud` ni en el enum del contrato. | Migrar filas legacy a `pendiente` y quitar el valor del filtro, o declararlo explícitamente como estado legacy. | P2 |
| **C-07** | `src/main.js:664-665`; `src/respuesta/rutas.js:46-49` | `Idempotency-Key` es obligatorio en `POST /solicitudes` y además se exige UUID en la respuesta de M3. El contrato solo lo declara requerido en `POST /solicitudes`. | Unificar el alcance: mantener la regla extra solo si está documentada como compatibilidad, o relajarla en `rutas.js` a “cadena no vacía”. | P2 |
| **C-08** | `src/main.js:89-110,838-839` | `GET /api/v1/solicitudes` hace un `findMany` y luego dos `findFirst` por fila (búsqueda + último evento). | Reemplazar por agregaciones/`findMany` con `select` agrupado, o paginar. Afecta directamente al panel `solicitud-be` y a la prueba de carga. | P2 |
| **C-09** | `src/main.js:889-900`; `src/respuesta/rutas.js:81-90`; `front/servidor.js:476-500` | `DELETE /api/v1/solicitudes/:id` y los alias `/ofertas/.../respuesta` y `/offers/.../driver-response` están implementados y protegidos, pero no figuran en el contrato público. | Decidir: retirarlos junto con el handler del BFF, o mantenerlos y documentarlos como compatibilidad temporal con su seguridad. | P2 |
| **C-10** | `src/main.js:175-181` | `validarPunto()` usa `Number(...)`: `null` → `0`, `""` → `0`, `true` → `1`. Zod cubre las rutas del contrato, pero el BFF entra con token interno y **omite** `validarCuerpoContrato` (`main.js:589-590`), así que esta es la única barrera para llamadas internas. | Validar que `lat`/`lng` sean `number` antes de convertir. `[Test]` | P3 |
| **C-11** | `src/main.js:113-147` | `mapSolicitud()` devuelve tanto claves `snake_case` del contrato como alias `camelCase` internos (`solicitudId`, `origen`, `costo`, `vehiculo_id`, etc.). El esquema `Solicitud` no prohíbe adicionales, pero la superficie pública queda ambigua. | Definir qué formato es público y cuál es solo BFF; si se separan, ajustar `front/servidor.js:56-71`. **No quitar alias sin tocar el front.** | P3 |
| **C-12** | `src/integraciones/m6Cancelaciones.js:19-37` | `eventVersion` se acepta ausente o `< 1` (`!== undefined && !Number.isInteger`), y `previousState` (requerido por `TripCancelledPayload`) no se valida. | Exigir `Number.isInteger(evento.eventVersion) && evento.eventVersion >= 1` y validar `payload.previousState` contra `EstadoViajeM6`. Agregar casos de prueba. `[Test]` | P2 |
| **C-13** | `src/main.js:369-374,397-399,434`; `.env.example:45-60` | Hay defaults provisorios: `M4_RUTA_LIBERAR=/api/v1/liberacion` (el contrato dice “ruta a acordar con M4”), y rutas de M3/M4/M6/M7 sin cotejo registrado. | Cerrar los nombres con cada módulo y actualizar defaults + `.env.example`. Mientras tanto, dejar explícito en código que `m4LiberarConductor` es provisional. `[Externo]` | P1 |

---

## 3. Mensajería y resiliencia

| ID | Archivo / líneas | Situación verificada | Cambio concreto | Prio. |
|---|---|---|---|---|
| **R-01** | `src/main.js:376-387`; `src/comun/clienteHttp.js:43-45,92-96` | El aviso a M9 usa HTTP con `reintentos: 2` y `claveIdempotencia`, así que **sí reintenta** dentro del proceso; pero no hay outbox persistente. Si se agotan los intentos o muere el proceso, M9 nunca se entera. | Reutilizar el patrón de `NotificacionM8` con una tabla/clave `reservaId:solicitudId:resultado`, o publicar un evento si M9 acepta cola. `[Externo]` `[Test]` | P1 |
| **R-02** | `src/main.js:490`; `src/comun/clienteHttp.js:44` | `estimarTarifa()` llama a `m7.post(...)` **sin** `claveIdempotencia`; el cliente HTTP solo reintenta no-GET cuando hay clave. Por tanto M7 no se reintenta. | Derivar una clave idempotente de los parámetros del trayecto y pasarla al `post`, o acordar con M7 que la estimación es segura y habilitar reintentos acotados. | P2 |
| **R-03** | `src/main.js:459`; `src/asignacion/procesarAceptacion.js:208-210`; `src/asignacion/procesarCancelacion.js:58-60`; `src/respuesta/jobVencimientos.js:74` | `cacheOfertas.eliminar` es `async () => {}`: un no-op. RNF-11 queda sin implementar. | Implementar el puerto con Redis + TTL, o quitar el puerto de `src/asignacion/puertos.js` y de todos los llamadores. | P2 |
| **R-04** | `src/main.js:557-570` | `despachosEnCurso` es un `Set` en memoria: solo protege dentro de un proceso. Con dos réplicas, el mismo despacho puede iniciarse dos veces. | Bloqueo en base con TTL o distribuido (Redis); si se decide una sola instancia, documentarlo y/o eliminar la falsa sensación de seguridad. | P2 |
| **R-05** | `src/integraciones/m8Outbox.js:104-107`; `docs/README.md` RF-8.8 | Hoy M5 → M8 es HTTP (`POST /api/v1/eventos`, 202), aunque el enunciado pide que M8 consuma desde cola. El contrato v1.5.3 describe el endpoint HTTP. | Decidir con M8 y la cátedra: publicar en cola, o dejar HTTP como excepción aprobada. Si es cola, cambiar `clienteM8.post` por publicación y conservar `eventoId` como clave. `[Externo]` | P1 |

---

## 4. Configuración del entregable

| ID | Archivo / líneas | Situación verificada | Cambio concreto | Prio. |
|---|---|---|---|---|
| **CFG-01** | `.env.example:35`; `iniciar-servidor.js:103`; `front/.env.example:3` | `.env.example` apunta Keycloak a `http://localhost:8080`, pero el script de arranque fuerza `8081` y el front usa `8081`. Un `node src/main.js` con `.env.example` copiado validaría tokens contra el puerto equivocado. | Alinear `.env.example` a `8081` (o quitar el `fijar` incondicional del script y documentar cuál manda). | P2 |

> Quedan fuera de este inventario los cambios puramente documentales que ya no implican tocar código: `README.md:30` apuntando a `docs/openapi-a.yml`, limpieza de `docs/prueba.js`, `DIV.md`, auditorías duplicadas y el catálogo de eventos. Siguen pendientes, pero **no son cambios de código** y por eso se excluyeron de esta versión del MD.

---

## 5. Verificado — **no** corregir

Estos puntos aparecían en el consolidado anterior o en los docs de origen, pero el código ya los resolvió. Volver a “arreglarlos” sería una regresión:

| Tema | Evidencia en código |
|---|---|
| Redespacho por `TripCancelled` (estructura) | `src/integraciones/m6Cancelaciones.js:57-158` deduplica por `eventId` + `payloadHash`, crea una solicitud **nueva** con nuevo `solicitud_id`, y no redespacha si `requiresRedispatch: false`, `cancelledBy: CLIENT` o `reason: CLIENT_NO_SHOW`. **No** volver a cambiar esta estructura; el único defecto pendiente es el valor stale de `reservaId` (P0-06). |
| Reintentos del outbox M8 | `src/integraciones/m8Outbox.js:8-9,101-144` tiene `MAX_INTENTOS = 8`, backoff exponencial tope 5 min, `Retry-After`, `ERROR_INTEGRACION` y upsert idempotente. Falta solo la transaccionalidad (P0-05). |
| Reintento del alta en M6 | `src/integraciones/jobViajesPendientes.js:31-68` acota reintentos, usa la base como fuente de verdad (`asignada` sin `viajeId`) y detecta errores terminales. |
| Cliente HTTP | `src/comun/clienteHttp.js` ya tiene timeout, reintentos acotados, backoff con jitter, `Retry-After` y regla de no reintentar POST sin idempotencia. |
| Respuestas de oferta | `src/respuesta/rutas.js:42-86,88-139` soporta tanto el alias de M3 (`ACCEPTED`/`REJECTED`) como el cuerpo canónico (`aceptado`/`rechazado`) con `{ repetida }`. |
| `requestIdM6 = solicitud_id` | `src/main.js:677-678,713,796` y `src/integraciones/m8Outbox.js:64-65`. No reintroducir UUIDs distintos. |
| Escrituras condicionales y orden de locks | `src/main.js:222-249`, `src/asignacion/procesarAceptacion.js:115-170`, `procesarCancelacion.js:19-42`, `busquedaAgotada.js:23-42`. |
| Front: ciclo de vida de `viajeActivo` | `front/js/viaje-activo.js:64-73,99-118` limpia el estado en estados finales y al cancelar; `front/js/ventana-de-solicitud.js:45-62,239-243` muestra aviso en vez de redirigir; `front/js/auth.js:38-40,84-102` limpia en logout y respeta roles. |
| Front: enlaces y configuración | `front/viaje-activo.html:11,30` tiene brand con `data-home-link` y enlace real a nueva solicitud; `front/servidor.js:11` y `front/.env.example:2` coinciden en `3001`; `apiRequest()` (`servidor.js:84-94`) tolera respuestas no-JSON. |
| Administración del front | `front/servidor.js:327-332` ya responde que no está habilitada. No hay módulo muerto que retirar del código. |
| Imagen Docker | `Dockerfile:11-51` ya es multi-etapa, sin dev-dependencies y con `HEALTHCHECK`. No hay cambio de código confirmado; el tamaño reportado en docs requiere medirlo, no reescribir el Dockerfile a ciegas. |

---

## 6. Orden de ataque sugerido

### Fase 0 — Acuerdos y secretos
- [ ] P0-01: deduplicar/rotar tokens y sacar archivos trackeados.
- [ ] C-13 / R-05 / C-02 / C-03 / C-05: cerrar rutas de M4, canal M8, `aud`, roles y `moneda` con los módulos correspondientes. `[Externo]`

### Fase 1 — RabbitMQ de extremo a extremo
- [ ] P0-02: nombres configurables del contrato + tests.
- [ ] P0-03: servicio en compose, quitar el borrado de `M6_RABBITMQ_URL`, health real.
- [ ] P0-04: reintentos acotados y DLQ.
- [ ] P0-05: outbox M8 dentro de la transacción.
- [ ] P0-06: redespacho sin `reservaId` stale + prueba en MySQL real.

### Fase 2 — Contrato HTTP
- [ ] C-01 a C-07: estados de error, JWT, roles, campos y idempotencia.
- [ ] C-12: validación estricta de `eventVersion` y `previousState`.

### Fase 3 — Resiliencia y rendimiento
- [ ] R-01, R-02, R-03, R-04: M9, M7, caché y lock de despacho.
- [ ] C-08: consulta agregada/paginada de solicitudes.
- [ ] C-09, C-10, C-11, CFG-01: superficie pública, tipos y configuración.

### Fase 4 — Pruebas que faltan
- [ ] Prueba real de publicación `m6.events`/`trip.cancelled` → `m5.trips`. `[Test]`
- [ ] Prueba de agotamiento de reintentos y llegada a DLQ. `[Test]`
- [ ] Prueba de “matar el proceso después del commit” para el outbox M8. `[Test]`
- [ ] Prueba de concurrencia en **MySQL real** (hoy los tests usan `crearPrismaFalso()`), especialmente aceptación de oferta, alta desde reserva y redespacho. `[Test]`

---

## 7. Criterio de cierre

Se da por terminado este inventario cuando:

1. No queda ningún secreto real en archivos trackeados y las variables duplicadas desaparecieron.
2. M5 consume `TripCancelled` con los nombres del contrato, con reintentos limitados y DLQ verificada con RabbitMQ real; el redespacho de solicitudes con reserva respeta `@unique` (P0-06).
3. Todos los cambios de estado que generan hitos para M8 escriben el outbox **en la misma transacción**.
4. No se devuelven `502` fuera de contrato, la audiencia del JWT se valida según lo acordado y los roles/campos aceptados coinciden con el OpenAPI.
5. M9 y M7 tienen reintentos acotados con persistencia o idempotencia según corresponda; `cacheOfertas` y el lock de despacho dejan de ser no-op/memoria local.
6. `/health/ready` refleja MySQL, RabbitMQ y outbox.
7. Las pruebas de concurrencia e idempotencia se ejecutan contra MySQL, no solo con fakes.
