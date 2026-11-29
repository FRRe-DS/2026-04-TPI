// Reintento en segundo plano del alta del viaje en M6 (contrato v1.5.3, x-integraciones.M3/M6).
//
// Si M3 (vehículo activo) o M6 (alta del viaje) fallan después de confirmar al conductor ganador, la
// solicitud sigue `asignada` y esa asignación NO se deshace. Este job busca las solicitudes asignadas que
// todavía no tienen viaje y repite el alta. M6 deduplica por requestId (= solicitud_id), así que repetir
// es seguro.
//
//   - Cada solicitud espera más entre reintentos (5 s, 10 s, 20 s... hasta 5 min).
//   - Un error con `noReintentar` (por ejemplo, 409 de M6: el mismo requestId con otros datos) deja de
//     reintentarse. Ya quedó registrado ERROR_INTEGRACION (notificaciones.conductorAsignado).
//   - Tras `maxIntentos` fallos seguidos también se abandona (se vuelve a intentar al reiniciar el
//     servicio, salvo que el error sea terminal y figure en el historial: lo decide `esTerminal`).
//   - El estado de los reintentos vive en memoria: reiniciar el servicio no pierde nada, porque la base
//     es la fuente de verdad ("asignada sin viaje").
"use strict";

function iniciarJobViajesPendientes({
  listar, // async () => [{ idSolicitud, conductorId }]  solicitudes asignadas sin viaje
  reintentar, // async ({ solicitudId, conductorId }) => tripId
  esTerminal = async () => false, // async (solicitudId) => boolean  ya hay un error no reintentable en el historial
  logger,
  intervaloMs = 15_000,
  esperaBaseMs = 5_000,
  esperaMaximaMs = 300_000,
  maxIntentos = 20,
  reloj = () => new Date(),
}) {
  if (typeof listar !== "function" || typeof reintentar !== "function") {
    throw new Error("Faltan listar y reintentar para el job de viajes pendientes");
  }
  const estado = new Map(); // solicitudId -> { intentos, proximo (ms) | null, terminal }
  let enCurso = false;
  let temporizador = null;

  async function ciclo() {
    if (enCurso) return { omitido: true };
    enCurso = true;
    const resumen = { recuperados: 0, fallidos: 0, omitidos: 0, terminales: 0 };
    try {
      const ahora = reloj().getTime();
      const pendientes = await listar();
      const vigentes = new Set(pendientes.map((p) => p.idSolicitud));
      for (const id of estado.keys()) if (!vigentes.has(id)) estado.delete(id); // ya tienen viaje

      for (const { idSolicitud: solicitudId, conductorId } of pendientes) {
        let s = estado.get(solicitudId);
        if (!s) {
          s = { intentos: 0, proximo: 0, terminal: false };
          estado.set(solicitudId, s);
          if (await esTerminal(solicitudId).catch(() => false)) s.terminal = true;
        }
        if (s.terminal) { resumen.terminales += 1; continue; }
        if (s.proximo > ahora) { resumen.omitidos += 1; continue; }
        try {
          await reintentar({ solicitudId, conductorId });
          estado.delete(solicitudId);
          resumen.recuperados += 1;
        } catch (error) {
          s.intentos += 1;
          resumen.fallidos += 1;
          if (error?.noReintentar || s.intentos >= maxIntentos) {
            s.terminal = true;
            logger?.error({ err: error, solicitudId, intentos: s.intentos }, "se deja de reintentar el alta del viaje en M6");
          } else {
            s.proximo = ahora + Math.min(esperaBaseMs * 2 ** (s.intentos - 1), esperaMaximaMs);
            logger?.warn({ err: error, solicitudId, intentos: s.intentos }, "falló el alta del viaje en M6; se reintentará");
          }
        }
      }
    } finally {
      enCurso = false;
    }
    return resumen;
  }

  function iniciar() {
    if (temporizador) return { ciclo, detener };
    temporizador = setInterval(() => {
      ciclo().catch((error) => logger?.error({ err: error }, "falló el ciclo del job de viajes pendientes"));
    }, intervaloMs);
    temporizador.unref?.();
    return { ciclo, detener };
  }

  function detener() {
    if (temporizador) clearInterval(temporizador);
    temporizador = null;
  }

  return { ciclo, iniciar, detener };
}

module.exports = { iniciarJobViajesPendientes };
