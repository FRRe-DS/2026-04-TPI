#!/usr/bin/env bash
# Smoke test End-to-End black-box HTTP para M3 (Grupo 02).
# Verifica salud, rechazo 401 sin JWT, autenticación OIDC contra Keycloak local,
# consulta de perfil, flujo documental y endpoint de contrato T7 (/api/v1/conductores/{id}/estado).
set -euo pipefail

M3_BASE_URL="${M3_BASE_URL:-http://localhost:3003}"
KEYCLOAK_TOKEN_URL="${KEYCLOAK_TOKEN_URL:-http://localhost:8080/realms/ds-2026-realm/protocol/openid-connect/token}"
OIDC_CLIENT_ID="${OIDC_CLIENT_ID:-m3-web-client}"

DRIVER_USER="${DRIVER_USER:-m3-driver}"
DRIVER_PASS="${DRIVER_PASS:-m3-driver-123}"
NEW_DRIVER_USER="${NEW_DRIVER_USER:-m3-alta-prueba}"
NEW_DRIVER_PASS="${NEW_DRIVER_PASS:-m3-alta-prueba-local}"
OPERATOR_USER="${OPERATOR_USER:-m3-operator}"
OPERATOR_PASS="${OPERATOR_PASS:-m3-operator-local}"
SEED_DRIVER_ID="${SEED_DRIVER_ID:-f0000000-0000-0000-0000-000000000002}"

for bin in curl python3; do
  command -v "$bin" >/dev/null || { echo "[E2E] Falta binario requerido: $bin" >&2; exit 1; }
done

echo "[E2E] 1. Verificando salud de M3 en ${M3_BASE_URL}/actuator/health/readiness ..."
health_code="$(curl -s -o /dev/null -w "%{http_code}" "${M3_BASE_URL}/actuator/health/readiness" || true)"
if [[ "$health_code" != "200" ]]; then
  health_code="$(curl -s -o /dev/null -w "%{http_code}" "${M3_BASE_URL}/actuator/health" || true)"
fi
if [[ "$health_code" != "200" ]]; then
  echo "[E2E] M3 no respondió 200 OK en /actuator/health (status=${health_code})." >&2
  exit 1
fi
echo "[E2E]    OK (${health_code})"

echo "[E2E] 2. Verificando rechazo 401 Unauthorized sin token JWT ..."
unauth_code="$(curl -s -o /dev/null -w "%{http_code}" "${M3_BASE_URL}/api/v1/me/driver")"
if [[ "$unauth_code" != "401" ]]; then
  echo "[E2E] Se esperaba 401 sin token y respondió ${unauth_code}." >&2
  exit 1
fi
echo "[E2E]    OK (401 Unauthorized)"

fetch_token() {
  local username="$1"
  local password="$2"
  local resp
  resp="$(curl -fsS -X POST "${KEYCLOAK_TOKEN_URL}" \
    -H "Content-Type: application/x-www-form-urlencoded" \
    -d "grant_type=password" \
    -d "client_id=${OIDC_CLIENT_ID}" \
    -d "username=${username}" \
    -d "password=${password}")"
  python3 -c 'import json, sys; print(json.load(sys.stdin)["access_token"])' <<< "$resp"
}

echo "[E2E] 3. Obteniendo tokens OIDC desde Keycloak (${KEYCLOAK_TOKEN_URL}) ..."
DRIVER_TOKEN="$(fetch_token "${DRIVER_USER}" "${DRIVER_PASS}")"
OPERATOR_TOKEN="$(fetch_token "${OPERATOR_USER}" "${OPERATOR_PASS}")"

echo "[E2E] 4. Consultando perfil autenticado GET /api/v1/me/driver ..."
me_code="$(curl -s -o /tmp/e2e_me.json -w "%{http_code}" \
  -H "Authorization: Bearer ${DRIVER_TOKEN}" \
  "${M3_BASE_URL}/api/v1/me/driver")"
if [[ "$me_code" != "200" ]]; then
  echo "[E2E] Error consultando /api/v1/me/driver (status=${me_code}):" >&2
  cat /tmp/e2e_me.json >&2
  exit 1
fi
driver_id="$(python3 -c 'import json; print(json.load(open("/tmp/e2e_me.json"))["id"])')"
echo "[E2E]    Conductor autenticado ID=${driver_id}"

echo "[E2E] 5. Consultando elegibilidad como operador GET /api/v1/integration/drivers/${driver_id}/eligibility ..."
elig_code="$(curl -s -o /tmp/e2e_elig.json -w "%{http_code}" \
  -H "Authorization: Bearer ${OPERATOR_TOKEN}" \
  "${M3_BASE_URL}/api/v1/integration/drivers/${driver_id}/eligibility")"
if [[ "$elig_code" != "200" ]]; then
  echo "[E2E] Error consultando elegibilidad (status=${elig_code})." >&2
  cat /tmp/e2e_elig.json >&2
  exit 1
fi
echo "[E2E]    Respuesta elegibilidad: $(cat /tmp/e2e_elig.json)"

echo "[E2E] 6. Consultando contrato T7 GET /api/v1/conductores/${driver_id}/estado ..."
estado_code="$(curl -s -o /tmp/e2e_estado.json -w "%{http_code}" \
  -H "Authorization: Bearer ${DRIVER_TOKEN}" \
  "${M3_BASE_URL}/api/v1/conductores/${driver_id}/estado")"
if [[ "$estado_code" != "200" ]]; then
  echo "[E2E] Error consultando contrato T7 /estado (status=${estado_code})." >&2
  cat /tmp/e2e_estado.json >&2
  exit 1
fi
echo "[E2E]    Estado operativo T7: $(cat /tmp/e2e_estado.json)"

echo "[E2E] Smoke test black-box completado con éxito."
