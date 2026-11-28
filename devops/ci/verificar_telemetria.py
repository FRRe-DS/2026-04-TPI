"""Verifica que la telemetría de M5 llegó a grafana/otel-lgtm (métricas, trazas y logs).

Se corre en el job e2e, después de k6: la app exporta por OTLP a otel-lgtm y este script
consulta Prometheus, Tempo y Loki (a través de Grafana) hasta que aparezcan los datos o se
agote el tiempo. Falla si falta alguna señal. Es igual en G04 y G13.

Uso:
    python devops/ci/verificar_telemetria.py --servicio m5-g13 [--namespace m5] [--espera 90]

Puertos de otel-lgtm publicados en el runner: Grafana 3000, Prometheus 9090, Tempo 3200.
Escribe el resultado en $GITHUB_STEP_SUMMARY si existe, y en la salida estándar.
"""

import argparse
import json
import os
import sys
import time
import urllib.parse
import urllib.request

PROMETHEUS = os.environ.get("LGTM_PROMETHEUS", "http://127.0.0.1:9090")
TEMPO = os.environ.get("LGTM_TEMPO", "http://127.0.0.1:3200")
GRAFANA = os.environ.get("LGTM_GRAFANA", "http://127.0.0.1:3000")


def get_json(url: str, params: dict) -> dict:
    pedido = urllib.request.Request(
        f"{url}?{urllib.parse.urlencode(params)}", headers={"Accept": "application/json"}
    )
    with urllib.request.urlopen(pedido, timeout=10) as respuesta:
        return json.load(respuesta)


def prometheus(consulta: str) -> float:
    datos = get_json(f"{PROMETHEUS}/api/v1/query", {"query": consulta})
    resultado = datos.get("data", {}).get("result", [])
    return sum(float(r["value"][1]) for r in resultado)


def chequeos(servicio: str, namespace: str):
    job = f"{namespace}/{servicio}"
    return [
        ("Métricas: requests HTTP (http.server.request.duration)",
         lambda: prometheus(f'sum(http_server_request_duration_seconds_count{{job="{job}"}})')),
        ("Métricas: llamadas a otros módulos (http.client.request.duration)",
         lambda: prometheus(f'sum(http_client_request_duration_seconds_count{{job="{job}"}})')),
        # process.cpu.utilization y process.memory.usage: Python los publica con unidad (sufijos
        # _ratio y _bytes en Prometheus) y Node sin unidad (sin sufijo). Se aceptan las dos formas.
        ("Métricas: CPU y memoria del proceso",
         lambda: prometheus(f'count({{__name__=~"process_cpu_utilization(_ratio)?",job="{job}"}}) '
                            f'+ count({{__name__=~"process_memory_usage(_bytes)?",job="{job}"}})')),
        ("Trazas en Tempo",
         lambda: len(get_json(f"{TEMPO}/api/search",
                              {"tags": f"service.name={servicio}", "limit": 100}).get("traces", []))),
        ("Logs en Loki (con trace_id)",
         lambda: sum(1 for s in get_json(
             f"{GRAFANA}/api/datasources/proxy/uid/loki/loki/api/v1/query_range",
             {"query": f'{{service_name="{servicio}"}} | trace_id != ""', "limit": 100},
         ).get("data", {}).get("result", []))),
    ]


def main() -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser()
    ap.add_argument("--servicio", required=True, help="service.name, por ejemplo m5-g13")
    ap.add_argument("--namespace", default="m5")
    ap.add_argument("--espera", type=int, default=90, help="segundos máximos de espera")
    args = ap.parse_args()

    pendientes = chequeos(args.servicio, args.namespace)
    resultados = {}
    limite = time.time() + args.espera
    while pendientes and time.time() < limite:
        quedan = []
        for nombre, consulta in pendientes:
            try:
                valor = consulta()
            except Exception as error:  # otel-lgtm todavía arrancando, consulta sin datos, etc.
                valor, resultados[nombre] = 0, f"sin datos ({error.__class__.__name__})"
            if valor > 0:
                resultados[nombre] = valor
            else:
                quedan.append((nombre, consulta))
        pendientes = quedan
        if pendientes:
            time.sleep(5)

    fallan = [nombre for nombre, _ in pendientes]
    icono = "❌" if fallan else "✅"
    lineas = [f"### {icono} Telemetría OpenTelemetry - `{args.servicio}`", "", "| Señal | Resultado |", "|---|---|"]
    for nombre, _ in chequeos(args.servicio, args.namespace):
        if nombre in fallan:
            lineas.append(f"| {nombre} | ❌ no llegó en {args.espera} s |")
        else:
            valor = resultados.get(nombre)
            lineas.append(f"| {nombre} | ✅ {valor:g} |" if isinstance(valor, (int, float)) else f"| {nombre} | ✅ |")
    salida = "\n".join(lineas) + "\n"

    print(salida)
    resumen = os.environ.get("GITHUB_STEP_SUMMARY")
    if resumen:
        with open(resumen, "a", encoding="utf-8") as f:
            f.write(salida + "\n")
    return 1 if fallan else 0


if __name__ == "__main__":
    sys.exit(main())
