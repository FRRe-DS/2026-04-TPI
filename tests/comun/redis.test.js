const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const { crearClienteRedis, crearCacheOfertas, crearBloqueoDespacho } = require("../../src/comun/redis");

function crearRedisFalso() {
  const store = new Map();
  return {
    store,
    async get(clave) {
      return store.has(clave) ? store.get(clave).valor : null;
    },
    async set(clave, valor, { ttlMs, ttlSegundos, nx } = {}) {
      if (nx && store.has(clave)) return null;
      store.set(clave, { valor, ttlMs, ttlSegundos });
      return "OK";
    },
    async del(claves) {
      const lista = Array.isArray(claves) ? claves : [claves];
      let borradas = 0;
      for (const c of lista) {
        if (store.delete(c)) borradas += 1;
      }
      return borradas;
    },
    async liberarLock(clave, token) {
      const actual = store.get(clave);
      if (actual && actual.valor === token) {
        store.delete(clave);
        return 1;
      }
      return 0;
    },
  };
}

describe("Redis — caché de ofertas (R-03) y bloqueo distribuido de despacho (R-04)", () => {
  test("crearCacheOfertas guarda, obtiene y elimina ofertas en Redis con prefijo y TTL", async () => {
    const redis = crearRedisFalso();
    const cache = crearCacheOfertas({ redis, ttlSegundos: 120 });

    await cache.guardar("of-1", { estado: "pendiente" });
    await cache.guardar("of-2", { estado: "pendiente" });

    assert.deepEqual(await cache.obtener("of-1"), { estado: "pendiente" });
    assert.equal(redis.store.get("m5:oferta:of-1").ttlSegundos, 120);

    await cache.eliminar(["of-1", "of-2"]);
    assert.equal(await cache.obtener("of-1"), null);
    assert.equal(await cache.obtener("of-2"), null);
  });

  test("crearCacheOfertas usa caché en memoria con TTL cuando Redis no está configurado y no falla si Redis cae", async () => {
    let tiempo = 1000;
    const cacheMem = crearCacheOfertas({ ttlSegundos: 10, ahora: () => tiempo });
    await cacheMem.guardar("of-mem", { ok: true });
    assert.deepEqual(await cacheMem.obtener("of-mem"), { ok: true });
    tiempo += 10_000;
    assert.equal(await cacheMem.obtener("of-mem"), null);

    const redisCaido = {
      del: async () => { throw new Error("ECONNREFUSED"); },
    };
    const cacheResiliente = crearCacheOfertas({ redis: redisCaido });
    await assert.doesNotReject(() => cacheResiliente.eliminar(["of-x"]));
  });

  test("crearBloqueoDespacho garantiza exclusión mutua entre réplicas y liberación segura por token", async () => {
    const redis = crearRedisFalso();
    const replicaA = crearBloqueoDespacho({ redis, ttlMs: 15_000 });
    const replicaB = crearBloqueoDespacho({ redis, ttlMs: 15_000 });

    const tokenA = await replicaA.adquirir("sol-1");
    assert.ok(tokenA);
    assert.equal(redis.store.get("m5:lock:despacho:sol-1").ttlMs, 15_000);

    // Otra réplica no puede adquirir mientras el lock esté tomado
    const tokenB = await replicaB.adquirir("sol-1");
    assert.equal(tokenB, null);

    // Liberar con un token ajeno no borra el lock
    await replicaB.liberar("sol-1", "token-ajeno");
    assert.equal(await replicaB.adquirir("sol-1"), null);

    // El dueño libera y entonces replicaB puede adquirir
    await replicaA.liberar("sol-1", tokenA);
    const tokenB2 = await replicaB.adquirir("sol-1");
    assert.ok(tokenB2);
  });

  test("crearClienteRedis delega comandos al SDK y maneja cierre", async () => {
    const llamadas = [];
    const sdkFalso = {
      isOpen: false,
      on() {},
      async connect() { this.isOpen = true; llamadas.push("connect"); },
      async set(k, v, opts) { llamadas.push(["set", k, v, opts]); return "OK"; },
      async get(k) { llamadas.push(["get", k]); return "v"; },
      async del(ks) { llamadas.push(["del", ks]); return ks.length; },
      async eval(script, opts) { llamadas.push(["eval", opts]); return 1; },
      async ping() { return "PONG"; },
      async quit() { this.isOpen = false; llamadas.push("quit"); },
    };

    const cliente = crearClienteRedis({ url: "redis://localhost:6379", crearSdk: () => sdkFalso });
    assert.equal(await cliente.set("k", "v", { ttlMs: 5000, nx: true }), "OK");
    assert.equal(await cliente.get("k"), "v");
    assert.equal(await cliente.del(["k"]), 1);
    assert.equal(await cliente.liberarLock("k", "tok"), 1);
    assert.equal(await cliente.ping(), "PONG");
    await cliente.cerrar();

    assert.equal(llamadas[0], "connect");
    assert.deepEqual(llamadas[1], ["set", "k", "v", { PX: 5000, NX: true }]);
    assert.equal(llamadas.at(-1), "quit");
  });
});
