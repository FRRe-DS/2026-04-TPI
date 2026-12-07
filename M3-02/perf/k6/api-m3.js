import http from "k6/http";
import exec from "k6/execution";
import { check, fail } from "k6";
import { Counter, Rate, Trend } from "k6/metrics";

// Metricas especificas por operacion de M3 (Grupo 02 - homologadas 1:1 con Grupo 15).
export const m3ListarMs = new Trend("m3_listar_duration", true);
export const m3ConsultarEstadoMs = new Trend("m3_consultar_estado_duration", true);
export const m3ObtenerConductorMs = new Trend("m3_obtener_conductor_duration", true);
export const m3AltaConductorMs = new Trend("m3_alta_conductor_duration", true);
export const m3ActualizarEstadoMs = new Trend("m3_actualizar_estado_duration", true);

export const m3OpsGet = new Counter("m3_ops_get");
export const m3OpsPatch = new Counter("m3_ops_patch");
export const m3OpsPost = new Counter("m3_ops_post");

export const m3Errores429 = new Counter("m3_http_429_rate_limit");
export const m3Errores5xx = new Counter("m3_http_5xx_servidor");
export const m3FlujoExitoso = new Rate("m3_flujo_exitoso");

function registrarCodigosEstado(respuesta) {
  if (respuesta.status === 429) {
    m3Errores429.add(1);
  } else if (respuesta.status >= 500 || respuesta.status === 0) {
    m3Errores5xx.add(1);
  }
}

export function generarSujetoUnico(offset, indice = null) {
  const secuencial =
    indice !== null ? `pool-${indice}` : `vu${exec.vu.idInTest}-it${exec.scenario.iterationInTest}`;
  return `k6-m3-${offset}-${secuencial}`;
}

/**
 * Crea en setup() un pool de 20 conductores sinteticos propios para que las
 * escrituras PATCH no modifiquen conductores del seed ni contiendan sobre una sola fila.
 */
export function crearPoolSintetico(cfg, token, offset, cantidad = 20) {
  const headersJson = {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  };
  const ids = [];

  for (let i = 0; i < cantidad; i += 1) {
    const subject = generarSujetoUnico(offset, i);
    const cuerpo = JSON.stringify({
      identitySubject: subject,
      name: `Pool K6_${i}`,
    });

    const respuesta = http.post(`${cfg.apiBaseUrl}/drivers`, cuerpo, {
      headers: headersJson,
      tags: { name: "SETUP POST /api/v1/drivers" },
      timeout: "15s",
    });

    if (respuesta.status !== 201) {
      fail(
        `No se pudo crear el pool sintetico en setup() (${respuesta.status}): ${respuesta.body}`
      );
    }

    const id = respuesta.json("id");
    if (!id) {
      fail("POST /drivers en setup() respondio 201 sin campo id.");
    }
    ids.push(id);
  }

  return ids;
}

/**
 * Verifica si el conductor del seed existe; si la base no tiene seed cargado,
 * utiliza el primer conductor del pool sintetico para evitar falsos 404.
 */
export function resolverSeedConductorId(cfg, token, poolConductores) {
  const res = http.get(`${cfg.apiBaseUrl}/conductores/${cfg.seedConductorId}/estado`, {
    headers: { Authorization: `Bearer ${token}` },
    tags: { name: "SETUP GET /api/v1/conductores/{id}/estado" },
    timeout: "10s",
  });
  if (res.status === 200) {
    return cfg.seedConductorId;
  }
  return poolConductores[0];
}

/**
 * Ejecuta una operacion ponderada segun el mix acordado entre ambos grupos:
 * - 70 % consulta (GET): 35 % estado seed, 20 % detalle puntual, 15 % listado filtrado
 * - 20 % cambio de estado (PATCH): alterna CONECTADO/DESCONECTADO sobre el pool sintetico
 * - 10 % alta (POST): nuevo conductor con identitySubject unico
 */
export function ejecutarFlujoM3(cfg, token, offset, poolConductores, seedId) {
  const headersAuth = {
    Authorization: `Bearer ${token}`,
  };
  const headersJson = {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  };

  const r = Math.random();
  let ok = false;

  if (r < 0.7) {
    m3OpsGet.add(1);
    if (r < 0.35) {
      // 35 %: Consulta operativa de estado (equivalente a M4)
      const res = http.get(`${cfg.apiBaseUrl}/conductores/${seedId}/estado`, {
        headers: headersAuth,
        tags: { name: "GET /api/v1/conductores/{id}/estado" },
        timeout: "15s",
      });
      m3ConsultarEstadoMs.add(res.timings.duration);
      registrarCodigosEstado(res);
      ok = check(res, { "GET /conductores/{id}/estado -> 200": (x) => x.status === 200 });
    } else if (r < 0.55) {
      // 20 %: Consulta puntual de un conductor del pool sintetico
      const idObjetivo = poolConductores[exec.vu.idInTest % poolConductores.length];
      const res = http.get(`${cfg.apiBaseUrl}/conductores/${idObjetivo}`, {
        headers: headersAuth,
        tags: { name: "GET /api/v1/conductores/{id}" },
        timeout: "15s",
      });
      m3ObtenerConductorMs.add(res.timings.duration);
      registrarCodigosEstado(res);
      ok = check(res, { "GET /conductores/{id} -> 200": (x) => x.status === 200 });
    } else {
      // 15 %: Listado filtrado de conductores habilitados y disponibles
      const res = http.get(
        `${cfg.apiBaseUrl}/conductores?estado=DISPONIBLE&habilitado=true`,
        {
          headers: headersAuth,
          tags: { name: "GET /api/v1/conductores?estado=DISPONIBLE&habilitado=true" },
          timeout: "15s",
        }
      );
      m3ListarMs.add(res.timings.duration);
      registrarCodigosEstado(res);
      ok = check(res, { "GET /conductores (disponibles) -> 200": (x) => x.status === 200 });
    }
  } else if (r < 0.9) {
    // 20 %: Cambio de estado operativo sobre un conductor del pool sintetico
    m3OpsPatch.add(1);
    const idObjetivo = poolConductores[exec.vu.idInTest % poolConductores.length];
    const nuevoEstado =
      exec.scenario.iterationInTest % 2 === 0 ? "CONECTADO" : "DESCONECTADO";

    const res = http.patch(
      `${cfg.apiBaseUrl}/conductores/${idObjetivo}/estado`,
      JSON.stringify({ estado: nuevoEstado }),
      {
        headers: headersJson,
        tags: { name: "PATCH /api/v1/conductores/{id}/estado" },
        timeout: "15s",
      }
    );
    m3ActualizarEstadoMs.add(res.timings.duration);
    registrarCodigosEstado(res);
    ok = check(res, { "PATCH /conductores/{id}/estado -> 200": (x) => x.status === 200 });
  } else {
    // 10 %: Alta de conductor con identidad unica
    m3OpsPost.add(1);
    const subject = generarSujetoUnico(offset);
    const cuerpoAlta = JSON.stringify({
      identitySubject: subject,
      name: `Carga ${subject}`,
    });

    const res = http.post(`${cfg.apiBaseUrl}/drivers`, cuerpoAlta, {
      headers: headersJson,
      tags: { name: "POST /api/v1/drivers" },
      timeout: "15s",
    });
    m3AltaConductorMs.add(res.timings.duration);
    registrarCodigosEstado(res);

    let idCreado = null;
    if (res.status === 201) {
      try {
        idCreado = res.json("id");
      } catch (_) {
        idCreado = null;
      }
    }
    ok = check(res, {
      "POST /drivers -> 201 con UUID": (x) => x.status === 201 && Boolean(idCreado),
    });
  }

  m3FlujoExitoso.add(ok);
}
