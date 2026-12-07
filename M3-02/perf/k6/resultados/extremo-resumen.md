# Resultado k6 — M3 Grupo 02 (Java 21 / Spring Boot)

- **Escenario:** `extremo` (1000 VUs objetivo)
- **API evaluada:** `http://m3-app:3003/api/v1`
- **Duracion total:** 213.5 s
- **Solicitudes totales:** 11442 (53.59 req/s)
- **Mix observado (objetivo 70/20/10):** GET 7971 (69.8 %) · PATCH 2264 (19.8 %) · POST 1185 (10.4 %)
- **Tasa de error HTTP:** 88.47 % (429 Rate Limit: 0 | 5xx/Red: 10123)

## Latencias globales (`http_req_duration`, ms)

| Promedio | Mediana (p50) | p90 | p95 | p99 | Maximo |
|---:|---:|---:|---:|---:|---:|
| 12620.24 | 14997.25 | 15000.90 | 15001.74 | 15007.13 | 15052.87 |

## Latencias por operacion M3 (ms)

| Operacion | Promedio | p90 | p95 | p99 | Maximo |
|---|---:|---:|---:|---:|---:|
| GET /conductores?estado=DISPONIBLE&habilitado=true | 13921.75 | 15001.29 | 15002.90 | 15008.68 | 15032.29 |
| GET /conductores/{id}/estado | 12360.86 | 15000.89 | 15001.81 | 15006.84 | 15052.87 |
| GET /conductores/{id} | 12481.93 | 15000.85 | 15001.49 | 15005.84 | 15018.72 |
| PATCH /conductores/{id}/estado | 12520.76 | 15000.76 | 15001.33 | 15006.12 | 15019.04 |
| POST /drivers (alta) | 12282.29 | 15000.83 | 15001.33 | 15007.12 | 15025.24 |
