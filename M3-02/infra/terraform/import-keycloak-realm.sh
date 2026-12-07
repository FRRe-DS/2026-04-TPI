#!/usr/bin/env bash
set -euo pipefail

# Importa el realm ds-2025-realm en el Keycloak desplegado en Azure usando la URL real de M3.
# Uso:
#   KEYCLOAK_ADMIN_PASSWORD="..." ./import-keycloak-realm.sh

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
KEYCLOAK_ADMIN_USERNAME="${KEYCLOAK_ADMIN_USERNAME:-admin}"
REALM_NAME="${REALM_NAME:-ds-2025-realm}"

if [[ -z "${KEYCLOAK_ADMIN_PASSWORD:-}" ]]; then
  echo "Error: definí KEYCLOAK_ADMIN_PASSWORD antes de ejecutar este script." >&2
  exit 1
fi

KEYCLOAK_URL="$(terraform -chdir="$SCRIPT_DIR" output -raw keycloak_url)"
M3_URL="$(terraform -chdir="$SCRIPT_DIR" output -raw m3_url)"

echo "Keycloak URL: $KEYCLOAK_URL"
echo "M3 URL:       $M3_URL"

echo "Obteniendo token de administrador de Keycloak..."
TOKEN="$(curl --fail --silent --show-error -X POST \
  "${KEYCLOAK_URL}/realms/master/protocol/openid-connect/token" \
  -H "Content-Type: application/x-www-form-urlencoded" \
  -d "client_id=admin-cli" \
  -d "grant_type=password" \
  -d "username=${KEYCLOAK_ADMIN_USERNAME}" \
  -d "password=${KEYCLOAK_ADMIN_PASSWORD}" | python3 -c 'import json,sys; print(json.load(sys.stdin)["access_token"])')"

TMP_REALM="$(mktemp)"
trap 'rm -f "$TMP_REALM"' EXIT

sed -e "s|\${realm_name}|${REALM_NAME}|g" \
    -e "s|\${m3_url}|${M3_URL}|g" \
    "${SCRIPT_DIR}/templates/realm-azure.json.tftpl" > "$TMP_REALM"

echo "Importando realm '${REALM_NAME}'..."
HTTP_CODE="$(curl --silent --show-error -o /tmp/kc_import_resp.txt -w "%{http_code}" \
  -X POST "${KEYCLOAK_URL}/admin/realms" \
  -H "Authorization: Bearer ${TOKEN}" \
  -H "Content-Type: application/json" \
  --data-binary "@${TMP_REALM}")"

if [[ "$HTTP_CODE" == "201" ]]; then
  echo "Realm '${REALM_NAME}' importado correctamente."
elif [[ "$HTTP_CODE" == "409" ]]; then
  echo "El realm '${REALM_NAME}' ya existía en Keycloak (409 Conflict)."
else
  echo "Error al importar realm (HTTP ${HTTP_CODE}):" >&2
  cat /tmp/kc_import_resp.txt >&2
  exit 1
fi
