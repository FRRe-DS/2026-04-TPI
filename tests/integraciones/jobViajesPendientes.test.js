const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const { iniciarJobViajesPendientes } = require("../../src/integraciones/jobViajesPendientes");

function crear({ pendientes, reintentar, esTerminal, ahora = { t: 1_000_000 } }) {
  const job = iniciarJobViajesPendientes({
    listar: async () => pendientes(),
    reintentar,
    ...(esTerminal ? { esTerminal } : {}),
    logger: { warn() {}, error() {} },
    reloj: () => new Date(ahora.t),
    esperaBaseMs: 5_000,
    maxIntentos: 3,
  });
  return { job, ahora };
}

describe("job de reintento del alta de viaje en M6", () => {
  test("reintenta las solicitudes asignadas sin viaje y, si M6 responde, las da por recuperadas", async () => {
    const llamadas = [];
    const { job } = crear({
      pendientes: () => [{ idSolicitud: "s1", conductorId: "c1" }],
      reintentar: async (d) => { llamadas.push(d); return "trip-1"; },
    });
    assert.deepEqual(await job.ciclo(), { recuperados: 1, fallidos: 0, omitidos: 0, terminales: 0 });
    assert.deepEqual(llamadas, [{ solicitudId: "s1", conductorId: "c1" }]);
  });

  test("si falla espera cada vez más (5 s, 10 s...) antes de volver a intentar", async () => {
    let llamadas = 0;
    const { job, ahora } = crear({
      pendientes: () => [{ idSolicitud: "s1", conductorId: "c1" }],
      reintentar: async () => { llamadas += 1; throw new Error("M6 caído"); },
    });
    assert.equal((await job.ciclo()).fallidos, 1);
    ahora.t += 1_000;
    assert.equal((await job.ciclo()).omitidos, 1); // todavía dentro de la espera
    assert.equal(llamadas, 1);
    ahora.t += 5_000;
    assert.equal((await job.ciclo()).fallidos, 1);
    ahora.t += 6_000; // la segunda espera es de 10 s
    assert.equal((await job.ciclo()).omitidos, 1);
    assert.equal(llamadas, 2);
  });

  test("un error noReintentar (409 de M6) se abandona de inmediato", async () => {
    let llamadas = 0;
    const { job, ahora } = crear({
      pendientes: () => [{ idSolicitud: "s1", conductorId: "c1" }],
      reintentar: async () => { llamadas += 1; throw Object.assign(new Error("409"), { noReintentar: true }); },
    });
    await job.ciclo();
    ahora.t += 10 * 60_000;
    assert.equal((await job.ciclo()).terminales, 1);
    assert.equal(llamadas, 1);
  });

  test("si el historial ya tiene un error no reintentable, ni siquiera lo intenta", async () => {
    let llamadas = 0;
    const { job } = crear({
      pendientes: () => [{ idSolicitud: "s1", conductorId: "c1" }],
      reintentar: async () => { llamadas += 1; },
      esTerminal: async () => true,
    });
    assert.equal((await job.ciclo()).terminales, 1);
    assert.equal(llamadas, 0);
  });

  test("tras maxIntentos fallos seguidos deja de intentar", async () => {
    let llamadas = 0;
    const { job, ahora } = crear({
      pendientes: () => [{ idSolicitud: "s1", conductorId: "c1" }],
      reintentar: async () => { llamadas += 1; throw new Error("M6 caído"); },
    });
    for (let i = 0; i < 6; i += 1) { await job.ciclo(); ahora.t += 10 * 60_000; }
    assert.equal(llamadas, 3);
  });

  test("las solicitudes que ya tienen viaje desaparecen del listado y no se tocan", async () => {
    let lista = [{ idSolicitud: "s1", conductorId: "c1" }];
    let llamadas = 0;
    const { job } = crear({
      pendientes: () => lista,
      reintentar: async () => { llamadas += 1; throw new Error("M6 caído"); },
    });
    await job.ciclo();
    lista = [];
    assert.deepEqual(await job.ciclo(), { recuperados: 0, fallidos: 0, omitidos: 0, terminales: 0 });
    assert.equal(llamadas, 1);
  });
});
