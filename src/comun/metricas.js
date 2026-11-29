// Métricas de negocio de M5 (G04), según devops/contrato-devops-m5.md (§4.2).
// Módulo armado por el equipo DevOps (Grupo 5); las llamadas están en los puntos del flujo donde
// cada cambio ya quedó confirmado en la base.
//
//   m5.solicitudes.creadas          contador   origen, tipo_vehiculo
//   m5.solicitudes.cerradas         contador   resultado (asignada | sin_disponibilidad | cancelada),
//                                              origen, tipo_vehiculo
//   m5.solicitud.tiempo_asignacion  histograma (s) origen, tipo_vehiculo
//   m5.ofertas.finalizadas          contador   resultado (aceptada | rechazada | vencida | cancelada)
//
// Todas llevan m5.impl = "G04". Reglas del contrato:
// - Registrar DESPUÉS del commit: solo cuenta lo que quedó guardado.
// - No contar las repeticiones (idempotencia): solo los cambios nuevos.
// - Nunca ids ni coordenadas como atributo (cardinalidad y RNF-19).
// - Una métrica nunca puede romper el flujo: todo va dentro de try/catch.
//
// Sin el SDK de OpenTelemetry (por ejemplo, en los tests unitarios), la API devuelve
// instrumentos que no hacen nada.
//
// La cancelación de un viaje ya asignado que informa M6 (src/integraciones/m6Cancelaciones.js) NO
// se cuenta como solicitud cerrada "cancelada": esa solicitud ya se contó como "asignada" al cerrar
// el despacho, y contarla dos veces distorsionaría la tasa de asignación.
"use strict";

const { metrics } = require("@opentelemetry/api");

const IMPL = "G04";
const meter = metrics.getMeter("m5.despacho");

// Límites del histograma en segundos: desde respuestas casi inmediatas hasta los minutos que puede
// tardar un conductor en aceptar.
const LIMITES_SEGUNDOS = [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 20, 30, 45, 60, 90, 120, 180, 300, 600];

const solicitudesCreadas = meter.createCounter("m5.solicitudes.creadas", {
  description: "Solicitudes registradas (nuevas, sin contar las repetidas por idempotencia)",
});
const solicitudesCerradas = meter.createCounter("m5.solicitudes.cerradas", {
  description: "Solicitudes que llegaron a un estado final del despacho, por resultado",
});
const ofertasFinalizadas = meter.createCounter("m5.ofertas.finalizadas", {
  description: "Ofertas que dejaron de estar pendientes, por resultado",
});
const tiempoAsignacion = meter.createHistogram("m5.solicitud.tiempo_asignacion", {
  unit: "s",
  description: "Tiempo desde la creación de la solicitud hasta su asignación",
  advice: { explicitBucketBoundaries: LIMITES_SEGUNDOS },
});

function seguro(fn) {
  try {
    fn();
  } catch {
    // Las métricas nunca rompen el flujo de negocio.
  }
}

const minuscula = (valor) => (typeof valor === "string" && valor ? valor.toLowerCase() : undefined);

// Atributos comunes de solicitud; los que no se conocen se omiten.
function atributosSolicitud({ origen, tipoVehiculo } = {}) {
  const atributos = { "m5.impl": IMPL };
  if (origen) atributos.origen = origen;
  const tipo = minuscula(tipoVehiculo);
  if (tipo) atributos.tipo_vehiculo = tipo;
  return atributos;
}

// "reserva" si la solicitud vino de M9; "inmediata" si no.
function origenDeSolicitud(solicitud) {
  return solicitud?.reservaId ? "reserva" : "inmediata";
}

function registrarSolicitudCreada({ origen, tipoVehiculo }) {
  seguro(() => solicitudesCreadas.add(1, atributosSolicitud({ origen, tipoVehiculo })));
}

function registrarSolicitudCerrada({ resultado, origen, tipoVehiculo }) {
  seguro(() =>
    solicitudesCerradas.add(1, { ...atributosSolicitud({ origen, tipoVehiculo }), resultado })
  );
}

function registrarTiempoAsignacion({ segundos, origen, tipoVehiculo }) {
  if (!Number.isFinite(segundos) || segundos < 0) return;
  seguro(() => tiempoAsignacion.record(segundos, atributosSolicitud({ origen, tipoVehiculo })));
}

function registrarOfertasFinalizadas({ resultado, cantidad = 1 }) {
  if (!Number.isFinite(cantidad) || cantidad <= 0) return;
  seguro(() => ofertasFinalizadas.add(cantidad, { "m5.impl": IMPL, resultado }));
}

// Lee origen, tipo de vehículo y fecha de creación de una solicitud, para los atributos. Si no se
// puede (por ejemplo, en los tests con datos falsos), devuelve null y la métrica sale sin esos
// atributos.
async function datosDeSolicitud(deps, solicitudId) {
  try {
    const datos = await deps?.solicitudes?.obtenerDatosViaje?.(solicitudId);
    if (!datos) return null;
    return {
      origen: origenDeSolicitud(datos),
      tipoVehiculo: datos.tipoVehiculo,
      creadaEn: datos.creadaEn ? new Date(datos.creadaEn) : null,
    };
  } catch {
    return null;
  }
}

module.exports = {
  registrarSolicitudCreada,
  registrarSolicitudCerrada,
  registrarTiempoAsignacion,
  registrarOfertasFinalizadas,
  origenDeSolicitud,
  datosDeSolicitud,
};
