const crypto = require("node:crypto");
const { registrarAvisoFallido } = require("../comun/metricas");
const { registrarErrorIntegracion } = require("../comun/historial");

const MAX_INTENTOS = 8;
const MAX_ESPERA_MS = 5 * 60_000;

function claveIdempotenciaM9(reservaId, solicitudId, resultado) {
  return crypto.createHash("sha256")
    .update(`${reservaId}:${solicitudId}:${resultado}`)
    .digest("hex");
}

/**
 * Outbox persistente para notificar a M9 el resultado de solicitudes originadas en reservas (R-01).
 */
function crearOutboxM9({ prisma, clienteM9, obtenerToken, logger, reloj = () => new Date() }) {
  if (!prisma?.notificacionM9 || typeof clienteM9?.post !== "function" || typeof obtenerToken !== "function") {
    throw new Error("Faltan dependencias para el outbox de M9");
  }
  let cicloEnCurso = false;
  let temporizador = null;

  async function encolarResultado({ solicitudId, reservaId, resultado, fecha = reloj() }) {
    if (!solicitudId || !reservaId || !resultado) {
      throw new Error("Faltan datos para encolar el aviso a M9");
    }
    const cuerpo = {
      solicitud_id: solicitudId,
      resultado,
      fecha: new Date(fecha).toISOString(),
    };
    const eventoId = claveIdempotenciaM9(reservaId, solicitudId, resultado);
    await prisma.notificacionM9.upsert({
      where: { reservaId_solicitudId_resultado: { reservaId, solicitudId, resultado } },
      create: { eventoId, solicitudId, reservaId, resultado, cuerpo },
      update: {},
    });
    return { eventoId };
  }

  async function ciclo() {
    if (cicloEnCurso) return { omitido: true };
    cicloEnCurso = true;
    const resumen = { enviadas: 0, reintentadas: 0, fallidas: 0 };
    try {
      const ahora = reloj();
      const pendientes = await prisma.notificacionM9.findMany({
        where: { estado: "PENDIENTE", proximoIntento: { lte: ahora } },
        orderBy: [{ creadoEn: "asc" }, { eventoId: "asc" }],
        take: 25,
      });

      for (const evento of pendientes) {
        const intento = evento.intentos + 1;
        try {
          const token = await obtenerToken();
          await clienteM9.post(
            `/reservas/${encodeURIComponent(evento.reservaId)}/despacho`,
            evento.cuerpo,
            { token, claveIdempotencia: evento.eventoId }
          );
          await prisma.notificacionM9.updateMany({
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
          await prisma.notificacionM9.updateMany({
            where: { eventoId: evento.eventoId, estado: "PENDIENTE" },
            data: {
              estado: reintentar ? "PENDIENTE" : "FALLIDA",
              intentos: intento,
              proximoIntento: new Date(reloj().getTime() + espera),
              ultimoError: String(error?.message || error).slice(0, 1000),
            },
          });
          logger?.error({ err: error, eventoId: evento.eventoId, reservaId: evento.reservaId, intento }, "falló el aviso de resultado a M9");
          if (reintentar) resumen.reintentadas += 1;
          else {
            resumen.fallidas += 1;
            registrarAvisoFallido({ aviso: "resultadoReservaM9" });
            if (prisma.evento) {
              await registrarErrorIntegracion(prisma, {
                solicitudId: evento.solicitudId,
                destino: "m9",
                mensaje: `${evento.resultado}: ${error?.message ?? error}`,
                noReintentar: !reintentable,
                ocurridoEn: reloj(),
              }).catch((e) => logger?.error({ err: e, eventoId: evento.eventoId }, "no se pudo registrar ERROR_INTEGRACION de M9"));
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
      ciclo().catch((error) => logger?.error({ err: error }, "falló el ciclo del outbox de M9"));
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

  return { encolarResultado, ciclo, iniciar, detener };
}

module.exports = { crearOutboxM9, claveIdempotenciaM9 };
