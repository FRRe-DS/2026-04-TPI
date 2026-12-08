
// Servidor del frontend M5.
// La persistencia se realiza en bd/index.js + MySQL.

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = Number(process.env.FRONT_PORT) || 3005;
const API_URL = process.env.API_URL || 'http://localhost:3001';
const FRONT_DIR = __dirname;

const KC_URL = (process.env.KEYCLOAK_URL || '').replace(/\/$/, '');
const KC_REALM = process.env.KEYCLOAK_REALM || '';
const KC_CLIENT_ID = process.env.KEYCLOAK_CLIENT_ID || '';

// Servicios que el front unificado muestra además de M5. El navegador nunca les habla directo:
// pasa por este BFF, que exige el token de Keycloak y el rol del encargado.
const M4_URL = (process.env.M4_URL || 'http://127.0.0.1:3000').replace(/\/$/, '');
const MOCKS_CONTROL_URL = (process.env.MOCKS_CONTROL_URL || 'http://127.0.0.1:3999').replace(/\/$/, '');
// M3 real (M3-02). Solo se usa cuando el entorno arranca en modo M3 (arrancar-todo.bat m3), que define
// M3_CLIENT_ID y M3_CLIENT_SECRET: con ellos el BFF pide un token de servicio con rol solicitud-be.
const M3_URL = (process.env.M3_URL || 'http://127.0.0.1:3003').replace(/\/$/, '');
const M3_FRONT_URL = process.env.M3_FRONT_URL || 'http://localhost:3003';
const M3_CLIENT_ID = process.env.M3_CLIENT_ID || '';
const M3_CLIENT_SECRET = process.env.M3_CLIENT_SECRET || '';
let tokenM3Cache = null;
const CAMPOS_SIMULACION = ['m3Modo', 'm3DemoraMs', 'm4SinConductores', 'm4Conflicto', 'm2Estado'];

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8'
};

let jwksCache = null;
let jwksCacheUntil = 0;

function json(res, code, data) {
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });

  res.end(JSON.stringify(data));
}

async function readBody(req) {
  let body = '';

  for await (const chunk of req) {
    body += chunk;

    if (body.length > 1_000_000) {
      throw new Error('El cuerpo de la solicitud es demasiado grande.');
    }
  }

  try {
    return JSON.parse(body || '{}');
  } catch {
    throw new Error('El cuerpo no contiene JSON válido.');
  }
}

function mapDbToUi(row) {
  const origen = row.origen || (row.origen_latitud != null && row.origen_longitud != null
    ? { lat: row.origen_latitud, lng: row.origen_longitud }
    : undefined);
  const destino = row.destino || (row.destino_latitud != null && row.destino_longitud != null
    ? { lat: row.destino_latitud, lng: row.destino_longitud }
    : undefined);
  const reservaId = row.reserva_id ?? row.reservaId ?? null;
  return {
    solicitudId: row.solicitud_id || row.solicitudId || row.idSolicitud,
    clienteId: row.cliente_id || row.clienteId || row.idCliente,
    origen,
    destino,
    tipoVehiculo: row.tipo_vehiculo || row.tipoVehiculo,
    vehiculo_id: row.vehiculo_id ?? null,
    costo: row.tarifa_estimada?.total_estimado ?? row.costo ?? null,
    moneda: row.tarifa_estimada?.moneda ?? row.moneda ?? null,
    tipoActivacion: row.tipoActivacion || (reservaId ? 'Reserva' : 'Inmediata'),
    reservaId,
    conductorId: row.conductor_id ?? row.conductorId ?? null,
    estado: row.estado,
    creadaEn: row.creada_en || row.creadaEn,
    ofertaEnviadaEn: null
  };
}

async function apiRequest(route, options = {}) {
  let response;

  try {
    response = await fetch(`${API_URL}${route}`, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        'x-m5-internal-token': process.env.INTERNAL_API_TOKEN || '',
        ...(options.headers || {})
      }
    });
  } catch (cause) {
    const detalle = cause?.cause?.code || cause?.code || cause?.message || String(cause);
    console.error(`No se pudo contactar la API M5 en ${API_URL}${route}: ${detalle}`);

    const error = new Error(
      `No se pudo contactar la API M5 en ${API_URL}. Verificá que el backend esté corriendo.`
    );
    error.statusCode = 503;
    error.cause = cause;
    throw error;
  }

  const text = await response.text();

  let data;

  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = {
      error: text || `Respuesta no JSON (HTTP ${response.status})`
    };
  }

  if (!response.ok) {
    const error = new Error(
      data.error || `La API respondió HTTP ${response.status}.`
    );

    error.statusCode = response.status;
    throw error;
  }

  return data;
}

// Llamada a un servicio que no es la API de M5 (M4 real o el control de los mocks).
async function servicioExterno(nombre, base, route, options = {}) {
  let response;

  try {
    response = await fetch(`${base}${route}`, {
      ...options,
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
      signal: AbortSignal.timeout(3000)
    });
  } catch (cause) {
    const detalle = cause?.cause?.code || cause?.code || cause?.message || String(cause);
    console.error(`No se pudo contactar ${nombre} en ${base}${route}: ${detalle}`);
    const error = new Error(`No se pudo contactar ${nombre} en ${base}. Verificá que esté corriendo.`);
    error.statusCode = 503;
    throw error;
  }

  const text = await response.text();
  let data;

  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { error: text || `Respuesta no JSON (HTTP ${response.status})` };
  }

  if (!response.ok) {
    const error = new Error(data.error || data.detail || `${nombre} respondió HTTP ${response.status}.`);
    error.statusCode = response.status >= 500 ? 502 : response.status;
    throw error;
  }

  return data;
}

async function obtenerTokenM3() {
  if (tokenM3Cache && tokenM3Cache.venceEn > Date.now() + 30_000) return tokenM3Cache.valor;
  const respuesta = await fetch(`${KC_URL}/realms/${encodeURIComponent(KC_REALM)}/protocol/openid-connect/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: M3_CLIENT_ID, client_secret: M3_CLIENT_SECRET }),
    signal: AbortSignal.timeout(3000)
  });
  if (!respuesta.ok) {
    const error = new Error(`Keycloak respondió HTTP ${respuesta.status} al pedir el token para M3.`);
    error.statusCode = 502;
    throw error;
  }
  const cuerpo = await respuesta.json();
  tokenM3Cache = { valor: cuerpo.access_token, venceEn: Date.now() + Math.max(1, Number(cuerpo.expires_in || 60) - 30) * 1000 };
  return tokenM3Cache.valor;
}

function mensajeAuth(codigo, rol) {
  return codigo === 403
    ? `Se requiere el rol ${rol}.`
    : 'Autenticación requerida o configuración de Keycloak incorrecta.';
}

function staticFile(res, pathname) {
  const route = pathname === '/'
    ? '/ventana-de-solicitud.html'
    : pathname;

  const file = path.resolve(FRONT_DIR, '.' + route);

  if (
    file !== FRONT_DIR &&
    !file.startsWith(FRONT_DIR + path.sep)
  ) {
    res.writeHead(403);
    return res.end('Acceso denegado');
  }

  fs.readFile(file, (err, content) => {
    if (err) {
      res.writeHead(
        err.code === 'ENOENT' ? 404 : 500,
        { 'Content-Type': 'text/plain; charset=utf-8' }
      );

      return res.end(
        err.code === 'ENOENT'
          ? 'Archivo no encontrado'
          : 'Error al leer archivo'
      );
    }

    res.writeHead(200, {
      'Content-Type':
        MIME[path.extname(file)] || 'application/octet-stream'
    });

    res.end(content);
  });
}

function keycloakConfigured() {
  return Boolean(KC_URL && KC_REALM && KC_CLIENT_ID);
}

// Obtener las claves públicas del Realm.
async function getJwks() {
  if (jwksCache && Date.now() < jwksCacheUntil) {
    return jwksCache;
  }

  const url =
    `${KC_URL}/realms/${encodeURIComponent(KC_REALM)}` +
    '/protocol/openid-connect/certs';

  const response = await fetch(url);

  if (!response.ok) {
    throw new Error(
      `No se pudieron obtener las claves públicas de Keycloak (HTTP ${response.status}).`
    );
  }

  jwksCache = await response.json();
  jwksCacheUntil = Date.now() + 5 * 60 * 1000;

  return jwksCache;
}

// Verificar la firma y los datos del JWT.
async function verifyAccessToken(token) {
  const parts = token.split('.');

  if (parts.length !== 3) {
    throw new Error('Token JWT inválido.');
  }

  const header = JSON.parse(
    Buffer.from(parts[0], 'base64url').toString('utf8')
  );

  const payload = JSON.parse(
    Buffer.from(parts[1], 'base64url').toString('utf8')
  );

  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('El token utiliza un algoritmo o una clave no admitidos.');
  }

  let jwks = await getJwks();

  let jwk = (jwks.keys || []).find(
    key => key.kid === header.kid && key.kty === 'RSA'
  );

  // Actualizar las claves si Keycloak realizó una rotación.
  if (!jwk) {
    jwksCacheUntil = 0;
    jwks = await getJwks();

    jwk = (jwks.keys || []).find(
      key => key.kid === header.kid && key.kty === 'RSA'
    );

    if (!jwk) {
      throw new Error('Keycloak no publicó la clave con la que se firmó el token.');
    }
  }

  return verifyJwtSignatureAndClaims(parts, payload, jwk);
}

function verifyJwtSignatureAndClaims(parts, payload, jwk) {
  const publicKey = crypto.createPublicKey({
    key: jwk,
    format: 'jwk'
  });

  const signedContent = Buffer.from(
    `${parts[0]}.${parts[1]}`
  );

  const signature = Buffer.from(parts[2], 'base64url');

  const validSignature = crypto.verify(
    'RSA-SHA256',
    signedContent,
    publicKey,
    signature
  );

  if (!validSignature) {
    throw new Error('La firma del token no es válida.');
  }

  const expectedIssuer =
    `${KC_URL}/realms/${KC_REALM}`;

  if (payload.iss !== expectedIssuer) {
    throw new Error('El token no pertenece al Realm configurado.');
  }

  if (
    !payload.exp ||
    payload.exp <= Math.floor(Date.now() / 1000)
  ) {
    throw new Error('El token venció.');
  }

  if (
    payload.nbf &&
    payload.nbf > Math.floor(Date.now() / 1000)
  ) {
    throw new Error('El token todavía no es válido.');
  }

  if (payload.azp && payload.azp !== KC_CLIENT_ID) {
    throw new Error('El token no fue emitido para el cliente configurado.');
  }

  return payload;
}

// Comprobar que el usuario tenga el rol requerido.
async function requireRole(req, requiredRole) {
  const authorization = req.headers.authorization || '';

  const match = authorization.match(/^Bearer\s+(\S+)$/i);

  if (!match) {
    return { error: 401 };
  }

  if (!keycloakConfigured()) {
    return { error: 503 };
  }

  try {
    const token = await verifyAccessToken(match[1]);

    const roles = token.realm_access?.roles || [];

    if (!roles.includes(requiredRole)) {
      return { error: 403 };
    }

    return {
      roles,
      identidadId: token.sub || '',
      email: token.email || '',
      username: token.preferred_username || '',
      nombre: [token.given_name, token.family_name].filter(Boolean).join(' ').trim()
    };

  } catch (error) {
    console.error(
      'Error verificando token de Keycloak:',
      error.message
    );

    return { error: 401 };
  }
}

http.createServer(async (req, res) => {
  const url = new URL(
    req.url,
    `http://${req.headers.host || 'localhost'}`
  );

  // Configuración de autenticación para auth.js.
  if (
    req.method === 'GET' &&
    url.pathname === '/auth-config.json'
  ) {
    return json(res, 200, {
      url: KC_URL,
      realm: KC_REALM,
      clientId: KC_CLIENT_ID
    });
  }

  // La administración de usuarios queda deshabilitada
  // hasta que exista un rol administrador confirmado.
  if (url.pathname.startsWith('/api/admin/')) {
    return json(res, 403, {
      error: 'La administración de usuarios no está habilitada para M5.'
    });
  }

  // ESTIMAR TARIFA: el cliente elige el trayecto y M5 consulta M4 y M7.
  if (req.method === 'POST' && url.pathname === '/api/solicitudes/estimacion') {
    try {
      const auth = await requireRole(req, 'clientes-be');
      if (auth.error) return json(res, auth.error, { error: auth.error === 403 ? 'Se requiere el rol clientes-be.' : 'Autenticación requerida o configuración de Keycloak incorrecta.' });
      const body = await readBody(req);
      const tarifa = await apiRequest('/api/v1/solicitudes/estimacion', {
        method: 'POST',
        body: JSON.stringify({ origen: body.origen, destino: body.destino, tipoVehiculo: body.tipoVehiculo })
      });
      return json(res, 200, tarifa);
    } catch (error) {
      return json(res, error.statusCode || 503, { error: error.message || 'No se pudo calcular la tarifa.' });
    }
  }

  // CREAR SOLICITUD: rol clientes-be.
  if (
    req.method === 'POST' &&
    url.pathname === '/api/solicitudes/inmediata'
  ) {
    try {
      const auth = await requireRole(req, 'clientes-be');

      if (auth.error) {
        const message = auth.error === 403
          ? 'Se requiere el rol clientes-be.'
          : 'Autenticación requerida o configuración de Keycloak incorrecta.';

        return json(res, auth.error, { error: message });
      }

      if (!auth.identidadId) {
        return json(res, 400, {
          error: 'El usuario autenticado no tiene un identificador disponible en Keycloak.'
        });
      }

      const body = await readBody(req);

      if (!body.origen || !body.destino) {
        return json(res, 400, {
          error: 'Seleccioná un origen y un destino en el mapa.'
        });
      }

      const row = await apiRequest('/api/v1/solicitudes', {
        method: 'POST',
        headers: { 'Idempotency-Key': req.headers['idempotency-key'] || crypto.randomUUID() },
        body: JSON.stringify({
          idCliente: auth.identidadId,
          origen: body.origen,
          destino: body.destino,
          tipoVehiculo: body.tipoVehiculo,
          tipoActivacion: body.tipoActivacion || 'Inmediata',
          reservaId: body.reservaId || null
        })
      });

      return json(res, 201, {
        solicitud: { ...mapDbToUi(row), clienteNombre: auth.nombre || auth.username || 'Cliente' },
        persistida: true
      });

    } catch (error) {
      console.error('Error al guardar solicitud:', error);

      return json(res, error.statusCode || 502, {
        error:
          `${error.message} Verificá que la API de bd esté ejecutándose en ${API_URL}.`
      });
    }
  }

  // CONSULTAR UNA SOLICITUD: solo el cliente titular puede actualizar su viaje activo.
  const getSolicitudMatch = url.pathname.match(/^\/api\/solicitudes\/([0-9a-f-]{36})$/i);
  if (req.method === 'GET' && getSolicitudMatch) {
    try {
      const auth = await requireRole(req, 'clientes-be');
      if (auth.error) return json(res, auth.error, { error: auth.error === 403 ? 'Se requiere el rol clientes-be.' : 'Autenticación requerida o configuración de Keycloak incorrecta.' });
      const solicitudId = decodeURIComponent(getSolicitudMatch[1]);
      const row = await apiRequest(`/api/v1/solicitudes/${encodeURIComponent(solicitudId)}`, { headers: { 'Cache-Control': 'no-cache' } });
      if ((row.cliente_id || row.clienteId) !== auth.identidadId) return json(res, 403, { error: 'Solo podés consultar tus propios viajes.' });
      return json(res, 200, { solicitud: { ...mapDbToUi(row), clienteNombre: auth.nombre || auth.username || 'Cliente' } });
    } catch (error) {
      return json(res, error.statusCode || 502, { error: error.message || 'No se pudo consultar la solicitud.' });
    }
  }

  const mchHist = url.pathname.match(/^\/api\/solicitudes\/([0-9a-f-]{36})\/historial$/i);
  if (req.method === 'GET' && mchHist) {
    try {
      const auth = await requireRole(req, 'clientes-be');
      if (auth.error) return json(res, auth.error, { error: auth.error === 403 ? 'Se requiere el rol clientes-be.' : 'Autenticación requerida o configuración de Keycloak incorrecta.' });
      const solId = decodeURIComponent(mchHist[1]);
      const hdrs = { 'Cache-Control': 'no-cache' };
      if (req.headers.authorization) hdrs.Authorization = req.headers.authorization;
      const row = await apiRequest(`/api/v1/solicitudes/${encodeURIComponent(solId)}`, { headers: hdrs });
      if ((row.cliente_id || row.clienteId) !== auth.identidadId) return json(res, 403, { error: 'Solo podés consultar el historial de tus propios viajes.' });
      const evts = await apiRequest(`/api/v1/solicitudes/${encodeURIComponent(solId)}/historial`, { headers: hdrs });
      return json(res, 200, { eventos: Array.isArray(evts) ? evts : [] });
    } catch (err) {
      return json(res, err.statusCode || 502, { error: err.message || 'No se pudo consultar el historial.' });
    }
  }

  // CANCELAR VIAJE ACTIVO: rol clientes-be.
  const cancelSolicitudMatch = url.pathname.match(/^\/api\/solicitudes\/([^/]+)\/cancelar$/);
  if (req.method === 'POST' && cancelSolicitudMatch) {
    try {
      const auth = await requireRole(req, 'clientes-be');
      if (auth.error) return json(res, auth.error, { error: auth.error === 403 ? 'Se requiere el rol clientes-be.' : 'Autenticación requerida o configuración de Keycloak incorrecta.' });
      const solicitudId = decodeURIComponent(cancelSolicitudMatch[1]);
      const solicitudes = await apiRequest('/api/v1/solicitudes');
      const propia = solicitudes.find(row => (row.solicitud_id || row.solicitudId || row.idSolicitud) === solicitudId);
      if (!propia) return json(res, 404, { error: 'Solicitud no encontrada.' });
      if ((propia.cliente_id || propia.clienteId || propia.idCliente) !== auth.identidadId) return json(res, 403, { error: 'Solo podés cancelar tus propios viajes.' });
      const result = await apiRequest(`/api/v1/solicitudes/${encodeURIComponent(solicitudId)}/cancelar`, { method: 'POST' });
      return json(res, 200, { solicitud: { ...mapDbToUi(result), clienteNombre: auth.nombre || auth.username || 'Cliente' } });
    } catch (error) {
      return json(res, error.statusCode || 502, { error: error.message || 'No se pudo cancelar el viaje.' });
    }
  }

  // CONSULTAR SOLICITUDES: rol solicitud-be.
  if (
    req.method === 'GET' &&
    url.pathname === '/api/solicitudes/pendientes'
  ) {
    try {
      const auth = await requireRole(req, 'solicitud-be');

      if (auth.error) {
        const message = auth.error === 403
          ? 'Se requiere el rol solicitud-be.'
          : 'Autenticación requerida o configuración de Keycloak incorrecta.';

        return json(res, auth.error, { error: message });
      }

      const rows = await apiRequest('/api/v1/solicitudes');
      const solicitudes = rows.map(mapDbToUi);

      return json(res, 200, {
        cantidad: solicitudes.length,
        solicitudes
      });

    } catch (error) {
      console.error('Error al consultar solicitudes:', error);

      return json(res, error.statusCode || 502, {
        error:
          `${error.message} Verificá que la API de bd esté ejecutándose en ${API_URL}.`
      });
    }
  }

  // MAPA DE CONDUCTORES (M4): rol solicitud-be. Se consulta el endpoint de M4 que usaba su propio mapa.
  if (req.method === 'GET' && url.pathname === '/api/mapa/conductores') {
    const auth = await requireRole(req, 'solicitud-be');
    if (auth.error) return json(res, auth.error, { error: mensajeAuth(auth.error, 'solicitud-be') });

    try {
      const datos = await servicioExterno('M4', M4_URL, '/api/v1/conductores', { headers: { 'Cache-Control': 'no-cache' } });
      return json(res, 200, {
        conductores: Array.isArray(datos.conductores) ? datos.conductores : [],
        generado_en: datos.generado_en || new Date().toISOString()
      });
    } catch (error) {
      return json(res, error.statusCode || 502, { error: error.message || 'No se pudo consultar M4.' });
    }
  }

  // CONDUCTORES (M3 real): rol solicitud-be.
  if (url.pathname.startsWith('/api/m3/')) {
    const auth = await requireRole(req, 'solicitud-be');
    if (auth.error) return json(res, auth.error, { error: mensajeAuth(auth.error, 'solicitud-be') });

    if (req.method === 'GET' && url.pathname === '/api/m3/estado') {
      let disponible = false;
      try {
        const r = await fetch(`${M3_URL}/health/live`, { signal: AbortSignal.timeout(1500) });
        disponible = r.ok;
      } catch {}
      return json(res, 200, { configurado: Boolean(M3_CLIENT_ID && M3_CLIENT_SECRET), disponible, front_url: M3_FRONT_URL });
    }

    if (req.method === 'GET' && url.pathname === '/api/m3/conductores') {
      if (!M3_CLIENT_ID || !M3_CLIENT_SECRET) {
        return json(res, 503, { error: 'M3 real no está configurado. Arrancá el entorno con: arrancar-todo.bat m3' });
      }
      try {
        const token = await obtenerTokenM3();
        const conductores = await servicioExterno('M3', M3_URL, '/api/v1/conductores', { headers: { Authorization: `Bearer ${token}` } });
        return json(res, 200, { conductores: Array.isArray(conductores) ? conductores : [] });
      } catch (error) {
        if (error.statusCode === 401) tokenM3Cache = null;
        return json(res, error.statusCode || 502, { error: error.message || 'No se pudo consultar M3.' });
      }
    }

    return json(res, 404, { error: 'Ruta de M3 no encontrada.' });
  }

  // SIMULACIÓN (mocks de M2, M3, M6, M7, M8 y M9): rol solicitud-be.
  // Usa el servidor de control de levantar-mocks.js: GET /estado, POST /config y POST /reset.
  if (url.pathname.startsWith('/api/simulacion/')) {
    const auth = await requireRole(req, 'solicitud-be');
    if (auth.error) return json(res, auth.error, { error: mensajeAuth(auth.error, 'solicitud-be') });

    try {
      if (req.method === 'GET' && url.pathname === '/api/simulacion/estado') {
        return json(res, 200, await servicioExterno('el control de los mocks', MOCKS_CONTROL_URL, '/estado'));
      }

      if (req.method === 'POST' && url.pathname === '/api/simulacion/config') {
        const body = await readBody(req);
        const cambios = Object.fromEntries(
          CAMPOS_SIMULACION.filter((campo) => body[campo] !== undefined).map((campo) => [campo, body[campo]])
        );

        if (Object.keys(cambios).length === 0) {
          return json(res, 400, { error: `Indicá al menos uno de: ${CAMPOS_SIMULACION.join(', ')}.` });
        }

        return json(res, 200, await servicioExterno('el control de los mocks', MOCKS_CONTROL_URL, '/config', {
          method: 'POST',
          body: JSON.stringify(cambios)
        }));
      }

      if (req.method === 'POST' && url.pathname === '/api/simulacion/reset') {
        return json(res, 200, await servicioExterno('el control de los mocks', MOCKS_CONTROL_URL, '/reset', { method: 'POST' }));
      }

      return json(res, 404, { error: 'Ruta de simulación no encontrada.' });
    } catch (error) {
      return json(res, error.statusCode || 502, { error: error.message || 'No se pudo contactar a los mocks.' });
    }
  }

  // Comprobar conexión con la API de base de datos.
  if (
    req.method === 'GET' &&
    url.pathname === '/api/health'
  ) {
    try {
      const result = await apiRequest('/health');

      return json(res, 200, {
        estado: 'ok',
        modulo: 'M5',
        api: result
      });

    } catch (error) {
      return json(res, 503, {
        estado: 'error',
        error: error.message
      });
    }
  }

  if (req.method === 'GET' || req.method === 'HEAD') {
    return staticFile(res, decodeURIComponent(url.pathname));
  }

  return json(res, 404, {
    error: 'Ruta no encontrada.'
  });

}).listen(PORT, () => {
  console.log(`Frontend M5: http://localhost:${PORT}`);
  console.log(`API configurada: ${API_URL}`);
  console.log(`Keycloak: ${KC_URL}/realms/${KC_REALM} (cliente ${KC_CLIENT_ID})`);
  console.log(`M4 (mapa): ${M4_URL} · Control de mocks: ${MOCKS_CONTROL_URL}`);
  console.log(`M3: ${M3_URL} (${M3_CLIENT_ID ? 'real, cliente ' + M3_CLIENT_ID : 'sin configurar: se usa el mock'})`);
});
