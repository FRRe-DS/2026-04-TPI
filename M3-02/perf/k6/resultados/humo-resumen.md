# Resultado k6 — M3 Grupo 02 (Java 21 / Spring Boot)

- **Escenario:** `humo` (5 VUs objetivo)
- **API evaluada:** `http://m3-app:3003/api/v1`
- **Duracion total:** 36.2 s
- **Solicitudes totales:** 160 (4.42 req/s)
- **Mix observado (objetivo 70/20/10):** GET 99 (71.7 %) · PATCH 29 (21.0 %) · POST 10 (7.2 %)
- **Tasa de error HTTP:** 0.00 % (429 Rate Limit: 0 | 5xx/Red: 0)

## Latencias globales (`http_req_duration`, ms)

| Promedio | Mediana (p50) | p90 | p95 | p99 | Maximo |
|---:|---:|---:|---:|---:|---:|
| 31.74 | 12.61 | 94.09 | 122.80 | 183.49 | 495.91 |

## Latencias por operacion M3 (ms)

| Operacion | Promedio | p90 | p95 | p99 | Maximo |
|---|---:|---:|---:|---:|---:|
| GET /conductores?estado=DISPONIBLE&habilitado=true | 114.45 | 176.09 | 181.18 | 185.49 | 186.60 |
| GET /conductores/{id}/estado | 7.94 | 9.93 | 10.16 | 12.70 | 14.50 |
| GET /conductores/{id} | 12.10 | 15.37 | 17.70 | 26.84 | 30.73 |
| PATCH /conductores/{id}/estado | 26.31 | 32.82 | 37.30 | 72.42 | 84.96 |
| POST /drivers (alta) | 15.08 | 23.43 | 26.21 | 28.42 | 28.98 |
