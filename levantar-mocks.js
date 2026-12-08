// Mocks locales de M2, M3, M4, M6, M7, M8 y M9 para probar M5 sin depender de
// los otros grupos. Las rutas y los cuerpos siguen el contrato v1.5.3
// (docs/openapi-m5-actualizado-v1.5.3.yml); el servidor de control del puerto
// 3999 es propio de este archivo y no simula a ningún módulo.
//
// Escenarios más usados:
//   MOCK_M3_MODO=aceptar  (default) la primera oferta del lote acepta
//   MOCK_M3_MODO=rechazar           todas las ofertas del lote rechazan
//   MOCK_M3_MODO=silencio           no responde; las ofertas vencen
//   MOCK_M3_MODO=alternar           alterna un lote aceptado y uno rechazado
//   MOCK_M3_MODO=vencer             responde después de vence_en (M5 da 410)
//   MOCK_M4_SIN_CONDUCTORES=1       M4 devuelve la lista vacía
//   MOCK_M4_CONFLICTO=1             la próxima reserva de M4 da 409
//   MOCK_M2_ESTADO=ACTIVO|BLOQUEADO|404
//
// En caliente: GET http://127.0.0.1:3999/estado, POST /config y POST /reset.
const http = require("node:http");
const crypto = require("node:crypto");
const path = require("node:path");
const dotenv = require("dotenv");
const { createClient } = require("redis");

// Permite configurar los escenarios desde .env además de variables del proceso.
// Las variables ya definidas en el proceso tienen prioridad.
dotenv.config({ path: path.join(__dirname, ".env"), override: false, quiet: true });

const CONFIG = Object.freeze({
  kcUrl: (process.env.KEYCLOAK_URL || "http://localhost:8081").replace(/\/+$/, ""),
  kcRealm: process.env.KEYCLOAK_REALM || "ds-2026-realm",
  kcAdminUser: process.env.KEYCLOAK_ADMIN_USER || "admin",
  kcAdminPassword: process.env.KEYCLOAK_ADMIN_PASSWORD || "Admin123!",
  kcClientId: process.env.MOCK_M3_CLIENT_ID || "m3-mock-client",
  kcClientSecret: process.env.MOCK_M3_CLIENT_SECRET || "m3-mock-secret",
  m5Url: (process.env.M5_URL || "http://127.0.0.1:3001").replace(/\/+$/, ""),
  m3Token: (process.env.M3_TOKEN || "").trim(),
  audience: process.env.JWT_AUDIENCE || "m5-g04",
  controlPort: Number(process.env.MOCK_CONTROL_PORT) || 3999,
  redisUrl: process.env.REDIS_URL || "redis://localhost:6379",
  // MOCK_M3=real: M3 real (M3-02, ver integracion-m3.js) ocupa el puerto 3003. No se levanta el mock de M3
  // ni se siembran conductores falsos en M4: los conductores salen de M3.
  m3Real: String(process.env.MOCK_M3 || "").trim().toLowerCase() === "real",
});

const MODOS_M3 = new Set(["aceptar", "rechazar", "silencio", "alternar", "vencer"]);
const ESTADOS_M2 = new Set(["ACTIVO", "BLOQUEADO", "404"]);

// Conductores estables que devuelve M4 y que después reconoce M3. Los AUTO y
// MOTO alcanzan para probar más de una tanda con TAMANO_TANDA=3.
const CONDUCTORES = Object.freeze([
  { conductor_id: "11111111-1111-4111-8111-111111111111", distancia_origen_km: 0.4, tipo_vehiculo: "AUTO" },
  { conductor_id: "11111111-1111-4111-8111-111111111112", distancia_origen_km: 0.7, tipo_vehiculo: "AUTO" },
  { conductor_id: "11111111-1111-4111-8111-111111111113", distancia_origen_km: 1.1, tipo_vehiculo: "AUTO" },
  { conductor_id: "11111111-1111-4111-8111-111111111114", distancia_origen_km: 1.8, tipo_vehiculo: "AUTO" },
  { conductor_id: "11111111-1111-4111-8111-111111111115", distancia_origen_km: 2.4, tipo_vehiculo: "AUTO" },
  { conductor_id: "33333333-3333-4333-8333-333333333331", distancia_origen_km: 0.5, tipo_vehiculo: "MOTO" },
  { conductor_id: "33333333-3333-4333-8333-333333333332", distancia_origen_km: 0.9, tipo_vehiculo: "MOTO" },
  { conductor_id: "33333333-3333-4333-8333-333333333333", distancia_origen_km: 1.3, tipo_vehiculo: "MOTO" },
  { conductor_id: "33333333-3333-4333-8333-333333333334", distancia_origen_km: 1.9, tipo_vehiculo: "MOTO" },
  { conductor_id: "33333333-3333-4333-8333-333333333335", distancia_origen_km: 2.6, tipo_vehiculo: "MOTO" },
]);

const TIPO_POR_CONDUCTOR = new Map(CONDUCTORES.map((c) => [c.conductor_id, c.tipo_vehiculo]));
const dormir = (ms) => new Promise((resolver) => setTimeout(resolver, ms));

function numero(valor, porDefecto) {
  const n = Number(valor);
  return Number.isFinite(n) ? n : porDefecto;
}

function booleano(valor, porDefecto = false) {
  if (valor === undefined || valor === null || valor === "") return porDefecto;
  if (typeof valor === "boolean") return valor;
  return ["1", "true", "si", "sí", "yes", "on"].includes(String(valor).trim().toLowerCase());
}

function normalizarModo(valor) {
  const modo = String(valor ?? "").trim().toLowerCase();
  if (!MODOS_M3.has(modo)) {
    throw Object.assign(
      new Error(`MOCK_M3_MODO inválido: "${valor}". Usá ${[...MODOS_M3].join(", ")}.`),
      { status: 422 }
    );
  }
  return modo;
}

function normalizarEstadoM2(valor) {
  const estado = String(valor ?? "").trim().toUpperCase();
  if (!ESTADOS_M2.has(estado)) {
    throw Object.assign(
      new Error(`MOCK_M2_ESTADO inválido: "${valor}". Usá ACTIVO, BLOQUEADO o 404.`),
      { status: 422 }
    );
  }
  return estado;
}

function modoInicial() {
  try {
    return normalizarModo(process.env.MOCK_M3_MODO || "aceptar");
  } catch (error) {
    console.warn(`[config] ${error.message} Se usa "aceptar".`);
    return "aceptar";
  }
}

function estadoInicial() {
  return {
    m3Modo: modoInicial(),
    m3DemoraMs: Math.max(0, numero(process.env.MOCK_M3_DEMORA_MS, 1500)),
    m4SinConductores: booleano(process.env.MOCK_M4_SIN_CONDUCTORES),
    m4Conflicto: booleano(process.env.MOCK_M4_CONFLICTO),
    m2Estado: (() => {
      try {
        return normalizarEstadoM2(process.env.MOCK_M2_ESTADO || "ACTIVO");
      } catch {
        return "ACTIVO";
      }
    })(),
  };
}

function crearEstado() {
  const base = estadoInicial();
  return {
    ...base,
    conflictosPendientes: base.m4Conflicto ? 1 : 0,
    alternarAcepta: true,
    lotesRecibidos: 0,
    ofertasRespondidas: 0,
    reservados: new Set(),
    pendientes: new Map(),
    lotesVistos: new Map(),
    decisiones: [],
    viajes: new Map(),
  };
}

let estado = crearEstado();
let ultimoError = null;

function recordarError(etiqueta, error) {
  ultimoError = {
    etiqueta,
    mensaje: error?.message || String(error),
    en: new Date().toISOString(),
  };
  console.error(`[${etiqueta}] ${ultimoError.mensaje}`);
}

function responderJson(res, status, cuerpo) {
  if (res.headersSent) return;
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(cuerpo));
}

function leerJson(req, limite = 1_000_000) {
  return new Promise((resolve, reject) => {
    let texto = "";
    let total = 0;
    let excedido = false;
    req.on("data", (trozo) => {
      total += trozo.length;
      if (total > limite) {
        excedido = true;
        reject(Object.assign(new Error("El cuerpo de la solicitud es demasiado grande."), { status: 413 }));
        return;
      }
      texto += trozo;
    });
    req.on("end", () => {
      if (excedido) return;
      if (!texto) return resolve({});
      try {
        resolve(JSON.parse(texto));
      } catch {
        reject(Object.assign(new Error("El cuerpo no contiene JSON válido."), { status: 400 }));
      }
    });
    req.on("error", reject);
  });
}

async function pedirJson(url, opciones = {}) {
  const respuesta = await fetch(url, opciones);
  const texto = await respuesta.text();
  let datos = null;
  if (texto) {
    try {
      datos = JSON.parse(texto);
    } catch {
      datos = texto;
    }
  }
  return { status: respuesta.status, datos };
}

function uuidDeterminista(semilla) {
  const h = crypto.createHash("sha256").update(String(semilla)).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

function jsonEstable(valor) {
  if (Array.isArray(valor)) return `[${valor.map(jsonEstable).join(",")}]`;
  if (valor && typeof valor === "object") {
    return `{${Object.keys(valor).sort().map((k) => `${JSON.stringify(k)}:${jsonEstable(valor[k])}`).join(",")}}`;
  }
  return JSON.stringify(valor);
}

function crearServidor(nombre, puerto, manejador) {
  const servidor = http.createServer((req, res) => {
    Promise.resolve(manejador(req, res)).catch((error) => {
      recordarError(nombre, error);
      responderJson(res, error?.status || 500, { error: error?.message || "Error interno del mock." });
    });
  });
  servidor.on("error", (error) => {
    if (error.code === "EADDRINUSE") {
      console.log(`${nombre} ya estaba escuchando en http://127.0.0.1:${puerto}`);
    } else {
      recordarError(nombre, error);
    }
  });
  servidor.listen(puerto, "127.0.0.1", () => {
    console.log(`${nombre} escuchando en http://127.0.0.1:${puerto}`);
  });
  return servidor;
}

// ---------------------------------------------------------------------------
// Keycloak: el mock pide un token de servicio para llamar a M5 como M3.
// ---------------------------------------------------------------------------
let keycloakListo = false;
let keycloakEnCurso = null;
let tokenM3Cache = null;

async function esperarKeycloakYRealm() {
  const intentos = 180;
  for (let i = 1; i <= intentos; i++) {
    try {
      const [master, realm] = await Promise.all([
        fetch(`${CONFIG.kcUrl}/realms/master`),
        fetch(`${CONFIG.kcUrl}/realms/${encodeURIComponent(CONFIG.kcRealm)}`),
      ]);
      if (master.ok && realm.ok) return;
    } catch {}
    if (i === 1 || i % 10 === 0) {
      console.log(`[Keycloak] esperando ${CONFIG.kcUrl}/realms/${CONFIG.kcRealm} (${i}/${intentos})...`);
    }
    await dormir(2000);
  }
  throw new Error(`Keycloak o el realm ${CONFIG.kcRealm} no estuvieron disponibles a tiempo.`);
}

async function asegurarClientScope(headers, nombre, mapper = null) {
  const listar = () => pedirJson(`${CONFIG.kcUrl}/admin/realms/${CONFIG.kcRealm}/client-scopes`, { headers });
  let respuesta = await listar();
  if (respuesta.status !== 200 || !Array.isArray(respuesta.datos)) {
    throw new Error(`No se pudieron listar los client scopes (HTTP ${respuesta.status}).`);
  }
  let scope = respuesta.datos.find((s) => s.name === nombre);
  if (!scope) {
    const creado = await pedirJson(`${CONFIG.kcUrl}/admin/realms/${CONFIG.kcRealm}/client-scopes`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        name: nombre,
        protocol: "openid-connect",
        attributes: { "include.in.token.scope": "true" },
        ...(mapper ? { protocolMappers: [mapper] } : {}),
      }),
    });
    if (![201, 204, 409].includes(creado.status)) {
      throw new Error(`No se pudo crear el client scope ${nombre} (HTTP ${creado.status}).`);
    }
    respuesta = await listar();
    scope = Array.isArray(respuesta.datos) ? respuesta.datos.find((s) => s.name === nombre) : null;
  }
  if (!scope?.id) throw new Error(`El client scope ${nombre} no quedó disponible.`);

  if (mapper) {
    const detalle = await pedirJson(`${CONFIG.kcUrl}/admin/realms/${CONFIG.kcRealm}/client-scopes/${scope.id}`, { headers });
    const completo = detalle.status === 200 ? detalle.datos : scope;
    const mappers = Array.isArray(completo.protocolMappers) ? completo.protocolMappers : [];
    if (!mappers.some((m) => m.name === mapper.name)) {
      const actualizado = await pedirJson(`${CONFIG.kcUrl}/admin/realms/${CONFIG.kcRealm}/client-scopes/${scope.id}`, {
        method: "PUT",
        headers,
        body: JSON.stringify({ ...completo, protocolMappers: [...mappers, mapper] }),
      });
      if (actualizado.status !== 204) {
        throw new Error(`No se pudo agregar el mapper de audiencia (HTTP ${actualizado.status}).`);
      }
    }
  }
  return scope;
}

async function configurarKeycloak() {
  await esperarKeycloakYRealm();
  const admin = await pedirJson(`${CONFIG.kcUrl}/realms/master/protocol/openid-connect/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: "admin-cli",
      username: CONFIG.kcAdminUser,
      password: CONFIG.kcAdminPassword,
      grant_type: "password",
    }),
  });
  if (admin.status !== 200 || !admin.datos?.access_token) {
    throw new Error(`No se pudo autenticar en Keycloak master (HTTP ${admin.status}).`);
  }
  const headers = {
    Authorization: `Bearer ${admin.datos.access_token}`,
    "Content-Type": "application/json",
  };

  const scopeRespuesta = await asegurarClientScope(headers, "m5:offers:respond");
  const scopeAudiencia = await asegurarClientScope(headers, "m5-audience", {
    name: "m5-g04-audience",
    protocol: "openid-connect",
    protocolMapper: "oidc-audience-mapper",
    config: {
      "included.custom.audience": CONFIG.audience,
      "access.token.claim": "true",
      "id.token.claim": "false",
      "introspection.token.claim": "true",
      "userinfo.token.claim": "false",
    },
  });

  let lista = await pedirJson(
    `${CONFIG.kcUrl}/admin/realms/${CONFIG.kcRealm}/clients?clientId=${encodeURIComponent(CONFIG.kcClientId)}`,
    { headers }
  );
  let cliente = Array.isArray(lista.datos) ? lista.datos[0] : null;
  if (!cliente) {
    const creado = await pedirJson(`${CONFIG.kcUrl}/admin/realms/${CONFIG.kcRealm}/clients`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        clientId: CONFIG.kcClientId,
        enabled: true,
        protocol: "openid-connect",
        publicClient: false,
        serviceAccountsEnabled: true,
        directAccessGrantsEnabled: false,
        standardFlowEnabled: false,
        secret: CONFIG.kcClientSecret,
      }),
    });
    if (![201, 204, 409].includes(creado.status)) {
      throw new Error(`No se pudo crear ${CONFIG.kcClientId} (HTTP ${creado.status}).`);
    }
    lista = await pedirJson(
      `${CONFIG.kcUrl}/admin/realms/${CONFIG.kcRealm}/clients?clientId=${encodeURIComponent(CONFIG.kcClientId)}`,
      { headers }
    );
    cliente = Array.isArray(lista.datos) ? lista.datos[0] : null;
  }
  if (!cliente?.id) throw new Error(`El cliente ${CONFIG.kcClientId} no quedó disponible.`);

  if (!cliente.serviceAccountsEnabled) {
    await pedirJson(`${CONFIG.kcUrl}/admin/realms/${CONFIG.kcRealm}/clients/${cliente.id}`, {
      method: "PUT",
      headers,
      body: JSON.stringify({ ...cliente, serviceAccountsEnabled: true }),
    });
  }

  const actualesResp = await pedirJson(
    `${CONFIG.kcUrl}/admin/realms/${CONFIG.kcRealm}/clients/${cliente.id}/default-client-scopes`,
    { headers }
  );
  const actuales = Array.isArray(actualesResp.datos) ? actualesResp.datos : [];
  for (const scope of [scopeRespuesta, scopeAudiencia]) {
    if (actuales.some((s) => s.id === scope.id)) continue;
    const asignado = await pedirJson(
      `${CONFIG.kcUrl}/admin/realms/${CONFIG.kcRealm}/clients/${cliente.id}/default-client-scopes/${scope.id}`,
      { method: "PUT", headers }
    );
    if (asignado.status !== 204) {
      throw new Error(`No se pudo asignar el scope ${scope.name} a ${CONFIG.kcClientId} (HTTP ${asignado.status}).`);
    }
  }
}

async function asegurarKeycloak() {
  if (keycloakListo) return;
  if (keycloakEnCurso) return keycloakEnCurso;
  keycloakEnCurso = (async () => {
    await configurarKeycloak();
    keycloakListo = true;
    console.log(`[Keycloak] ${CONFIG.kcClientId} listo con scope m5:offers:respond y aud=${CONFIG.audience}`);
  })()
    .catch((error) => {
      recordarError("Keycloak", error);
      throw error;
    })
    .finally(() => {
      keycloakEnCurso = null;
    });
  return keycloakEnCurso;
}

function vencimientoDelToken(token) {
  try {
    const payload = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8"));
    return typeof payload.exp === "number" ? payload.exp * 1000 : null;
  } catch {
    return null;
  }
}

async function obtenerTokenM3(forzar = false) {
  if (CONFIG.m3Token) return CONFIG.m3Token;
  if (!forzar && tokenM3Cache && tokenM3Cache.expiraEn > Date.now() + 5000) {
    return tokenM3Cache.valor;
  }
  await asegurarKeycloak();
  const respuesta = await pedirJson(
    `${CONFIG.kcUrl}/realms/${encodeURIComponent(CONFIG.kcRealm)}/protocol/openid-connect/token`,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "client_credentials",
        client_id: CONFIG.kcClientId,
        client_secret: CONFIG.kcClientSecret,
        scope: "m5:offers:respond",
      }),
    }
  );
  if (respuesta.status !== 200 || !respuesta.datos?.access_token) {
    throw new Error(`No se pudo obtener el token de ${CONFIG.kcClientId} (HTTP ${respuesta.status}).`);
  }
  const valor = respuesta.datos.access_token;
  tokenM3Cache = { valor, expiraEn: vencimientoDelToken(valor) || Date.now() + 60_000 };
  return valor;
}

// ---------------------------------------------------------------------------
// M3 -> M5: respuesta de una oferta.
// ---------------------------------------------------------------------------
function registrarDecision(decision) {
  estado.decisiones.unshift({ ...decision, en: new Date().toISOString() });
  if (estado.decisiones.length > 20) estado.decisiones.length = 20;
}

async function enviarRespuestaOferta(lote, oferta, respuesta) {
  const url = `${CONFIG.m5Url}/api/v1/ofertas/${encodeURIComponent(oferta.oferta_id)}/responder`;
  const cuerpo = {
    solicitud_id: lote.solicitud_id,
    oferta_id: oferta.oferta_id,
    conductor_id: oferta.conductor_id,
    respuesta,
  };
  const clave = crypto.createHash("sha256")
    .update(`mock-m3:${oferta.oferta_id}:${respuesta}`)
    .digest("hex");

  for (let intento = 0; intento < 2; intento++) {
    const token = await obtenerTokenM3(intento > 0);
    let resultado;
    try {
      const controlador = new AbortController();
      const temporizador = setTimeout(() => controlador.abort(), 5000);
      try {
        resultado = await pedirJson(url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
            "Idempotency-Key": clave,
          },
          body: JSON.stringify(cuerpo),
          signal: controlador.signal,
        });
      } finally {
        clearTimeout(temporizador);
      }
    } catch (error) {
      const mensaje = error.name === "AbortError" ? "timeout llamando a M5" : error.message;
      throw new Error(`No se pudo enviar la respuesta de la oferta ${oferta.oferta_id}: ${mensaje}`);
    }

    if (resultado.status === 401 && intento === 0) {
      tokenM3Cache = null;
      keycloakListo = false;
      continue;
    }

    const detalle = resultado.datos?.codigo || resultado.datos?.error || "";
    console.log(
      `[M3 -> M5] solicitud=${lote.solicitud_id} oferta=${oferta.oferta_id} ` +
      `conductor=${oferta.conductor_id} decision=${respuesta} HTTP=${resultado.status}${detalle ? ` ${detalle}` : ""}`
    );
    registrarDecision({
      solicitudId: lote.solicitud_id,
      ofertaId: oferta.oferta_id,
      conductorId: oferta.conductor_id,
      respuesta,
      http: resultado.status,
    });
    return resultado;
  }
  throw new Error(`No se pudo autenticar contra M5 para la oferta ${oferta.oferta_id}.`);
}

async function ejecutarLote(lote, ofertas, modo, decisionAlternar) {
  const objetivo = [];
  if (modo === "rechazar") {
    for (const oferta of ofertas) objetivo.push({ oferta, respuesta: "rechazado" });
  } else if (modo === "alternar" && decisionAlternar === "rechazado") {
    for (const oferta of ofertas) objetivo.push({ oferta, respuesta: "rechazado" });
  } else {
    // aceptar y vencer: solo la primera. M5 cierra las ofertas hermanas al asignar.
    objetivo.push({ oferta: ofertas[0], respuesta: "aceptado" });
  }

  for (const { oferta, respuesta } of objetivo) {
    try {
      const resultado = await enviarRespuestaOferta(lote, oferta, respuesta);
      if (resultado.status >= 200 && resultado.status < 300) estado.ofertasRespondidas += 1;
    } catch (error) {
      recordarError("M3 -> M5", error);
    }
  }
}

function programarRespuestas(lote) {
  estado.lotesRecibidos += 1;
  const ofertas = Array.isArray(lote.ofertas) ? lote.ofertas : [];
  if (ofertas.length === 0) {
    console.log(`[M3] lote de ${lote.solicitud_id} sin ofertas; no se responde`);
    return;
  }

  const clave = `${lote.solicitud_id}:${ofertas.map((o) => o.oferta_id).sort().join(",")}`;
  if (estado.lotesVistos.has(clave)) {
    console.log(`[M3] lote repetido de ${lote.solicitud_id}; M3 lo deduplica por oferta_id`);
    return;
  }
  estado.lotesVistos.set(clave, new Date().toISOString());

  const modo = estado.m3Modo;
  if (modo === "silencio") {
    console.log(`[M3] modo silencio: ${ofertas.length} oferta(s) de ${lote.solicitud_id} quedan sin respuesta`);
    return;
  }

  let decisionAlternar = null;
  if (modo === "alternar") {
    decisionAlternar = estado.alternarAcepta ? "aceptado" : "rechazado";
    estado.alternarAcepta = !estado.alternarAcepta;
  }

  let demora = Math.max(0, estado.m3DemoraMs);
  if (modo === "vencer") {
    const venceEn = Date.parse(lote.vence_en);
    if (Number.isFinite(venceEn)) demora = Math.max(demora, venceEn - Date.now() + 1000);
  }

  console.log(
    `[M3] lote de ${lote.solicitud_id}: ${ofertas.length} oferta(s), modo=${modo}, ` +
    `demora=${demora} ms, vence_en=${lote.vence_en || "sin dato"}`
  );
  const temporizador = setTimeout(() => {
    estado.pendientes.delete(clave);
    void ejecutarLote(lote, ofertas, modo, decisionAlternar);
  }, demora);
  temporizador.unref?.();
  estado.pendientes.set(clave, {
    demora,
    modo,
    programadoEn: new Date().toISOString(),
    temporizador,
  });
}

// ---------------------------------------------------------------------------
// Handlers de cada módulo simulado.
// ---------------------------------------------------------------------------
async function manejarM2(req, res) {
  const url = new URL(req.url, "http://mock");
  const coincidencia = url.pathname.match(/^\/api\/v1\/clientes\/([^/]+)\/estado-cuenta$/);
  if (req.method !== "GET" || !coincidencia) {
    return responderJson(res, 404, { error: "Ruta de M2 no simulada." });
  }
  if (estado.m2Estado === "404") {
    return responderJson(res, 404, { error: "Cliente no encontrado en M2." });
  }
  return responderJson(res, 200, {
    clienteId: decodeURIComponent(coincidencia[1]),
    estado: estado.m2Estado,
    bloqueosVigentes: [],
  });
}

async function manejarM3(req, res) {
  const url = new URL(req.url, "http://mock");

  if (req.method === "POST" && url.pathname === "/api/v1/solicitudes/ofertas/lotes") {
    const lote = await leerJson(req);
    const requeridos = [
      "solicitud_id", "origen_latitud", "origen_longitud", "destino_latitud",
      "destino_longitud", "tipo_vehiculo", "ofertas", "vence_en",
    ];
    const faltantes = requeridos.filter((campo) => lote[campo] === undefined || lote[campo] === null);
    if (faltantes.length > 0) {
      return responderJson(res, 400, { error: `Faltan campos del lote: ${faltantes.join(", ")}` });
    }
    if (!Array.isArray(lote.ofertas) || lote.ofertas.length === 0) {
      return responderJson(res, 400, { error: "ofertas debe ser un arreglo con al menos una oferta." });
    }
    const invalida = lote.ofertas.find((o) => !o?.oferta_id || !o?.conductor_id);
    if (invalida) {
      return responderJson(res, 400, { error: "Cada oferta debe incluir oferta_id y conductor_id." });
    }
    programarRespuestas(lote);
    return responderJson(res, 200, { recibido: true });
  }

  // M4 consulta el detalle del conductor con GET /conductores/{id} (sin /estado)
  // para validar habilitación y vehículo activo antes de devolver candidatos.
  const detalleConductor = url.pathname.match(/^(?:\/api\/v1)?\/conductores\/([^/]+)$/);
  if (req.method === "GET" && detalleConductor) {
    const conductorId = decodeURIComponent(detalleConductor[1]);
    const tipo = TIPO_POR_CONDUCTOR.get(conductorId) || "AUTO";
    const vehiculoId = uuidDeterminista(`vehiculo:${conductorId}`);
    return responderJson(res, 200, {
      id: conductorId,
      habilitacion: "APROBADA",
      id_vehiculo_activo: vehiculoId,
      vehiculos: [{ id: vehiculoId, tipo, habilitacion: "APROBADA" }],
    });
  }

  // El OpenAPI declara /conductores/{id_conductor}/estado; M5 local usa
  // /api/v1/conductores/{id}/estado. Se aceptan las dos variantes.
  const estadoConductor = url.pathname.match(/^(?:\/api\/v1)?\/conductores\/([^/]+)\/estado$/);
  if (req.method === "GET" && estadoConductor) {
    const conductorId = decodeURIComponent(estadoConductor[1]);
    return responderJson(res, 200, {
      id_conductor: conductorId,
      id_vehiculo_activo: uuidDeterminista(`vehiculo:${conductorId}`),
      tipo_vehiculo: TIPO_POR_CONDUCTOR.get(conductorId) || "AUTO",
    });
  }

  return responderJson(res, 404, { error: "Ruta de M3 no simulada." });
}

async function manejarM4(req, res) {
  const url = new URL(req.url, "http://mock");

  // El contrato real de M4 publica las rutas bajo /api/v1; se aceptan también
  // las rutas legacy para no romper configuraciones viejas del .env local.
  if (req.method === "GET" && /^(?:\/api\/v1)?\/conductores\/cercanos$/.test(url.pathname)) {
    const tipo = String(url.searchParams.get("tipo_vehiculo") || "").toUpperCase();
    if (!tipo) {
      return responderJson(res, 400, { error: "Falta el parámetro tipo_vehiculo." });
    }
    if (estado.m4SinConductores) {
      console.log(`[M4] sin conductores (escenario MOCK_M4_SIN_CONDUCTORES) para tipo=${tipo}`);
      return responderJson(res, 200, { conductores: [] });
    }
    const conductores = CONDUCTORES
      .filter((c) => c.tipo_vehiculo === tipo)
      .sort((a, b) => a.distancia_origen_km - b.distancia_origen_km);
    console.log(`[M4] cercanos tipo=${tipo}: ${conductores.length} candidato(s)`);
    return responderJson(res, 200, { conductores });
  }

  if (req.method === "GET" && /^(?:\/api\/v1)?\/rutas\/estimacion$/.test(url.pathname)) {
    const requeridos = ["origen_latitud", "origen_longitud", "destino_latitud", "destino_longitud"];
    const faltantes = requeridos.filter((campo) => !url.searchParams.has(campo));
    if (faltantes.length > 0) {
      return responderJson(res, 400, { error: `Faltan parámetros: ${faltantes.join(", ")}` });
    }
    return responderJson(res, 200, { distancia_estimada_km: 4.2, eta_minutos: 11 });
  }

  // Reserva/liberación del contrato real: POST /api/v1/conductores/{id}/reserva
  // con { solicitud_id, estado_temporal: "RESERVADO" | "LIBERADO" }.
  // La variante legacy POST /reserva usa { conductor_id } en el cuerpo.
  const reservaPorRuta = url.pathname.match(/^\/api\/v1\/conductores\/([^/]+)\/reserva$/);
  const esReserva = req.method === "POST" &&
    (url.pathname === "/reserva" || url.pathname === "/api/v1/reserva" || Boolean(reservaPorRuta));
  if (esReserva) {
    const cuerpo = await leerJson(req);
    const conductorId = reservaPorRuta
      ? decodeURIComponent(reservaPorRuta[1])
      : String(cuerpo.conductor_id || "").trim();
    if (!conductorId) {
      return responderJson(res, 400, { error: "Falta conductor_id." });
    }
    const estadoTemporal = String(cuerpo.estado_temporal || "RESERVADO").toUpperCase();
    if (estadoTemporal === "LIBERADO") {
      estado.reservados.delete(conductorId);
      console.log(`[M4] conductor ${conductorId} liberado para ${cuerpo.solicitud_id || "sin solicitud"}`);
      return responderJson(res, 200, {
        conductor_id: conductorId,
        solicitud_id: cuerpo.solicitud_id,
        estado_temporal: "LIBERADO",
        liberado: true,
      });
    }
    if (estado.conflictosPendientes > 0 && !estado.reservados.has(conductorId)) {
      estado.conflictosPendientes -= 1;
      console.log(`[M4] reserva de ${conductorId} rechazada con 409 (escenario de conflicto)`);
      return responderJson(res, 409, { error: "El conductor ya está reservado por otra solicitud." });
    }
    estado.reservados.add(conductorId);
    console.log(`[M4] conductor ${conductorId} reservado`);
    return responderJson(res, 200, {
      conductor_id: conductorId,
      solicitud_id: cuerpo.solicitud_id,
      estado_temporal: "RESERVADO",
      reservado: true,
    });
  }

  if (req.method === "POST" && url.pathname === "/api/v1/liberacion") {
    const cuerpo = await leerJson(req);
    if (!cuerpo.conductor_id || !cuerpo.solicitud_id) {
      return responderJson(res, 400, { error: "Faltan conductor_id y/o solicitud_id." });
    }
    estado.reservados.delete(cuerpo.conductor_id);
    console.log(`[M4] conductor ${cuerpo.conductor_id} liberado para ${cuerpo.solicitud_id}`);
    return responderJson(res, 200, {
      conductor_id: cuerpo.conductor_id,
      solicitud_id: cuerpo.solicitud_id,
      liberado: true,
    });
  }

  return responderJson(res, 404, { error: "Ruta de M4 no simulada." });
}

async function manejarM6(req, res) {
  const url = new URL(req.url, "http://mock");
  if (req.method !== "POST" || url.pathname !== "/api/v1/trips") {
    return responderJson(res, 404, { error: "Ruta de M6 no simulada." });
  }
  const cuerpo = await leerJson(req);
  const requeridos = [
    "requestId", "clientId", "driverId", "vehicleId", "vehicleType",
    "originLatitude", "originLongitude", "destinationLatitude", "destinationLongitude",
  ];
  const faltantes = requeridos.filter((campo) => cuerpo[campo] === undefined || cuerpo[campo] === null);
  if (faltantes.length > 0) {
    return responderJson(res, 422, { error: `Faltan campos del viaje: ${faltantes.join(", ")}` });
  }
  if (!["CAR", "MOTORCYCLE"].includes(cuerpo.vehicleType)) {
    return responderJson(res, 422, { error: "vehicleType debe ser CAR o MOTORCYCLE." });
  }

  const huella = jsonEstable(cuerpo);
  const anterior = estado.viajes.get(cuerpo.requestId);
  if (anterior && anterior.huella !== huella) {
    return responderJson(res, 409, { error: "El requestId ya existe con datos diferentes." });
  }
  if (anterior) {
    console.log(`[M6] viaje repetido requestId=${cuerpo.requestId}; se devuelve el mismo id`);
    return responderJson(res, 200, anterior.respuesta);
  }

  const respuesta = {
    id: uuidDeterminista(`viaje:${cuerpo.requestId}`),
    requestId: cuerpo.requestId,
    state: "PENDING_ARRIVAL",
    driverId: cuerpo.driverId,
    vehicleId: cuerpo.vehicleId,
  };
  estado.viajes.set(cuerpo.requestId, { huella, respuesta });
  console.log(`[M6] viaje creado id=${respuesta.id} requestId=${cuerpo.requestId} vehicleType=${cuerpo.vehicleType}`);
  return responderJson(res, 201, respuesta);
}

async function manejarM7(req, res) {
  const url = new URL(req.url, "http://mock");
  if (req.method !== "POST" || url.pathname !== "/api/v1/tarifas/estimaciones") {
    return responderJson(res, 404, { error: "Ruta de M7 no simulada." });
  }
  const cuerpo = await leerJson(req);
  if (!["auto", "moto"].includes(cuerpo.tipo_vehiculo)) {
    return responderJson(res, 422, { error: "tipo_vehiculo debe ser auto o moto." });
  }
  if (typeof cuerpo.distancia_km !== "number" || !Number.isFinite(cuerpo.distancia_km)) {
    return responderJson(res, 422, { error: "distancia_km debe ser numérico." });
  }
  if (!Number.isInteger(cuerpo.duracion_estimada_min)) {
    return responderJson(res, 422, { error: "duracion_estimada_min debe ser un entero." });
  }
  return responderJson(res, 200, {
    moneda: "ARS",
    desglose: {
      tarifa_base: 1000,
      cargo_distancia: 1200,
      cargo_tiempo: 250,
      multiplicador_demanda: 1,
      total: 2450,
    },
  });
}

async function manejarM8(req, res) {
  const url = new URL(req.url, "http://mock");
  if (req.method !== "POST" || url.pathname !== "/api/v1/eventos") {
    return responderJson(res, 404, { error: "Ruta de M8 no simulada." });
  }
  const evento = await leerJson(req);
  const requeridos = ["eventoId", "tipo", "origen", "ocurridoEn", "solicitudId", "destinatarios"];
  const faltantes = requeridos.filter((campo) => evento[campo] === undefined || evento[campo] === null);
  if (faltantes.length > 0) {
    return responderJson(res, 422, { error: `Faltan campos del evento: ${faltantes.join(", ")}` });
  }
  console.log(`[M8] evento ${evento.tipo} de ${evento.solicitudId} recibido`);
  return responderJson(res, 202, {
    eventoId: evento.eventoId,
    recibidoEn: new Date().toISOString(),
  });
}

async function manejarM9(req, res) {
  const url = new URL(req.url, "http://mock");
  const coincidencia = url.pathname.match(/^\/reservas\/([^/]+)\/despacho$/);
  if (req.method !== "POST" || !coincidencia) {
    return responderJson(res, 404, { error: "Ruta de M9 no simulada." });
  }
  const cuerpo = await leerJson(req);
  if (!cuerpo.solicitud_id || !cuerpo.resultado || !cuerpo.fecha) {
    return responderJson(res, 422, { error: "Faltan solicitud_id, resultado y/o fecha." });
  }
  console.log(`[M9] reserva ${decodeURIComponent(coincidencia[1])} resultado=${cuerpo.resultado}`);
  return responderJson(res, 200, {
    reserva_id: decodeURIComponent(coincidencia[1]),
    solicitud_id: cuerpo.solicitud_id,
    resultado: cuerpo.resultado,
    recibido: true,
  });
}

// ---------------------------------------------------------------------------
// Control del mock: puerto 3999, separado de las rutas de los módulos.
// ---------------------------------------------------------------------------
function estadoPublico() {
  return {
    m3: CONFIG.m3Real ? "real" : "simulado",
    config: {
      m3Modo: estado.m3Modo,
      m3DemoraMs: estado.m3DemoraMs,
      m4SinConductores: estado.m4SinConductores,
      m4Conflicto: estado.conflictosPendientes > 0,
      m2Estado: estado.m2Estado,
    },
    lotesRecibidos: estado.lotesRecibidos,
    ofertasRespondidas: estado.ofertasRespondidas,
    pendientes: [...estado.pendientes.entries()].map(([clave, datos]) => ({
      clave,
      demora: datos.demora,
      modo: datos.modo,
      programadoEn: datos.programadoEn,
    })),
    reservados: [...estado.reservados],
    viajesCreados: estado.viajes.size,
    ultimasDecisiones: estado.decisiones,
    ultimoError,
  };
}

async function manejarControl(req, res) {
  const url = new URL(req.url, "http://mock");

  if (req.method === "GET" && (url.pathname === "/estado" || url.pathname === "/")) {
    return responderJson(res, 200, estadoPublico());
  }

  if (req.method === "POST" && url.pathname === "/reset") {
    for (const [clave, datos] of estado.pendientes) {
      if (datos.temporizador) clearTimeout(datos.temporizador);
      estado.pendientes.delete(clave);
    }
    estado = crearEstado();
    ultimoError = null;
    console.log("[control] estado del mock reiniciado");
    return responderJson(res, 200, { ok: true, estado: estadoPublico() });
  }

  if (req.method === "POST" && url.pathname === "/config") {
    const cuerpo = await leerJson(req);
    try {
      if (cuerpo.m3Modo !== undefined) estado.m3Modo = normalizarModo(cuerpo.m3Modo);
      if (cuerpo.m3DemoraMs !== undefined) {
        const demora = Number(cuerpo.m3DemoraMs);
        if (!Number.isFinite(demora) || demora < 0) throw new Error("m3DemoraMs debe ser un número mayor o igual a 0.");
        estado.m3DemoraMs = demora;
      }
      if (cuerpo.m4SinConductores !== undefined) {
        estado.m4SinConductores = booleano(cuerpo.m4SinConductores);
      }
      if (cuerpo.m4Conflicto !== undefined) {
        const activo = booleano(cuerpo.m4Conflicto);
        estado.m4Conflicto = activo;
        estado.conflictosPendientes = activo ? Math.max(1, estado.conflictosPendientes) : 0;
      }
      if (cuerpo.m2Estado !== undefined) estado.m2Estado = normalizarEstadoM2(cuerpo.m2Estado);
    } catch (error) {
      return responderJson(res, error.status || 422, { error: error.message });
    }
    console.log(`[control] configuración actualizada: ${JSON.stringify(estadoPublico().config)}`);
    return responderJson(res, 200, { ok: true, estado: estadoPublico() });
  }

  return responderJson(res, 404, { error: "Ruta de control no encontrada." });
}

// ---------------------------------------------------------------------------
// Datos para M4 real: el mock de M3 no publica ubicaciones, así que sembramos
// en el Redis compartido los mismos conductores que devuelve el mock de M3.
// M4 los encuentra por geosearch y luego los valida contra el mock de M3.
// ---------------------------------------------------------------------------
const ORIGEN_M4 = { latitud: -27.45, longitud: -58.98 };
let clienteRedisM4 = null;
let semillaM4Lista = false;

async function sembrarConductoresM4(intento = 1) {
  try {
    if (!clienteRedisM4) {
      clienteRedisM4 = createClient({ url: CONFIG.redisUrl });
      clienteRedisM4.on("error", (error) => {
        console.warn(`[M4][redis] ${error.message}`);
      });
      await clienteRedisM4.connect();
    }

    const ahora = new Date().toISOString();
    const rad = Math.PI / 180;
    const multi = clienteRedisM4.multi();

    CONDUCTORES.forEach((conductor, indice) => {
      const angulo = (indice / CONDUCTORES.length) * 2 * Math.PI;
      const distanciaKm = conductor.distancia_origen_km;
      const latitud = ORIGEN_M4.latitud + (distanciaKm * Math.cos(angulo)) / 111;
      const longitud = ORIGEN_M4.longitud +
        (distanciaKm * Math.sin(angulo)) / (111 * Math.cos(ORIGEN_M4.latitud * rad));
      const ubicacionKey = `conductor:${conductor.conductor_id}:ubicacion`;
      const estadoKey = `conductor:${conductor.conductor_id}:estado`;

      multi.hSet(ubicacionKey, {
        latitud: String(latitud),
        longitud: String(longitud),
        timestamp_ubicacion: ahora,
        recibida_en: ahora,
      });
      multi.expire(ubicacionKey, 86_400);
      multi.geoAdd("conductores_geo", { longitude: longitud, latitude: latitud, member: conductor.conductor_id });
      multi.hSet(estadoKey, {
        connected: "true",
        available: "true",
        event_id: "",
        timestamp_evento: ahora,
        recibida_en: ahora,
      });

      // El front de M4-14 (front/mapa.html) consume el endpoint de demo
      // GET /api/v1/conductores, que arma la lista desde estos sets y exige la
      // marca conductor:{id}:activo. Sembramos también esas claves para que el
      // mock de M3 se refleje en el mapa.
      multi.sAdd(`conductores:disponibles:${conductor.tipo_vehiculo}`, conductor.conductor_id);
      multi.setEx(`conductor:${conductor.conductor_id}:activo`, 86_400, "1");
    });

    await multi.exec();
    if (!semillaM4Lista) {
      semillaM4Lista = true;
      console.log(`[M4] ${CONDUCTORES.length} conductores sembrados en Redis para búsquedas reales de M4`);
    }
  } catch (error) {
    if (intento <= 90) {
      setTimeout(() => void sembrarConductoresM4(intento + 1), 2000);
      return;
    }
    console.warn(`[M4] no se pudieron sembrar conductores en Redis: ${error.message || String(error)}`);
  }
}

// ---------------------------------------------------------------------------
// Arranque
// ---------------------------------------------------------------------------
crearServidor("M2", 8082, manejarM2);
if (CONFIG.m3Real) console.log("[M3] MOCK_M3=real: se usa M3 real en el puerto 3003; el mock de M3 no se levanta.");
else crearServidor("M3", 3003, manejarM3);
crearServidor("M4", 3004, manejarM4);
crearServidor("M6", 3006, manejarM6);
crearServidor("M7", 3007, manejarM7);
crearServidor("M8", 8088, manejarM8);
crearServidor("M9", 8089, manejarM9);
crearServidor("Control", CONFIG.controlPort, manejarControl);

// La configuración de Keycloak se hace en segundo plano para no demorar el
// arranque de los puertos. Si falla, se informa y se reintenta al pedir token.
void asegurarKeycloak().catch(() => {});
if (!CONFIG.m3Real) void sembrarConductoresM4();
