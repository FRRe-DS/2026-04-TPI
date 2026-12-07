#!/usr/bin/env bash
# Un comando para la defensa, sin instalar Java ni Python.
set -euo pipefail
cd "$(dirname "$0")/.."
# Git Bash en Windows reescribe las rutas de los volúmenes (-v "$PWD/...") y Docker no las encuentra.
export MSYS_NO_PATHCONV=1
M4_IMAGE=ghcr.io/frre-ds/m4-g03@sha256:46f0f337691429d5d6d7db900fd201b1323af12b1576bd0d11b3236652d15d81
M4_COMMIT=7038a80c75afbe0a2261d4ff552b2b41b7444a74
COMPOSE=(docker compose --env-file .env.defensa -f compose.yaml -f compose.defensa.yaml)

case "${1:-iniciar}" in
  iniciar|preparar)
    m4_source=${M4_SOURCE_DIR:-../M4-GRUPO-3}
    if [[ ! -e "$m4_source" ]]; then
      echo 'Descargando M4 del grupo 3. La primera vez se necesita Internet...'
      # Descarga primero en una carpeta temporal para no dejar una copia incompleta si falla.
      (
        m4_tmp=$(mktemp -d "$(dirname "$m4_source")/.m4-descarga.XXXXXX")
        trap 'rm -rf -- "$m4_tmp"' EXIT
        git clone --quiet https://github.com/FRRe-DS/2026-03-TPI.git "$m4_tmp/repo"
        git -C "$m4_tmp/repo" checkout --quiet --detach "$M4_COMMIT"
        mv "$m4_tmp/repo" "$m4_source"
      )
    fi
    if [[ ! -f "$m4_source/Dockerfile" ]]; then
      echo "La carpeta $m4_source ya existe, pero no contiene M4. No se modificó; revisá la ruta." >&2
      exit 1
    fi
    # Aplica sólo nuestros cambios de interfaz sobre la copia de M4, sin pisar cambios ajenos.
    m4_patch="$PWD/integracion/m4-frontend.patch"
    if git -C "$m4_source" apply --reverse --check "$m4_patch" 2>/dev/null; then
      echo 'La interfaz integrada de M4 ya está preparada.'
    elif git -C "$m4_source" apply --check "$m4_patch" 2>/dev/null; then
      git -C "$m4_source" apply "$m4_patch"
      echo 'Interfaz integrada de M4 preparada.'
    else
      echo 'No se pudo aplicar la interfaz de M4 sin pisar cambios existentes. Revisá la copia de M4 y DEFENSA_TPI.md.' >&2
      exit 1
    fi
    if [[ ! -s .env.defensa ]]; then
      (umask 077; docker run --rm --entrypoint python "$M4_IMAGE" -c \
        'import secrets; print("M3_TECH_SECRET=" + secrets.token_hex(24))' > .env.defensa.tmp)
      mv .env.defensa.tmp .env.defensa
    fi
    mkdir -p .local/defensa/keycloak
    realm_before=$({ cksum < .local/defensa/keycloak/realm-m3-local.json; } 2>/dev/null || true)
    # Copia el realm existente y agrega la identidad técnica para M3 → M4.
    docker run --rm -i --user "$(id -u):$(id -g)" --env-file .env.defensa \
      -v "$PWD/scripts/keycloak:/input:ro" -v "$PWD/.local/defensa/keycloak:/output" \
      --entrypoint python "$M4_IMAGE" - <<'PY'
import json, os
from pathlib import Path
realm = json.loads(Path('/input/realm-m3-local.json').read_text())
if not any(role.get('name') == 'conductores-be' for role in realm['roles']['realm']):
    realm['roles']['realm'].append({'name': 'conductores-be'})
mappers = next((c['protocolMappers'] for c in realm['clients'] if c.get('protocolMappers')), [])
realm['clients'].append({
    'clientId': 'm3-m4-demo', 'enabled': True, 'protocol': 'openid-connect',
    'publicClient': False, 'serviceAccountsEnabled': True,
    'standardFlowEnabled': False, 'secret': os.environ['M3_TECH_SECRET'],
    'protocolMappers': mappers})
realm['users'].append({
    'username': 'service-account-m3-m4-demo', 'enabled': True,
    'serviceAccountClientId': 'm3-m4-demo', 'realmRoles': ['conductores-be']})
Path('/output/realm-m3-local.json').write_text(json.dumps(realm, indent=2))
PY
    realm_after=$(cksum < .local/defensa/keycloak/realm-m3-local.json)
    # Secreto del cliente oficial de M4 (grupo-03): M4 lo usa para consultar a M3 y token-m4 para el front de M4.
    if ! grep -q '^M4_CLIENT_SECRET=' .env.defensa; then
      docker run --rm -i --entrypoint python "$M4_IMAGE" -c \
        'import json,sys; c=[c for c in json.load(sys.stdin)["clients"] if c["clientId"]=="grupo-03"][0]; print("M4_CLIENT_SECRET="+c["secret"])' \
        < scripts/keycloak/realm-m3-local.json >> .env.defensa
    fi
    # Si .env.defensa se regeneró (se borró o se volvió a clonar el repo), M3_TECH_SECRET cambió, pero dos cosas
    # guardan el valor viejo: el volumen de Postgres de M4 (la contraseña se fija solo al crearlo) y Keycloak
    # (importa el realm solo al crear el contenedor). Se comprueba cada una y se recrea solo la que quedó vieja.
    tech_secret=$(grep '^M3_TECH_SECRET=' .env.defensa | cut -d= -f2-)
    "${COMPOSE[@]}" up -d --wait m4-postgres > /dev/null
    if ! "${COMPOSE[@]}" exec -T -e PGPASSWORD="$tech_secret" m4-postgres \
        psql -h m4-postgres -U m4_local -d m4_db -c 'select 1' > /dev/null 2>&1; then
      echo 'La contraseña de la base de M4 no coincide con .env.defensa. Se conservó el volumen; revisá la configuración antes de continuar.' >&2
      exit 1
    fi
    if docker inspect m1-keycloak-local > /dev/null 2>&1; then
      "${COMPOSE[@]}" up -d keycloak > /dev/null
      for _ in $(seq 60); do
        code=$(curl --silent --write-out '\n%{http_code}' \
          http://localhost:8080/realms/ds-2026-realm/protocol/openid-connect/token \
          -d grant_type=client_credentials -d client_id=m3-m4-demo --data-urlencode "client_secret=$tech_secret" \
          | tail -1 || true)
        [[ "$code" == 200 || "$code" == 401 || "$code" == 400 ]] && break
        sleep 2
      done
      if [[ "$code" != 200 || "$realm_before" != "$realm_after" ]]; then
        echo 'Keycloak tiene un realm anterior; no se reemplaza para conservar sus datos.' >&2
        echo 'Revisá el contenedor anterior antes de crear el nuevo realm.' >&2
        exit 1
      fi
    fi
    chmod 755 .local/defensa/keycloak
    chmod 644 .local/defensa/keycloak/realm-m3-local.json
    # Docker reutiliza las capas que no cambiaron y reconstruye los módulos actualizados.
    "${COMPOSE[@]}" build m3-app m4 m4-front
    "${COMPOSE[@]}" up -d --no-build --wait --wait-timeout 300
    "${COMPOSE[@]}" exec -T postgres psql -v ON_ERROR_STOP=1 -U m3_user -d m3_db < scripts/seed-local.sql
    echo 'Listo. M3: http://localhost:3003 · DRIVER: m3-driver · OPERATOR: m3-operator'
    echo 'M1 (Keycloak): http://localhost:8080/admin · M4 (front): http://localhost:8040'
    echo 'Guía y contraseñas de prueba: DEFENSA_TPI.md'
    ;;
  estado)
    "${COMPOSE[@]}" ps
    curl --fail --silent --show-error --max-time 5 http://localhost:8080/realms/ds-2026-realm/.well-known/openid-configuration > /dev/null
    echo 'M1 OK'
    curl --fail --silent --show-error --max-time 5 --write-out '\nM3 OK\n' http://localhost:3003/health/ready
    curl --fail --silent --show-error --max-time 5 --write-out '\nM4 OK\n' http://localhost:8004/health/ready
    curl --fail --silent --show-error --max-time 5 http://localhost:8040/ > /dev/null && echo 'Front M4 OK'
    "${COMPOSE[@]}" exec -T postgres pg_isready -U m3_user -d m3_db
    ;;
  logs) "${COMPOSE[@]}" logs -f --tail=30 m3-app m4 ;;
  interfaz-m4)
    "${COMPOSE[@]}" up -d --wait --wait-timeout 120 m4-front
    echo 'Interfaz oficial M4: http://localhost:8040'
    ;;
  token-m4)
    if [[ -n "${WAYLAND_DISPLAY:-}" ]] && command -v wl-copy > /dev/null; then
      COPY=(wl-copy)
    elif [[ -n "${DISPLAY:-}" ]] && command -v xclip > /dev/null; then
      COPY=(xclip -selection clipboard)
    else
      echo 'Abrí una terminal gráfica con wl-copy o xclip para copiar el token.' >&2
      exit 1
    fi
    # El token va al portapapeles y no se imprime en la terminal.
    secret=$(grep '^M4_CLIENT_SECRET=' .env.defensa | cut -d= -f2-)
    curl --fail --silent --show-error http://localhost:8080/realms/ds-2026-realm/protocol/openid-connect/token \
      -d grant_type=client_credentials -d client_id=grupo-03 --data-urlencode "client_secret=$secret" \
      | sed -E 's/.*"access_token":"([^"]+)".*/\1/' | "${COPY[@]}"
    echo 'Token de prueba copiado. Pegalo en la interfaz M4: http://localhost:8040'
    ;;
  parar) "${COMPOSE[@]}" stop ;;
  *) echo 'Uso: bash scripts/defensa.sh iniciar|preparar|estado|logs|interfaz-m4|token-m4|parar' >&2; exit 1 ;;
esac
