# Escenarios de carga en local (G04)

Scripts con los que el equipo DevOps corrió los escenarios A-D (50, 100, 500 y 1000 VU) contra
G04. Usan el kit de carga de [`devops/k6/load`](../README.md) sin modificarlo y lo envuelven en
un procedimiento fijo, para que las corridas se puedan comparar. Los resultados están en
[`../reportes`](../reportes/README.md).

| Archivo | Qué hace |
|---|---|
| `preparar.sh` | Crea la red de Docker, MySQL 8.4 con el esquema de Prisma y otel-lgtm, y construye la imagen de la app. Si algo ya existe, lo deja como está. |
| `escenario.sh` | Corre un escenario completo y deja los resultados en `../reportes/RUN_ID/`. |
| `resumir_corridas.py` | Arma la tabla comparativa a partir de las carpetas de resultados. |
| `limpiar_host.py` | Reemplaza el nombre de la máquina en el muestreo de Windows antes de publicarlo. |
| `despierta.ps1` | En Windows, evita que la máquina se suspenda mientras corre el escenario. |

## Requisitos

- Docker y Bash (en Windows, Git Bash).
- El binario oficial de **k6 v2.4.0**, con el SHA-256 verificado contra el de la release.
- Python 3.10 o posterior, con PyJWT y cryptography (`pip install "pyjwt[crypto]"`).
- Un directorio privado **fuera del repositorio** para los datos de prueba: contiene tokens.
- En una notebook, el cargador conectado. A batería, Windows limita la CPU y puede suspender la
  máquina en medio de la corrida (pasó en la primera corrida de 50 VU). `escenario.sh` no arranca
  si detecta batería.

## Uso

```bash
bash devops/k6/load/local/preparar.sh

export K6_BIN=/ruta/a/k6        # k6 v2.4.0
export PRIVADO=/ruta/privada    # fuera del repo
export PYTHON=python            # con PyJWT y cryptography

bash devops/k6/load/local/escenario.sh 50 g04-A-50vu
bash devops/k6/load/local/escenario.sh 100 g04-B-100vu
bash devops/k6/load/local/escenario.sh 500 g04-C-500vu
bash devops/k6/load/local/escenario.sh 1000 g04-D-1000vu

python devops/k6/load/local/resumir_corridas.py devops/k6/load/reportes/g04-*
```

Cada corrida tarda unos 10 minutos. Conviene correr una sola implementación por vez y no usar la
máquina para tareas pesadas mientras tanto.

## Qué hace `escenario.sh` en cada corrida

1. Construye la imagen del commit actual y avisa si hay cambios sin commitear en la app.
2. Genera datos de prueba nuevos con `prepare_fixtures.py` (1000 clientes y la semilla
   `m5-comparable-v1`). Los tokens vencen a la hora, por eso se regeneran en cada corrida.
3. Levanta WireMock con esas reglas, sin historial de pedidos (si no, su memoria crece con la
   carga) y con 200 hilos.
4. Vacía la base y arranca la app con:
   - `RATE_LIMIT_MAX=1000000`, porque k6 envía todo desde una sola IP;
   - `DB_CONNECTION_LIMIT` en 5, el valor de G04 (se puede cambiar por variable);
   - OpenTelemetry hacia otel-lgtm.
5. Corre k6 con el perfil `load` del kit (1 minuto de subida, 5 sostenidos y 1 de bajada) y
   `HTTP_TIMEOUT_MS=10000`. Con el corte de 2 s que trae el kit, toda respuesta lenta contaba como
   error y los percentiles quedaban clavados en 2 s.
6. Mientras corre k6, muestrea cada 3 s:
   - CPU y memoria de la app, MySQL, WireMock y otel-lgtm (`docker-stats.csv`);
   - en Windows, CPU de la máquina, memoria disponible y CPU de k6 (`host.csv`).
7. Espera 60 s, toma la foto de la base (solicitudes y ofertas por estado, dobles asignaciones) y
   cuenta los logs de la app por nivel y los errores por mensaje.

Variables opcionales: `DB_CONNECTION_LIMIT`, `RATE_LIMIT_MAX`, `HTTP_TIMEOUT_MS`,
`ESPERA_FINAL_S` y `SALIDA` (otra carpeta de resultados).

## Archivos de cada corrida

| Archivo | Contenido |
|---|---|
| `summary.json` | Resumen del kit: negocio (creadas, ofertadas, aceptadas, verificadas), errores por motivo y métricas de k6 con percentiles |
| `entorno.txt` | Commit, imagen, parámetros, versión de k6 y máquina |
| `docker-stats.csv` | Momento UTC, contenedor, CPU (100 % = un núcleo) y memoria |
| `host.csv` | Muestreo de Windows (typeperf): CPU total, memoria disponible, CPU y memoria de k6 |
| `db-y-logs.txt` | Inicio y fin UTC, foto de la base y logs de la app por nivel |
| `app-errores-por-tipo.txt` | Errores de la app agrupados por mensaje |
| `app-errores-muestra.log` | Los primeros 20 errores de la app, con `trace_id` para buscarlos en Tempo |

El log completo de k6 y los datos de prueba quedan en el directorio privado: no se publican.
