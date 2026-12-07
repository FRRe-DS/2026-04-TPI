# Pruebas de Carga y Estrés con `k6` · M3 Grupo 02 (Java 21 / Spring Boot)

Suite modular de pruebas de rendimiento homologada **1 a 1** con `perf/k6/` del Grupo 15 (Python / FastAPI) bajo los 4 criterios de comparación justa:

1. **Mismos 4 escenarios (`stages`):**
   - `base`: **50 VUs** (`30s` ramp-up · `2m` meseta · `15s` ramp-down)
   - `intermedio`: **100 VUs** (`30s` · `2m` · `15s`)
   - `alto`: **500 VUs** (`45s` · `2m` · `15s`)
   - `extremo`: **1000 VUs** (`60s` · `2m` · `15s`)
   - *(Adicional `humo`: 5 VUs durante 35s para verificación rápida)*
2. **Mismo mix de operaciones (`70 % GET · 20 % PATCH · 10 % POST`):**
   - `35 %` `GET /api/v1/conductores/{seed_id}/estado` (`m3_consultar_estado_duration`)
   - `20 %` `GET /api/v1/conductores/{id}` sobre pool sintético (`m3_obtener_conductor_duration`)
   - `15 %` `GET /api/v1/conductores?estado=DISPONIBLE&habilitado=true` (`m3_listar_duration`)
   - `20 %` `PATCH /api/v1/conductores/{id}/estado` (`CONECTADO` / `DESCONECTADO`, `m3_actualizar_estado_duration`)
   - `10 %` `POST /api/v1/drivers` alta nueva única (`m3_alta_conductor_duration`)
3. **Autenticación fuera de la ventana medida (`setup()`):** Solicita un único JWT real a Keycloak al inicio y pre-crea un pool sintético de 20 conductores para evitar contención artificial de lock sobre una única fila.
4. **Misma salida de métricas:** Exporta en `perf/k6/resultados/` los archivos `<escenario>-resumen.json`, `<escenario>-resumen.md` y `<escenario>-metricas.csv` con `p90`, `p95`, `p99`, `http_reqs` (`req/s`) y tasa de errores.

---

## Paso a paso rápido (100 % Local con Grafana incluido)

### 1. Levantar todo el entorno + Grafana Local (1 solo comando)
Con Docker Desktop abierto, desde la raíz de `2026-02-TPI`:

```bash
bash perf/k6/preparar-local.sh
```

Esto levanta `M3 + PostgreSQL + Keycloak + OTel Collector + Prometheus + Tempo + Loki + Grafana` y deja listo el conductor semilla `DISPONIBLE`.

### 2. Ejecutar las pruebas `k6`
- **Validación rápida de humo (35 s):**
  ```bash
  bash perf/k6/ejecutar.sh humo
  ```
- **Un escenario puntual (`base` | `intermedio` | `alto` | `extremo`):**
  ```bash
  bash perf/k6/ejecutar.sh base
  ```
- **Los 4 escenarios completos en secuencia automática (`50 -> 100 -> 500 -> 1000 VUs`):**
  ```bash
  bash perf/k6/ejecutar.sh todos
  ```
- *(En Windows PowerShell también podés usar `.\perf\k6\ejecutar.ps1 -Escenario base -UsarDocker`).*

### 3. Ver resultados en Grafana Local y en archivos
1. **Reportes listos para el informe:** Abrí `perf/k6/resultados/<escenario>-resumen.md` (tablas Markdown listas) y `<escenario>-resumen.json`.
2. **Dashboard en Grafana Local:** Abrí en el navegador **[http://localhost:3001](http://localhost:3001)** (no pide contraseña; entra directo al dashboard **M3 · Grupo 02 · Conductores y Vehículos** con las 3 métricas de negocio, RPS HTTP, p95, CPU, Memoria JVM y paneles de logs).
3. **Trazas distribuidas (HTTP + SQL) en Tempo:** En `http://localhost:3001/explore`, elegí el datasource **Tempo (M3 Local)** y ejecutá `{ resource.service.name = "m3-drivers-vehicles" }` en la pestaña **Search / TraceQL** para inspeccionar los spans JDBC de cada alta o cambio de estado.
4. **Logs en Loki:** En `http://localhost:3001/explore`, elegí **Loki (M3 Local)** y ejecutá `{service_name="m3-drivers-vehicles"} | severity_text=~"WARN|ERROR"`. Cada línea trae el enlace **Ver traza en Tempo**; desde un span, **Logs for this span** hace el camino inverso.
