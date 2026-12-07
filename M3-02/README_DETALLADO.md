# M3 — Conductores y Vehículos

Microservicio del TPI Desarrollo de Software 2026. Administra perfiles de
conductores, vehículos, documentación, habilitación y disponibilidad. M3 es dueño
de sus datos; M1 sólo aporta identidad y acceso mediante el `sub` del JWT.

Para la **defensa final con M1 + M3 + M4 locales, sin M5/M6**, ejecutar:

```bash
bash scripts/defensa.sh iniciar
bash scripts/defensa.sh estado
```

Guía de demo, credenciales locales y recorrido de código para los diez integrantes:
[DEFENSA_TPI.md](DEFENSA_TPI.md). La primera preparación descarga y compila;
los arranques siguientes reutilizan imágenes locales. Después de cambiar código,
usar `bash scripts/defensa.sh preparar` para reconstruir M3.

Se adoptan los cambios de la propuesta común **M3 3.0.1** del PR 22 (revisión
`f8b73fb3a865c936aa32b721d54777ee0790a690`, pendiente de aprobación al revisarla).
Cambios, compatibilidad y ejemplos: [ACTUALIZACION_M3_3.0.1.md](contracts/ACTUALIZACION_M3_3.0.1.md).

## 1. Iniciar la aplicación

Para la demo con M3 y la copia local de M4 del grupo 3, consultar
[DEFENSA_TPI.md](DEFENSA_TPI.md). Al iniciar, el script descarga M4 automáticamente
si falta y crea la carpeta `M4-GRUPO-3` al lado de `APLICACION`. La primera
descarga necesita Git e Internet; Docker construye ambos módulos localmente.

Se requiere **Java 21** y PostgreSQL con `initdb`, `pg_ctl`, `psql` y `createdb`.
También se requiere Docker en ejecución: M1/Keycloak local se inicia en un
contenedor y el arranque alternativo con `docker compose` de M3 también lo usa.
Si Docker está apagado, iniciarlo una vez con:

```bash
sudo systemctl start docker
```

```bash
bash scripts/dev.sh
# En otra terminal, carga datos sintéticos persistentes:
bash scripts/seed-local.sh
```

Abrir [http://localhost:3003](http://localhost:3003). Después de iniciar sesión,
M3 lleva a un conductor a `/ui/profile` y a un operador o administrador sin rol
de conductor a `/ui/operator/drivers`. El
script inicia PostgreSQL en `.local/postgres`, puerto `55434`, y la aplicación
escucha en loopback. Si se define `SPRING_DATASOURCE_URL`, usa esa base en su
lugar. Para detener la base local:

```bash
pg_ctl -D "$PWD/.local/postgres" stop
```

La carga crea cinco perfiles, vehículos y documentos identificados como
**Ejemplo**. Es repetible: no borra ni reemplaza datos existentes. El primer
perfil corresponde al sujeto local `user-sub-123`.

Para M1/Keycloak, copiar `.env.example`, completar sólo los datos del cliente
M3 asignado por M1 y ejecutar con el perfil `production`. No guardar secretos
de clientes en el repositorio.

### Credenciales locales de prueba

El Keycloak local usado para probar M3 tiene las siguientes cuentas de
demostración. Son credenciales de desarrollo: no deben usarse fuera del entorno
local.

| Uso | Usuario | Contraseña | Rol |
| --- | --- | --- | --- |
| Consola de Keycloak | `admin` | `ds2025` | Administrador del realm |
| Perfil de conductor (con datos de ejemplo) | `m3-driver` | `m3-driver-123` | `DRIVER` |
| Conductor sin perfil | `m3-demo` | `m3-demo-local` | `DRIVER` |
| Pantallas administrativas | `m3-operator` | `m3-operator-local` | `OPERATOR` |
| Alta de perfil (sin perfil previo) | `m3-alta-prueba` | `m3-alta-prueba-local` | `DRIVER` |
| Alta de perfil (sin perfil previo) | `m3-alta-prueba-2` | `m3-alta-prueba-2-local` | `DRIVER` |

La consola se encuentra en [http://localhost:8080](http://localhost:8080).
Para iniciar M3 como conductor u operador, abrir
[http://localhost:3003](http://localhost:3003), elegir **Ingresar M3** e
ingresar con la cuenta correspondiente.

Las dos cuentas de **Alta de perfil** no tienen un registro en M3. Al iniciar
sesión con cualquiera de ellas, usar **Crear perfil** o abrir
`/ui/register` para probar el alta desde cero.

Para recorrer un perfil local sin autenticar contra M1, habilitar la simulación
sólo en desarrollo con `DEMO_ACCESS_ENABLED=true` y
`DEMO_ACCESS_SUBJECT=<identity_subject de un perfil existente>`. La pantalla
inicial muestra **Simular acceso al perfil** cuando ambas variables están
configuradas. Para recorrer las pantallas administrativas, agregar
`DEMO_ACCESS_ROLES=ROLE_DRIVER,ROLE_OPERATOR`. Con esa configuración,
`/demo/operator` abre directamente el listado administrativo de ejemplo.

## 2. Qué funciona

Las pantallas comparten navegación lateral, se adaptan a celular y consultan
PostgreSQL.

| Ruta | Función |
| --- | --- |
| `/ui/register` y `/ui/profile` | Alta y consulta del perfil de la identidad actual |
| `/ui/vehicles` | Registro y consulta de vehículos |
| `/ui/documents` | Licencias, seguros y cédulas con su revisión |
| `/ui/qualification` | Estado de habilitación y decisiones |
| `/ui/availability` | Solicitud de disponibilidad, confirmación y reintento hacia M4 |
| `/ui/customer-ratings` | Valoraciones; contexto local en defensa, M6 fuera de ese perfil |
| `/ui/operator/drivers` | Revisión administrativa de conductores y documentos |

Una aprobación exige documentación vigente y aprobada. Corregir un documento
observado o rechazado vuelve a dejar la habilitación en `PENDING`; no habilita
automáticamente. Las decisiones registran motivo, actor, fecha y versión. Los
cambios relevantes incrementan la versión del conductor y REST devuelve `ETag`.

M4 recibe disponibilidad mediante outbox transaccional, reintentos y control de
versiones. El proveedor de contexto de viaje valida que pertenece al conductor y está `COMPLETED`
antes de guardar una valoración: en el perfil `defensa` es local y no consulta M6. Los errores REST usan RFC 9457,
`application/problem+json`.

## 3. Módulos y arquitectura

La aplicación sigue arquitectura hexagonal. El dominio no depende de Spring,
HTTP ni JPA.

| Capa | Ubicación | Responsabilidad |
| --- | --- | --- |
| Web | `adapter/web` | Controladores Thymeleaf, formularios, CSRF y navegación |
| API REST | `adapter/rest` | Contratos HTTP, ETag y respuestas `ProblemDetail` |
| Aplicación | `application/usecase`, `application/port` | Casos de uso y puertos de entrada/salida |
| Dominio | `domain` | Reglas de conductor, vehículo, documento y disponibilidad |
| Persistencia | `adapter/persistence` | Adaptadores JPA, entidades y repositorios PostgreSQL |
| Integración y seguridad | `adapter/integration`, `adapter/security` | Clientes M1, M4, M6 y JWT/OIDC |
| Configuración | `config` | Cableado de dependencias |

Usamos **Java 21**, Spring Boot, Thymeleaf, Spring Security OAuth2/OIDC,
**PostgreSQL**, JPA/Hibernate y Flyway. Las migraciones viven en
`src/main/resources/db/migration`; M3 usa su propia base `m3_db` y no crea
claves foráneas hacia datos de otros módulos.

## 4. Integración con M1 / Keycloak

M3 quedó configurado para el realm compartido:

```text
Issuer:       http://localhost:8080/realms/ds-2026-realm
JWKS:         http://localhost:8080/realms/ds-2026-realm/protocol/openid-connect/certs
Authorization http://localhost:8080/realms/ds-2026-realm/protocol/openid-connect/auth
Token:        http://localhost:8080/realms/ds-2026-realm/protocol/openid-connect/token
```

El adaptador valida firma, issuer, audiencia, expiración y `sub`. Acepta roles
en `realm_access.roles` y en el claim raíz `roles`, formato del realm
compartido. La web usa Authorization Code con PKCE y callback:

```text
http://localhost:3003/login/oauth2/code/keycloak
```

M1 debe registrar un cliente web de M3 con ese redirect URI y asignar `DRIVER`
para el espacio conductor y `OPERATOR` o `ADMIN` para las rutas de operador.

### Tokens de servicio de otros módulos (M4, M5, M6)

Los módulos llaman a M3 con el token `client_credentials` de su cliente
`grupo-XX` del realm `ds-2026-realm`. **No hace falta pedir ningún scope ni
audiencia**: M3 autoriza por el rol de realm que ya trae el token (claim
`roles` o `realm_access.roles`). Los scopes `m3:drivers:read` y
`m3:eligibility:read` no existen en el realm; pedirlos hace fallar a Keycloak.

| Endpoint | Roles aceptados |
| --- | --- |
| `GET /api/v1/conductores/{id}`, `/estado`, `/ubicacion`, `/vehiculos/{id}` | `solicitud-be` (M5), `ubicacion-be` (M4), `viajes-be` (M6), `SERVICIO` |
| `POST /api/v1/solicitudes/ofertas/lotes` | `solicitud-be`, `SERVICIO` |

M3 valida firma (JWKS), `iss`, `exp` y `sub`. El `iss` del token debe coincidir
**exactamente** con alguno de los valores de `OIDC_ISSUER` (lista separada por
coma). Si Keycloak no fija `KC_HOSTNAME`, el `iss` depende de la URL con que se
pidió el token (`http://localhost:8080/...` desde el host,
`http://keycloak:8080/...` dentro de Docker); el `compose.yaml` acepta ambos por
defecto. Cuando M3 responde 401, el motivo exacto viaja en el campo `detail`
del `application/problem+json`, en el header `WWW-Authenticate` y en el log del
contenedor (por ejemplo, issuer distinto o JWKS inaccesible).

Con M1 en marcha, `/oauth2/authorization/keycloak` verifica el flujo completo.
Los perfiles `local`, `demo` y `test` usan identidad de desarrollo;
`production` y `docker` la desactivan.

## 5. API y verificación

Endpoints principales:

- `POST /api/v1/drivers/{id}/qualification`
- `POST /api/v1/drivers/{id}/vehicles/{vehicleId}/qualification`
- `POST /api/v1/drivers/{id}/customer-ratings`
- `POST /api/v1/drivers/{id}/availability/retry`

Las mutaciones de conductor requieren `If-Match`; las idempotentes,
`Idempotency-Key` de 16 a 128 caracteres. Swagger local:
`/swagger-ui/index.html`.

```bash
bash mvnw verify
# Incluye migraciones y persistencia contra PostgreSQL:
M3_PG_TEST_URL=jdbc:postgresql://127.0.0.1:55433/postgres bash mvnw verify
```

V4 sólo agrega las tablas de disponibilidad y los índices compatibles con las
tablas compartidas de V1. No usar `flyway repair` ni borrar datos para ocultar
una incompatibilidad de migraciones.

## 6. Entorno desplegado en Azure

Instancia pública desplegada en **Azure Container Apps** (gestionada con Terraform en `infra/terraform/`):

| Servicio / Endpoint | URL |
| --- | --- |
| **M3 (UI y API REST)** | https://ca-m3drivers-prod-app.mangoflower-c024b588.northcentralus.azurecontainerapps.io |
| **Health check (readiness)** | https://ca-m3drivers-prod-app.mangoflower-c024b588.northcentralus.azurecontainerapps.io/health/ready |
| **Keycloak (Consola M1)** | https://ca-m3drivers-prod-keycloak.mangoflower-c024b588.northcentralus.azurecontainerapps.io |
| **OIDC Issuer (`ds-2026-realm`)** | https://ca-m3drivers-prod-keycloak.mangoflower-c024b588.northcentralus.azurecontainerapps.io/realms/ds-2026-realm |

Para más detalles sobre el aprovisionamiento y despliegue continuo, ver `infra/terraform/README.md`.

## 7. Mapa interactivo de arquitectura

[Abrir el mapa de M3 y sus integraciones](.archify/architecture-m3-20261130-180000/m3.html)
en un navegador local. Los nodos enlazan ocho diagramas de Archify: contexto,
capas internas, funciones, persistencia, disponibilidad, ofertas, seguridad y
despliegue. Cada vista incluye referencias al código del commit documentado.

La [guía de lectura e integración](docs/arquitectura/README.md) explica los
contratos con M1, M4, M5 y M6, las rutas antiguas y cómo regenerar los diagramas.
