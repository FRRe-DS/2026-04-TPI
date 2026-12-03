// Prueba de integración REAL de P0-06 contra MySQL.
//
// El resto de los tests de cancelaciones usan `crearPrismaFalso()`, que no aplica
// el índice `@unique` de `Solicitud.reservaId`. Acá se usa Prisma contra una base
// MySQL con el esquema de `bd/prisma/schema.prisma` ya aplicado.
//
// Se ejecuta solo si se define M5_TEST_MYSQL_URL, por ejemplo:
//   set M5_TEST_MYSQL_URL=mysql://root:password@localhost:3306/despacho_test
//   npm test
//
// El test crea sus propias filas con IDs aleatorios y las borra al final.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { PrismaClient } = require("@prisma/client");
const { PrismaMariaDb } = require("@prisma/adapter-mariadb");
const { procesarCancelacionM6 } = require("../../src/integraciones/m6Cancelaciones");

const MYSQL_URL = process.env.M5_TEST_MYSQL_URL;

function crearPrisma() {
  const url = new URL(MYSQL_URL);
  const adapter = new PrismaMariaDb({
    host: url.hostname,
    port: Number(url.port) || 3306,
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database: decodeURIComponent(url.pathname.replace(/^\//, "")),
    connectionLimit: 2,
  });
  return new PrismaClient({ adapter });
}

function eventoCancelado({ eventId, solicitudId, tripId, clientId, driverId }) {
  return {
    eventId,
    eventType: "TripCancelled",
    eventVersion: 1,
    occurredAt: new Date().toISOString(),
    tripId,
    payload: {
      requestId: solicitudId,
      clientId,
      driverId,
      cancelledBy: "DRIVER",
      reason: "VEHICLE_PROBLEM",
      previousState: "PENDING_ARRIVAL",
      requiresRedispatch: true,
    },
  };
}

test(
  "P0-06: redespacho de una solicitud con reserva no viola @unique en MySQL real",
  { skip: MYSQL_URL ? false : "definir M5_TEST_MYSQL_URL para ejecutar contra MySQL real" },
  async () => {
    const prisma = crearPrisma();
    const solicitudId = crypto.randomUUID();
    const tripId = crypto.randomUUID();
    const clientId = crypto.randomUUID();
    const driverId = crypto.randomUUID();
    const eventId = crypto.randomUUID();
    const reservaId = `reserva-${crypto.randomUUID()}`;

    try {
      await prisma.solicitud.create({
        data: {
          idSolicitud: solicitudId,
          idCliente: clientId,
          emailCliente: "p0-06@ejemplo.com",
          origenLat: -27,
          origenLng: -58,
          destinoLat: -28,
          destinoLng: -59,
          tipoVehiculo: "AUTO",
          costo: 1500,
          moneda: "ARS",
          tipoActivacion: "Inmediata",
          reservaId,
          conductorId: driverId,
          requestIdM6: solicitudId,
          intentoDespacho: 1,
          viajeId: tripId,
          estado: "asignada",
        },
      });

      const evento = eventoCancelado({ eventId, solicitudId, tripId, clientId, driverId });
      const resultado = await procesarCancelacionM6(evento, {
        prisma,
        alRedespachar: async () => {},
      });

      assert.equal(resultado.resultado, "redespacho");

      const original = await prisma.solicitud.findUnique({ where: { idSolicitud: solicitudId } });
      assert.equal(original.estado, "cancelada");
      assert.equal(original.viajeId, tripId);
      assert.equal(original.reservaId, null, "la fila vieja debe liberar la reserva");

      const nuevas = await prisma.solicitud.findMany({
        where: { idCliente: clientId, idSolicitud: { not: solicitudId } },
      });
      assert.equal(nuevas.length, 1, "debe crearse exactamente una solicitud nueva");
      assert.equal(nuevas[0].reservaId, reservaId, "la reserva se transfiere a la nueva solicitud");
      assert.equal(nuevas[0].estado, "pendiente");

      const procesado = await prisma.eventoM6Procesado.findUnique({ where: { eventoId: eventId } });
      assert.ok(procesado, "el evento debe quedar marcado como procesado (sin rollback)");

      // Mismo evento otra vez: deduplicado, no un segundo redespacho.
      const repetido = await procesarCancelacionM6(evento, { prisma, alRedespachar: async () => {} });
      assert.equal(repetido.resultado, "duplicado");
    } finally {
      const nuevas = await prisma.solicitud.findMany({
        where: { idCliente: clientId },
        select: { idSolicitud: true },
      });
      const ids = [solicitudId, ...nuevas.map((f) => f.idSolicitud)];
      await prisma.evento.deleteMany({ where: { solicitudId: { in: ids } } });
      await prisma.solicitud.deleteMany({ where: { idSolicitud: { in: ids } } });
      await prisma.eventoM6Procesado.deleteMany({ where: { eventoId: eventId } });
      await prisma.$disconnect();
    }
  },
);
