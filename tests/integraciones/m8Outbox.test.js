const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const { crearOutboxM8 } = require("../../src/integraciones/m8Outbox");

function crearPrismaFalso() {
  const filas = new Map();
  const eventosHistorial = [];
  return {
    filas,
    eventosHistorial,
    evento: { create: async ({ data }) => { eventosHistorial.push(data); return data; } },
    notificacionM8: {
      upsert: async ({ where, create }) => {
        const key = `${where.solicitudId_requestIdM6_tipo.solicitudId}:${where.solicitudId_requestIdM6_tipo.requestIdM6}:${where.solicitudId_requestIdM6_tipo.tipo}`;
        if (!filas.has(key)) filas.set(key, { ...create, estado: "PENDIENTE", intentos: 0, proximoIntento: new Date(0), creadoEn: new Date(0) });
      },
      findMany: async ({ where }) => [...filas.values()]
        .filter((f) => f.estado === where.estado && f.proximoIntento <= where.proximoIntento.lte)
        .sort((a, b) => a.creadoEn - b.creadoEn)
        .slice(0, 25),
      findFirst: async ({ where }) => [...filas.values()].find((f) =>
        f.solicitudId === where.solicitudId &&
        f.requestIdM6 === where.requestIdM6 &&
        f.tipo === where.tipo &&
        f.estado === where.estado
      ) || null,
      updateMany: async ({ where, data }) => {
        const fila = [...filas.values()].find((f) => f.eventoId === where.eventoId && f.estado === where.estado);
        if (!fila) return { count: 0 };
        Object.assign(fila, data);
        return { count: 1 };
      },
    },
  };
}

const datosViaje = {
  clienteId: "client-1",
  clienteEmail: "cliente@example.test",
  reservaId: null,
  tipoVehiculo: "AUTO",
  costo: 1200,
  moneda: "ARS",
  creadaEn: new Date("2026-11-26T10:00:00.000Z"),
};

function crear(prisma, extra = {}) {
  return crearOutboxM8({
    prisma,
    clienteM8: { post: async () => {} },
    obtenerToken: async () => "token",
    reloj: () => new Date("2026-11-26T12:00:00.000Z"),
    ...extra,
  });
}

describe("outbox de hitos de la solicitud a M8 (contrato v1.5.3)", () => {
  test("VIAJE_SOLICITADO: lleva solicitudId, sin viajeId, con cliente PUSH+EMAIL y fecha de creación", async () => {
    const prisma = crearPrismaFalso();
    await crear(prisma).encolarHito({ tipo: "VIAJE_SOLICITADO", solicitudId: "s1", datosViaje });
    const [fila] = [...prisma.filas.values()];
    assert.equal(fila.tipo, "VIAJE_SOLICITADO");
    assert.equal(fila.cuerpo.solicitudId, "s1");
    assert.equal(fila.cuerpo.viajeId, undefined);
    assert.equal(fila.cuerpo.origen, "M5");
    assert.equal(fila.cuerpo.ocurridoEn, "2026-11-26T10:00:00.000Z");
    assert.deepEqual(fila.cuerpo.destinatarios, [
      { usuarioId: "client-1", rol: "CLIENTE", email: "cliente@example.test", canalesPreferidos: ["PUSH", "EMAIL"] },
    ]);
    assert.deepEqual(fila.cuerpo.detalle, { tipoVehiculo: "AUTO", importe: { monto: 1200, moneda: "ARS" } });
  });

  test("viaje desde reserva: el cliente va solo por PUSH, sin email, y se informa reservaId", async () => {
    const prisma = crearPrismaFalso();
    await crear(prisma).encolarHito({ tipo: "VIAJE_SOLICITADO", solicitudId: "s1", datosViaje: { ...datosViaje, reservaId: "r9" } });
    const [fila] = [...prisma.filas.values()];
    assert.equal(fila.cuerpo.reservaId, "r9");
    assert.deepEqual(fila.cuerpo.destinatarios, [{ usuarioId: "client-1", rol: "CLIENTE", canalesPreferidos: ["PUSH"] }]);
  });

  test("VIAJE_ASIGNADO: agrega al conductor por PUSH y exige conductorId", async () => {
    const prisma = crearPrismaFalso();
    const outbox = crear(prisma);
    await assert.rejects(() => outbox.encolarHito({ tipo: "VIAJE_ASIGNADO", solicitudId: "s1", datosViaje }), /conductor/);
    await outbox.encolarHito({ tipo: "VIAJE_ASIGNADO", solicitudId: "s1", datosViaje, conductorId: "c1" });
    const [fila] = [...prisma.filas.values()];
    assert.deepEqual(fila.cuerpo.destinatarios.map((d) => [d.rol, d.usuarioId, d.canalesPreferidos]), [
      ["CLIENTE", "client-1", ["PUSH", "EMAIL"]],
      ["CONDUCTOR", "c1", ["PUSH"]],
    ]);
    assert.equal(fila.cuerpo.viajeId, undefined); // M6 todavía puede no haber creado el viaje
  });

  test("viajeId solo se incluye si ya existe", async () => {
    const prisma = crearPrismaFalso();
    await crear(prisma).encolarHito({ tipo: "VIAJE_ASIGNADO", solicitudId: "s1", datosViaje, conductorId: "c1", viajeId: "v1" });
    assert.equal([...prisma.filas.values()][0].cuerpo.viajeId, "v1");
  });

  test("SOLICITUD_CANCELADA lleva motivo solo si se informó; BUSQUEDA_SIN_CONDUCTOR no lleva importe de cancelación", async () => {
    const prisma = crearPrismaFalso();
    const outbox = crear(prisma);
    await outbox.encolarHito({ tipo: "SOLICITUD_CANCELADA", solicitudId: "s1", datosViaje, motivo: "me arrepentí" });
    await outbox.encolarHito({ tipo: "SOLICITUD_CANCELADA", solicitudId: "s2", datosViaje });
    await outbox.encolarHito({ tipo: "BUSQUEDA_SIN_CONDUCTOR", solicitudId: "s3", datosViaje });
    const por = Object.fromEntries([...prisma.filas.values()].map((f) => [f.solicitudId, f.cuerpo]));
    assert.equal(por.s1.detalle.motivo, "me arrepentí");
    assert.equal(por.s1.detalle.importe, undefined);
    assert.equal(por.s2.detalle.motivo, undefined);
    assert.equal(por.s3.tipo, "BUSQUEDA_SIN_CONDUCTOR");
  });

  test("tipos que no son de M5 (VIAJE_CANCELADO, FINALIZADO...) se rechazan", async () => {
    const outbox = crear(crearPrismaFalso());
    await assert.rejects(() => outbox.encolarHito({ tipo: "VIAJE_CANCELADO", solicitudId: "s1", datosViaje }), /desconocido/);
  });

  test("encolar el mismo hito dos veces no duplica el aviso", async () => {
    const prisma = crearPrismaFalso();
    const outbox = crear(prisma);
    await outbox.encolarHito({ tipo: "VIAJE_SOLICITADO", solicitudId: "s1", datosViaje });
    await outbox.encolarHito({ tipo: "VIAJE_SOLICITADO", solicitudId: "s1", datosViaje });
    assert.equal(prisma.filas.size, 1);
  });

  test("respeta el orden VIAJE_SOLICITADO antes de VIAJE_ASIGNADO", async () => {
    const prisma = crearPrismaFalso();
    const llamadas = [];
    const outbox = crear(prisma, { clienteM8: { post: async (_ruta, cuerpo) => { llamadas.push(cuerpo.tipo); } } });
    // Se encolan al revés a propósito.
    await outbox.encolarHito({ tipo: "VIAJE_ASIGNADO", solicitudId: "s1", datosViaje, conductorId: "c1" });
    await outbox.encolarHito({ tipo: "VIAJE_SOLICITADO", solicitudId: "s1", datosViaje });
    const [asignado] = [...prisma.filas.values()];
    asignado.creadoEn = new Date(0);
    assert.deepEqual(await outbox.ciclo(), { enviadas: 1, reintentadas: 0, fallidas: 0 }); // sale solo SOLICITADO
    assert.deepEqual(llamadas, ["VIAJE_SOLICITADO"]);
    assert.deepEqual(await outbox.ciclo(), { enviadas: 1, reintentadas: 0, fallidas: 0 });
    assert.deepEqual(llamadas, ["VIAJE_SOLICITADO", "VIAJE_ASIGNADO"]);
  });

  test("un error reintentable conserva el evento y vuelve a enviarlo con el mismo eventoId", async () => {
    const prisma = crearPrismaFalso();
    const ids = [];
    let falla = true;
    let ahora = new Date("2026-11-26T12:00:00.000Z");
    const outbox = crear(prisma, {
      clienteM8: {
        post: async (_ruta, cuerpo) => {
          ids.push(cuerpo.eventoId);
          if (falla) {
            falla = false;
            throw Object.assign(new Error("M8 no disponible"), { estado: 503 });
          }
        },
      },
      logger: { error() {} },
      reloj: () => ahora,
    });
    await outbox.encolarHito({ tipo: "VIAJE_SOLICITADO", solicitudId: "s1", datosViaje });

    assert.equal((await outbox.ciclo()).reintentadas, 1);
    ahora = new Date(ahora.getTime() + 2000);
    assert.equal((await outbox.ciclo()).enviadas, 1);
    assert.equal(ids[0], ids[1]);
  });

  test("un rechazo definitivo de M8 (422) registra ERROR_INTEGRACION no reintentable en el historial", async () => {
    const prisma = crearPrismaFalso();
    const outbox = crear(prisma, {
      clienteM8: { post: async () => { throw Object.assign(new Error("Respuesta 422"), { estado: 422 }); } },
      logger: { error() {} },
    });
    await outbox.encolarHito({ tipo: "VIAJE_SOLICITADO", solicitudId: "s1", datosViaje });
    assert.deepEqual(await outbox.ciclo(), { enviadas: 0, reintentadas: 0, fallidas: 1 });
    assert.equal(prisma.eventosHistorial.length, 1);
    assert.equal(prisma.eventosHistorial[0].solicitudId, "s1");
    assert.match(prisma.eventosHistorial[0].detalle, /^Error de integración/);
    assert.match(prisma.eventosHistorial[0].detalle, /M8/);
    assert.match(prisma.eventosHistorial[0].detalle, /no reintentable/);
  });

  test("encolarHito usa el cliente transaccional tx cuando se le pasa", async () => {
    const prisma = crearPrismaFalso();
    let usoTx = false;
    const tx = {
      notificacionM8: {
        upsert: async (args) => {
          usoTx = true;
          return prisma.notificacionM8.upsert(args);
        },
      },
    };
    await crear(prisma).encolarHito({ tipo: "VIAJE_SOLICITADO", solicitudId: "s-tx", datosViaje, tx });
    assert.equal(usoTx, true);
    assert.equal(prisma.filas.size, 1);
  });

  test("R-05: mantiene POST /api/v1/eventos por defecto (v1.5.3) y admite publicador alternativo conservando eventoId", async () => {
    const prisma = crearPrismaFalso();
    const publicados = [];
    const outbox = crearOutboxM8({
      prisma,
      publicarEvento: async ({ eventoId, cuerpo, tipo }) => {
        publicados.push({ eventoId, cuerpo, tipo });
      },
      reloj: () => new Date("2026-11-26T12:00:00.000Z"),
    });
    await outbox.encolarHito({ tipo: "VIAJE_SOLICITADO", solicitudId: "s-cola", datosViaje });
    const resumen = await outbox.ciclo();
    assert.deepEqual(resumen, { enviadas: 1, reintentadas: 0, fallidas: 0 });
    assert.equal(publicados.length, 1);
    assert.equal(publicados[0].tipo, "VIAJE_SOLICITADO");
    assert.equal(publicados[0].eventoId, publicados[0].cuerpo.eventoId);
  });
});
