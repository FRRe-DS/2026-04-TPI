# Resultado k6 — M3 Grupo 02 (Java 21 / Spring Boot)

- **Escenario:** `alto` (500 VUs objetivo)
- **API evaluada:** `http://m3-app:3003/api/v1`
- **Duracion total:** 196.0 s
- **Solicitudes totales:** 6211 (31.68 req/s)
- **Mix observado (objetivo 70/20/10):** GET 4351 (70.3 %) · PATCH 1233 (19.9 %) · POST 605 (9.8 %)
- **Tasa de error HTTP:** 75.78 % (429 Rate Limit: 0 | 5xx/Red: 4707)

## Latencias globales (`http_req_duration`, ms)

| Promedio | Mediana (p50) | p90 | p95 | p99 | Maximo |
|---:|---:|---:|---:|---:|---:|
| 11708.40 | 14997.54 | 15000.82 | 15001.40 | 15006.10 | 15021.00 |

## Latencias por operacion M3 (ms)

| Operacion | Promedio | p90 | p95 | p99 | Maximo |
|---|---:|---:|---:|---:|---:|
| GET /conductores?estado=DISPONIBLE&habilitado=true | 14212.21 | 15001.24 | 15002.56 | 15009.69 | 15020.36 |
| GET /conductores/{id}/estado | 11085.01 | 15000.79 | 15001.29 | 15004.93 | 15019.53 |
| GET /conductores/{id} | 11639.22 | 15000.76 | 15001.21 | 15004.02 | 15014.29 |
| PATCH /conductores/{id}/estado | 11208.70 | 15000.75 | 15001.30 | 15006.22 | 15021.00 |
| POST /drivers (alta) | 11349.00 | 15000.73 | 15001.22 | 15005.93 | 15019.67 |
