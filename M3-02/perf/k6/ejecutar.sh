#!/usr/bin/env bash
set -euo pipefail

# Uso:
#   bash perf/k6/ejecutar.sh [humo|base|intermedio|alto|extremo|todos]
# Si se pasa "todos", ejecuta secuencialmente base (50), intermedio (100), alto (500) y extremo (1000)
# con una pausa de enfriamiento de PAUSA_ENTRE_ESCENARIOS_SEG (default 25s) para exportar telemetria OTLP.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
RAIZ="$(cd "$SCRIPT_DIR/../.." && pwd)"
ENV_FILE="$SCRIPT_DIR/.env.k6"
RESULTADOS_DIR="$SCRIPT_DIR/resultados"
MODO="${1:-base}"

mkdir -p "$RESULTADOS_DIR"

# Cargar el .env.k6 ANTES de leer las variables: si se hace al reves, valores
# como PAUSA_ENTRE_ESCENARIOS_SEG se pisan con los defaults del script.
if [ -f "$ENV_FILE" ]; then
  set -a
  # shellcheck disable=SC1090
  source "$ENV_FILE"
  set +a
fi

PAUSA_ENTRE="${PAUSA_ENTRE_ESCENARIOS_SEG:-25}"

# Elimina los conductores sinteticos k6-* (y sus intents) generados por el escenario
# anterior, preservando el seed y el conductor demo. Evita que el N+1 de
# GET /conductores contamine la medicion del siguiente escalon.
limpiar_conductores_k6() {
  if [ "${LIMPIAR_ENTRE_ESCENARIOS:-1}" != "1" ]; then
    echo "==> Limpieza entre escenarios deshabilitada (LIMPIAR_ENTRE_ESCENARIOS=0)."
    return 0
  fi
  if ! docker ps --format '{{.Names}}' | grep -qx "m3_postgres"; then
    echo "==> AVISO: m3_postgres no esta corriendo; se omite la limpieza k6-*."
    return 0
  fi

  echo "==> [$(date -Is)] Limpiando conductores sinteticos k6-* del escenario anterior..."
  docker exec -i m3_postgres psql -v ON_ERROR_STOP=1 -U m3_user -d m3_db <<'SQL'
BEGIN;
DELETE FROM availability_intents a USING drivers d
 WHERE a.driver_id = d.id AND d.identity_subject LIKE 'k6-%';
DELETE FROM vehicles v USING drivers d
 WHERE v.driver_id = d.id AND d.identity_subject LIKE 'k6-%';
DELETE FROM documents doc USING drivers d
 WHERE doc.driver_id = d.id AND d.identity_subject LIKE 'k6-%';
DELETE FROM qualification_decisions qd USING drivers d
 WHERE qd.driver_id = d.id AND d.identity_subject LIKE 'k6-%';
DELETE FROM customer_ratings cr USING drivers d
 WHERE cr.driver_id = d.id AND d.identity_subject LIKE 'k6-%';
DELETE FROM driver_locations dl USING drivers d
 WHERE dl.driver_id = d.id AND d.identity_subject LIKE 'k6-%';
DELETE FROM driver_offers dof USING drivers d
 WHERE dof.driver_id = d.id AND d.identity_subject LIKE 'k6-%';
DELETE FROM driver_ratings dr USING drivers d
 WHERE dr.driver_id = d.id AND d.identity_subject LIKE 'k6-%';
DELETE FROM drivers WHERE identity_subject LIKE 'k6-%';
COMMIT;
SQL
  local restantes
  restantes="$(docker exec m3_postgres psql -t -A -U m3_user -d m3_db \
    -c "SELECT count(*) FROM drivers WHERE identity_subject LIKE 'k6-%'")"
  echo "    Conductores k6-* restantes: ${restantes} (seed y demo preservados)."
}

# k6 corta cada request a los 15s, pero Tomcat sigue procesando lo que ya recibio:
# los POST encolados siguen insertando conductores *despues* de que el escenario
# termino (se observo: 277 altas de "alto" cayeron entre 06:19:48 y 06:21:53,
# saturando la app y haciendo fallar el setup() de "extremo").
# Espera a que la cola drene por completo antes de arrancar el siguiente escalon.
esperar_drenaje() {
  if [ "${LIMPIAR_ENTRE_ESCENARIOS:-1}" != "1" ]; then
    return 0
  fi
  if ! docker ps --format '{{.Names}}' | grep -qx "m3-app"; then
    return 0
  fi

  local contenedor="m3-app"
  local umbral_cpu="${UMBRAL_CPU_DRENAJE:-15}"
  local muestras_ok=0
  local necesarias=3
  local intento=0
  local max_intentos=60   # 60 x 5s = 5 min maximo de espera

  echo "==> [$(date -Is)] Esperando drenaje de la cola de Tomcat (CPU < ${umbral_cpu}% y sin altas pendientes)..."
  while [ "$muestras_ok" -lt "$necesarias" ] && [ "$intento" -lt "$max_intentos" ]; do
    intento=$((intento + 1))

    local k6_count cpu
    k6_count="$(docker exec m3_postgres psql -t -A -U m3_user -d m3_db \
      -c "SELECT count(*) FROM drivers WHERE identity_subject LIKE 'k6-%'" 2>/dev/null || echo 999)"
    cpu="$(docker stats --no-stream --format '{{.CPUPerc}}' "$contenedor" 2>/dev/null \
      | tr -d '%' | tr -d ' ' || echo 999)"
    cpu="${cpu:-999}"

    # Si aparecen altas nuevas mientras esperamos, la cola sigue viva: se re-limpia.
    if [ "$k6_count" != "0" ]; then
      muestras_ok=0
      limpiar_conductores_k6 >/dev/null
    elif awk -v c="$cpu" -v u="$umbral_cpu" 'BEGIN{exit !(c+0 < u+0)}'; then
      muestras_ok=$((muestras_ok + 1))
    else
      muestras_ok=0
    fi
    sleep 5
  done

  if [ "$muestras_ok" -lt "$necesarias" ]; then
    echo "    AVISO: no se alcanzo el drenaje completo en el tiempo maximo; se continua igualmente."
  else
    echo "    Cola drenada (3 muestras consecutivas con CPU < ${umbral_cpu}% y 0 altas k6-*)."
  fi
}

correr_uno() {
  local esc="$1"
  local csv_path="perf/k6/resultados/${esc}-metricas.csv"
  echo "=================================================================="
  echo "==> [$(date -Is)] Ejecutando escenario k6: $esc"
  echo "=================================================================="

  # Orden importa: primero se espera a que drene lo anterior, y recien ahi se
  # limpia. Si se limpia antes de drenar, los POST encolados re-insertan basura
  # y el nuevo escalon arranca contaminado.
  esperar_drenaje
  limpiar_conductores_k6

  local rc=0
  if command -v k6 >/dev/null 2>&1 && [ "${USAR_DOCKER:-0}" != "1" ]; then
    (
      cd "$RAIZ"
      ESCENARIO="$esc" K6_OUT_DIR="perf/k6/resultados" k6 run --out "csv=$csv_path" perf/k6/main.js
    ) || rc=$?
  else
    # Si no se definio una URL remota (Cloud), conectarse directo por la red Docker m3_network
    # para evitar overhead o bloqueos del puente NAT de Docker Desktop / WSL2.
    local docker_net_args=()
    local api_url="${API_BASE_URL:-}"
    local kc_url="${KEYCLOAK_URL:-}"
    if [ -z "$api_url" ] || [[ "$api_url" == http://localhost:3003* ]]; then
      docker_net_args=(--network m3_network)
      api_url="http://m3-app:3003/api/v1"
      kc_url="http://keycloak:8080"
    fi

    docker run --rm \
      "${docker_net_args[@]}" \
      --user "$(id -u):$(id -g)" \
      -v "$RAIZ:/workspace" \
      -w /workspace \
      -e ESCENARIO="$esc" \
      -e K6_OUT_DIR="perf/k6/resultados" \
      -e API_BASE_URL="$api_url" \
      -e KEYCLOAK_URL="$kc_url" \
      -e KEYCLOAK_REALM="${KEYCLOAK_REALM:-ds-2026-realm}" \
      -e KEYCLOAK_CLIENT_ID="${KEYCLOAK_CLIENT_ID:-m3-web-client}" \
      -e KEYCLOAK_CLIENT_SECRET="${KEYCLOAK_CLIENT_SECRET:-}" \
      -e K6_USERNAME="${K6_USERNAME:-m3-operator}" \
      -e K6_PASSWORD="${K6_PASSWORD:-m3-operator-local}" \
      -e K6_ACCESS_TOKEN="${K6_ACCESS_TOKEN:-}" \
      -e SEED_CONDUCTOR_ID="${SEED_CONDUCTOR_ID:-a1f3c5d7-2b4e-4f60-8a91-3c5e7d9f0002}" \
      -e PAUSA_SEGUNDOS="${PAUSA_SEGUNDOS:-1}" \
      grafana/k6:0.55.0 run --out "csv=$csv_path" perf/k6/main.js || rc=$?
  fi
  # Codigo 99 = umbrales cruzados (informativo): el escenario se completo y sus resultados son validos.
  if [ "$rc" -eq 99 ]; then
    echo "==> AVISO: escenario $esc termino con umbrales cruzados (exit 99). Se conservan los resultados."
  elif [ "$rc" -ne 0 ]; then
    return "$rc"
  fi
}

if [ "$MODO" = "todos" ] || [[ "$MODO" == *,* ]]; then
  if [ "$MODO" = "todos" ]; then
    ESCENARIOS_LISTA=(base intermedio alto extremo)
  else
    IFS=',' read -r -a ESCENARIOS_LISTA <<< "$MODO"
  fi
  TOTAL="${#ESCENARIOS_LISTA[@]}"
  IDX=0
  for e in "${ESCENARIOS_LISTA[@]}"; do
    IDX=$((IDX + 1))
    correr_uno "$e"
    if [ "$IDX" -lt "$TOTAL" ] && [ "$PAUSA_ENTRE" -gt 0 ]; then
      echo "==> Enfriamiento y exportacion OTLP (${PAUSA_ENTRE}s) antes del siguiente escenario..."
      sleep "$PAUSA_ENTRE"
    fi
  done
else
  correr_uno "$MODO"
fi
