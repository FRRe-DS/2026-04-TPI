const { describe, test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");
const { leerConfig, crearLogger, crearVerificadorLocal, crearApp, requerirScope } = require("../../src/comun");
const { crearRouterRespuesta } = require("../../src/respuesta");
const { escenarioConOfertas } = require("../soporte/fakes");

const SECRETO = "un-secreto-de-prueba-con-mas-de-32-caracteres!!";
const O1 = "11111111-1111-4111-8111-111111111111";
const O2 = "22222222-2222-4222-8222-222222222222";
const O3 = "33333333-3333-4333-8333-333333333333";
const token = (conductor, roles = ["CONDUCTOR"]) =>
  jwt.sign({ sub: `i-${conductor}`, roles, conductor_id: conductor }, SECRETO, { algorithm: "HS256", expiresIn: "5m" });

let servidor, base, mundo;
async function levantar() {
  const config = leerConfig({ JWT_SECRETO: SECRETO, JWT_CLAIM_CONDUCTOR: "conductor_id", RATE_LIMIT_MAX: "1000" });
  mundo = escenarioConOfertas(0, { candidatosRestantes: 0 });
  const venceEn = new Date("2026-10-20T12:05:00Z");
  for (const [id, c] of [[O1, "cond-1"], [O2, "cond-2"], [O3, "cond-3"]]) {
    mundo.estado.ofertas.set(id, { ofertaId: id, solicitudId: "sol-1", conductorId: c, estado: "pendiente", venceEn });
  }
  const app = crearApp({
    config,
    logger: crearLogger({ nivel: "silent" }),
    verificador: crearVerificadorLocal(config),
    registrarRutas: (app, { requerirRol, validar }) =>
      app.use(crearRouterRespuesta({ deps: mundo.deps, requerirRol, validar })),
  });
  await new Promise((r) => { servidor = app.listen(0, "127.0.0.1", r); });
  base = `http://127.0.0.1:${servidor.address().port}`;
}
const DUENOS = { [O1]: "cond-1", [O2]: "cond-2", [O3]: "cond-3" };
// Cuerpo del contrato con M3: { solicitud_id, oferta_id, conductor_id, respuesta }.
const cuerpoOferta = (ofertaId, acepta, extra = {}) => ({
  solicitud_id: "sol-1",
  oferta_id: ofertaId,
  conductor_id: DUENOS[ofertaId] ?? "cond-1",
  respuesta: acepta ? "aceptado" : "rechazado",
  ...extra,
});
const responder = (ofertaId, acepta, jwtToken, extra) =>
  fetch(`${base}/ofertas/${ofertaId}/respuesta`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(jwtToken ? { authorization: `Bearer ${jwtToken}` } : {}) },
    body: JSON.stringify(cuerpoOferta(ofertaId, acepta, extra)),
  });

describe("POST /ofertas/:id/respuesta: rechazo y aceptación de punta a punta", () => {
  before(levantar);
  after(() => new Promise((r) => servidor.close(r)));

  test("seguridad: sin token 401, rol equivocado 403, oferta ajena 403, oferta inexistente 404", async () => {
    assert.equal((await responder(O1, false)).status, 401);
    assert.equal((await responder(O1, false, token("cond-1", ["CLIENTE"]))).status, 403);
    assert.equal((await responder(O1, false, token("cond-2"))).status, 403);
    assert.equal((await responder("99999999-9999-4999-8999-999999999999", false, token("cond-1"))).status, 404);
    assert.equal(mundo.estado.ofertas.get(O1).estado, "pendiente", "nada cambió");
  });

  test("body inválido -> 400", async () => {
    const r = await fetch(`${base}/ofertas/${O1}/respuesta`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token("cond-1")}` },
      body: JSON.stringify({ respuesta: "si", conductorId: "cond-2" }),
    });
    assert.equal(r.status, 400);
  });

  test("ids del cuerpo que no coinciden con la oferta: 400 (solicitud_id, oferta_id) o 403 (conductor_id)", async () => {
    assert.equal((await responder(O1, false, token("cond-1"), { solicitud_id: "sol-9" })).status, 400);
    assert.equal((await responder(O1, false, token("cond-1"), { oferta_id: O2 })).status, 400);
    assert.equal((await responder(O1, false, token("cond-1"), { conductor_id: "cond-2" })).status, 403);
    assert.equal(mundo.estado.ofertas.get(O1).estado, "pendiente", "nada cambió");
  });

  test("rechazar: 200, repetir: 200 con repetida:true, y no se expone el estado de la búsqueda", async () => {
    const a = await responder(O1, false, token("cond-1"));
    assert.equal(a.status, 200);
    // Contrato v1.5.3: 200 { repetida }, sin estado de la búsqueda ni tripId.
    assert.deepEqual(await a.json(), { repetida: false });
    const b = await responder(O1, false, token("cond-1"));
    assert.equal(b.status, 200);
    assert.equal((await b.json()).repetida, true);
  });

  test("aceptar una oferta que ya rechazaste -> 410 OFERTA_NO_VIGENTE", async () => {
    const r = await responder(O1, true, token("cond-1"));
    assert.equal(r.status, 410);
    assert.equal((await r.json()).error.codigo, "oferta_no_vigente");
  });

  test("otro conductor acepta: 200; el primero ya rechazó, así que sigue vigente la de cond-3 hasta que gane cond-2", async () => {
    const a = await responder(O2, true, token("cond-2"));
    assert.equal(a.status, 200);
    // Contrato v1.5.3: aceptar responde 200 { repetida }; el viaje en M6 se da de alta en segundo plano.
    assert.deepEqual(await a.json(), { repetida: false });
    assert.equal(mundo.estado.ofertas.get(O3).estado, "cancelada");
  });

  test("rechazar o aceptar después de perder: 410; rechazar lo ya aceptado: 409 SOLICITUD_NO_DISPONIBLE / YA_ACEPTADA", async () => {
    assert.equal((await responder(O3, false, token("cond-3"))).status, 410);
    assert.equal((await responder(O3, true, token("cond-3"))).status, 409); // YA_ASIGNADA (YA_ASIGNADA: la solicitud ya tiene dueño)
    const r = await responder(O2, false, token("cond-2"));
    assert.equal(r.status, 409);
    const error = (await r.json()).error;
    assert.equal(error.codigo, "solicitud_no_disponible");
    assert.equal(error.motivo, "ya_aceptada");
  });
});

describe("POST /offers/:offerId/driver-response: compatibilidad con M3", () => {
  const OFERTA_M3 = "44444444-4444-4444-8444-444444444444";
  const CONDUCTOR_M3 = "aaaa1111-1111-4111-8111-111111111111";
  const CLAVE = "77777777-7777-4777-8777-777777777777";
  const OFERTA_M3_OK = "55555555-5555-4555-8555-555555555555";
  const CONDUCTOR_M3_OK = "bbbb1111-1111-4111-8111-111111111111";
  const CLAVE_OK = "88888888-8888-4888-8888-888888888888";
  let servidorM3, baseM3, mundoM3;

  before(async () => {
    const config = leerConfig({
      JWT_SECRETO: SECRETO,
      JWT_CLAIM_CONDUCTOR: "conductor_id",
      RATE_LIMIT_MAX: "1000",
    });
    mundoM3 = escenarioConOfertas(0, { candidatosRestantes: 0 });
    mundoM3.estado.ofertas.set(OFERTA_M3, {
      ofertaId: OFERTA_M3,
      solicitudId: "sol-1",
      conductorId: CONDUCTOR_M3,
      estado: "pendiente",
      venceEn: new Date("2026-10-20T12:05:00Z"),
    });
    mundoM3.estado.solicitudes.set("sol-2", {
      solicitudId: "sol-2", estado: "buscando", conductorAsignadoId: null,
    });
    mundoM3.estado.ofertas.set(OFERTA_M3_OK, {
      ofertaId: OFERTA_M3_OK,
      solicitudId: "sol-2",
      conductorId: CONDUCTOR_M3_OK,
      estado: "pendiente",
      venceEn: new Date("2026-10-20T12:05:00Z"),
    });
    // M6 caído: la asignación ya quedó firme, así que la respuesta no debe ser 503.
    mundoM3.espias.fallar.conductorAsignado = true;
    const app = crearApp({
      config,
      logger: crearLogger({ nivel: "silent" }),
      verificador: crearVerificadorLocal(config),
      registrarRutas: (app, { requerirRol, validar }) =>
        app.use(crearRouterRespuesta({ deps: mundoM3.deps, requerirRol, requerirScope, validar })),
    });
    await new Promise((r) => { servidorM3 = app.listen(0, "127.0.0.1", r); });
    baseM3 = `http://127.0.0.1:${servidorM3.address().port}`;
  });

  after(() => new Promise((r) => servidorM3.close(r)));

  const llamar = (headers = {}, { ofertaId = OFERTA_M3, conductorId = CONDUCTOR_M3, clave = CLAVE } = {}) =>
    fetch(`${baseM3}/offers/${ofertaId}/driver-response`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${jwt.sign(
          { sub: "m3", roles: ["SERVICIO"], scope: "m5:offers:respond" },
          SECRETO,
          { algorithm: "HS256", expiresIn: "5m" }
        )}`,
        "Idempotency-Key": clave,
        ...headers,
      },
      body: JSON.stringify({ driverId: conductorId, decision: "ACCEPTED" }),
    });

  test("un JWT de servicio con scope y sin conductor_id responde 200, aunque falle M6", async () => {
    const r = await llamar();
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { repetida: false, status: "ACCEPTED", tripId: null });
  });

  test("con M6 disponible la forma legacy incluye el tripId que verifican el E2E y la carga", async () => {
    mundoM3.espias.fallar.conductorAsignado = false;
    try {
      const r = await llamar({}, { ofertaId: OFERTA_M3_OK, conductorId: CONDUCTOR_M3_OK, clave: CLAVE_OK });
      assert.equal(r.status, 200);
      assert.deepEqual(await r.json(), { repetida: false, status: "ACCEPTED", tripId: "trip-fake-1" });
    } finally {
      mundoM3.espias.fallar.conductorAsignado = true;
    }
  });

  test("un Idempotency-Key inválido se rechaza antes de procesar la oferta", async () => {
    const r = await llamar({ "Idempotency-Key": "no-es-uuid" });
    assert.equal(r.status, 400);
    assert.equal((await r.json()).error.codigo, "VALIDACION");
  });
});
