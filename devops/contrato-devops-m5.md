# Contrato DevOps de M5 (Solicitud y Despacho) — G04 y G13

**Versión 1 · 28/11/2026 · Equipo DevOps (Grupo 5)**

Este contrato fija cómo exponen salud, telemetría y logs las dos implementaciones de M5, para que
**un solo tablero sirva para las dos y se puedan comparar bajo la misma carga**. Lo define el equipo
DevOps; lo implementan DevOps (configuración) y cada grupo (lo que va en su código), por PR.

Las métricas de negocio salen de la propuesta de métricas que el equipo DevOps envió a los grupos.
Lo marcado **[a verificar]** se confirma al implementarlo y, si cambia, se actualiza acá. El mismo
archivo está en `devops/contrato-devops-m5.md` de los dos repositorios.

---

## 1. Identidad del servicio (atributos de recurso OTel)

| Atributo | Valor | Cómo se configura |
|---|---|---|
| `service.name` | `m5-g04` / `m5-g13` | `OTEL_SERVICE_NAME` |
| `service.namespace` | `m5` | `OTEL_RESOURCE_ATTRIBUTES` |
| `service.version` | SHA del commit (o `dev` en local) | `OTEL_RESOURCE_ATTRIBUTES` |
| `deployment.environment.name` | `local` · `ci` · `cloud` | `OTEL_RESOURCE_ATTRIBUTES` |
| `m5.impl` | `G04` / `G13` | `OTEL_RESOURCE_ATTRIBUTES` |

**Por qué un `service.name` distinto por implementación:** Grafana Cloud arma la etiqueta `job` de
las métricas con `service.namespace/service.name` (`m5/m5-g04`, `m5/m5-g13`); el resto de los
atributos de recurso no se convierte en etiqueta. Con nombres distintos, también las métricas
técnicas que genera la autoinstrumentación (que no llevan `m5.impl`) se pueden filtrar por
implementación. El tablero usa una variable sobre `job`. **Verificado (28/11):** las métricas llegan
con `job="m5/m5-g13"` y `job="m5/m5-g04"`.

`OTEL_RESOURCE_ATTRIBUTES` se reemplaza entero: si se define al arrancar el contenedor, tiene que
incluir todos los atributos de la tabla, no solo los que cambian.

## 2. Variables de entorno

Las mismas en los dos repos. Ningún valor secreto va en el repo (RNF-06).

| Variable | Valor | Dónde vive |
|---|---|---|
| `OTEL_SERVICE_NAME` | `m5-g04` / `m5-g13` | Dockerfile / compose / workflow |
| `OTEL_RESOURCE_ATTRIBUTES` | `service.namespace=m5,service.version=<sha>,deployment.environment.name=<entorno>,m5.impl=<G04\|G13>` | compose / workflow |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | Grafana Cloud: `https://otlp-gateway-prod-sa-east-1.grafana.net/otlp` · local y CI: `http://<lgtm>:4318` | **Variable** de GitHub Actions / `.env` |
| `OTEL_EXPORTER_OTLP_HEADERS` | `Authorization=Basic <credencial>` | **Secret** de GitHub Actions / `.env` (nunca en el repo) |
| `OTEL_EXPORTER_OTLP_PROTOCOL` | `http/protobuf` | Dockerfile / compose |
| `OTEL_TRACES_EXPORTER`, `OTEL_METRICS_EXPORTER`, `OTEL_LOGS_EXPORTER` | `otlp` | Dockerfile / compose |
| `OTEL_METRIC_EXPORT_INTERVAL` | `15000` (ms) | Dockerfile / compose |
| `OTEL_SEMCONV_STABILITY_OPT_IN` | `http` | Dockerfile / compose |
| `OTEL_SDK_DISABLED` | `true` para apagar la telemetría (por ejemplo, en los tests unitarios) | según el caso |

- **G13 (Python):** la documentación de Grafana Cloud indica escribir `Basic%20` en lugar de
  `Basic ` dentro de `OTEL_EXPORTER_OTLP_HEADERS`. El ajuste lo hace la configuración de G13; el
  secret es el mismo en los dos repos.
- `OTEL_SEMCONV_STABILITY_OPT_IN=http` hace que las autoinstrumentaciones usen los nombres estables de
  las métricas HTTP (§4.1) y no los viejos. **Verificado en los dos (Python y Node).**

## 3. Salud

| Ruta | Qué indica | Respuesta |
|---|---|---|
| `GET /health` | *Liveness*: el proceso responde. No consulta dependencias | `200` |
| `GET /health/ready` | *Readiness*: el servicio puede atender (incluye la base de datos) | `200` si está listo · `503` si no |

- Sin autenticación y fuera del rate limit (las usan el orquestador y los chequeos externos).
- El cuerpo es libre. **Recomendado:** `{"status": "ok"}` y, en `/health/ready`,
  `{"status": "ok" | "degradado", "componentes": {"mysql": "ok" | "falla"}}`.
- **Estado actual:** las dos implementaciones ya cumplen rutas y códigos (G04 en `src/main.js`,
  G13 en `app/main.py`). Los cuerpos difieren (G04 usa `estado`, G13 `status`); no es obligatorio
  unificarlos.

## 4. Métricas

**Reglas para todas:**
- Atributos de **baja cardinalidad** y sin datos personales: **nunca** `solicitud_id`, `cliente_id`,
  `conductor_id`, `oferta_id` ni coordenadas como atributo de métrica (RNF-19). Esos ids van en
  trazas y logs.
- Valores de atributos **en minúscula** y de la lista cerrada que figura en cada métrica.
- Las métricas de negocio se registran **después del commit** en la base, para contar solo cambios
  que quedaron guardados.

### 4.1 Técnicas (las genera la autoinstrumentación, sin código de los grupos)

| Métrica | Tipo | Atributos principales | Para qué |
|---|---|---|---|
| `http.server.request.duration` | Histograma (s) | `http.request.method`, `http.route`, `http.response.status_code` | Requests, latencia (p50/p95/p99) y errores por endpoint |
| `http.client.request.duration` | Histograma (s) | `http.request.method`, `server.address`, `http.response.status_code` | Latencia y errores de cada módulo dependiente (M2, M3, M4, M6, M7, M8, M9) |
| `process.cpu.utilization` y `process.memory.usage` | Gauge / UpDownCounter | — | CPU y memoria del proceso. **Verificado en los dos** (G13: `system-metrics`; G04: `host-metrics`). En el Hito 3, también por contenedor desde la VM |

**Nombres en Prometheus:** el nombre OpenTelemetry es el mismo en los dos, pero Python publica CPU y
memoria con unidad y Node sin unidad, así que en Prometheus quedan `process_cpu_utilization_ratio` /
`process_memory_usage_bytes` (G13) y `process_cpu_utilization` / `process_memory_usage` (G04). Las
consultas del tablero usan `{__name__=~"process_cpu_utilization(_ratio)?"}` y
`{__name__=~"process_memory_usage(_bytes)?"}`.

**Errores:** cuentan las respuestas **5xx**. Los **409 y 410** al responder ofertas no son errores:
son el resultado normal de la competencia entre conductores. Los 4xx se muestran aparte.

### 4.2 De negocio (las tres métricas propias del módulo)

Todas llevan además el atributo `m5.impl` (`G04` / `G13`).

| # | Métrica | Tipo | Atributos y valores | Dónde se registra |
|---|---|---|---|---|
| 1 | `m5.solicitud.tiempo_asignacion` | Histograma (s) | `origen`: `inmediata` \| `reserva` · `tipo_vehiculo`: `auto` \| `moto` | Al confirmar la asignación (creación → asignada) |
| 2 | `m5.solicitudes.cerradas` | Contador | `resultado`: `asignada` \| `sin_disponibilidad` \| `cancelada` · `origen` · `tipo_vehiculo` | Al pasar la solicitud a un estado final |
| 2 | `m5.solicitudes.creadas` | Contador | `origen` · `tipo_vehiculo` | Al crear la solicitud (da las solicitudes por minuto) |
| 3 | `m5.ofertas.finalizadas` | Contador | `resultado`: `aceptada` \| `rechazada` \| `vencida` \| `cancelada` | Al aceptar, rechazar, vencer o cancelar una oferta |

**Límites del histograma** de `m5.solicitud.tiempo_asignacion`, en segundos, iguales en los dos
(los valores por defecto de OpenTelemetry empiezan en 0, 5, 10… y dejan en un solo tramo todo lo
que tarda menos de 5 s): `0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 20, 30, 45, 60, 90, 120, 180, 300, 600`.
En Node van en `advice.explicitBucketBoundaries`; en Python, en `explicit_bucket_boundaries_advisory`
de `create_histogram`.

**Lectura en el tablero:**
- Tiempo hasta la asignación: p50 y p95 de la métrica 1.
- Tasa de asignación: `asignada / total` de `m5.solicitudes.cerradas`.
- Tasa de aceptación de ofertas: `aceptada / total` de `m5.ofertas.finalizadas`.

**Estado actual:**
- **G13:** ya registra las tres (`app/observability/metricas.py`), pero sin SDK configurado no se
  exportan. Diferencias con este contrato: en `m5.solicitudes.cerradas` usa el atributo `estado` en
  lugar de `resultado`, y todavía no registra `origen` ni `tipo_vehiculo` ni `m5.solicitudes.creadas`.
- **G04:** registra las cuatro desde el 28/11 (`src/comun/metricas.js`, armado por DevOps con el
  acuerdo de G04), con los límites del histograma de arriba. La cancelación de un viaje ya asignado
  que informa M6 no se cuenta como solicitud cerrada, porque ya se contó como asignada.

### 4.3 Complementarias (después del Hito 2)

Las de la propuesta (§6), con los mismos nombres: `m5.solicitud.tiempo_primera_oferta`,
`m5.aceptaciones.rechazadas` (`motivo`), `m5.integridad.inconsistencias` (`tipo`; debe ser siempre 0,
RNF-08), `m5.solicitudes.en_curso`, `m5.avisos.fallidos` (`destino`).

## 5. Trazas

- La autoinstrumentación crea los spans de los requests entrantes, de las consultas a la base y de
  las llamadas a otros módulos, y **propaga el contexto W3C (`traceparent`)** a M2, M3, M4, M6, M7, M8
  y M9.
- En el span del request, cada grupo puede agregar `m5.solicitud_id` (y `m5.oferta_id` al responder
  ofertas): **en trazas sí se permiten ids**, porque es lo que permite buscar una operación puntual.
- Se descartan los spans de poco valor para que las trazas se puedan leer y no consuman la cuota: en
  G04, un span por cada middleware de Express y los pasos internos del cliente de Prisma (quedan los
  manejadores de las rutas, las transacciones y las consultas SQL).
- Muestreo: todas las trazas (por defecto). Si en las pruebas de carga se supera la cuota, se baja
  con `OTEL_TRACES_SAMPLER=parentbased_traceidratio` y `OTEL_TRACES_SAMPLER_ARG`.

## 6. Logs

- **JSON, una línea por evento**, a la salida estándar. Se exportan también por OTLP cuando la
  autoinstrumentación lo permite: **verificado en los dos** (llegan a Loki con `trace_id`; en G04, los
  logs JSON de pino en la salida estándar también incluyen `trace_id` y `span_id`).
- **Campos comunes:**

| Campo | Ejemplo | Obligatorio |
|---|---|---|
| `timestamp` | ISO 8601 en UTC | Sí |
| `level` | `info`, `warn`, `error` | Sí |
| `message` | texto | Sí |
| `service.name` | `m5-g04` | Sí |
| `trace_id`, `span_id` | del contexto OTel | Sí (los agrega la instrumentación) |
| `request_id` | el `X-Request-Id` recibido o generado | Sí |
| `solicitud_id` | cuando el evento es de una solicitud | Cuando aplique |
| `http.route`, `status`, `duration_ms` | en el log de cada request | En el log del request |

- **Nunca** tokens, contraseñas, el contenido de `Authorization` ni coordenadas exactas. Ojo con
  los logs de las librerías HTTP: `httpx` (G13) loguea en nivel INFO la URL completa de cada
  llamada, y la búsqueda en M4 lleva las coordenadas en la URL. Hay que subir ese logger a WARNING.
- **Estado actual:** G04 ya loguea JSON con `pino` (`reqId`, `method`, `path`, `status`) y la
  instrumentación agrega `trace_id` y `span_id`; le falta renombrar a los campos de esta tabla. G13
  todavía no tiene logs JSON propios (los de las librerías llegan por OTLP con `trace_id`).

## 7. Estados normalizados

Los valores que usan las métricas, los logs y el tablero, en minúscula:
- **Solicitud:** `pendiente`, `buscando`, `asignada`, `cancelada`, `sin_disponibilidad`.
- **Oferta:** `pendiente`, `aceptada`, `rechazada`, `vencida`, `cancelada`.

G04 ya los usa. G13 mezcla `PENDIENTE`/`CANCELADA` con `buscando`/`sin_disponibilidad`.

## 8. Quién hace qué

| Parte | DevOps | Grupo de desarrollo |
|---|---|---|
| SDK de OTel, autoinstrumentación y variables (§1, §2, §4.1, §5) | ✅ por PR (dependencias, Dockerfile, compose, workflow) | Revisa y mergea |
| Métricas de negocio (§4.2) | Guía con dónde registrar cada una | ✅ las agrega en su código |
| Campos de log (§6) | Configuración de la correlación con las trazas | ✅ ajusta los campos |
| Salud (§3) | — | Ya cumplen |
| Tablero y alertas | ✅ en Grafana Cloud | — |

## 9. Cómo se verifica

- **Local y CI:** contra `grafana/otel-lgtm` (Grafana + Prometheus + Tempo + Loki en un contenedor),
  sin cuenta ni secretos. En el CI, el job `e2e` puede consultar si llegaron las métricas y trazas
  del flujo que acaba de recorrer.
- **Grafana Cloud** (stack en `prod-sa-east-1`, São Paulo): el tablero que se entrega.
- **Retención de 14 días** en el plan gratuito: las evidencias (capturas, exportaciones del tablero,
  reportes de k6) se guardan apenas se generan.
