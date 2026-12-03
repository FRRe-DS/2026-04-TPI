#!/usr/bin/env bash
# Arma una tabla con los resultados de las corridas guardadas por correr.sh (los .json de --summary-export).
# Uso: ./k6/resumen.sh k6/resultados/aws2/g14-*vus.json
export LC_NUMERIC=C
printf "| Corrida | Pedidos/s | p95 total | Errores | p95 ubicación | p95 estado | p95 cercanos | p95 reserva | p95 estimación |\n"
printf "|---|---|---|---|---|---|---|---|---|\n"
for f in "$@"; do
  jq -r --arg n "$(basename "$f" .json)" '
    def ms(x): if x == null then "–" elif x >= 1000 then "\((x/100|round)/10) s" else "\(x|round) ms" end;
    def pct(x): if x == null then "–" else "\((x*1000|round)/10) %" end;
    .metrics as $m
    | ($m["http_req_duration{tipo:api}"] // $m["http_req_duration"]) as $d
    | ($m["http_req_failed{tipo:api}"] // $m["http_req_failed"]) as $e
    | "| \($n) | \(($m.http_reqs.rate*10|round)/10) | \(ms($d["p(95)"])) | \(pct($e.value)) | "
      + ([ "ubicacion","estado-operativo","cercanos","reserva","estimacion" ]
         | map(ms($m["http_req_duration{name:\(.)}"]["p(95)"])) | join(" | ")) + " |"
  ' "$f"
done
