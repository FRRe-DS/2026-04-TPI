"""Resume las corridas de carga de k6/reportes/<run_id>/ en una tabla comparativa (Markdown).

uso: python k6/resumir_corridas.py k6/reportes/g04-A-50vu k6/reportes/g04-B-100vu ...

Cada carpeta tiene lo que deja escenario.sh: summary.json (resumen del kit), docker-stats.csv,
host.csv (typeperf), db-y-logs.txt y entorno.txt. Los recursos se toman solo entre el inicio y el
fin de k6 (no durante la espera final).
"""
import csv
import json
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

NUCLEOS_LOGICOS = 12


def utc(texto):
    return datetime.strptime(texto, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)


def ventana(carpeta):
    texto = (carpeta / "db-y-logs.txt").read_text(encoding="utf-8")
    ini = re.search(r"inicio_utc: (\S+)", texto).group(1)
    fin = re.search(r"fin_utc: (\S+)", texto).group(1)
    return utc(ini), utc(fin), texto


def mib(valor):
    numero, unidad = re.match(r"([\d.]+)\s*([KMG]i?B)", valor.strip()).groups()
    factor = {"KiB": 1 / 1024, "KB": 1 / 1024, "MiB": 1, "MB": 1, "GiB": 1024, "GB": 1024}[unidad]
    return float(numero) * factor


def recursos_docker(carpeta, ini, fin):
    datos = {}
    for fila in csv.reader((carpeta / "docker-stats.csv").read_text(encoding="utf-8").splitlines()):
        if len(fila) < 4:
            continue
        momento = utc(fila[0])
        if not ini <= momento <= fin:
            continue
        nombre, cpu, memoria = fila[1], float(fila[2].rstrip("%")), mib(fila[3].split("/")[0])
        d = datos.setdefault(nombre, {"cpu": [], "mem": []})
        d["cpu"].append(cpu)
        d["mem"].append(memoria)
    return datos


def recursos_host(carpeta, ini, fin):
    ruta = carpeta / "host.csv"
    if not ruta.exists():
        return {}
    filas = list(csv.reader(ruta.read_text(encoding="utf-8", errors="replace").splitlines()))
    total, k6 = [], []
    for fila in filas[1:]:
        try:
            momento = datetime.strptime(fila[0], "%m/%d/%Y %H:%M:%S.%f").astimezone(timezone.utc)
        except ValueError:
            continue
        if not ini <= momento <= fin:
            continue
        try:
            total.append(float(fila[1]))
            k6.append(float(fila[3]) / NUCLEOS_LOGICOS)
        except (ValueError, IndexError):
            continue
    return {"host_cpu": total, "k6_cpu": k6}


def prom(valores):
    return sum(valores) / len(valores) if valores else None


def fmt(valor, decimales=0, sufijo=""):
    if valor is None:
        return "s/d"
    texto = f"{valor:,.{decimales}f}".replace(",", "X").replace(".", ",").replace("X", ".")
    return texto + sufijo


def resumir(carpeta):
    resumen = json.loads((carpeta / "summary.json").read_text(encoding="utf-8"))
    m, negocio = resumen["metrics"], resumen["business"]
    ini, fin, texto_db = ventana(carpeta)
    docker = recursos_docker(carpeta, ini, fin)
    host = recursos_host(carpeta, ini, fin)

    def tendencia(nombre, clave):
        return (m.get(nombre) or {}).get("values", {}).get(clave)

    def contador(nombre):
        return (m.get(nombre) or {}).get("values", {}).get("count", 0)

    pedidos = contador("http_reqs")
    fallidos = (m.get("http_req_failed") or {}).get("values", {}).get("passes", 0)
    app = docker.get("g04l-app", {"cpu": [], "mem": []})
    mysql = docker.get("g04-mysql", {"cpu": [], "mem": []})
    mocks = docker.get("g04l-mocks", {"cpu": [], "mem": []})
    dobles = re.search(r"RNF-08\)\n(\d+)", texto_db)
    entorno = carpeta / "entorno.txt"
    pool = re.search(r"DB_CONNECTION_LIMIT=(\d+)", entorno.read_text(encoding="utf-8", errors="replace")) if entorno.exists() else None
    return {
        "run": resumen["run"]["id"],
        "vus": resumen["run"]["targetVUs"],
        "pool": int(pool.group(1)) if pool else 5,
        "duracion_s": resumen["run"]["durationMs"] / 1000,
        "iteraciones": negocio.get("attempted"),
        "creadas": negocio.get("created201"),
        "verificadas": negocio.get("verified"),
        "verificadas_pct": 100 * (negocio.get("verifiedPerAttempt") or 0),
        "rps": (m.get("http_reqs") or {}).get("values", {}).get("rate"),
        "pedidos": pedidos,
        "error_pct": 100 * fallidos / pedidos if pedidos else None,
        "r429": contador("m5_http_errors{reason:rate_limited}"),
        "http_p50": tendencia("http_req_duration", "med"),
        "http_p95": tendencia("http_req_duration", "p(95)"),
        "http_p99": tendencia("http_req_duration", "p(99)"),
        "oferta_p50": tendencia("m5_poll_ms", "med"),
        "oferta_p95": tendencia("m5_poll_ms", "p(95)"),
        "flujo_p50": tendencia("m5_flow_ms", "med"),
        "flujo_p95": tendencia("m5_flow_ms", "p(95)"),
        "acept_p95": tendencia("m5_accept_ms", "p(95)"),
        "errores": {k: v for k, v in resumen["groups"]["m5_flow_errors_by_reason"].items() if v},
        "app_cpu_max": max(app["cpu"], default=None), "app_cpu_prom": prom(app["cpu"]),
        "app_mem_max": max(app["mem"], default=None),
        "mysql_cpu_max": max(mysql["cpu"], default=None), "mocks_cpu_max": max(mocks["cpu"], default=None),
        "host_cpu_prom": prom(host.get("host_cpu", [])), "host_cpu_max": max(host.get("host_cpu", []), default=None),
        "k6_cpu_max": max(host.get("k6_cpu", []), default=None),
        "dobles": dobles.group(1) if dobles else "s/d",
    }


def main():
    filas = [resumir(Path(c)) for c in sys.argv[1:]]
    columnas = [
        ("Escenario", lambda f: f"{f['vus']} VU" + (f" (pool {f['pool']})" if f["pool"] != 5 else "")),
        ("Iteraciones", lambda f: fmt(f["iteraciones"])),
        ("Asignaciones verificadas", lambda f: f"{fmt(f['verificadas'])} ({fmt(f['verificadas_pct'], 1, ' %')})"),
        ("RPS", lambda f: fmt(f["rps"], 1)),
        ("% errores HTTP", lambda f: fmt(f["error_pct"], 2, " %")),
        ("429", lambda f: fmt(f["r429"])),
        ("HTTP p50 / p95 / p99 (ms)", lambda f: f"{fmt(f['http_p50'])} / {fmt(f['http_p95'])} / {fmt(f['http_p99'])}"),
        ("Hasta la oferta p50 / p95 (ms)", lambda f: f"{fmt(f['oferta_p50'])} / {fmt(f['oferta_p95'])}"),
        ("Flujo completo p50 / p95 (ms)", lambda f: f"{fmt(f['flujo_p50'])} / {fmt(f['flujo_p95'])}"),
        ("CPU app máx / prom", lambda f: f"{fmt(f['app_cpu_max'], 0, ' %')} / {fmt(f['app_cpu_prom'], 0, ' %')}"),
        ("Memoria app máx (MiB)", lambda f: fmt(f["app_mem_max"])),
        ("CPU MySQL máx", lambda f: fmt(f["mysql_cpu_max"], 0, " %")),
        ("CPU mocks máx", lambda f: fmt(f["mocks_cpu_max"], 0, " %")),
        ("CPU máquina prom / máx", lambda f: f"{fmt(f['host_cpu_prom'], 0, ' %')} / {fmt(f['host_cpu_max'], 0, ' %')}"),
        ("CPU k6 máx (de la máquina)", lambda f: fmt(f["k6_cpu_max"], 1, " %")),
        ("Dobles asignaciones", lambda f: f["dobles"]),
    ]
    print("| " + " | ".join(n for n, _ in columnas) + " |")
    print("|" + "---|" * len(columnas))
    for f in filas:
        print("| " + " | ".join(g(f) for _, g in columnas) + " |")
    print()
    for f in filas:
        print(f"- {f['run']}: errores de flujo por motivo {f['errores'] or 'ninguno'}")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
