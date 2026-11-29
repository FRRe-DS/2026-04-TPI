# Resultados de carga de G04: escenarios A-D

Corridas del 29/11/2026 contra G04 en local, con el kit de [`devops/k6/load`](../README.md) y el
procedimiento de [`../local`](../local/README.md). Las pruebas son en local por indicación de la
cátedra. Cada carpeta tiene los archivos de una corrida; la descripción de cada archivo está en
[`../local/README.md`](../local/README.md#archivos-de-cada-corrida).

## Entorno

- **App:** G04 en `main` `1521369`, imagen de Docker. MySQL 8.4, WireMock 3.13.2 como M1-M8 y
  otel-lgtm, todo en contenedores.
- **Generador:** k6 v2.4.0 nativo en Windows, contra `127.0.0.1`.
- **Máquina:** una sola notebook con Intel i7-1255U (10 núcleos, 12 hilos) y 15,7 GB de RAM.
  Docker Desktop tiene 12 CPU y 7,6 GB.
- **Condiciones iguales en todas las corridas:**
  - perfil de ciclo cerrado: 1 minuto de subida, 5 sostenidos y 1 de bajada;
  - antes de cada corrida, datos de prueba nuevos, base vacía y app reiniciada;
  - `RATE_LIMIT_MAX=1000000`;
  - `DB_CONNECTION_LIMIT=5`, el valor por defecto de G04;
  - corte de cada pedido HTTP en 10 s;
  - una sola implementación a la vez.

Cada iteración de k6 es un flujo completo: crear la solicitud, esperar la oferta, aceptarla y
verificar que la asignación quedó guardada. Entre la oferta y la aceptación, k6 espera de 2 a 5 s,
como lo haría un conductor.

## Rendimiento

| Escenario | Asignaciones verificadas | Pedidos por segundo | % errores HTTP | HTTP p50 / p95 / p99 (ms) | Hasta la oferta p50 / p95 (ms) | Dobles asignaciones |
|---|---|---|---|---|---|---|
| A · 50 VU | 2.265 de 2.265 (100 %) | 31,3 | 0 % | 362 / 2.357 / 3.715 | 350 / 806 | 0 |
| B · 100 VU | 2.403 de 2.403 (100 %) | 38,2 | 0 % | 1.047 / 5.787 / 6.712 | 1.033 / 1.460 | 0 |
| C · 500 VU | 67 de 33.355 (0,2 %) | 84,5 | 91,9 % | 5.096 / 6.392 / 6.945 | 3.111 / 4.230 | 0 |
| D · 1000 VU | 0 de 37.506 (0 %) | 87,3 | 98,5 % | 9.997 / 10.001 / 10.022 | 2.807 / 4.276 | 0 |
| C con pool de 20 | 65 de 29.310 (0,2 %) | 91,0 | 74,3 % | 4.913 / 6.065 / 6.579 | 3.301 / 5.388 | 0 |

"Hasta la oferta" es el tiempo desde la creación de la solicitud hasta que la oferta se puede
consultar. Es lo que mide la meta de RNF-16: p95 por debajo de 2 s.

## Recursos

CPU de los contenedores como en `docker stats`: 100 % equivale a un núcleo.

| Escenario | CPU app máx / prom | Memoria app máx | CPU MySQL máx | CPU WireMock máx | CPU de la máquina prom / máx | CPU de k6 máx | Utilización del event loop máx |
|---|---|---|---|---|---|---|---|
| A · 50 VU | 162 % / 87 % | 329 MiB | 85 % | 102 % | 58 % / 87 % | 1,0 % | 0,96 |
| B · 100 VU | 222 % / 105 % | 363 MiB | 100 % | 174 % | 64 % / 85 % | 1,2 % | 0,95 |
| C · 500 VU | 194 % / 120 % | 418 MiB | 63 % | 322 % | 74 % / 88 % | 3,7 % | 1,00 |
| D · 1000 VU | 175 % / 120 % | 538 MiB | 60 % | 173 % | 79 % / 93 % | 7,9 % | 1,00 |
| C con pool de 20 | 186 % / 122 % | 463 MiB | 72 % | 237 % | 75 % / 89 % | 3,9 % | 1,00 |

La utilización del event loop sale de la métrica `nodejs_eventloop_utilization` que exporta la
app por OpenTelemetry (Prometheus de otel-lgtm). Las tablas se arman con
`python ../local/resumir_corridas.py g04-*`.

## Análisis

- **Comportamiento:**
  - Hasta 100 VU todos los flujos terminan en una asignación verificada.
  - Pero al duplicar los usuarios, las asignaciones crecen solo un 6 %, las latencias se
    triplican y el flujo completo pasa de 8 a 16 s (p50). El rendimiento se estanca en unos 5,7
    flujos por segundo.
  - Con 500 VU la app colapsa: el 92 % de los pedidos recibe 500, casi todos al crear la
    solicitud.
  - Con 1000 VU no se verifica ninguna asignación y la mediana llega al corte de 10 s. La base
    tiene 935 solicitudes, aunque k6 vio 151 creaciones: las demás se crearon, pero la respuesta
    llegó tarde.
- **RNF-16** (oferta en menos de 2 s, p95): se cumple con 50 y 100 VU y se pierde con 500.
- **RNF-08** (asignación única): 0 dobles asignaciones en todas las corridas, incluso con la app
  colapsada.
- **Cuello de botella:**
  1. *Proceso único de Node.* G04 corre en un solo proceso, y el event loop ya está ocupado
     casi al 100 % con 50 VU. Ese es el techo de los 5,7 flujos por segundo.
  2. *Pool de 5 conexiones a MySQL.* La traza `a90d0b677fd745fb803bcdfe9ee7a395` (50 VU) muestra:
     - llamadas a los mocks de unos 7 ms;
     - consultas simples a la base de entre 300 y 700 ms;
     - unos 300 ms solo para abrir cada transacción.

     Con 500 y 1000 VU la app registra más de 29.000 errores "Unable to start a transaction in
     the given time" (`g04-C-500vu/app-errores-por-tipo.txt` y `g04-D-1000vu/app-errores-por-tipo.txt`):
     Prisma corta la espera de una conexión a los 2 s.
  3. *MySQL no es el límite:* su CPU baja de 100 % con 100 VU a 63 % con 500 VU.
- **Experimento con 20 conexiones** (`g04-C-500vu-pool20`, sin cambiar código):
  - entran más pedidos: las creaciones con éxito pasan de 759 a 3.070 y los errores HTTP bajan
    de 92 % a 74 %;
  - pero las asignaciones verificadas no cambian, y la demora p99 del event loop pasa de 74 a
    221 ms.

  Subir solo el pool no alcanza, porque el proceso único sigue saturado.
- **Otros hallazgos:**
  - La aceptación (`POST /api/v1/offers/:offerId/driver-response`) es la ruta más lenta: p50 de
    2,0 s y p95 de 4,7 s con 50 VU. Espera los avisos posteriores a la asignación, y algunos se
    pasan de su plazo de 3 s.
  - En la sobrecarga, las ofertas vencen antes de poder aceptarse: con 500 VU hubo 690 vencidas
    y 390 solicitudes sin disponibilidad.

## Mejoras recomendadas a G04

1. Correr varias instancias de la app detrás de un balanceador, y subir el pool en proporción. El
   job de vencimientos ya está preparado para varias instancias.
2. Con la base saturada, responder 503 con `Retry-After` en vez de 500, y revisar el `maxWait` de
   las transacciones de Prisma.
3. Sacar los avisos posteriores a la asignación (M6, M4) del camino de la respuesta al conductor:
   que se manden después de responder o por una cola.

## Limitaciones de la medición

- Todo corre en la misma máquina. k6 usó como máximo el 7,9 % de la CPU, así que el generador
  no limita los resultados. Pero con 1000 VU la máquina llegó al 93 %, porque la app, MySQL,
  WireMock, otel-lgtm y el navegador comparten los mismos núcleos.
- WireMock responde en milisegundos. Con los módulos reales, las latencias serían mayores.
- **La primera corrida de 50 VU no sirvió** (`g04-A-50vu-invalida-suspension`). La notebook
  estaba a batería y Windows la suspendió a los 3 minutos 45 segundos (Kernel-Power 506,
  "Austerity Battery Drain Budget Exceeded"); volvió 3 horas después. Se conserva como evidencia.
  Desde entonces `escenario.sh` no arranca a batería y mantiene la máquina despierta.
