// Detección de "búsqueda agotada" y señal hacia A (RF-5.8).
const { validarDependencias } = require("./puertos");
const { conReintentoPorDeadlock, conTimeout } = require("./transacciones");
const { EstadoBusqueda, TipoEvento } = require("../comun/estados");
const { liberarCandidatosPendientes } = require("./liberacion");
const { registrarSolicitudCerrada, registrarAvisoFallido, datosDeSolicitud } = require("../comun/metricas");

// Regla pura (se prueba sin base de datos): la búsqueda está agotada cuando NO queda
// ninguna oferta pendiente Y (no quedan candidatos sin ofertar O ya pasó la fecha límite).
function estaAgotada({ ofertasPendientes, candidatosRestantes, venceEn, ahora }) {
  if (ofertasPendientes > 0) return false;
  return candidatosRestantes === 0 || new Date(ahora) >= new Date(venceEn);
}

// Cierra la búsqueda como AGOTADA y le avisa a A. Es segura de llamar varias veces o en
// paralelo: la señal sale UNA sola vez porque A solo aplica el cambio si la solicitud sigue
// en BUSCANDO. Orden de bloqueo: solicitud primero, búsqueda después.
async function procesarBusquedaAgotada({ solicitudId, motivo }, deps) {
  validarDependencias(deps);
  const reloj = deps.reloj ?? (() => new Date());
  const ahora = reloj();

  const resultado = await conReintentoPorDeadlock(() =>
    deps.ejecutarEnTransaccion(async (tx) => {
      const r = await deps.solicitudes.marcarSinDisponibilidad({ solicitudId, motivo }, tx);
      if (!r.aplicado) {
        // Ya estaba asignada, cancelada o marcada: no hay nada que señalar.
        return { senalEnviada: false, estadoSolicitud: r.estadoActual, motivo };
      }
      await deps.busquedas.cerrar({ solicitudId, estado: EstadoBusqueda.AGOTADA }, tx);
      await deps.eventos.registrar(
        {
          solicitudId,
          tipo: TipoEvento.BUSQUEDA,
          ocurridoEn: ahora,
          detalle: `Búsqueda agotada: ${motivo}`,
        },
        tx
      );
      return { senalEnviada: true, estadoSolicitud: r.estadoActual, motivo };
    })
  );

  // Ya confirmado: M4 reserva a toda la lista, así que se libera a los que sigan reservados.
  // Un fallo acá no deshace nada; se informa en `avisosFallidos`.
  const avisosFallidos = [];
  if (resultado.senalEnviada) {
    // Métrica (contrato DevOps §4.2): la solicitud quedó en sin_disponibilidad (una sola vez).
    registrarSolicitudCerrada({ resultado: "sin_disponibilidad", ...(await datosDeSolicitud(deps, solicitudId)) });
    try {
      await conTimeout(
        Promise.resolve().then(() =>
          liberarCandidatosPendientes({ solicitudId }, deps)
        ),
        deps.timeoutAvisosMs ?? 3000
      );
    } catch (error) {
      deps.logger?.error({ err: error, solicitudId, aviso: "liberarConductores" }, "falló la liberación al agotarse la búsqueda");
      avisosFallidos.push("liberarConductores");
      registrarAvisoFallido({ aviso: "liberarConductores" });
    }
    if (typeof deps.notificarResultadoReserva === "function") {
      try {
        await deps.notificarResultadoReserva({ solicitudId, resultado: "VENCIDA", fecha: ahora });
      } catch (error) {
        deps.logger?.error({ err: error, solicitudId, aviso: "resultadoReservaM9" }, "falló el aviso de resultado a M9");
        avisosFallidos.push("resultadoReservaM9");
        registrarAvisoFallido({ aviso: "resultadoReservaM9" });
      }
    }
    // Hito para M8 (contrato v1.5.3): BUSQUEDA_SIN_CONDUCTOR cuando la solicitud pasa a sin_disponibilidad.
    if (typeof deps.informarHitoM8 === "function") {
      try {
        await deps.informarHitoM8({ tipo: "BUSQUEDA_SIN_CONDUCTOR", solicitudId });
      } catch (error) {
        deps.logger?.error({ err: error, solicitudId, aviso: "hitoM8" }, "falló el hito BUSQUEDA_SIN_CONDUCTOR para M8");
        avisosFallidos.push("hitoM8");
        registrarAvisoFallido({ aviso: "hitoM8" });
      }
    }
  }
  return { ...resultado, ...(avisosFallidos.length ? { avisosFallidos } : {}) };
}

// Lo llama quien cierra una ronda de ofertas (rechazo, vencimiento, sin candidatos).
async function evaluarBusquedaAgotada({ solicitudId }, deps) {
  validarDependencias(deps);
  const reloj = deps.reloj ?? (() => new Date());
  const ahora = reloj();

  const busqueda = await deps.busquedas.obtenerActiva(solicitudId);
  if (!busqueda) return { agotada: false, senalEnviada: false, motivo: "SIN_BUSQUEDA_ACTIVA" };

  const ofertasPendientes = await deps.ofertas.contarPendientes(solicitudId);
  const agotada = estaAgotada({
    ofertasPendientes,
    candidatosRestantes: busqueda.candidatosRestantes,
    venceEn: busqueda.venceEn,
    ahora,
  });
  if (!agotada) {
    // Sin ofertas pendientes y con candidatos: no hace falta esperar a que pasen los 20 s de la tanda.
    if (ofertasPendientes === 0 && busqueda.candidatosRestantes > 0) {
      await deps.busquedas.adelantarTanda({ solicitudId, ahora });
    }
    return { agotada: false, senalEnviada: false };
  }

  const motivo = busqueda.candidatosRestantes === 0 ? "SIN_CANDIDATOS" : "PERIODO_VENCIDO";
  const resultado = await procesarBusquedaAgotada({ solicitudId, motivo }, deps);
  return { agotada: true, ...resultado };
}

module.exports = { estaAgotada, procesarBusquedaAgotada, evaluarBusquedaAgotada };
