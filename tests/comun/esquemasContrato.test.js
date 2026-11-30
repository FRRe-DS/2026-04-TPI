const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const {
  esquemaTrayectoEstimacion,
  esquemaSolicitudInmediataCreate,
  esquemaSolicitudDesdeReservaCreate,
  esquemaCancelacionRequest,
} = require("../../src/comun/esquemasContrato");

const trayecto = {
  origen_latitud: -27.451,
  origen_longitud: -58.986,
  destino_latitud: -27.465,
  destino_longitud: -58.975,
  tipo_vehiculo: "AUTO",
};
const id = "11111111-1111-4111-8111-111111111111";

describe("Esquemas estrictos del contrato v1.5.3", () => {
  test("los bodies públicos rechazan propiedades adicionales", () => {
    assert.equal(esquemaTrayectoEstimacion.safeParse({ ...trayecto, origen: {} }).success, false);
    assert.equal(esquemaSolicitudInmediataCreate.safeParse({ ...trayecto, idCliente: id }).success, false);
    assert.equal(
      esquemaSolicitudDesdeReservaCreate.safeParse({
        reserva_id: id, cliente_id: id, ...trayecto, clienteId: id,
      }).success,
      false
    );
    assert.equal(esquemaCancelacionRequest.safeParse({ motivo: "ya no", otro: 1 }).success, false);
  });

  test("TrayectoEstimacion valida coordenadas y tipo de vehículo", () => {
    assert.equal(esquemaTrayectoEstimacion.safeParse(trayecto).success, true);
    assert.equal(esquemaTrayectoEstimacion.safeParse({ ...trayecto, origen_latitud: 91 }).success, false);
    assert.equal(esquemaTrayectoEstimacion.safeParse({ ...trayecto, destino_longitud: -181 }).success, false);
    assert.equal(esquemaTrayectoEstimacion.safeParse({ ...trayecto, tipo_vehiculo: "CAMION" }).success, false);
  });

  test("SolicitudInmediataCreate admite cliente_id opcional y lo exige UUID", () => {
    assert.equal(esquemaSolicitudInmediataCreate.safeParse(trayecto).success, true);
    assert.equal(esquemaSolicitudInmediataCreate.safeParse({ ...trayecto, cliente_id: id }).success, true);
    assert.equal(esquemaSolicitudInmediataCreate.safeParse({ ...trayecto, cliente_id: "cli-1" }).success, false);
  });

  test("SolicitudDesdeReservaCreate exige ids y valida la tarifa opcional", () => {
    const base = { reserva_id: id, cliente_id: id, ...trayecto };
    assert.equal(esquemaSolicitudDesdeReservaCreate.safeParse(base).success, true);
    assert.equal(
      esquemaSolicitudDesdeReservaCreate.safeParse({
        ...base, tarifa_estimada: { moneda: "ARS", total_estimado: 5700 },
      }).success,
      true
    );
    assert.equal(esquemaSolicitudDesdeReservaCreate.safeParse({ ...base, reserva_id: "r1" }).success, false);
    assert.equal(
      esquemaSolicitudDesdeReservaCreate.safeParse({
        ...base, tarifa_estimada: { moneda: "ars", total_estimado: 5700 },
      }).success,
      false
    );
  });

  test("CancelacionRequest admite solo motivo opcional con tope de longitud", () => {
    assert.equal(esquemaCancelacionRequest.safeParse({}).success, true);
    assert.equal(esquemaCancelacionRequest.safeParse({ motivo: "x".repeat(500) }).success, true);
    assert.equal(esquemaCancelacionRequest.safeParse({ motivo: "x".repeat(501) }).success, false);
  });
});
