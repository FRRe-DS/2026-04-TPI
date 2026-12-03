const { describe, test } = require("node:test");
const assert = require("node:assert/strict");

const { crearNotificaciones } = require("../../src/asignacion");

describe("Avisos a M3, M4 y M6 (contrato v1.5.3)", () => {
  const rutas = {
    m3EnviarOfertas: () => "/m3/lotes",
    m6ConductorAsignado: () => "/m6/trips",
    m4ReservarConductor: () => "/m4/reserva",
    m4LiberarConductor: () => "/m4/liberacion",
  };
  const vacio = { post: async () => ({ id: "trip-1" }) };
  const crear = (clientes = {}) => crearNotificaciones({ clienteM3: vacio, clienteM4: vacio, clienteM6: vacio, rutas, ...clientes });
  const solBase = {
    solicitudId: "s1",
    clienteId: "cli-1",
    origen: { latitud: -27.45, longitud: -58.98 },
    destino: { latitud: -27.47, longitud: -58.83 },
    tipoVehiculo: "AUTO",
  };

  test("manda claves de idempotencia estables por aviso", async () => {
    const reqs = [];
    const falso = (nom) => ({
      post: async (ruta, cuerpo, op) => {
        reqs.push({ nom, ruta, cuerpo, clave: op.claveIdempotencia });
        return { id: "trip-1" };
      },
    });
    const notif = crear({ clienteM4: falso("m4"), clienteM6: falso("m6") });
    await notif.conductorAsignado({ solicitudId: "s1", conductorId: "c1", ofertaId: "o1", solicitud: solBase, vehiculoId: "veh-1" });
    await notif.liberarConductores([{ solicitudId: "s1", conductorId: "c2" }]);
    assert.deepEqual(reqs.map((l) => [l.nom, l.ruta, l.clave]), [
      ["m6", "/m6/trips", "viaje:s1"],
      ["m4", "/m4/liberacion", "liberar:s1:c2"],
    ]);
  });

  test("hacia M4 la liberación lleva solicitud_id y estado_temporal LIBERADO, de a uno", async () => {
    const reqs = [];
    const notif = crear({ clienteM4: { post: async (ruta, cuerpo) => { reqs.push(cuerpo); } } });
    const lib = await notif.liberarConductores([
      { solicitudId: "s1", conductorId: "c2" },
      { solicitudId: "s1", conductorId: "c5" },
    ]);
    assert.deepEqual(lib, ["c2", "c5"]);
    assert.deepEqual(reqs, [
      { solicitud_id: "s1", estado_temporal: "LIBERADO" },
      { solicitud_id: "s1", estado_temporal: "LIBERADO" },
    ]);
  });

  describe("reserva de un conductor en M4 (antes de ofertarle)", () => {
    test("hacia M4 viaja solicitud_id y estado_temporal RESERVADO, con una clave de idempotencia estable", async () => {
      const reqs = [];
      const notif = crear({ clienteM4: { post: async (ruta, cuerpo, op) => { reqs.push({ ruta, cuerpo, clave: op.claveIdempotencia }); } } });
      assert.equal(await notif.reservarConductor({ solicitudId: "s1", conductorId: "c1" }), true);
      assert.deepEqual(reqs, [{ ruta: "/m4/reserva", cuerpo: { solicitud_id: "s1", estado_temporal: "RESERVADO" }, clave: "reservar:s1:c1" }]);
    });

    test("409 de M4 (otra solicitud lo reservó antes) = no reservado, sin lanzar error", async () => {
      const notif = crear({ clienteM4: { post: async () => { throw Object.assign(new Error("Respuesta 409"), { estado: 409 }); } } });
      assert.equal(await notif.reservarConductor({ solicitudId: "s1", conductorId: "c1" }), false);
    });

    test("cualquier otro error de M4 se lanza (quien llama decide)", async () => {
      const notif = crear({ clienteM4: { post: async () => { throw Object.assign(new Error("Respuesta 503"), { estado: 503 }); } } });
      await assert.rejects(() => notif.reservarConductor({ solicitudId: "s1", conductorId: "c1" }), /503/);
    });
  });

  test("a M4 no se le avisa la aceptación del conductor (se da solo a M3)", () => {
    assert.equal(crear().conductorSeleccionado, undefined);
  });

  test("si falla con alguno, el error indica cuáles SÍ se liberaron", async () => {
    let llamadas = 0;
    const clienteM4 = { post: async () => { llamadas += 1; if (llamadas === 2) throw new Error("M4 caído"); } };
    await assert.rejects(
      () => crear({ clienteM4 }).liberarConductores([
        { solicitudId: "s", conductorId: "c1" },
        { solicitudId: "s", conductorId: "c2" },
      ]),
      (err) => /1 de 2/.test(err.message) && JSON.stringify(err.liberados) === JSON.stringify(["c1"])
    );
  });

  describe("envío de ofertas a M3", () => {
    const dto = {
      solicitudId: "s1",
      ofertas: [{ ofertaId: "o1", conductorId: "c1" }, { ofertaId: "o2", conductorId: "c2" }],
      origen: { latitud: -27.45, longitud: -58.98 },
      destino: { latitud: -27.47, longitud: -58.83 },
      tipoVehiculo: "AUTO",
      venceEn: new Date("2026-10-20T12:05:00Z"),
    };

    test("una sola llamada por tanda, con el lote en snake_case", async () => {
      const reqs = [];
      const notif = crear({ clienteM3: { post: async (ruta, cuerpo, op) => { reqs.push({ ruta, cuerpo, clave: op.claveIdempotencia }); } } });
      await notif.enviarOfertas(dto);
      assert.equal(reqs.length, 1);
      assert.equal(reqs[0].ruta, "/m3/lotes");
      assert.deepEqual(reqs[0].cuerpo, {
        solicitud_id: "s1",
        origen_latitud: -27.45,
        origen_longitud: -58.98,
        destino_latitud: -27.47,
        destino_longitud: -58.83,
        tipo_vehiculo: "AUTO",
        ofertas: [{ oferta_id: "o1", conductor_id: "c1" }, { oferta_id: "o2", conductor_id: "c2" }],
        vence_en: "2026-10-20T12:05:00.000Z",
      });
    });

    test("repetir el envío (aunque cambie el orden) usa la misma clave de idempotencia del lote", async () => {
      const clv1 = [];
      const clv2 = [];
      const n1 = crear({ clienteM3: { post: async (_r, _c, op) => { clv1.push(op.claveIdempotencia); } } });
      const n2 = crear({ clienteM3: { post: async (_r, _c, op) => { clv2.push(op.claveIdempotencia); } } });
      await n1.enviarOfertas(dto);
      await n2.enviarOfertas({ ...dto, ofertas: [...dto.ofertas].reverse() });
      assert.equal(clv1.length, 1);
      assert.deepEqual(clv1, clv2);
    });

    test("sin ofertas no se llama a M3; si M3 falla, el error le llega a quien envía (para reintentar)", async () => {
      let cant = 0;
      const notif = crear({ clienteM3: { post: async () => { cant += 1; throw new Error("M3 caído"); } } });
      await assert.rejects(() => notif.enviarOfertas({ ...dto, ofertas: [] }), /No hay ofertas/);
      assert.equal(cant, 0);
      await assert.rejects(() => notif.enviarOfertas(dto), /M3 caído/);
    });
  });

  describe("alta del viaje en M6", () => {
    const completo = (extra = {}) => ({ solicitudId: "s1", conductorId: "c1", solicitud: { ...solBase, reservaId: "r1" }, ...extra });

    test("el cuerpo usa el solicitud_id como requestId y el tipo de vehículo de M6", async () => {
      const reqs = [];
      const notif = crear({
        clienteM6: { post: async (ruta, cuerpo) => { reqs.push({ ruta, cuerpo }); return { id: "trip-9" }; } },
        obtenerVehiculoConductor: async () => ({ vehiculoId: "veh-7" }),
      });
      assert.equal(await notif.conductorAsignado(completo()), "trip-9");
      assert.deepEqual(reqs[0].cuerpo, {
        requestId: "s1",
        reservationId: "r1",
        clientId: "cli-1",
        driverId: "c1",
        vehicleId: "veh-7",
        vehicleType: "CAR",
        originLatitude: -27.45,
        originLongitude: -58.98,
        destinationLatitude: -27.47,
        destinationLongitude: -58.83,
      });
    });

    test("MOTO viaja como MOTORCYCLE", async () => {
      const reqs = [];
      const notif = crear({ clienteM6: { post: async (_r, cuerpo) => { reqs.push(cuerpo); return { id: "t" }; } } });
      await notif.conductorAsignado(completo({ vehiculoId: "v", solicitud: { ...solBase, tipoVehiculo: "MOTO" } }));
      assert.equal(reqs[0].vehicleType, "MOTORCYCLE");
    });

    test("si M3 no informa el vehículo o falla, se registra ERROR_INTEGRACION (m3) y se relanza", async () => {
      const errores = [];
      const notif = crear({
        obtenerVehiculoConductor: async () => { throw new Error("M3 caído"); },
        registrarErrorIntegracion: async (d) => { errores.push(d); },
      });
      await assert.rejects(() => notif.conductorAsignado(completo()), /M3 caído/);
      assert.equal(errores.length, 1);
      assert.equal(errores[0].destino, "m3");
      assert.equal(errores[0].solicitudId, "s1");
    });

    test("un 409 de M6 es terminal: noReintentar y queda registrado como no reintentable", async () => {
      const errores = [];
      const notif = crear({
        clienteM6: { post: async () => { throw Object.assign(new Error("Respuesta 409"), { estado: 409 }); } },
        registrarErrorIntegracion: async (d) => { errores.push(d); },
      });
      await assert.rejects(
        () => notif.conductorAsignado(completo({ vehiculoId: "v" })),
        (err) => err.noReintentar === true
      );
      assert.equal(errores[0].destino, "m6");
      assert.equal(errores[0].noReintentar, true);
    });

    test("un fallo de M6 reintentable no marca noReintentar", async () => {
      const notif = crear({ clienteM6: { post: async () => { throw Object.assign(new Error("Respuesta 503"), { estado: 503 }); } } });
      await assert.rejects(
        () => notif.conductorAsignado(completo({ vehiculoId: "v" })),
        (err) => !err.noReintentar
      );
    });

    test("registra VIAJE_CREADO con el id que devolvió M6", async () => {
      const eventos = [];
      const notif = crear({
        clienteM6: { post: async () => ({ id: "trip-9" }) },
        obtenerVehiculoConductor: async () => ({ vehiculoId: "veh-7" }),
        solicitudes: { actualizarViajeM6: async () => ({ count: 1 }) },
        registrarViajeCreado: async (datos) => { eventos.push(datos); },
      });
      assert.equal(await notif.conductorAsignado(completo()), "trip-9");
      assert.deepEqual(eventos, [{ solicitudId: "s1", conductorId: "c1", viajeId: "trip-9" }]);
    });

    test("un reintento de M6 con el mismo viaje ya guardado no vuelve a registrar el evento", async () => {
      const eventos = [];
      const notif = crear({
        clienteM6: { post: async () => ({ id: "trip-9" }) },
        obtenerVehiculoConductor: async () => ({ vehiculoId: "veh-7" }),
        solicitudes: {
          actualizarViajeM6: async () => ({ count: 0 }),
          obtenerDatosViaje: async () => ({ viajeId: "trip-9" }),
        },
        registrarViajeCreado: async (datos) => { eventos.push(datos); },
      });
      assert.equal(await notif.conductorAsignado(completo()), "trip-9");
      assert.equal(eventos.length, 0);
    });

    test("un count 0 con otro viaje sí se considera fallo de persistencia", async () => {
      const notif = crear({
        clienteM6: { post: async () => ({ id: "trip-9" }) },
        obtenerVehiculoConductor: async () => ({ vehiculoId: "veh-7" }),
        solicitudes: {
          actualizarViajeM6: async () => ({ count: 0 }),
          obtenerDatosViaje: async () => ({ viajeId: "trip-anterior" }),
        },
      });
      await assert.rejects(() => notif.conductorAsignado(completo()), /No se pudo guardar el viaje/);
    });

    test("ya no encola eventos para M8 al asignar (M8 se avisa en la aceptación)", async () => {
      assert.equal(crear().encolarEventosM8, undefined);
    });
  });

  test("no se puede crear sin las rutas acordadas (no hay rutas inventadas)", () => {
    assert.throws(() => crearNotificaciones({ clienteM3: {}, clienteM4: {}, clienteM6: {}, rutas: {} }), /rutas acordadas/);
    assert.throws(() => crearNotificaciones({ clienteM4: {}, clienteM6: {}, rutas }), /clienteM3/);
  });
});
