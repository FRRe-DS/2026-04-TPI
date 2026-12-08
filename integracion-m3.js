// Integración de M3 real (carpeta M3-02, Conductores y Vehículos) con el entorno local de M5.
//
//   node integracion-m3.js              configura Keycloak, levanta M3 en Docker, carga los conductores
//                                       de prueba y deja corriendo el puente M4 -> M3 (puerto 3013).
//   node integracion-m3.js --keycloak   solo configura Keycloak (lo usa iniciar-servidor.js).
//
// Lo que arma:
//   - Keycloak (realm ds-2026-realm de M5): roles de M3, cliente web de M3, clientes de servicio y los
//     usuarios m3-driver / m3-operator con los mismos id que espera la base de M3.
//   - M3 en Docker (compose.m3.yaml) con su Postgres, y los datos de prueba de M3-02/scripts/seed-local.sql.
//   - Puente M4 -> M3: M4-14 consulta a M3 sin token; M3 real lo exige. El puente agrega el token de
//     servicio y reenvía. M4-14 se arranca con M3_BASE_URL=http://127.0.0.1:3013/api/v1.
//
// No modifica el código de M3-02 ni el de M4-14.
'use strict';

const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { execSync } = require('node:child_process');

const ROOT_DIR = __dirname;
const KC = (process.env.KEYCLOAK_ADMIN_URL || 'http://127.0.0.1:8081').replace(/\/$/, '');
const REALM = process.env.KEYCLOAK_REALM || 'ds-2026-realm';
const KC_ADMIN_USER = process.env.KEYCLOAK_ADMIN_USER || 'admin';
const KC_ADMIN_PASSWORD = process.env.KEYCLOAK_ADMIN_PASSWORD || 'Admin123!';
const AUDIENCIA_M5 = process.env.JWT_AUDIENCE || 'm5-g04';
const M3_URL = 'http://127.0.0.1:3003';
const PUERTO_PUENTE = Number(process.env.PUENTE_M4_M3_PORT) || 3013;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Credenciales locales de desarrollo (mismo criterio que m3-mock-client): no son secretos reales.
const CLIENTES = {
  // M3 -> M5 (responder ofertas, scope m5:offers:respond) y M3 -> M4.
  m3Servicio: { clientId: process.env.M3_TECH_CLIENT_ID || 'm3-servicio', secret: process.env.M3_TECH_CLIENT_SECRET || 'm3-servicio-local', rol: 'conductores-be', scopesM5: true },
  // M5 (backend y front) -> M3: lote de ofertas, estado del conductor y listado.
  m5HaciaM3: { clientId: 'm5-cliente-m3', secret: 'm5-cliente-m3-local', rol: 'solicitud-be' },
  // Puente M4-14 -> M3: detalle del conductor para validar habilitación y vehículo.
  m4HaciaM3: { clientId: 'm4-cliente-m3', secret: 'm4-cliente-m3-local', rol: 'ubicacion-be' },
};

// Variables que necesitan el backend, el front y los mocks de M5 para usar M3 real.
const ENTORNO_M5_CON_M3 = {
  MOCK_M3: 'real',
  M3_URL,
  M3_TOKEN: '',
  M3_CLIENT_ID: CLIENTES.m5HaciaM3.clientId,
  M3_CLIENT_SECRET: CLIENTES.m5HaciaM3.secret,
  M3_FRONT_URL: 'http://localhost:3003',
  // Los candidatos tienen que salir de M4-14 real: es el que conoce a los conductores que reporta M3.
  M4_URL: 'http://127.0.0.1:3000',
};

// Usuarios de M3 con el id fijo que usa M3-02/scripts/seed-local.sql (identity_subject del conductor).
const USUARIOS_M3 = [
  { id: 'c7c497ec-71cf-48ba-a387-23df38eda8d6', username: 'm3-driver', password: 'm3-driver-123', rol: 'DRIVER', firstName: 'María', lastName: 'Demo', email: 'm3-demo@example.com' },
  { id: 'c899fd5d-ae10-4e02-b31f-61dfa4c43c49', username: 'm3-operator', password: 'm3-operator-local', rol: 'OPERATOR', firstName: 'Operador', lastName: 'M3', email: 'm3-operator@example.com' },
];

// --------------------------------------------------------------------------------------------
// Keycloak
// --------------------------------------------------------------------------------------------
async function kc(ruta, { method = 'GET', headers = {}, body } = {}) {
  const res = await fetch(KC + ruta, {
    method,
    headers,
    body: body === undefined ? undefined : (typeof body === 'string' || body instanceof URLSearchParams ? body : JSON.stringify(body)),
  });
  const texto = await res.text();
  let datos = null;
  try { datos = texto ? JSON.parse(texto) : null; } catch { datos = texto; }
  return { status: res.status, datos };
}

async function esperarKeycloak() {
  for (let i = 1; i <= 60; i++) {
    try {
      const r = await fetch(`${KC}/realms/${REALM}`);
      if (r.ok) return;
    } catch {}
    if (i === 1 || i % 10 === 0) console.log(`  - Esperando Keycloak y el realm ${REALM} (${i}/60)...`);
    await sleep(2000);
  }
  throw new Error(`Keycloak no tiene el realm ${REALM} en ${KC}. Corré primero iniciar-servidor.js.`);
}

async function configurarKeycloakM3() {
  await esperarKeycloak();
  const token = await kc('/realms/master/protocol/openid-connect/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: 'admin-cli', username: KC_ADMIN_USER, password: KC_ADMIN_PASSWORD, grant_type: 'password' }),
  });
  if (token.status !== 200) throw new Error(`No se pudo entrar a la consola de Keycloak (HTTP ${token.status}).`);
  const h = { Authorization: `Bearer ${token.datos.access_token}`, 'Content-Type': 'application/json' };
  const r = (ruta) => `/admin/realms/${REALM}${ruta}`;

  // Roles que usa M3 (los de M5 ya existen).
  for (const rol of ['DRIVER', 'OPERATOR', 'conductores-be', 'ubicacion-be', 'solicitud-be']) {
    const existe = await kc(r(`/roles/${encodeURIComponent(rol)}`), { headers: h });
    if (existe.status === 404) await kc(r('/roles'), { method: 'POST', headers: h, body: { name: rol } });
  }

  // Scopes que exige M5 al token de M3 (los mismos que crea levantar-mocks.js para el mock).
  const scopeRespuesta = await asegurarScope(h, r, { name: 'm5:offers:respond', protocol: 'openid-connect', attributes: { 'include.in.token.scope': 'true' } });
  const scopeAudiencia = await asegurarScope(h, r, {
    name: 'm5-audience',
    protocol: 'openid-connect',
    attributes: { 'include.in.token.scope': 'false' },
    protocolMappers: [{
      name: 'm5-g04-audience', protocol: 'openid-connect', protocolMapper: 'oidc-audience-mapper',
      config: { 'included.custom.audience': AUDIENCIA_M5, 'access.token.claim': 'true', 'id.token.claim': 'false', 'introspection.token.claim': 'true' },
    }],
  });

  // Cliente web de M3 (login del conductor y del operador en http://localhost:3003).
  const clienteWeb = await asegurarCliente(h, r, {
    clientId: 'm3-web-client',
    enabled: true,
    publicClient: true,
    standardFlowEnabled: true,
    directAccessGrantsEnabled: false,
    serviceAccountsEnabled: false,
    redirectUris: ['http://localhost:3003/login/oauth2/code/keycloak', 'http://localhost:3003/*'],
    webOrigins: ['http://localhost:3003'],
    attributes: { 'pkce.code.challenge.method': 'S256', 'post.logout.redirect.uris': 'http://localhost:3003/*' },
  });

  // M3 toma los roles (DRIVER / OPERATOR) del ID token del login: sin este mapper responde 403 en /ui.
  // Es el mismo mapper que trae el realm de M3 (M3-02/scripts/keycloak/realm-m3-local.json).
  const mappers = await kc(r(`/clients/${clienteWeb.id}/protocol-mappers/models`), { headers: h });
  if (!(mappers.datos || []).some((m) => m.name === 'M3 realm roles')) {
    const creado = await kc(r(`/clients/${clienteWeb.id}/protocol-mappers/models`), {
      method: 'POST',
      headers: h,
      body: {
        name: 'M3 realm roles', protocol: 'openid-connect', protocolMapper: 'oidc-usermodel-realm-role-mapper',
        config: {
          'claim.name': 'realm_access.roles', 'jsonType.label': 'String', multivalued: 'true',
          'access.token.claim': 'true', 'id.token.claim': 'true', 'userinfo.token.claim': 'true',
        },
      },
    });
    if (creado.status !== 201) throw new Error(`No se pudo agregar el mapper de roles a m3-web-client (HTTP ${creado.status}).`);
  }

  // Clientes de servicio.
  for (const c of Object.values(CLIENTES)) {
    const cliente = await asegurarCliente(h, r, {
      clientId: c.clientId,
      enabled: true,
      publicClient: false,
      secret: c.secret,
      serviceAccountsEnabled: true,
      standardFlowEnabled: false,
      directAccessGrantsEnabled: false,
    });
    const cuenta = await kc(r(`/clients/${cliente.id}/service-account-user`), { headers: h });
    const rol = await kc(r(`/roles/${encodeURIComponent(c.rol)}`), { headers: h });
    if (cuenta.status === 200 && rol.status === 200) {
      await kc(r(`/users/${cuenta.datos.id}/role-mappings/realm`), { method: 'POST', headers: h, body: [rol.datos] });
    }
    if (c.scopesM5) {
      for (const scope of [scopeRespuesta, scopeAudiencia]) {
        await kc(r(`/clients/${cliente.id}/default-client-scopes/${scope.id}`), { method: 'PUT', headers: h });
      }
    }
  }

  // Usuarios de M3 con id fijo: partialImport respeta el id (la API de usuarios no).
  const importacion = await kc(r('/partialImport'), {
    method: 'POST',
    headers: h,
    body: {
      ifResourceExists: 'SKIP',
      users: USUARIOS_M3.map((u) => ({
        id: u.id, username: u.username, enabled: true, emailVerified: true,
        firstName: u.firstName, lastName: u.lastName, email: u.email,
        credentials: [{ type: 'password', value: u.password, temporary: false }],
        realmRoles: [u.rol],
      })),
    },
  });
  if (importacion.status !== 200) throw new Error(`No se pudieron importar los usuarios de M3 (HTTP ${importacion.status}).`);
  for (const u of USUARIOS_M3) {
    const encontrado = await kc(r(`/users?username=${encodeURIComponent(u.username)}&exact=true`), { headers: h });
    const actual = Array.isArray(encontrado.datos) ? encontrado.datos[0] : null;
    if (actual && actual.id !== u.id) {
      console.warn(`  ! El usuario ${u.username} ya existía con otro id (${actual.id}). M3 no lo va a reconocer como `
        + `conductor de prueba: borralo en Keycloak y volvé a correr este script.`);
    }
  }
  console.log('  - Keycloak listo para M3: m3-web-client, m3-servicio, m5-cliente-m3, m4-cliente-m3 y usuarios m3-driver / m3-operator.');
}

async function asegurarScope(h, r, definicion) {
  let lista = await kc(r('/client-scopes'), { headers: h });
  let scope = (lista.datos || []).find((s) => s.name === definicion.name);
  if (!scope) {
    await kc(r('/client-scopes'), { method: 'POST', headers: h, body: definicion });
    lista = await kc(r('/client-scopes'), { headers: h });
    scope = (lista.datos || []).find((s) => s.name === definicion.name);
  }
  if (!scope) throw new Error(`No se pudo crear el client scope ${definicion.name}.`);
  return scope;
}

async function asegurarCliente(h, r, definicion) {
  const buscar = async () => (await kc(r(`/clients?clientId=${encodeURIComponent(definicion.clientId)}`), { headers: h })).datos?.[0];
  let cliente = await buscar();
  if (!cliente) {
    const creado = await kc(r('/clients'), { method: 'POST', headers: h, body: { protocol: 'openid-connect', ...definicion } });
    if (![201, 204, 409].includes(creado.status)) throw new Error(`No se pudo crear el cliente ${definicion.clientId} (HTTP ${creado.status}).`);
    cliente = await buscar();
  } else {
    // Ya existía: se alinea la configuración (por ejemplo, el secreto) sin borrarlo.
    await kc(r(`/clients/${cliente.id}`), { method: 'PUT', headers: h, body: { ...cliente, ...definicion } });
  }
  if (!cliente?.id) throw new Error(`El cliente ${definicion.clientId} no quedó disponible.`);
  return cliente;
}

// --------------------------------------------------------------------------------------------
// M3 en Docker y datos de prueba
// --------------------------------------------------------------------------------------------
function compose(args, opciones = {}) {
  return execSync(`docker compose -f compose.m3.yaml ${args}`, { cwd: ROOT_DIR, stdio: 'inherit', ...opciones });
}

async function esperarM3() {
  // La primera vez se compila M3 con Maven dentro de Docker: puede tardar varios minutos.
  for (let i = 1; i <= 120; i++) {
    try {
      const r = await fetch(`${M3_URL}/health/live`);
      if (r.ok) return;
    } catch {}
    if (i === 1 || i % 10 === 0) console.log(`  - Esperando a M3 en ${M3_URL} (${i}/120)...`);
    await sleep(5000);
  }
  throw new Error('M3 no respondió en 10 minutos. Mirá el log con: docker logs m5-m3-app');
}

function cargarDatosDePrueba() {
  const sql = fs.readFileSync(path.join(ROOT_DIR, 'M3-02', 'scripts', 'seed-local.sql'));
  execSync('docker exec -i m5-m3-postgres psql -v ON_ERROR_STOP=1 -q -U m3_user -d m3_db', { input: sql, stdio: ['pipe', 'inherit', 'inherit'] });
  console.log('  - Conductores de prueba de M3 cargados (m3-driver = María Demo, Toyota Corolla, AUTO).');
}

async function levantarM3() {
  console.log('  - Levantando M3 y su Postgres en Docker (compose.m3.yaml)...');
  try {
    compose('up -d --build', { stdio: 'pipe', maxBuffer: 64 * 1024 * 1024 });
  } catch (error) {
    console.error(String(error.stdout || '') + String(error.stderr || ''));
    throw new Error('Falló docker compose -f compose.m3.yaml up -d --build (ver la salida de arriba).');
  }
  await esperarM3();
  cargarDatosDePrueba();
}

// --------------------------------------------------------------------------------------------
// Puente M4-14 -> M3
// --------------------------------------------------------------------------------------------
function crearTokenPuente() {
  let cache = null;
  return async () => {
    if (cache && cache.venceEn > Date.now() + 30_000) return cache.valor;
    const res = await fetch(`${KC}/realms/${REALM}/protocol/openid-connect/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'client_credentials', client_id: CLIENTES.m4HaciaM3.clientId, client_secret: CLIENTES.m4HaciaM3.secret }),
    });
    if (!res.ok) throw new Error(`Keycloak respondió HTTP ${res.status} al pedir el token del puente.`);
    const cuerpo = await res.json();
    cache = { valor: cuerpo.access_token, venceEn: Date.now() + Math.max(1, Number(cuerpo.expires_in || 60) - 30) * 1000 };
    return cache.valor;
  };
}

function iniciarPuente() {
  const token = crearTokenPuente();
  const servidor = http.createServer(async (req, res) => {
    // Solo lectura: M4-14 consulta GET /api/v1/conductores/{id}.
    if (req.method !== 'GET' || !req.url.startsWith('/api/v1/')) {
      res.writeHead(405, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'El puente M4 -> M3 solo reenvía consultas GET /api/v1/...' }));
    }
    try {
      const respuesta = await fetch(M3_URL + req.url, {
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${await token()}`,
          ...(req.headers['x-request-id'] ? { 'X-Request-Id': req.headers['x-request-id'] } : {}),
        },
        signal: AbortSignal.timeout(2500),
      });
      const cuerpo = Buffer.from(await respuesta.arrayBuffer());
      res.writeHead(respuesta.status, { 'Content-Type': respuesta.headers.get('content-type') || 'application/json' });
      res.end(cuerpo);
    } catch (error) {
      console.error(`[puente M4->M3] ${req.url}: ${error.message}`);
      res.writeHead(503, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: `M3 no disponible: ${error.message}` }));
    }
  });
  servidor.listen(PUERTO_PUENTE, '127.0.0.1', () => {
    console.log(`  - Puente M4 -> M3 escuchando en http://127.0.0.1:${PUERTO_PUENTE} (M4-14: M3_BASE_URL=http://127.0.0.1:${PUERTO_PUENTE}/api/v1)`);
  });
  return servidor;
}

module.exports = { configurarKeycloakM3, ENTORNO_M5_CON_M3, PUERTO_PUENTE };

if (require.main === module) {
  // Copia la salida en integracion-m3.log para poder revisarla después.
  const log = fs.createWriteStream(path.join(ROOT_DIR, 'integracion-m3.log'), { flags: 'w' });
  for (const nivel of ['log', 'warn', 'error']) {
    const original = console[nivel].bind(console);
    console[nivel] = (...args) => { original(...args); log.write(args.join(' ') + '\n'); };
  }
  (async () => {
    console.log('== Integración de M3 real con M5 ==');
    await configurarKeycloakM3();
    if (process.argv.includes('--keycloak')) return;
    await levantarM3();
    iniciarPuente();
    console.log('\nM3 listo en http://localhost:3003 (conductor: m3-driver / m3-driver-123).');
    console.log('Dejá esta consola abierta: el puente M4 -> M3 corre acá. Para apagar M3: docker compose -f compose.m3.yaml stop');
  })().catch((error) => {
    console.error(`\n[ERROR] ${error.message}`);
    process.exitCode = 1;
  });
}
