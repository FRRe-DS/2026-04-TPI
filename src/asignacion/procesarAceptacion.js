// Asignación única (RF-5.6) con escrituras condicionales (RNF-08) e idempotencia (RNF-09).
//
// IDEA CLAVE: el ganador lo decide la base de datos con una escritura condicional
// ("pasar a ASIGNADA solo si sigue en BUSCANDO"), no un "leer y después escribir".
// Todo el cambio (solicitud + oferta + ofertas hermanas + búsqueda + eventos) va en
// UNA transacción: si algo falla o perdemos la carrera, se deshace completo.
// Los avisos externos (Redis, M4, M6) se hacen DESPUÉS de confirmar, nunca adentro.
const {
  ResultadoAsignacion: R,
  MotivoNoDisponible: Motivo,
  ResultadoPuertoAsignacion: RA,
  noDisponible,
  traducirResultadoPuerto,
} = require("./resultados");
const { validarDependencias } = require("./puertos");
const { liberarCandidatosPendientes } = require("./liberacion");
const { RevertirTransaccion, conReintentoPorDeadlock, conTimeout } = require("./transacciones");
const {
  EstadoSolicitud,
  EstadoOferta,
  EstadoBusqueda,
  TipoEvento,
} = require("../comun/estados");
const {
  registrarOfertasFinalizadas,
  registrarSolicitudCerrada,
  registrarTiempoAsignacion,
  registrarAceptacionRechazada,
  registrarAvisoFallido,
  datosDeSolicitud,
} = require("../comun/metricas");
const { detalleConductorAsignado } = require("../comun/historial");

const TIMEOUT_AVISOS_MS = 3000;

function ofertaVigente(oferta, ahora) {
  return oferta.estado === EstadoOferta.PENDIENTE && new Date(oferta.venceEn) > ahora;
}

// Si la oferta no sirve, le explicamos al conductor POR QUÉ mirando la solicitud.
async function explicarOfertaNoVigente(solicitudId, deps) {
  const solicitud = await deps.solicitudes.obtenerEstado(solicitudId);
  if (solicitud?.estado === EstadoSolicitud.ASIGNADA) return noDisponible(Motivo.YA_ASIGNADA);
  if (solicitud?.estado === EstadoSolicitud.CANCELADA) return noDisponible(Motivo.SOLICITUD_CANCELADA);
  return { resultado: R.OFERTA_NO_VIGENTE };
}

const cacheViajes = new WeakMap();

function notificarAsignacionUnaVez(deps, dto) {
  let mapa = cacheViajes.get(deps);
  if (!mapa) {
    mapa = new Map();
    cacheViajes.set(deps, mapa);
  }
  if (!mapa.has(dto.solicitudId)) {
    const prom = Promise.resolve()
      .then(() => deps.notificaciones.conductorAsignado(dto))
      .catch((err) => {
        mapa.delete(dto.solicitudId);
        throw err;
      });
    mapa.set(dto.solicitudId, prom);
  }
  return mapa.get(dto.solicitudId);
}
// Caso "repetición": el MISMO conductor ya ganó (reintento o doble clic). Devolvemos
// el mismo éxito sin repetir efectos ni avisos. Si no, devolvemos el resultado original.
async function resolverRepeticion({ ofertaId, conductorId, solicitudId, resultadoOriginal }, deps) {
  // `resultadoOriginal` ya viene simplificado: { resultado, motivo? }.
  const oferta = await deps.ofertas.obtenerPorId(ofertaId);
  if (oferta && oferta.estado === EstadoOferta.ACEPTADA && oferta.conductorId === conductorId) {
    const solicitud = await deps.solicitudes.obtenerEstado(solicitudId);
    if (
      solicitud &&
      solicitud.estado === EstadoSolicitud.ASIGNADA &&
      solicitud.conductorAsignadoId === conductorId
    ) {
      const tripId = solicitud.tripId ?? await notificarAsignacionUnaVez(deps, { solicitudId, conductorId, ofertaId });
      return { resultado: R.ASIGNADA, solicitudId, conductorId, ofertaId, repetida: true, ...(tripId ? { tripId } : {}) };
    }
  }
  return { ...resultadoOriginal, solicitudId };
}

// Envoltorio: cuenta (contrato DevOps §4.3) las aceptaciones que no ganaron por competencia (409 / 410).
async function procesarAceptacion(args, deps) {
  const resultado = await procesarAceptacionInterna(args, deps);
  registrarAceptacionRechazada(resultado);
  return resultado;
}

async function procesarAceptacionInterna({ ofertaId, conductorId }, deps) {
  validarDependencias(deps);
  const { ofertas, solicitudes, busquedas, eventos, ejecutarEnTransaccion } = deps;
  const reloj = deps.reloj ?? (() => new Date());
  const ahora = reloj();

  // 1) Pre-validación barata, SIN transacción ni bloqueos: descarta lo evidente.
  const oferta = await ofertas.obtenerPorId(ofertaId);
  if (!oferta) return { resultado: R.NO_ENCONTRADO };
  if (oferta.conductorId !== conductorId) return { resultado: R.CONDUCTOR_NO_AUTORIZADO };
  const solicitudId = oferta.solicitudId;

  if (oferta.estado === EstadoOferta.ACEPTADA) {
    return resolverRepeticion(
      { ofertaId, conductorId, solicitudId, resultadoOriginal: noDisponible(Motivo.YA_ASIGNADA) },
      deps
    );
  }
  if (!ofertaVigente(oferta, ahora)) {
    return { ...(await explicarOfertaNoVigente(solicitudId, deps)), solicitudId };
  }

  // 2) Transacción. Orden de bloqueo: solicitud -> ofertas -> búsqueda.
  let canceladas;
  try {
    canceladas = await conReintentoPorDeadlock(() =>
      ejecutarEnTransaccion(async (tx) => {
        // 2.a) La carrera se decide acá: escritura condicional sobre la solicitud (A).
        const asignacion = await solicitudes.asignar({ solicitudId, conductorId }, tx);
        if (asignacion.resultado !== RA.ASIGNADA) {
          throw new RevertirTransaccion(asignacion.resultado);
        }

        // 2.b) Aceptamos la oferta (condicional). Si venció justo ahora, se DESHACE
        //      también la asignación: por eso todo va en la misma transacción.
        const { aceptada } = await ofertas.aceptar({ ofertaId, conductorId, ahora }, tx);
        if (!aceptada) throw new RevertirTransaccion(R.OFERTA_NO_VIGENTE);

        // 2.c) Las demás ofertas de esta solicitud ya no tienen sentido.
        const hermanas = await ofertas.cancelarPendientesDeSolicitud(
          { solicitudId, exceptoOfertaId: ofertaId },
          tx
        );

        // 2.d) Cerramos la búsqueda y dejamos la trazabilidad (RF-5.9).
        await busquedas.cerrar({ solicitudId, estado: EstadoBusqueda.FINALIZADA }, tx);
        await eventos.registrar(
          { solicitudId, tipo: TipoEvento.ACEPTACION, conductorId, ofertaId, ocurridoEn: ahora },
          tx
        );
        // EventoAuditoria del contrato: la asignación es un hito además de la oferta aceptada.
        // El enum de la base no lo contempla, así que se guarda con prefijo en `detalle`.
        await eventos.registrar(
          {
            solicitudId,
            tipo: TipoEvento.OFERTA,
            conductorId,
            ofertaId,
            ocurridoEn: ahora,
            detalle: detalleConductorAsignado(conductorId),
          },
          tx
        );
        for (const h of hermanas) {
          await eventos.registrar(
            {
              solicitudId,
              tipo: TipoEvento.CANCELACION,
              conductorId: h.conductorId,
              ofertaId: h.ofertaId,
              ocurridoEn: ahora,
              detalle: "Otra oferta fue aceptada",
            },
            tx
          );
        }
        return hermanas;
      })
    );
  } catch (error) {
    if (error instanceof RevertirTransaccion) {
      // Perdimos la carrera o venció la oferta. Antes de informar "perdiste", revisamos
      // si en realidad es el MISMO conductor repitiendo un pedido que ya había ganado.
      return resolverRepeticion(
        { ofertaId, conductorId, solicitudId, resultadoOriginal: traducirResultadoPuerto(error.resultado) },
        deps
      );
    }
    throw error;
  }

  // Métricas (contrato DevOps §4.2): la asignación ya quedó confirmada. Solo se llega acá con una
  // asignación nueva; las repeticiones salen antes por resolverRepeticion.
  registrarOfertasFinalizadas({ resultado: "aceptada" });
  registrarOfertasFinalizadas({ resultado: "cancelada", cantidad: canceladas.length });
  const datosMetricas = await datosDeSolicitud(deps, solicitudId);
  registrarSolicitudCerrada({ resultado: "asignada", ...datosMetricas });
  if (datosMetricas?.creadaEn) {
    registrarTiempoAsignacion({ segundos: (ahora - datosMetricas.creadaEn) / 1000, ...datosMetricas });
  }

  // 3) Ya está confirmado. Avisos externos: un fallo acá NO deshace la asignación;
  //    se informa en `avisosFallidos` para reintentarlos.
  const avisosFallidos = [];
  let tripId;
  const intentar = async (nombre, fn) => {
    try {
      await conTimeout(Promise.resolve().then(fn), deps.timeoutAvisosMs ?? TIMEOUT_AVISOS_MS);
    } catch (error) {
      avisosFallidos.push(nombre);
      registrarAvisoFallido({ aviso: nombre });
      deps.logger?.error({ err: error, solicitudId, aviso: nombre }, "falló un aviso post-asignación");
    }
  };

  await intentar("cacheOfertas", () =>
    deps.cacheOfertas.eliminar([ofertaId, ...canceladas.map((c) => c.ofertaId)])
  );
  // Hito para M8 (contrato v1.5.3): VIAJE_ASIGNADO al confirmar al ganador, sin esperar a que M6 cree el viaje.
  if (typeof deps.informarHitoM8 === "function") {
    await intentar("hitoM8", () => deps.informarHitoM8({ tipo: "VIAJE_ASIGNADO", solicitudId, conductorId }));
  }
  await intentar("conductorAsignado", async () => {
    tripId = await notificarAsignacionUnaVez(deps, { solicitudId, conductorId, ofertaId });
  });
  // Se cierra la reserva temporal en M4 de todos los que sigan reservados (con o sin oferta, el
  // ganador incluido; menos los que ya salieron por rechazo o vencimiento). Que el ganador pase a
  // ocupado lo gestionan M3 y M4 entre ellos.
  await intentar("liberarConductores", () =>
    liberarCandidatosPendientes({ solicitudId, conOferta: [{ conductorId }, ...canceladas] }, deps)
  );
  if (typeof deps.notificarResultadoReserva === "function") {
    await intentar("resultadoReservaM9", () =>
      deps.notificarResultadoReserva({ solicitudId, resultado: "CONFIRMADA", fecha: ahora })
    );
  }

  return {
    resultado: R.ASIGNADA,
    solicitudId,
    conductorId,
    ofertaId,
    repetida: false,
    ofertasCanceladas: canceladas.map((c) => c.ofertaId),
    avisosFallidos,
    ...(tripId ? { tripId } : {}),
  };
}

module.exports = { procesarAceptacion };
