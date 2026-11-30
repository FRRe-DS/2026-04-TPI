// Esquemas estrictos (additionalProperties: false) de los cuerpos publicados en
// docs/openapi-m5-actualizado-v1.5.3.yml. Se aplican a los llamadores con JWT externo;
// el BFF del frontend conserva sus alias camelCase mediante el token interno.
const { z } = require("zod");

const identificador = z.string().uuid("debe ser un UUID válido");
const latitud = z.number().min(-90, "debe estar entre -90 y 90").max(90, "debe estar entre -90 y 90");
const longitud = z.number().min(-180, "debe estar entre -180 y 180").max(180, "debe estar entre -180 y 180");
const tipoVehiculo = z.enum(["AUTO", "MOTO"]);
const moneda = z.string().regex(/^[A-Z]{3}$/, "debe ser un código ISO 4217 de 3 letras");

const esquemaTrayectoEstimacion = z
  .object({
    origen_latitud: latitud,
    origen_longitud: longitud,
    destino_latitud: latitud,
    destino_longitud: longitud,
    tipo_vehiculo: tipoVehiculo,
  })
  .strict();

const esquemaSolicitudInmediataCreate = esquemaTrayectoEstimacion.extend({
  // Compatibilidad prevista por el propio contrato: si viene, debe coincidir con el sub del JWT.
  cliente_id: identificador.optional(),
});

const esquemaTarifaEstimada = z
  .object({ moneda, total_estimado: z.number().min(0) })
  .strict();

const esquemaSolicitudDesdeReservaCreate = z
  .object({
    reserva_id: identificador,
    cliente_id: identificador,
    origen_latitud: latitud,
    origen_longitud: longitud,
    destino_latitud: latitud,
    destino_longitud: longitud,
    tipo_vehiculo: tipoVehiculo,
    tarifa_estimada: esquemaTarifaEstimada.optional(),
  })
  .strict();

const esquemaCancelacionRequest = z
  .object({ motivo: z.string().max(500, "motivo debe tener hasta 500 caracteres").optional() })
  .strict();

module.exports = {
  esquemaTrayectoEstimacion,
  esquemaSolicitudInmediataCreate,
  esquemaSolicitudDesdeReservaCreate,
  esquemaCancelacionRequest,
};
