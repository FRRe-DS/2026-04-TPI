#!/usr/bin/env bash
set -euo pipefail

# Levanta el stack completo de M3 Grupo 02 + Observabilidad Local (Prometheus + Tempo + Grafana en :3001),
# configura el usuario/vista SQL del Gauge (m3_otel) y asegura el conductor semilla habilitado y DISPONIBLE
# (a1f3c5d7-2b4e-4f60-8a91-3c5e7d9f0002) para paridad total con Grupo 15.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
RAIZ="$(cd "$SCRIPT_DIR/../.." && pwd)"
cd "$RAIZ"

ENV_OBS=".env.observability.local"
if [ ! -f "$ENV_OBS" ]; then
  RAND_PWD="$(python3 -c 'import secrets; print(secrets.token_hex(32))')"
  printf "# Generado localmente. No versionar.\nOTEL_SQL_PASSWORD=%s\n" "$RAND_PWD" > "$ENV_OBS"
  chmod 600 "$ENV_OBS"
  echo "==> Generado $ENV_OBS local."
fi

COMPOSE_CMD=(
  docker compose
  --env-file "$ENV_OBS"
  -f compose.yaml
  -f compose.observability.yaml
  -f compose.grafana-local.yaml
)

echo "==> Construyendo y levantando contenedores (M3 + Postgres + Keycloak + Collector + Prometheus + Tempo + Grafana)..."
"${COMPOSE_CMD[@]}" up -d --build

echo "==> Esperando salud de M3 (/health/ready)..."
for _ in $(seq 1 60); do
  if curl -fsS http://localhost:3003/health/ready >/dev/null 2>&1; then
    echo "    M3 listo en http://localhost:3003"
    break
  fi
  sleep 2
done
curl -fsS http://localhost:3003/health/ready >/dev/null

echo "==> Esperando realm ds-2026-realm en Keycloak (:8080)..."
for _ in $(seq 1 60); do
  if curl -fsS http://localhost:8080/realms/ds-2026-realm/.well-known/openid-configuration >/dev/null 2>&1; then
    echo "    Keycloak listo en http://localhost:8080"
    break
  fi
  sleep 2
done
curl -fsS http://localhost:8080/realms/ds-2026-realm/.well-known/openid-configuration >/dev/null

echo "==> Configurando rol m3_otel, vista observability.available_drivers y conductor semilla DISPONIBLE..."
python3 observability/setup-local.py

docker exec -i m3_postgres psql -v ON_ERROR_STOP=1 -U m3_user -d m3_db <<'SQL'
DO $$
DECLARE
  v_driver_id uuid := 'a1f3c5d7-2b4e-4f60-8a91-3c5e7d9f0002';
  v_vehicle_id uuid := 'b2f3c5d7-2b4e-4f60-8a91-3c5e7d9f0002';
  v_lic_id uuid := 'c3f3c5d7-2b4e-4f60-8a91-3c5e7d9f0002';
  v_ins_id uuid := 'd4f3c5d7-2b4e-4f60-8a91-3c5e7d9f0002';
  v_reg_id uuid := 'e5f3c5d7-2b4e-4f60-8a91-3c5e7d9f0002';
  v_intent_id uuid := 'f6f3c5d7-2b4e-4f60-8a91-3c5e7d9f0002';
BEGIN
  INSERT INTO drivers (
    id, identity_subject, display_name, dni, first_name, last_name, phone, email,
    qualification_status, version, created_at, updated_at
  ) VALUES (
    v_driver_id, 'seed-bruno-gomez', 'Bruno Gomez', '30111222', 'Bruno', 'Gomez',
    '+5493624111222', 'bruno.gomez@m3.local', 'APPROVED', 1, now(), now()
  ) ON CONFLICT (id) DO UPDATE
    SET qualification_status = 'APPROVED', updated_at = now();

  INSERT INTO vehicles (
    id, driver_id, vehicle_type, service_types, service_categories, country_code, plate,
    make, model, model_year, color, capacity, qualification_status, driver_version, created_at, updated_at
  ) VALUES (
    v_vehicle_id, v_driver_id, 'AUTO', 'AUTO', 'STANDARD', 'AR', 'SEED002',
    'Toyota', 'Etios', 2023, 'Gris', 4, 'APPROVED', 1, now(), now()
  ) ON CONFLICT (id) DO UPDATE
    SET qualification_status = 'APPROVED', updated_at = now();

  INSERT INTO documents (
    id, driver_id, vehicle_id, document_type, document_number, issuing_entity,
    issued_at, valid_until, status, is_current, revision, driver_version, storage_reference, created_at
  ) VALUES
    (v_lic_id, v_driver_id, NULL, 'LICENSE', 'LIC-SEED-002', 'Municipio Resistencia',
     now() - interval '30 days', now() + interval '365 days', 'APPROVED', true, 1, 1, 'https://files.m3.local/lic-seed.pdf', now()),
    (v_ins_id, v_driver_id, v_vehicle_id, 'INSURANCE', 'INS-SEED-002', 'Seguros Norte',
     now() - interval '30 days', now() + interval '365 days', 'APPROVED', true, 1, 1, 'https://files.m3.local/ins-seed.pdf', now()),
    (v_reg_id, v_driver_id, v_vehicle_id, 'VEHICLE_REGISTRATION', 'REG-SEED-002', 'DNRPA',
     now() - interval '30 days', now() + interval '365 days', 'APPROVED', true, 1, 1, 'https://files.m3.local/reg-seed.pdf', now())
  ON CONFLICT (id) DO UPDATE
    SET status = 'APPROVED', is_current = true, valid_until = now() + interval '365 days';

  INSERT INTO document_service_types (document_id, service_type)
  VALUES (v_lic_id, 'AUTO')
  ON CONFLICT DO NOTHING;

  INSERT INTO availability_intents (
    id, driver_id, vehicle_id, connected, available, occupied, status,
    desired_version, applied_version, created_at, updated_at, synced_at
  ) VALUES (
    v_intent_id, v_driver_id, v_vehicle_id, true, true, false, 'APPLIED',
    1, 1, now(), now(), now()
  ) ON CONFLICT (driver_id) DO UPDATE
    SET vehicle_id = v_vehicle_id, connected = true, available = true, occupied = false,
        status = 'APPLIED', applied_version = availability_intents.desired_version, updated_at = now();
END $$;
SQL

# Reinicia el collector para que tome de inmediato la clave OTEL_SQL_PASSWORD y emita el primer Gauge
"${COMPOSE_CMD[@]}" restart otel-collector

echo ""
echo "=================================================================="
echo " Entorno listo:"
echo "  - API M3:        http://localhost:3003/health/ready"
echo "  - Keycloak:      http://localhost:8080"
echo "  - Prometheus:    http://localhost:9090"
echo "  - Grafana Local: http://localhost:3001 (Dashboard M3 pre-cargado)"
echo "=================================================================="
