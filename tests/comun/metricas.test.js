// Métricas de negocio (contrato DevOps §4.2 y §4.3): se leen los datos que realmente exporta el SDK de
// OpenTelemetry (en memoria), no solo que las funciones no fallen.
//
// Las métricas son globales del proceso y node:test corre cada archivo en su propio proceso; por eso
// los chequeos comparan contra el valor de antes de actuar (delta) y no contra cero.
const { describe, test, after } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

let api = null;
let sdk = null;
try {
  api = require("@opentelemetry/api");
  sdk = require("@opentelemetry/sdk-metrics");
} catch {
  // Sin el SDK de métricas se omiten los tests que leen datos exportados.
}
const omitir = api && sdk ? false : "faltan @opentelemetry/api o @opentelemetry/sdk-metrics";

let lector = null;
if (!omitir) {
  const exportador = new sdk.InMemoryMetricExporter(sdk.AggregationTemporality.CUMULATIVE);
  lector = new sdk.PeriodicExportingMetricReader({ exporter: exportador, exportIntervalMillis: 3_600_000 });
  api.metrics.setGlobalMeterProvider(new sdk.MeterProvider({ readers: [lector] }));
}

// Se cargan DESPUÉS de instalar el proveedor de métricas.
const metricas = require("../../src/comun/metricas");
const { iniciarDespacho, enviarTanda } = require("../../src/ofertas");
const { procesarAceptacion, reservarConductores } = require("../../src/asignacion");
const { crearMundo, escenarioConOfertas } = require("../soporte/fakes");
const { EstadoSolicitud } = require("../../src/comun/estados");

after(async () => {
  await lector?.shutdown();
});

async function metrica(nombre) {
  const { resourceMetrics } = await lector.collect();
  for (const alcance of resourceMetrics.scopeMetrics) {
    for (const m of alcance.metrics) if (m.descriptor.name === nombre) return m;
  }
  return null;
}

// Suma de los puntos cuyos atributos incluyen `filtro` (para histogramas, la cantidad de registros).
async function total(nombre, filtro = {}) {
  const m = await metrica(nombre);
  if (!m) return 0;
  return m.dataPoints
    .filter((dp) => Object.entries(filtro).every(([k, v]) => dp.attributes[k] === v))
    .reduce((suma, dp) => suma + (typeof dp.value === "number" ? dp.value : dp.value.count), 0);
}

const LIMITES_CONTRATO = [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 20, 30, 45, 60, 90, 120, 180, 300, 600];
const AHORA = new Date("2026-10-20T12:00:00Z");
const en = (segundos) => new Date(AHORA.getTime() + segundos * 1000);
const logger = { error() {}, warn() {}, info() {} };

const solicitud = {
  solicitudId: "sol-1",
  origen: { latitud: -27.45, longitud: -58.98 },
  destino: { latitud: -27.47, longitud: -58.83 },
  tipoVehiculo: "AUTO",
};

// Una solicitud creada 4 s antes de AHORA, buscando, con `n` candidatos que devolverá M4.
function mundo(n) {
  const lista = Array.from({ length: n }, (_, i) => ({ conductorId: `c${i + 1}`, distanciaKm: 0.1 * (i + 1), tipoVehiculo: "AUTO" }));
  const m = crearMundo({
    solicitudes: [{ ...solicitud, estado: EstadoSolicitud.BUSCANDO, conductorAsignadoId: null, creadaEn: en(-4) }],
    ahora: AHORA,
  });
  m.deps.logger = logger;
  m.deps.buscador = {
    async buscar(sol) {
      await m.deps.candidatos.guardar({ solicitudId: sol.solicitudId, lista });
      return lista;
    },
  };
  return m;
}

describe("métricas: lo que se exporta", { skip: omitir }, () => {
  test("los dos histogramas usan los límites del contrato (§4.2)", async () => {
    metricas.registrarTiempoAsignacion({ segundos: 3, origen: "inmediata", tipoVehiculo: "AUTO" });
    metricas.registrarTiempoPrimeraOferta({ segundos: 3, origen: "inmediata", tipoVehiculo: "AUTO" });
    for (const nombre of ["m5.solicitud.tiempo_asignacion", "m5.solicitud.tiempo_primera_oferta"]) {
      const m = await metrica(nombre);
      assert.ok(m, `falta ${nombre}`);
      assert.equal(m.descriptor.unit, "s");
      assert.deepEqual(m.dataPoints[0].value.buckets.boundaries, LIMITES_CONTRATO, nombre);
    }
  });

  test("las nueve métricas existen, con m5.impl = G04, atributos de la lista cerrada y en minúscula", async () => {
    metricas.registrarSolicitudCreada({ origen: "inmediata", tipoVehiculo: "AUTO" });
    metricas.registrarSolicitudCerrada({ resultado: "asignada", origen: "reserva", tipoVehiculo: "moto" });
    metricas.registrarOfertasFinalizadas({ resultado: "vencida" });
    metricas.registrarAceptacionRechazada({ resultado: "solicitud_no_disponible", motivo: "ya_asignada" });
    metricas.registrarAvisoFallido({ aviso: "cacheOfertas" });
    metricas.registrarFuenteEnCurso(async () => 2);

    const permitidos = new Set(["m5.impl", "origen", "tipo_vehiculo", "resultado", "motivo", "tipo", "destino"]);
    const nombres = [
      "m5.solicitudes.creadas", "m5.solicitudes.cerradas", "m5.solicitud.tiempo_asignacion",
      "m5.ofertas.finalizadas", "m5.solicitud.tiempo_primera_oferta", "m5.aceptaciones.rechazadas",
      "m5.integridad.inconsistencias", "m5.solicitudes.en_curso", "m5.avisos.fallidos",
    ];
    for (const nombre of nombres) {
      const m = await metrica(nombre);
      assert.ok(m, `falta ${nombre}`);
      assert.ok(m.dataPoints.length > 0, `${nombre} sin datos`);
      for (const dp of m.dataPoints) {
        assert.equal(dp.attributes["m5.impl"], "G04", nombre);
        for (const [clave, valor] of Object.entries(dp.attributes)) {
          assert.ok(permitidos.has(clave), `${nombre}: atributo no permitido ${clave}`);
          // m5.impl es la excepción del contrato (§4.2): va como G04 / G13.
          if (clave !== "m5.impl") assert.equal(valor, String(valor).toLowerCase(), `${nombre}.${clave} debe ir en minúscula`);
        }
      }
    }
  });

  test("la métrica de inconsistencias existe en 0 desde el arranque", async () => {
    const m = await metrica("m5.integridad.inconsistencias");
    assert.ok(m);
    assert.ok(m.dataPoints.some((dp) => dp.attributes.tipo === "reserva_sin_candidato" && dp.value === 0));
  });

  test("solicitudes en curso: informa lo que devuelve la fuente y no se rompe si la fuente falla", async () => {
    metricas.registrarFuenteEnCurso(async () => 7);
    assert.equal((await metrica("m5.solicitudes.en_curso")).dataPoints[0].value, 7);
    metricas.registrarFuenteEnCurso(async () => {
      throw new Error("base caída");
    });
    await assert.doesNotReject(() => lector.collect());
    metricas.registrarFuenteEnCurso(null);
  });

  test("valores fuera de la lista cerrada se agrupan en vez de crear series nuevas", async () => {
    const antes = await total("m5.aceptaciones.rechazadas", { motivo: "otro" });
    metricas.registrarAceptacionRechazada({ resultado: "solicitud_no_disponible", motivo: "algo_raro" });
    assert.equal(await total("m5.aceptaciones.rechazadas", { motivo: "otro" }), antes + 1);
    const antesAviso = await total("m5.avisos.fallidos", { destino: "interno" });
    metricas.registrarAvisoFallido({ aviso: "desconocido" });
    assert.equal(await total("m5.avisos.fallidos", { destino: "interno" }), antesAviso + 1);
    const antesIncons = await total("m5.integridad.inconsistencias");
    metricas.registrarInconsistencia({ tipo: "inventado" });
    assert.equal(await total("m5.integridad.inconsistencias"), antesIncons);
  });
});

describe("métricas: se registran en los flujos", { skip: omitir }, () => {
  test("aceptación: solo cuentan las derrotas por competencia (409/410), no la ganadora ni la repetición", async () => {
    const m = escenarioConOfertas(2);
    const filtro = { motivo: "ya_asignada" };
    const antes = await total("m5.aceptaciones.rechazadas", filtro);

    const gana = await procesarAceptacion({ ofertaId: "of-1", conductorId: "cond-1" }, m.deps);
    const repite = await procesarAceptacion({ ofertaId: "of-1", conductorId: "cond-1" }, m.deps);
    assert.equal(gana.resultado, "asignada");
    assert.equal(repite.repetida, true);
    assert.equal(await total("m5.aceptaciones.rechazadas", filtro), antes, "ni la ganadora ni la repetición cuentan");

    const pierde = await procesarAceptacion({ ofertaId: "of-2", conductorId: "cond-2" }, m.deps);
    assert.equal(pierde.resultado, "solicitud_no_disponible");
    assert.equal(await total("m5.aceptaciones.rechazadas", filtro), antes + 1);

    await procesarAceptacion({ ofertaId: "nada", conductorId: "cond-2" }, m.deps); // 404: no es competencia
    assert.equal(await total("m5.aceptaciones.rechazadas", filtro), antes + 1);
  });

  test("tiempo hasta la primera oferta: se registra una sola vez por solicitud, no por tanda", async () => {
    const m = mundo(7);
    const antes = await total("m5.solicitud.tiempo_primera_oferta");

    const r = await iniciarDespacho({ solicitud }, m.deps);
    assert.equal(r.tanda.resultado, "enviada");
    assert.equal(await total("m5.solicitud.tiempo_primera_oferta"), antes + 1);

    const punto = (await metrica("m5.solicitud.tiempo_primera_oferta")).dataPoints.find(
      (dp) => dp.attributes.origen === "inmediata" && dp.attributes.tipo_vehiculo === "auto"
    );
    assert.ok(punto, "con origen y tipo de vehículo");
    assert.ok(punto.value.sum >= 4, "la solicitud se creó 4 s antes de la primera tanda");

    m.fijarReloj(en(20));
    const segunda = await enviarTanda({ solicitudId: "sol-1" }, m.deps);
    assert.equal(segunda.resultado, "enviada");
    assert.equal(await total("m5.solicitud.tiempo_primera_oferta"), antes + 1, "la segunda tanda no suma");
  });

  test("si M3 no recibe la primera tanda: aviso fallido a m3 y todavía no hay primera oferta", async () => {
    const m = mundo(4);
    m.espias.fallar.enviarOfertas = true;
    const primeraAntes = await total("m5.solicitud.tiempo_primera_oferta");
    const m3Antes = await total("m5.avisos.fallidos", { destino: "m3" });

    const r = await iniciarDespacho({ solicitud }, m.deps);
    assert.equal(r.tanda.resultado, "enviada_con_error");
    assert.equal(await total("m5.avisos.fallidos", { destino: "m3" }), m3Antes + 1);
    assert.equal(await total("m5.solicitud.tiempo_primera_oferta"), primeraAntes);
  });

  test("si M4 falla al reservar: un aviso fallido a m4 por conductor", async () => {
    const m = mundo(5);
    m.espias.fallar.reservarIds.push("c1", "c2");
    const antes = await total("m5.avisos.fallidos", { destino: "m4" });
    await iniciarDespacho({ solicitud }, m.deps);
    assert.equal(await total("m5.avisos.fallidos", { destino: "m4" }), antes + 2);
  });

  test("avisos posteriores a la asignación: Redis caído suma a redis", async () => {
    const m = escenarioConOfertas(2);
    m.espias.fallar.cache = true;
    const antes = await total("m5.avisos.fallidos", { destino: "redis" });
    const r = await procesarAceptacion({ ofertaId: "of-1", conductorId: "cond-1" }, m.deps);
    assert.deepEqual(r.avisosFallidos, ["cacheOfertas"]);
    assert.equal(await total("m5.avisos.fallidos", { destino: "redis" }), antes + 1);
  });

  test("inconsistencia: reservado en M4 pero ausente de la lista guardada", async () => {
    const m = crearMundo({ solicitudes: [{ ...solicitud, estado: EstadoSolicitud.BUSCANDO }], ahora: AHORA });
    m.deps.logger = logger;
    const filtro = { tipo: "reserva_sin_candidato" };
    const antes = await total("m5.integridad.inconsistencias", filtro);

    await reservarConductores({ solicitudId: "sol-1", candidatos: [{ conductorId: "fantasma" }] }, m.deps);
    assert.equal(await total("m5.integridad.inconsistencias", filtro), antes + 1);
  });
});

describe("métricas: sin el paquete de OpenTelemetry", () => {
  test("el módulo carga y todas las funciones siguen andando como si nada", () => {
    const raiz = path.resolve(__dirname, "..", "..");
    const script = `
      const Module = require("node:module");
      const cargar = Module._load;
      Module._load = function (pedido, ...resto) {
        if (pedido.startsWith("@opentelemetry/")) throw Object.assign(new Error("no instalado"), { code: "MODULE_NOT_FOUND" });
        return cargar.call(this, pedido, ...resto);
      };
      const m = require(${JSON.stringify(path.join(raiz, "src", "comun", "metricas.js"))});
      m.registrarSolicitudCreada({ origen: "inmediata", tipoVehiculo: "AUTO" });
      m.registrarSolicitudCerrada({ resultado: "asignada" });
      m.registrarTiempoAsignacion({ segundos: 1 });
      m.registrarTiempoPrimeraOferta({ segundos: 1 });
      m.registrarOfertasFinalizadas({ resultado: "aceptada" });
      m.registrarAceptacionRechazada({ resultado: "oferta_no_vigente" });
      m.registrarInconsistencia({ tipo: "reserva_sin_candidato" });
      m.registrarAvisoFallido({ aviso: "cacheOfertas" });
      m.registrarFuenteEnCurso(async () => 1);
      console.log(JSON.stringify({ otelDisponible: m.otelDisponible }));
    `;
    const salida = execFileSync(process.execPath, ["-e", script], { encoding: "utf8" });
    assert.deepEqual(JSON.parse(salida.trim()), { otelDisponible: false });
  });
});
