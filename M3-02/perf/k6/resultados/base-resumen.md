# Resultado k6 — M3 Grupo 02 (Java 21 / Spring Boot)

- **Escenario:** `base` (50 VUs objetivo)
- **API evaluada:** `http://m3-app:3003/api/v1`
- **Duracion total:** 178.7 s
- **Solicitudes totales:** 2701 (15.12 req/s)
- **Mix observado (objetivo 70/20/10):** GET 1864 (69.6 %) · PATCH 540 (20.2 %) · POST 275 (10.3 %)
- **Tasa de error HTTP:** 8.70 % (429 Rate Limit: 0 | 5xx/Red: 235)

## Latencias globales (`http_req_duration`, ms)

| Promedio | Mediana (p50) | p90 | p95 | p99 | Maximo |
|---:|---:|---:|---:|---:|---:|
| 1772.98 | 194.28 | 10797.84 | 15000.25 | 15002.39 | 15040.84 |

## Latencias por operacion M3 (ms)

| Operacion | Promedio | p90 | p95 | p99 | Maximo |
|---|---:|---:|---:|---:|---:|
| GET /conductores?estado=DISPONIBLE&habilitado=true | 10882.15 | 15001.94 | 15003.19 | 15014.29 | 15040.84 |
| GET /conductores/{id}/estado | 186.72 | 413.76 | 573.91 | 892.00 | 1368.24 |
| GET /conductores/{id} | 314.09 | 685.21 | 871.02 | 1390.10 | 1579.23 |
| PATCH /conductores/{id}/estado | 221.54 | 483.41 | 598.84 | 815.03 | 1285.34 |
| POST /drivers (alta) | 128.26 | 279.31 | 339.57 | 525.52 | 709.94 |
