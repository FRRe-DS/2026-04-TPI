# Bitácora de avances — M5 Solicitud y Despacho · Grupo 5 DevOss V2

> Bitácora única y compartida entre el equipo DevOps y los grupos de Desarrollo G04 y G13, en
> orden cronológico. El mismo texto está en `devops/bitacora.md` de los dos repos y en el informe
> del equipo.
>
> Cada entrada registra: fecha · responsable/s · módulo · objetivo · tarea ejecutada ·
> decisiones/acuerdos con Desarrollo · repositorio/issue/PR · evidencia · resultado ·
> dificultad o bloqueo · siguiente acción.

## Diagnóstico y avances

### 27/10/2026 - Visualización de repositorios y escenario

- Se analizó el escenario propuesto para el equipo de DevOps en primer lugar, para el
  entendimiento de las tareas a realizar y los lineamientos a tener en cuenta.
- Se analizó el escenario propuesto en Desarrollo de Software luego, para entender el trabajo que
  ya se encontraban realizando los dos equipos asignados.
- Primer acercamiento a cada equipo: se visualizaron los repositorios, las tecnologías que utiliza
  cada uno y los integrantes que conforman cada uno.

| Campo | Detalle |
|---|---|
| Responsable/s | Fidanza, Felipe · Jerez, Fabricio E. · Urturi, Renzo O. |
| Módulo | M5 (G04 y G13) |
| Objetivo | Entender el escenario de DevOps y de Desarrollo y conocer a los dos equipos asignados |
| Decisiones/acuerdos | Todavía ninguno: primer acercamiento a los equipos |
| Repositorio/issue/PR | Repositorios de G04 y G13 (solo lectura) |
| Evidencia | Consigna del TP Integrador y escenario de Desarrollo de Software |
| Resultado | Repositorios, tecnologías e integrantes de cada equipo identificados |
| Dificultad o bloqueo | Ninguno |
| Siguiente acción | Evaluar el estado de cada equipo antes de la reunión del 05/11 |

### 03/11/2026 - Evaluación previa a la primer reunión

- Antes de la reunión establecida por la cátedra el 05/11/2026, se analizó el estado de situación
  y de avance de cada equipo, para entender y estar a la par con sus requerimientos.
- Las dos implementaciones que tienen los grupos: G04 en Node/Express/Prisma, del consorcio A
  (grupos 1-8). G13 en Python/FastAPI/SQLAlchemy, del consorcio B (grupos 9-17).
- Nuestro alcance: enfocarnos solo en M5 (solicitud y despacho) y en los dos equipos asignados.
  Tener en cuenta lo referido al despliegue, CI/CD, observabilidad y monitoreo, y ayudarlos con el
  desarrollo cuando lo necesiten.
- Requisitos no funcionales de la cátedra que debemos tener en cuenta en base a nuestra función en
  el trabajo intercátedra: RNF-04 (imágenes versionadas), RNF-06 (secretos fuera del repo), RNF-14
  (health y logs), RNF-16 (meta de performance), RNF-17 (CI) y RNF-18 (portabilidad a cloud).

Stack tecnológico:

| Aspecto | G04 (Node/Express/Prisma) | G13 (Python/FastAPI/SQLAlchemy) |
|---|---|---|
| ¿Se puede desplegar? | No todavía, tiene tres piezas sueltas, sin punto de entrada (`src/main.js` es pseudocódigo) ni `package.json` raíz | Sí, una sola API |
| Docker | Solo MySQL, con la contraseña escrita en el compose | Dockerfile + compose |
| Esquema de DB | `prisma db push`, esquemas sin unificar | `crear_tablas.py`, sin migraciones |
| Health | `/health` y `/health/ready` | No tiene todavía |
| Logs | JSON con id de request y solicitud | Ninguno por el momento |
| Llamadas a otros módulos | Timeout, reintentos e idempotencia | Todavía no hay |
| Tests | Con fakes en memoria | Con SQLite |
| CI | Todavía no hay | Todavía no hay |

| Campo | Detalle |
|---|---|
| Responsable/s | Fidanza, Felipe · Jerez, Fabricio E. · Urturi, Renzo O. |
| Módulo | M5 (G04 y G13) |
| Objetivo | Llegar a la reunión del 05/11 con el estado de situación de cada equipo |
| Decisiones/acuerdos | Alcance del equipo: sólo M5 y los dos equipos asignados. RNF a cubrir: RNF-04, RNF-06, RNF-14, RNF-16, RNF-17 y RNF-18 |
| Repositorio/issue/PR | Repositorios de G04 y G13 (solo lectura) |
| Evidencia | Tabla de stack tecnológico de esta entrada |
| Resultado | G13 se puede desplegar pero no tiene health ni logs; G04 tiene health y logs pero todavía no se puede desplegar; ninguno tiene CI |
| Dificultad o bloqueo | G04 sin punto de entrada ni `package.json` raíz |
| Siguiente acción | Reunión con los grupos del 05/11 |

### 05/11/2026 - Reunión presencial entre equipos

- Se habló de lo entendido por nosotros, de qué tenían los equipos hasta el momento y qué faltaba.
  También se mencionó cómo implementan funcionalidades que nos interesaban para posibles métricas.
- Se habló de posibles métricas que se podían considerar, de forma muy general y sin entrar en
  detalle, la idea fue tener una base, teniendo en cuenta las implementaciones de los
  requerimientos.
- Se formó un grupo de WhatsApp para comunicación y coordinación entre grupos. Se acordó continuar
  en primer lugar definiendo las métricas a tener en cuenta, y aspectos en el flujo de trabajo
  donde debería ayudar el equipo de DevOps.

| Campo | Detalle |
|---|---|
| Responsable/s | Fidanza, Felipe · Jerez, Fabricio E. · Urturi, Renzo O. |
| Módulo | M5 (G04 y G13) |
| Objetivo | Poner en común el estado de cada equipo y empezar a coordinar el trabajo entre Desarrollo y DevOps |
| Decisiones/acuerdos | Grupo de WhatsApp como canal de coordinación entre los grupos. Primero se definen las métricas, junto con los aspectos del flujo de trabajo donde debe ayudar DevOps |
| Repositorio/issue/PR | — |
| Evidencia | Reunión presencial establecida por la cátedra |
| Resultado | Base general de métricas posibles según cómo cada grupo implementa los requerimientos |
| Dificultad o bloqueo | Ninguno |
| Siguiente acción | Relevar en detalle los repos y armar la propuesta de métricas |

### 20/11/2026 - Relevamiento verificado de los repositorios y propuesta de métricas

- Se clonaron los repositorios de G04 y G13 y el repositorio de la cátedra (`FRRe-DS/2026-TPI`) y se verificó
  cada punto del diagnóstico contra el código, separando lo verificado de lo inferido y de lo
  pendiente de confirmar.
- Se confirmó en los dos repositorios una condición de carrera en la cancelación: se lee el estado y
  después se escribe sin condición, por lo que una aceptación simultánea puede dejar una solicitud
  cancelada con conductor asignado.
- Se confirmó que los tests de concurrencia de los dos grupos no corren contra MySQL real, así que
  no prueban de verdad la asignación única (RNF-08).
- G04: dependencias usadas en el código sin declarar en ningún `package.json` y estados con nombres
  distintos según el archivo. G13: `requirements.txt` en UTF-16 y un compose que no espera a que
  MySQL esté listo.
- El contrato OpenAPI de M5 del repositorio de la cátedra está vacío; se tomaron como referencia los
  contratos de M4, M6 y M9.
- Se armó la propuesta de las tres métricas propias del módulo (tiempo hasta la asignación, tasa de
  asignación y tasa de aceptación de las ofertas) y de los indicadores técnicos, para discutirla con
  los dos grupos.

| Campo | Detalle |
|---|---|
| Responsable/s | Fidanza, Felipe · Jerez, Fabricio E. · Urturi, Renzo O. |
| Módulo | M5 (G04 y G13) |
| Objetivo | Tener un diagnóstico verificado y una propuesta de métricas para acordar con Desarrollo |
| Decisiones/acuerdos | Gestionar G04 y G13 con un mismo contrato de observabilidad y CI |
| Repositorio/issue/PR | Sin cambios en los repositorios (solo lectura) |
| Evidencia | Documento de relevamiento y documento de propuesta de métricas del equipo DevOps |
| Resultado | Hallazgos con archivo y línea, matriz de brechas y backlog por repositorio |
| Dificultad o bloqueo | Contrato de M5 vacío en el repositorio de la cátedra; G04 todavía no se podía desplegar |
| Siguiente acción | Enviar la propuesta de métricas a los grupos |

### 26/11/2026 - Actualización de los repositorios y plan del Hito 2

- G04 pasó a ser desplegable: `package.json` en la raíz, `npm start` levanta el servicio completo,
  tiene `/health` y `/health/ready` y el despacho funciona de punta a punta (M4 → tandas de ofertas
  a M3 → M6), con avisos a M8 y M9. Corrigió la condición de carrera de la cancelación y unificó los
  estados.
- G04: pasan 149 de 164 tests. Las 15 fallas parecen tests desfasados por el cambio de contrato con
  M3, M4 y M8 (a confirmar con G04). Se detectaron secretos commiteados en los `.env.example`.
- G13 sumó la búsqueda de candidatos en M4 (RF-5.3) y las ofertas con vencimiento (RF-5.4). Ya emite
  la Métrica 3 propuesta (`m5.ofertas.finalizadas`), aunque todavía sin el SDK de OpenTelemetry que
  la exporte.
- G13: el cambio del modelo de ofertas dejó roto aceptar y rechazar en `main`. Pasan 36 de 47
  tests; caen los de RF-5.5 y los de asignación única (RNF-08). Existe una branch feature/rf-5.5-aceptar-rechazar-ofertas, que aparentemente podría arreglar esto.
- Se armó el plan del Hito 2: CI en los dos repositorios con el mismo workflow, contrato mínimo con health
  y logs, OpenTelemetry con tablero preliminar, y después VM, CD y k6.

| Campo | Detalle |
|---|---|
| Responsable/s | Fidanza, Felipe · Jerez, Fabricio E. · Urturi, Renzo O. |
| Módulo | M5 (G04 y G13) |
| Objetivo | Actualizar el diagnóstico y planificar el Hito 2 |
| Decisiones/acuerdos | Propuesta de métricas enviada a los grupos; G13 ya implementó `m5.ofertas.finalizadas`. Equipo DevOps: arrancar el CI por G13, E2E con k6 y SAST con CodeQL |
| Repositorio/issue/PR | Sin cambios en los repositorios (solo lectura) |
| Evidencia | G04 `2d4634d`: 149/164 tests en verde. G13 `199b418`: 36/47 tests en verde |
| Resultado | G04 desplegable y con la cancelación corregida; G13 con RF-5.3/5.4 y el flujo de ofertas roto en `main` |
| Dificultad o bloqueo | Secretos commiteados en G04; flujo de ofertas roto en G13; permisos en G04 sin confirmar (solo lectura) |
| Siguiente acción | Pipeline de CI en G13 |

## Instrumentación y CI

### 26/11/2026 - Pipeline de CI en G13

- Se armó el workflow `.github/workflows/ci.yml` en la branch `devops/ci` del repositorio de G13. Se
  dispara al abrir o actualizar un PR hacia `main`, en cada push a `main` y a mano.
- Tiene seis jobs, con los mismos nombres que va a tener el de G04: `build`, `unit-tests`, `e2e`,
  `sast`, `secrets` y `docker`.
- `unit-tests`: corre `pytest` y publica en la ejecución un resumen con los totales y los tests que
  fallan, más el reporte JUnit como artefacto.
- `e2e`: levanta la app con MySQL 8.4 real y un mock de M4 (WireMock) armado desde el contrato
  oficial, y recorre cuatro flujos con k6: solicitud con búsqueda de candidatos, sin
  disponibilidad, M4 caído y cancelación previa.
- `sast`: CodeQL con el conjunto `security-extended` y un Quality Gate que bloquea las alertas
  altas y críticas.
- `secrets`: gitleaks sobre el árbol actual y sobre los commits nuevos del PR. Probado también sobre
  el repositorio de G04: detecta 6 secretos en el árbol actual y 7 en el historial, lo que confirma el
  hallazgo de los `.env.example`.
- `docker`: build de la imagen con el Dockerfile actual, sin publicarla.
- Se probó todo localmente antes de abrir el PR: el E2E pasó 30 de 30 verificaciones contra MySQL
  real, y con el mock de M4 apagado falló como corresponde.

| Campo | Detalle |
|---|---|
| Responsable/s | Fidanza, Felipe · Jerez, Fabricio E. · Urturi, Renzo O. |
| Módulo | M5 (G13) |
| Objetivo | Tener CI en el repositorio de G13 con build, unitarios, E2E, SAST y escaneo de secretos |
| Decisiones/acuerdos | E2E con k6, para reutilizarlo como base de las pruebas de carga. SAST con CodeQL. Quality Gate: bloquean las alertas altas y críticas. Los cambios de DevOps van en `devops/` y `.github/`, sin tocar la lógica del módulo |
| Repositorio/issue/PR | G13, branch `devops/ci`, PR #14 (https://github.com/FRRe-DS/2026-13-TPI/pull/14) |
| Evidencia | E2E local: 30/30 verificaciones en verde; con M4 apagado, k6 termina con error (exit 99). Tests unitarios: 36/47 |
| Resultado | Pipeline listo para el PR. El job `unit-tests` va a quedar en rojo por los 11 tests rotos que ya están en `main`, no por este cambio |
| Dificultad o bloqueo | El E2E todavía no puede cubrir la aceptación concurrente (RNF-08) porque esa parte está rota en `main` |
| Siguiente acción | Abrir el PR en G13, abrir un issue por los tests rotos, sumar la aceptación concurrente al E2E cuando se mergee RF-5.5 y replicar el pipeline en G04 |

### 27/11/2026 - Política de tests y actualización del CI de G13 a RF-5.1

- G13 mergeó en `main` RF-5.1 (solicitud inmediata): las rutas pasan a `/api/v1`, crear una
  solicitud exige un token de M1 (Keycloak), consulta a M2 el estado de cuenta, avisa a M8 y
  dispara sola la búsqueda en M4. También mergeó un módulo de observabilidad con las tres métricas
  propuestas por DevOps, `/health` y `/health/ready`, y corrigió el `requirements.txt`.
- Con esos cambios, en `main` pasan 38 de 62 tests. Fallan 24 por dos motivos: 11 porque el código
  de aceptar y rechazar ofertas está roto, y 13 porque los tests quedaron desactualizados frente a
  las rutas nuevas y la autenticación.
- La branch `feature/rf-5.5-aceptar-rechazar-ofertas` de G13 arregla las 11 fallas del código
  (corrida sola pasa 53 de 53 tests), pero tiene conflictos con el `main` actual en `app/main.py`,
  `app/models/solicitud.py` y `tests/test_main.py`.
- Se definió la política de tests: por ser la primera vez, DevOps arregla los tests desactualizados
  para dejar una línea base en verde, sin abrir issues. A partir de ahí, cada test que se rompa con
  una funcionalidad nueva se reporta como issue al grupo dueño.
- Las fallas del código de la app no las arregla DevOps: se le pide a G13 que mergee su branch de
  RF-5.5. Los tests desactualizados de `test_main.py` y `test_rf_5_2_reserva.py` se arreglan después
  de ese merge, porque esa branch reescribe los mismos archivos.
- Se arreglaron los 5 tests desactualizados de `test_rf_5_3.py` (búsqueda de candidatos): se
  actualizaron las rutas a `/api/v1` y la solicitud de prueba se crea directo en la base, sin pasar
  por RF-5.1. Pasan los 13 tests de búsqueda.
- Se actualizó el E2E: mocks de M1, M2, M4 y M8 según los contratos oficiales, y tokens de prueba
  firmados con una clave que se genera en cada corrida y se descarta al terminar. Ahora recorre cinco
  flujos con 45 verificaciones: solicitud inmediata (autenticación, idempotencia y llamadas a M2, M8
  y M4), solicitud desde reserva con búsqueda de candidatos, sin disponibilidad, M4 caído y
  cancelación previa.

| Campo | Detalle |
|---|---|
| Responsable/s | Fidanza, Felipe · Jerez, Fabricio E. · Urturi, Renzo O. |
| Módulo | M5 (G13) |
| Objetivo | Adaptar el CI a los cambios de G13 y definir cómo se tratan los tests rotos |
| Decisiones/acuerdos | Política de tests: la primera vez DevOps arregla los tests desactualizados y deja la línea base en verde; desde ahí, cada regresión es un issue para el grupo. G13 mergea su branch de RF-5.5 para arreglar el código de ofertas |
| Repositorio/issue/PR | G13, PR #14 (https://github.com/FRRe-DS/2026-13-TPI/pull/14), branch `devops/ci`, commit `7afbcd4` |
| Evidencia | Primera ejecución del CI (https://github.com/FRRe-DS/2026-13-TPI/actions/runs/46090534488): `build`, `e2e`, `sast`, `secrets` y `docker` en verde; CodeQL sin alertas nuevas; `unit-tests` en rojo con 19 fallas ya existentes en `main` (43/62 pasan; antes del arreglo, 38/62). `test_rf_5_3.py`: 13/13. Branch RF-5.5 sola: 53/53 |
| Resultado | G13 ya implementó las tres métricas y los health checks. E2E al día con RF-5.1. Quedan 19 fallas: 11 del código de ofertas y 8 tests que se arreglan después del merge de RF-5.5 |
| Dificultad o bloqueo | Branch RF-5.5 con conflictos contra `main`. Hallazgos para G13: una solicitud inmediata no se puede cancelar, porque la búsqueda automática la saca de `PENDIENTE` enseguida; `desde-reserva` y `cancelar` no piden autenticación; M4 se configura con dos variables distintas (`M4_URL` y `M4_BASE_URL`) |
| Siguiente acción | G13 mergea RF-5.5. DevOps arregla los 8 tests restantes, suma la aceptación concurrente al E2E y abre el PR del CI |

### 27/11/2026 - Pipeline de CI en G04

- Se confirmó que el equipo tiene permisos de administrador en el repositorio de G04 (hasta ahora
  figuraba como solo lectura), así que se trabaja con una branch `devops/ci` en el mismo
  repositorio, sin fork.
- En `main` de G04 pasan 154 de 170 tests. Se revisó cada una de las 16 fallas contra el código y su
  historial, y ninguna es un error de la app:
  - 7 de los avisos a M3, M4 y M6: cambió el formato de los avisos y los tests no se actualizaron.
    El cuerpo hacia M4 sigue el contrato oficial; el de M3 es un contrato acordado en el consorcio,
    que no está en el repositorio de la cátedra.
  - 3 que esperaban un solo aviso a M6: desde el 25/11, al repetir una aceptación M5 vuelve a llamar
    a M6 para recuperar el `tripId` que necesita M3, con la misma clave de idempotencia (M6 no
    duplica el viaje).
  - 1 del outbox de M8: se sacó el `conductorId` del evento porque el contrato oficial de M8 no
    admite campos extra.
  - 4 de seguridad (3 de ellas en cadena): ahora solo M3, con su permiso de servicio, puede
    responder ofertas, y los tests seguían armando el router con el modelo anterior.
  - 1 por el nombre de un archivo: `src/clientes/ClienteM8.js` se importaba como `clienteM8`. En
    Windows funciona, pero en Linux no, por eso solo lo detecta un CI.
- Siguiendo la política de tests del 27/11, DevOps actualizó los tests y renombró el archivo. Los
  tests de seguridad pasaron al modelo real sin perder lo que protegen: siguen verificando que sin
  el permiso de M3 o con una oferta ajena la respuesta es 403. Pasan los 171 tests.
- Se agregó el script `npm test` y el workflow `.github/workflows/ci.yml` con los jobs `build`,
  `unit-tests`, `sast` (CodeQL para JavaScript) y `secrets` (gitleaks), con la misma estructura que
  el de G13.
- gitleaks encuentra 6 hallazgos en el código actual: 3 son falsos positivos (valores de relleno y
  un test), que se excluyeron en `devops/ci/gitleaks.toml`, y 3 son secretos reales en los
  `.env.example`. El job `secrets` queda en rojo hasta que G04 los rote.
- `e2e` y `docker` van en un segundo PR: G04 no tiene Dockerfile, y el E2E necesita aplicar su
  esquema de Prisma sobre MySQL, un reemplazo de Keycloak y mocks de M3, M4, M6, M8 y M9.

| Campo | Detalle |
|---|---|
| Responsable/s | Fidanza, Felipe · Jerez, Fabricio E. · Urturi, Renzo O. |
| Módulo | M5 (G04) |
| Objetivo | Tener CI en el repositorio de G04 con la misma estructura que en G13 |
| Decisiones/acuerdos | Branch en el repositorio de G04 (permisos de administrador confirmados). Política de tests aplicada: DevOps actualiza los tests desfasados. Los secretos reales no se excluyen: el job falla hasta que G04 los rote. CI en dos PR: primero build, unitarios, SAST y secretos; después E2E y Docker |
| Repositorio/issue/PR | G04, PR #1 (https://github.com/FRRe-DS/2026-04-TPI/pull/1), branch `devops/ci`, commit `52dae04` |
| Evidencia | Primera ejecución del CI (https://github.com/FRRe-DS/2026-04-TPI/actions/runs/46096149746): `build`, `unit-tests` (171/171; en `main`, 154/170) y `sast` en verde; CodeQL sin alertas nuevas; `secrets` en rojo por los 3 secretos reales (`.env.example:65`, `front/.env.example:8` y `:11`), de 6 hallazgos |
| Resultado | Línea base de tests en verde en G04. Pipeline listo para el PR, con `secrets` en rojo por los secretos commiteados |
| Dificultad o bloqueo | Los secretos están en el historial de git: además de reemplazarlos hay que rotarlos. El contrato con M3 no se puede validar contra el repositorio de la cátedra |
| Siguiente acción | Abrir el PR en G04, pedirle a G04 que rote los secretos y armar el segundo PR con E2E y Docker |

### 28/11/2026 - E2E y Docker en G04: el despacho no podía asignar

- Se aplicó por primera vez el esquema de Prisma de G04 sobre un MySQL real (`prisma db push`): se
  crearon las 8 tablas sin errores.
- Se armaron los mocks que faltaban para levantar G04 completo: M3 (envío de ofertas y datos del
  conductor, contrato acordado en el consorcio A), M4 (estimación de ruta y reserva), M6 (creación
  del viaje) y M7 (tarifa), según los contratos oficiales donde existen. Los mocks son los mismos
  archivos en los dos repositorios; también se corrigieron los de M4, que exigían un encabezado
  `X-Request-Id` que el contrato oficial declara opcional.
- Se escribió el E2E de G04 con k6: solicitud inmediata (las mismas verificaciones que en G13),
  despacho (candidatos de M4, reserva en M4 y ofertas por M3), asignación única con dos
  aceptaciones simultáneas (RNF-08), sin disponibilidad y cancelación previa.
- **Hallazgo:** el E2E encontró un error de la app que los tests unitarios no detectan. La
  solicitud nunca pasa de `pendiente` a `buscando` cuando empieza el despacho: la función que lo
  hace existe (`solicitudes.iniciarBusqueda`, `src/main.js:177-181`) pero `iniciarDespacho`
  (`src/ofertas/despacho.js`) nunca la llama. Como aceptar exige que la solicitud esté en
  `buscando`, **ninguna aceptación puede asignar un conductor** (las dos reciben 409) y la búsqueda
  sin candidatos tampoco puede cerrar en `sin_disponibilidad`. La función existe desde el 23/11 y
  nunca se llamó: no es una regresión.
- Para confirmar que el E2E está bien escrito, se corrió contra una copia descartable de la app con
  esa llamada agregada (solo dentro de un contenedor local, sin tocar el repositorio): pasaron las
  35 verificaciones.
- Se agregó un `Dockerfile` en dos etapas (usuario sin privilegios y `HEALTHCHECK` sobre `/health`)
  y los jobs `e2e` y `docker` al CI, con lo que el workflow de G04 queda con los mismos seis jobs
  que el de G13. La imagen se probó localmente: queda sana y el E2E da el mismo resultado contra
  ella.
- Antes de abrir el PR, GitHub marcó conflictos con `main`: entre el 27 y el 28/11 G04 había
  mergeado varios cambios. Arregló su suite de tests en paralelo y agregó su propio `npm test`
  (commit `2098401`). También corrigió el error del despacho por su cuenta, antes de que se le
  informara (commit `050ebda`), y movió la consulta de ofertas a `/api/v1`.
- Se incorporó `main` a las dos branches de DevOps (merge, sin reescribir historia). En los tests
  y en `package.json` se adoptaron las versiones de G04 y se descartaron las de DevOps. El job
  `unit-tests` corre los mismos archivos que su `npm test`.
- Más tarde G04 borró `ClienteM8.js` y su test (commit `139ee82`): era código sin uso. Se aceptó el
  borrado en lugar del renombre, así que **el PR #1 ya no modifica código de G04**: solo agrega
  `devops/` y `.github/`. Con el `main` actualizado pasan los 207 tests.
- Contra el código actual de G04, el E2E pasa completo (35/35): queda confirmado con MySQL real
  que el arreglo funciona, incluida la asignación única con dos aceptaciones simultáneas. El
  adaptador de k6 se actualizó a la ruta nueva de ofertas. La ruta vieja
  (`GET /solicitudes/{id}/ofertas`) quedó respondiendo siempre 403; el frontend no la usa.
- gitleaks encontró en el proyecto de investigación que G04 subió al repositorio 2 falsos positivos
  (el encabezado `Sec-WebSocket-Key`, un valor aleatorio del protocolo WebSocket), que se excluyeron.
- Al actualizar el PR #1, el Quality Gate de SAST falló con 13 alertas altas, todas de la regla
  `js/missing-rate-limiting` y todas en `INVESTIGACIÓN/` (servicios `asientos` y `funciones` del
  proyecto de investigación). En `src/`, el código de M5, no hubo ninguna alta ni crítica: M5 ya
  limita la cantidad de pedidos con `express-rate-limit`. Se excluyó `INVESTIGACIÓN/` del análisis de
  CodeQL, porque el SAST cubre el módulo M5 y no otro trabajo práctico subido al mismo repositorio.
  gitleaks la sigue revisando.

| Campo | Detalle |
|---|---|
| Responsable/s | Fidanza, Felipe · Jerez, Fabricio E. · Urturi, Renzo O. |
| Módulo | M5 (G04) |
| Objetivo | Completar el CI de G04 con E2E y Docker |
| Decisiones/acuerdos | El E2E verifica el comportamiento correcto aunque falle: el error de despacho es de lógica funcional y lo corrige G04 (lo hizo el mismo día, en `050ebda`). Ante el conflicto con `main` se adoptan los tests de G04, que son los dueños. El SAST analiza solo el código de M5 (`INVESTIGACIÓN/` excluida de CodeQL). Mocks y scripts compartidos idénticos en los dos repositorios |
| Repositorio/issue/PR | G04, PR #2 (https://github.com/FRRe-DS/2026-04-TPI/pull/2), branch `devops/e2e`, y PR #1 actualizado con `main` (commit `50dbf2e`). G13, PR #14 (branch `devops/ci`): mocks y script de tokens actualizados |
| Evidencia | E2E local de G04 antes del arreglo: 25/29 (las 4 que fallan son las del error de despacho); con la llamada agregada en una copia descartable: 35/35; contra el `main` actual de G04 (`990310f`): 35/35, también contra la imagen Docker. Tests de G04 con `main` incorporado: 207/207. CI del PR #2 (https://github.com/FRRe-DS/2026-04-TPI/actions/runs/46178238076): `build`, `unit-tests`, `e2e`, `sast` y `docker` en verde; `secrets` en rojo por los secretos de G04. CI del PR #1 actualizado (https://github.com/FRRe-DS/2026-04-TPI/actions/runs/46177727061): `sast` en verde con `INVESTIGACIÓN/` excluida. E2E de G13 con los mocks compartidos: 45/45. Imagen de G04: `healthy`, usuario `node` |
| Resultado | CI de G04 con los seis jobs y el E2E en verde. El error de despacho quedó detectado, localizado y corregido |
| Dificultad o bloqueo | Cambios de G04 en paralelo generaron conflictos con los PR abiertos. La imagen pesa ~800 MB porque el CLI de Prisma queda instalado: hay que achicarla antes del despliegue |
| Siguiente acción | Que G04 rote los secretos y mergee los PR #1 y #2; avisarle de la ruta vieja de ofertas |

### 28/11/2026 - Cuenta de Grafana Cloud y contrato DevOps de M5

- Se creó la cuenta de Grafana Cloud en el plan gratuito, con el stack en la región
  `prod-sa-east-1` (São Paulo). Según la página oficial de precios (consultada el 28/11), el plan
  gratuito no vence ni pide tarjeta, e incluye 10.000 series de métricas activas, 50 GB/mes de logs,
  50 GB/mes de trazas, 3 usuarios y **14 días de retención**. Por la retención, las evidencias del
  tablero y de las pruebas de carga se van a exportar apenas se generen.
- Se obtuvieron el endpoint OTLP (`https://otlp-gateway-prod-sa-east-1.grafana.net/otlp`) y la
  credencial de envío, que se guarda como secret de GitHub Actions en los dos repositorios, nunca en
  el código.
- Se redactó el contrato DevOps de M5 (versión 1), que fija para G04 y G13: la identidad del servicio
  en OpenTelemetry, las variables de entorno, las rutas de salud, los nombres y atributos de las
  métricas técnicas y de negocio, las trazas, los campos de log y los estados normalizados.
- Decisiones del contrato:
  - Un `service.name` por implementación (`m5-g04` y `m5-g13`), porque Grafana Cloud arma la
    etiqueta `job` con él y así también las métricas técnicas se filtran por implementación.
  - El atributo `m5.impl` en todas las métricas de negocio.
  - Ningún id ni coordenada como atributo de métrica: los ids van en trazas y logs.
  - Las tres métricas propias: tiempo hasta la asignación, solicitudes cerradas por resultado (más las
    creadas) y ofertas finalizadas por resultado.
- G13 ya registra las tres métricas en su código, pero sin el SDK configurado no se exportan, y en
  `m5.solicitudes.cerradas` usa el atributo `estado` en lugar de `resultado`. G04 todavía no registra
  ninguna.

| Campo | Detalle |
|---|---|
| Responsable/s | Fidanza, Felipe · Jerez, Fabricio E. · Urturi, Renzo O. |
| Módulo | M5 (G04 y G13) |
| Objetivo | Tener la plataforma de observabilidad y un contrato común antes de instrumentar |
| Decisiones/acuerdos | Grafana Cloud Free como plataforma, en São Paulo. Contrato v1: un `service.name` por implementación, `m5.impl` en las métricas de negocio, ids solo en trazas y logs. Validación local y en el CI con `grafana/otel-lgtm`, sin depender de la cuenta |
| Repositorio/issue/PR | Contrato en `devops/contrato-devops-m5.md` de los dos repositorios (G04: PR #2; G13: PR #14) |
| Evidencia | Página oficial de precios de Grafana Cloud (28/11). Stack creado en `prod-sa-east-1` |
| Resultado | Plataforma lista y contrato redactado |
| Dificultad o bloqueo | Retención de 14 días en el plan gratuito |
| Siguiente acción | Instrumentar G13 (configuración del SDK y autoinstrumentación) y G04; pasarles a los grupos la guía de las métricas de negocio |

### 28/11/2026 - OpenTelemetry en G13

- Se instrumentó G13 **sin cambiar su código**: el `Dockerfile` arranca la app con
  `opentelemetry-instrument`, que configura el SDK y autoinstrumenta FastAPI, SQLAlchemy, httpx y
  logging. Se agregaron a `requirements.txt` las instrumentaciones necesarias, con versiones
  compatibles con la `opentelemetry-api` 1.45.1 que el grupo ya tenía fijada, y los valores por
  defecto del contrato como variables de entorno.
- Se probó localmente contra `grafana/otel-lgtm` (Grafana, Prometheus, Tempo y Loki en un
  contenedor) mientras corría el E2E:
  - **Métricas:** llegan con la etiqueta `job="m5/m5-g13"`, como prevé el contrato. Salen las de
    requests por endpoint con su latencia, las llamadas a los otros módulos y la CPU y memoria del
    proceso. Cada request del E2E se contó exactamente una vez: la instrumentación que el grupo ya
    tenía en el código no duplica.
  - **Trazas:** la creación de una solicitud queda como una traza de 24 spans, con la clave de
    idempotencia, el token de M1, el estado de cuenta en M2, los INSERT, el aviso a M8 y la búsqueda
    en segundo plano en M4.
  - **Logs:** llegan a Loki con su `trace_id`, así que se puede ir de un log a su traza.
- Se agregó al job `e2e` del CI: la app corre con telemetría hacia un `otel-lgtm` del propio job, y
  un script nuevo (`devops/ci/verificar_telemetria.py`) falla si no llegan métricas, trazas o logs.
- Se agregó `devops/otel/compose.yaml`, que se suma al compose del grupo sin modificarlo, para ver la
  telemetría en local o mandarla a Grafana Cloud.
- G13 mergeó el PR #14 del CI (`61929d8`) y, por su cuenta, agregó la métrica
  `m5.solicitudes.creadas` para la solicitud inmediata (PR #15). Con la instrumentación nueva, esa
  métrica llega a `otel-lgtm` con `origen="inmediata"`, `tipo_vehiculo="auto"` y `m5_impl="G13"`: es
  la primera métrica propia del módulo funcionando de punta a punta. La repetición idempotente del E2E
  no se cuenta, como corresponde.
- Hallazgos para G13:
  - De las métricas de negocio, se registran las ofertas vencidas y las solicitudes creadas
    (inmediatas); faltan el tiempo hasta la asignación, las solicitudes cerradas y las creadas desde
    una reserva.
  - En `m5.solicitudes.cerradas` usan el atributo `estado` en lugar de `resultado`.
  - La librería `httpx` loguea en nivel INFO la URL completa de cada llamada, y la búsqueda en M4
    lleva las coordenadas del cliente en la URL. El contrato de M4 y RNF-19 piden no registrarlas.

| Campo | Detalle |
|---|---|
| Responsable/s | Fidanza, Felipe · Jerez, Fabricio E. · Urturi, Renzo O. |
| Módulo | M5 (G13) |
| Objetivo | Tener OpenTelemetry funcionando en G13 y verificado en el CI |
| Decisiones/acuerdos | Autoinstrumentación con `opentelemetry-instrument` en lugar de configurar el SDK en el código. Verificación en el CI contra `otel-lgtm`, sin depender de Grafana Cloud. Las métricas de negocio y el ajuste de logs quedan del lado del grupo, según el contrato |
| Repositorio/issue/PR | G13, PR #16 (https://github.com/FRRe-DS/2026-13-TPI/pull/16), branch `devops/otel`. PR #14 del CI mergeado en `main` (`61929d8`) |
| Evidencia | Local, con el `main` actual de G13: E2E 45/45 con la app instrumentada; en `otel-lgtm`, 24 requests medidos, 9 llamadas a otros módulos, trazas, 9 logs con `trace_id` y `m5_solicitudes_creadas_total` = 1. Tests unitarios: los mismos que en `main` (43/69; las 26 fallas son de RF-5.5, cuyos tests ya se adaptaron pero el código todavía no se mergeó). CI del PR #16 (https://github.com/FRRe-DS/2026-13-TPI/actions/runs/46192592687): `build`, `e2e` (con la verificación de telemetría), `sast`, `secrets` y `docker` en verde; `unit-tests` en rojo por esas 26 fallas |
| Resultado | Métricas técnicas, trazas y logs de G13 funcionando y verificados automáticamente |
| Dificultad o bloqueo | Las métricas de negocio dependen de que G13 las conecte en su código |
| Siguiente acción | Que G13 mergee el PR #16 y complete las métricas de negocio; mandar datos a Grafana Cloud para el tablero preliminar; instrumentar G04 |

### 28/11/2026 - OpenTelemetry en G04

- Se instrumentó G04 **sin cambiar `src/`**: un archivo de arranque (`devops/otel/telemetria.cjs`) se
  carga antes que la app con `node --require`, configura el SDK y autoinstrumenta HTTP/Express,
  `fetch` (las llamadas a los otros módulos), Prisma, pino y amqplib. Se agregó también
  `host-metrics`, para que CPU y memoria salgan con los mismos nombres OpenTelemetry que en G13. El
  `Dockerfile` arranca con ese archivo y trae los valores por defecto del contrato.
- Se probó con la imagen contra `grafana/otel-lgtm` mientras corría el E2E (35/35):
  - **Métricas:** llegan con `job="m5/m5-g04"`: requests por endpoint (con las rutas como plantilla,
    por ejemplo `:offerId`), llamadas a los otros módulos, CPU, memoria y el runtime de Node.
  - **Trazas:** al principio tenían 104 spans por request, casi todos de cada middleware de Express
    y de pasos internos de Prisma. Se recortaron a lo útil (manejadores, transacciones y consultas
    SQL) y quedaron en 57, sin perder información.
  - **Logs:** los logs JSON de pino llevan `trace_id` y `span_id`, y también llegan a Loki.
- **Evidencia de la asignación única (RNF-08) en las trazas:** en las dos aceptaciones simultáneas
  del E2E se ve cómo funciona. La que gana abre la transacción y su `UPDATE` condicional la asigna;
  después hace commit, pide el vehículo a M3, crea el viaje en M6, encola los eventos para M8 y
  libera a los conductores en M4. La que pierde abre la transacción, su `UPDATE` no encuentra la
  solicitud en `buscando`, hace **rollback** y responde 409.
- Diferencia entre lenguajes: Node publica CPU y memoria sin unidad, así que en Prometheus quedan sin
  los sufijos `_ratio` y `_bytes` que tienen en G13. El nombre OpenTelemetry es el mismo; las
  consultas del tablero y el script de verificación aceptan las dos formas. Quedó documentado en el
  contrato, que ahora tiene todos los puntos verificados en los dos lenguajes.
- Se agregó la verificación de telemetría al job `e2e` de G04, con el mismo script que en G13.
- En una de 16 corridas falló un test unitario de G04 que no se pudo reproducir: hay un test
  inestable en su suite, con muy baja frecuencia.

| Campo | Detalle |
|---|---|
| Responsable/s | Fidanza, Felipe · Jerez, Fabricio E. · Urturi, Renzo O. |
| Módulo | M5 (G04) |
| Objetivo | Tener OpenTelemetry funcionando en G04 con el mismo contrato que G13 |
| Decisiones/acuerdos | Archivo de arranque propio en `devops/otel/` en lugar del arranque automático, para sumar `host-metrics` sin tocar `src/`. Recorte de spans de poco valor para que las trazas se puedan leer y no consuman la cuota bajo carga. Las métricas de negocio quedan del lado de G04, según el contrato |
| Repositorio/issue/PR | G04, PR #3 (https://github.com/FRRe-DS/2026-04-TPI/pull/3), branch `devops/otel` |
| Evidencia | Local, con la imagen: E2E 35/35; en `otel-lgtm`, 35 requests medidos, 83 llamadas a otros módulos, CPU y memoria, trazas y 37 logs con `trace_id`. Trazas de las dos aceptaciones simultáneas: commit (57 spans, 200) y rollback (17 spans, 409). Tests unitarios: 207/207. CI del PR #3 (https://github.com/FRRe-DS/2026-04-TPI/actions/runs/46200306707): `build`, `unit-tests`, `e2e` (con la verificación de telemetría), `sast` y `docker` en verde; `secrets` en rojo por los secretos de G04 |
| Resultado | G04 y G13 exportan las mismas señales con el mismo contrato: el tablero puede comparar las dos implementaciones |
| Dificultad o bloqueo | G04 todavía no registra ninguna métrica de negocio |
| Siguiente acción | Que G04 mergee los PR #1, #2 y #3 y registre las métricas de negocio; mandar datos a Grafana Cloud y armar el tablero preliminar |

### 28/11/2026 - Acuerdo con los grupos: DevOps mergea sus propios PR

- Un integrante de G04 y uno de G13 autorizaron al equipo DevOps a mergear sus propios PR en los
  repositorios de cada grupo, sin esperar la revisión. Los grupos revisan los cambios en el
  historial.
- Los cambios de DevOps se siguen haciendo por branch y PR, para mantener la trazabilidad. Lo que
  toque la lógica funcional de los grupos se sigue coordinando con ellos.
- Se les envió a los dos grupos la lista de pendientes de su lado (métricas de negocio, logs,
  secretos y merges pendientes).

| Campo | Detalle |
|---|---|
| Responsable/s | Fidanza, Felipe · Jerez, Fabricio E. · Urturi, Renzo O. |
| Módulo | M5 (G04 y G13) |
| Objetivo | Destrabar la integración de los PR de DevOps |
| Decisiones/acuerdos | DevOps mergea sus PR en G04 y G13; los grupos revisan en el historial |
| Repositorio/issue/PR | — |
| Evidencia | Mensajes de los integrantes de G04 y G13 (capturas de WhatsApp del 28/11) |
| Resultado | Los PR de DevOps ya no dependen de la revisión de los grupos para entrar en `main` |
| Dificultad o bloqueo | — |
| Siguiente acción | Mergear los PR pendientes (G04: #1, #2 y #3; G13: #16) |

### 28/11/2026 - CI y OpenTelemetry en `main` de G04 y G13

- Se mergearon los PR de DevOps: en G04, el #1 (CI), el #2 (E2E y Docker) y el #3 (OpenTelemetry), en
  ese orden; en G13, el #16 (OpenTelemetry), que se suma al #14 (CI) mergeado antes.
- Primera ejecución del CI sobre `main` con todo integrado:
  - **G04:** `build`, `unit-tests`, `e2e` (con la verificación de telemetría), `sast` y `docker` en
    verde. `secrets` en rojo por los secretos de los `.env.example`, que G04 todavía no rotó.
  - **G13:** `build`, `e2e` (con la verificación de telemetría), `sast`, `secrets` y `docker` en
    verde. `unit-tests` en rojo por los tests de RF-5.5, que se adaptaron en `main` pero cuyo código
    todavía no se mergeó.
- Las ejecuciones de los merges #1 y #2 de G04 se cancelaron solas porque el workflow cancela la
  corrida anterior cuando llega otro push a `main`; la del #3 incluye los tres.

| Campo | Detalle |
|---|---|
| Responsable/s | Fidanza, Felipe · Jerez, Fabricio E. · Urturi, Renzo O. |
| Módulo | M5 (G04 y G13) |
| Objetivo | Integrar en `main` el CI, el E2E, Docker y OpenTelemetry de los dos repositorios |
| Decisiones/acuerdos | Merge de los PR por DevOps, según el acuerdo con los grupos |
| Repositorio/issue/PR | G04: PR #1, #2 y #3 (`main` en `fcc9645`). G13: PR #14 y #16 (`main` en `6aa987a`) |
| Evidencia | CI en `main` de G04: https://github.com/FRRe-DS/2026-04-TPI/actions/runs/46202405240 · CI en `main` de G13: https://github.com/FRRe-DS/2026-13-TPI/actions/runs/46202291279 |
| Resultado | Los dos repositorios tienen en `main` el pipeline completo y la telemetría verificada en cada ejecución |
| Dificultad o bloqueo | Quedan en rojo por pendientes de los grupos: `secrets` en G04 (rotar secretos) y `unit-tests` en G13 (mergear RF-5.5) |
| Siguiente acción | Tablero preliminar en Grafana Cloud |

### 28/11/2026 - Tablero preliminar de M5 y envío de datos a Grafana Cloud

- Se armó el tablero de M5 como archivo JSON (`devops/tablero-m5.json`, igual en los dos
  repositorios), con un selector para ver G04, G13 o las dos implementaciones juntas:
  - **Negocio:** las tres métricas propias del módulo (tiempo hasta la asignación, tasa de asignación
    y tasa de aceptación de ofertas), más solicitudes creadas, cerradas y ofertas finalizadas por
    resultado.
  - **Técnico:** requests por segundo, latencia p50/p95/p99, errores 5xx (sin contar los 409 y 410 de
    la competencia entre conductores), latencia por endpoint, respuestas por código, latencia y
    respuestas de cada módulo dependiente, CPU y memoria.
  - **Diagnóstico:** trazas recientes y logs, para ir de un pico a la operación concreta.
- Se validó contra un `otel-lgtm` local con tráfico de las dos implementaciones: todos los paneles
  técnicos, las trazas y los logs muestran datos de G04 y G13. De los paneles de negocio solo tiene
  datos el de solicitudes creadas (G13); los demás se completan cuando los grupos registren sus
  métricas. El tablero se importó en Grafana sin errores.
- Se agregó en los dos repositorios un workflow manual (`telemetria-cloud.yml`) que levanta la app
  como el job `e2e` y repite el flujo E2E durante N minutos mandando la telemetría a Grafana Cloud,
  con la credencial guardada como secret de GitHub.
- En Grafana Cloud, el botón "Test connection" del asistente de OpenTelemetry todavía da error porque
  nadie le mandó datos: el CI manda la telemetría a un `otel-lgtm` interno. Va a pasar cuando corra
  el workflow nuevo.
- La cuenta muestra un aviso de "trial" de 14 días. La documentación oficial no explica qué pasa al
  terminar; sí confirma que el plan Free no vence y que admite hasta 10 tableros con 14 días de
  retención. Por eso el tablero queda versionado en los repositorios y las evidencias se exportan
  apenas se generan.
- Al repetir el E2E de G04 varias veces seguidas, una vuelta de cada diez cortó los pedidos del
  último flujo del lado de k6 (no llegaron a la app). No pasa en la ejecución normal del CI; se va a
  revisar en las pruebas de carga del Hito 3.

| Campo | Detalle |
|---|---|
| Responsable/s | Fidanza, Felipe · Jerez, Fabricio E. · Urturi, Renzo O. |
| Módulo | M5 (G04 y G13) |
| Objetivo | Tablero preliminar de observabilidad (Hito 2) y datos reales en Grafana Cloud |
| Decisiones/acuerdos | Un solo tablero para las dos implementaciones, versionado como JSON en los repositorios. Envío a Grafana Cloud desde un workflow manual de GitHub Actions, para que la credencial no salga de GitHub |
| Repositorio/issue/PR | G04: PR #4 (https://github.com/FRRe-DS/2026-04-TPI/pull/4); G13: PR #17 (https://github.com/FRRe-DS/2026-13-TPI/pull/17). Los dos mergeados |
| Evidencia | Validación local de las consultas del tablero (todos los paneles técnicos con datos de `m5/m5-g04` y `m5/m5-g13`; 50 trazas y 200 logs de las dos implementaciones) |
| Resultado | Tablero listo y probado; workflow de envío listo |
| Dificultad o bloqueo | Los paneles de negocio dependen de que los grupos registren sus métricas. El botón "Run workflow" aparece recién cuando el workflow está en `main` |
| Siguiente acción | Mergear los PR, correr el workflow en los dos repositorios, importar el tablero en Grafana Cloud y exportar las capturas |

### 28/11/2026 - Cambios de G04 en paralelo: rutas en `/api/v1` y scripts de desarrollo

- Después de los merges, el CI de `main` de G04 empezó a fallar en `e2e` y `sast` (además de
  `secrets`). Lo causó un merge de G04 (`53f812d`, "alineación" con el contrato v1.5.3):
  - Movió todas las rutas de M5 a `/api/v1` (por ejemplo, `/solicitudes` → `/api/v1/solicitudes`),
    borró la ruta vieja de consulta de ofertas que se les había señalado, y cambió la ruta con la que
    crea el viaje en M6 de `/trips` a `/api/v1/trips`.
  - Agregó en la raíz dos scripts para levantar todo en una máquina de desarrollo
    (`iniciar-servidor.js` y `levantar-mocks.js`).
- `e2e`: se actualizó el adaptador de k6 de G04 a las rutas nuevas y el mock de M6 acepta las dos
  rutas. Contra el `main` actual el E2E vuelve a pasar completo (35/35). El contrato oficial de M6
  publica la creación del viaje en `/trips`: se le pregunta a G04 si su M6 usa `/api/v1/trips`.
- `sast`: el Quality Gate encontró 3 alertas altas (`js/file-system-race`), todas en
  `iniciar-servidor.js`, que revisa si un archivo existe y después lo lee. En `src/` no hubo
  ninguna. Como ese script no entra en la imagen ni se despliega, se excluyó del análisis de CodeQL
  junto con `levantar-mocks.js`, por nombre, para que cualquier otro archivo nuevo de la raíz se siga
  analizando. Se le sugiere a G04 la corrección, que es simple.
- `unit-tests` pasó en GitHub. Se identificó el test inestable que había fallado una vez en local:
  `tests/comun/clienteHttp.test.js:71`, que mide un timeout y a veces falla cuando la suite corre sus
  archivos en paralelo (corrido solo pasó 10 de 10 veces).

| Campo | Detalle |
|---|---|
| Responsable/s | Fidanza, Felipe · Jerez, Fabricio E. · Urturi, Renzo O. |
| Módulo | M5 (G04 y G13) |
| Objetivo | Recuperar el CI de G04 después de los cambios de rutas |
| Decisiones/acuerdos | El SAST cubre el código del servicio: los scripts de desarrollo local que no se despliegan quedan fuera, excluidos por nombre. Los mocks compartidos se mantienen idénticos en los dos repositorios |
| Repositorio/issue/PR | G04: branch `devops/api-v1`, PR #5 (https://github.com/FRRe-DS/2026-04-TPI/pull/5). G13: branch `devops/mocks-m6`, PR #18 (https://github.com/FRRe-DS/2026-13-TPI/pull/18) |
| Evidencia | CI de `main` de G04 con las fallas: https://github.com/FRRe-DS/2026-04-TPI/actions/runs/46206406063. E2E local contra el `main` actual de G04: 35/35 |
| Resultado | `e2e` y `sast` corregidos del lado de DevOps |
| Dificultad o bloqueo | Los grupos cambian rutas y contratos sin avisar; el CI lo detecta, pero hay que adaptarse después |
| Siguiente acción | Mergear los PR, correr el workflow de envío a Grafana Cloud e importar el tablero |

### 28/11/2026 - Primeros datos en Grafana Cloud y tablero importado

- Se corrió el workflow "Telemetría a Grafana Cloud" en los dos repositorios a la vez, con 10 minutos
  de tráfico cada uno (entre las 21:59 y las 22:11).
- Se importó el tablero (`devops/tablero-m5.json`) en Grafana Cloud, con las fuentes de datos del
  stack (Prometheus, Tempo y Loki). Muestra datos de las dos implementaciones:
  - **Solicitudes creadas por minuto (métrica propia, G13):** hasta 9,6 por minuto.
  - **Requests por segundo:** G04 1,8 de promedio y G13 2,6 (el E2E de G13 prueba más casos).
  - **Latencia p50:** G04 3,4 ms y G13 5,6 ms. El p99 de G13 llega a 2,2 s por el flujo del E2E que
    simula a M4 caído: M5 reintenta 3 veces con espera antes de responder 503.
  - **Errores 5xx:** G13 4,7 %, por esos mismos 503 provocados a propósito por el escenario "M4
    caído"; G04 0 %. Es un ejemplo de cómo el tablero muestra la falla de una dependencia.
- Los paneles de las otras métricas de negocio quedan sin datos hasta que los grupos las registren.
- Los dos workflows terminaron con un aviso de "errores de exportación" que resultó falso: la
  condición del último paso tomaba el resultado de `head` en lugar del de `grep`. No hubo errores;
  se corrigió en los dos repositorios.

| Campo | Detalle |
|---|---|
| Responsable/s | Fidanza, Felipe · Jerez, Fabricio E. · Urturi, Renzo O. |
| Módulo | M5 (G04 y G13) |
| Objetivo | Tablero preliminar con datos reales en Grafana Cloud (Hito 2) |
| Decisiones/acuerdos | Los 503 del escenario "M4 caído" se dejan contar como errores 5xx: desde afuera lo son, y muestran el efecto de una dependencia caída |
| Repositorio/issue/PR | Workflows: G13 https://github.com/FRRe-DS/2026-13-TPI/actions/runs/46209024456 · G04 https://github.com/FRRe-DS/2026-04-TPI/actions/runs/46209035652. Corrección del aviso: branch `devops/fix-aviso-export` en los dos repositorios |
| Evidencia | Capturas del tablero en Grafana Cloud (28/11, 22:00-22:15) |
| Resultado | OpenTelemetry operativo en las dos implementaciones con datos en Grafana Cloud y tablero preliminar funcionando |
| Dificultad o bloqueo | Retención de 14 días: hay que guardar las capturas ya. Métricas de negocio pendientes de los grupos |
| Siguiente acción | Captura de una traza de la asignación única (commit y rollback) para la demostración de diagnóstico; subir la corrección del aviso |

### 28/11/2026 - Métricas de negocio en G04

- G04 aceptó la propuesta de que el equipo DevOps armara el módulo de métricas de negocio y también
  las llamadas en su código (acuerdo en el grupo de WhatsApp, 28/11).
- Se agregó `src/comun/metricas.js` con las cuatro métricas del contrato (solicitudes creadas,
  solicitudes cerradas por resultado, tiempo hasta la asignación y ofertas finalizadas por
  resultado), y una llamada en cada punto del flujo donde el cambio ya quedó confirmado en la base:
  creación inmediata y desde reserva, aceptación, rechazo, vencimiento, búsqueda agotada y
  cancelación. Las repeticiones por idempotencia no se cuentan, y una falla de las métricas nunca
  corta el flujo.
- Las cancelaciones de un viaje ya asignado que informa M6 no se cuentan como solicitud cerrada,
  porque esa solicitud ya se contó como asignada.
- Se fijaron en el contrato los límites del histograma del tiempo hasta la asignación (de 0,1 s a
  10 min). Los valores por defecto de OpenTelemetry agrupan en un solo tramo todo lo que tarda menos de
  5 s y vuelven impreciso el p95. G04 ya los usa; G13 debería usar los mismos.
- Verificación con el E2E contra `otel-lgtm`: una vuelta produjo exactamente lo esperado. 3
  solicitudes creadas (2 AUTO y 1 MOTO); 1 asignada, 1 sin disponibilidad y 1 cancelada; 1 oferta
  aceptada y 3 canceladas; 1 medición del tiempo hasta la asignación (0,68 s). La creación repetida
  con la misma `Idempotency-Key` no se contó. E2E 35/35 y tests unitarios 207/207.

| Campo | Detalle |
|---|---|
| Responsable/s | Fidanza, Felipe · Jerez, Fabricio E. · Urturi, Renzo O. |
| Módulo | M5 (G04) |
| Objetivo | Las tres métricas propias del módulo en G04 |
| Decisiones/acuerdos | DevOps implementa las métricas de negocio de G04 con su acuerdo. No se cuentan las cancelaciones posteriores a la asignación. Límites de histograma comunes a G04 y G13 |
| Repositorio/issue/PR | G04, branch `devops/metricas`, entró a `main` con el PR #7 (https://github.com/FRRe-DS/2026-04-TPI/pull/7) |
| Evidencia | Valores de las métricas en `otel-lgtm` después de una vuelta del E2E (tabla arriba). E2E 35/35, tests 207/207 |
| Resultado | G04 registra las tres métricas propias del módulo: el tablero de negocio tiene datos de G04 |
| Dificultad o bloqueo | El E2E no ejercita rechazos ni vencimientos de ofertas |
| Siguiente acción | Mergear el PR, volver a correr el workflow de telemetría y pasarle a G13 los ajustes de sus métricas |

## Carga y cierre

### 29/11/2026 - Kit de pruebas de carga con k6

- Se agregó en los dos repositorios un kit de pruebas de carga con k6 (`devops/k6/load/`) que
  recorre el despacho de una solicitud inmediata, desde la creación hasta confirmar el conductor
  asignado. Tiene una prueba básica de 1 y 5 usuarios virtuales (VU), los perfiles de 50, 100, 500 y
  1000 VU configurados (1 minuto de subida, 5 de carga sostenida y 1 de bajada) y una prueba aparte
  de la aceptación simultánea.
- El ejecutor, las métricas, la configuración y la preparación de datos son idénticos en G04 y G13;
  solo cambia el adaptador de cada implementación. Genera datos de prueba aislados (1000 clientes y
  dos conductores por VU), exporta los resultados en JSON y cuenta aparte las respuestas 429 del
  límite de pedidos, sin tocarlo. No modifica la aplicación, el E2E ni el CI.
- Una solicitud creada no se cuenta como asignación: cada flujo se da por verificado solo cuando se
  confirma el conductor asignado y guardado.
- Verificación sintética del kit (`test_contract.py`, con k6 2.4.0 y un servidor falso en
  `127.0.0.1`), en los dos repositorios:
  - **Ambos:** no se siguen redirecciones; los 429 se registran aparte; las ofertas vacías, los
    destinos no permitidos, las opciones inseguras y los datos fuera de los límites fallan como
    corresponde.
  - **G04:** verifica la asignación al conductor correcto; un 201 y una aceptación no alcanzan si la
    solicitud sigue pendiente o quedó asignada a otro. En la carrera, el 409 de la oferta perdedora
    es el resultado esperado y un 410 cuenta como falla.
  - **G13:** la aceptación y la lectura de ofertas no permiten verificar el estado de la solicitud,
    porque no hay una ruta para consultarla. Por eso el kit bloquea los perfiles de más de 5 VU en
    G13.
- Por indicación de la cátedra, las pruebas de carga se hacen en local: la validación en la nube
  (requisito 5 de la consigna) no se exige.

| Campo | Detalle |
|---|---|
| Responsable/s | Fidanza, Felipe · Jerez, Fabricio E. · Urturi, Renzo O. |
| Módulo | M5 (G04 y G13) |
| Objetivo | Preparar las pruebas de carga del Hito 3 (escenarios de 50, 100, 500 y 1000 VU) |
| Decisiones/acuerdos | Mismo ejecutor para las dos implementaciones, con un adaptador por grupo. Solo cuenta como éxito una asignación verificada. Pruebas en local por indicación de la cátedra |
| Repositorio/issue/PR | G04: PR #7 (https://github.com/FRRe-DS/2026-04-TPI/pull/7); G13: PR #20 (https://github.com/FRRe-DS/2026-13-TPI/pull/20). Branch `devops/load` |
| Evidencia | Suite sintética `devops/k6/load/test_contract.py` en verde en los dos repositorios |
| Resultado | Kit de carga listo para G04; bloqueado en G13 por el flujo de ofertas (ver la entrada siguiente) |
| Dificultad o bloqueo | Los perfiles de alta carga todavía no se ejecutaron. G04 limita a 120 pedidos por minuto por IP para toda la app (`src/main.js:425`): como k6 corre desde una sola IP, desde 50 VU la mayoría de los pedidos va a recibir 429. Hay que acordar con G04 cómo medir sin ese límite |
| Siguiente acción | Pruebas básicas contra M5 local |

### 29/11/2026 - Pruebas básicas de carga contra M5 local

- Se corrieron las pruebas básicas del kit contra M5 levantado en Docker en local:
  - **G04** (`91bf3ad`): 1/1 asignaciones verificadas con 1 VU y 5/5 con 5 VU. En la carrera, la
    aceptación ganadora devolvió 200, la rival 409, y la consulta final confirmó que la asignación
    ganadora quedó guardada. Corridas `g04-smoke-1-receta-ci`, `g04-smoke-5` y `g04-race-1`.
  - **G13** (`3e74159`): en la primera serie, la consulta a M4 devolvió 404 porque el mock no tenía
    una regla para esas coordenadas. Con los datos de prueba corregidos, M4 respondió 200, pero las dos
    corridas con 1 VU terminaron sin ofertas (`poll/no_eligible_offers`): MySQL registró una
    solicitud en `buscando` y cero ofertas en cada una. No hubo aceptación ni verificación final, y no
    se corrió con 5 VU. Corridas `g13-smoke-1` y `g13-smoke-1-diag`.
- **Causa del bloqueo de G13**, verificada en el código de `main` (`1e888d6`): después de la
  búsqueda en M4, ninguna parte de la app llama a `emitir_lote_ofertas`
  (`app/services/ofertas_service.py`), así que nunca se crean ni se envían ofertas. Tampoco existe
  `GET /api/v1/solicitudes/{id}` para verificar la asignación. Es un problema funcional de G13, no
  de la prueba ni de sus métricas.
- Los resultados se guardaron fuera del repositorio (archivos JSON y registros sanitizados), en
  `m5-local-20261129-a6f209/RESULTADOS.md` (primera serie) y `m5-local-20261129-repeat-c72b8e/RESULTADOS.md`
  (segunda serie). No se ejecutaron escenarios de alta carga: estos resultados no miden capacidad.

| Campo | Detalle |
|---|---|
| Responsable/s | Fidanza, Felipe · Jerez, Fabricio E. · Urturi, Renzo O. |
| Módulo | M5 (G04 y G13) |
| Objetivo | Validar el kit de carga con 1 y 5 VU antes de los escenarios de 50 a 1000 VU |
| Decisiones/acuerdos | No se sube la carga hasta que la prueba básica pase completa. En G13 no se publican mediciones que solo comprueben la creación |
| Repositorio/issue/PR | G04: PR #7. G13: PR #20 |
| Evidencia | Corridas de la tabla (resultados fuera del repositorio) |
| Resultado | G04 listo para los escenarios de carga. G13 bloqueado hasta que conecte la generación de ofertas |
| Dificultad o bloqueo | G13: sin generación de ofertas y sin ruta para consultar la solicitud |
| Siguiente acción | Pedirle a G13 que conecte la emisión de ofertas y exponga la consulta de la solicitud; correr los escenarios A-D (50, 100, 500 y 1000 VU) en G04 |

### 29/11/2026 - Integración del kit de carga con las métricas de G04 y RF-5.5 de G13

- Se juntó el trabajo de carga con el del Hito 2 en las branches `devops/load`:
  - **G04:** se incorporó `devops/metricas` (métricas de negocio).
  - **G13:** se incorporaron `main` (con RF-5.3 y RF-5.5) y `devops/docs`.
- La bitácora del kit (`devops/k6/load/bitacora.md`) pasó a la bitácora compartida (esta sección) y
  en su lugar quedó un enlace, para tener una sola bitácora.
- **G04:** se repitieron las pruebas básicas del kit contra la imagen construida con las métricas
  de negocio (`9e2ddee`), en local con Docker, con la base vacía y la app reiniciada entre
  corridas. Se obtuvieron 1/1 asignaciones verificadas con 1 VU y 5/5 con 5 VU, sin 429. En la
  carrera, la aceptación ganadora devolvió 200, la rival 409 y la consulta final confirmó la
  asignación. Las métricas de negocio llegaron a Prometheus con los valores esperados (una
  solicitud creada, asignada y con su oferta aceptada por cada flujo, y la oferta del otro
  conductor cancelada). Las métricas no cambian el resultado del kit.
- **G13:** el 29/11, G13 mergeó aceptar y rechazar (RF-5.5, PR #12, `1e888d6`). La respuesta del
  conductor pasó de `PATCH /api/v1/ofertas/{id}/respuesta` a `POST /api/v1/ofertas/{id}/responder`,
  con el cuerpo que manda M3. Se actualizaron el adaptador de G13 y el servidor falso de
  `test_contract.py` (igual en los dos repositorios). La suite sintética pasa completa en G13 (35
  casos) y en G04 (36 casos, con los de la carrera).
- **Hallazgo para G13:** con RF-5.5 en `main`, la aceptación y el rechazo
  (`app/services/asignacion.py`) todavía no registran métricas. Faltan las ofertas aceptadas y
  rechazadas, las solicitudes asignadas y el tiempo hasta asignar. Hoy G13 solo registra
  solicitudes creadas, solicitudes sin disponibilidad y ofertas vencidas.

| Campo | Detalle |
|---|---|
| Responsable/s | Fidanza, Felipe · Jerez, Fabricio E. · Urturi, Renzo O. |
| Módulo | M5 (G04 y G13) |
| Objetivo | Dejar el kit de carga integrado con lo del Hito 2 y con el `main` actual de cada grupo |
| Decisiones/acuerdos | Una sola bitácora para todo el trabajo DevOps. El kit sigue la API de `main` de cada grupo: si cambia una ruta, se actualiza el adaptador |
| Repositorio/issue/PR | G04: PR #7 (https://github.com/FRRe-DS/2026-04-TPI/pull/7). G13: PR #20 (https://github.com/FRRe-DS/2026-13-TPI/pull/20). Branch `devops/load` |
| Evidencia | Corridas `g04-smoke-1-merge`, `g04-smoke-5-merge` y `g04-race-1-merge` (resúmenes JSON fuera del repositorio). `test_contract.py` en verde en los dos repositorios |
| Resultado | Kit integrado y verificado en G04 con las métricas de negocio. Kit de G13 al día con RF-5.5, a la espera de que G13 genere ofertas |
| Dificultad o bloqueo | G13 sigue sin generar ofertas y sin `GET /api/v1/solicitudes/{id}`; a sus métricas les falta la aceptación |
| Siguiente acción | Mergear PR #7 y #20; pedirle a G13 los cambios pendientes; acordar con G04 el límite de pedidos y correr los escenarios A-D en G04 |

### 29/11/2026 - Límite de pedidos configurable en G04

- G04 limita a 120 pedidos por minuto por IP en toda la app. Como k6 envía todo desde una sola IP,
  en los escenarios de 50 VU en adelante se mediría el límite y no M5.
- Con el OK de G04, el equipo DevOps hizo que el límite se configure por variables de entorno:
  `RATE_LIMIT_MAX` y `RATE_LIMIT_VENTANA_MS`. Son los mismos nombres que ya usaba G04 en
  `src/comun/config.js`; `src/main.js` no las leía. Sin las variables, o con un valor inválido, el
  límite sigue en 120 por minuto.
- Se agregaron a `.env.example`. En el README del kit de carga se indica subir el límite solo en
  la app local de las pruebas, registrar el valor usado en cada corrida y seguir contando los 429
  aparte.
- Verificado con la imagen de la branch: tests unitarios 207/207. `RateLimit-Policy` informa
  `120;w=60` sin las variables, `5;w=60` con `RATE_LIMIT_MAX=5` (desde el quinto pedido
  devuelve 429) y `120;w=60` con un valor inválido.

| Campo | Detalle |
|---|---|
| Responsable/s | Fidanza, Felipe · Jerez, Fabricio E. · Urturi, Renzo O. |
| Módulo | M5 (G04) |
| Objetivo | Que los escenarios de carga midan M5 y no el límite de pedidos |
| Decisiones/acuerdos | G04 aceptó que DevOps haga el cambio. El valor por defecto no cambia; el límite se sube solo en las pruebas de carga locales |
| Repositorio/issue/PR | G04, branch `devops/rate-limit`, PR #9 (https://github.com/FRRe-DS/2026-04-TPI/pull/9) |
| Evidencia | Tests unitarios 207/207; encabezado `RateLimit-Policy` con y sin las variables |
| Resultado | Límite configurable sin cambios para el uso normal de la app |
| Dificultad o bloqueo | Ninguna |
| Siguiente acción | Mergear el PR y correr los escenarios A-D en G04 con el límite subido |

### 29/11/2026 - Escenarios de carga A-D en G04

- Se corrieron los cuatro escenarios obligatorios contra G04 en local, con el kit de carga
  (`devops/k6/load`). La app es la imagen de `main` (`1521369`) en Docker, con MySQL 8.4, WireMock
  y otel-lgtm. El generador es k6 v2.4.0 nativo en Windows. Todo corre en la misma notebook: Intel
  i7-1255U (10 núcleos, 12 hilos), 15,7 GB de RAM y Docker Desktop con 12 CPU y 7,6 GB.
- Condiciones iguales en las cuatro corridas, para poder compararlas:
  - perfil de ciclo cerrado del kit: 1 minuto de subida, 5 sostenidos y 1 de bajada;
  - antes de cada corrida, datos de prueba nuevos, base vacía y app reiniciada;
  - `RATE_LIMIT_MAX` subido a 1.000.000 por minuto;
  - pool de MySQL de G04 en su valor por defecto (`DB_CONNECTION_LIMIT=5`);
  - WireMock sin historial de pedidos;
  - corte de cada pedido HTTP en 10 s (el kit usa 2 s por defecto);
  - 60 s de espera antes de la foto de la base;
  - una sola implementación a la vez: los contenedores de G13 se apagaron.
- Decisión: se subió el corte de 2 s a 10 s porque con 2 s toda respuesta lenta contaba como error
  y el p95 quedaba clavado en 2.001 ms, sin mostrar cuánto se degradaba la app.
- La primera corrida de 50 VU no sirvió: la notebook estaba a batería y Windows la suspendió a los
  3 minutos 45 segundos (evento 506 de Kernel-Power, "Austerity Battery Drain Budget Exceeded").
  Volvió 3 horas después. Se conserva como evidencia (`g04-A-50vu-invalida-suspension`). Desde ahí
  el script no arranca si la notebook está a batería y la mantiene despierta mientras corre.

| Escenario | Asignaciones verificadas | RPS | % errores HTTP | HTTP p50 / p95 / p99 (ms) | Hasta la oferta p50 / p95 (ms) | CPU app máx / prom | CPU MySQL máx | CPU máquina prom / máx | CPU k6 máx | Dobles asignaciones |
|---|---|---|---|---|---|---|---|---|---|---|
| A · 50 VU | 2.265 de 2.265 (100 %) | 31,3 | 0 % | 362 / 2.357 / 3.715 | 350 / 806 | 162 % / 87 % | 85 % | 58 % / 87 % | 1,0 % | 0 |
| B · 100 VU | 2.403 de 2.403 (100 %) | 38,2 | 0 % | 1.047 / 5.787 / 6.712 | 1.033 / 1.460 | 222 % / 105 % | 100 % | 64 % / 85 % | 1,2 % | 0 |
| C · 500 VU | 67 de 33.355 (0,2 %) | 84,5 | 91,9 % | 5.096 / 6.392 / 6.945 | 3.111 / 4.230 | 194 % / 120 % | 63 % | 74 % / 88 % | 3,7 % | 0 |
| D · 1000 VU | 0 de 37.506 (0 %) | 87,3 | 98,5 % | 9.997 / 10.001 / 10.022 | 2.807 / 4.276 | 175 % / 120 % | 60 % | 79 % / 93 % | 7,9 % | 0 |

El CPU de los contenedores se expresa como en `docker stats`: 100 % equivale a un núcleo. En la
columna "Asignaciones verificadas", la segunda cifra es el total de iteraciones de k6. "Hasta la
oferta" es el tiempo desde la creación de la solicitud hasta que la oferta se puede consultar.

- **Comportamiento:**
  - Con 50 y 100 VU, todos los flujos terminan en una asignación verificada. Pero al duplicar los
    usuarios, las asignaciones crecen solo un 6 % y las latencias se triplican: el rendimiento se
    estanca en unos 5,7 flujos por segundo.
  - Con 500 VU la app colapsa: el 92 % de los pedidos recibe 500, casi todos al crear la solicitud.
  - Con 1000 VU no se verifica ninguna asignación, y la mediana de los pedidos llega al corte de
    10 s. La base registró 935 solicitudes, aunque k6 vio 151 creaciones: las demás se crearon,
    pero la respuesta llegó después del corte.
  - La meta de RNF-16 (p95 desde la creación hasta la oferta por debajo de 2 s) se cumple con 50 y
    100 VU y se pierde con 500 VU.
- **Asignación única (RNF-08):** en las cinco corridas válidas no hubo ninguna solicitud con más de
  una oferta aceptada.
- **Cuello de botella, con evidencia:**
  1. *Proceso único de Node saturado.* La utilización del event loop (`nodejs_eventloop_utilization`)
     ya es de 0,96 con 50 VU y llega a 1,00 con 500 VU.
  2. *Pool de 5 conexiones a MySQL.* La traza `a90d0b677fd745fb803bcdfe9ee7a395` de un flujo con
     50 VU muestra:
     - llamadas a los mocks de unos 7 ms;
     - consultas simples a la base de entre 300 y 700 ms;
     - unos 300 ms solo para abrir cada transacción.

     Con 500 y 1000 VU, la app registra 33.230 y 29.233 errores "Transaction API error: Unable to
     start a transaction in the given time" (Prisma corta la espera de una conexión a los 2 s). Con
     1000 VU aparece además "pool timeout: failed to retrieve a connection from pool after 10002ms".
     MySQL no es el límite: su CPU máxima baja de 100 % con 100 VU a 63 % con 500 VU.
- **Experimento: C con 20 conexiones** (`DB_CONNECTION_LIMIT=20`, sin tocar código):
  - las creaciones con éxito suben de 759 a 3.070 y los errores HTTP bajan de 92 % a 74 %;
  - las asignaciones verificadas no cambian (65 contra 67) y sigue el error de la transacción
    (28.968);
  - la demora p99 del event loop pasa de 74 ms a 221 ms.

  Más conexiones dejan entrar más trabajo, pero el proceso único no da abasto. Subir solo el pool
  no alcanza.
- **El generador no limita:** k6 usó como máximo el 7,9 % de la CPU de la máquina. Pero con
  1000 VU la máquina llegó al 93 %, porque la app, MySQL, los mocks, otel-lgtm y el navegador
  comparten los mismos núcleos. Es una limitación de medir todo en una sola máquina.
- **Otros hallazgos:**
  - La aceptación (`POST /api/v1/offers/:offerId/driver-response`) es la ruta más lenta: p50 de
    2,0 s y p95 de 4,7 s con 50 VU. Espera los avisos posteriores a la asignación (M6, M4), y
    algunos se pasan del plazo de 3 s.
  - En la sobrecarga, las ofertas vencen antes de que se puedan aceptar y las búsquedas se agotan:
    con 500 VU hubo 690 ofertas vencidas y 390 solicitudes sin disponibilidad.
- **Mejoras recomendadas a G04**, para acordar con el grupo:
  - correr varias instancias de la app (el job de vencimientos ya está preparado para varias
    instancias) y subir el pool junto con ellas;
  - responder 503 con `Retry-After` cuando no hay conexión, en vez de 500;
  - revisar cuánto esperan las transacciones de Prisma (`maxWait`);
  - sacar los avisos posteriores a la asignación del camino de la respuesta al conductor.

| Campo | Detalle |
|---|---|
| Responsable/s | Fidanza, Felipe · Jerez, Fabricio E. · Urturi, Renzo O. |
| Módulo | M5 (G04) |
| Objetivo | Correr los escenarios A-D (50, 100, 500 y 1000 VU) en G04 e identificar límites y cuellos de botella |
| Decisiones/acuerdos | Pruebas en local por indicación de la cátedra. Condiciones iguales en todas las corridas, con el corte de los pedidos en 10 s. Una implementación por vez. Experimento adicional con 20 conexiones |
| Repositorio/issue/PR | G04, `main` (`1521369`); kit `devops/k6/load`. Reportes y scripts: branch `devops/reportes-carga`, PR #10 (https://github.com/FRRe-DS/2026-04-TPI/pull/10) |
| Evidencia | `devops/k6/load/reportes/` de G04: una carpeta por corrida (`summary.json`, `docker-stats.csv`, `host.csv`, `db-y-logs.txt`, `entorno.txt` y errores de la app) y el análisis en `reportes/README.md`. Procedimiento para repetirlas en `devops/k6/load/local/`. Traza `a90d0b677fd745fb803bcdfe9ee7a395` en Tempo y métricas del event loop en Prometheus (otel-lgtm local) |
| Resultado | Límite observado: unos 5,7 flujos por segundo y colapso entre 100 y 500 VU. Asignación única sostenida en todas las corridas |
| Dificultad o bloqueo | Una corrida perdida por la suspensión de Windows con batería. Todo corre en una sola máquina, que llega al 93 % de CPU con 1000 VU |
| Siguiente acción | Mergear el PR de los reportes; pasarle a G04 los hallazgos y las mejoras; correr G13 cuando genere ofertas |

### 29/11/2026 - Mocks y E2E de G04 al día con el contrato M5 v1.5.3

- El E2E de G04 empezó a fallar, también en el PR #10, que solo agrega reportes. Se reprodujo en
  local y la causa está en `main`: G04 adaptó las integraciones a su contrato M5 v1.5.3
  (`d4ff529`, `docs/openapi-m5-actualizado-v1.5.3.yml`), y los mocks y el E2E de DevOps esperaban
  las rutas anteriores:

| Módulo | Antes | Desde v1.5.3 |
|---|---|---|
| M4, reserva | `POST /api/v1/conductores/{id}/reserva` con `estado_temporal` | `POST /reserva` con `{ conductor_id }` |
| M4, liberación | La misma ruta de la reserva, con `LIBERADO` | `POST /api/v1/liberacion` con `{ conductor_id, solicitud_id }` (ruta provisoria, "a acordar con M4") |
| M3, ofertas | Una oferta por conductor a `POST /api/v1/integration/m5/offers` | Un lote por tanda a `POST /api/v1/solicitudes/ofertas/lotes` |
| M3, vehículo | `POST /api/v1/integration/drivers/dispatch-info` | `GET /api/v1/conductores/{id}/estado` (`id_vehiculo_activo`) |

- Se actualizaron los mocks:
  - `m4-reserva.json`, `m3-enviar-ofertas.json` y los nuevos `m4-liberacion.json` y
    `m3-estado-conductor.json`;
  - se quitó `m3-datos-despacho.json`, que ya no usa nadie.
- Se actualizó el E2E:
  - la reserva se cuenta por conductor, porque ya no lleva la solicitud;
  - el lote de M3 se verifica por contenido, con una oferta por candidato (nueva función
    `cuerpos()` en `devops/k6/lib/mocks.js`);
  - se agregó una verificación de que M5 libera en M4 a los conductores reservados al cerrar la
    solicitud.
- La respuesta a M3 (`POST /api/v1/offers/{id}/driver-response`) no cambió: sigue siendo
  `ACCEPTED` con `tripId`.
- **Hallazgo para G04**, error funcional introducido en `d4ff529`. Al aceptar, M5 da de alta el
  viaje en M6 con `requestId` = `solicitud_id` (`src/asignacion/notificaciones.js`). Pero la
  solicitud se guarda con un `requestIdM6` aleatorio (`src/main.js:579` y `src/main.js:694`), y
  `actualizarViajeM6` busca la solicitud por ese valor (`src/main.js:205`). No la encuentra, el
  viaje no se guarda ("No se pudo guardar el viaje creado por M6") y la aceptación responde 503
  a M3.
- Verificación:
  - contra `main` de G04 con los mocks nuevos, el despacho completo pasa (reserva, lote a M3 y
    ofertas) y solo fallan las 2 verificaciones de la aceptación, por el 503;
  - con un parche local que no se subió a ningún repo (`actualizarViajeM6` sin filtrar por
    `requestIdM6`), el E2E pasa completo: 36 de 36 verificaciones.

| Campo | Detalle |
|---|---|
| Responsable/s | Fidanza, Felipe · Jerez, Fabricio E. · Urturi, Renzo O. |
| Módulo | M5 (G04) |
| Objetivo | Volver a tener el E2E de G04 en verde después del cambio de contrato de G04 |
| Decisiones/acuerdos | Los mocks siguen el contrato M5 v1.5.3 de G04, incluida la ruta provisoria de la liberación. El error funcional lo corrige G04 (política de tests rotos: después de la línea base, una regresión es un issue para el grupo) |
| Repositorio/issue/PR | G04, branch `devops/contrato-v153`, PR #11 (https://github.com/FRRe-DS/2026-04-TPI/pull/11); issue a G04 por el `requestIdM6` |
| Evidencia | E2E local contra `main` (`d4ff529`): 27 de 29 verificaciones, con la aceptación en 503. Con el parche local: 36 de 36 |
| Resultado | Mocks y E2E al día con el contrato v1.5.3. El E2E sigue en rojo hasta que G04 corrija el `requestIdM6` |
| Dificultad o bloqueo | La aceptación de G04 responde 503 en `main`. Bloquea el E2E y el kit de carga de G04 |
| Siguiente acción | Mergear el PR, abrir el issue a G04 y llevar los mocks a G13 para que sigan iguales en los dos repos |

### 29/11/2026 - Cierre de los hitos 2 y 3 e informe final

- La entrega es una sola, el 30/11/2026, con los hitos 2 y 3 juntos. Se redactó el informe final
  (`devops/informe-final.md`, igual en los dos repositorios), con:
  - la entrega técnica por repositorio;
  - las tres métricas propias y su justificación;
  - los diagnósticos con trazas;
  - la tabla comparativa de 50, 100, 500 y 1000 VU de G04, con las métricas del módulo en cada
    escenario;
  - el análisis, las mejoras recomendadas y las limitaciones;
  - el impedimento de G13 y los aportes a Desarrollo.
- **Hito 2, estado final:**
  - CI en `main` de los dos repositorios: build, unitarios con JUnit, E2E con k6, CodeQL con
    Quality Gate, gitleaks y Docker;
  - OpenTelemetry con métricas, trazas y logs verificados en cada ejecución;
  - tablero de 17 paneles en Grafana Cloud con selector G04/G13;
  - las tres métricas de negocio, completas en G04 y parciales en G13.
- **Hito 3, estado final:**
  - G04: los cuatro escenarios corridos, con reportes reproducibles en el repositorio, y el
    cuello de botella identificado con trazas y métricas (proceso único y pool de 5 conexiones);
  - G13: el kit está listo, pero los escenarios no se pudieron correr porque la app no emite
    ofertas (impedimento registrado el 29/11);
  - la validación en la nube no se exige, por indicación de la cátedra.
- **Cómo queda el CI de G04:** el E2E está en rojo por el error del `requestIdM6` (entrada
  anterior), y el job `secrets` por los secretos sin rotar de `.env.example`. Las dos cosas son de
  G04 y están informadas.

| Campo | Detalle |
|---|---|
| Responsable/s | Fidanza, Felipe · Jerez, Fabricio E. · Urturi, Renzo O. |
| Módulo | M5 (G04 y G13) |
| Objetivo | Cerrar los hitos 2 y 3 y dejar el informe final |
| Decisiones/acuerdos | Una sola entrega con los dos hitos. Lo que depende de los grupos (G13 sin ofertas, el `requestIdM6` de G04, los secretos de G04) se documenta como impedimento, con evidencia |
| Repositorio/issue/PR | `devops/informe-final.md` y esta bitácora en los dos repositorios (PR de cierre en G04 y en G13) |
| Evidencia | Informe final; reportes de carga en `devops/k6/load/reportes/` de G04; ejecuciones del CI y tablero en Grafana Cloud, que se muestran en vivo |
| Resultado | Entregables técnicos en `main` de los dos repositorios e informe final redactado |
| Dificultad o bloqueo | G13 sin emisión de ofertas; aceptación de G04 con 503 desde el contrato v1.5.3 |
| Siguiente acción | Correr el workflow de telemetría antes de presentar; presentación y coloquio el 30/11 |
