#!/usr/bin/env bash
# Prepara el entorno local de las pruebas de carga de G04: red de Docker, MySQL con el esquema de
# Prisma, otel-lgtm (Grafana, Prometheus, Tempo y Loki) y la imagen de la app. Si algo ya existe,
# lo deja como está.
#
# uso: bash devops/k6/load/local/preparar.sh
#
# Las contraseñas de MySQL se generan al azar y quedan solo en la configuración del contenedor:
# no se escriben en archivos (RNF-06). escenario.sh las lee de ahí.
set -euo pipefail
AQUI="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$AQUI/../../../.." && pwd)"
RED=${RED:-m5ci}
MYSQL=${MYSQL:-g04-mysql}
LGTM=${LGTM:-lgtm}
IMAGEN=${IMAGEN:-m5-g04:load}
# En Git Bash (Windows) evita que se conviertan las rutas que se pasan a Docker.
export MSYS_NO_PATHCONV=1
ruta() { (cd "$1" && (pwd -W 2>/dev/null || pwd)); }
existe() { docker container inspect "$1" >/dev/null 2>&1; }

docker network inspect "$RED" >/dev/null 2>&1 || docker network create "$RED" >/dev/null

if ! existe "$MYSQL"; then
  docker run -d --name "$MYSQL" --network "$RED" \
    -e MYSQL_ROOT_PASSWORD="$(openssl rand -hex 16)" -e MYSQL_DATABASE=despacho \
    -e MYSQL_USER=m5_user -e MYSQL_PASSWORD="$(openssl rand -hex 16)" \
    --health-cmd='mysqladmin ping -h 127.0.0.1 --silent' --health-interval=5s --health-retries=30 \
    mysql:8.4 >/dev/null
fi
docker start "$MYSQL" >/dev/null
timeout 180 bash -c "until [ \"\$(docker inspect -f '{{.State.Health.Status}}' $MYSQL)\" = healthy ]; do sleep 3; done"

# Esquema con Prisma, igual que el CI (npm run db:push), desde un contenedor de Node 22.
DBP=$(docker inspect "$MYSQL" --format '{{range .Config.Env}}{{println .}}{{end}}' | sed -n 's/^MYSQL_PASSWORD=//p')
docker run --rm --network "$RED" -v "$(ruta "$REPO"):/app" -w /app \
  -e DB_HOST="$MYSQL" -e DB_PORT=3306 -e DB_USER=m5_user -e DB_PASSWORD="$DBP" -e DB_NAME=despacho \
  node:22-slim bash -c "cp -r /app /tmp/repo && cd /tmp/repo && npm ci --no-audit --no-fund >/dev/null 2>&1 && npm run db:push"

if ! existe "$LGTM"; then
  docker run -d --name "$LGTM" --network "$RED" -p 127.0.0.1:13000:3000 -p 127.0.0.1:13200:3200 \
    -p 127.0.0.1:19090:9090 grafana/otel-lgtm:0.41.2 >/dev/null
fi
docker start "$LGTM" >/dev/null

docker build -q -t "$IMAGEN" "$(ruta "$REPO")" >/dev/null
echo "Listo: red $RED, $MYSQL con el esquema, $LGTM (Grafana en http://127.0.0.1:13000) e imagen $IMAGEN."
