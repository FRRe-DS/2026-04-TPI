const crypto = require("node:crypto");
const { registrarAvisoFallido } = require("../comun/metricas");
const { registrarErrorIntegracion } = require("../comun/historial");

// Hitos que informa M5 (contrato v1.5.3, x-integraciones.M8). Los demás (VIAJE_CANCELADO, ARRIBO,
// INICIADO, FINALIZADO) los informa M6.
const TIPOS_HITO = Object.freeze(["VIAJE_SOLICITADO", "VIAJE_ASIGNADO", "SOLICITUD_CANCELADA", "BUSQUEDA_SIN_CONDUCTOR"]);
const MAX_INTENTOS = 8;
const MAX_ESPERA_MS = 5 * 60_000;

function crearOutboxM8({ prisma, clienteM8, obtenerToken, publicarEvento, logger, reloj = () => new Date() }) {
  const tieneHttp = typeof clienteM8?.post === "function" && typeof obtenerToken === "function";
  if (!prisma?.notificacionM8 || (!tieneHttp && typeof publicarEvento !== "function")) {
    throw new Error("Faltan dependencias para el outbox de M8");
  }
  const enviar = typeof publicarEvento === "function"
    ? publicarEvento
    : async ({ eventoId, cuerpo }) => {
      // Transporte vigente según contrato openapi-m5-actualizado-v1.5.3 (x-integraciones.M8).
      const token = await obtenerToken();
      await clienteM8.post("/api/v1/eventos", cuerpo, {
        token,
        claveIdempotencia: eventoId,
      });
    };
  let cicloEnCurso = false;
  let temporizador = null;

  // Destinatarios y canales según el contrato: cliente de viaje inmediato PUSH y EMAIL; cliente de viaje
  // desde reserva PUSH; conductor PUSH. El email solo se informa si el canal EMAIL va a usarse.
  function destinatarioCliente(datosViaje) {
    const esReserva = Boolean(datosViaje.reservaId);
    return {
      usuarioId: datosViaje.clienteId,
      rol: "CLIENTE",
      ...(!esReserva && datosViaje.clienteEmail ? { email: datosViaje.clienteEmail } : {}),
      canalesPreferidos: esReserva ? ["PUSH"] : ["PUSH", "EMAIL"],
    };
  }

  // Encola un hito de la solicitud. Es idempotente por (solicitud, tipo): encolar dos veces el mismo hito
  // no duplica el aviso. `solicitudId` va siempre; `viajeId` solo si M6 ya lo creó.
  //   tipo: VIAJE_SOLICITADO | VIAJE_ASIGNADO | SOLICITUD_CANCELADA | BUSQUEDA_SIN_CONDUCTOR
  async function encolarHito({ tipo, solicitudId, datosViaje, conductorId, viajeId, motivo, ocurridoEn, tx }) {
    if (!TIPOS_HITO.includes(tipo)) throw new Error(`Tipo de hito desconocido para M8: ${tipo}`);
    if (!solicitudId || !datosViaje?.clienteId) throw new Error("Faltan datos para encolar el evento de M8");
    if (tipo === "VIAJE_ASIGNADO" && !conductorId) throw new Error("VIAJE_ASIGNADO necesita el conductor ganador");

    const destinatarios = [destinatarioCliente(datosViaje)];
    if (tipo === "VIAJE_ASIGNADO") {
      destinatarios.push({ usuarioId: conductorId, rol: "CONDUCTOR", canalesPreferidos: ["PUSH"] });
    }
    const importe = Number.isFinite(Number(datosViaje.costo)) && datosViaje.moneda
      ? { monto: Number(datosViaje.costo), moneda: datosViaje.moneda }
      : undefined;
    const tipoVehiculo = String(datosViaje.tipoVehiculo ?? "").toUpperCase();
    const detalle = {
      ...(["AUTO", "MOTO"].includes(tipoVehiculo) ? { tipoVehiculo } : {}),
      ...(importe && tipo !== "SOLICITUD_CANCELADA" ? { importe } : {}),
      ...(tipo === "SOLICITUD_CANCELADA" && motivo ? { motivo: String(motivo).slice(0, 500) } : {}),
    };
    const ocurrido = ocurridoEn ?? (tipo === "VIAJE_SOLICITADO" && datosViaje.creadaEn ? datosViaje.creadaEn : reloj());
    const cuerpo = {
      eventoId: crypto.randomUUID(),
      tipo,
      origen: "M5",
      ocurridoEn: new Date(ocurrido).toISOString(),
      solicitudId,
      ...(viajeId ? { viajeId } : {}),
      ...(datosViaje.reservaId ? { reservaId: datosViaje.reservaId } : {}),
      destinatarios,
      ...(Object.keys(detalle).length ? { detalle } : {}),
    };

    // requestIdM6 (columna de la clave única) vale lo mismo que solicitudId: M6 usa el solicitud_id como requestId.
    const requestIdM6 = solicitudId;
    await (tx ?? prisma).notificacionM8.upsert({
      where: { solicitudId_requestIdM6_tipo: { solicitudId, requestIdM6, tipo } },
      // eventoId de la fila = eventoId del cuerpo = clave de idempotencia del envío.
      create: { eventoId: cuerpo.eventoId, solicitudId, requestIdM6, tipo, cuerpo },
      update: {},
    });
  }

  async function ciclo() {
    if (cicloEnCurso) return { omitido: true };
    cicloEnCurso = true;
    const resumen = { enviadas: 0, reintentadas: 0, fallidas: 0 };
    try {
      const ahora = reloj();
      const pendientes = await prisma.notificacionM8.findMany({
        where: { estado: "PENDIENTE", proximoIntento: { lte: ahora } },
        orderBy: [{ creadoEn: "asc" }, { eventoId: "asc" }],
        take: 25,
      });

      for (const evento of pendientes) {
        if (evento.tipo === "VIAJE_ASIGNADO") {
          const anterior = await prisma.notificacionM8.findFirst({
            where: {
              solicitudId: evento.solicitudId,
              requestIdM6: evento.requestIdM6,
              tipo: "VIAJE_SOLICITADO",
              // Solo espera mientras siga pendiente: si el otro falló de forma definitiva, no se bloquea.
              estado: "PENDIENTE",
            },
            select: { eventoId: true },
          });
          if (anterior) continue;
        }

        const intento = evento.intentos + 1;
        try {
          await enviar({ eventoId: evento.eventoId, cuerpo: evento.cuerpo, tipo: evento.tipo });
          await prisma.notificacionM8.updateMany({
            where: { eventoId: evento.eventoId, estado: "PENDIENTE" },
            data: { estado: "ENVIADA", intentos: intento, enviadoEn: reloj(), ultimoError: null },
          });
          resumen.enviadas += 1;
        } catch (error) {
          const reintentable = !Number.isInteger(error?.estado) || error.estado === 429 || error.estado >= 500;
          const reintentar = reintentable && intento < MAX_INTENTOS;
          const espera = Math.max(
            error?.retryAfterMs || 0,
            Math.min(1000 * (2 ** (intento - 1)), MAX_ESPERA_MS)
          );
          await prisma.notificacionM8.updateMany({
            where: { eventoId: evento.eventoId, estado: "PENDIENTE" },
            data: {
              estado: reintentar ? "PENDIENTE" : "FALLIDA",
              intentos: intento,
              proximoIntento: new Date(reloj().getTime() + espera),
              ultimoError: String(error?.message || error).slice(0, 1000),
            },
          });
          logger?.error({ err: error, eventoId: evento.eventoId, tipo: evento.tipo, intento }, "falló el envío de un evento a M8");
          if (reintentar) resumen.reintentadas += 1;
          else {
            resumen.fallidas += 1;
            registrarAvisoFallido({ aviso: "eventoM8" }); // solo el fallo definitivo, no cada reintento
            // Contrato: ante 400/401/403/413/415/422 (o al agotar los reintentos) se registra ERROR_INTEGRACION.
            if (prisma.evento) {
              await registrarErrorIntegracion(prisma, {
                solicitudId: evento.solicitudId,
                destino: "m8",
                mensaje: `${evento.tipo}: ${error?.message ?? error}`,
                noReintentar: !reintentable,
                ocurridoEn: reloj(),
              }).catch((e) => logger?.error({ err: e, eventoId: evento.eventoId }, "no se pudo registrar ERROR_INTEGRACION de M8"));
            }
          }
        }
      }
    } finally {
      cicloEnCurso = false;
    }
    return resumen;
  }

  function iniciar({ intervaloMs = 2000 } = {}) {
    if (temporizador) return { ciclo, detener };
    const ejecutar = () => {
      ciclo().catch((error) => logger?.error({ err: error }, "falló el ciclo del outbox de M8"));
    };
    temporizador = setInterval(ejecutar, intervaloMs);
    temporizador.unref?.();
    ejecutar();
    return { ciclo, detener };
  }

  function detener() {
    if (temporizador) clearInterval(temporizador);
    temporizador = null;
  }

  return { encolarHito, ciclo, iniciar, detener };
}

module.exports = { crearOutboxM8 };
