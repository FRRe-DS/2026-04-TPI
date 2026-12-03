// Historial de la solicitud: tipos que el contrato v1.5.3 (EventoAuditoria) define y el enum de la base
// (TipoEvento) no tiene: ERROR_INTEGRACION, VIAJE_CANCELADO, CONDUCTOR_ASIGNADO y VIAJE_CREADO. Para no
// tocar el esquema de la base se guardan con un tipo interno y un prefijo fijo en `detalle`;
// tipoEventoContrato (usado por mapEventoContrato y rutasConsulta) los traduce.
"use strict";

const PREFIJO_ERROR_INTEGRACION = "Error de integración";
const PREFIJO_VIAJE_CANCELADO = "Viaje cancelado";
const PREFIJO_CONDUCTOR_ASIGNADO = "Conductor asignado";
const PREFIJO_VIAJE_CREADO = "Viaje creado";
const MARCA_NO_REINTENTABLE = "(no reintentable)";

const esErrorIntegracion = (detalle) => typeof detalle === "string" && detalle.startsWith(PREFIJO_ERROR_INTEGRACION);
const esViajeCancelado = (detalle) => typeof detalle === "string" && detalle.startsWith(PREFIJO_VIAJE_CANCELADO);
const esConductorAsignado = (detalle) => typeof detalle === "string" && detalle.startsWith(PREFIJO_CONDUCTOR_ASIGNADO);
const esViajeCreado = (detalle) => typeof detalle === "string" && detalle.startsWith(PREFIJO_VIAJE_CREADO);

const detalleConductorAsignado = (conductorId) => `${PREFIJO_CONDUCTOR_ASIGNADO}: ${String(conductorId)}`;
const detalleViajeCreado = (viajeId) => `${PREFIJO_VIAJE_CREADO}: ${String(viajeId)}`;

// destino: "m3" | "m4" | "m6" | "m8". Sin datos personales ni coordenadas: solo el mensaje del error.
function detalleErrorIntegracion({ destino, mensaje, noReintentar = false }) {
  const marca = noReintentar ? ` ${MARCA_NO_REINTENTABLE}` : "";
  return `${PREFIJO_ERROR_INTEGRACION} ${String(destino).toUpperCase()}${marca}: ${String(mensaje ?? "sin detalle").slice(0, 300)}`;
}

// `db` es prisma o una transacción. El tipo interno OFERTA es el mismo que ya usa el envío de ofertas a M3.
async function registrarErrorIntegracion(db, { solicitudId, destino, mensaje, noReintentar = false, ocurridoEn = new Date() }) {
  await db.evento.create({
    data: {
      solicitudId,
      tipo: "OFERTA",
      ocurridoEn,
      detalle: detalleErrorIntegracion({ destino, mensaje, noReintentar }),
    },
  });
}

function esErrorNoReintentable(detalle) {
  return esErrorIntegracion(detalle) && typeof detalle === "string" && detalle.includes(MARCA_NO_REINTENTABLE);
}

// Traduce un evento guardado al `tipo` de EventoAuditoria del contrato. El historial devuelve los tipos
// que M5 genera: SOLICITUD_CREADA, BUSQUEDA_INICIADA/AGOTADA, OFERTA_*, CONDUCTOR_ASIGNADO,
// SOLICITUD_CANCELADA, VIAJE_CREADO, VIAJE_CANCELADO y ERROR_INTEGRACION.
function tipoEventoContrato(evento) {
  const detalle = evento?.detalle;
  if (esErrorIntegracion(detalle)) return "ERROR_INTEGRACION";
  if (esViajeCancelado(detalle)) return "VIAJE_CANCELADO";
  if (esConductorAsignado(detalle)) return "CONDUCTOR_ASIGNADO";
  if (esViajeCreado(detalle)) return "VIAJE_CREADO";
  switch (evento?.tipo) {
    case "SOLICITUD_CREADA": return "SOLICITUD_CREADA";
    case "BUSQUEDA":
      return typeof detalle === "string" && detalle.startsWith("Búsqueda agotada") ? "BUSQUEDA_AGOTADA" : "BUSQUEDA_INICIADA";
    case "OFERTA":
      // Precedente: el envío fallido de un lote a M3 se guardó como OFERTA con este prefijo.
      return typeof detalle === "string" && detalle.startsWith("No se pudo") ? "ERROR_INTEGRACION" : "OFERTA_EMITIDA";
    case "RECHAZO": return "OFERTA_RECHAZADA";
    case "VENCIMIENTO": return "OFERTA_VENCIDA";
    case "ACEPTACION": return "OFERTA_ACEPTADA";
    case "CANCELACION": return evento.ofertaId ? "OFERTA_CANCELADA" : "SOLICITUD_CANCELADA";
    default: return "ERROR_INTEGRACION";
  }
}

module.exports = {
  esErrorNoReintentable,
  tipoEventoContrato,
  PREFIJO_ERROR_INTEGRACION,
  PREFIJO_VIAJE_CANCELADO,
  MARCA_NO_REINTENTABLE,
  esErrorIntegracion,
  esViajeCancelado,
  esConductorAsignado,
  esViajeCreado,
  detalleErrorIntegracion,
  detalleConductorAsignado,
  detalleViajeCreado,
  registrarErrorIntegracion,
};
