#!/usr/bin/env bash
# Repite el flujo E2E (devops/k6/e2e.js) durante N minutos para que la telemetría de M5 tenga datos
# a lo largo del tiempo (tablero de Grafana Cloud). No es una prueba de carga: 1 VU, una iteración
# por vuelta. Es igual en G04 y G13.
#
# Uso: bash devops/ci/generar_trafico.sh <minutos>
# Requiere k6 y las variables del job e2e: BASE_URL, MOCKS_URL y los tokens M1_* .
set -uo pipefail

minutos="${1:-5}"
fin=$(( $(date +%s) + minutos * 60 ))
vueltas=0
fallidas=0

echo "Generando tráfico durante ${minutos} minutos contra ${BASE_URL}"
while [ "$(date +%s)" -lt "$fin" ]; do
  # Se limpia el registro del mock para que las verificaciones por conteo del E2E sigan valiendo.
  curl -fsS -X DELETE "${MOCKS_URL}/__admin/requests" >/dev/null || true
  if k6 run --quiet --summary-mode=disabled devops/k6/e2e.js >/dev/null 2>&1; then
    vueltas=$((vueltas + 1))
  else
    vueltas=$((vueltas + 1))
    fallidas=$((fallidas + 1))
  fi
  sleep 5
done

resumen="### Tráfico generado\n\n| Vueltas del E2E | Con alguna verificación fallida | Minutos |\n|---:|---:|---:|\n| ${vueltas} | ${fallidas} | ${minutos} |\n"
printf "%b" "$resumen"
[ -n "${GITHUB_STEP_SUMMARY:-}" ] && printf "%b\n" "$resumen" >> "$GITHUB_STEP_SUMMARY"
exit 0
