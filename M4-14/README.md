# UTN FRRE - Trabajo Práctico Integrador: Desarrollo de Software

## Módulo 4: Ubicación y Disponibilidad

*Materia:* Desarrollo de Software  
*Universidad:* Universidad Tecnológica Nacional – Facultad Regional Resistencia  
*Comisión:* Grupo 14  


# Integrantes - Grupo 14
* Tomás AHLBOM
* Ana Paula GOMEZ GOUIRIC
* Malena Jazmín GUZMAN
* Martina Montserrat MANZANARES MEDINA
* Emilia RAPISARDA MARTÍNEZ ROLÓN
* Ariana Milena RODRIGUEZ SCORDO
* Victoria MARTIN RODICH
* Maximiliano SUSTER
* Axel Josué TERUEL
* Rodrigo Mariano VALDEZ


# 1. Descripción del Módulo

El Módulo 4 (Ubicación y Disponibilidad) es responsable de gestionar y determinar en tiempo real la posición geográfica vigente del conductor, su disponibilidad operativa, la proximidad a los clientes, el cálculo de distancias de recorrido y el Tiempo Estimado de Llegada (ETA).

# Integración con otros Módulos
* M3 (Conductores y Vehículos): consulta el perfil de los conductores, validando su estado de habilitación (`Aprobado`, `Suspendido`) y cambios de disponibilidad (`Disponible`, `No Disponible`).
* M5 (Solicitud y Despacho): provee el listado de conductores disponibles/cercanos filtrados por tipo de vehículo (`AUTO`, `MOTO`) y gestiona reservas temporales de conductores durante las ofertas de viaje.
* M7 (Tarifas, Pagos y Liquidaciones) y M9 (Reservas de Viajes): provee estimaciones de distancia (`km`) y tiempo (`minutos`) requeridas para el cálculo de tarifas y la planificación de viajes diferidos.
* API de Mapas Externa: interfaz con proveedor externo (o servicio simulado) para geocodificación, trazado de rutas y cálculo de tiempos/distancias.


# 2. Requerimientos Funcionales (RF)

| ID | Requerimiento | Descripción |
| :--- | :--- | :--- |
| **RF-4.1** | Actualización de ubicación | Recibe coordenadas geográficas del conductor con marca temporal (`ISO 8601 UTC`) mientras permanezca conectado. |
| **RF-4.2** | Conductores cercanos | Consulta conductores disponibles y habilitados próximos a una ubicación de origen según el tipo de vehículo solicitado. |
| **RF-4.3** | Vencimiento de ubicación | Exclusión automática de ubicaciones antiguas mediante tiempo de vida (TTL) configurable para evitar "conductores fantasma". |
| **RF-4.4** | Cambio de disponibilidad | Refleja cambios de disponibilidad y gestiona la reserva temporal de un conductor durante un proceso de despacho o asignación. |
| **RF-4.5** | Geocodificación | Resolución de direcciones físicas a coordenadas (y viceversa) mediante un proveedor externo o simulador. |
| **RF-4.6** | ETA y distancia | Estimación de distancia (`km`) y tiempo de llegada (`minutos`) para apoyo al despacho, cálculo de tarifas y cancelaciones. |
| **RF-4.7** | Privacidad de ubicación | Limitación estricta de la conservación y exposición de coordenadas al contexto y ventana temporal del viaje. |



# 3. Requerimientos No Funcionales (RNF) y Decisiones de Arquitectura

**RNF-01 (Libertad Tecnológica):**
  * Lenguaje: TypeScript.
  * Runtime / Framework Backend: Node.js con Express.
  * Almacenamiento en memoria y geoespacial: Redis (`ioredis`).
  * El proyecto sigue un enfoque *contract-first*: la especificación OpenAPI 3.1 (`contracts/openapi.yml`), acordada en conjunto con el Grupo 3, se expone de forma interactiva mediante `swagger-ui-express` en `/docs` y se valida en cada endpoint de `src/index.ts`.


**RNF-03 (Contratos y Manejo de Errores):**
  * Estándar de errores basado en RFC 7807 (Problem Details for HTTP APIs), devolviendo un objeto JSON homogéneo con los campos `type`, `title`, `status`, `detail` e `instance`.


**RNF-05 (Propiedad de Datos y Persistencia):**
  * Almacenamiento: **solo Redis**. M4 maneja únicamente datos temporales (ubicaciones vigentes por 30 s, estado operativo actual, reservas temporales por 10 min y claves de idempotencia por 3 h), así que no necesita una base relacional ni conservar historial.
  * Los datos permanentes (habilitación y tipo de vehículo) pertenecen a M3 y se le consultan a M3; M4 no los duplica.
  * Autonomía estricta de persistencia: queda prohibida la consulta o modificación directa sobre datos pertenecientes a otros módulos.
  * *Claves, tiempos de vida y reglas de Redis: ver [`deploy/redis/README.md`](./deploy/redis/README.md)*.


**Seguridad (autenticación JWT):**
  * Todas las rutas `/api/v1` exigen `Authorization: Bearer <JWT>` emitido por M1 (`src/middleware/autenticacion.ts`). `/health/live`, `/health/ready` y `/docs` no exigen token.
  * Se configura con `JWT_SECRETO` (clave compartida, HS256) o `JWT_JWKS_URL` (claves públicas de M1, RS256/ES256); opcionalmente `JWT_EMISOR` y `JWT_AUDIENCIA` (ver `.env.example`).
  * Mientras M1 no entregue la clave, la autenticación queda **desactivada** y M4 lo avisa al arrancar.


**Calidad de código y compilación:**
  * El CI corre el lint (`npm run lint`, con [Oxlint](https://oxc.rs)), la compilación y los tests con un mínimo de 60% de cobertura en cada PR. Se usa Oxlint y no ESLint porque `typescript-eslint` todavía no es compatible con TypeScript 7, la versión del proyecto.
  * La carpeta `dist/` (el JavaScript que genera `npm run build`) **no se sube al repositorio** y está en `.gitignore`: se genera en cada compilación, dentro de la imagen de Docker y en el CI. Subirla duplicaría el código, generaría conflictos en cada PR y podría quedar desactualizada respecto de `src/`.


# 4. Contrato de API (OpenAPI Specs)

Acordado en conjunto entre Grupo 14 y Grupo 3. Especificación completa en [`contracts/openapi.yml`](./contracts/openapi.yml) y documentación interactiva en `/docs`.

## Endpoints Principales

1. `PUT /api/v1/conductores/{conductor_id}/ubicacion`
   * Propósito: registrar o actualizar la ubicación vigente del conductor enviada por M3 (RF-4.1, RF-4.3).
   * Body: `latitud` (-90..90), `longitud` (-180..180), `timestamp_ubicacion` (ISO 8601 UTC).
   * Comportamiento: aplica TTL de 30 segundos en Redis, rechaza ubicaciones atrasadas o en conflicto (`409`) y responde `201` al crear o `200` al reemplazar.


2. `PUT /api/v1/conductores/{conductor_id}/estado-operativo`
   * Propósito: actualizar el estado operativo vigente del conductor informado por M3 (RF-4.4).
   * Body: `connected` (Boolean), `available` (Boolean) y opcionales `event_id` (UUID) y `timestamp_evento` (ISO 8601 UTC).
   * Comportamiento: si `connected` es `false`, almacena `available=false`; soporta idempotencia por `event_id` (`422` si se reutiliza con otro cuerpo) y control de orden (`409`).


3. `GET /api/v1/conductores/cercanos`
   * Propósito: obtener listado de conductores disponibles, habilitados en M3 y sin reserva activa próximos a un origen (RF-4.2).
   * Query Params: `origen_latitud`, `origen_longitud`, `tipo_vehiculo` (`AUTO` / `MOTO`) y opcional `limite` (1..100, por defecto 20).
   * Comportamiento: aplica búsqueda progresiva interna (`5 -> 6.5 -> 8 -> 9.5 km`), no expone coordenadas exactas del conductor y responde con `Cache-Control: no-store`.


4. `POST /api/v1/conductores/{conductor_id}/reserva`
   * Propósito: crear o liberar de forma atómica la reserva temporal de un conductor para una solicitud de M5 (RF-4.4).
   * Headers: `Idempotency-Key` obligatorio (1..255 caracteres, ventana de 3 horas).
   * Body: `estado_temporal` (`RESERVADO` / `LIBERADO`), `solicitud_id`.
   * Comportamiento: TTL de 10 minutos para reservas activas, ciclo único por combinación `(conductor_id, solicitud_id)` y respuestas `201` al crear o `200` al liberar/reintentar.


5. `GET /api/v1/rutas/estimacion`
   * Propósito: calcular distancia estimada (`km`) y tiempo estimado (`minutos`) entre origen y destino (RF-4.6).
   * Query Params: `origen_latitud`, `origen_longitud`, `destino_latitud`, `destino_longitud` y opcional `tipo_vehiculo` (`AUTO` / `MOTO`).
   * Response: `distancia_estimada_km`, `eta_minutos`, `calculado_en`, `fuente` (`proveedor_mapa` o `estimacion_local`).


6. `POST /api/v1/geocodificaciones`
   * Propósito: resolver una dirección física en coordenadas geográficas (RF-4.5).
   * Body: `direccion` (1..300 caracteres), `pais` (ISO 3166-1 alfa-2, ej. `AR`) y opcional `localidad` (hasta 120 caracteres).


7. `GET /health/live` y `GET /health/ready`
   * Propósito: comprobación de liveness (`UP`) y readiness (`READY`, validando conexión a Redis). No exigen JWT.


## Respuestas HTTP Estándar
Todas las respuestas incluyen el header de correlación `X-Request-Id` y los errores siguen el formato RFC 7807 (`application/problem+json`):
* `200 OK` / `201 Created`: operación procesada o recurso creado exitosamente.
* `400 Bad Request`: error de validación en body, parámetros o headers obligatorios.
* `401 Unauthorized` / `403 Forbidden`: token JWT faltante, inválido o sin permisos.
* `404 Not Found`: recurso o reserva inexistente.
* `409 Conflict`: ubicación atrasada, evento fuera de orden, conductor ya reservado o solicitud ya cerrada.
* `422 Unprocessable Entity`: `Idempotency-Key` o `event_id` reutilizados con un cuerpo distinto.
* `500 Internal Server Error`: error inesperado en M4.
* `503 Service Unavailable`: instancia no lista o dependencia externa (como M3) no disponible.


## Pruebas automatizadas

El proyecto utiliza **Vitest** dividido en tres suites independientes (`vitest.config.ts`). Si ejecutás `npm test` sin configuración adicional, corren todas las pruebas unitarias y se omiten automáticamente las que requieren Redis real o clave de HeiGIT.

### 1. Suite unitaria (CI)

Valida los endpoints, reglas de negocio, autenticación JWT, observabilidad OpenTelemetry, fallbacks de mapas y cumplimiento del contrato `contracts/openapi.yml` usando mocks en memoria (sin dependencias externas):

```bash
npm run test:unit
```

### 2. Suite de integración y concurrencia contra Redis real

Ejecuta el script Lua atómico de reservas, búsquedas geoespaciales `GEOSEARCH`, vencimientos reales de TTL y carreras de concurrencia (`RNF-08`) contra un contenedor real de Redis.

> **Advertencia:** usar siempre una instancia aislada de pruebas (por ejemplo, en el puerto `6380`), ya que la suite ejecuta `FLUSHDB` antes y después de correr.

1. Levantar un contenedor temporal de Redis en Docker:

   ```bash
   docker run -d --rm --name m4-redis-test -p 127.0.0.1:6380:6379 redis:7-alpine
   ```

2. Ejecutar la suite apuntando `REDIS_TEST_URL` al contenedor:

   - **PowerShell (Windows):**

     ```powershell
     $env:REDIS_TEST_URL = "redis://127.0.0.1:6380"
     npm run test:redis
     Remove-Item Env:REDIS_TEST_URL
     ```

   - **Bash (Linux / macOS):**

     ```bash
     REDIS_TEST_URL=redis://127.0.0.1:6380 npm run test:redis
     ```

3. Detener y eliminar el contenedor temporal al finalizar:

   ```bash
   docker stop m4-redis-test
   ```

### 3. Suite externa contra OpenRouteService / Pelias (HeiGIT)

Verifica la integración HTTP real contra `api.heigit.org` para cálculo de rutas y geocodificación (se omite si `ORS_API_KEY` no está definida):

- **PowerShell (Windows):**

  ```powershell
  $env:ORS_API_KEY = "<tu_api_key_heigit>"
  npm run test:ors
  Remove-Item Env:ORS_API_KEY
  ```

- **Bash (Linux / macOS):**

  ```bash
  ORS_API_KEY=<tu_api_key_heigit> npm run test:ors
  ```

## Despliegue en AWS EC2

Cada push a `main` despliega la imagen de ese commit después de que pasen
los tests, el análisis de seguridad y la prueba de punta a punta. Los PR
ejecutan las verificaciones sin acceder a la instancia.

El job transfiere la imagen desde GHCR mediante SSH sobre un túnel de EC2
Instance Connect. Usa OIDC para abrir el túnel y una clave SSH dedicada en
GitHub Secrets. Necesita `AWS_DEPLOY_SSH_KEY` y
`AWS_DEPLOY_SSH_KNOWN_HOSTS` como secretos, y las variables
`AWS_DEPLOY_ROLE_ARN`, `AWS_DEPLOY_REGION`, `AWS_DEPLOY_EC2_ENDPOINT` y
`AWS_DEPLOY_EC2_PRIVATE_IP`.

El despliegue actualiza solo la API. Antes de cargar la imagen, elimina del
host las imágenes de commits anteriores de G14 que ningún contenedor usa,
y conserva la imagen configurada en `deploy/.env` para restaurarla si falla
`/health/ready`. Si falla la carga, el job muestra el espacio y los inodos
disponibles en el sistema de archivos de containerd.


## Observabilidad

El [stack de observabilidad de G14](deploy/observabilidad/README.md) aprovisiona Grafana, métricas, trazas y logs comparables con G03.
