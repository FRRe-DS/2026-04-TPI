import { sleep } from "k6";
import { textSummary } from "https://jslib.k6.io/k6-summary/0.1.0/index.js";
import { cargarConfiguracion } from "./config.js";
import { obtenerToken } from "./auth.js";
import {
  crearPoolSintetico,
  ejecutarFlujoM3,
  resolverSeedConductorId,
} from "./api-m3.js";

const cfg = cargarConfiguracion();

export const options = {
  stages: cfg.perfil.stages,
  summaryTrendStats: ["avg", "min", "med", "p(90)", "p(95)", "p(99)", "max"],
  thresholds: {
    // Se registran como referencia sin abortar la prueba ante degradacion en 500/1000 VUs.
    http_req_failed: [{ threshold: "rate<0.05", abortOnFail: false }],
    http_req_duration: [{ threshold: "p(95)<2000", abortOnFail: false }],
  },
  tags: {
    modulo: "M3",
    grupo: "grupo02-java",
    escenario: cfg.escenario,
    vus_objetivo: String(cfg.perfil.vusObjetivo),
  },
};

export function setup() {
  const token = obtenerToken(cfg);
  const runOffset = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const poolConductores = crearPoolSintetico(cfg, token, runOffset, 20);
  const seedId = resolverSeedConductorId(cfg, token, poolConductores);
  return {
    token,
    runOffset,
    poolConductores,
    seedId,
    inicioIso: new Date().toISOString(),
  };
}

export default function (data) {
  ejecutarFlujoM3(cfg, data.token, data.runOffset, data.poolConductores, data.seedId);
  if (cfg.pausaSegundos > 0) {
    sleep(cfg.pausaSegundos);
  }
}

function valorMetrica(metrics, nombre, campo, decimales = 2) {
  const m = metrics[nombre];
  if (!m || !m.values || m.values[campo] === undefined || m.values[campo] === null) {
    return "N/D";
  }
  return Number(m.values[campo]).toFixed(decimales);
}

function construirMarkdown(data) {
  const m = data.metrics || {};
  const totalReqs = m.http_reqs?.values?.count ?? 0;
  const reqPorSeg = valorMetrica(m, "http_reqs", "rate");
  const tasaError =
    m.http_req_failed?.values?.rate !== undefined
      ? (m.http_req_failed.values.rate * 100).toFixed(2)
      : "N/D";
  const err429 = m.m3_http_429_rate_limit?.values?.count ?? 0;
  const err5xx = m.m3_http_5xx_servidor?.values?.count ?? 0;
  const opsGet = m.m3_ops_get?.values?.count ?? 0;
  const opsPatch = m.m3_ops_patch?.values?.count ?? 0;
  const opsPost = m.m3_ops_post?.values?.count ?? 0;
  const totalOps = opsGet + opsPatch + opsPost;
  const pct = (n) => (totalOps > 0 ? ((n / totalOps) * 100).toFixed(1) : "0.0");
  const duracionPruebaSec = data.state?.testRunDurationMs
    ? (data.state.testRunDurationMs / 1000).toFixed(1)
    : "N/D";

  const lineas = [
    `# Resultado k6 — M3 Grupo 02 (Java 21 / Spring Boot)`,
    ``,
    `- **Escenario:** \`${cfg.escenario}\` (${cfg.perfil.vusObjetivo} VUs objetivo)`,
    `- **API evaluada:** \`${cfg.apiBaseUrl}\``,
    `- **Duracion total:** ${duracionPruebaSec} s`,
    `- **Solicitudes totales:** ${totalReqs} (${reqPorSeg} req/s)`,
    `- **Mix observado (objetivo 70/20/10):** GET ${opsGet} (${pct(opsGet)} %) · PATCH ${opsPatch} (${pct(opsPatch)} %) · POST ${opsPost} (${pct(opsPost)} %)`,
    `- **Tasa de error HTTP:** ${tasaError} % (429 Rate Limit: ${err429} | 5xx/Red: ${err5xx})`,
    ``,
    `## Latencias globales (\`http_req_duration\`, ms)`,
    ``,
    `| Promedio | Mediana (p50) | p90 | p95 | p99 | Maximo |`,
    `|---:|---:|---:|---:|---:|---:|`,
    `| ${valorMetrica(m, "http_req_duration", "avg")} | ${valorMetrica(m, "http_req_duration", "med")} | ${valorMetrica(m, "http_req_duration", "p(90)")} | ${valorMetrica(m, "http_req_duration", "p(95)")} | ${valorMetrica(m, "http_req_duration", "p(99)")} | ${valorMetrica(m, "http_req_duration", "max")} |`,
    ``,
    `## Latencias por operacion M3 (ms)`,
    ``,
    `| Operacion | Promedio | p90 | p95 | p99 | Maximo |`,
    `|---|---:|---:|---:|---:|---:|`,
  ];

  const ops = [
    ["GET /conductores?estado=DISPONIBLE&habilitado=true", "m3_listar_duration"],
    ["GET /conductores/{id}/estado", "m3_consultar_estado_duration"],
    ["GET /conductores/{id}", "m3_obtener_conductor_duration"],
    ["PATCH /conductores/{id}/estado", "m3_actualizar_estado_duration"],
    ["POST /drivers (alta)", "m3_alta_conductor_duration"],
  ];

  for (const [etiqueta, clave] of ops) {
    lineas.push(
      `| ${etiqueta} | ${valorMetrica(m, clave, "avg")} | ${valorMetrica(m, clave, "p(90)")} | ${valorMetrica(m, clave, "p(95)")} | ${valorMetrica(m, clave, "p(99)")} | ${valorMetrica(m, clave, "max")} |`
    );
  }

  return lineas.join("\n") + "\n";
}

export function handleSummary(data) {
  const prefijo = `${cfg.outDir}/${cfg.escenario}`;
  return {
    stdout: textSummary(data, { indent: " ", enableColors: true }),
    [`${prefijo}-resumen.json`]: JSON.stringify(data, null, 2),
    [`${prefijo}-resumen.md`]: construirMarkdown(data),
  };
}
