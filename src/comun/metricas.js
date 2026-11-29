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
// Complementarias (contrato §4.3). Los valores de `motivo`, `tipo` y `destino` son una lista cerrada
// definida en este archivo, porque la propuesta (§6) que las describe no está en el repositorio:
// conviene acordarlos con DevOps.
//
//   m5.solicitud.tiempo_primera_oferta histograma (s) origen, tipo_vehiculo
//   m5.aceptaciones.rechazadas         contador   motivo (ya_asignada | solicitud_cancelada |
//                                                  solicitud_no_buscando | oferta_no_vigente | otro)
//   m5.integridad.inconsistencias      contador   tipo (reserva_sin_candidato); debe ser siempre 0
//   m5.solicitudes.en_curso            gauge      solicitudes sin cerrar (pendiente o buscando)
//   m5.avisos.fallidos                 contador   destino (redis | m3 | m4 | m6 | m8 | m9 | interno)
//
// Todas llevan m5.impl = "G04". Reglas del contrato:
// - Registrar DESPUÉS del commit: solo cuenta lo que quedó guardado.
// - No contar las repeticiones (idempotencia): solo los cambios nuevos.
// - Nunca ids ni coordenadas como atributo (cardinalidad y RNF-19).
// - Una métrica nunca puede romper el flujo: todo va dentro de try/catch.
//
// Sin el SDK de OpenTelemetry (por ejemplo, en los tests unitarios), la API devuelve
// instrumentos que no hacen nada. Si ni siquiera está instalado el paquete @opentelemetry/api, el
// módulo usa instrumentos nulos: las métricas se apagan, pero el servicio sigue funcionando.
//
// La cancelación de un viaje ya asignado que informa M6 (src/integraciones/m6Cancelaciones.js) NO
// se cuenta como solicitud cerrada "cancelada": esa solicitud ya se contó como "asignada" al cerrar
// el despacho, y contarla dos veces distorsionaría la tasa de asignación.
"use strict";

let metrics = null;
try {
  ({ metrics } = require("@opentelemetry/api"));
} catch {
  // Paquete no instalado: se sigue sin métricas.
}

const IMPL = "G04";

const instrumentoNulo = Object.freeze({
  add() {},
  record() {},
  addCallback() {},
  removeCallback() {},
});
const medidorNulo = Object.freeze({
  createCounter: () => instrumentoNulo,
  createHistogram: () => instrumentoNulo,
  createObservableGauge: () => instrumentoNulo,
});
const meter = metrics ? metrics.getMeter("m5.despacho") : medidorNulo;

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

const tiempoPrimeraOferta = meter.createHistogram("m5.solicitud.tiempo_primera_oferta", {
  unit: "s",
  description: "Tiempo desde la creación de la solicitud hasta que sale la primera oferta a M3",
  advice: { explicitBucketBoundaries: LIMITES_SEGUNDOS },
});
const aceptacionesRechazadas = meter.createCounter("m5.aceptaciones.rechazadas", {
  description: "Aceptaciones que no ganaron (409 o 410), por motivo: es la competencia normal entre conductores",
});
const inconsistencias = meter.createCounter("m5.integridad.inconsistencias", {
  description: "Violaciones de una regla de integridad detectadas en tiempo de ejecución (debe ser siempre 0)",
});
const avisosFallidos = meter.createCounter("m5.avisos.fallidos", {
  description: "Avisos a otros módulos o servicios que fallaron, por destino",
});
const solicitudesEnCurso = meter.createObservableGauge("m5.solicitudes.en_curso", {
  description: "Solicitudes todavía sin cerrar (pendiente o buscando)",
});

const MOTIVOS_ACEPTACION_RECHAZADA = Object.freeze([
  "ya_asignada",
  "solicitud_cancelada",
  "solicitud_no_buscando",
  "oferta_no_vigente",
  "otro",
]);
const TIPOS_INCONSISTENCIA = Object.freeze(["reserva_sin_candidato"]);
const DESTINOS_AVISO = Object.freeze(["redis", "m3", "m4", "m6", "m8", "m9", "interno"]);

// Nombre del aviso que usa el código (el que va en `avisosFallidos`) -> destino de la métrica.
const DESTINO_DE_AVISO = Object.freeze({
  cacheOfertas: "redis",
  enviarOfertas: "m3",
  conductorAsignado: "m6",
  liberarConductores: "m4",
  reservarConductor: "m4",
  resultadoReservaM9: "m9",
  hitoM8: "m8",
  eventoM8: "m8",
  busquedaAgotada: "interno",
});

// Fuente del gauge de solicitudes en curso: la registra la aplicación (necesita la base).
let fuenteEnCurso = null;
solicitudesEnCurso.addCallback(async (resultado) => {
  if (!fuenteEnCurso) return;
  try {
    const cantidad = Number(await fuenteEnCurso());
    if (Number.isFinite(cantidad) && cantidad >= 0) resultado.observe(cantidad, { "m5.impl": IMPL });
  } catch {
    // Si la base no responde, ese ciclo no informa el valor; no rompe la exportación.
  }
});

// Para que las series existan desde el arranque y el tablero muestre 0 en vez de "sin datos".
for (const tipo of TIPOS_INCONSISTENCIA) {
  try {
    inconsistencias.add(0, { "m5.impl": IMPL, tipo });
  } catch {
    // ignorar
  }
}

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

function registrarTiempoPrimeraOferta({ segundos, origen, tipoVehiculo }) {
  if (!Number.isFinite(segundos) || segundos < 0) return;
  seguro(() => tiempoPrimeraOferta.record(segundos, atributosSolicitud({ origen, tipoVehiculo })));
}

// Recibe el resultado de procesarAceptacion. Cuenta solo las derrotas por competencia (409 y 410):
// ni las aceptaciones ganadoras ni los 403/404 (errores del pedido, no competencia).
function registrarAceptacionRechazada(resultadoAceptacion) {
  const r = resultadoAceptacion?.resultado;
  let motivo;
  if (r === "solicitud_no_disponible") motivo = resultadoAceptacion.motivo;
  else if (r === "oferta_no_vigente") motivo = "oferta_no_vigente";
  else return;
  if (!MOTIVOS_ACEPTACION_RECHAZADA.includes(motivo)) motivo = "otro";
  seguro(() => aceptacionesRechazadas.add(1, { "m5.impl": IMPL, motivo }));
}

function registrarInconsistencia({ tipo }) {
  if (!TIPOS_INCONSISTENCIA.includes(tipo)) return;
  seguro(() => inconsistencias.add(1, { "m5.impl": IMPL, tipo }));
}

// `aviso` es el nombre que usa el código (ver DESTINO_DE_AVISO); `destino` permite indicarlo directo.
function registrarAvisoFallido({ aviso, destino } = {}) {
  let valor = destino ?? DESTINO_DE_AVISO[aviso];
  if (!DESTINOS_AVISO.includes(valor)) valor = "interno";
  seguro(() => avisosFallidos.add(1, { "m5.impl": IMPL, destino: valor }));
}

// `fuente` es una función async que devuelve cuántas solicitudes siguen sin cerrar.
function registrarFuenteEnCurso(fuente) {
  fuenteEnCurso = typeof fuente === "function" ? fuente : null;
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
  registrarTiempoPrimeraOferta,
  registrarAceptacionRechazada,
  registrarInconsistencia,
  registrarAvisoFallido,
  registrarFuenteEnCurso,
  origenDeSolicitud,
  datosDeSolicitud,
  otelDisponible: metrics !== null,
};
