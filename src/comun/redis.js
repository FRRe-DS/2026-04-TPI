const crypto = require("node:crypto");

const PREFIJO_OFERTA = "m5:oferta:";
const PREFIJO_LOCK_DESPACHO = "m5:lock:despacho:";
const SCRIPT_LIBERAR_LOCK =
  'if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end';

/**
 * Crea un cliente Redis tolerante a desconexiones usando el paquete `redis`.
 */
function crearClienteRedis({ url, logger, crearSdk } = {}) {
  if (!url) throw new Error("crearClienteRedis: falta url");
  const factory = crearSdk || (() => require("redis").createClient({
    url,
    socket: {
      reconnectStrategy: (intentos) => Math.min(intentos * 200, 3000),
    },
  }));
  const cliente = factory(url);
  cliente.on?.("error", (err) => {
    logger?.warn({ err }, "error en cliente Redis");
  });

  let conectando = null;
  async function asegurarConexion() {
    if (cliente.isOpen) return cliente;
    if (!conectando) {
      conectando = Promise.resolve(cliente.connect()).finally(() => {
        conectando = null;
      });
    }
    await conectando;
    return cliente;
  }

  return {
    async conectar() {
      return asegurarConexion();
    },
    async get(clave) {
      const c = await asegurarConexion();
      return c.get(clave);
    },
    async set(clave, valor, { ttlMs, ttlSegundos, nx = false } = {}) {
      const c = await asegurarConexion();
      const opciones = {};
      if (Number.isFinite(ttlMs) && ttlMs > 0) opciones.PX = Math.trunc(ttlMs);
      else if (Number.isFinite(ttlSegundos) && ttlSegundos > 0) opciones.EX = Math.trunc(ttlSegundos);
      if (nx) opciones.NX = true;
      return c.set(clave, valor, opciones);
    },
    async del(claves) {
      const lista = Array.isArray(claves) ? claves.filter(Boolean) : [claves].filter(Boolean);
      if (lista.length === 0) return 0;
      const c = await asegurarConexion();
      return c.del(lista);
    },
    async liberarLock(clave, token) {
      const c = await asegurarConexion();
      return c.eval(SCRIPT_LIBERAR_LOCK, { keys: [clave], arguments: [token] });
    },
    async ping() {
      const c = await asegurarConexion();
      return c.ping();
    },
    async cerrar() {
      if (cliente.isOpen) {
        await cliente.quit();
      }
    },
  };
}

/**
 * Implementa el puerto `cacheOfertas` (RNF-11) respaldado por Redis con TTL,
 * o un Map en memoria con TTL cuando Redis no está configurado.
 */
function crearCacheOfertas({ redis = null, ttlSegundos = 300, logger, ahora = () => Date.now() } = {}) {
  const memoria = new Map();
  const claveDe = (ofertaId) => `${PREFIJO_OFERTA}${ofertaId}`;

  return {
    async guardar(ofertaId, valor, ttl = ttlSegundos) {
      if (!ofertaId) return;
      const serializado = typeof valor === "string" ? valor : JSON.stringify(valor);
      if (redis) {
        try {
          await redis.set(claveDe(ofertaId), serializado, { ttlSegundos: ttl });
          return;
        } catch (err) {
          logger?.warn({ err, ofertaId }, "no se pudo guardar oferta en Redis");
        }
      }
      memoria.set(ofertaId, { valor: serializado, expiraEn: ahora() + ttl * 1000 });
    },

    async obtener(ofertaId) {
      if (!ofertaId) return null;
      if (redis) {
        try {
          const raw = await redis.get(claveDe(ofertaId));
          if (raw == null) return null;
          try { return JSON.parse(raw); } catch { return raw; }
        } catch (err) {
          logger?.warn({ err, ofertaId }, "no se pudo leer oferta de Redis");
        }
      }
      const entrada = memoria.get(ofertaId);
      if (!entrada) return null;
      if (entrada.expiraEn <= ahora()) {
        memoria.delete(ofertaId);
        return null;
      }
      try { return JSON.parse(entrada.valor); } catch { return entrada.valor; }
    },

    async eliminar(ofertaIds = []) {
      const ids = (Array.isArray(ofertaIds) ? ofertaIds : [ofertaIds]).filter(Boolean);
      if (ids.length === 0) return;
      for (const id of ids) memoria.delete(id);
      if (!redis) return;
      try {
        await redis.del(ids.map(claveDe));
      } catch (err) {
        logger?.warn({ err, cantidad: ids.length }, "no se pudo invalidar ofertas en Redis");
      }
    },
  };
}

/**
 * Bloqueo distribuido por solicitudId para evitar despachos duplicados entre réplicas (R-04).
 * Usa SET NX PX en Redis con fallback en memoria si Redis no está disponible.
 */
function crearBloqueoDespacho({ redis = null, ttlMs = 30_000, logger, ahora = () => Date.now() } = {}) {
  const local = new Map();
  const claveDe = (solicitudId) => `${PREFIJO_LOCK_DESPACHO}${solicitudId}`;

  function adquirirLocal(solicitudId, token) {
    const actual = local.get(solicitudId);
    if (actual && actual.expiraEn > ahora()) return null;
    local.set(solicitudId, { token, expiraEn: ahora() + ttlMs });
    return token;
  }

  return {
    async adquirir(solicitudId) {
      if (!solicitudId) return null;
      const token = crypto.randomUUID();
      if (redis) {
        try {
          const ok = await redis.set(claveDe(solicitudId), token, { ttlMs, nx: true });
          return ok ? token : null;
        } catch (err) {
          logger?.warn({ err, solicitudId }, "falló bloqueo en Redis; usando bloqueo local");
        }
      }
      return adquirirLocal(solicitudId, token);
    },

    async liberar(solicitudId, token) {
      if (!solicitudId || !token) return;
      const actual = local.get(solicitudId);
      if (actual?.token === token) local.delete(solicitudId);
      if (!redis) return;
      try {
        await redis.liberarLock(claveDe(solicitudId), token);
      } catch (err) {
        logger?.warn({ err, solicitudId }, "no se pudo liberar bloqueo en Redis");
      }
    },
  };
}

module.exports = {
  crearClienteRedis,
  crearCacheOfertas,
  crearBloqueoDespacho,
};
