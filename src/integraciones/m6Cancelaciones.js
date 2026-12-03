const crypto = require("node:crypto");
const { PREFIJO_VIAJE_CANCELADO } = require("../comun/historial");

function jsonCanonico(valor) {
  if (Array.isArray(valor)) return valor.map(jsonCanonico);
  if (valor && typeof valor === "object") {
    return Object.fromEntries(Object.keys(valor).sort().map((clave) => [clave, jsonCanonico(valor[clave])]));
  }
  return valor;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CANCELADO_POR = new Set(["CLIENT", "DRIVER"]);
const ESTADOS_VIAJE_M6 = new Set(["PENDING_ARRIVAL", "DRIVER_ARRIVED", "IN_PROGRESS", "COMPLETED", "CANCELLED"]);

// Valida el evento según TripCancelledEvent del contrato v1.5.3: sobre (eventId, eventType, eventVersion,
// occurredAt, tripId) + payload (requestId, clientId, driverId, cancelledBy, reason, previousState,
// requiresRedispatch). Por compatibilidad con los primeros mensajes de M6 se acepta `payload.tripId`
// cuando falta el `tripId` de la raíz, y no se exige `correlationId`.
function validarEventoCancelado(evento) {
  const p = evento?.payload;
  const tripId = evento?.tripId ?? p?.tripId;
  const invalido =
    evento?.eventType !== "TripCancelled" ||
    typeof evento.eventId !== "string" || !UUID.test(evento.eventId) ||
    !Number.isFinite(Date.parse(evento.occurredAt)) ||
    !Number.isInteger(evento.eventVersion) || evento.eventVersion < 1 ||
    typeof tripId !== "string" || !UUID.test(tripId) ||
    typeof p?.requestId !== "string" || !UUID.test(p.requestId) ||
    typeof p?.clientId !== "string" || !UUID.test(p.clientId) ||
    typeof p?.driverId !== "string" || !UUID.test(p.driverId) ||
    !CANCELADO_POR.has(p?.cancelledBy) ||
    typeof p?.reason !== "string" ||
    !ESTADOS_VIAJE_M6.has(p?.previousState) ||
    typeof p?.requiresRedispatch !== "boolean";
  if (invalido) {
    throw Object.assign(new Error("Evento TripCancelled de M6 inválido"), { noReintentar: true });
  }
  return { ...p, tripId };
}

// Contrato: con requiresRedispatch true y cancelación del conductor se crea una solicitud nueva; con
// requiresRedispatch false o CLIENT_NO_SHOW no se inicia otra búsqueda.
function correspondeRedespacho(p) {
  return p.requiresRedispatch === true && p.cancelledBy === "DRIVER" && p.reason !== "CLIENT_NO_SHOW";
}

async function procesarCancelacionM6(evento, { prisma, alRedespachar, alCrearSolicitud, alCrearSolicitudTx, logger }) {
  if (!prisma?.$transaction || typeof alRedespachar !== "function") {
    throw new Error("Faltan dependencias para procesar cancelaciones de M6");
  }
  const payload = validarEventoCancelado(evento);
  const payloadHash = crypto.createHash("sha256")
    .update(JSON.stringify(jsonCanonico(evento)))
    .digest("hex");

  let resultado;
  try {
    resultado = await prisma.$transaction(async (tx) => {
      // Deduplicación por eventId: si ya existe, la transacción falla con P2002 y no se repiten efectos.
      await tx.eventoM6Procesado.create({
        data: { eventoId: evento.eventId, requestId: payload.requestId, payloadHash },
      });

      // M5 manda su solicitud_id como requestId; se acepta también requestIdM6 por compatibilidad.
      let solicitud = await tx.solicitud.findUnique({ where: { idSolicitud: payload.requestId } });
      if (!solicitud) solicitud = await tx.solicitud.findUnique({ where: { requestIdM6: payload.requestId } });
      if (!solicitud ||
          String(solicitud.estado).toLowerCase() !== "asignada" ||
          solicitud.idCliente !== payload.clientId ||
          solicitud.conductorId !== payload.driverId ||
          (solicitud.viajeId && solicitud.viajeId !== payload.tripId)) {
        return { resultado: "evento_obsoleto" };
      }

      const redespachar = correspondeRedespacho(payload);
      // La fila vieja libera la reserva para poder transferirla a la nueva sin violar @unique.
      const reservaIdOriginal = solicitud.reservaId ?? null;
      const cambio = await tx.solicitud.updateMany({
        where: { idSolicitud: solicitud.idSolicitud, estado: "asignada" },
        data: { estado: "cancelada", viajeId: payload.tripId, ...(redespachar ? { reservaId: null } : {}) },
      });
      if (cambio.count !== 1) return { resultado: "evento_obsoleto" };
      // `solicitud` es una copia de la fila y no refleja el updateMany. Se invalida el valor
      // local para que ninguna rama posterior propague un reservaId que la fila ya no tiene.
      if (redespachar) solicitud.reservaId = null;

      await tx.evento.create({
        data: {
          solicitudId: solicitud.idSolicitud,
          tipo: "CANCELACION",
          conductorId: payload.driverId,
          ocurridoEn: new Date(evento.occurredAt),
          detalle: `${PREFIJO_VIAJE_CANCELADO} (${payload.reason}) por ${payload.cancelledBy === "DRIVER" ? "el conductor" : "el cliente"}; redespacho=${correspondeRedespacho(payload)}`,
        },
      });

      if (!redespachar) return { resultado: "cancelada", solicitudId: solicitud.idSolicitud };

      // Nueva solicitud con nuevo solicitud_id (que también es el requestId del viaje nuevo en M6).
      const nuevoId = crypto.randomUUID();
      const nueva = await tx.solicitud.create({
        data: {
          idSolicitud: nuevoId,
          idCliente: solicitud.idCliente,
          emailCliente: solicitud.emailCliente,
          origenLat: solicitud.origenLat, origenLng: solicitud.origenLng,
          destinoLat: solicitud.destinoLat, destinoLng: solicitud.destinoLng,
          tipoVehiculo: solicitud.tipoVehiculo,
          vehiculo_id: null,
          costo: solicitud.costo,
          moneda: solicitud.moneda,
          tipoActivacion: solicitud.tipoActivacion,
          // La reserva viaja con la solicitud de redespacho; la fila vieja ya la liberó arriba.
          reservaId: reservaIdOriginal,
          requestIdM6: nuevoId,
          intentoDespacho: 1,
          viajeId: null,
          estado: "pendiente",
        },
      });
      await tx.evento.create({
        data: {
          solicitudId: nueva.idSolicitud,
          tipo: "SOLICITUD_CREADA",
          ocurridoEn: new Date(),
          detalle: `Solicitud creada por redespacho de ${solicitud.idSolicitud} (viaje cancelado por el conductor)`,
        },
      });
      await alCrearSolicitudTx?.(nueva, tx);
      return {
        resultado: "redespacho",
        solicitudId: solicitud.idSolicitud,
        solicitud: {
          solicitudId: nueva.idSolicitud,
          origen: { latitud: nueva.origenLat, longitud: nueva.origenLng },
          destino: { latitud: nueva.destinoLat, longitud: nueva.destinoLng },
          tipoVehiculo: nueva.tipoVehiculo,
          ronda: 1,
        },
      };
    });
  } catch (error) {
    if (error?.code !== "P2002") throw error;
    const existente = await prisma.eventoM6Procesado.findUnique({
      where: { eventoId: evento.eventId },
      select: { payloadHash: true },
    });
    if (!existente) throw error;
    if (existente.payloadHash !== payloadHash) {
      throw Object.assign(new Error(`M6 reutilizó eventId ${evento.eventId} con otro contenido`), { noReintentar: true });
    }
    return { resultado: "duplicado" };
  }

  if (resultado.resultado === "redespacho") {
    try {
      await alCrearSolicitud?.(resultado.solicitud);
    } catch (error) {
      logger?.error({ err: error, solicitudId: resultado.solicitud.solicitudId }, "falló el aviso de solicitud creada por redespacho");
    }
    try {
      await alRedespachar(resultado.solicitud);
    } catch (error) {
      logger?.error({ err: error, solicitudId: resultado.solicitud.solicitudId }, "no se pudo iniciar el redespacho; se recuperará desde la base");
    }
  }
  return resultado;
}

module.exports = { procesarCancelacionM6, validarEventoCancelado };
