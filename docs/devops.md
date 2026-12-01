# DevOps de M5 (G04) — Guía de la carpeta `devops/`

- **Fecha:** 2026-11-30
- **Alcance:** explicar qué contiene `devops/`, cómo se usa y cómo se relaciona con el resto del repositorio.
- **Fuentes:** `devops/README.md`, `devops/contrato-devops-m5.md`, `devops/bitacora.md`, `devops/informe-final.md`, `.github/workflows/ci.yml`, `.github/workflows/telemetria-cloud.yml`, `Dockerfile` y el código de `devops/`.

> Esta guía describe el aporte del equipo DevOps (Grupo 5) sobre la implementación de M5 de G04
> (Node, Express y Prisma). No reemplaza a los documentos originales: los resume y los ordena para
> que se entienda cómo encajan las piezas.

---

## 1. Qué es `devops/` y qué no es

`devops/` reúne las herramientas que permiten **construir, probar, analizar, observar y medir** el
módulo M5 sin cambiar su lógica de negocio.

Lo que aporta:

- **Integración continua:** un pipeline con build, tests unitarios, E2E, análisis de seguridad,
  detección de secretos y build de la imagen Docker.
- **Pruebas de punta a punta:** un flujo funcional con k6 contra la app real, con MySQL real y
  módulos dependientes simulados.
- **Observabilidad:** OpenTelemetry para métricas, trazas y logs, un contrato común con G13, un
  tablero de Grafana y un workflow para enviar datos a Grafana Cloud.
- **Pruebas de carga:** un kit de k6 con perfiles de 50, 100, 500 y 1000 usuarios virtuales y los
  reportes de las corridas.
- **Documentación:** bitácora, contrato de observabilidad e informe final.

Lo que **no** hace:

- No implementa la lógica de solicitudes, ofertas, asignación ni cancelación. Eso vive en `src/`.
- No modifica `src/` para instrumentar: la telemetría se carga desde `devops/otel/telemetria.cjs`.
- Los cambios que sí tocan código de G04 (por ejemplo, las métricas de negocio o el límite de
  pedidos configurable) se hicieron por Pull Request y con acuerdo del grupo.

La misma estructura existe en el repositorio de G13 (Python/FastAPI). Muchos archivos son idénticos
en los dos repositorios; solo cambia el adaptador de cada implementación. Eso permite comparar las
dos bajo el mismo contrato y la misma carga.

---

## 2. Piezas que viven fuera de `devops/`

El aporte DevOps también incluye archivos en la raíz del repositorio:

| Archivo | Para qué |
|---|---|
| `.github/workflows/ci.yml` | Pipeline de CI: `build`, `unit-tests`, `e2e`, `sast`, `secrets` y `docker`. |
| `.github/workflows/telemetria-cloud.yml` | Workflow manual que envía telemetría a Grafana Cloud. |
| `Dockerfile` | Imagen del backend en dos etapas, con usuario `node` y `HEALTHCHECK` sobre `/health`. |
| `.dockerignore` | Excluye del contexto de build lo que no hace falta. |
| `devops/.gitattributes` | Fuerza fin de línea LF en los `.sh` para que corran también en Windows. |

---

## 3. Estructura de la carpeta

```text
devops/
├── README.md                    guía práctica: pipeline, E2E, telemetría y ejecución local
├── bitacora.md                  historial cronológico del trabajo DevOps <-> Desarrollo
├── contrato-devops-m5.md        contrato común de salud, métricas, trazas, logs y estados
├── informe-final.md             cierre de los hitos 2 y 3
├── tablero-m5.json              dashboard de Grafana con 17 paneles y selector G04/G13
├── .gitattributes               LF para los scripts de Bash
│
├── ci/                          scripts que usa el pipeline
│   ├── junit_summary.py         resumen legible de los tests en GitHub Actions
│   ├── sarif_gate.py            Quality Gate de SAST sobre los resultados de CodeQL
│   ├── m1_tokens_prueba.py      reemplazo de Keycloak: clave RSA, JWKS y tokens de prueba
│   ├── gitleaks.toml            reglas de gitleaks + falsos positivos revisados
│   ├── verificar_telemetria.py  comprueba que lleguen métricas, trazas y logs a otel-lgtm
│   └── generar_trafico.sh       repite el E2E durante N minutos para alimentar Grafana Cloud
│
├── k6/
│   ├── e2e.js                   prueba funcional de punta a punta con k6
│   ├── lib/
│   │   ├── api.js               adaptador de la API de G04
│   │   └── mocks.js             consultas administrativas a WireMock
│   └── load/                    kit de pruebas de carga
│       ├── runner.js            ejecutor del flujo de carga
│       ├── config.js            perfiles, validaciones y variables de entorno
│       ├── adapter.js           endpoints de G04 para el flujo de carga
│       ├── metrics.js           métricas propias de k6 y resumen JSON
│       ├── prepare_fixtures.py  genera clientes, conductores, tokens y mappings
│       ├── test_contract.py     verificación sintética del kit sin levantar M5
│       ├── local/               scripts para repetir las corridas
│       └── reportes/            resultados reales de los escenarios A-D
│
├── mocks/mappings/              respuestas simuladas de M1, M2, M3, M4, M6, M7 y M8
└── otel/telemetria.cjs          arranque de OpenTelemetry, se carga antes que la app
```

---

## 4. Integración continua

### 4.1 Disparadores

El workflow `.github/workflows/ci.yml` se ejecuta:

- al **abrir o actualizar un Pull Request hacia `main`**;
- en cada **push a `main`**;
- **a mano** (*Run workflow*).

Tiene `permissions: contents: read` y cancelación por concurrencia: si llega una ejecución nueva de
la misma rama, cancela la anterior.

### 4.2 Jobs

| Job | Qué verifica | Depende de |
|---|---|---|
| `build` | `npm ci`, genera el cliente de Prisma, valida la sintaxis de `src/` y que `src/main.js` cargue | — |
| `unit-tests` | Corre `node --test` con los mismos archivos que `npm test`, genera un reporte JUnit y lo resume | `build` |
| `e2e` | Levanta MySQL 8.4 real, WireMock y otel-lgtm; recorre la app con k6 y verifica la telemetría | `build` |
| `sast` | CodeQL `javascript-typescript` con reglas `security-extended` y Quality Gate | — |
| `secrets` | gitleaks sobre el árbol actual y sobre los commits nuevos | — |
| `docker` | Construye la imagen con el `Dockerfile`, sin publicarla | `build` |

Si `build` falla, se bloquean `unit-tests`, `e2e` y `docker`. `sast` y `secrets` corren en paralelo.

Los resultados quedan en la pestaña **Actions**:

- resumen de cada job en la página de la ejecución;
- artefactos: reporte JUnit, reportes de k6, SARIF de CodeQL y logs del E2E;
- alertas de CodeQL también en **Security → Code scanning**.

### 4.3 Flujo del job `e2e`

Es el job que más piezas integra:

1. Levanta un **MySQL 8.4** descartable como servicio del job.
2. Levanta un único **WireMock** con los mappings de `devops/mocks/`.
3. Ejecuta `devops/ci/m1_tokens_prueba.py`, que genera una clave RSA efímera, publica el JWKS en el
   mock y firma tokens de prueba.
4. Genera un `INTERNAL_API_TOKEN` aleatorio para la corrida.
5. Aplica el esquema con `prisma db push`.
6. Levanta **`grafana/otel-lgtm`** (Grafana + Prometheus + Tempo + Loki en un contenedor).
7. Arranca M5 con:

   ```bash
   node --require ./devops/otel/telemetria.cjs src/main.js
   ```

8. Corre `devops/k6/e2e.js` con k6.
9. Ejecuta `devops/ci/verificar_telemetria.py`, que falla si no llegaron métricas, trazas o logs.
10. Si algo falla, imprime los logs de M5, de los mocks y de otel-lgtm, y los pedidos sin mapping.
11. Si no falla, guarda los reportes como artefacto.

### 4.4 Scripts de apoyo

| Script | Qué hace |
|---|---|
| `junit_summary.py` | Lee el XML JUnit y escribe una tabla con totales y tests fallidos en el resumen del job. No decide el resultado: eso lo hace el paso que corre los tests. |
| `sarif_gate.py` | Lee el SARIF de CodeQL y falla si hay alertas con `security-severity >= 7.0` (altas y críticas). Las medias y bajas solo se informan. El umbral se cambia con `--umbral`. |
| `m1_tokens_prueba.py` | Evita depender de un Keycloak real. Genera un token de cliente, uno sin rol `CLIENTE` y uno de servicio para M3 con el permiso `m5:offers:respond`. La clave vive solo durante el job. |
| `gitleaks.toml` | Usa las reglas por defecto y excluye solo falsos positivos revisados a mano: valores de relleno, encabezados WebSocket y tokens falsos de tests. Los secretos reales **no** se excluyen. |
| `verificar_telemetria.py` | Consulta Prometheus, Tempo y Loki a través de Grafana hasta que aparezcan las señales o se agoten los 90 s. Falla si falta alguna. |
| `generar_trafico.sh` | Repite el E2E durante N minutos y limpia el registro de WireMock entre vueltas. Se usa para el tablero de Grafana Cloud. |

---

## 5. Prueba E2E con k6

El archivo `devops/k6/e2e.js` **no es una prueba de carga**: corre con **1 usuario virtual y 1
iteración**. Su objetivo es comprobar un flujo completo contra la app real.

Los umbrales son estrictos:

- `checks: rate==1.0`: todas las verificaciones tienen que pasar;
- `http_req_failed: rate==0`: ninguna respuesta puede ser inesperada.

El adaptador usa `http.expectedStatuses(...)` para que los códigos esperados (por ejemplo, un 409
buscado) no cuenten como error.

### 5.1 Los cinco grupos del flujo

1. **Solicitud inmediata (RF-5.1):**
   - sin token → 401;
   - token sin rol `CLIENTE` → 403;
   - sin `Idempotency-Key` → 400;
   - con token → 201, cliente tomado del token y tarifa de M7;
   - la misma clave devuelve la misma solicitud (200) y con otros datos da 409;
   - M2 se consulta una sola vez.
2. **Despacho (RF-5.3/5.4):**
   - una oferta por cada candidato de M4;
   - cada conductor reservado en M4 antes de ofertarle;
   - las ofertas enviadas a M3 en lotes;
   - la solicitud en estado `buscando`.
3. **Asignación única (RF-5.5/5.6, RNF-08):**
   - dos conductores aceptan **a la vez**;
   - uno recibe 200 con el id del viaje y el otro 409;
   - la solicitud queda asignada al ganador;
   - la otra oferta queda cancelada;
   - M6 crea **un solo** viaje;
   - M8 recibe el evento `VIAJE_ASIGNADO`;
   - M4 libera a los conductores reservados.
4. **Sin disponibilidad:**
   - si M4 no devuelve candidatos, la solicitud termina en `sin_disponibilidad`.
5. **Cancelación previa (RF-5.7):**
   - sin rol `CLIENTE` → 403;
   - titular → 200;
   - repetir → 200 idempotente;
   - las ofertas en curso quedan canceladas.

### 5.2 Librerías de apoyo

- `k6/lib/api.js`: traduce cada paso a las rutas y cuerpos reales de G04, agrega los headers de
  autenticación e idempotencia y normaliza los estados a minúscula.
- `k6/lib/mocks.js`: usa la API administrativa de WireMock (`/__admin/requests/count` y
  `/__admin/requests/find`) para verificar efectos que la API de M5 no expone, por ejemplo si M5
  llamó a M4 o a M8.

> **Hallazgo histórico:** este E2E detectó que `iniciarDespacho` no pasaba la solicitud de
> `pendiente` a `buscando`, así que ninguna aceptación podía asignar. Los tests unitarios no lo
> detectaban porque sus datos de prueba arrancaban en `buscando`. G04 lo corrigió en el commit
> `050ebda`.

---

## 6. Mocks de los módulos dependientes

`devops/mocks/mappings/` contiene **13 archivos JSON de WireMock**. Un solo WireMock atiende a todos
los módulos, cada uno en sus rutas.

| Módulo | Ruta simulada | Respuesta |
|---|---|---|
| M1 (Keycloak) | `POST /realms/{realm}/protocol/openid-connect/token` | Token de servicio de M5 |
| M1 (Keycloak) | `GET /realms/{realm}/protocol/openid-connect/certs` | Clave pública (la genera `m1_tokens_prueba.py` en cada corrida) |
| M2 | `GET /api/v1/clientes/{id}/estado-cuenta` | `ACTIVO` |
| M3 | `POST /api/v1/solicitudes/ofertas/lotes` | Lote de ofertas recibido |
| M3 | `GET /api/v1/conductores/{id}/estado` | Conductor con su vehículo activo |
| M4 | `GET /api/v1/rutas/estimacion` | 6,2 km y 14 min |
| M4 | `GET /api/v1/conductores/cercanos` | `AUTO`: 2 candidatos · `MOTO`: lista vacía · `origen_latitud=-27.0`: 503 |
| M4 | `POST /reserva` | Reserva aceptada (`{ conductor_id }`) |
| M4 | `POST /api/v1/liberacion` | Liberación aceptada (`{ conductor_id, solicitud_id }`) |
| M6 | `POST /trips` y `/api/v1/trips` | Viaje creado (id derivado del `requestId`, idempotente) |
| M7 | `POST /api/v1/tarifas/estimaciones` | Total 4400 ARS |
| M8 | `POST /api/v1/eventos` | 202 |

Las respuestas siguen los contratos oficiales donde existen. Las de M3 y parte de M4 siguen
contratos acordados en el consorcio, que no están en el repositorio de la cátedra.

Los tokens los firma `m1_tokens_prueba.py` con una clave RSA generada en cada corrida. Tampoco hay
secretos fijos en el repositorio: el `INTERNAL_API_TOKEN` se genera al vuelo.

---

## 7. Observabilidad

### 7.1 Arranque de OpenTelemetry

`devops/otel/telemetria.cjs` se carga **antes que la app**:

```bash
node --require ./devops/otel/telemetria.cjs src/main.js
```

Configura el SDK de Node y activa autoinstrumentación para:

- HTTP/Express (requests entrantes);
- `fetch`/undici (llamadas a otros módulos);
- Prisma (consultas y transacciones);
- pino (logs con `trace_id` y `span_id`);
- amqplib;
- CPU y memoria del proceso (`HostMetrics`).

Se desactivan instrumentaciones que generan ruido (`fs`, `dns`, `net`, un span por middleware de
Express y los pasos internos de Prisma) para que las trazas sean legibles.

Todo se configura con variables `OTEL_*`. El destino se pasa al contenedor con
`OTEL_EXPORTER_OTLP_ENDPOINT` y, para Grafana Cloud, `OTEL_EXPORTER_OTLP_HEADERS` como secret.
`OTEL_SDK_DISABLED=true` apaga la telemetría.

### 7.2 Contrato común

`devops/contrato-devops-m5.md` fija las reglas para G04 y G13:

- identidad del servicio (`service.name`, `service.namespace`, `m5.impl`, etc.);
- variables de entorno;
- rutas de salud `/health` (liveness) y `/health/ready` (readiness);
- métricas técnicas y de negocio, con atributos de baja cardinalidad y sin datos personales;
- trazas con propagación W3C y ids permitidos solo en trazas y logs;
- campos obligatorios de los logs;
- estados normalizados (`pendiente`, `buscando`, `asignada`, `cancelada`, `sin_disponibilidad`).

### 7.3 Métricas de negocio

Las tres métricas propias del módulo son:

| Métrica | Qué mide | Dónde se registra en G04 |
|---|---|---|
| `m5.solicitud.tiempo_asignacion` | Tiempo desde la creación hasta la asignación | `src/asignacion/procesarAceptacion.js` |
| `m5.solicitudes.creadas` y `m5.solicitudes.cerradas` | Solicitudes por minuto y tasa de asignación | `src/main.js` y el flujo de cierre |
| `m5.ofertas.finalizadas` | Ofertas aceptadas, rechazadas, vencidas o canceladas | Varios puntos del flujo de ofertas |

El registro está en `src/comun/metricas.js`. DevOps guió dónde registrar cada una; el código de
negocio es del grupo.

### 7.4 Verificación automática

`devops/ci/verificar_telemetria.py` se ejecuta después del E2E y comprueba que llegaron:

- métricas HTTP de servidor;
- métricas HTTP de cliente (llamadas a otros módulos);
- CPU y memoria del proceso;
- trazas en Tempo;
- logs en Loki con `trace_id`.

### 7.5 Tablero de Grafana

`devops/tablero-m5.json` es un dashboard de **17 paneles** con un selector para ver G04, G13 o las
dos implementaciones juntas. Se agrupa en:

- **Negocio:** las tres métricas propias, solicitudes creadas/cerradas y ofertas finalizadas.
- **Técnico:** requests por segundo, latencias p50/p95/p99, errores 5xx, latencia por endpoint,
  respuestas por código, latencia y respuestas de cada módulo dependiente, CPU y memoria.
- **Diagnóstico:** trazas recientes de Tempo y logs de Loki, con `trace_id` para saltar de un log a
  su traza.

Se importa en Grafana subiendo el JSON y eligiendo las fuentes de Prometheus, Tempo y Loki. Funciona
igual en Grafana Cloud y en el `otel-lgtm` local.

### 7.6 Envío a Grafana Cloud

`.github/workflows/telemetria-cloud.yml` es manual (*Actions → Telemetría a Grafana Cloud → Run
workflow*). Levanta la app como el job `e2e` y repite el flujo E2E durante los minutos indicados
(`devops/ci/generar_trafico.sh`), mandando métricas, trazas y logs a Grafana Cloud. La credencial
vive como secret de GitHub y nunca sale de ahí.

---

## 8. Pruebas de carga

El kit `devops/k6/load/` es la evolución del E2E para el Hito 3.

### 8.1 Perfiles

| Perfil | VUs | Qué hace |
|---|---|---|
| `smoke` | 1 o 5 | Una iteración por VU. Verifica que el flujo funcione. |
| `load` | 50, 100, 500 o 1000 | Ciclo cerrado: 1 minuto de subida, 5 de carga sostenida y 1 de bajada. |
| `race` | 1 | Prueba aparte de aceptación simultánea, solo en G04. |

### 8.2 Diferencia clave con el E2E

Un `201` no alcanza. Cada flujo se cuenta como exitoso solo si:

1. se creó la solicitud;
2. se encontraron ofertas reales;
3. se aceptó una oferta;
4. se verificó que la solicitud quedó **asignada al conductor correcto** y guardada en la base.

El kit genera datos aislados (1000 clientes y dos conductores por VU), cuenta los `429` aparte y
exporta un resumen JSON con métricas de negocio, percentiles y errores clasificados.

### 8.3 Archivos principales

| Archivo | Rol |
|---|---|
| `runner.js` | Ejecuta el flujo de cada VU y arma el resumen. |
| `config.js` | Valida perfiles, variables, límites y rutas. |
| `adapter.js` | Traduce el flujo a los endpoints de G04. |
| `metrics.js` | Define métricas propias de k6 y el resumen JSON. |
| `prepare_fixtures.py` | Genera clientes, conductores, tokens y mappings de WireMock. |
| `test_contract.py` | Verifica el kit contra un servidor falso, sin levantar M5. |
| `local/` | Scripts para reproducir las corridas en una máquina local. |
| `reportes/` | Resultados reales de los escenarios A-D. |

### 8.4 Resultados de G04 (29/11/2026)

Corridas locales con la app en Docker, MySQL 8.4, WireMock y otel-lgtm en la misma máquina:

| Escenario | Asignaciones verificadas | RPS | Errores HTTP | HTTP p95 |
|---|---:|---:|---:|---:|
| A · 50 VU | 2.265 de 2.265 (100 %) | 31,3 | 0 % | 2.357 ms |
| B · 100 VU | 2.403 de 2.403 (100 %) | 38,2 | 0 % | 5.787 ms |
| C · 500 VU | 67 de 33.355 (0,2 %) | 84,5 | 91,9 % | 6.392 ms |
| D · 1000 VU | 0 de 37.506 (0 %) | 87,3 | 98,5 % | 10.001 ms |

Con 50 y 100 VU todos los flujos terminan bien, pero el rendimiento se estanca en unos 5,7 flujos
por segundo. Con 500 VU la app colapsa. El cuello de botella identificado es el **proceso único de
Node saturado** y el **pool de 5 conexiones a MySQL**. El análisis completo está en
`devops/k6/load/reportes/README.md` y en `devops/informe-final.md`.

---

## 9. Documentación de la carpeta

| Archivo | Qué contiene |
|---|---|
| `README.md` | Guía práctica: pipeline, E2E, telemetría, mocks y ejecución local. |
| `bitacora.md` | Historial cronológico con fechas, responsables, objetivos, decisiones, PRs, evidencias y bloqueos. |
| `contrato-devops-m5.md` | Contrato común de observabilidad para G04 y G13. |
| `informe-final.md` | Cierre de los hitos 2 y 3: entrega técnica, métricas, diagnósticos, carga, recomendaciones y estado de G13. |

La bitácora y el informe son la fuente para entender **por qué** se tomó cada decisión y qué
evidencia la respalda.

---

## 10. Cómo correr el E2E en local

Requiere Docker, Node 22 y Python 3 con `pyjwt[crypto]`. Desde la raíz del repositorio:

```bash
# 1. MySQL y mocks
docker run -d --name ci-mysql -p 13306:3306 -e MYSQL_ROOT_PASSWORD=root_ci \
  -e MYSQL_DATABASE=despacho -e MYSQL_USER=m5_user -e MYSQL_PASSWORD=m5_ci mysql:8.4
docker run -d --name mocks -p 8089:8080 \
  -v "$PWD/devops/mocks:/home/wiremock:ro" wiremock/wiremock:3.13.2

# 2. Variables de M5 (los módulos dependientes apuntan a los mocks)
export PORT=3001 DB_HOST=127.0.0.1 DB_PORT=13306 DB_USER=m5_user DB_PASSWORD=m5_ci DB_NAME=despacho \
       KEYCLOAK_URL=http://127.0.0.1:8089 KEYCLOAK_REALM=ds-2026-realm JWT_AUDIENCE=m5-g04 \
       KEYCLOAK_ISSUER=http://127.0.0.1:8089/realms/ds-2026-realm KEYCLOAK_AUDIENCE=m5-g04 \
       M5_SERVICE_CLIENT_ID=m5-g04 M5_SERVICE_CLIENT_SECRET=descartable-ci \
       M2_URL=http://127.0.0.1:8089 M2_TOKEN=token-de-servicio-ci \
       M3_URL=http://127.0.0.1:8089 M3_TOKEN=token-de-servicio-ci \
       M4_URL=http://127.0.0.1:8089 M4_TOKEN=token-de-servicio-ci \
       M6_URL=http://127.0.0.1:8089 M6_TOKEN=token-de-servicio-ci \
       M7_URL=http://127.0.0.1:8089 M8_URL=http://127.0.0.1:8089 M9_URL=http://127.0.0.1:8089 \
       INTERNAL_API_TOKEN="$(openssl rand -hex 32)"

# 3. Esquema, tokens y app
npm ci && npm run db:generate && npm run db:push
python devops/ci/m1_tokens_prueba.py --mock http://127.0.0.1:8089 > /tmp/m5-tokens.env
node src/main.js &

# 4. E2E
docker run --rm --add-host=host.docker.internal:host-gateway --env-file /tmp/m5-tokens.env \
  -v "$PWD/devops/k6:/scripts:ro" grafana/k6:2.4.0 \
  run -e BASE_URL=http://host.docker.internal:3001 \
      -e MOCKS_URL=http://host.docker.internal:8089 /scripts/e2e.js

# 5. Limpieza
docker rm -f ci-mysql mocks; rm /tmp/m5-tokens.env
```

Para ver la telemetría en local, levantar `grafana/otel-lgtm` y arrancar la app con
`node --require ./devops/otel/telemetria.cjs src/main.js`. El procedimiento completo, con las
variables de OpenTelemetry, está en `devops/README.md`.

---

## 11. Estado actual y limitaciones

Según la bitácora y el informe de cierre (30/11/2026):

- **Secretos:** el job `secrets` sigue en rojo porque `.env.example` conserva un
  `INTERNAL_API_TOKEN` real (línea 68). No alcanza con reemplazarlo: hay que **rotarlo**, porque el
  valor sigue en el historial de git (RNF-06).
- **E2E:** la bitácora de cierre registraba el E2E en rojo por un error de G04 con `requestIdM6` en
  la aceptación. El código actual ya incluye la corrección (`0463bc6`): la solicitud se crea con
  `requestIdM6 = solicitudId`, que es lo que M6 usa como `requestId`.
- **Imagen Docker:** pesa ~800 MB porque el CLI de Prisma queda instalado. Hay que achicarla antes
  de un despliegue real.
- **Grafana Cloud Free:** retención de 14 días. Las evidencias (capturas, exportaciones, reportes)
  se guardan apenas se generan.
- **Pruebas de carga:** se hicieron en local por indicación de la cátedra; la validación en la nube
  no se exigió. Todos los componentes comparten una sola máquina, lo que limita las mediciones.
- **Límite de pedidos:** G04 limita a 120 pedidos por minuto por IP. Como k6 sale desde una sola IP,
  en las pruebas de carga se sube con `RATE_LIMIT_MAX` y se registra el valor usado. No se cambia en
  otros entornos.

---

## 12. Referencias rápidas

| Necesito… | Archivo |
|---|---|
| Entender el pipeline completo | `.github/workflows/ci.yml` y `devops/README.md` |
| Ver qué verifica el E2E | `devops/k6/e2e.js` |
| Agregar o cambiar un mock | `devops/mocks/mappings/` |
| Ver las reglas de observabilidad | `devops/contrato-devops-m5.md` |
| Ver la historia y las decisiones | `devops/bitacora.md` |
| Ver resultados y conclusiones | `devops/informe-final.md` |
| Repetir las pruebas de carga | `devops/k6/load/local/README.md` |
| Ver los resultados de carga | `devops/k6/load/reportes/README.md` |
| Importar el tablero | `devops/tablero-m5.json` |
