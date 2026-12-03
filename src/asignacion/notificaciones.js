// Avisos a otros módulos: ofertas a M3, y tras una asignación, rechazo, vencimiento o cancelación (M6 y M4).
// Usa clientes con timeout y reintentos limitados (RNF-13) e idempotencia (RNF-09):
// repetir un aviso no puede duplicar efectos en el otro módulo.
//
// Hacia M3, M4 y M6 los cuerpos siguen el contrato v1.5.3 (docs/openapi-m5-actualizado-v1.5.3.yml,
// x-integraciones); el resto del código trabaja en camelCase y la traducción se hace SOLO acá.
//   Reservar conductor  POST /reserva  { conductor_id }
//                       Bloqueo temporal en M4, de a UN conductor por llamada y ANTES de mandarle la
//                       oferta por M3. Si otra solicitud lo reservó un instante antes, M4 responde 409
//                       y se pasa al siguiente de la lista.
//   Liberar conductor   { conductor_id, solicitud_id }
//                       Es el mismo aviso para todos, sin importar la razón, de a un conductor por
//                       llamada: sin motivo ni oferta_id. Es idempotente (misma clave de idempotencia).
//                       La ruta de la liberación está "a acordar con M4" en el contrato: es configurable
//                       (M4_RUTA_LIBERAR) y el valor por defecto es provisorio.
// A M4 no se le avisa la aceptación del conductor (eso es solo con M3), pero al cerrar la solicitud se
// libera la reserva temporal de todos, también la del ganador: pasar al conductor de libre a ocupado
// lo gestionan M3 y M4 entre ellos.
//
// M3 recibe un lote por tanda: POST /api/v1/solicitudes/ofertas/lotes con { solicitud_id, origen_*,
// destino_*, tipo_vehiculo, ofertas: [{ oferta_id, conductor_id }], vence_en }. M3 deduplica por
// oferta_id, así que repetir un lote (o mandar una tanda nueva de la misma solicitud) es seguro.
//
// M6 recibe el alta del viaje con los nombres de su OpenAPI: requestId es el solicitud_id de M5 y el
// tipo de vehículo se traduce (AUTO -> CAR, MOTO -> MOTORCYCLE).
//
// Las rutas concretas se configuran en src/main.js según los contratos vigentes de M3, M4 y M6;
// las variables de entorno permiten cambiarlas si esos módulos publican otra versión.
//
//   rutas.m3EnviarOfertas()                                 -> string
//   rutas.m6ConductorAsignado()                             -> string
//   rutas.m4ReservarConductor()                             -> string
//   rutas.m4LiberarConductor()                              -> string

const TIPO_VEHICULO_M6 = Object.freeze({ AUTO: "CAR", MOTO: "MOTORCYCLE" });

const { createHash } = require("node:crypto");

function crearNotificaciones({ clienteM3, clienteM4, clienteM6, rutas, logger, obtenerVehiculoConductor, solicitudes, registrarErrorIntegracion, registrarViajeCreado }) {
  if (!clienteM3 || !clienteM4 || !clienteM6) throw new Error("Faltan clienteM3, clienteM4 y/o clienteM6");
  const requeridas = ["m3EnviarOfertas", "m6ConductorAsignado", "m4ReservarConductor", "m4LiberarConductor"];
  if (requeridas.some((nombre) => typeof rutas?.[nombre] !== "function")) {
    throw new Error("Faltan las rutas acordadas con M3, M4 y M6");
  }

  return {
    // M3: manda UN lote con las ofertas de la tanda, con los datos del viaje.
    // ofertas: [{ ofertaId, conductorId }] · origen/destino: { latitud, longitud } · venceEn: Date o ISO.
    // Repetir el envío es seguro: M3 deduplica por oferta_id y la clave de idempotencia depende de la
    // solicitud y de las ofertas.
    async enviarOfertas({ solicitudId, ofertas, origen, destino, tipoVehiculo, venceEn }) {
      if (!Array.isArray(ofertas) || ofertas.length === 0) throw new Error("No hay ofertas para enviar a M3");
      const huella = createHash("sha1").update(ofertas.map((o) => o.ofertaId).sort().join(",")).digest("hex").slice(0, 16);
      await clienteM3.post(
        rutas.m3EnviarOfertas(),
        {
          solicitud_id: solicitudId,
          origen_latitud: origen.latitud,
          origen_longitud: origen.longitud,
          destino_latitud: destino.latitud,
          destino_longitud: destino.longitud,
          tipo_vehiculo: String(tipoVehiculo).toUpperCase(),
          ofertas: ofertas.map((o) => ({ oferta_id: o.ofertaId, conductor_id: o.conductorId })),
          vence_en: new Date(venceEn).toISOString(),
        },
        { claveIdempotencia: `ofertas:${solicitudId}:${huella}` }
      );
    },

    // M4: bloqueo temporal de UN conductor, antes de ofertarle. Devuelve true si quedó reservado y
    // false si M4 informa conflicto (409: otra solicitud lo reservó antes). Cualquier otro error se
    // lanza: quien llama decide si salta al siguiente candidato (el TTL de M4 cubre el caso dudoso).
    async reservarConductor({ solicitudId, conductorId }) {
      try {
        await clienteM4.post(
          rutas.m4ReservarConductor(conductorId),
          { solicitud_id: solicitudId, estado_temporal: "RESERVADO" },
          { claveIdempotencia: `reservar:${solicitudId}:${conductorId}` }
        );
        return true;
      } catch (error) {
        if (error?.estado === 409) return false;
        throw error;
      }
    },

    // Alta del viaje en M6 (RF-6). Orden: vehículo activo en M3 -> POST /api/v1/trips. Si algo falla, la
    // solicitud sigue `asignada` y queda registrado ERROR_INTEGRACION; el reintento lo hace un job en segundo
    // plano (src/integraciones/jobViajesPendientes.js). Un 409 de M6 (mismo requestId con otros datos) NO se
    // reintenta: el error trae `noReintentar`.
    async conductorAsignado({ solicitudId, conductorId, ofertaId, solicitud, vehiculoId }) {
      const falla = async (destino, error, extra = {}) => {
        try {
          await registrarErrorIntegracion?.({ solicitudId, destino, mensaje: error.message, noReintentar: Boolean(error?.noReintentar), ...extra });
        } catch (e) {
          logger?.error({ err: e, solicitudId }, "no se pudo registrar el error de integración");
        }
        return error;
      };
      const datosViaje = solicitud ?? await solicitudes?.obtenerDatosViaje?.(solicitudId);
      if (!datosViaje) throw Object.assign(new Error("No se encontraron los datos de la solicitud asignada."), { estado: 503 });
      // M6 usa el solicitud_id de M5 como requestId (clave de idempotencia).
      const requestIdM6 = solicitudId;
      let vehiculo = vehiculoId ? { vehiculoId } : null;
      if (!vehiculo) {
        try {
          vehiculo = await obtenerVehiculoConductor?.(conductorId);
        } catch (error) {
          throw await falla("m3", error);
        }
      }
      if (!vehiculo?.vehiculoId) {
        throw await falla("m3", Object.assign(new Error("M3 no informó el vehículo activo del conductor."), { estado: 503 }));
      }
      if (vehiculo.tipoVehiculo && vehiculo.tipoVehiculo !== datosViaje.tipoVehiculo) {
        throw await falla("m3", Object.assign(new Error("El tipo del vehículo activo en M3 no coincide con la solicitud."), { estado: 409, noReintentar: true }));
      }
      if (typeof solicitudes?.actualizarVehiculoAsignado === "function") {
        const actualizado = await solicitudes.actualizarVehiculoAsignado({ solicitudId, conductorId, vehiculoId: vehiculo.vehiculoId });
        if (actualizado?.count === 0) {
          throw Object.assign(new Error("No se pudo guardar el vehículo del conductor asignado."), { estado: 503 });
        }
      }
      const tipoM6 = TIPO_VEHICULO_M6[String(datosViaje.tipoVehiculo).toUpperCase()];
      if (!tipoM6) {
        throw await falla("m6", Object.assign(new Error(`Tipo de vehículo sin equivalente en M6: ${datosViaje.tipoVehiculo}`), { estado: 422, noReintentar: true }));
      }
      let viaje;
      try {
        viaje = await clienteM6.post(
          rutas.m6ConductorAsignado(),
          {
            requestId: requestIdM6,
            ...(datosViaje.reservaId ? { reservationId: datosViaje.reservaId } : {}),
            clientId: datosViaje.clienteId,
            driverId: conductorId,
            vehicleId: vehiculo.vehiculoId,
            vehicleType: tipoM6,
            originLatitude: datosViaje.origen.latitud,
            originLongitude: datosViaje.origen.longitud,
            destinationLatitude: datosViaje.destino.latitud,
            destinationLongitude: datosViaje.destino.longitud,
          },
          { claveIdempotencia: `viaje:${requestIdM6}` }
        );
      } catch (error) {
        // 409: M6 ya tiene ese requestId con datos distintos. Reintentar no sirve.
        if (error?.estado === 409) error.noReintentar = true;
        throw await falla("m6", error);
      }
      const tripId = viaje?.id ?? viaje?.tripId;
      if (typeof tripId !== "string" || tripId.length === 0) {
        throw await falla("m6", Object.assign(new Error("M6 no devolvió el identificador del viaje."), { estado: 502 }));
      }
      let viajePersistido = true;
      if (typeof solicitudes?.actualizarViajeM6 === "function") {
        const actualizado = await solicitudes.actualizarViajeM6({ solicitudId, requestIdM6, viajeId: tripId });
        viajePersistido = actualizado?.count !== 0;
        if (!viajePersistido) {
          // M6 deduplica por requestId: un reintento puede devolver el mismo viaje que ya estaba guardado.
          const actual = await solicitudes?.obtenerDatosViaje?.(solicitudId);
          if (actual?.viajeId !== tripId) {
            throw Object.assign(new Error("No se pudo guardar el viaje creado por M6."), { estado: 503 });
          }
        }
      }
      if (viajePersistido) {
        await registrarViajeCreado?.({ solicitudId, conductorId, viajeId: tripId });
      }
      return tripId;
    },

    // lista: [{ solicitudId, conductorId }]. Devuelve los conductores liberados; si M4 falla con
    // alguno, el error trae en `liberados` los que SÍ salieron.
    async liberarConductores(lista) {
      const resultados = await Promise.allSettled(
        lista.map(async (item) => {
          await clienteM4.post(
            rutas.m4LiberarConductor(item.conductorId),
            { solicitud_id: item.solicitudId, estado_temporal: "LIBERADO" },
            { claveIdempotencia: `liberar:${item.solicitudId}:${item.conductorId}` }
          );
          return item.conductorId;
        })
      );
      const liberados = resultados.filter((r) => r.status === "fulfilled").map((r) => r.value);
      const fallidos = resultados.filter((r) => r.status === "rejected");
      if (fallidos.length > 0) {
        logger?.error({ fallidos: fallidos.length, total: lista.length }, "no se pudo liberar a algunos conductores en M4");
        const error = new Error(`No se pudo liberar a ${fallidos.length} de ${lista.length} conductores`);
        error.liberados = liberados; // los que SÍ se liberaron: quien llama los marca para no repetirlos
        throw error;
      }
      return liberados;
    },
  };
}

module.exports = { crearNotificaciones };
