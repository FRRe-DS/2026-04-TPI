const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const { procesarCancelacionM6, validarEventoCancelado } = require("../../src/integraciones/m6Cancelaciones");

const solicitudId = "11111111-1111-4111-8111-111111111111";
const tripId = "33333333-3333-4333-8333-333333333333";
const clientId = "44444444-4444-4444-8444-444444444444";
const driverId = "55555555-5555-4555-8555-555555555555";

// Evento según TripCancelledEvent del contrato v1.5.3: tripId en la raíz, sin correlationId.
function eventoM6({ requiresRedispatch = true, cancelledBy = "DRIVER", reason = "VEHICLE_PROBLEM", eventId = "66666666-6666-4666-8666-666666666666" } = {}) {
  return {
    eventId,
    eventType: "TripCancelled",
    eventVersion: 1,
    occurredAt: "2026-11-26T12:00:00.000Z",
    tripId,
    payload: {
      requestId: solicitudId, clientId, driverId, cancelledBy, reason,
      previousState: "PENDING_ARRIVAL", requiresRedispatch,
    },
  };
}

function crearPrismaFalso({ reservaId = null } = {}) {
  const filas = new Map();
  filas.set(solicitudId, {
    idSolicitud: solicitudId,
    idCliente: clientId,
    emailCliente: "c@ejemplo.com",
    estado: "asignada",
    conductorId: driverId,
    requestIdM6: solicitudId,
    intentoDespacho: 1,
    viajeId: tripId,
    origenLat: -27, origenLng: -58, destinoLat: -28, destinoLng: -59,
    tipoVehiculo: "AUTO", costo: 1500, moneda: "ARS", tipoActivacion: "Inmediata", reservaId,
  });
  const procesados = new Map();
  const eventos = [];
  const tx = {
    eventoM6Procesado: {
      create: async ({ data }) => {
        if (procesados.has(data.eventoId)) throw Object.assign(new Error("duplicate"), { code: "P2002" });
        procesados.set(data.eventoId, data);
        return data;
      },
    },
    solicitud: {
      findUnique: async ({ where }) => {
        if (where.idSolicitud) return filas.has(where.idSolicitud) ? { ...filas.get(where.idSolicitud) } : null;
        const f = [...filas.values()].find((x) => x.requestIdM6 === where.requestIdM6);
        return f ? { ...f } : null;
      },
      updateMany: async ({ where, data }) => {
        const f = filas.get(where.idSolicitud);
        if (!f || f.estado !== where.estado) return { count: 0 };
        Object.assign(f, data);
        return { count: 1 };
      },
      create: async ({ data }) => {
        const duplicada = data.reservaId && [...filas.values()].some((x) => x.reservaId === data.reservaId);
        if (duplicada) throw Object.assign(new Error("unique reservaId"), { code: "P2002", meta: { target: ["reservaId"] } });
        filas.set(data.idSolicitud, { ...data });
        return { ...data };
      },
    },
    evento: { create: async ({ data }) => { eventos.push(data); return data; } },
  };
  return {
    filas,
    procesados,
    original: () => filas.get(solicitudId),
    eventos,
    eventoM6Procesado: { findUnique: async ({ where }) => procesados.get(where.eventoId) || null },
    $transaction: async (fn) => fn(tx),
  };
}

describe("consumo de cancelaciones de M6 (contrato v1.5.3)", () => {
  test("cancelación del conductor con requiresRedispatch: cierra la original y crea una solicitud NUEVA", async () => {
    const prisma = crearPrismaFalso();
    const redespachos = [];
    const creadas = [];

    const resultado = await procesarCancelacionM6(eventoM6(), {
      prisma,
      alRedespachar: async (s) => redespachos.push(s),
      alCrearSolicitud: async (s) => creadas.push(s),
    });

    assert.equal(resultado.resultado, "redespacho");
    assert.equal(prisma.original().estado, "cancelada");
    assert.equal(prisma.original().viajeId, tripId);
    assert.equal(prisma.filas.size, 2);
    const nueva = [...prisma.filas.values()].find((f) => f.idSolicitud !== solicitudId);
    assert.notEqual(nueva.idSolicitud, solicitudId);
    assert.equal(nueva.requestIdM6, nueva.idSolicitud); // el nuevo solicitud_id es el requestId del viaje nuevo
    assert.equal(nueva.estado, "pendiente");
    assert.equal(nueva.intentoDespacho, 1);
    assert.equal(nueva.viajeId, null);
    assert.equal(nueva.conductorId, undefined);
    assert.equal(nueva.idCliente, clientId);
    assert.equal(nueva.tipoVehiculo, "AUTO");
    assert.equal(nueva.costo, 1500);
    assert.equal(redespachos.length, 1);
    assert.equal(redespachos[0].solicitudId, nueva.idSolicitud);
    assert.equal(redespachos[0].ronda, 1);
    assert.deepEqual(creadas.map((s) => s.solicitudId), [nueva.idSolicitud]);
  });

  test("queda VIAJE_CANCELADO en el historial de la original y SOLICITUD_CREADA en la nueva", async () => {
    const prisma = crearPrismaFalso();
    await procesarCancelacionM6(eventoM6(), { prisma, alRedespachar: async () => {} });
    const cancelacion = prisma.eventos.find((e) => e.tipo === "CANCELACION");
    assert.equal(cancelacion.solicitudId, solicitudId);
    assert.match(cancelacion.detalle, /^Viaje cancelado \(VEHICLE_PROBLEM\)/);
    assert.ok(prisma.eventos.some((e) => e.tipo === "SOLICITUD_CREADA" && e.solicitudId !== solicitudId));
  });

  test("P0-06: una solicitud con reserva libera la vieja y transfiere la reserva a la nueva (reservaId es único)", async () => {
    const prisma = crearPrismaFalso({ reservaId: "reserva-1" });
    const evento = eventoM6();
    const resultado = await procesarCancelacionM6(evento, { prisma, alRedespachar: async () => {} });
    assert.equal(resultado.resultado, "redespacho");
    assert.equal(prisma.original().reservaId, null);
    const nueva = [...prisma.filas.values()].find((f) => f.idSolicitud !== solicitudId);
    assert.equal(nueva.reservaId, "reserva-1");
    // El evento NO se revierte: queda registrado como procesado (no entra en retry).
    assert.ok(prisma.procesados.has(evento.eventId));
  });

  test("requiresRedispatch false: cierra la solicitud y no inicia otra búsqueda", async () => {
    const prisma = crearPrismaFalso();
    let redespachos = 0;
    const resultado = await procesarCancelacionM6(eventoM6({ requiresRedispatch: false }), {
      prisma, alRedespachar: async () => { redespachos += 1; },
    });
    assert.equal(resultado.resultado, "cancelada");
    assert.equal(prisma.original().estado, "cancelada");
    assert.equal(prisma.filas.size, 1);
    assert.equal(redespachos, 0);
  });

  test("cancelación del cliente o CLIENT_NO_SHOW no redespacha aunque venga requiresRedispatch true", async () => {
    for (const parcial of [{ cancelledBy: "CLIENT" }, { reason: "CLIENT_NO_SHOW" }]) {
      const prisma = crearPrismaFalso();
      let redespachos = 0;
      const resultado = await procesarCancelacionM6(eventoM6(parcial), { prisma, alRedespachar: async () => { redespachos += 1; } });
      assert.equal(resultado.resultado, "cancelada");
      assert.equal(prisma.filas.size, 1);
      assert.equal(redespachos, 0);
    }
  });

  test("un evento repetido (mismo eventId) no vuelve a redespachar", async () => {
    const prisma = crearPrismaFalso();
    let redespachos = 0;
    const options = { prisma, alRedespachar: async () => { redespachos += 1; } };
    const evento = eventoM6();
    await procesarCancelacionM6(evento, options);
    assert.equal((await procesarCancelacionM6(evento, options)).resultado, "duplicado");
    assert.equal(redespachos, 1);
    assert.equal(prisma.filas.size, 2);
  });

  test("un evento de una solicitud que ya no está asignada se ignora", async () => {
    const prisma = crearPrismaFalso();
    prisma.original().estado = "cancelada";
    const resultado = await procesarCancelacionM6(eventoM6(), { prisma, alRedespachar: async () => {} });
    assert.equal(resultado.resultado, "evento_obsoleto");
  });

  test("validación del sobre: tripId en la raíz, sin correlationId; se rechaza lo que no cumple", () => {
    const evento = eventoM6();
    assert.equal(validarEventoCancelado(evento).tripId, tripId);
    // compatibilidad: tripId dentro del payload
    const { tripId: _omitido, ...sinRaiz } = evento;
    assert.equal(validarEventoCancelado({ ...sinRaiz, payload: { ...evento.payload, tripId } }).tripId, tripId);
    assert.throws(() => validarEventoCancelado({ ...evento, payload: {} }), { noReintentar: true });
    assert.throws(() => validarEventoCancelado(sinRaiz), { noReintentar: true });
    assert.throws(() => validarEventoCancelado({ ...evento, payload: { ...evento.payload, cancelledBy: "ADMIN" } }), { noReintentar: true });
    assert.throws(() => validarEventoCancelado({ ...evento, eventType: "TripCompleted" }), { noReintentar: true });
    assert.throws(() => validarEventoCancelado({ ...evento, eventVersion: undefined }), { noReintentar: true });
    assert.throws(() => validarEventoCancelado({ ...evento, eventVersion: 0 }), { noReintentar: true });
    assert.throws(() => validarEventoCancelado({ ...evento, payload: { ...evento.payload, previousState: undefined } }), { noReintentar: true });
    assert.throws(() => validarEventoCancelado({ ...evento, payload: { ...evento.payload, previousState: "UNKNOWN" } }), { noReintentar: true });
  });
});
