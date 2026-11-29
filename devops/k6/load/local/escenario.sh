#!/usr/bin/env bash
# Corre un escenario de carga del kit (devops/k6/load) contra G04 en local, siempre con los mismos
# pasos, para que las corridas se puedan comparar:
#   1. datos de prueba nuevos (prepare_fixtures.py) en un directorio privado fuera del repo;
#   2. WireMock con esas reglas y sin historial de pedidos;
#   3. base vacía y app recién arrancada desde la imagen del commit actual;
#   4. k6 con el perfil "load" y muestreo de CPU y memoria (contenedores y máquina);
#   5. espera fija y foto de la base y de los logs.
#
# uso: bash devops/k6/load/local/escenario.sh VUS RUN_ID
#
# Variables obligatorias:
#   K6_BIN    binario oficial de k6 v2.4.0 (verificar el SHA-256 con el de la release)
#   PRIVADO   directorio privado fuera del repo para los datos de prueba (tokens)
# Opcionales: PYTHON (con PyJWT y cryptography), DB_CONNECTION_LIMIT (5, el valor de G04),
#   RATE_LIMIT_MAX (1000000), HTTP_TIMEOUT_MS (10000), ESPERA_FINAL_S (60), SALIDA.
# Requiere el entorno de preparar.sh. Los resultados quedan en devops/k6/load/reportes/RUN_ID.
set -u
VUS=$1; RUN_ID=$2
: "${K6_BIN:?Definí K6_BIN con el binario de k6 v2.4.0}"
: "${PRIVADO:?Definí PRIVADO con un directorio privado fuera del repo}"
AQUI="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$AQUI/../../../.." && pwd)"
PYTHON=${PYTHON:-python}
RED=${RED:-m5ci}; MYSQL=${MYSQL:-g04-mysql}; LGTM=${LGTM:-lgtm}; IMAGEN=${IMAGEN:-m5-g04:load}
APP=g04l-app; MOCKS=g04l-mocks
PUERTO_APP=13001; PUERTO_MOCKS=18091
RATE_LIMIT_MAX=${RATE_LIMIT_MAX:-1000000}
DB_CONNECTION_LIMIT=${DB_CONNECTION_LIMIT:-5}
HTTP_TIMEOUT_MS=${HTTP_TIMEOUT_MS:-10000}
ESPERA_FINAL_S=${ESPERA_FINAL_S:-60}
OUT=${SALIDA:-"$AQUI/../reportes/$RUN_ID"}; mkdir -p "$OUT"
FX="$PRIVADO/$RUN_ID"; rm -rf "$FX"; mkdir -p "$FX/fx"
export MSYS_NO_PATHCONV=1
ruta() { (cd "$1" && (pwd -W 2>/dev/null || pwd)); }
utc() { date -u +%Y-%m-%dT%H:%M:%SZ; }
log() { echo "[$(utc)] $*"; }
en_windows() { command -v powershell >/dev/null 2>&1; }
env_de() { docker inspect "$1" --format '{{range .Config.Env}}{{println .}}{{end}}' | sed -n "s/^$2=//p"; }

cd "$REPO"
COMMIT=$(git rev-parse HEAD)
[ -z "$(git status --porcelain -- src package.json package-lock.json Dockerfile)" ] || log "aviso: hay cambios sin commitear en la app"

if en_windows; then
  # A batería, Windows limita la CPU y puede suspender la máquina en medio de la corrida.
  if [ "$(powershell -NoProfile -Command "(Get-CimInstance -Namespace root/wmi -ClassName BatteryStatus -ErrorAction SilentlyContinue | Select-Object -First 1).PowerOnline" | tr -d '\r')" = "False" ]; then
    log "la máquina está a batería: conectá el cargador"; exit 2
  fi
  # Mantiene la máquina despierta mientras dure el escenario (no cambia la configuración de energía).
  powershell -NoProfile -ExecutionPolicy Bypass -File "$(ruta "$AQUI")/despierta.ps1" &
  DESPIERTA=$!
  trap 'kill $DESPIERTA 2>/dev/null' EXIT
fi

log "imagen del commit ${COMMIT:0:7}"
docker build -q -t "$IMAGEN" "$(ruta "$REPO")" >/dev/null || exit 1

log "datos de prueba"
KEYCLOAK_ISSUER="http://$MOCKS:8080/realms/ds-2026-realm" KEYCLOAK_AUDIENCE=m5-g04 PYTHONIOENCODING=utf-8 \
  "$PYTHON" -B devops/k6/load/prepare_fixtures.py --output "$(ruta "$FX/fx")" --count 1000 --seed m5-comparable-v1 || exit 1

log "mocks (WireMock sin historial de pedidos)"
docker rm -f "$MOCKS" >/dev/null 2>&1
docker run -d --name "$MOCKS" --network "$RED" -p 127.0.0.1:$PUERTO_MOCKS:8080 \
  -v "$(ruta "$FX/fx/wiremock"):/home/wiremock:ro" wiremock/wiremock:3.13.2 \
  --no-request-journal --container-threads 200 >/dev/null || exit 1
REGLAS=$(ls "$FX/fx/wiremock/mappings" | wc -l)
timeout 180 bash -c "until [ \"\$(curl -fsS 'http://127.0.0.1:$PUERTO_MOCKS/__admin/mappings?limit=1' 2>/dev/null | $PYTHON -c 'import json,sys; print(json.load(sys.stdin)[\"meta\"][\"total\"])' 2>/dev/null)\" = \"$REGLAS\" ]; do sleep 2; done" \
  || { log "WireMock no cargó las $REGLAS reglas"; exit 1; }

log "base vacía y app"
P=$(env_de "$MYSQL" MYSQL_ROOT_PASSWORD)
sql() { docker exec "$MYSQL" mysql -uroot -p"$P" -N despacho -e "$1" 2>/dev/null; }
TABLAS=$(sql "SELECT table_name FROM information_schema.tables WHERE table_schema='despacho' AND table_name<>'_prisma_migrations';")
sql "SET FOREIGN_KEY_CHECKS=0; $(for t in $TABLAS; do printf 'TRUNCATE TABLE `%s`; ' "$t"; done) SET FOREIGN_KEY_CHECKS=1;" || exit 1
M=http://$MOCKS:8080
docker rm -f "$APP" >/dev/null 2>&1
docker run -d --name "$APP" --network "$RED" -p 127.0.0.1:$PUERTO_APP:3001 \
  -e PORT=3001 -e DB_HOST="$MYSQL" -e DB_PORT=3306 -e DB_USER=m5_user -e DB_PASSWORD="$(env_de "$MYSQL" MYSQL_PASSWORD)" -e DB_NAME=despacho \
  -e KEYCLOAK_URL=$M -e KEYCLOAK_REALM=ds-2026-realm -e JWT_AUDIENCE=m5-g04 -e M5_SERVICE_CLIENT_ID=m5-g04 -e M5_SERVICE_CLIENT_SECRET=descartable-local \
  -e INTERNAL_API_TOKEN="$(openssl rand -hex 32)" \
  -e M2_URL=$M -e M3_URL=$M -e M4_URL=$M -e M6_URL=$M -e M7_URL=$M -e M8_URL=$M -e M9_URL=$M \
  -e M2_TOKEN=token-de-servicio-ci -e M3_TOKEN=token-de-servicio-ci -e M4_TOKEN=token-de-servicio-ci -e M6_TOKEN=token-de-servicio-ci \
  -e RATE_LIMIT_MAX=$RATE_LIMIT_MAX -e DB_CONNECTION_LIMIT=$DB_CONNECTION_LIMIT \
  -e OTEL_EXPORTER_OTLP_ENDPOINT=http://$LGTM:4318 \
  -e OTEL_RESOURCE_ATTRIBUTES="service.namespace=m5,service.version=${COMMIT:0:7},deployment.environment.name=carga-local,m5.impl=G04,m5.carga.run=$RUN_ID" \
  "$IMAGEN" >/dev/null || exit 1
timeout 120 bash -c "until curl -fsS http://127.0.0.1:$PUERTO_APP/health/ready >/dev/null 2>&1; do sleep 2; done" || { log "la app no quedó lista"; exit 1; }

if en_windows; then
  # PowerShell escribe en la codificación de la consola: se le piden solo datos ASCII y el texto se arma acá.
  IFS='|' read -r CPU NUCLEOS HILOS RAM < <(powershell -NoProfile -Command "\$p = Get-CimInstance Win32_Processor | Select-Object -First 1; '{0}|{1}|{2}|{3}' -f \$p.Name, \$p.NumberOfCores, \$p.NumberOfLogicalProcessors, [math]::Round((Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory/1GB,1)" | tr -d '\r')
  MAQUINA="$CPU, $NUCLEOS núcleos / $HILOS hilos, $RAM GB de RAM"
else
  MAQUINA="$(uname -sm), $(nproc) hilos"
fi
cat > "$OUT/entorno.txt" <<EOF
run_id: $RUN_ID
escenario: $VUS VU, perfil load (1 min de subida, 5 min sostenido, 1 min de bajada), ciclo cerrado
implementacion: G04, commit $COMMIT, imagen $(docker inspect "$IMAGEN" --format '{{.Id}}' | cut -c1-19)
app: contenedor Docker, OpenTelemetry a otel-lgtm local, RATE_LIMIT_MAX=$RATE_LIMIT_MAX por minuto, DB_CONNECTION_LIMIT=$DB_CONNECTION_LIMIT (G04 usa 5 por defecto)
base: MySQL 8.4 en contenedor, vaciada antes de la corrida
mocks: WireMock 3.13.2, reglas generadas por prepare_fixtures.py (1000 clientes), --no-request-journal --container-threads 200
generador: $("$K6_BIN" version | head -1) contra 127.0.0.1:$PUERTO_APP; HTTP_TIMEOUT_MS=$HTTP_TIMEOUT_MS, el resto de los parámetros del kit por defecto
maquina: $MAQUINA
docker: $(docker info --format '{{.NCPU}} CPU y {{.MemTotal}} bytes para Docker')
espera antes de la foto de la base: $ESPERA_FINAL_S s
EOF

log "muestreo de recursos"
( while :; do docker stats --no-stream --format '{{.Name}},{{.CPUPerc}},{{.MemUsage}}' "$APP" "$MYSQL" "$MOCKS" "$LGTM" 2>/dev/null | sed "s|^|$(utc),|"; sleep 3; done ) > "$OUT/docker-stats.csv" &
MUESTREO_DOCKER=$!

log "k6: $VUS VU"
INICIO=$(utc)
unset HTTP_PROXY HTTPS_PROXY ALL_PROXY http_proxy https_proxy all_proxy no_proxy SSLKEYLOGFILE; for n in "${!K6_@}"; do [ "$n" = K6_BIN ] || unset "$n"; done
printf '{}\n' > "$FX/k6-config.json"
NO_PROXY='127.0.0.1,::1' BASE_URL=http://127.0.0.1:$PUERTO_APP M5_COMMIT=$COMMIT RUN_ID=$RUN_ID \
  FIXTURES_FILE="$(ruta "$FX/fx")/fixtures.json" SUMMARY_PATH="$(ruta "$OUT")/summary.json" \
  HTTP_TIMEOUT_MS=$HTTP_TIMEOUT_MS PROFILE=load TARGET_VUS=$VUS ALLOW_HIGH_LOAD="http://127.0.0.1:$PUERTO_APP@$VUS" \
  "$K6_BIN" run --config "$(ruta "$FX")/k6-config.json" --no-usage-report --summary-mode=compact --new-machine-readable-summary=false \
  devops/k6/load/runner.js > "$FX/k6.log" 2>&1 &
K6_PID=$!
sleep 5
if command -v typeperf >/dev/null 2>&1; then
  typeperf "\Processor(_Total)\% Processor Time" "\Memory\Available MBytes" "\Process(k6)\% Processor Time" "\Process(k6)\Working Set" \
    -si 3 -o "$(ruta "$FX")\\host.csv" -f CSV -y >/dev/null 2>&1 &
  MUESTREO_HOST=$!
fi
wait $K6_PID; K6_EXIT=$?
FIN=$(utc)
if [ -n "${MUESTREO_HOST:-}" ]; then
  kill "$MUESTREO_HOST" 2>/dev/null; taskkill //F //IM typeperf.exe >/dev/null 2>&1
  # typeperf antepone el nombre de la máquina a cada contador: se reemplaza por "host".
  "$PYTHON" "$(ruta "$AQUI")/limpiar_host.py" "$(ruta "$FX")/host.csv" "$(ruta "$OUT")/host.csv"
fi

log "k6 terminó (exit $K6_EXIT); espera de $ESPERA_FINAL_S s"
sleep "$ESPERA_FINAL_S"
kill $MUESTREO_DOCKER 2>/dev/null
{
  echo "k6_exit: $K6_EXIT"; echo "inicio_utc: $INICIO"; echo "fin_utc: $FIN"; echo "foto_utc: $(utc)"
  echo "-- Solicitud por estado"
  sql "SELECT LOWER(estado), COUNT(*) FROM Solicitud GROUP BY LOWER(estado);"
  echo "-- Oferta por estado"
  sql "SELECT LOWER(estado), COUNT(*) FROM Oferta GROUP BY LOWER(estado);"
  echo "-- Solicitudes con más de un conductor asignado (RNF-08)"
  sql "SELECT COUNT(*) FROM (SELECT solicitudId FROM Oferta WHERE LOWER(estado)='aceptada' GROUP BY solicitudId HAVING COUNT(*)>1) x;"
  echo "-- Logs de la app por nivel (pino: 30 info, 40 warn, 50 error)"
  docker logs "$APP" 2>&1 | grep -o '"level":[0-9]*' | sort | uniq -c
} > "$OUT/db-y-logs.txt"
{
  echo "# Errores (nivel 50) de la app en la corrida $RUN_ID, por mensaje"
  docker logs "$APP" 2>&1 | grep '"level":50' | grep -o '"msg":"[^"]*"\|"message":"[^"]\{0,90\}' | sort | uniq -c | sort -rn | head -12
} > "$OUT/app-errores-por-tipo.txt"
docker logs "$APP" 2>&1 | grep '"level":50' | head -20 > "$OUT/app-errores-muestra.log"
docker stop "$APP" >/dev/null
log "listo: $OUT"
grep -E "verified|created" "$FX/k6.log" | tail -1 | sed 's/; summary:.*//'
