"""Comprueba en el stack de integración que las señales de la API llegan a sus destinos."""

import argparse
import base64
import json
import os
import time
from urllib import parse, request


LATENCIA_HTTP = 'http_server_duration_milliseconds_count{service_name="m4-g14"}'
SERIES = {
    "pedidos HTTP": (f"sum({LATENCIA_HTTP})", 12),
    "histograma HTTP (milisegundos)": (
        'sum(http_server_duration_milliseconds_bucket{service_name="m4-g14",le="5.0"})', 0
    ),
    "CPU del proceso": ('process_cpu_seconds_total{service_name="m4-g14"}', 0.001),
    "RSS del proceso": ('process_resident_memory_bytes{service_name="m4-g14"}', 1),
    "búsquedas de cercanos": ("sum(m4_busqueda_cercanos_duracion_seconds_count)", 4),
    "histograma de cercanos (segundos)": ('sum(m4_busqueda_cercanos_duracion_seconds_bucket{le="0.05"})', 0),
    "ubicaciones procesadas": ("sum(m4_ubicaciones_procesadas_total)", 1),
    "reservas creadas": ('sum(m4_reservas_total{resultado="creada"})', 1),
    "conflictos de reserva": ('sum(m4_reservas_total{resultado="conflicto"})', 2),
    "liberaciones": ('sum(m4_reservas_total{resultado="liberada"})', 1),
    "reintentos idempotentes": ('sum(m4_reservas_total{resultado="idempotente"})', 1),
}


def leer_json(base, ruta, parametros=None, encabezados=None):
    url = base + ruta
    if parametros:
        url += "?" + parse.urlencode(parametros)
    pedido = request.Request(url, headers=encabezados or {})
    with request.urlopen(pedido, timeout=5) as respuesta:
        return json.load(respuesta)


def esperar(descripcion, comprobacion, limite=75):
    final = time.monotonic() + limite
    detalle = "sin datos"
    while time.monotonic() < final:
        try:
            resultado, detalle = comprobacion()
            if resultado:
                print(f"[OK] {descripcion}")
                return resultado
        except (OSError, ValueError) as exc:
            detalle = str(exc)
        time.sleep(2)
    raise SystemExit(f"[FALLA] {descripcion}: {detalle}")


def comprobar_series(prometheus):
    pendientes = []
    for nombre, (consulta, minimo) in SERIES.items():
        datos = leer_json(prometheus, "/api/v1/query", {"query": consulta})
        series = datos["data"]["result"]
        if not series or not any(float(serie["value"][1]) >= minimo for serie in series):
            pendientes.append(nombre)
    return not pendientes, ", ".join(pendientes)


def buscar_traza(loki, request_id):
    consulta = '{service="m4-g14"} |= ' + json.dumps(request_id)
    datos = leer_json(loki, "/loki/api/v1/query_range", {"query": consulta, "limit": 20})
    for serie in datos["data"]["result"]:
        for _, linea in serie["values"]:
            evento = json.loads(linea)
            if evento.get("trace_id") == request_id and evento.get("otel_trace_id"):
                return evento["otel_trace_id"], ""
    return None, "Loki todavía no tiene el log correlacionado"


def confirmar_traza(tempo, trace_id, request_id):
    datos = leer_json(tempo, "/api/traces/" + trace_id)
    pendientes = [datos]
    presente = False
    while pendientes:
        elemento = pendientes.pop()
        if isinstance(elemento, dict):
            if elemento.get("key") == "m4.request_id" and elemento.get("value") == {"stringValue": request_id}:
                presente = True
                break
            pendientes.extend(elemento.values())
        elif isinstance(elemento, list):
            pendientes.extend(elemento)
    return presente, "Tempo todavía no tiene el span con m4.request_id"


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--api", default="http://127.0.0.1:3000")
    parser.add_argument("--prometheus", default="http://127.0.0.1:9090")
    parser.add_argument("--grafana", default="http://127.0.0.1:3001")
    parser.add_argument("--loki", default="http://127.0.0.1:3100")
    parser.add_argument("--tempo", default="http://127.0.0.1:3200")
    args = parser.parse_args()

    ruta = "/api/v1/rutas/estimacion?" + parse.urlencode({
        "origen_latitud": -27.451, "origen_longitud": -58.986,
        "destino_latitud": -27.46, "destino_longitud": -58.99,
    })
    with request.urlopen(args.api + ruta, timeout=10) as respuesta:
        request_id = respuesta.headers.get("X-Request-ID")
    if not request_id:
        raise SystemExit("[FALLA] la API no devolvió X-Request-ID")

    def grafana_lista():
        estado = leer_json(args.grafana, "/api/health")
        return estado.get("database") == "ok", "Grafana todavía no está listo"

    esperar("Grafana disponible", grafana_lista)
    password = os.getenv("GRAFANA_PASSWORD")
    if password:
        auth = base64.b64encode(("admin:" + password).encode()).decode()

        def dashboard_listo():
            datos = leer_json(args.grafana, "/api/dashboards/uid/m4-g14",
                              encabezados={"Authorization": "Basic " + auth})
            paneles = [p for p in datos["dashboard"]["panels"] if p.get("type") == "timeseries"]
            return len(paneles) == 8, f"paneles de series temporales: {len(paneles)}"

        esperar("dashboard M4 G14 con los ocho paneles aprovisionados", dashboard_listo)
    esperar("métricas HTTP, de proceso y de negocio en Prometheus", lambda: comprobar_series(args.prometheus))
    trace_id = esperar("log con ID de solicitud e ID de traza en Loki", lambda: buscar_traza(args.loki, request_id))
    esperar("traza de la misma solicitud en Tempo", lambda: confirmar_traza(args.tempo, trace_id, request_id))


if __name__ == "__main__":
    main()
