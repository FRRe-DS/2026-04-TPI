# Defensa TPI — M3 Conductores y Vehículos

**Contrato actualizado:** se adoptaron los cambios de la propuesta M3 **3.0.1** del [PR 22](https://github.com/FRRe-DS/2026-TPI/pull/22), commit `f8b73fb3a865c936aa32b721d54777ee0790a690`, todavía pendiente de aprobación al revisarlo. Detalle y ejemplos: [ACTUALIZACION_M3_3.0.1.md](contracts/ACTUALIZACION_M3_3.0.1.md). `OCUPADO` puede informarse por PATCH; la aceptación/rechazo de ofertas corresponde a M5 y el circuito anterior está desactivado en la demo.

La API nueva de calificación de cliente recibe UUID de viaje y cliente y guarda sin verificar M6, como indica la propuesta. El formulario de Valoraciones conserva la demostración local de viaje completado indicada más abajo. Son dos puertas al mismo almacenamiento, con validaciones de entrada distintas.

## M4 descargado localmente

Al ejecutar `bash scripts/defensa.sh iniciar` o `preparar`, si falta M4, el script descarga automáticamente el repositorio oficial del grupo 3 en `../M4-GRUPO-3`, al lado de `APLICACION`. Usa la revisión `7038a80c75afbe0a2261d4ff552b2b41b7444a74`, probada con nuestra integración. La primera descarga necesita Git e Internet. Si la carpeta ya existe, no la reemplaza ni descarga otra versión; verifica que el parche de interfaz se pueda aplicar sin pisar cambios. Docker construye M3, M4 y su interfaz.

## Qué vamos a presentar

M3 administra conductor, vehículo, documentos y habilitación. Con M4 sincronizamos disponibilidad y ubicación. M1/Keycloak mantiene el login y los roles. Todo corre en nuestra PC.

```text
NUESTRA PC / Docker
M1 Keycloak → login DRIVER / OPERATOR → M3 → PostgreSQL M3
                                       │
                                       └── HTTP PUT → M4 → Redis y PostgreSQL propios de M4
```

M4 es la única integración real de negocio de esta defensa. **M5 no se usa. M6 no se usa.** Su código anterior se conserva para no romper contratos, pero sus pantallas no aparecen en la navegación de defensa. La sincronización y los eventos M6 están desactivados. No hace falta RabbitMQ.

RF-3.7 usa un proveedor local de contexto de viaje: **no es una integración real con M6**. El resto de la funcionalidad, incluyendo validación y persistencia de la calificación, es el existente.

## Checklist

[*] Inspeccionar controllers, aplicación, dominio, persistencia, UI, seguridad, contratos, Docker y pruebas.

[*] Reutilizar funcionalidades existentes y conservar arquitectura hexagonal.

[*] Mantener M1/Keycloak y roles DRIVER / OPERATOR.

[*] Mantener RF-3.1 a RF-3.7.

[*] Comprobar integración real M3 → M4 local.

[*] Dejar M5 y M6 fuera de la demo, sin borrado agresivo.

[*] Reutilizar disponibilidad, cola de salida HTTP y simulador existentes.

[*] Validar documentos vigentes al solicitar DISPONIBLE.

[*] Mantener PostgreSQL M3 y UI Thymeleaf/CSS existente.

[*] Verificar arranque local M1 + M3 + M4 con Docker.

[*] Preparar datos de conductor, vehículo y documentos aprobados.

[*] Crear esta guía con nombres y métodos reales.

[*] Preparar recorrido para 10 integrantes.

[*] Ejecutar y registrar todas las pruebas, incluyendo PostgreSQL y las pruebas anteriores de RabbitMQ.

## Inspección antes de modificar

1. Ya existían los siete RF, formularios, consultas, revisiones, control de versión, auditoría y persistencia. Las pruebas iniciales pasaron con Java 21 en Docker. El arranque distribuido se verifica aparte.
2. Perfil: `CreateDriverProfileUseCase` y `GetDriverProfileService`. Vehículos: `DriverWorkspaceService`. Documentos: `RegisterDriverLicenseService`, `RegisterVehicleDocumentService`, `ReviewDocumentService`. Habilitación: `QualificationService`. Aptitud: `CheckDriverAptitudeService`. Disponibilidad: `RequestAvailabilityService`. Calificación: `CustomerRatingService`.
3. Pantallas: `/ui/register`, `/ui/profile`, `/ui/profile/edit`, `/ui/vehicles`, `/ui/vehicles/register`, `/ui/documents`, `/ui/drivers/{driverId}/documents`, `/ui/qualification`, `/ui/availability`, `/ui/customer-ratings`, `/ui/operator/drivers` y su detalle.
4. M4 ya tenía dos puertos, `M4AvailabilityPort` y `M4LocationPort`, implementados por `ExternalModulesClient`. Ya existía `LocationSimulationService` y sus pruebas.
5. Se reutilizan esos componentes; solamente se añade una vista independiente de ubicación, el contexto local de RF-3.7 y la preparación del entorno.
6. No se rehacen login, perfiles, vehículos, documentos, habilitación, modelo de persistencia ni migraciones.
7. Lo más difícil del código anterior son los dos circuitos de ofertas/viajes, el cliente que agrupa M4/M5/M6 y la cola de salida. Ofertas/viajes quedan fuera del recorrido. En el cliente estudiamos únicamente `send` y `sendLocation`. La cola se explica como una tabla de envíos pendientes, sin RabbitMQ.

La UI funcional usa `workspace.html`, `profile.html`, `driver-documents.html`, etc. No existen `availability.html` ni `AvailabilityWebController`: son nombres conceptuales. `ui.html` es una vista previa antigua y **no es el recorrido de la defensa**. Se conserva el estilo actual, sin agregar otro frontend.

## DEMO FINAL

### Preparación antes del día de presentación

Requisitos: Git, Docker funcionando y Docker Compose **2.24.4 o posterior** (`!override`). No instalar Java, Python, Node ni PostgreSQL en la PC. La primera preparación necesita Internet para descargar M4, imágenes y dependencias; hacerlo antes de la presentación. Conservar las imágenes y volúmenes locales. Los arranques siguientes usan la imagen `m3-defensa:local` sin reconstruirla. Si cambiamos código, ejecutar `bash scripts/defensa.sh preparar` con anticipación para reconstruir M3.

Desde la raíz del repositorio:

```bash
bash scripts/defensa.sh iniciar
bash scripts/defensa.sh estado
```

`iniciar` genera un secreto técnico local en `.env.defensa`, prepara una copia del realm en `.local/defensa/keycloak`, levanta todos los contenedores y carga `scripts/seed-local.sql`. Ambos destinos están ignorados por Git. No comparte ni modifica el realm de la cátedra. No cambia las cuentas ni el flujo de login existentes.

El backend y la interfaz de M4 se construyen con Docker desde esa copia local del repositorio del grupo 3. El script aplica a la interfaz el parche `integracion/m4-frontend.patch` que compartimos en M3. Su PostgreSQL y Redis son dependencias que el propio M4 necesita; M3 no accede a sus tablas ni a su caché.

URLs en el navegador:

| Servicio | URL |
| --- | --- |
| M3 | http://localhost:3003 |
| Keycloak | http://localhost:8080 |
| Swagger de M4 | http://localhost:8004/docs |
| Front de M4 (G03), con mapa | http://localhost:8040 — usa automáticamente la sesión de conductor abierta en M3 |
| Ubicación de M3, después del login | http://localhost:3003/ui/location |

Dentro de Docker, M3 llama a `http://m4:8000`, **no a localhost**. `M4_BASE_URL` se configura en el entorno del Compose. La URL pública del issuer es `http://localhost:8080/realms/ds-2026-realm`; el token y JWKS se consultan internamente por `http://keycloak:8080`. La diferencia permite conservar el login del navegador.

Credenciales **sólo de prueba local**, ya existentes:

| Rol | Usuario | Contraseña |
| --- | --- | --- |
| DRIVER (conductor principal, con datos) | `m3-driver` | `m3-driver-123` |
| DRIVER sin perfil | `m3-demo` | `m3-demo-local` |
| OPERATOR | `m3-operator` | `m3-operator-local` |
| DRIVER sin perfil, para alta | `m3-alta-prueba` | `m3-alta-prueba-local` |

Datos preparados:

- Conductor: `f0000000-0000-0000-0000-000000000002`, asociado al `sub` de `m3-driver`.
- Vehículo: Toyota Corolla, patente `M3D001`, AUTO, aprobado.
- Licencia, seguro y cédula: aprobados, emitidos antes de hoy y vigentes.
- Las fechas iniciales se generan con 180 días de vigencia. La carga no renueva ni pisa documentos que ya existan.
- Para RF-3.7 la pantalla ofrece tres viajes locales completados y uno sin completar, propios de cada conductor de prueba.
- Otros perfiles sintéticos permiten mostrar estados pendiente, observado y suspendido sin alterar al conductor principal.

La carga se puede repetir sin insertar duplicados. Es una preparación de datos, no una simulación de llamadas a M4. Evitar editar documentos del conductor principal antes de demostrar disponibilidad, porque una nueva revisión queda pendiente.

### Recorrido en vivo

1. Ejecutar `bash scripts/defensa.sh estado`: comprobar M1, M3, M4 y PostgreSQL.
2. Abrir M3 → **Ingresar M3** (login de M1), usuario `m3-driver`.
3. En **Mi perfil**, mostrar datos del conductor y su estado.
4. En **Vehículos**, mostrar AUTO `M3D001`; el formulario permite registrar AUTO o MOTO.
5. En **Documentación**, mostrar licencia, seguro y cédula aprobados/vigentes y sus revisiones.
6. En **Habilitación**, mostrar aptitud y las condiciones que se evalúan.
7. Abrir **Disponibilidad**, seleccionar `M3D001`, marcar solamente **Quiero conectarme** y guardar. Esperar unos segundos y actualizar sincronización: debe indicar `APPLIED`.
8. Marcar también **Quiero recibir viajes**, guardar y esperar `APPLIED`. Es el estado `connected=true, available=true`.
9. En otra terminal abrir `bash scripts/defensa.sh logs`. Mostrar `[M4] syncing availability` y resultado `APPLIED`, junto al PUT recibido por M4.
10. Abrir **Ubicación simulada**. Mostrar latitud, longitud, fecha y sincronización. Esperar dos actualizaciones: las coordenadas cambian por movimientos pequeños.
11. Abrir `LocationSimulationService.publishConnectedLocations`, `nextPosition` y `ExternalModulesClient.sendLocation`. Mostrar el PUT en logs M3/M4.
12. Desmarcar conexión y disponibilidad. M3 envía `false/false`; el simulador deja de enviar para ese conductor. La pantalla conserva la última posición con su fecha.
13. En **Valoraciones**, seleccionar el viaje de prueba sin completar: se rechaza. Seleccionar uno completado, una puntuación y comentario: se guarda. Repetir con un nuevo formulario: se rechaza el duplicado.
14. Abrir otra sesión de navegador/incógnito con `m3-operator`. En **Conductores**, elegir un perfil pendiente para mostrar revisión de documentos y decisión de habilitación con motivo. Usar un perfil distinto del principal.
15. Para alta desde cero, ingresar con `m3-alta-prueba`; crear el perfil. Esa identidad sólo puede tener un perfil.
16. Mostrar persistencia con los comandos siguientes. Cerrar con el flujo `Controller → Service → Repository / cliente HTTP`.

La asignación OCUPADO y los pedidos de M5 no se demuestran en esta presentación. El código existente puede sincronizar ese estado, pero no hace falta levantar M5/M6 para este recorrido.

### Comandos de diagnóstico

Estos comandos se ejecutan desde la raíz, después de `iniciar`:

```bash
# M1: debe responder JSON con issuer y endpoints OIDC.
curl -f http://localhost:8080/realms/ds-2026-realm/.well-known/openid-configuration
# M3 vivo y con su PostgreSQL accesible.
curl -f http://localhost:3003/health/live
curl -f http://localhost:3003/health/ready
# M4 vivo y con sus dependencias accesibles.
curl -f http://localhost:8004/health/live
curl -f http://localhost:8004/health/ready
# PostgreSQL M3.
docker exec m3_postgres pg_isready -U m3_user -d m3_db
# Persistencia de M3, sin acceder a datos de otro módulo.
docker exec m3_postgres psql -U m3_user -d m3_db -c 'SELECT id,display_name,qualification_status,version FROM drivers;'
docker exec m3_postgres psql -U m3_user -d m3_db -c 'SELECT driver_id,connected,available,status,desired_version,applied_version FROM availability_intents;'
docker exec m3_postgres psql -U m3_user -d m3_db -c 'SELECT driver_id,latitude,longitude,recorded_at FROM driver_locations;'
docker exec m3_postgres psql -U m3_user -d m3_db -c 'SELECT driver_id,trip_id,score FROM customer_ratings;'
```

Para detener conservando datos: `bash scripts/defensa.sh parar`. Para volver a levantar: `bash scripts/defensa.sh iniciar`. No usar `down -v`: elimina volúmenes. `logs` se cierra con Ctrl+C y los servicios siguen ejecutándose.

Si M4 falla, disponibilidad queda `RETRYING` y, tras los intentos limitados, `FAILED`. El botón permite reintentar. La ubicación muestra que no se pudo enviar y vuelve a intentarse en el siguiente intervalo mientras haya conexión. Cada llamada HTTP tiene timeout; no se retiene una llamada bloqueada indefinidamente.

## Interfaz de M4 para la demo

1. Abrir M3 en `http://localhost:3003` e iniciar sesión como conductor.
2. Abrir M4 en `http://localhost:8040` y recargar la página.
3. En **Conductores y Estado** aparece el nombre, disponibilidad y última ubicación de la sesión de M3. El mapa muestra ese conductor sin agregarlo manualmente.
4. El backend de M3 genera y manda la posición aproximadamente cada dos segundos. El panel de M4 consulta los datos de la sesión también cada dos segundos. La ubicación mostrada se obtiene de M3; el indicador confirma el último envío a M4.
5. Para cambiar la disponibilidad, usar el enlace **Cambiar disponibilidad en M3**. La pantalla muestra los datos de la sesión de M3.
6. En **Cercanos y Reservas** se usa al principio la ubicación de la sesión como origen y se buscan conductores automáticamente cada diez segundos. Se puede elegir otro origen en el mapa. M4 verifica la disponibilidad y consulta M3; el UUID se completa con el conductor de la sesión para las operaciones que lo necesiten.

En **Rutas y Direcciones**, al marcar origen y destino en el mapa, la interfaz calcula la ruta automáticamente: pide a OSRM los puntos del recorrido y los dibuja sobre las calles. El botón **Calcular ruta** permite volver a intentar. Esta función visual necesita Internet y envía a OSRM las coordenadas elegidas; no envía el token. M4 sigue calculando por separado la distancia y el tiempo estimados, por lo que pueden diferir de la línea dibujada. Si OSRM falla, se muestra un aviso y permanece la estimación de M4. Si se cambia un punto, la ruta se actualiza.

En **Salud y Logs**, la interfaz consulta automáticamente si el backend de M4 está activo y listo. Su panel de logs registra las operaciones hechas desde esa pantalla; los envíos que llegan desde M3 se revisan con `bash scripts/defensa.sh logs` en la carpeta `APLICACION`.

La búsqueda muestra solamente conductores conectados, disponibles y elegibles. Ya no se preparan los seis conductores ficticios que se usaron para una prueba anterior.

**Acceso automático:** el proxy local de la interfaz comprueba que exista una sesión de conductor en M3 y obtiene los tokens desde el backend, sin mostrarlos al navegador ni pedir que se copien. El token se usa para las solicitudes a M4 y se renueva automáticamente. Si la sesión vence, volver a iniciar sesión en M3 y recargar M4. Esta ayuda está habilitada sólo en el perfil local `defensa`.

La interfaz de M4 no modifica directamente la ubicación ni el estado de conductores que ya existen en M3: así no pisa los datos que M3 envía.

Comprobación local: M4 recibió la ubicación de Carlos desde M3 y la búsqueda responde con los conductores elegibles que están disponibles.

La adaptación de la interfaz se comparte desde M3 en `integracion/m4-frontend.patch`. Al ejecutar `bash scripts/defensa.sh preparar` o `iniciar`, el script la aplica a la copia local de M4 si todavía no está aplicada. Si encuentra cambios incompatibles, se detiene sin sobrescribirlos. No se publica automáticamente nada en el repositorio del grupo 3.

## RF-3.1 — Crear, consultar y actualizar perfil

| Parte | Archivo / método real |
| --- | --- |
| Qué hace | Asocia un perfil al `sub` de M1; permite consultar y modificar sus datos personales. |
| Pantalla | `workspace.html` sección register; `profile.html`; `profile-edit.html`. |
| Controller | `WorkspaceWebController.register`; `DriverProfileWebController.viewProfile`, `editProfile`, `updateProfile`. |
| Use case | `CreateDriverProfileUseCase.execute`; `GetDriverProfileService.getMyDriverProfile`; `DriverWorkspaceService.updatePersonalInfo`. |
| Regla | Una identidad no puede tener dos perfiles; autorización del dueño; datos personales válidos y control de versión. |
| Repository | `DriverRepository` / `DriverRepositoryPort` → `DriverPersistenceAdapter` → `SpringDataDriverRepository`. |
| Entidad y tabla | `DriverJpaEntity` → `drivers`. |
| Integración | M1 aporta identidad; M3 no almacena contraseñas. |

API: `POST /api/v1/drivers`, `GET /api/v1/me/driver` y `GET /api/v1/drivers/{id}`. REST devuelve ETag; las escrituras con versión evitan pisar cambios ajenos.

## RF-3.2 — Vehículos Auto y Moto

| Parte | Archivo / método real |
| --- | --- |
| Qué hace | Registra uno o más vehículos del conductor, tipo, patente, datos y servicios. |
| Pantalla | `workspace.html` sección vehicles; `hu03/seleccion.html`; `hu03/formulario.html`. |
| Controller | `VehicleRegistrationWebController.select`, `type`, `save`; `WorkspaceWebController.vehicles`. |
| Use case | `DriverWorkspaceService.registerVehicle`, `vehicles`. |
| Regla | Tipo permitido, datos y capacidad válidos, vehículo del conductor, control de versión; comienza pendiente. |
| Repository | `VehicleRepository` → `VehiclePersistenceAdapter` → `SpringDataVehicleRepository`. También se actualiza la versión del conductor. |
| Entidad y tablas | `VehicleJpaEntity` → `vehicles`, `vehicle_services`. |
| Integración | Ninguna para registrar vehículos. |

API de consulta: `GET /api/v1/drivers/{id}/vehicles`. El alta que mostramos se hace con el formulario existente.

## RF-3.3 — Licencia y documentación del vehículo

En los formularios, `DocumentInputValidator` comprueba que el número tenga entre 3 y 80 caracteres, incluya un dígito y use caracteres habituales. La entidad emisora es opcional; si se carga, debe incluir letras. La emisión no puede ser futura y el vencimiento debe ser posterior a la emisión. Los mismos controles se ejecutan en el servidor aunque se desactive JavaScript. Un documento vencido puede registrarse para revisión, pero no habilita al conductor. Estos controles comprueban formato y fechas: la autenticidad la revisa el operador.

| Parte | Licencia | Seguro / cédula |
| --- | --- | --- |
| Qué hace | Registra y renueva licencia con vencimiento y servicios autorizados. | Registra seguro o cédula del vehículo con vigencia. |
| Pantalla | `driver-documents.html`, accesible desde Documentación. | `workspace.html`, sección documents. |
| Controller / método | `DriverLicenseWebController.page`, `submit`. | `WorkspaceWebController.document`. |
| Use case / método | `RegisterDriverLicenseService.register`, `history`. | `RegisterVehicleDocumentService.registerVehicleDocument`. |
| Regla | Periodo válido, licencia del conductor, versión, idempotencia; nueva revisión pendiente. | Vehículo propio, periodo válido; nueva revisión pendiente. |
| Repository | `DocumentRepository` y `DriverRepository`. | `DocumentRepository`, `VehicleRepository`, `DriverRepository`. |
| Persistencia | `DocumentPersistenceAdapter` → `SpringDataDocumentRepository` → `DocumentJpaEntity`. | Los mismos componentes. |
| Tablas | `documents`, `document_service_types`, `drivers`. | `documents`, `drivers`; consulta de `vehicles`. |
| Integración | Ninguna. | Ninguna. |

No se borra la historia: la revisión anterior deja de ser actual. La nueva queda pendiente de revisión, no aprobada automáticamente. Si se corrige documentación observada/rechazada, la habilitación correspondiente vuelve a pendiente.

API: `POST /api/v1/drivers/{id}/documents` para licencia; `POST /api/v1/drivers/{id}/vehicles/{vehicleId}/documents` para documentos del vehículo. La licencia usa `If-Match` e `Idempotency-Key`.

## Revisión documental y RF-3.4 — Habilitación

| Parte | Archivo / método real |
| --- | --- |
| Qué hace | El operador revisa cada documento y decide por separado la habilitación de conductor/vehículo. |
| Pantalla | `workspace.html`, sección operator-detail. |
| Controller | `WorkspaceWebController.detail`, `review`, `qualify`. |
| Use case | `ReviewDocumentService.reviewDocument`; `QualificationService.decide`. |
| Regla | Rol operador; observar/rechazar requiere motivo. Habilitar exige documentos aprobados y vigentes. Revisar un documento no habilita automáticamente al conductor. |
| Repository | `DocumentRepository`, `DriverRepository`, `VehicleRepository`, `QualificationRepository`, `AuditLogRepository`. |
| Adaptadores | `DocumentPersistenceAdapter`, `QualificationPersistenceAdapter`, `AuditLogPersistenceAdapter`. |
| Tablas | `documents`, `drivers`, `vehicles`, `qualification_decisions`, `audit_log`. |
| Integración | M1 verifica rol; la decisión se toma y guarda en M3. |

REST: `DocumentReviewController.reviewDocument` y `QualificationController` son las puertas API equivalentes. Las respuestas de error REST usan `application/problem+json`. Las decisiones conservan actor, fecha, motivo y versión. No toda transición es libre: una observación/rechazo exige corregir documentación antes de otra aprobación.

## RF-3.5 — Elegibilidad y estado operativo

| Parte | Archivo / método real |
| --- | --- |
| Qué hace | Responde si puede trabajar y explica por qué no; distingue habilitación de disponibilidad. |
| Pantalla | `qualification/aptitude.html`, `/ui/qualification`. |
| Controller | `QualificationWebController.aptitude`; API: `IntegrationController.getEligibility`. |
| Use case | `CheckDriverAptitudeService.executeForSelf`, `execute`. |
| Dominio | `EligibilityChecker.check`: conductor aprobado, vehículo aprobado, licencia/seguro/cédula aprobados y vigentes, servicios compatibles. |
| Repository | `DriverEligibilityPort` → `DriverEligibilityAdapter` → repositorios Spring Data de conductor, vehículo y documento. |
| Tablas | Lee `drivers`, `vehicles`, `documents` y servicios. |
| Integración | El cálculo es local. No consulta M4, M5 ni M6. |

API existente: `GET /api/v1/integration/drivers/{driverId}/eligibility`. Requiere autorización técnica u operador. El estado para otros servicios se consulta en `GET /api/v1/conductores/{id}/estado`, implementado por `DriverStateContractController` y `DriverOperationalStatusService`.

**M3 decide si PUEDE trabajar. M4 mantiene dónde está y su disponibilidad operativa. M4 no aprueba documentos ni suspende conductores.**

## RF-3.6 — Disponibilidad y M4

| Parte | Archivo / método real |
| --- | --- |
| Pantalla | `workspace.html`, sección availability. |
| Controller | `WorkspaceWebController.availability` (GET y POST). |
| Use case | `RequestAvailabilityService.execute` → `UpdateDriverStateService.change`. |
| Regla | Vehículo propio; no disponible sin conexión. Para DISPONIBLE se validan aprobaciones y `validateDocuments`, que reutiliza `QualificationService.requireValid`. |
| Repository | `AvailabilityIntentRepository`, `DriverRepository`, `OutboxRepository`, `IdempotencyRepository`. |
| Persistencia | `AvailabilityIntentPersistenceAdapter`; `AvailabilityDeliveryPersistenceAdapter` para la entrega. |
| Tablas | `availability_intents`, `outbox`, `drivers`, `idempotency_records`, `audit_log`; consulta documentos/vehículo. |
| Envío HTTP | `AvailabilityWorker.send` → `DeliverAvailabilityService.deliverBatch` → `ExternalModulesClient.send`. |

```text
workspace.html → WorkspaceWebController.availability
  → RequestAvailabilityService.execute → UpdateDriverStateService.change
  → valida y guarda availability_intents + outbox en PostgreSQL
  → AvailabilityWorker.send → DeliverAvailabilityService.deliverBatch
  → ExternalModulesClient.send → HTTP PUT → M4
```

La cola **ya existía** y evita perder el pedido si M4 se cae. Es una tabla PostgreSQL, no RabbitMQ. El worker lee envíos pendientes aproximadamente cada cinco segundos; si M4 confirma, la intención queda `APPLIED`. Tiene reintentos limitados y botón de reintento, sin bloquear el formulario esperando eternamente.

Contrato real G03: `PUT /api/v1/conductores/{conductor_id}/estado-operativo`. Cuerpo requerido: `connected`, `available`. También se envían `event_id` y `timestamp_evento`, **opcionales y admitidos por M4**, para deduplicar y ordenar reintentos. No se envían campos internos adicionales.

| Estado | connected | available enviado |
| --- | --- | --- |
| DISPONIBLE | true | true |
| CONECTADO / OCUPADO | true | false |
| DESCONECTADO | false | false |

El cliente obtiene un JWT técnico en `ServiceTokenProvider.token`. La copia local del realm agrega el cliente `m3-m4-demo` con rol `conductores-be`, requerido por M4. No se reutiliza la contraseña del conductor para llamadas de backend.

## Ubicación simulada y M4

| Parte | Archivo / método real |
| --- | --- |
| Pantalla | `workspace.html`, sección location; `/ui/location`. |
| Controller | `LocationWebController.location`: lee conductor, intención y última posición. |
| Generación | `LocationSimulationWorker.publish` → `LocationSimulationService.publishConnectedLocations`. |
| Movimiento | `LocationSimulationService.nextPosition`: avanza hasta el próximo punto del circuito y recién allí cambia de dirección. `GeoPosition` valida las coordenadas. |
| Repository | `DriverLocationRepository` → `DriverLocationPersistenceAdapter`; tabla `driver_locations`. |
| HTTP | `ExternalModulesClient.sendLocation`; puerto `M4LocationPort`. |

```text
Cada ~2 s, LocationSimulationWorker.publish
  → LocationSimulationService.publishConnectedLocations
  → sólo conductores conectados
  → posición inicial del circuito o nextPosition hacia el siguiente punto
  → GeoPosition valida coordenadas
  → guarda última posición en driver_locations
  → ExternalModulesClient.sendLocation → PUT → M4
  → marca confirmación para mostrar en la pantalla
```

Contrato: `PUT /api/v1/conductores/{conductor_id}/ubicacion`, cuerpo `latitud`, `longitud`, `timestamp_ubicacion` UTC. El circuito utiliza geometría de calles de Resistencia: 9 de Julio, Güemes, Almirante Brown y Pellegrini. Los puntos se guardan en el código y no requieren conexión para calcular el movimiento; datos © [colaboradores de OpenStreetMap](https://www.openstreetmap.org/copyright). Es una simulación, no GPS real. Al reiniciar M3 el recorrido simulado empieza en uno de sus puntos; después se mueve en tramos de hasta 8 metros. El mapa de M4 sí necesita internet para dibujar calles.

Parámetros existentes: `LOCATION_SIMULATOR_ENABLED=true`, `LOCATION_SIMULATOR_INTERVAL_MS=2000 (configurado en la demo)`, `LOCATION_SIMULATOR_MAX_STEP_METERS=35`. Si se modifican, pasarlos al contenedor en el bloque environment del Compose. Con el intervalo normal, M4 recibe actualizaciones antes de su TTL de ubicación de 30 segundos.

## RF-3.7 — Calificación del cliente, contexto local

| Parte | Archivo / método real |
| --- | --- |
| Qué hace | El conductor califica al cliente de un viaje completado una sola vez. |
| Pantalla | `workspace.html`, sección ratings; `/ui/customer-ratings`. |
| Controller | `WorkspaceWebController.rate`, `ratings`; API: `CustomerRatingController`. |
| Service | `CustomerRatingService.rate`, `history`. |
| Contexto de viaje | Puerto existente `TripContextPort`, reemplazado solamente en perfil defensa por `DemoTripContextAdapter.completedTrip` (`@Primary`, `@Profile("defensa")`). |
| Regla | Viaje conocido/completado, conductor correcto, cliente definido, puntuación 1–5, un rating por viaje/conductor. Misma clave y mismos datos devuelve la respuesta; otro rating del viaje se rechaza. |
| Repository | `CustomerRatingRepository` → `CustomerRatingPersistenceAdapter` → `CustomerRatingJpaEntity`. |
| Tabla | `customer_ratings`; bloqueo del conductor para impedir duplicados concurrentes. |
| Integración | Ninguna llamada a M6 en defensa. Fuera de ese perfil conserva el proveedor anterior. |

Decirlo explícitamente: **«Para la defensa RF-3.7 se demuestra con un proveedor local de contexto de viaje porque M6 no forma parte de las integraciones reales elegidas»**.

## Reparto para 10 personas

Cada persona abre los archivos indicados y sigue los métodos nombrados arriba. Las rutas se expresan desde la carpeta base Java salvo templates. Los repositorios Spring Data y entidades se pueden abrir como apoyo con el mapa de persistencia anterior.

### Persona 1 — Alta de perfil + RF-3.7

Dos recorridos cortos; no tiene que explicar la consulta/edición del perfil.

```text
adapter/web/WorkspaceWebController.java (register / rate)
  ↓ application/usecase/CreateDriverProfileUseCase.java (execute)
  ↓ application/usecase/CustomerRatingService.java (rate)
  ↓ adapter/integration/DemoTripContextAdapter.java (completedTrip)
  ↓ adapter/persistence/CustomerRatingPersistenceAdapter.java (save)
```

**Qué decir en 30–60 segundos:** «El alta toma la identidad de la sesión, evita dos perfiles para el mismo usuario y guarda el conductor. La calificación verifica el viaje mediante un puerto. Para esta defensa ese puerto tiene dos viajes locales, no llama a M6. Sólo admite el viaje completado del conductor correcto y puntuación válida. Antes de guardar controla que ese viaje no esté calificado. La calificación se guarda en PostgreSQL».

### Persona 2 — Consulta y edición del perfil

```text
adapter/web/DriverProfileWebController.java
  ↓ application/usecase/GetDriverProfileService.java
  ↓ application/usecase/DriverWorkspaceService.java
  ↓ domain/PersonalInfo.java
  ↓ adapter/persistence/DriverPersistenceAdapter.java
```

**Qué decir:** «La pantalla obtiene el perfil de la identidad autenticada. Para editar, el controller valida el formulario y llama a updatePersonalInfo. El service comprueba permisos y versión para no pisar una modificación anterior. PersonalInfo valida los datos. El adaptador convierte entre dominio y entidad JPA y actualiza drivers. Las contraseñas siguen en Keycloak».

### Persona 3 — Vehículos

```text
templates/hu03/formulario.html
  ↓ adapter/web/VehicleRegistrationWebController.java
  ↓ application/usecase/DriverWorkspaceService.java (registerVehicle)
  ↓ domain/Vehicle.java
  ↓ adapter/persistence/VehiclePersistenceAdapter.java
```

**Qué decir:** «Se elige AUTO o MOTO y se completa el formulario. El controller valida sus campos. El service comprueba el conductor, la versión, el tipo y la capacidad; crea un vehículo pendiente, no habilitado automáticamente. El repository lo guarda en vehicles y sus servicios. Se pueden registrar varios vehículos del mismo conductor».

### Persona 4 — Licencia

```text
templates/driver-documents.html
  ↓ adapter/web/DriverLicenseWebController.java (submit)
  ↓ application/usecase/RegisterDriverLicenseService.java (register)
  ↓ domain/Document.java
  ↓ adapter/persistence/DocumentPersistenceAdapter.java
```

**Qué decir:** «El formulario envía número, fechas y servicios de la licencia. Se valida la versión y la clave para evitar duplicar el mismo envío. El service conserva el historial, deja la revisión anterior como no actual y crea una nueva pendiente. El dominio exige un periodo válido. La licencia se guarda en documents y los servicios autorizados se guardan asociados».

### Persona 5 — Seguro y cédula

```text
templates/workspace.html (documents)
  ↓ adapter/web/WorkspaceWebController.java (document)
  ↓ application/usecase/RegisterVehicleDocumentService.java
  ↓ domain/Document.java
  ↓ adapter/persistence/DocumentPersistenceAdapter.java
```

**Qué decir:** «El conductor selecciona uno de sus vehículos y carga seguro o cédula con fechas. El service verifica que el vehículo le pertenezca. Una renovación es una nueva revisión pendiente; no elimina documentos anteriores ni los aprueba sola. Los documentos quedan en documents con vehicle_id. M3 es dueño de esos datos».

### Persona 6 — Revisión documental

```text
templates/workspace.html (operator-detail)
  ↓ adapter/web/WorkspaceWebController.java (review)
  ↓ application/usecase/ReviewDocumentService.java
  ↓ domain/Document.java (review)
  ↓ adapter/persistence/DocumentPersistenceAdapter.java
```

**Qué decir:** «Sólo un operador puede revisar un documento. El controller manda documento, decisión, motivo y versión al caso de uso. El dominio controla la decisión; observar o rechazar requiere motivo. Se guarda estado, revisor y fecha, se incrementa la versión y se audita. Aprobar un documento no es lo mismo que aprobar la habilitación completa».

### Persona 7 — Habilitación

```text
adapter/web/WorkspaceWebController.java (qualify)
  ↓ application/usecase/QualificationService.java (decide / requireValid)
  ↓ domain/QualificationDecision.java
  ↓ adapter/persistence/QualificationPersistenceAdapter.java
  ↓ adapter/persistence/AuditLogPersistenceAdapter.java
```

**Qué decir:** «La habilitación se decide por separado para conductor o vehículo. Se exige operador, motivo, versión y clave de idempotencia. Para aprobar conductor se exige licencia vigente y aprobada; para aprobar vehículo, seguro y cédula. Las transiciones están controladas. Se guarda la decisión con estado anterior, nuevo, actor y fecha, sin borrar la historia».

### Persona 8 — Elegibilidad

```text
adapter/web/QualificationWebController.java (aptitude)
  ↓ application/usecase/CheckDriverAptitudeService.java
  ↓ domain/eligibility/EligibilityChecker.java
  ↓ adapter/persistence/DriverEligibilityAdapter.java
```

**Qué decir:** «La aptitud contesta si puede trabajar y muestra motivos concretos. El service obtiene una foto de los datos mediante un puerto. EligibilityChecker verifica habilitación, vehículo, licencia, seguro, cédula y compatibilidad de servicios. Usa la hora actual para evaluar vencimientos. Todo se calcula con datos de M3; esto no significa que M4 ya lo tenga disponible ni ubicado».

### Persona 9 — Disponibilidad + M4

```text
adapter/web/WorkspaceWebController.java (availability)
  ↓ application/usecase/RequestAvailabilityService.java
  ↓ application/usecase/UpdateDriverStateService.java
  ↓ application/usecase/DeliverAvailabilityService.java
  ↓ adapter/integration/ExternalModulesClient.java (send)
```

**Qué decir:** «La pantalla manda intención de conexión y disponibilidad. El caso de uso verifica vehículo propio y valida habilitación y documentos. Guarda la intención y un envío pendiente en la misma transacción. Un worker lo entrega por HTTP a M4. El cliente manda connected y available con identificador y fecha del evento. Si M4 confirma queda APPLIED; si falla hay reintentos limitados. La cola es una tabla de PostgreSQL».

### Persona 10 — Ubicación simulada + M4

```text
adapter/web/LocationWebController.java (location)
  ↓ adapter/messaging/LocationSimulationWorker.java (publish)
  ↓ application/location/LocationSimulationService.java
  ↓ application/location/GeoPosition.java
  ↓ adapter/integration/ExternalModulesClient.java (sendLocation)
```

**Qué decir:** «Cada dos segundos el backend toma los conductores conectados en la demo. Para cada uno parte de una coordenada de Resistencia y después suma pequeños desplazamientos. GeoPosition valida latitud y longitud. Se guarda la última posición y el cliente hace PUT a M4 con coordenadas y fecha UTC. La pantalla sólo consulta y se recarga para mostrarlo; no calcula ubicación ni tiene un mapa. Si desconectamos al conductor, deja de enviar».

## Pruebas y límites

Las pruebas de `M4AvailabilitySyncFlowTest` usan un servidor HTTP simulado para comprobar reglas, cola, payload y reintentos. No se presentan como la integración real: esa se demuestra con el contenedor oficial M4 y los logs de ambos procesos.

`LocationSimulationServiceTest` comprueba movimiento pequeño, coordenadas válidas, envío y desconexión. `ExternalModulesClientTest` comprueba los requests HTTP. `CustomerRatingServiceTest` cubre viaje completado, dueño y duplicado; `DemoTripContextAdapterTest` cubre los datos locales.

Para ejecutar todas las pruebas sin instalar Java en la PC, con Docker funcionando:

```bash
# Crear una base exclusiva de pruebas una sola vez; no usar m3_db.
docker exec m3_postgres createdb -U m3_user m3_tests
# Broker temporal para las tres pruebas anteriores de eventos M6.
# No levanta M6 y no se agrega a la demo.
docker run -d --name m3-rabbit-tests --network m3_network rabbitmq:3.13-management-alpine
docker exec m3-rabbit-tests rabbitmq-diagnostics -q ping
docker run --rm --network m3_network \
  -e M3_PG_TEST_URL=jdbc:postgresql://postgres:5432/m3_tests \
  -e M3_RABBIT_TEST_URL=amqp://guest:guest@m3-rabbit-tests:5672 \
  -v "$PWD":/workspace -v "$HOME/.m2":/root/.m2 -w /workspace \
  eclipse-temurin:21-jdk-alpine sh ./mvnw clean verify
# Elimina sólo el broker temporal de pruebas.
docker rm -f m3-rabbit-tests
```

Si `m3_tests` ya existe, omitir `createdb`. Esperar a que `rabbitmq-diagnostics` indique `Ping succeeded` antes de ejecutar Maven; puede tardar unos segundos. El informe está en `target/surefire-reports` y la cobertura en `target/site/jacoco/index.html`. Estas pruebas incluyen recorridos anteriores M5/M6 y no requieren levantar dichos módulos. El broker temporal sirve para probar el consumidor ya existente; no es una dependencia de la presentación.

Resultado de la versión anterior, verificado el 01/12/2026 con Java 21 en Docker: **518 pruebas, 0 fallos, 0 errores, 0 omitidas**. Cobertura: **88,72 % de líneas y 72,84 % de ramas**.

Resultado después de agregar controles de documentos, verificado el 02/12/2026: **539 pruebas, 0 fallos, 0 errores y 0 omitidas**, con PostgreSQL y RabbitMQ temporales, separados de los datos de la demostración. `clean verify` terminó correctamente; cobertura: **88,79 % de líneas y 72,88 % de ramas**.

Prueba real adicional: login OIDC de DRIVER y OPERATOR; renderizado de las pantallas principales; estados `true/false` y `true/true` confirmados por M4; ubicación cambiante recibida en el contenedor M4, con TTL observado de 28 segundos; calificación local rechazada para viaje pendiente, aceptada para completado y duplicado rechazado. No se levantó M5 ni M6. La calificación creada por la prueba se retiró para dejar ese ejemplo listo para la exposición.

## Qué hay de nuevo y por qué es simple

- `LocationWebController`: una lectura para mostrar la posición; reutiliza simulador y template.
- `DemoTripContextAdapter`: dos contextos locales de viaje; se activa sólo con perfil defensa.
- `validateDocuments`: reutiliza la regla documental de habilitación antes de solicitar DISPONIBLE.
- `compose.defensa.yaml` y `scripts/defensa.sh`: arranque/provisión; no contienen lógica de negocio ni un orquestador de viajes.
- Se mantienen el cliente HTTP y los puertos existentes. No se agregan factories, estrategias, mapas, colas nuevas ni otro framework.

Contratos consultados: [M4 G03 OpenAPI](https://github.com/FRRe-DS/2026-03-TPI/blob/main/openapi.yml), [Dockerfile de M4](https://github.com/FRRe-DS/2026-03-TPI/blob/ddb6059f87e0f405c1a809b400a2b90f16071b59/Dockerfile). Contrato propio de M3: `contracts/openapi.yaml`.

## Archivos de la preparación inicial de la defensa

- `.gitignore`
- `DEFENSA_TPI.md`
- `Dockerfile`
- `README.md`
- `compose.defensa.yaml`
- `contracts/dependencies/m4-availability.openapi.yaml`
- `contracts/openapi.yaml`
- `scripts/defensa.sh`
- `src/main/java/ar/edu/utn/frre/m3/adapter/integration/DemoTripContextAdapter.java`
- `src/main/java/ar/edu/utn/frre/m3/adapter/integration/ExternalModulesClient.java`
- `src/main/java/ar/edu/utn/frre/m3/adapter/security/SecurityConfig.java`
- `src/main/java/ar/edu/utn/frre/m3/adapter/web/LocationWebController.java`
- `src/main/java/ar/edu/utn/frre/m3/adapter/web/UiNavigationModelAdvice.java`
- `src/main/java/ar/edu/utn/frre/m3/application/location/LocationSimulationService.java`
- `src/main/java/ar/edu/utn/frre/m3/application/usecase/CustomerRatingService.java`
- `src/main/java/ar/edu/utn/frre/m3/application/usecase/DeliverAvailabilityService.java`
- `src/main/java/ar/edu/utn/frre/m3/application/usecase/DispatchQualification.java`
- `src/main/java/ar/edu/utn/frre/m3/application/usecase/RequestAvailabilityService.java`
- `src/main/java/ar/edu/utn/frre/m3/application/usecase/UpdateDriverStateService.java`
- `src/main/java/ar/edu/utn/frre/m3/config/LocationSimulationConfig.java`
- `src/main/resources/application-defensa.yml`
- `src/main/resources/templates/workspace.html`
- `src/test/java/ar/edu/utn/frre/m3/adapter/integration/DemoTripContextAdapterTest.java`
- `src/test/java/ar/edu/utn/frre/m3/adapter/integration/M4AvailabilitySyncFlowTest.java`
- `src/test/java/ar/edu/utn/frre/m3/adapter/rest/contract/DriverDirectoryContractTest.java`
- `src/test/java/ar/edu/utn/frre/m3/adapter/rest/contract/PatchEstadoContractTest.java`
- `src/test/java/ar/edu/utn/frre/m3/adapter/rest/contract/SolicitudesContractTest.java`
- `src/test/java/ar/edu/utn/frre/m3/adapter/web/WorkspaceOffersWebTest.java`
- `src/test/java/ar/edu/utn/frre/m3/support/ApprovedDocuments.java`

Las modificaciones de pruebas de ofertas sólo completan sus datos documentales para conservar las comprobaciones anteriores; no agregan integración M5 a la demo.
