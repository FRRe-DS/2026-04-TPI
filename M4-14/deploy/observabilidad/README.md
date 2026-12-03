# Observabilidad de M4 G14

El dashboard **M4 G14**, en la carpeta **M4**, reproduce los ocho paneles de G03. La API de Express envía métricas y trazas por OTLP al Collector. Prometheus guarda las métricas, Tempo recibe las trazas y Promtail envía los logs de la API a Loki. Grafana y las fuentes de datos se aprovisionan al arrancar.

## Arranque

Con la imagen de G14 que incluye la instrumentación, completá `deploy/.env` a partir de `deploy/ambiente.env.example`. En una instancia existente conservá `IMAGE_TAG` y `API_PORT`, y agregá una clave larga para `GRAFANA_PASSWORD`. El script de despliegue habilita el stack cuando `OBSERVABILITY_ENABLED=true`.

Desde la raíz del repositorio:

```bash
docker compose -f deploy/compose.ambiente.yml -f deploy/observabilidad/compose.observabilidad.yml up -d --wait --wait-timeout 240
docker compose -f deploy/compose.ambiente.yml -f deploy/observabilidad/compose.observabilidad.yml ps
```

Anteponé `sudo` a los comandos de Docker si tu usuario de EC2 lo requiere. En el modo de API sola, el endpoint OTLP queda vacío. El despliegue con observabilidad conserva la base y Redis. Antes de cambiar la API comprueba que los servicios de observabilidad iniciaron.

### Migración del dashboard de sondas que ya corre en EC2

El stack anterior usa los puertos 3000 y 9090 en el host. Si querés validar ambos en paralelo, mantené `GRAFANA_PORT=3001` y agregá `PROMETHEUS_PORT=9091` en `deploy/.env` antes de habilitar la observabilidad. Estos puertos solo se publican en loopback. El dashboard anterior conserva su historial de sondas HTTP. Comprobá memoria y disco antes de mantener ambos stacks levantados. Si conservás ese historial para consulta local, podés detener el stack anterior después de la migración sin borrar sus volúmenes.

Confirmá el nuevo dashboard por túnel. Para validar manualmente por los puertos de migración, podés pasar `--api http://127.0.0.1` y `--prometheus http://127.0.0.1:9091` al verificador de observabilidad. Si la instancia tiene el enlace público temporal, generá un nuevo enlace externo de solo lectura desde el dashboard de G14 y actualizá el proxy HTTPS existente para que apunte a `127.0.0.1:3001` y al nuevo identificador compartido. Conservá el vencimiento y limitá el proxy a la vista compartida, sus recursos estáticos y sus consultas de panel. Compartí el enlace cuando se vean datos. El puerto de administración, Prometheus, Tempo, Loki y OTLP siguen en loopback o en la red interna de Compose.

```bash
ssh -N -L 3001:127.0.0.1:3001 ubuntu@IP_DE_G14
```

Abrí `http://127.0.0.1:3001/d/m4-g14/m4-g14` con el usuario `admin` y la clave local `GRAFANA_PASSWORD`.

## Métricas comparables

| Panel | Definición |
| --- | --- |
| Pedidos/s, latencia HTTP p50/p95/p99 y errores 5xx/s | Histograma de duración del servidor HTTP en milisegundos. Excluye `/health/live` y `/health/ready`. |
| CPU y memoria del proceso | CPU de usuario y sistema como tasa en núcleos. Memoria residente (RSS) en bytes. |
| Duración de búsqueda p50/p95 | Histograma en segundos de la búsqueda de cercanos, con límites de intervalos iguales a G03. |
| Ubicaciones procesadas/s | El contador avanza al completar correctamente una actualización de ubicación. |
| Reservas/s por resultado | Contadores `creada`, `conflicto`, `liberada` e `idempotente`. |

Los dos dashboards utilizan las mismas ventanas de un minuto para las tasas y los percentiles. G14 exporta CPU y RSS desde el proceso Node.js, mientras que G03 los exporta desde Python. G14 elimina en Redis la reserva al liberarla. Una segunda liberación sin reserva activa conserva la respuesta que tenía la API y no suma otra liberación ni un reintento idempotente. Un reintento de reserva del mismo titular con reserva activa sí suma `idempotente`.

## Verificación

En un ambiente de integración con los datos de prueba cargados:

```bash
python3 e2e/flujo.py
python3 e2e/observabilidad.py
```

El CI ejecuta ese flujo con el stack completo. Comprueba las métricas en Prometheus y sigue la misma solicitud desde su encabezado `X-Request-ID` hasta su log en Loki y su traza en Tempo. Para comparar carga, generá tráfico desde otra máquina, usá el mismo patrón de solicitudes y concurrencia en ambos ambientes y elegí el mismo rango de tiempo en Grafana.

Desde Grafana Explore, podés buscar logs con `{service="m4-g14"}` y filtrar por el ID de la solicitud (`trace_id`) o por el ID de traza de OpenTelemetry (`otel_trace_id`). En Tempo, el span HTTP tiene el atributo `m4.request_id`.

## Qué se registra

- **Trazas:** un span por pedido HTTP. Dentro de él, un span por cada comando de Redis (`db.system=redis`).
- **Logs:** con `LOG_DIR` definido, la API escribe en `app.log`, en JSON, una línea por pedido y además todo lo que la app emite por `console.*`, por ejemplo los errores de cada endpoint. Cada línea lleva el ID de la solicitud y el de la traza del pedido en curso. La consola se mantiene para `docker logs`.
