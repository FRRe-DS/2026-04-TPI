# Resultado k6 — M3 Grupo 02 (Java 21 / Spring Boot)

- **Escenario:** `intermedio` (100 VUs objetivo)
- **API evaluada:** `http://m3-app:3003/api/v1`
- **Duracion total:** 177.5 s
- **Solicitudes totales:** 2557 (14.40 req/s)
- **Mix observado (objetivo 70/20/10):** GET 1744 (68.8 %) · PATCH 527 (20.8 %) · POST 264 (10.4 %)
- **Tasa de error HTTP:** 13.61 % (429 Rate Limit: 0 | 5xx/Red: 348)

## Latencias globales (`http_req_duration`, ms)

| Promedio | Mediana (p50) | p90 | p95 | p99 | Maximo |
|---:|---:|---:|---:|---:|---:|
| 4791.32 | 872.02 | 14997.32 | 15000.88 | 15004.45 | 15033.68 |

## Latencias por operacion M3 (ms)

| Operacion | Promedio | p90 | p95 | p99 | Maximo |
|---|---:|---:|---:|---:|---:|
| GET /conductores?estado=DISPONIBLE&habilitado=true | 12612.53 | 15002.66 | 15004.85 | 15012.54 | 15033.68 |
| GET /conductores/{id}/estado | 3196.98 | 11401.11 | 12426.40 | 14777.47 | 15004.43 |
| GET /conductores/{id} | 3809.82 | 12273.77 | 13205.97 | 15001.84 | 15009.68 |
| PATCH /conductores/{id}/estado | 3473.73 | 11845.79 | 12979.79 | 14976.46 | 15001.83 |
| POST /drivers (alta) | 3128.90 | 10728.43 | 12564.66 | 14944.85 | 15001.55 |
