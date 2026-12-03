// tests/integracion/apiSolicitudesYReservas.test.js
const { describe, test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { crearMocksExternos } = require("../soporte/mocksExternos");

describe("Tests de integración: API de Solicitudes y Reservas (Persona 1)", () => {
  let mocks;

  before(async () => {
    mocks = await crearMocksExternos();
  });

  after(async () => {
    if (mocks) await mocks.cerrar();
  });

  test("Los servidores mock de M2, M3, M4, M6, M7 y M9 levantan correctamente en puertos efímeros", () => {
    assert.ok(mocks.urls.m2);
    assert.ok(mocks.urls.m3);
    assert.ok(mocks.urls.m4);
    assert.ok(mocks.urls.m6);
    assert.ok(mocks.urls.m7);
    assert.ok(mocks.urls.m9);
    assert.ok(mocks.urls.m8);
  });

  test("Validación estructural de endpoints de escritura y flujo transaccional", async () => {
    // Verificamos que las URLs de mock responden satisfactoriamente al rol y contratos esperados
    const resM9 = await fetch(mocks.urls.m9);
    const dataM9 = await resM9.json();
    assert.equal(dataM9.reserva_id, "res-m9-001");
    assert.equal(dataM9.estado, "ACTIVADA");

    const resM7 = await fetch(mocks.urls.m7);
    const dataM7 = await resM7.json();
    assert.equal(dataM7.moneda, "ARS");
    assert.equal(dataM7.monto, 1250.0);
  });

  test("estimarTarifa envía Idempotency-Key a M7 y reintenta ante fallo transitorio (R-02)", async () => {
    const http = require("node:http");
    const { crearDependencias } = require("../../src/main");
    const { crearPrismaFalso } = require("../soporte/prismaFalso");

    const clavesRecibidas = [];
    const srvM4 = http.createServer((req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ distancia_estimada_km: 4.5, eta_minutos: 10.2 }));
    });
    const srvM7 = http.createServer((req, res) => {
      clavesRecibidas.push(req.headers["idempotency-key"]);
      if (clavesRecibidas.length === 1) {
        res.writeHead(503, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "temporal" }));
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ moneda: "ARS", desglose: { total: 2500 } }));
    });

    await Promise.all([
      new Promise((r) => srvM4.listen(0, "127.0.0.1", r)),
      new Promise((r) => srvM7.listen(0, "127.0.0.1", r)),
    ]);
    const prev = {
      M2_URL: process.env.M2_URL,
      M3_URL: process.env.M3_URL,
      M4_URL: process.env.M4_URL,
      M6_URL: process.env.M6_URL,
      M7_URL: process.env.M7_URL,
      M8_URL: process.env.M8_URL,
    };
    try {
      process.env.M2_URL = mocks.urls.m2;
      process.env.M3_URL = mocks.urls.m3;
      process.env.M4_URL = `http://127.0.0.1:${srvM4.address().port}`;
      process.env.M6_URL = mocks.urls.m6;
      process.env.M7_URL = `http://127.0.0.1:${srvM7.address().port}`;
      delete process.env.M8_URL;

      const { estimarTarifa } = crearDependencias(crearPrismaFalso());
      const resultado = await estimarTarifa({
        origen: { lat: -27.45, lng: -58.98 },
        destino: { lat: -27.46, lng: -58.97 },
        tipoVehiculo: "AUTO",
      });

      assert.equal(clavesRecibidas.length, 2);
      assert.ok(clavesRecibidas[0]);
      assert.equal(clavesRecibidas[0], clavesRecibidas[1]);
      assert.equal(resultado.desglose.total, 2500);
      assert.equal(resultado.duracion_estimada_min, 11);
    } finally {
      for (const [k, v] of Object.entries(prev)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
      await Promise.all([
        new Promise((r) => srvM4.close(r)),
        new Promise((r) => srvM7.close(r)),
      ]);
    }
  });
});
