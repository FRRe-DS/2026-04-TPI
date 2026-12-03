#!/usr/bin/env bash
# Corre la prueba de carga con Docker (no hace falta instalar k6) y guarda el resultado en k6/resultados/.
# Uso (desde la raiz del repo): ./k6/correr.sh <usuarios> [duracion] [mas -e VAR=valor...]
#   ej: ./k6/correr.sh 50
#       ./k6/correr.sh 500 1m -e API=http://<ip-del-servidor>
set -e
RAIZ=$(cd "$(dirname "$0")/.." && pwd)
VUS=${1:-50}; DURACION=${2:-1m}; shift $(( $# < 2 ? $# : 2 ))
mkdir -p "$RAIZ/k6/resultados"
NOMBRE="$(date +%Y%m%d-%H%M%S)-g14-${VUS}vus"
docker run --rm -i --network host --user "$(id -u):$(id -g)" \
  -v "$RAIZ:/work" -w /work/k6 grafana/k6:latest run \
  -e VUS="$VUS" -e DURACION="$DURACION" "$@" \
  --summary-export "resultados/$NOMBRE.json" carga-g14.js \
  | tee "$RAIZ/k6/resultados/$NOMBRE.txt"
