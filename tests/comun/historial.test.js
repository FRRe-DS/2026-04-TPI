const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const {
  registrarErrorIntegracion, tipoEventoContrato, esErrorNoReintentable, esErrorIntegracion,
  detalleConductorAsignado, detalleViajeCreado,
} = require("../../src/comun/historial");

describe("historial: ERROR_INTEGRACION y VIAJE_CANCELADO sin tocar el enum de la base", () => {
  test("registrarErrorIntegracion guarda un evento OFERTA con detalle prefijado y marca los no reintentables", async () => {
    const guardados = [];
    const db = { evento: { create: async ({ data }) => { guardados.push(data); } } };
    await registrarErrorIntegracion(db, { solicitudId: "s1", destino: "m6", mensaje: "Respuesta 409", noReintentar: true });
    await registrarErrorIntegracion(db, { solicitudId: "s1", destino: "m3", mensaje: "M3 caído" });
    assert.equal(guardados[0].tipo, "OFERTA");
    assert.equal(tipoEventoContrato(guardados[0]), "ERROR_INTEGRACION");
    assert.equal(esErrorNoReintentable(guardados[0].detalle), true);
    assert.equal(esErrorIntegracion(guardados[1].detalle), true);
    assert.equal(esErrorNoReintentable(guardados[1].detalle), false);
  });

  test("tipoEventoContrato traduce cada tipo guardado al tipo del contrato", () => {
    const t = (tipo, detalle, extra = {}) => tipoEventoContrato({ tipo, detalle, ...extra });
    assert.equal(t("SOLICITUD_CREADA"), "SOLICITUD_CREADA");
    assert.equal(t("BUSQUEDA", "Búsqueda iniciada"), "BUSQUEDA_INICIADA");
    assert.equal(t("BUSQUEDA", "Búsqueda agotada: sin candidatos"), "BUSQUEDA_AGOTADA");
    assert.equal(t("OFERTA", "Oferta enviada"), "OFERTA_EMITIDA");
    assert.equal(t("OFERTA", "No se pudo enviar el lote a M3"), "ERROR_INTEGRACION");
    assert.equal(t("RECHAZO"), "OFERTA_RECHAZADA");
    assert.equal(t("VENCIMIENTO"), "OFERTA_VENCIDA");
    assert.equal(t("ACEPTACION"), "OFERTA_ACEPTADA");
    assert.equal(t("CANCELACION", "Cancelada por el cliente"), "SOLICITUD_CANCELADA");
    assert.equal(t("CANCELACION", "x", { ofertaId: "o1" }), "OFERTA_CANCELADA");
    assert.equal(t("CANCELACION", "Viaje cancelado (VEHICLE_PROBLEM) por el conductor"), "VIAJE_CANCELADO");
    assert.equal(t("OFERTA", detalleConductorAsignado("cond-1")), "CONDUCTOR_ASIGNADO");
    assert.equal(t("OFERTA", detalleViajeCreado("trip-1")), "VIAJE_CREADO");
  });
});
