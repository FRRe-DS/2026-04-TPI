# Correcciones de mensajería de M5

- **Fecha:** 2026-11-30
- **Módulo:** M5 — Solicitud y Despacho (Grupo 4)
- **Fuentes analizadas:**
  - `docs/README.md` (enunciado general y RNF del TPI 2026)
  - `docs/openapi-m5-actualizado-v1.5.3.yml` (contrato vigente de M5)
  - `docs/mensajeria.md` (descripción actual de la mensajería de M5)
  - Código de `src/`, `iniciar-servidor.js`, `.env.example` y `bd/docker-compose.yml`
- **Alcance:** solo mensajería sincrónica y asincrónica. No incluye rediseño funcional del despacho ni cambios de contrato ajenos a M5.
- **Estado:** propuesta de corrección. No se modificó código en esta revisión.

> Las referencias a líneas corresponden al estado del repositorio al 2026-11-30. Si el código cambia, deben revalidarse.

---

## 1. Resumen ejecutivo

La arquitectura elegida es correcta en su idea general:

- **HTTP sincrónico** para operaciones que necesitan respuesta inmediata (M2, M3, M4, M6, M7, M9).
- **RabbitMQ** para el evento asincrónico `TripCancelled` de M6 hacia M5.
- **Outbox + job** para los hitos de M5 hacia M8.

El problema no es “usar herramientas prohibidas”. El problema es que:

1. El único canal RabbitMQ está configurado con **nombres distintos a los del contrato**, por lo que M5 no recibiría `TripCancelled`.
2. La mensajería asíncrona está **deshabilitada en el arranque local** y RabbitMQ no forma parte del stack de dependencias.
3. El consumidor **reintenta sin límite** y no usa la DLQ para errores reintentables.
4. El outbox hacia M8 **no es transaccional**, aunque la documentación afirma una garantía at-least-once.
5. En TP2, el flujo asíncrono hacia M8 sigue siendo **HTTP**, cuando `RF-8.8` y `RNF-10` apuntan a una cola.

### Prioridades

| Prioridad | Hallazgo | Efecto si no se corrige |
|---|---|---|
| **Crítica** | H-01: nombres de RabbitMQ distintos al contrato | M5 nunca recibe cancelaciones de M6; no hay redespacho |
| **Crítica** | H-02: asincronía apagada y RabbitMQ fuera del stack local | RNF-10 no demostrable; el flujo M6→M5 no opera |
| **Alta** | H-03: reintentos infinitos en el consumidor | Mensaje venenoso en bucle; incumple RNF-13 |
| **Alta** | H-04: outbox M8 no transaccional | Se pueden perder avisos; contradice RNF-09 |
| **Alta** | H-05: M8 por HTTP en TP2 | Posible no conformidad con RF-8.8 / RNF-10 |
| **Media** | H-06: notificación a M9 sin reintento dedicado | M9 puede quedar sin resultado de la reserva |
| **Media** | H-07: falta catálogo común de eventos | Incumple RNF-03; documentación y código discrepan |
| **Media** | H-08: reconexión sin backoff ni estado en health | Diagnóstico deficiente; incumple RNF-13/RNF-14 |
| **Media** | H-09: estado de despacho en memoria | Riesgo con más de una instancia |
| **Baja** | H-10 a H-14: ajustes de resiliencia, validación y documentación | Deuda técnica y garantías sobreestimadas |

---

## 2. Criterios usados

| Referencia | Qué exige |
|---|---|
| **RNF-03** | APIs sincrónicas en OpenAPI y **eventos documentados en un catálogo común** |
| **RNF-05** | Cada servicio es dueño de sus datos; prohibido consultar tablas de otro módulo |
| **RNF-08** | Evitar doble asignación, doble activación, doble finalización y doble cobro |
| **RNF-09** | Idempotencia en operaciones críticas y consumidores de mensajes |
| **RNF-10** | **RabbitMQ o alternativa aprobada** para los flujos asíncronos acordados |
| **RNF-13** | Timeouts, **reintentos limitados** y tratamiento explícito de indisponibilidad |
| **RNF-14** | Health checks, logs estructurados y correlación por solicitud, viaje o reserva |
| **RNF-20** | Documentación alineada con la versión del código |
| **RF-5.2 / RF-9.10** | Una reserva activada genera como máximo una solicitud |
| **RF-5.6** | Asignación única ante respuestas concurrentes |
| **RF-5.9** | Trazabilidad de búsqueda, oferta, rechazo, vencimiento, aceptación y cancelación |
| **RF-6.7** | Cancelación por conductor con devolución al despacho cuando corresponda |
| **RF-8.8** | M8 procesa eventos **desde una cola** para no bloquear el flujo principal |

Del contrato de M5 (`docs/openapi-m5-actualizado-v1.5.3.yml`):

- La cancelación de M6 llega **solo por RabbitMQ**, sin endpoint HTTP en M5 (`líneas 54-56` y `675`).
- Exchange `m6.events`, routing key `trip.cancelled`, cola `m5.trips`, mensajes persistentes (`líneas 681-704`).
- M5 informa hitos a M8 con `POST /api/v1/eventos`; M8 responde `202` y procesa de forma asíncrona (`líneas 724-780`).
- El contrato prevé que, cuando M8 incorpore mensajería en TP2, **los mismos eventos viajen por cola** y el endpoint se mantenga (`línea 96`).

---

## 3. Mapa actual vs. esperado

| Flujo | Mecanismo actual | Mecanismo esperado | Estado |
|---|---|---|---|
| M5 → M2 (estado de cuenta) | HTTP GET con timeout y reintentos | HTTP GET | Correcto |
| M5 → M4 (candidatos, ETA, reserva, liberación) | HTTP con idempotencia en POST | HTTP | Correcto |
| M5 → M7 (estimación) | HTTP POST sin clave de idempotencia | HTTP POST reintentable o clave | **Ajustar (H-11)** |
| M5 → M3 (lote de ofertas, vehículo activo) | HTTP con idempotencia en POST | HTTP | Correcto |
| M3 → M5 (respuesta de oferta) | HTTP POST | HTTP | Correcto |
| M5 → M6 (alta de viaje) | HTTP POST con `requestId` | HTTP con idempotencia | Correcto |
| M6 → M5 (`TripCancelled`) | RabbitMQ | RabbitMQ con nombres del contrato | **Incorrecto (H-01, H-02, H-03)** |
| M5 → M8 (hitos) | Outbox en MySQL + HTTP POST | Cola en TP2; HTTP como fallback acordado | **A revisar (H-04, H-05)** |
| M5 → M9 (resultado de reserva) | HTTP POST post-commit | HTTP con reintento persistente | **Ajustar (H-06)** |
| M9 → M5 (activación de reserva) | HTTP POST | HTTP con idempotencia | Correcto |
| Frontend → M5 (estado) | Polling HTTP | Polling es aceptable | Correcto |
| Jobs internos (tandas, vencimientos, viajes pendientes) | MySQL como reloj + `setInterval` | Patrón válido, con cuidado multi-instancia | **Ajustar (H-09)** |

---

## 4. Hallazgos y correcciones

### H-01 — Los nombres de RabbitMQ no coinciden con el contrato

**Severidad:** crítica.

**Evidencia:**

- Código (`src/integraciones/m6Consumer.js:3-5`):

  ```js
  const EXCHANGE = "movilidad.eventos";
  const ROUTING_KEY = "trips.trip.cancelled";
  const QUEUE = "m5.trip.cancelled";
  ```

- Contrato (`docs/openapi-m5-actualizado-v1.5.3.yml:698-703`):

  ```yaml
  exchange: m6.events
  routing_key: trip.cancelled
  cola: m5.trips
  ```

- La propia documentación admite la discrepancia (`docs/mensajeria.md:439-442`).

**Impacto:** si M6 publica según el contrato, M5 declara otro exchange y otra cola, no recibe el evento y **nunca ejecuta la cancelación ni el redespacho**. Esto rompe RF-6.7 y deja al conductor y al viaje en estados inconsistentes.

**Corrección:**

1. Confirmar con el grupo de M6 la configuración real y definitiva: exchange, tipo, routing key, cola, persistencia y nombre de la DLQ.
2. Alinear el código con el contrato. No mantener dos juegos de nombres.
3. Hacer los nombres configurables por entorno, con los valores del contrato como default:

   ```text
   M6_RABBITMQ_EXCHANGE=m6.events
   M6_RABBITMQ_ROUTING_KEY=trip.cancelled
   M6_RABBITMQ_QUEUE=m5.trips
   M6_RABBITMQ_DLQ=m5.trips.dlq
   ```

4. Verificar que M5 y M6 declaren el exchange y la cola con **las mismas propiedades**. Si M6 ya los declaró con otros argumentos, `assertExchange`/`assertQueue` puede fallar con `PRECONDITION_FAILED` y provocar un bucle de reconexión.
5. Agregar una prueba de integración que publique un `TripCancelled` real en `m6.events` con routing key `trip.cancelled` y confirme que M5 lo consume desde `m5.trips`.

**Criterio de aceptación:**

- Un evento publicado por M6 según el contrato llega a M5.
- El historial de la solicitud registra `VIAJE_CANCELADO`.
- Con `requiresRedispatch: true` y `cancelledBy: DRIVER` se crea una nueva solicitud y se inicia el despacho.
- La prueba falla si los nombres de código y contrato vuelven a divergir.

---

### H-02 — La mensajería asíncrona está deshabilitada en el arranque local

**Severidad:** crítica.

**Evidencia:**

- `iniciar-servidor.js:119` borra la variable si tiene el valor de ejemplo:

  ```js
  fijar(root, 'M6_RABBITMQ_URL', '', (v) => v === 'amqp://m6:m6@localhost:5672');
  ```

- `.env.example:56` contiene exactamente ese valor.
- `bd/docker-compose.yml` solo levanta MySQL; no hay servicio RabbitMQ.
- `src/main.js:971-987` crea el consumidor **solo si** existe `M6_RABBITMQ_URL`; si no, solo registra un warning.
- `arrancar-todo.bat` ejecuta `iniciar-servidor.js`, por lo que el camino rápido apaga la asincronía.

**Impacto:** en el entorno de demo no se ejecuta ningún flujo RabbitMQ. RNF-10 no se puede demostrar y el flujo M6→M5 queda inoperante. La mensajería asincrónica real se reduce a jobs internos y HTTP.

**Corrección:**

1. Agregar RabbitMQ al stack local (`bd/docker-compose.yml` o un compose específico de mensajería):

   ```yaml
   rabbitmq:
     image: rabbitmq:3-management
     container_name: despacho_rabbitmq
     ports:
       - "5672:5672"
       - "15672:15672"
     environment:
       RABBITMQ_DEFAULT_USER: ${RABBITMQ_USER:-m6}
       RABBITMQ_DEFAULT_PASS: ${RABBITMQ_PASSWORD:-m6}
     healthcheck:
       test: ["CMD", "rabbitmq-diagnostics", "-q", "ping"]
       interval: 10s
       timeout: 5s
       retries: 5
     volumes:
       - rabbitmq_data:/var/lib/rabbitmq
   ```

2. Dejar de borrar `M6_RABBITMQ_URL` en `iniciar-servidor.js`. Si el entorno no tiene RabbitMQ, debe quedar como una **degradación explícita**, no como el comportamiento por defecto.
3. Esperar a que RabbitMQ esté saludable antes de arrancar M5, o reintentar la conexión con backoff (ver H-08).
4. Reflejar el estado del consumidor en `/health/ready` y en las métricas.
5. Actualizar `README.md`, `readmeParaLevantarBD.txt` y `docs/mensajeria.md` con el procedimiento.

**Criterio de aceptación:**

- `arrancar-todo.bat` levanta RabbitMQ y M5 se conecta sin pasos manuales.
- El log muestra `consumidor de cancelaciones M6 conectado`.
- `/health/ready` informa el estado del consumidor.
- Existe una prueba de humo que publica y consume un evento.

---

### H-03 — El consumidor reintenta sin límite y no usa la DLQ para errores reintentables

**Severidad:** alta.

**Evidencia:** `src/integraciones/m6Consumer.js:55-66`.

```js
if (error?.noReintentar) {
  canal.nack(mensaje, false, false); // DLQ
  return;
}
canal.nack(mensaje, false, true); // requeue infinito
```

No hay contador de intentos, backoff ni paso a DLQ tras N fallos. La reconexión cada 3 s (`línea 8`) solo agrega una espera fija.

**Impacto:** un mensaje que siempre falla con un error reintentable (por ejemplo, un problema de datos o un fallo persistente de base) queda en bucle indefinido. Incumple RNF-13 y puede degradar el consumidor.

**Corrección:**

1. Limitar los reintentos. Opciones válidas:
   - Usar `x-death` de RabbitMQ para contar muertes y comparar contra un máximo.
   - Usar una **cola de reintento** con TTL y DLX que devuelva el mensaje a la cola principal, y después de N ciclos enviarlo a la DLQ definitiva.
2. Aplicar backoff progresivo (por ejemplo, 5 s, 30 s, 2 min) en lugar de reintento inmediato.
3. Asegurar que los errores de validación (`noReintentar`) sigan yendo directo a la DLQ.
4. Registrar métricas de recibidos, procesados, duplicados, reintentados y enviados a DLQ.
5. Mantener la deduplicación por `eventId` + `payloadHash`; ya está bien resuelta en `m6Cancelaciones.js`.

**Criterio de aceptación:**

- Un mensaje con fallo reintentable se procesa como máximo N veces.
- Al superar N, queda en la DLQ y se registra el motivo.
- No hay bucles infinitos ni crecimiento indefinido de `unacked`.
- La prueba incluye un mensaje inválido y uno que falla N veces.

---

### H-04 — El outbox hacia M8 no es transaccional

**Severidad:** alta.

**Evidencia:**

- `src/main.js:442-450`: `informarHitoM8` consulta la solicitud y llama a `m8Outbox.encolarHito(...)` **después** del commit.
- `src/main.js:519-525`: `informarHito` se ejecuta como fire-and-forget.
- `src/integraciones/m8Outbox.js:66-71`: el `upsert` en `NotificacionM8` ocurre fuera de la transacción que cambió el estado.
- `docs/mensajeria.md:444-447` lo reconoce: “Es un outbox de reintento, no un outbox transaccional estricto”.

**Impacto:** si el proceso cae entre el commit de la solicitud/asignación/cancelación y el `upsert` del aviso, el hito se pierde. La sección 4 de `docs/mensajeria.md` afirma at-least-once, pero esa garantía no se cumple en este punto.

**Corrección:**

1. Insertar la fila de `NotificacionM8` **dentro de la misma transacción Prisma** que crea, asigna, cancela o agota la solicitud.
2. Mantener el job de envío separado, con la clave única `(solicitudId, requestIdM6, tipo)`.
3. Si se migra M8 a cola (H-05), usar el mismo patrón: escribir el evento en la tabla dentro de la transacción y publicarlo con un publicador con confirmaciones, o publicar dentro de una transacción de outbox.
4. Registrar `ERROR_INTEGRACION` solo cuando el envío sea definitivamente fallido, no en cada reintento.

**Criterio de aceptación:**

- Si se mata el proceso justo después del commit, al reiniciar la fila del aviso existe y el job la envía.
- No se duplican avisos si el job se ejecuta dos veces.
- Existe una prueba que simula la caída entre commit y envío.

---

### H-05 — En TP2, el flujo asíncrono hacia M8 sigue yendo por HTTP

**Severidad:** alta (sujeta a acuerdo con M8).

**Evidencia:**

- `docs/README.md`: RF-8.8 exige que M8 procese eventos **desde una cola**; RNF-10 exige RabbitMQ o alternativa aprobada para flujos asíncronos.
- `docs/openapi-m5-actualizado-v1.5.3.yml:96`: “Cuando M8 incorpore mensajería (TP2) los mismos eventos viajarán por cola y el endpoint se mantiene”.
- `src/integraciones/m8Outbox.js:104`: el envío es `POST /api/v1/eventos`.
- `devops/mocks/mappings/m8-eventos.json`: el mock local de M8 también es HTTP.

**Impacto:** el contrato permite HTTP hoy, pero la etapa TP2 pide cola. Si M8 no consume de una cola, la solución queda en una zona gris de cumplimiento.

**Corrección (decidir con M8 y dejar documentado):**

- **Opción A (recomendada para TP2):** M5 publica los hitos en un exchange de eventos y M8 los consume desde su cola. El endpoint HTTP puede mantenerse como fallback o para consultas manuales.
- **Opción B:** mantener HTTP y documentar una **excepción aprobada** por la cátedra, justificando que M8 responde `202` y procesa de forma asíncrona.

Si se elige A:

1. Acordar exchange, routing keys, colas, persistencia y DLQ.
2. Publicar con `persistent: true` y confirmaciones del broker.
3. Conservar `eventoId` como clave de idempotencia.
4. Definir orden por solicitud o versionado de eventos, porque RabbitMQ no garantiza orden global.

**Criterio de aceptación:**

- La decisión está registrada en el catálogo de eventos y en el OpenAPI.
- Si es cola: una prueba demuestra que M5 publica y M8 consume, con reintentos y DLQ.
- Si es HTTP: existe la excepción documentada y aprobada.

---

### H-06 — La notificación a M9 no tiene reintento persistente

**Severidad:** media.

**Evidencia:**

- `src/main.js:376-388`: `notificarResultadoReserva` hace un `POST` post-commit.
- `docs/mensajeria.md:449-450`: “M9 no tiene job de reintento dedicado”.

**Impacto:** si M9 está caído o lento cuando M5 confirma la asignación, M9 no se entera del resultado. La reserva puede quedar en un estado inconsistente. Afecta RF-9.9 y RNF-13.

**Corrección:**

1. Aplicar el mismo patrón de outbox que M8: tabla de notificaciones pendientes para M9, escrita en la transacción de asignación.
2. Usar como clave de idempotencia el hash de `reservaId:solicitudId:resultado` (ya existe en el código).
3. Reintentar con backoff acotado y registrar `ERROR_INTEGRACION` al agotar.
4. Alternativa: publicar el resultado en RabbitMQ si M9 acepta eventos.

**Criterio de aceptación:**

- Con M9 caído, el resultado queda pendiente y se reintenta.
- Al volver M9, se entrega una sola vez.
- No se bloquea la respuesta al conductor.

---

### H-07 — Falta el catálogo común de eventos y la documentación contradice al código

**Severidad:** media.

**Evidencia:**

- RNF-03 exige eventos documentados en un catálogo común.
- `docs/mensajeria.md` describe los nombres viejos y admite la discrepancia.
- `docs/pendientes-segun-readme.md:20` marca el catálogo como pendiente.
- No hay un archivo único que reúna productor, consumidor, exchange, routing key, esquema, idempotencia y reintentos.

**Impacto:** cada grupo implementa nombres y formatos distintos; los errores de H-01 se repiten. Dificulta la integración y la demostración de RNF-03.

**Corrección:** crear un catálogo común (por ejemplo, `docs/catalogo-eventos.md`) con, como mínimo:

| Campo | Contenido |
|---|---|
| Nombre del evento | `TripCancelled`, `VIAJE_SOLICITADO`, etc. |
| Versión | `eventVersion` |
| Productor | M6, M5, etc. |
| Consumidor | M5, M8, M9, etc. |
| Mecanismo | RabbitMQ o HTTP |
| Exchange | `m6.events`, `m8.events`, etc. |
| Routing key | `trip.cancelled`, etc. |
| Cola y DLQ | `m5.trips`, `m5.trips.dlq`, etc. |
| Esquema | Referencia al schema del OpenAPI o JSON Schema |
| Clave de idempotencia | `eventId`, `eventoId`, hash de reserva |
| Reintentos | Máximo, backoff, DLQ |
| Orden | Garantía y alcance |
| Ejemplo | Mensaje completo |

Además:

1. Corregir `docs/mensajeria.md` para que refleje el código y el contrato.
2. Enlazar el catálogo desde `README.md` y desde el OpenAPI.
3. Validar en CI que los nombres del catálogo coincidan con los del código, si es viable.

**Criterio de aceptación:**

- Existe un único catálogo vigente.
- Código, OpenAPI y `docs/mensajeria.md` usan los mismos nombres.
- Un integrante de otro grupo puede implementar el evento solo con el catálogo.

---

### H-08 — Reconexión sin backoff y sin estado en salud/métricas

**Severidad:** media.

**Evidencia:**

- `src/integraciones/m6Consumer.js:8` usa `reintentoMs = 3000` fijo.
- `src/integraciones/m6Consumer.js:19-25` reprograma la conexión cada 3 s sin límite ni jitter.
- El estado del consumidor no se expone en `/health/ready` ni en métricas.

**Impacto:** si RabbitMQ está caído mucho tiempo, se generan logs y intentos constantes. No hay forma de saber desde salud si la mensajería está operativa. Incumple RNF-13 y RNF-14.

**Corrección:**

1. Backoff exponencial con jitter y tope (por ejemplo, 3 s, 6 s, 12 s… máximo 60 s).
2. Exponer un estado `conectado/desconectado/reintentando` y la fecha del último mensaje procesado.
3. Incluir ese estado en `/health/ready` y en métricas.
4. Registrar `eventId`, `solicitudId`, `tripId` y `reservaId` en los logs de cada mensaje.
5. Propagar `X-Request-Id` en las llamadas a M8 cuando corresponda.

**Criterio de aceptación:**

- Al bajar RabbitMQ, M5 no se cae y el health lo refleja.
- Al volver RabbitMQ, se reconecta con backoff y procesa los mensajes pendientes.
- Los logs permiten correlacionar un evento con la solicitud y el viaje.

---

### H-09 — Estado de despacho y reintentos en memoria

**Severidad:** media.

**Evidencia:**

- `src/main.js:557-569`: `despachosEnCurso` es un `Set` en memoria.
- `docs/mensajeria.md:452-453`: el backoff de `jobViajesPendientes` vive en memoria.

**Impacto:** con más de una instancia de M5, cada proceso puede intentar el mismo despacho. La asignación única está protegida por la base, pero se generan llamadas externas duplicadas a M4 y M3. No es un error de mensajería puro, pero afecta RNF-08 y la eficiencia.

**Corrección:**

1. Reemplazar el `Set` por un bloqueo en base (por ejemplo, `UPDATE ... WHERE estado = 'pendiente'`) o un lock distribuido con TTL.
2. Persistir el estado de reintento de `jobViajesPendientes` en la base, o documentar explícitamente que el despliegue es de una sola instancia.
3. Si se usa Redis (RNF-11), evaluar un lock con TTL.

**Criterio de aceptación:**

- Dos instancias de M5 no duplican el despacho de la misma solicitud.
- El reinicio no pierde el estado de reintento relevante.

---

### H-10 — Fire-and-forget sin persistencia ni métrica del fallo de encolado

**Severidad:** baja.

**Evidencia:** `src/main.js:519-525`.

```js
Promise.resolve()
  .then(() => deps.informarHitoM8(datos))
  .catch((error) => logger.error({ err: error, ... }, "no se pudo encolar el hito para M8"));
```

**Impacto:** si falla el `upsert` del outbox, solo queda un log. No hay fila pendiente, métrica ni `ERROR_INTEGRACION`. Se combina con H-04.

**Corrección:**

1. Resolver H-04 para que el encolado sea transaccional.
2. Registrar una métrica de fallo de encolado.
3. Si el encolado no puede ser transaccional en algún flujo, registrar `ERROR_INTEGRACION` y dejar una fila de recuperación.

**Criterio de aceptación:**

- Un fallo de encolado es visible en métricas y en el historial.
- No se pierde el aviso silenciosamente.

---

### H-11 — La estimación a M7 no se reintenta

**Severidad:** baja.

**Evidencia:** `docs/mensajeria.md:462-463`; `src/comun/clienteHttp.js:44` solo reintenta un POST si tiene `Idempotency-Key`.

**Impacto:** un `503` transitorio de M7 hace fallar la estimación aunque la operación sea segura de repetir. Afecta RNF-13 y la experiencia de RF-5.1.

**Corrección:** acordar con M7 una clave de idempotencia para `POST /api/v1/tarifas/estimaciones`, o tratar la estimación como operación segura y permitir reintentos acotados.

**Criterio de aceptación:**

- Un `503` transitorio de M7 se reintenta y la estimación termina bien.
- No se duplican cargos ni efectos (la estimación no debería tenerlos).

---

### H-12 — La documentación sobreestima la garantía at-least-once

**Severidad:** baja.

**Evidencia:** `docs/mensajeria.md:309` afirma at-least-once, pero:

- El outbox de M8 puede perder el aviso (H-04).
- M9 no tiene reintento persistente (H-06).
- El fire-and-forget puede perder el encolado (H-10).

**Impacto:** la documentación no refleja el comportamiento real. Incumple RNF-20 y puede inducir a errores en la defensa o en la integración.

**Corrección:** o se implementan las garantías, o se ajusta la documentación para indicar con precisión qué flujo es at-least-once, cuál es best-effort y cuál tiene reintento persistente.

**Criterio de aceptación:**

- Cada flujo tiene una garantía declarada y verificable.
- La documentación coincide con el código y con las pruebas.

---

### H-13 — Validación laxa de `eventVersion`

**Severidad:** baja.

**Evidencia:** `src/integraciones/m6Cancelaciones.js:26` acepta que `eventVersion` falte, aunque el contrato lo marca como requerido (`TripCancelledEvent.required`).

**Impacto:** se aceptan eventos incompletos que deberían ir a la DLQ. Dificulta la evolución versionada.

**Corrección:** exigir `eventVersion` entero y mayor o igual a 1. Si se necesita compatibilidad con mensajes viejos, implementar una ventana explícita y documentada.

**Criterio de aceptación:**

- Un evento sin `eventVersion` se rechaza como `noReintentar` y va a la DLQ.
- Un evento con versión soportada se procesa.

---

### H-14 — `cacheOfertas` es un no-op

**Severidad:** baja (relacionado con RNF-11, no estrictamente mensajería).

**Evidencia:** `src/main.js:459`.

```js
cacheOfertas: { eliminar: async () => {} },
```

**Impacto:** la abstracción sugiere una caché que no existe. RNF-11 pide Redis o alternativa aprobada para estado efímero y TTL cuando corresponda.

**Corrección:** implementar la caché con Redis/TTL si el diseño la necesita, o eliminar la abstracción y documentar que no aplica.

**Criterio de aceptación:**

- No quedan abstracciones vacías.
- Si se usa Redis, hay TTL, invalidación y prueba de expiración.

---

## 5. Lo que NO hay que cambiar

Es importante no “arreglar” la mensajería moviendo todo a eventos:

| Flujo | Por qué debe seguir siendo HTTP |
|---|---|
| M5 → M2 estado de cuenta | M5 necesita el dato antes de crear la solicitud |
| M5 → M4 candidatos, ETA, reserva, liberación | La respuesta condiciona el despacho inmediato |
| M5 → M7 estimación | El cliente espera la tarifa |
| M5 → M3 lote de ofertas y vehículo activo | Se necesita confirmación antes de asignar/crear el viaje |
| M5 → M6 alta de viaje | M5 necesita el `viajeId` para continuar |
| M9 → M5 activación de reserva | Es una operación de comando con respuesta |
| Frontend → M5 polling | Es aceptable; el README no exige push |

La regla correcta es:

- **Sincrónico** cuando el llamador necesita el resultado para continuar.
- **Asincrónico** cuando el efecto puede diferirse y no debe bloquear (cancelaciones de M6, avisos de M8, resultado a M9).

---

## 6. Catálogo mínimo de eventos propuesto

> Este catálogo es una propuesta para resolver H-07. Debe acordarse con M6, M8 y M9 antes de considerarse definitivo.

### 6.1 `TripCancelled`

| Campo | Valor |
|---|---|
| Productor | M6 |
| Consumidor | M5 |
| Mecanismo | RabbitMQ |
| Exchange | `m6.events` (topic, durable) |
| Routing key | `trip.cancelled` |
| Cola | `m5.trips` (durable) |
| DLQ | `m5.trips.dlq` (a acordar) |
| Persistencia | Mensajes persistentes |
| Esquema | `TripCancelledEvent` del OpenAPI de M5 |
| Idempotencia | `eventId` + `payloadHash` en `EventoM6Procesado` |
| Reintentos | Máximo N con backoff; luego DLQ |
| Orden | Por viaje; no global |
| Efecto | Cancelar solicitud y redespachar si corresponde |

### 6.2 Hitos de M5 hacia M8

| Campo | Valor |
|---|---|
| Productor | M5 |
| Consumidor | M8 |
| Mecanismo actual | HTTP `POST /api/v1/eventos` con respuesta `202` |
| Mecanismo TP2 | Cola RabbitMQ (a acordar) o excepción documentada |
| Eventos | `VIAJE_SOLICITADO`, `VIAJE_ASIGNADO`, `SOLICITUD_CANCELADA`, `BUSQUEDA_SIN_CONDUCTOR` |
| Idempotencia | `eventoId` UUID |
| Reintentos | 8 intentos, backoff hasta 5 min, `Retry-After` |
| Orden | `VIAJE_ASIGNADO` espera a `VIAJE_SOLICITADO`; el resto, orden parcial |
| Destinatarios | Cliente y, en asignación, conductor |

### 6.3 Resultado de reserva hacia M9

| Campo | Valor |
|---|---|
| Productor | M5 |
| Consumidor | M9 |
| Mecanismo | HTTP `POST /reservas/{id}/despacho` |
| Idempotencia | Hash de `reservaId:solicitudId:resultado` |
| Reintentos | Outbox persistente con backoff acotado (a implementar) |
| Efecto | M9 actualiza el estado de la reserva |

### 6.4 Flujos que NO son eventos

- M5 → M2, M4, M7, M3, M6: HTTP sincrónico.
- M3 → M5 respuesta de oferta: HTTP.
- M9 → M5 activación: HTTP.
- Jobs internos de M5: procesamiento asíncrono local, no mensajería entre módulos.

---

## 7. Plan de corrección por fases

### Fase 0 — Acuerdos previos (bloqueante)

1. Confirmar con M6: exchange, routing key, cola, DLQ, persistencia y versión del evento.
2. Confirmar con M8: cola o HTTP para TP2; si es cola, exchange, routing keys y esquema.
3. Confirmar con M9: reintento del resultado y clave de idempotencia.
4. Confirmar con la cátedra cualquier excepción.

**Salida:** catálogo de eventos acordado y firmado por los grupos involucrados.

### Fase 1 — Correcciones críticas

1. H-01: alinear nombres de RabbitMQ y hacerlos configurables.
2. H-02: agregar RabbitMQ al stack local y dejar de apagar la URL.
3. H-03: limitar reintentos y usar DLQ.
4. H-04: outbox transaccional para M8.

**Salida:** flujo M6→M5 operativo y avisos de M8 sin ventana de pérdida.

### Fase 2 — Integraciones y resiliencia

1. H-05: decidir y ejecutar el canal M5→M8 para TP2.
2. H-06: outbox/reintento para M9.
3. H-08: backoff, health y métricas del consumidor.
4. H-09: lock de despacho multi-instancia.
5. H-10 y H-11: métricas de fallo y reintento de estimación.

**Salida:** integraciones tolerantes a fallos y observables.

### Fase 3 — Documentación y validación

1. H-07: publicar el catálogo común.
2. H-12: corregir las garantías declaradas.
3. H-13 y H-14: validación y limpieza.
4. Actualizar `docs/mensajeria.md`, `README.md` y el OpenAPI.

**Salida:** documentación alineada y CI con pruebas de mensajería.

---

## 8. Pruebas mínimas a agregar

| Prueba | Qué valida |
|---|---|
| Publicar `TripCancelled` en `m6.events`/`trip.cancelled` y consumirlo desde `m5.trips` | H-01, H-02 |
| Mensaje inválido → DLQ | H-03 |
| Mensaje que falla N veces → DLQ, sin bucle | H-03 |
| Evento duplicado con mismo `eventId` y mismo cuerpo → sin efectos duplicados | RNF-09 |
| Evento con mismo `eventId` y otro cuerpo → DLQ / `noReintentar` | RNF-09 |
| Caída entre commit y envío del outbox → el aviso se recupera | H-04 |
| M8 caído → reintentos con backoff y `ERROR_INTEGRACION` al agotar | H-05 |
| M9 caído → reintento del resultado de reserva | H-06 |
| Dos instancias de M5 → un solo despacho por solicitud | H-09 |
| RabbitMQ caído → health en degradado y reconexión con backoff | H-08 |
| Logs con `eventId`, `solicitudId`, `tripId`, `reservaId` | RNF-14 |

Las pruebas unitarias con fakes ya existen; falta una prueba de integración con RabbitMQ real (compose o Testcontainers) y pruebas de fallo.

---

## 9. Decisiones pendientes

| Tema | Responsable | Pregunta |
|---|---|---|
| Nombres de RabbitMQ | M5 + M6 | ¿Se confirma `m6.events` / `trip.cancelled` / `m5.trips`? ¿Quién declara exchange y cola? |
| DLQ | M5 + M6 | ¿Nombre acordado? ¿Se usa retry queue o `x-death`? |
| Persistencia | M6 | ¿Publica con `persistent: true`? |
| Versión del evento | M6 + M5 | ¿Se exige `eventVersion`? ¿Qué versiones se soportan? |
| Canal M8 en TP2 | M5 + M8 | ¿Cola o HTTP con excepción aprobada? |
| Esquema M8 | M5 + M8 | ¿Se mantienen `solicitudId`, `SOLICITUD_CANCELADA` y `BUSQUEDA_SIN_CONDUCTOR`? |
| Resultado a M9 | M5 + M9 | ¿HTTP con outbox o evento? |
| Multi-instancia | M5 | ¿Se despliega una sola instancia o se implementa lock distribuido? |

---

## 10. Riesgos de no corregir

| Riesgo | Consecuencia |
|---|---|
| Cancelaciones no consumidas | El viaje se cancela en M6 pero M5 sigue con la solicitud asignada; no hay redespacho |
| Asincronía apagada | RNF-10 no demostrable en la defensa |
| Reintentos infinitos | Consumidor bloqueado o degradado por un mensaje venenoso |
| Outbox no transaccional | Avisos perdidos sin trazabilidad |
| M8 por HTTP en TP2 | Posible observación de la cátedra por RF-8.8 / RNF-10 |
| M9 sin reintento | Reserva inconsistente entre M9 y M5 |
| Catálogo ausente | Cada grupo implementa nombres distintos y se repiten los errores de integración |

---

## 11. Referencias

| Archivo | Uso |
|---|---|
| `docs/README.md` | RNF-03, 05, 08, 09, 10, 13, 14, 20; RF-5.x, RF-6.7, RF-8.8 |
| `docs/openapi-m5-actualizado-v1.5.3.yml` | Contrato de M5; RabbitMQ `m6.events`/`trip.cancelled`/`m5.trips`; M8 HTTP |
| `docs/mensajeria.md` | Descripción actual; observaciones 1 a 8 |
| `docs/pendientes-segun-readme.md` | Pendientes generales, catálogo de eventos |
| `src/integraciones/m6Consumer.js` | Consumidor RabbitMQ |
| `src/integraciones/m6Cancelaciones.js` | Validación, deduplicación y redespacho |
| `src/integraciones/m8Outbox.js` | Outbox hacia M8 |
| `src/main.js` | Dependencias, outbox, consumidor, jobs y health |
| `src/comun/clienteHttp.js` | Timeout, reintentos e idempotencia |
| `iniciar-servidor.js` | Generación de `.env` y arranque local |
| `bd/docker-compose.yml` | Stack local; hoy solo MySQL |
