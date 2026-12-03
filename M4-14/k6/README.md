# Pruebas de carga con k6 (M4 – G14)

El script simula usuarios que recorren el flujo principal de M4:
**ubicación → estado operativo (disponible) → cercanos → reserva → estimación**.
Se basa en `e2e/flujo.py`. G14 no pide token.

- Cada recorrido usa un conductor nuevo, con coordenadas al azar alrededor de Resistencia.
- Cada usuario: subida de 30 s, tiempo sostenido (`DURACION`), bajada de 15 s y 1 s de espera entre recorridos.
- Umbrales: menos de 1 % de errores y p95 por debajo de 1 s, en total y por paso (el resumen muestra cada paso).

## Cómo correrlo

Hace falta Docker; k6 corre en un contenedor (`grafana/k6`), no hay que instalarlo.

```bash
# Contra el ambiente local (deploy/compose.ambiente.yml levantado, puerto 3000)
./k6/correr.sh 50            # 50 usuarios, 1 minuto sostenido
./k6/correr.sh 500 2m        # 500 usuarios, 2 minutos

# Contra el servidor
./k6/correr.sh 100 1m -e API=http://<ip-del-servidor>

# Tabla con pedidos/s, errores y p95 por paso de varias corridas
./k6/resumen.sh k6/resultados/aws-29-11/g14-*vus.json
```

Cada corrida guarda el resumen en `k6/resultados/` (`.txt` legible y `.json`).

## Resultados

### En AWS, 29/11/2026 (con desglose por paso)

| Usuarios | Pedidos/s | p95 total | Errores | p95 ubicación | p95 estado | p95 cercanos | p95 reserva | p95 estimación |
|---|---|---|---|---|---|---|---|---|
| 50 | 44 | 3,5 s | 0 % | 268 ms | 233 ms | 4,6 s | 230 ms | 249 ms |
| 100 | 42,1 | 9,5 s | 0 % | 229 ms | 227 ms | 9,9 s | 234 ms | 222 ms |
| 500 | 34 | 60 s | 8,2 % | 332 ms | 320 ms | 60 s (timeout) | 342 ms | 311 ms |
| 1000 | 86,5* | 47,3 s | 58,7 % | 7,6 s | 4,7 s | 55,5 s | falla | falla |

\* Con 1000 usuarios los pedidos/s suben porque la mayoría falla rápido: ningún «cercanos» respondió bien y casi
todas las reservas y estimaciones fallaron.

Del lado del servidor (sondas de salud del Grafana de G14, `resultados/aws-29-11/g14-sondas-salud.txt`): con 50,
100 y 500 usuarios la app respondió siempre (la sonda pasó de ~1,5 ms a 44 ms como máximo). Con 1000 usuarios
6 de 21 sondas fallaron (20:04–20:05 UTC): la app dejó de responder un minuto y se recuperó sola.

Antes de empezar, una sola búsqueda de cercanos sin carga ya tardaba ~0,85 s (`g14-linea-base.txt`).

### En AWS, 28/11/2026

| Usuarios | Pedidos/s | p50 | p95 | Errores |
|---|---|---|---|---|
| 50 | 84 | 0,2 s | 0,6 s | 0 % |
| 100 | 74 | 0,2 s | 4,8 s | 0 % |

La latencia mínima (~180 ms) es la ida y vuelta de red hasta la región `us-east-2`.

### En una compu local

| Usuarios | Pedidos/s | p95 | Errores |
|---|---|---|---|
| 50 | 93 | 1,3 s | 0 % |
| 100 | 77 | 4,9 s | 0 % |
| 500 | 45 | 38 s | 0 % |
| 1000 | 42 | 60 s | 10 % (timeouts en cercanos) |

## Hallazgos

1. **«Cercanos» es el cuello de botella.** Es el único paso que se degrada: con 100 usuarios tarda 9,9 s (p95)
   mientras los demás siguen en ~230 ms, que es casi todo red. Al subir los usuarios, los pedidos/s bajan.
2. **El resto de la API no se arrastra.** Como Node atiende las consultas a Redis sin bloquear, ubicación, estado,
   reserva y estimación no se frenan aunque cercanos esté lento; recién con 1000 usuarios se cae todo.
3. **Por qué cercanos es lento:** `GEOSEARCH` devuelve todos los conductores del radio, sin límite (`COUNT`), y por
   cada uno se hacen 3 consultas a Redis (`activo`, `disponibles`, `reserva`), una detrás de otra.
4. **El índice geográfico crece sin límite, y el rendimiento cae con el tiempo.** Cuando la ubicación de un
   conductor vence, sigue en `conductores_geo`. Entre el 28/11 y el 29/11, con los conductores que se fueron
   sumando, la capacidad con 50 usuarios bajó de 84 a 44 pedidos/s y el p95 subió de 0,6 a 3,5 s; el 29/11 una
   búsqueda sin carga ya tardaba ~0,85 s.
5. **Posibles mejoras:** usar `COUNT` en `GEOSEARCH`, agrupar las consultas por candidato en un pipeline de Redis
   (como ya hace `GET /api/v1/conductores`) y sacar de `conductores_geo` a los conductores vencidos.
