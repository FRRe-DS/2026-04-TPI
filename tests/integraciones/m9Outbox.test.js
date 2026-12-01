const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const { crearOutboxM9, claveIdempotenciaM9 } = require("../../src/integraciones/m9Outbox");

function crearPrismaFalso() {
  const filas = new Map();
  const eventosHistorial = [];
  return {
    filas,
    eventosHistorial,
    evento: { create: async ({ data }) => { eventosHistorial.push(data); return data; } },
    notificacionM9: {
      upsert: async ({ where, create }) => {
        const k = where.reservaId_solicitudId_resultado;
        const key = `${k.reservaId}:${k.solicitudId}:${k.resultado}`;
        if (!filas.has(key)) {
          filas.set(key, {
            ...create,
            estado: "PENDIENTE",
            intentos: 0,
            proximoIntento: new Date(0),
            creadoEn: new Date(0),
          });
        }
      },
      findMany: async ({ where }) => [...filas.values()]
        .filter((f) => f.estado === where.estado && f.proximoIntento <= where.proximoIntento.lte)
        .sort((a, b) => a.creadoEn - b.creadoEn)
        .slice(0, 25),
      updateMany: async ({ where, data }) => {
        const fila = [...filas.values()].find((f) => f.eventoId === where.eventoId && f.estado === where.estado);
        if (!fila) return { count: 0 };
        Object.assign(fila, data);
        return { count: 1 };
      },
    },
  };
}

describe("outbox de resultado de reserva a M9 (R-01)", () => {
  test("encola de forma idempotente por (reservaId, solicitudId, resultado) y envía con claveIdempotencia estable", async () => {
    const prisma = crearPrismaFalso();
    const envios = [];
    const outbox = crearOutboxM9({
      prisma,
      clienteM9: { post: async (ruta, cuerpo, opts) => envios.push({ ruta, cuerpo, opts }) },
      obtenerToken: async () => "tok-srv",
      reloj: () => new Date("2026-12-01T10:00:00.000Z"),
    });

    await outbox.encolarResultado({ solicitudId: "sol-1", reservaId: "res-1", resultado: "CONFIRMADA", fecha: new Date("2026-12-01T10:00:00.000Z") });
    await outbox.encolarResultado({ solicitudId: "sol-1", reservaId: "res-1", resultado: "CONFIRMADA", fecha: new Date("2026-12-01T10:00:00.000Z") });

    assert.equal(prisma.filas.size, 1);
    const resumen = await outbox.ciclo();
    assert.deepEqual(resumen, { enviadas: 1, reintentadas: 0, fallidas: 0 });
    assert.equal(envios.length, 1);
    assert.equal(envios[0].ruta, "/reservas/res-1/despacho");
    assert.deepEqual(envios[0].cuerpo, {
      solicitud_id: "sol-1",
      resultado: "CONFIRMADA",
      fecha: "2026-12-01T10:00:00.000Z",
    });
    assert.equal(envios[0].opts.token, "tok-srv");
    assert.equal(envios[0].opts.claveIdempotencia, claveIdempotenciaM9("res-1", "sol-1", "CONFIRMADA"));

    const [fila] = [...prisma.filas.values()];
    assert.equal(fila.estado, "ENVIADA");
  });

  test("reintenta ante fallo transitorio 503 y marca FALLIDA + ERROR_INTEGRACION ante 4xx terminal", async () => {
    const prisma = crearPrismaFalso();
    let ahora = new Date("2026-12-01T10:00:00.000Z");
    let modo = "503";
    const outbox = crearOutboxM9({
      prisma,
      clienteM9: {
        post: async () => {
          if (modo === "503") throw Object.assign(new Error("M9 caído"), { estado: 503 });
          if (modo === "400") throw Object.assign(new Error("Bad Request"), { estado: 400 });
        },
      },
      obtenerToken: async () => "tok-srv",
      reloj: () => ahora,
    });

    await outbox.encolarResultado({ solicitudId: "sol-2", reservaId: "res-2", resultado: "VENCIDA", fecha: ahora });
    const r1 = await outbox.ciclo();
    assert.deepEqual(r1, { enviadas: 0, reintentadas: 1, fallidas: 0 });

    const [fila] = [...prisma.filas.values()];
    assert.equal(fila.estado, "PENDIENTE");
    assert.equal(fila.intentos, 1);

    // Antes de proximoIntento no reintenta
    const rEspera = await outbox.ciclo();
    assert.deepEqual(rEspera, { enviadas: 0, reintentadas: 0, fallidas: 0 });

    // Avanzamos el reloj y simulamos error terminal 400
    ahora = new Date(fila.proximoIntento.getTime() + 100);
    modo = "400";
    const r2 = await outbox.ciclo();
    assert.deepEqual(r2, { enviadas: 0, reintentadas: 0, fallidas: 1 });
    assert.equal(fila.estado, "FALLIDA");
    assert.equal(prisma.eventosHistorial.length, 1);
    assert.match(prisma.eventosHistorial[0].detalle, /no reintentable/i);
  });
});
