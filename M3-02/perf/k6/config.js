// Configuracion central y definicion de escenarios de carga (Grafana k6 - Grupo 02 Java / Spring Boot).
// Homologado 1:1 con perf/k6/config.js de Grupo 15 (Python / FastAPI).

export const ESCENARIOS = {
  humo: {
    vusObjetivo: 5,
    stages: [
      { duration: "10s", target: 5 },
      { duration: "20s", target: 5 },
      { duration: "5s", target: 0 },
    ],
  },
  base: {
    vusObjetivo: 50,
    stages: [
      { duration: "30s", target: 50 },
      { duration: "2m", target: 50 },
      { duration: "15s", target: 0 },
    ],
  },
  intermedio: {
    vusObjetivo: 100,
    stages: [
      { duration: "30s", target: 100 },
      { duration: "2m", target: 100 },
      { duration: "15s", target: 0 },
    ],
  },
  alto: {
    vusObjetivo: 500,
    stages: [
      { duration: "45s", target: 500 },
      { duration: "2m", target: 500 },
      { duration: "15s", target: 0 },
    ],
  },
  extremo: {
    vusObjetivo: 1000,
    stages: [
      { duration: "60s", target: 1000 },
      { duration: "2m", target: 1000 },
      { duration: "15s", target: 0 },
    ],
  },
};

function sinBarraFinal(valor) {
  let texto = valor;
  while (texto.endsWith("/")) {
    texto = texto.slice(0, -1);
  }
  return texto;
}

export function cargarConfiguracion() {
  const escenario = (__ENV.ESCENARIO || "base").trim().toLowerCase();
  if (!ESCENARIOS[escenario]) {
    const validos = Object.keys(ESCENARIOS).join(", ");
    throw new Error(`ESCENARIO invalido '${escenario}'. Valores validos: ${validos}`);
  }

  return {
    escenario,
    perfil: ESCENARIOS[escenario],
    apiBaseUrl: sinBarraFinal(__ENV.API_BASE_URL || "http://localhost:3003/api/v1"),
    keycloakUrl: sinBarraFinal(__ENV.KEYCLOAK_URL || "http://localhost:8080"),
    realm: __ENV.KEYCLOAK_REALM || "ds-2026-realm",
    clientId: __ENV.KEYCLOAK_CLIENT_ID || "m3-web-client",
    clientSecret: __ENV.KEYCLOAK_CLIENT_SECRET || "",
    username: __ENV.K6_USERNAME || "m3-operator",
    password: __ENV.K6_PASSWORD || "m3-operator-local",
    accessToken: __ENV.K6_ACCESS_TOKEN || "",
    seedConductorId:
      __ENV.SEED_CONDUCTOR_ID || "a1f3c5d7-2b4e-4f60-8a91-3c5e7d9f0002",
    pausaSegundos: Number(__ENV.PAUSA_SEGUNDOS || "1"),
    outDir: sinBarraFinal(__ENV.K6_OUT_DIR || "perf/k6/resultados"),
  };
}
