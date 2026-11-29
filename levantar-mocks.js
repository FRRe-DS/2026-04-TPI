const http = require("node:http");
const cry = require("node:crypto");

const kcUrl = "http://localhost:8081";
const rlm = "ds-2026-realm";
const m5Url = "http://127.0.0.1:3001";
const pendMap = new Map();

async function espKc() {
  for (let i = 0; i < 30; i++) {
    try {
      const r = await fetch(`${kcUrl}/realms/master`);
      if (r.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error("Keycloak no respondio en 8081");
}

async function reqJson(url, opt = {}) {
  const res = await fetch(url, opt);
  const txt = await res.text();
  let dat = null;
  try {
    dat = txt ? JSON.parse(txt) : null;
  } catch {
    dat = txt;
  }
  return { st: res.status, dat };
}

async function cfgKc() {
  await espKc();
  const admBody = new URLSearchParams({
    client_id: "admin-cli",
    username: "admin",
    password: "Admin123!",
    grant_type: "password"
  });
  const adm = await reqJson(`${kcUrl}/realms/master/protocol/openid-connect/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: admBody
  });
  if (adm.st !== 200 || !adm.dat?.access_token) {
    throw new Error("No se pudo autenticar en Keycloak master");
  }

  const hdr = {
    Authorization: `Bearer ${adm.dat.access_token}`,
    "Content-Type": "application/json"
  };

  let scRes = await reqJson(`${kcUrl}/admin/realms/${rlm}/client-scopes`, { headers: hdr });
  let scObj = Array.isArray(scRes.dat) ? scRes.dat.find((s) => s.name === "m5:offers:respond") : null;
  if (!scObj) {
    await reqJson(`${kcUrl}/admin/realms/${rlm}/client-scopes`, {
      method: "POST",
      headers: hdr,
      body: JSON.stringify({
        name: "m5:offers:respond",
        protocol: "openid-connect",
        attributes: { "include.in.token.scope": "true" }
      })
    });
    scRes = await reqJson(`${kcUrl}/admin/realms/${rlm}/client-scopes`, { headers: hdr });
    scObj = scRes.dat.find((s) => s.name === "m5:offers:respond");
  }

  let cliRes = await reqJson(`${kcUrl}/admin/realms/${rlm}/clients?clientId=m3-mock-client`, { headers: hdr });
  let cliObj = Array.isArray(cliRes.dat) ? cliRes.dat[0] : null;
  if (!cliObj) {
    await reqJson(`${kcUrl}/admin/realms/${rlm}/clients`, {
      method: "POST",
      headers: hdr,
      body: JSON.stringify({
        clientId: "m3-mock-client",
        enabled: true,
        protocol: "openid-connect",
        publicClient: false,
        serviceAccountsEnabled: true,
        secret: "m3-mock-secret"
      })
    });
    cliRes = await reqJson(`${kcUrl}/admin/realms/${rlm}/clients?clientId=m3-mock-client`, { headers: hdr });
    cliObj = cliRes.dat[0];
  }

  if (cliObj?.id && scObj?.id) {
    await reqJson(`${kcUrl}/admin/realms/${rlm}/clients/${cliObj.id}/default-client-scopes/${scObj.id}`, {
      method: "PUT",
      headers: hdr
    });
  }
}

async function tokM3() {
  const body = new URLSearchParams({
    grant_type: "client_credentials",
    client_id: "m3-mock-client",
    client_secret: "m3-mock-secret",
    scope: "m5:offers:respond"
  });
  const res = await reqJson(`${kcUrl}/realms/${rlm}/protocol/openid-connect/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body
  });
  if (res.st !== 200 || !res.dat?.access_token) {
    throw new Error("Fallo al obtener token M3 con scope m5:offers:respond");
  }
  return res.dat.access_token;
}

async function respOfertas(reqId) {
  const reg = pendMap.get(reqId);
  pendMap.delete(reqId);
  if (!reg || reg.lst.length === 0) return;

  try {
    const tok = await tokM3();
    await Promise.all(
      reg.lst.map(async (ofItm) => {
        const ans = await reqJson(`${m5Url}/api/v1/offers/${ofItm.offerId}/driver-response`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${tok}`,
            "Idempotency-Key": cry.randomUUID()
          },
          body: JSON.stringify({
            driverId: ofItm.driverId,
            decision: "ACCEPTED"
          })
        });
        console.log(`[M3 -> M5] Oferta ${ofItm.offerId} (${ofItm.driverId}) => HTTP ${ans.st}`, ans.dat);
      })
    );
  } catch (err) {
    console.error("[M3 -> M5] Error enviando respuesta:", err.message);
  }
}

const cfg = [
  {
    nom: "M2",
    prt: 8082,
    fn: (req, res) => {
      res.setHeader("Content-Type", "application/json");
      if (req.url.includes("/bloqueado")) {
        res.writeHead(200);
        res.end(JSON.stringify({ estado: "BLOQUEADO" }));
      } else if (req.url.includes("/no-encontrado")) {
        res.writeHead(404);
        res.end(JSON.stringify({ error: "Cliente no encontrado" }));
      } else {
        res.writeHead(200);
        res.end(JSON.stringify({ estado: "ACTIVO" }));
      }
    }
  },
  {
    nom: "M3",
    prt: 3003,
    fn: (req, res) => {
      res.setHeader("Content-Type", "application/json");
      if (req.method === "POST" && req.url.includes("/offers")) {
        let txt = "";
        req.on("data", (chk) => (txt += chk));
        req.on("end", () => {
          let ofDat = {};
          try {
            ofDat = JSON.parse(txt);
          } catch {}
          if (ofDat.offerId && ofDat.driverId && ofDat.requestId) {
            let reg = pendMap.get(ofDat.requestId);
            if (!reg) {
              reg = { lst: [], tmr: setTimeout(() => respOfertas(ofDat.requestId), 3000) };
              pendMap.set(ofDat.requestId, reg);
            }
            reg.lst.push(ofDat);
          }
          res.writeHead(201);
          res.end(JSON.stringify({ success: true, offerId: ofDat.offerId || "mock-offer-id" }));
        });
      } else if (req.url.includes("/dispatch-info")) {
        res.writeHead(200);
        res.end(JSON.stringify({ vehiculoId: "55555555-5555-4555-8555-555555555555", vehiculo_id: "55555555-5555-4555-8555-555555555555", tipoVehiculo: "AUTO", tipo_vehiculo: "AUTO" }));
      } else {
        res.writeHead(200);
        res.end(JSON.stringify({ ofertas: [], conductorId: "11111111-1111-4111-8111-111111111111", vehiculoId: "55555555-5555-4555-8555-555555555555", tipoVehiculo: "AUTO" }));
      }
    }
  },
  {
    nom: "M4",
    prt: 3004,
    fn: (req, res) => {
      res.setHeader("Content-Type", "application/json");
      if (req.method === "POST" && req.url.includes("/reserva")) {
        let txt = "";
        req.on("data", (chk) => (txt += chk));
        req.on("end", () => {
          if (txt.includes("conflicto-conductor")) {
            res.writeHead(409);
            res.end(JSON.stringify({ error: "Conductor ya reservado" }));
          } else {
            res.writeHead(200);
            res.end(JSON.stringify({ reservado: true }));
          }
        });
      } else if (req.method === "POST" && req.url.includes("/liberar")) {
        res.writeHead(200);
        res.end(JSON.stringify({ liberado: true }));
      } else if (req.url.includes("/cercanos")) {
        res.writeHead(200);
        res.end(JSON.stringify({
          conductores: [
            { conductor_id: "11111111-1111-4111-8111-111111111111", distancia_origen_km: 0.4, tipo_vehiculo: "AUTO" },
            { conductor_id: "22222222-2222-4222-8222-222222222222", distancia_origen_km: 0.7, tipo_vehiculo: "AUTO" },
            { conductor_id: "33333333-3333-4333-8333-333333333333", distancia_origen_km: 0.5, tipo_vehiculo: "MOTO" },
            { conductor_id: "44444444-4444-4444-8444-444444444444", distancia_origen_km: 0.8, tipo_vehiculo: "MOTO" }
          ]
        }));
      } else {
        res.writeHead(200);
        res.end(JSON.stringify({ distancia_estimada_km: 4.2, eta_minutos: 11 }));
      }
    }
  },
  {
    nom: "M6",
    prt: 3006,
    fn: (req, res) => {
      res.setHeader("Content-Type", "application/json");
      if (req.method === "POST") {
        res.writeHead(201);
        res.end(JSON.stringify({ id: cry.randomUUID() }));
      } else {
        res.writeHead(200);
        res.end(JSON.stringify({ status: "OK" }));
      }
    }
  },
  {
    nom: "M7",
    prt: 3007,
    fn: (req, res) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({
        moneda: "ARS",
        total_estimado: 2450.0,
        desglose: { total: 2450.0, tarifa_base: 1000.0, por_km: 1450.0 }
      }));
    }
  },
  {
    nom: "M8",
    prt: 8088,
    fn: (req, res) => {
      res.writeHead(201, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ recibido: true }));
    }
  },
  {
    nom: "M9",
    prt: 8089,
    fn: (req, res) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ reserva_id: "res-m9-001", estado: "ACTIVADA" }));
    }
  }
];

(async () => {
  cfg.forEach((itm) => {
    const srv = http.createServer(itm.fn);
    srv.on("error", (err) => {
      if (err.code === "EADDRINUSE") {
        console.log(`${itm.nom} ya estaba escuchando en http://127.0.0.1:${itm.prt}`);
      } else {
        console.error(`Error en ${itm.nom}:`, err.message);
      }
    });
    srv.listen(itm.prt, "127.0.0.1", () => {
      console.log(`${itm.nom} escuchando en http://127.0.0.1:${itm.prt}`);
    });
  });

  try {
    await cfgKc();
    console.log("Keycloak configurado con scope m5:offers:respond");
  } catch (err) {
    console.warn("Aviso Keycloak:", err.message);
  }
})();

