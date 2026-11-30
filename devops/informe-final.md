# Informe final · Staff DevOps de M5 (Solicitud y Despacho)

TP Integrador DevOps UTN-FRRe 2026 · Grupo 5 "DevOss V2": Fidanza, Felipe · Jerez, Fabricio E. ·
Urturi, Renzo O. · 30/11/2026

El equipo DevOps sumó capacidades operativas sobre las dos implementaciones de M5:

- **G04:** Node, Express y Prisma (consorcio A), repositorio
  https://github.com/FRRe-DS/2026-04-TPI.
- **G13:** Python, FastAPI y SQLAlchemy (consorcio B), repositorio
  https://github.com/FRRe-DS/2026-13-TPI.

Las dos se gestionaron con un mismo contrato: `devops/contrato-devops-m5.md`. Todos los cambios
entraron por pull request a los repositorios de los grupos. El detalle cronológico, con
evidencias, está en la bitácora (`devops/bitacora.md`, igual en los dos repositorios).

## 1. Entrega técnica

| Qué | G04 | G13 |
|---|---|---|
| CI (build, unitarios, E2E, SAST, secretos, Docker) | `.github/workflows/ci.yml` · PR #1, #2, #5 y #11 | `.github/workflows/ci.yml` · PR #14 y #18 |
| Tests unitarios en el CI | 207 tests (`node --test`, reporte JUnit) | `pytest`, reporte JUnit |
| E2E de un flujo de despacho | `devops/k6/e2e.js`: 36 verificaciones (crear, ofertar, aceptación simultánea, viaje en M6, aviso a M8, cancelación) | `devops/k6/e2e.js`: 45 verificaciones (creación, validaciones, M4 caído) |
| SAST | CodeQL `security-extended` con Quality Gate (`devops/ci/sarif_gate.py`, bloquea las alertas altas y críticas) | Igual |
| Mocks de M1-M8 para el CI y la carga | `devops/mocks/` (WireMock), los mismos archivos en los dos repositorios | Igual |
| OpenTelemetry | `devops/otel/telemetria.cjs` (SDK de Node) · PR #3 | `opentelemetry-instrument` en el `Dockerfile` · PR #16 |
| Métricas de negocio | `src/comun/metricas.js`, armado por DevOps con el acuerdo de G04 · PR #7 | `app/observability/metricas.py`, hecho por G13 (su PR #21) |
| Tablero | `devops/tablero-m5.json` (17 paneles, selector G04/G13) · PR #4 | Igual · PR #17 |
| Envío a Grafana Cloud | `.github/workflows/telemetria-cloud.yml` · PR #4 | Igual · PR #17 |
| Kit de carga k6 | `devops/k6/load/` · PR #7 | `devops/k6/load/` · PR #20 |
| Escenarios A-D y reportes | `devops/k6/load/reportes/` y `devops/k6/load/local/` · PR #10 | `devops/k6/load/reportes/` y `devops/k6/load/local/` · branch `devops/carga-g13` (§4) |
| Límite de pedidos configurable | `RATE_LIMIT_MAX` · PR #9 | No tiene límite de pedidos |

**Entorno.** Por indicación de la cátedra, las pruebas se hicieron en local: la validación en la
nube (requisito 5) no se exigió. La app, MySQL 8.4, WireMock y otel-lgtm corrieron en Docker, y
el generador k6 v2.4.0 en Windows, todo en la misma notebook (Intel i7-1255U, 15,7 GB). La
telemetría de los workflows se envía a Grafana Cloud Free (región `prod-sa-east-1`).

## 2. Observabilidad

**Contrato común.** G04 y G13 exportan:
- las mismas señales (métricas, trazas y logs), con la misma identidad (`service.name` `m5-g04` /
  `m5-g13` y `m5.impl`);
- los mismos endpoints de salud (`/health` y `/health/ready`);
- las mismas métricas de negocio.

Por eso un único tablero, con un selector G04/G13, compara las dos implementaciones. El CI
verifica en cada ejecución que lleguen métricas, trazas y logs (`devops/ci/verificar_telemetria.py`).

**Las tres métricas propias del módulo:**

| # | Métrica | Qué mide | Por qué sirve |
|---|---|---|---|
| 1 | Tiempo hasta la asignación (`m5.solicitud.tiempo_asignacion`, histograma en s) | Desde que M5 registra la solicitud hasta que queda asignada; p50 y p95 | Es la espera que percibe el cliente y el resultado de todo el despacho. Si sube, las trazas muestran en qué tramo se fue el tiempo |
| 2 | Tasa de asignación (`m5.solicitudes.cerradas` por `resultado`, y `m5.solicitudes.creadas`) | De las solicitudes que terminaron, qué parte quedó asignada, sin disponibilidad o cancelada. También da las solicitudes por minuto | Dice si M5 cumple su función. Con mocks que siempre tienen conductores, una baja es una falla del sistema y no falta de conductores |
| 3 | Desenlace de las ofertas (`m5.ofertas.finalizadas` por `resultado`) | Ofertas aceptadas, rechazadas, vencidas o canceladas; tasa de aceptación | Mide la parte propia de M5 (ofertas con vencimiento). Que suban las vencidas sin cambiar el comportamiento de los conductores es una señal directa de saturación |

**Diagnóstico con trazas y logs.** Hay dos casos para mostrar:
- **Aceptación simultánea (E2E de G04).** La traza de la oferta ganadora termina en commit
  (57 spans, 200) y la de la perdedora en rollback (17 spans, 409). Así se ve RNF-08 en
  funcionamiento.
- **Lentitud bajo carga.** La traza `a90d0b677fd745fb803bcdfe9ee7a395` (G04, 50 VU) muestra:
  - llamadas a los mocks de unos 7 ms;
  - consultas simples a MySQL de entre 300 y 700 ms;
  - unos 300 ms solo para abrir cada transacción.

  Eso llevó al cuello de botella del §3. Los logs tienen el mismo `trace_id`, así que se puede
  pasar de un error en Loki a su traza en Tempo.

## 3. Rendimiento de G04 con k6

**Escenario.** Cada usuario virtual (VU) recorre el flujo real del módulo:
1. crea una solicitud;
2. espera la oferta;
3. después de 2 a 5 s (el tiempo de un conductor), la acepta;
4. verifica que la asignación quedó guardada.

Solo cuenta como éxito una asignación verificada.

**Perfil.** Ciclo cerrado: 1 minuto de subida, 5 sostenidos y 1 de bajada.

**Condiciones iguales en todas las corridas:**
- datos de prueba nuevos, base vacía y app reiniciada;
- límite de pedidos subido (`RATE_LIMIT_MAX`), porque k6 sale de una sola IP;
- pool de MySQL de G04 en su valor por defecto (5 conexiones);
- corte de cada pedido HTTP en 10 s;
- una implementación a la vez.

Reportes por corrida y procedimiento para repetirlas: `devops/k6/load/reportes/` de G04.

| Escenario | Asignaciones verificadas | Pedidos por segundo | % errores HTTP | HTTP p50 / p95 / p99 (ms) | Hasta la oferta p95 (ms) | CPU app máx | CPU MySQL máx | CPU de k6 máx |
|---|---|---|---|---|---|---|---|---|
| A · 50 VU | 2.265 de 2.265 (100 %) | 31,3 | 0 % | 362 / 2.357 / 3.715 | 806 | 162 % | 85 % | 1,0 % |
| B · 100 VU | 2.403 de 2.403 (100 %) | 38,2 | 0 % | 1.047 / 5.787 / 6.712 | 1.460 | 222 % | 100 % | 1,2 % |
| C · 500 VU | 67 de 33.355 (0,2 %) | 84,5 | 91,9 % | 5.096 / 6.392 / 6.945 | 4.230 | 194 % | 63 % | 3,7 % |
| D · 1000 VU | 0 de 37.506 (0 %) | 87,3 | 98,5 % | 9.997 / 10.001 / 10.022 | 4.276 | 175 % | 60 % | 7,9 % |

La CPU de los contenedores se mide como en `docker stats` (100 % = un núcleo). La de k6 se mide
sobre toda la máquina.

**Las métricas del módulo en cada escenario.** Cantidades de la base al final de cada corrida;
percentiles de Prometheus.

| Escenario | Tiempo hasta la asignación p50 / p95 | Tasa de asignación | Tasa de aceptación de ofertas | Solicitudes sin terminar al final |
|---|---|---|---|---|
| A · 50 VU | 6,4 / 9,7 s | 100 % (2.265 de 2.265) | 100 % (0 vencidas) | 0 |
| B · 100 VU | 9,0 / 14,4 s | 100 % (2.403 de 2.403) | 100 % (0 vencidas) | 0 |
| C · 500 VU | 9,1 / 14,4 s | 20 % (97 de 487; 390 sin disponibilidad) | 12 % (97 aceptadas, 690 vencidas) | 272 en búsqueda |
| D · 1000 VU | sin datos (4 asignadas) | 1 % (4 de 334) | 1 % (4 aceptadas, 560 vencidas) | 601 en búsqueda |

El tiempo hasta la asignación incluye los 2 a 5 s que tarda el conductor simulado: el resto es
demora de M5.

**Análisis:**
- **Latencia y rendimiento.** Hasta 100 VU todos los flujos terminan bien. Pero al duplicar los
  usuarios, las asignaciones crecen solo un 6 % y la latencia HTTP se triplica: el rendimiento se
  estanca en unos 5,7 flujos por segundo.
- **Colapso.** Con 500 VU la app colapsa: el 92 % de los pedidos recibe 500, casi todos al crear
  la solicitud. Con 1000 VU la mediana llega al corte de 10 s.
- **Métricas del módulo.** La tasa de asignación baja de 100 % a 20 % y a 1 %, y las ofertas
  vencidas pasan de 0 a cientos: las respuestas de los conductores llegan tarde porque M5 está
  saturado.
- **RNF-16** (oferta en menos de 2 s, p95): se cumple con 50 y 100 VU y se pierde con 500.
- **RNF-08** (asignación única): 0 dobles asignaciones en todas las corridas, incluso con la app
  colapsada.
- **Cuello de botella:**
  1. *Proceso único de Node.* G04 corre en un solo proceso, y la utilización de su event loop ya es
     0,96 con 50 VU (1,00 con 500).
  2. *Pool de 5 conexiones.* Bajo carga, las transacciones esperan una conexión más de los 2 s que
     permite Prisma y fallan: más de 29.000 errores "Unable to start a transaction in the given
     time" con 500 y 1000 VU.
  3. *MySQL no es el límite:* su CPU baja de 100 % a 63 %.
- **Experimento: el mismo C con 20 conexiones.** Las creaciones con éxito pasan de 759 a 3.070 y
  los errores HTTP bajan de 92 % a 74 %. Pero las asignaciones verificadas no cambian (65), porque
  el proceso sigue saturado. Subir solo el pool no alcanza.
- **El generador no limita:** k6 usó como máximo el 7,9 % de la CPU.

Las mejoras que surgen de estos resultados están en el §6.

**Limitaciones:**
- Todo corre en una sola máquina, que con 1000 VU llega al 93 % de CPU.
- Los mocks responden en milisegundos: con los módulos reales, la latencia sería mayor.
- La primera corrida de 50 VU se invalidó porque Windows suspendió la notebook a batería. Se
  conserva como evidencia y se repitió con el cargador conectado.

## 4. Rendimiento de G13 con k6

G13 tiene CI completo y OpenTelemetry, y su tablero funciona. Desde el 30/11 registra las tres
métricas de negocio completas.

Hasta el 29/11 los escenarios no se podían correr: la app no creaba ofertas (nadie llamaba a
`emitir_lote_ofertas`) y no existía `GET /api/v1/solicitudes/{id}` para verificar la asignación.
El 30/11 a la mañana G13 lo resolvió (PR #26 y #27). Ese mismo día se corrieron los cuatro
escenarios, con el mismo escenario, perfil y condiciones que en G04 (§3), sobre `main`
(`7511d6d`). Reportes y procedimiento: `devops/k6/load/reportes/` de G13.

| Escenario | Asignaciones verificadas | Pedidos por segundo | % errores HTTP | HTTP p50 / p95 (ms) | Hasta la oferta p95 (ms) | CPU app prom | CPU MySQL máx | CPU de k6 máx |
|---|---|---|---|---|---|---|---|---|
| A · 50 VU | 113 de 1.808 (6,2 %) | 5,8 | 70,4 % | 9.999 / 10.000 | 2.787 | 51 % | 38 % | 0,8 % |
| B · 100 VU | 29 de 3.618 (0,8 %) | 9,1 | 93,5 % | 9.999 / 10.000 | 7.943 | 22 % | 43 % | 1,0 % |
| C · 500 VU | 0 de 18.228 (0 %) | 42,6 | 99,8 % | 9.999 / 10.000 | 8.001 | 26 % | 30 % | 4,0 % |
| D · 1000 VU | 0 de 36.482 (0 %) | 84,9 | 99,96 % | 9.999 / 10.000 | 8.001 | 46 % | 28 % | 7,9 % |
| A con el arreglo (experimento) | 1.303 de 1.332 (97,8 %) | 17,5 | 0,4 % | 1.557 / 3.677 | 2.825 | 504 % | 43 % | 0,8 % |

**Las métricas del módulo en cada escenario** (base al final de cada corrida):

| Escenario | Tiempo hasta la asignación p50 / p95 | Tasa de asignación (sobre las cerradas) | Tasa de aceptación de ofertas | Solicitudes sin terminar al final |
|---|---|---|---|---|
| A · 50 VU | 6,0 / 9,6 s | 100 % (115 de 115) | 75 % (115 aceptadas, 38 vencidas) | 64 de 179 |
| B · 100 VU | sin datos | 100 % (33 de 33) | 54 % (33 aceptadas, 28 vencidas) | 60 de 93 |
| C · 500 VU | sin asignaciones | ninguna cerrada | 0 % (10 vencidas) | 41 de 41 |
| D · 1000 VU | sin asignaciones | ninguna cerrada | sin ofertas terminadas | 40 de 40 |
| A con el arreglo | 8,9 / 14,3 s | 100 % (1.303 de 1.303) | 96 % (1.303 aceptadas, 58 vencidas) | 29 de 1.332 |

Ninguna solicitud terminó sin disponibilidad ni cancelada: en G13 la degradación no se ve en la
tasa de asignación sino en las solicitudes que quedan sin terminar y en las ofertas que vencen.
El tiempo hasta la asignación incluye los 2 a 5 s que tarda el conductor simulado.

**Análisis:**
- **G13 colapsa desde 50 VU, pero no por falta de capacidad.** Con 100 VU la app usaba el 1 % de
  CPU, y MySQL y los mocks estaban casi sin uso. En 7 minutos de A, la base registró solo 179
  solicitudes, aunque k6 intentó 1.808 flujos.
- **Las conexiones a la base quedan retenidas.** Las 15 conexiones del pool estaban tomadas, con
  la transacción abierta y sin consultas, y la app registró cientos de errores
  `QueuePool limit of size 5 overflow 10 reached`. Una traza muestra un `POST /solicitudes` que
  esperó 290 s en cola y después 30 s una conexión. Un volcado de los hilos de la app (py-spy)
  muestra los 40 hilos esperando una conexión y ninguno usando la base.
- **Causa** (`app/main.py:242`): la sesión de `crear_solicitud` se cierra recién después de la
  búsqueda en segundo plano, y esa búsqueda necesita una segunda conexión. Con 15 creaciones
  simultáneas, todas las conexiones esperan a su propia búsqueda, y nada avanza hasta que vencen
  los 30 s de espera del pool.
- **Experimento:** en una copia descartable se cambió solo esa línea por
  `Depends(obtener_db, scope="function")`, que cierra la sesión antes de responder. Con 50 VU las
  asignaciones pasan de 6 % a 98 % y desaparecen los errores del pool. El límite pasa a ser la CPU
  del único proceso de uvicorn.
- **RNF-08:** 0 dobles asignaciones en todas las corridas. **RNF-16** no se cumple ni con 50 VU
  (p95 de 2,8 s hasta la oferta).

**Comparación con G04** (mismas condiciones): G04 sostiene 100 VU con el 100 % de las
asignaciones y colapsa con 500 por saturación real (un proceso de Node y 5 conexiones). G13 colapsa
ya con 50 VU por un error de manejo de sesiones que se corrige con una línea. Con el arreglo, G13
completa 1.303 flujos en el escenario A, contra 2.265 de G04.

Las mejoras que surgen de estos resultados están en el §7.

## 5. Aportes a Desarrollo

Los defectos funcionales se documentaron para el grupo dueño, con archivo y línea. Solo se
corrigieron por PR cuando el grupo dio su acuerdo.

- **G04, el despacho no asignaba** (28/11). El E2E detectó que la solicitud nunca pasaba a
  `buscando`. G04 lo corrigió en `050ebda`.
- **G04, aceptación con 503 desde el contrato v1.5.3** (29/11):
  - el viaje se da de alta en M6 con `requestId` = `solicitud_id`, pero la solicitud se guarda con
    un `requestIdM6` aleatorio (`src/main.js:579` y `src/main.js:694`);
  - `actualizarViajeM6` la busca por ese valor (`src/main.js:205`) y no la encuentra.

  Con un parche local, el E2E pasa completo (36 de 36). Se le pasa a G04 para que lo corrija.
- **G04, secretos reales en `.env.example`.** Los detecta el job `secrets` (gitleaks); hay que
  rotarlos.
- **G13, sin emisión de ofertas y sin consulta de la solicitud** (29/11). G13 lo resolvió el 30/11
  (PR #26 y #27) y completó sus métricas de negocio.
- **G13, conexiones retenidas bajo carga** (30/11). Las pruebas de carga mostraron que la app se
  traba desde 50 VU por el manejo de sesiones en `crear_solicitud` (§4). El arreglo de una línea
  se comprobó en una copia descartable y se le pasa a G13.
- **Los dos:** la cancelación leía el estado y escribía sin condición (race condition). G04 lo
  corrigió con una actualización condicional.

## 6. Recomendaciones para G04

Están ordenadas por prioridad. Las dos primeras afectan el funcionamiento actual; las demás hacen
falta para que M5 soporte más carga. Todas salen de lo que mostraron el CI y las pruebas de carga.

**Para corregir ya**

1. **La aceptación responde 503.** Desde el cambio al contrato v1.5.3 (`d4ff529`), M5 crea el
   viaje en M6 con el id de la solicitud, pero después lo busca por otro valor (`requestIdM6`,
   `src/main.js:205`) y no lo encuentra. El conductor acepta, pero M3 recibe un error y el viaje
   no queda guardado. *Qué hacer:* buscar la solicitud por su id, o guardar como `requestIdM6` el
   mismo id que se manda a M6. Es un cambio de una línea: con él, el E2E pasa completo (36 de 36).
2. **Secretos reales en los `.env.example`.** Las claves de Keycloak de `.env.example` y
   `front/.env.example` están en el repositorio y en su historial. *Qué hacer:* cambiarlas en
   Keycloak (las actuales hay que darlas por expuestas), dejar valores de ejemplo en los
   `.env.example` y cargar las reales solo en el `.env` de cada máquina o en los secretos del
   entorno. Con eso, el job `secrets` del CI pasa a verde.

**Para soportar más carga**

3. **Más de una instancia de la app.** M5 corre en un solo proceso de Node, que con 50 usuarios
   simultáneos ya está ocupado el 96 % del tiempo. Por eso, al pasar de 50 a 100 usuarios, las
   asignaciones casi no crecen y las demoras se triplican. *Qué hacer:* levantar de 2 a 4 copias
   de la app detrás de un balanceador (por ejemplo, réplicas en Docker Compose). El job de
   vencimientos ya está preparado para correr en varias instancias.
4. **Conexiones a la base en proporción.** Cada instancia usa 5 conexiones a MySQL
   (`DB_CONNECTION_LIMIT`). Bajo carga, los pedidos esperan una conexión libre más de los 2 s que
   permite Prisma y fallan. Subir solo las conexiones no alcanza: con 20 entraron más solicitudes,
   pero las asignaciones no mejoraron porque el proceso seguía saturado. *Qué hacer:* subirlas
   junto con las instancias (por ejemplo, 10 por instancia) sin pasar el máximo de MySQL, y
   revisar cuánto espera una transacción por su conexión (`maxWait`).
5. **Responder 503 en vez de 500 cuando la app está saturada.** Hoy, cuando no hay una conexión
   libre, la app responde 500, como si fuera un error de programación. Con 503 y `Retry-After`,
   M3 y el frontend saben que pueden reintentar, y en el tablero se distingue la saturación de un
   error real.
6. **Responder al conductor sin esperar los avisos que no hacen falta.** La aceptación es la ruta
   más lenta: con 50 usuarios, la mitad tarda 2 s o más y el 5 % más de 4,7 s. Después de
   asignar, M5 espera uno tras otro los avisos a M8, M3, M6, M4 y M9, cada uno con hasta 3 s de
   espera. Para responderle a M3 solo hacen falta el vehículo (M3) y el viaje (M6). *Qué hacer:*
   mandar la liberación en M4 y los avisos a M8 y M9 después de responder, o en paralelo.

**Para trabajar mejor con el CI**

7. **Abrir un PR y esperar el CI antes de mergear a `main`.** El E2E marcó el error del punto 1
   apenas llegó a `main`; en un PR se habría visto antes del merge. También conviene avisarnos de
   los cambios de contrato, para actualizar los mocks a tiempo: los dos cambios de rutas rompieron
   el E2E.
8. **Un test inestable.** `tests/comun/clienteHttp.test.js:71` mide un tiempo de espera y a veces
   falla cuando la suite corre en paralelo. Conviene darle más margen, para que un rojo en el CI
   siempre signifique un error real.

## 7. Recomendaciones para G13

Están ordenadas por prioridad. La primera es la que más pesa: sin ella, la app se traba con pocos
usuarios simultáneos. Las demás hacen falta para que M5 soporte más carga o para cerrar un hueco
de seguridad. Todas salen de lo que mostraron las pruebas de carga y la revisión del código.

**Para corregir ya**

1. **La app se traba desde 50 usuarios simultáneos.** Al crear una solicitud, la conexión a la
   base queda tomada hasta que termina la búsqueda de conductores en segundo plano, y esa búsqueda
   necesita otra conexión. Con 15 solicitudes creadas a la vez, todas las conexiones quedan
   esperando y nada avanza durante 30 s. Por eso, con 50 usuarios solo el 6 % de los viajes llega
   a asignarse. *Qué hacer:* en `crear_solicitud` (`app/main.py:242`), usar
   `Depends(obtener_db, scope="function")`, que cierra la sesión antes de responder. Es un cambio
   de una línea: lo probamos en una copia y con 50 usuarios el 98 % de los viajes se asignó.
2. **Cualquiera puede ver las ofertas de una solicitud.** En `GET /api/v1/solicitudes/{id}/ofertas`
   la validación del token está comentada (`app/routers/oferta.py:32`). *Qué hacer:* volver a
   pedir el token y verificar que quien consulta sea el cliente de la solicitud, M3 o un operador.

**Para soportar más carga**

3. **Más de un proceso de la app.** Con el arreglo del punto 1, el siguiente límite es la CPU del
   único proceso de uvicorn. *Qué hacer:* correr varios procesos (`uvicorn --workers`) o varias
   copias de la app detrás de un balanceador, y ajustar el pool de conexiones en proporción.
4. **No esperar 30 s por una conexión.** Hoy, si no hay conexión libre, el pedido espera hasta
   30 s (el valor por defecto de SQLAlchemy) y después responde 500. Para entonces, el cliente ya
   abandonó. *Qué hacer:* bajar esa espera (`pool_timeout` en `create_engine`, `app/database.py:19`)
   y responder 503 con `Retry-After`, así M3 y el frontend saben que pueden reintentar.
5. **No pedirle las claves a M1 en cada pedido.** `validar_token` crea un cliente de JWKS nuevo
   cada vez (`app/auth.py:34`), así que cada pedido hace una llamada extra a Keycloak. *Qué hacer:*
   usar `_get_jwks_client`, que ya existe en el mismo archivo y guarda las claves en caché.
6. **No vencer ofertas en cada consulta.** Cada vez que alguien consulta las ofertas de una
   solicitud, la app revisa y actualiza todas las ofertas vencidas (`app/routers/oferta.py:52`).
   Con muchos clientes consultando, eso es una escritura en la base por cada lectura. *Qué hacer:*
   dejar el vencimiento solo en una tarea periódica, como la que ya usan para las notificaciones.
