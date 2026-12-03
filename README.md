# M5 – Solicitudes y despacho

[![CI](https://github.com/FRRe-DS/2026-04-TPI/actions/workflows/ci.yml/badge.svg)](https://github.com/FRRe-DS/2026-04-TPI/actions/workflows/ci.yml)

Módulo **M5 – Solicitud y Despacho** (Grupo 4) de la plataforma distribuida de
movilidad urbana del TPI 2026. El módulo recibe solicitudes inmediatas o
activadas por una reserva, busca conductores compatibles, envía ofertas con
vencimiento, garantiza una única asignación y registra la trazabilidad del
despacho.

El repositorio incluye el backend de dominio, el frontend con su BFF, el
esquema Prisma, mocks de los módulos externos, pruebas automatizadas y las
herramientas de DevOps (CI, observabilidad y pruebas de carga).

## ¿Qué hace el módulo?

| Requerimiento | Implementación principal |
|---|---|
| **RF-5.1** Solicitud inmediata | `POST /api/v1/solicitudes` con estimación previa vía M4 y M7. |
| **RF-5.2** Solicitud desde reserva | `POST /api/v1/solicitudes/desde-reserva` para M9, con idempotencia por `reserva_id`. |
| **RF-5.3** Búsqueda de candidatos | `src/busqueda/` consulta M4, filtra habilitación en M3 y ordena candidatos. |
| **RF-5.4** Oferta con vencimiento | `src/ofertas/` envía lotes a M3, con TTL, tandas y reintentos. |
| **RF-5.5** Aceptar o rechazar | `POST /api/v1/ofertas/:ofertaId/responder` en `src/respuesta/`. |
| **RF-5.6** Asignación única | `src/asignacion/procesarAceptacion.js` con actualización condicional en transacción. |
| **RF-5.7** Cancelación previa | `POST /api/v1/solicitudes/:id/cancelar` y `src/asignacion/procesarCancelacion.js`. |
| **RF-5.8** Sin disponibilidad | `src/asignacion/busquedaAgotada.js` y el job de vencimientos. |
| **RF-5.9** Trazabilidad | Eventos de despacho, `GET /api/v1/solicitudes/:id/historial` y ofertas consultables. |

Además de lo funcional, el código cubre los RNF transversales del trabajo:
contratos OpenAPI, idempotencia, concurrencia, caché/bloqueo con Redis,
mensajería con RabbitMQ y outbox, health checks, logs estructurados y
telemetría con OpenTelemetry.

## Arquitectura

```mermaid
flowchart LR
  U[Cliente / Operador] --> FE[Frontend + BFF :3005]
  FE -->|x-m5-internal-token| API[API M5 :3001]
  API --> DB[(MySQL)]
  API --> REDIS[(Redis)]
  API -->|HTTP| M2[M2 Clientes]
  API -->|HTTP| M3[M3 Conductores]
  API -->|HTTP| M4[M4 Ubicación]
  API -->|HTTP| M6[M6 Viajes]
  API -->|HTTP| M7[M7 Tarifas]
  API -->|HTTP| M9[M9 Reservas]
  M3 -->|respuesta de oferta| API
  M9 -->|activación de reserva| API
  M6 -->|RabbitMQ cancelaciones| API
  API -->|outbox + job| M8[M8 Notificaciones]
```

- El **frontend no es un servidor de desarrollo**: `front/servidor.js` sirve los
  archivos estáticos, valida los JWT contra Keycloak y actúa como BFF. Reenvía
  las operaciones al backend con el secreto interno `x-m5-internal-token`.
- El **backend** (`src/main.js`) concentra las rutas HTTP, la persistencia
  Prisma, el despacho por tandas y los jobs internos.
- La comunicación con otros módulos es **HTTP**; las cancelaciones de M6 llegan
  por **RabbitMQ** y los avisos a M8 se encolan en un **outbox** con reintentos.
- **MySQL** es la fuente de verdad de solicitudes, ofertas, búsquedas,
  candidatos y eventos. **Redis** se usa para caché de ofertas y bloqueo de
  despacho; si no está configurado, hay un respaldo en memoria para desarrollo.

## Estructura del repositorio

| Carpeta / archivo | Contenido y responsabilidad |
|---|---|
| `front/` | Interfaz web y BFF HTTP. `servidor.js` sirve las páginas, valida login/roles con Keycloak y reenvía operaciones al backend. |
| `front/js/` | Lógica del navegador: `auth.js` inicializa Keycloak; los demás archivos manejan solicitudes, viaje activo y administración. |
| `front/css/` | Estilos de cada pantalla del frontend. |
| `bd/` | Configuración de MySQL y esquema Prisma compartido por el backend. `index.js` es la API de persistencia legacy para desarrollo. |
| `bd/prisma/` | Esquema Prisma de solicitudes, ofertas, búsquedas, candidatos y eventos. |
| `src/` | Lógica de dominio y componentes del backend de solicitudes/despacho. |
| `src/asignacion/` | Aceptación, asignación única, cancelaciones, búsqueda agotada, liberación y notificaciones. |
| `src/busqueda/` | Búsqueda, filtrado y ordenamiento de candidatos. |
| `src/clientes/` | Clientes HTTP hacia otros módulos, incluido el cliente histórico de M3/M4. |
| `src/comun/` | Configuración, autenticación, roles, estados, validación, errores, logging, métricas, Redis, salud y cliente HTTP. |
| `src/integraciones/` | Consumidor de cancelaciones de M6, outbox de M8/M9 y job de viajes pendientes. |
| `src/ofertas/` | Inicio del despacho, envío de ofertas y job de tandas. |
| `src/respuesta/` | Recepción de respuestas de conductores, vencimientos y consultas de ofertas/historial. |
| `tests/` | Pruebas unitarias y de integración de asignación, búsqueda, seguridad, cliente HTTP, respuestas y API. |
| `docs/` | Contratos OpenAPI, acuerdos internos, mensajería, Keycloak, mocks, DevOps y auditorías. |
| `devops/` | Pipeline de CI, E2E y carga con k6, mocks WireMock, telemetría OpenTelemetry y tablero de Grafana. |
| `.github/workflows/` | Workflows de CI (`ci.yml`) y envío manual de telemetría a Grafana Cloud (`telemetria-cloud.yml`). |
| `Dockerfile` | Imagen del backend en dos etapas, con usuario sin privilegios y `HEALTHCHECK`. |
| `Dockerfile.db-init` | Imagen auxiliar de una sola ejecución que aplica `prisma db push`. |
| `compose.yaml` | Compose integral: MySQL, inicialización del esquema, backend y frontend. |
| `levantar-mocks.js` | Mocks HTTP de M2–M9 y servidor de control de escenarios. |
| `iniciar-servidor.js` | Bootstrap local idempotente: dependencias, `.env`, MySQL, Keycloak, Prisma y arranque. |

## Requisitos

- **Node.js 20.6 o superior** (el frontend usa `--env-file`). La imagen y el CI
  usan Node 22.
- **npm** (en PowerShell puede ser necesario usar `npm.cmd`).
- **Docker Desktop** para MySQL, RabbitMQ, Redis y Keycloak.
- Puertos libres: `3001`, `3005`, `3306`, `5672`, `6379`, `8081`, `8082`,
  `3003`, `3004`, `3006`, `3007`, `8088`, `8089` y `3999`.
- Para los flujos autenticados, una instancia real de **Keycloak** con el realm
  y los clientes configurados (ver `docs/keycloak.md`).

## Configuración

Hay tres archivos de entorno. Los `.env` reales están ignorados por Git; se
crean a partir de los `.example`.

| Archivo | Quién lo lee | Para qué |
|---|---|---|
| `.env` (raíz) | Backend y Prisma | **Principal.** MySQL, Redis, Keycloak, JWT, URLs de M2–M9, tokens y parámetros de despacho. |
| `front/.env` | BFF (`--env-file`) | Puerto del front, `API_URL`, Keycloak y `INTERNAL_API_TOKEN`. |
| `bd/.env` | Solo scripts dentro de `bd/` | Prisma desde `bd/` y la API legacy. **El backend no lo lee.** |

Variables más relevantes del `.env` raíz (el detalle completo está en
`.env.example`):

| Grupo | Variables |
|---|---|
| General | `PORT`, `INTERNAL_API_TOKEN`, `LOG_LEVEL`, `RATE_LIMIT_MAX`, `RATE_LIMIT_VENTANA_MS` |
| Base de datos | `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`, `DB_CONNECTION_LIMIT` |
| Redis | `REDIS_URL` |
| Keycloak / JWT | `KEYCLOAK_URL`, `KEYCLOAK_REALM`, `JWT_AUDIENCE`, `JWT_CLAIM_IDENTIDAD`, `JWT_CLAIM_ROLES`, `JWT_CLAIM_CONDUCTOR`, `JWT_CLAIM_SCOPES` |
| M2 | `M2_URL`, `M2_TOKEN`, `M2_MODO_TOKENS`, `M2_CLAVE_TOKENS`, `M2_EMISOR_TOKENS`, `M2_AUDIENCIA_TOKENS` |
| M3 | `M3_URL`, `M3_TOKEN`, `M3_RUTA_ENVIAR_OFERTAS`, `M3_RUTA_ESTADO_CONDUCTOR` |
| M4 | `M4_URL`, `M4_TOKEN`, `M4_RUTA_BUSCAR`, `M4_RUTA_ESTIMACION`, `M4_RUTA_RESERVAR`, `M4_RUTA_LIBERAR` |
| M6 | `M6_URL`, `M6_TOKEN`, `M6_RUTA_CREAR_VIAJE`, `M6_RABBITMQ_URL`, `M6_RABBITMQ_EXCHANGE`, `M6_RABBITMQ_ROUTING_KEY`, `M6_RABBITMQ_QUEUE`, `M6_RABBITMQ_DLQ` |
| M7 | `M7_URL`, `M7_TOKEN`, `M7_RUTA_ESTIMACION` |
| M8 / M9 | `M8_URL`, `M9_URL`, `M5_SERVICE_CLIENT_ID`, `M5_SERVICE_CLIENT_SECRET`, `M5_SERVICE_SUB` |
| Despacho | `TAMANO_TANDA`, `ESPERA_TANDA_MS`, `VIGENCIA_OFERTA_MS`, `PLAZO_BUSQUEDA_MS`, `REINTENTO_DESPACHO_MS` |

Reglas que deben cumplirse siempre:

- `INTERNAL_API_TOKEN` debe tener **al menos 32 caracteres** y ser **idéntico**
  en `.env` y `front/.env`. Si no coincide, el backend responde `401` al BFF.
- `KEYCLOAK_URL` debe ser la misma URL con la que se obtiene el token
  (`iss`). En local, usá `http://localhost:8081` de punta a punta.
- `JWT_AUDIENCE` debe coincidir con el `aud` del access token (`m5-g04` en la
  configuración local).
- Sin `M2_TOKEN`, el modo `M2_MODO_TOKENS=hs256` exige `M2_CLAVE_TOKENS`.

## Puesta en marcha

### Opción A — Desarrollo local con mocks y M4 real (recomendada)

`levantar-mocks.js` simula M2, M3, M6, M7, M8 y M9. Para M4 se usa el módulo
real incluido en `M4-14/` (puerto 3000), porque es el que valida ubicaciones y
reservas contra Redis. Si preferís no levantarlo, el mismo script también
expone un mock de M4 en el puerto 3004: en ese caso cambiá únicamente
`M4_URL=http://127.0.0.1:3004` en `.env`.

La guía detallada, con problemas comunes y escenarios, está en
[`LEVANTAR-MANUAL.md`](LEVANTAR-MANUAL.md).

1. Instalá las dependencias desde la raíz, `front/` y `M4-14/`:

   ```sh
   npm install
   cd front
   npm install
   cd ..
   cd M4-14
   npm install
   npm run build
   cd ..
   ```

2. Creá los tres archivos de entorno a partir de las plantillas:

   ```powershell
   Copy-Item .env.example .env
   Copy-Item front\.env.example front\.env
   Copy-Item bd\.env.example bd\.env
   ```

   Revisá que `INTERNAL_API_TOKEN` sea el mismo en `.env` y `front/.env`.

3. Levantá MySQL, RabbitMQ y Redis:

   ```sh
   docker compose -f bd/docker-compose.yml up -d
   ```

4. Levantá Keycloak en el puerto **8081**. Si el contenedor ya existe:

   ```sh
   docker start keycloak
   ```

   Si es la primera vez:

   ```sh
   docker run -d --name keycloak -p 127.0.0.1:8081:8080 -e KC_BOOTSTRAP_ADMIN_USERNAME=admin -e KC_BOOTSTRAP_ADMIN_PASSWORD=Admin123! quay.io/keycloak/keycloak:26.8.1 start-dev
   ```

5. La primera vez, ejecutá el bootstrap. Crea el realm, los roles, el cliente,
   los usuarios de prueba, sincroniza los `.env`, aplica Prisma y abre backend
   y frontend:

   ```sh
   node iniciar-servidor.js
   ```

   Es idempotente, pero **reescribe `.env` y `front/.env`**: si ya los
   configuraste a mano, hacé una copia antes. Tampoco levanta los mocks; para el
   día a día usá las cinco terminales del paso 6.

6. Arranque manual diario, desde la raíz:

   | Terminal | Comando |
   |---|---|
   | 1. Infraestructura | `docker compose -f bd/docker-compose.yml up -d` y `docker start keycloak` |
   | 2. Mocks M2, M3, M6, M7, M8 y M9 | `node levantar-mocks.js` |
   | 3. M4 real | `cd M4-14` y `npm start` |
   | 4. Backend | `npm start` |
   | 5. Frontend / BFF | `node --env-file=front/.env front/servidor.js` |

   Si usás el mock de M4 en lugar del real, no arranques la terminal 3 y poné
   `M4_URL=http://127.0.0.1:3004` en `.env`.

   > `arrancar-todo.bat` llama a `iniciar-servidor.js`, que reescribe `.env` y
   > `front/.env`. Por eso el arranque manual de arriba no lo usa.

7. Abrí `http://localhost:3005`. Usuarios locales de prueba:

   | Usuario | Contraseña | Rol |
   |---|---|---|
   | `cliente` | `cliente123` | `clientes-be` |
   | `operador` | `operador123` | `solicitud-be` |

   La consola de Keycloak queda en `http://localhost:8081`
   (`admin` / `Admin123!`).

Para trabajar contra los servicios reales de otros grupos, reemplazá las
variables `M2_URL`–`M9_URL`, los tokens y las credenciales de servicio.

### Opción B — Docker Compose integral

El Compose de la raíz levanta MySQL, aplica el esquema Prisma con `db:push` y
arranca backend y frontend en contenedores separados. Reutiliza el `Dockerfile`
del backend y usa `Dockerfile.db-init` para preparar la base.

1. Configurá `KEYCLOAK_URL`, `KEYCLOAK_REALM` y `KEYCLOAK_CLIENT_ID` con una
   instancia accesible desde el navegador y desde los contenedores.
2. Configurá `M2_URL`, `M3_URL`, `M4_URL`, `M6_URL` y `M9_URL`. Los valores de
   ejemplo permiten validar el arranque, pero las operaciones de solicitud
   necesitan que los servicios externos estén disponibles.
3. Ejecutá:

   ```sh
   docker compose up --build
   ```

La interfaz queda en `http://localhost:3005` y la API en
`http://localhost:3001`.

### Opción C — Backend integrado sin Docker para la app

Si ya tenés MySQL, Keycloak y los módulos externos disponibles:

1. `npm install`.
2. Completá `.env`: MySQL, Keycloak, módulos externos y
   `INTERNAL_API_TOKEN`.
3. Completá `front/.env` con el mismo `INTERNAL_API_TOKEN` y
   `API_URL=http://localhost:3001`.
4. Ejecutá `npm run db:generate` y `npm run db:push`.
5. Iniciá el backend con `npm start` y el frontend con
   `node --env-file=front/.env front/servidor.js`.



## Verificación rápida

```sh
curl http://localhost:3001/health
curl http://localhost:3001/health/ready
curl http://localhost:3005/api/health
```

- `/health` es liveness y responde mientras el proceso esté vivo.
- `/health/ready` comprueba MySQL y, cuando están configurados, RabbitMQ y el
  outbox de M8. Requiere que el esquema Prisma esté aplicado.
- `/api/health` del frontend confirma que el BFF puede hablar con la API.

En el navegador, `http://localhost:3005` redirige al login de Keycloak.

## API publicada

Las rutas del contrato se publican con el prefijo `/api/v1`. Los errores de las
rutas de contrato usan `application/problem+json`; se conserva `error` como
campo de compatibilidad para el BFF.

| Método | Ruta | Descripción |
|---|---|---|
| `POST` | `/api/v1/solicitudes/estimacion` | Estima distancia/duración con M4 y tarifa con M7. |
| `POST` | `/api/v1/solicitudes` | Crea una solicitud inmediata y arranca el despacho. Requiere `Idempotency-Key`. |
| `POST` | `/api/v1/solicitudes/desde-reserva` | Activa una reserva de M9; requiere JWT de servicio. |
| `GET` | `/api/v1/solicitudes` | Lista solicitudes para operadores o servicios. |
| `GET` | `/api/v1/solicitudes/:id` | Devuelve el estado actual (polling del frontend). |
| `POST` | `/api/v1/solicitudes/:id/cancelar` | Cancela una solicitud aún no asignada. |
| `POST` | `/api/v1/ofertas/:ofertaId/responder` | Recibe `aceptado` o `rechazado` de M3 o del conductor. |
| `GET` | `/api/v1/solicitudes/:solicitudId/ofertas` | Lista las ofertas de una solicitud. |
| `GET` | `/api/v1/conductores/:conductorId/ofertas` | Lista ofertas de un conductor, con filtro por estado. |
| `GET` | `/api/v1/solicitudes/:solicitudId/historial` | Historial cronológico de eventos del despacho. |
| `GET` | `/health`, `/health/ready` | Liveness y readiness. |

El BFF expone además rutas propias bajo `/api/solicitudes/*`, `/api/admin/*`,
`/api/health` y `/auth-config.json`. El contrato completo está en
[`docs/openapi-m5-actualizado-v1.5.3.yml`](docs/openapi-m5-actualizado-v1.5.3.yml).

## Flujo de despacho

1. El cliente pide una estimación; M5 consulta M4 y M7.
2. Al confirmar, M5 valida M2, persiste la solicitud en `pendiente` y responde
   `201`. El despacho continúa en segundo plano.
3. La solicitud pasa a `buscando`. M5 consulta candidatos en M4 y verifica
   habilitación/vehículo en M3.
4. Antes de ofertar, M5 reserva temporalmente a cada conductor en M4 y envía
   los lotes de ofertas a M3.
5. Las ofertas vencen; los rechazos liberan al conductor y las tandas continúan
   con el siguiente candidato.
6. Una única aceptación gana: la solicitud queda `asignada`, las ofertas
   hermanas se cancelan y M5 crea el viaje en M6.
7. Si no quedan candidatos o vence el plazo, la solicitud queda
   `sin_disponibilidad`.
8. La cancelación del cliente cierra las ofertas pendientes y libera las
   reservas en M4.
9. Los hitos relevantes se encolan para M8 y, si la solicitud vino de una
   reserva, se informa el resultado a M9.

## Scripts de npm

| Comando | Qué hace |
|---|---|
| `npm start` | Inicia el backend en `PORT` (3001 por defecto). |
| `npm run mocks` | Levanta los mocks de M2–M9 y el servidor de control. |
| `npm test` | Ejecuta las pruebas con el runner nativo de Node. |
| `npm run db:generate` | Genera el cliente Prisma con `bd/prisma7.config.ts`. |
| `npm run db:push` | Sincroniza el esquema Prisma con MySQL. |

## Pruebas

```sh
npm test
```

La suite usa `node --test` y cubre, entre otros temas:

- asignación única y concurrencia (`tests/asignacion/`);
- búsqueda y ranking (`src/busqueda/`, `tests/busqueda/`);
- autenticación, roles, validación y cliente HTTP (`tests/comun/`);
- respuestas de ofertas y consultas (`tests/respuesta/`, `tests/integracion/`);
- integraciones y outbox (`tests/integraciones/`);
- BFF (`tests/front/`) y un ejemplo de router (`tests/soporte/`).

El pipeline de CI ejecuta build, pruebas unitarias, E2E con MySQL real y
WireMock, SAST, detección de secretos y build de la imagen. El detalle está en
[`docs/devops.md`](docs/devops.md).

## Mocks locales

`node levantar-mocks.js` simula M2–M9 con las rutas del contrato y crea el
cliente de servicio en Keycloak. Puertos:

| Módulo | URL |
|---|---|
| M2 | `http://127.0.0.1:8082` |
| M3 | `http://127.0.0.1:3003` |
| M4 | `http://127.0.0.1:3004` |
| M6 | `http://127.0.0.1:3006` |
| M7 | `http://127.0.0.1:3007` |
| M8 | `http://127.0.0.1:8088` |
| M9 | `http://127.0.0.1:8089` |
| Control | `http://127.0.0.1:3999` |

Escenarios útiles (se pueden cambiar en caliente contra `/config`):

| Estado esperado | Configuración |
|---|---|
| `asignada` | `MOCK_M3_MODO=aceptar` |
| `buscando` | `MOCK_M3_MODO=silencio` o demora alta |
| `sin_disponibilidad` | `MOCK_M3_MODO=rechazar` o `MOCK_M4_SIN_CONDUCTORES=1` |
| Oferta vencida (`410`) | `MOCK_M3_MODO=vencer` |
| Conflicto de reserva | `MOCK_M4_CONFLICTO=1` |

Ejemplos de uso y la matriz completa están en [`LEVANTAR-MANUAL.md`](LEVANTAR-MANUAL.md).

## DevOps y observabilidad

- **CI:** `.github/workflows/ci.yml` con jobs de `build`, `unit-tests`, `e2e`,
  `sast`, `secrets` y `docker`.
- **E2E:** `devops/k6/e2e.js` recorre solicitud, despacho, asignación única,
  sin disponibilidad y cancelación contra la app real.
- **Carga:** `devops/k6/load/` con perfiles de 50, 100, 500 y 1000 VUs y
  reportes de las corridas.
- **Telemetría:** `devops/otel/telemetria.cjs` instrumenta HTTP, Express,
  `fetch`, Prisma, pino y `amqplib` sin modificar `src/`. Se activa con
  `node --require ./devops/otel/telemetria.cjs src/main.js`.
- **Tablero:** `devops/tablero-m5.json` para Grafana.

La guía completa, el contrato de observabilidad y los resultados están en
[`docs/devops.md`](docs/devops.md) y [`devops/README.md`](devops/README.md).

## Seguridad

- Todos los `.env` están ignorados por Git.
- `INTERNAL_API_TOKEN` protege la comunicación BFF → backend y debe tener al
  menos 32 caracteres.
- Los JWT se validan contra el JWKS de Keycloak; las rutas de servicio exigen
  rol o scope específico.
- Hay rate limit por IP (`RATE_LIMIT_MAX`, por defecto 120 por minuto),
  `helmet`, límite de tamaño de cuerpo y validación con Zod.
- Los errores internos no exponen trazas ni detalles sensibles.
- Para entornos publicados, usá HTTPS y rotá cualquier secreto que haya estado
  en el historial del repositorio.

## Documentación

| Documento | Contenido |
|---|---|
| [`docs/openapi-m5-actualizado-v1.5.3.yml`](docs/openapi-m5-actualizado-v1.5.3.yml) | 
| [`LEVANTAR-MANUAL.md`](LEVANTAR-MANUAL.md) | Guía paso a paso para levantar todo en Windows. |



