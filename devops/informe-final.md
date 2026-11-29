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
| Escenarios A-D y reportes | `devops/k6/load/reportes/` y `devops/k6/load/local/` · PR #10 | Bloqueado (§4) |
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

**Mejoras recomendadas a G04:**
1. Correr varias instancias detrás de un balanceador, y subir el pool en proporción. El job de
   vencimientos ya está preparado para varias instancias.
2. Responder 503 con `Retry-After` en vez de 500 cuando no hay conexión, y revisar el `maxWait`
   de las transacciones.
3. Sacar los avisos posteriores a la asignación (M6, M4) del camino de la respuesta al conductor.
   La aceptación es la ruta más lenta: p95 de 4,7 s con 50 VU.

**Limitaciones:**
- Todo corre en una sola máquina, que con 1000 VU llega al 93 % de CPU.
- Los mocks responden en milisegundos: con los módulos reales, la latencia sería mayor.
- La primera corrida de 50 VU se invalidó porque Windows suspendió la notebook a batería. Se
  conserva como evidencia y se repitió con el cargador conectado.

## 4. G13: estado e impedimento

G13 tiene CI completo y OpenTelemetry, y su tablero funciona. Registra las métricas de negocio
de creación, sin disponibilidad y vencimiento; le faltan las de la aceptación y el rechazo. El kit de carga
está adaptado a su API y verificado con una suite sintética.

Los escenarios de carga no se pudieron correr: en `main` de G13 ninguna parte de la app llama a
`emitir_lote_ofertas` después de la búsqueda en M4, así que nunca se crean ofertas. Las
corridas de prueba con 1 VU terminaron con la solicitud en `buscando` y cero ofertas. Tampoco hay
`GET /api/v1/solicitudes/{id}` para verificar la asignación.

El impedimento se registró el 29/11 con evidencia (bitácora, "Pruebas básicas de carga contra M5
local") y se le pidió a G13 por el grupo de WhatsApp. El último cambio de G13 (Redis, `380e867`)
no lo resuelve. Con el kit actual, la medición de G13 se puede correr en cuanto el despacho
genere ofertas.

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
- **G13, sin emisión de ofertas y sin consulta de la solicitud** (§4). Además, a sus métricas les
  falta registrar la aceptación y el rechazo.
- **Los dos:** la cancelación leía el estado y escribía sin condición (race condition). G04 lo
  corrigió con una actualización condicional.
