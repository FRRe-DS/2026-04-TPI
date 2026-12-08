const fs = require('node:fs');
const crypto = require('node:crypto');
const http = require('node:http');
const { execSync, spawn } = require('node:child_process');

const ROOT_DIR = __dirname;
process.chdir(ROOT_DIR);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Modo M3 real: `arrancar-todo.bat m3` o `node iniciar-servidor.js --m3`. Usa M3-02 en lugar del mock de M3.
const USAR_M3_REAL = process.argv.includes('--m3') || process.env.USAR_M3_REAL === '1';

// KC_HOSTNAME fija el issuer (http://localhost:8081/...) aunque el token se pida por 127.0.0.1 o, desde
// Docker, por host.docker.internal. Sin esto M5 rechaza los tokens que pide M3 real dentro de su contenedor.
const DOCKER_RUN_KEYCLOAK =
  'docker run -d --name keycloak -p 127.0.0.1:8081:8080 -e KC_BOOTSTRAP_ADMIN_USERNAME=admin -e KC_BOOTSTRAP_ADMIN_PASSWORD=Admin123! ' +
  '-e KC_HOSTNAME=http://localhost:8081 -e KC_HOSTNAME_BACKCHANNEL_DYNAMIC=true quay.io/keycloak/keycloak:26.8.1 start-dev';

// Libera procesos previos que estén ocupando los puertos locales del backend o frontend.
function liberarPuertos(puertos) {
  try {
    const salida = execSync('netstat -ano -p TCP', { encoding: 'utf8' });
    const pids = new Set();
    for (const linea of salida.split(/\r?\n/)) {
      const partes = linea.trim().split(/\s+/);
      if (partes.length < 5) continue;
      const local = partes[1];
      const estado = partes[3];
      const pid = partes[4];
      if (estado === 'LISTENING' && pid && pid !== '0') {
        for (const p of puertos) {
          if (local.endsWith(':' + p)) pids.add(pid);
        }
      }
    }
    for (const pid of pids) {
      try {
        execSync('taskkill /F /PID ' + pid, { stdio: 'ignore' });
      } catch {}
    }
  } catch {}
}

// Crea y sincroniza .env, front/.env y bd/.env con tokens y URLs consistentes.
function sincronizarEnv() {
  if (!fs.existsSync('.env') && fs.existsSync('.env.example')) {
    fs.copyFileSync('.env.example', '.env');
  }
  if (!fs.existsSync('front/.env') && fs.existsSync('front/.env.example')) {
    fs.copyFileSync('front/.env.example', 'front/.env');
  }
  if (!fs.existsSync('bd/.env') && fs.existsSync('bd/.env.example')) {
    const limpio = fs
      .readFileSync('bd/.env.example', 'utf8')
      .split(/\r?\n/)
      .filter((l) => !l.trim().startsWith('//'))
      .join('\n');
    fs.writeFileSync('bd/.env', limpio);
  }

  const leer = (p) => (fs.existsSync(p) ? fs.readFileSync(p, 'utf8').split(/\r?\n/) : []);
  const obtener = (lineas, k) => {
    const encontrada = lineas.find((l) => l.startsWith(k + '='));
    return encontrada ? encontrada.slice(k.length + 1).trim() : '';
  };
  const fijar = (lineas, k, v, condicion = () => true) => {
    const indices = [];
    for (let idx = 0; idx < lineas.length; idx += 1) {
      if (lineas[idx].startsWith(k + '=')) indices.push(idx);
    }
    const actual = indices.length > 0 ? lineas[indices[indices.length - 1]].slice(k.length + 1).trim() : '';
    const valorFinal = condicion(actual) ? v : actual;
    if (indices.length > 0) {
      lineas[indices[0]] = k + '=' + valorFinal;
      for (let j = indices.length - 1; j >= 1; j -= 1) {
        lineas.splice(indices[j], 1);
      }
    } else if (condicion(actual)) {
      lineas.push(k + '=' + v);
    }
  };
  const quitar = (lineas, k) => {
    for (let idx = lineas.length - 1; idx >= 0; idx -= 1) {
      if (lineas[idx].startsWith(k + '=')) lineas.splice(idx, 1);
    }
  };

  const vacio = (v) => v.length === 0;
  const tokenValido = (v) => v.length >= 32 && !v.startsWith('reemplazar-');

  const root = leer('.env');
  const front = leer('front/.env');

  const tRoot = obtener(root, 'INTERNAL_API_TOKEN');
  const tFront = obtener(front, 'INTERNAL_API_TOKEN');
  const token = tokenValido(tRoot)
    ? tRoot
    : tokenValido(tFront)
      ? tFront
      : crypto.randomBytes(24).toString('hex');

  fijar(root, 'PORT', '3001', vacio);
  fijar(root, 'INTERNAL_API_TOKEN', token, (v) => v !== token);
  fijar(root, 'LOG_LEVEL', 'info', vacio);
  fijar(root, 'DB_HOST', 'localhost', vacio);
  fijar(root, 'DB_PORT', '3306', vacio);
  fijar(root, 'DB_USER', 'root', vacio);
  fijar(root, 'DB_PASSWORD', 'password', vacio);
  fijar(root, 'DB_NAME', 'despacho', vacio);
  fijar(root, 'DB_CONNECTION_LIMIT', '5', vacio);
  fijar(root, 'REDIS_URL', 'redis://localhost:6379', vacio);

  const dbUrl =
    'mysql://' +
    obtener(root, 'DB_USER') +
    ':' +
    obtener(root, 'DB_PASSWORD') +
    '@' +
    obtener(root, 'DB_HOST') +
    ':' +
    obtener(root, 'DB_PORT') +
    '/' +
    obtener(root, 'DB_NAME');
  fijar(root, 'DATABASE_URL', '"' + dbUrl + '"', vacio);
  fijar(root, 'KEYCLOAK_URL', 'http://localhost:8081');
  fijar(root, 'KEYCLOAK_REALM', 'ds-2026-realm');
  fijar(root, 'JWT_CLAIM_IDENTIDAD', 'sub', vacio);
  fijar(root, 'JWT_CLAIM_ROLES', 'realm_access.roles', vacio);
  fijar(root, 'JWT_CLAIM_CONDUCTOR', 'conductor_id', vacio);
  // La audiencia es obligatoria en el verificador y debe coincidir con el claim `aud`.
  fijar(root, 'JWT_AUDIENCE', 'm5-g04', (v) =>
    vacio(v) || v === 'account' || v === 'grupo-04' || v === 'm5-g04');
  // Los mocks locales escuchan en 127.0.0.1; migrar solo URLs locales conocidas.
  const urlLocal = (puerto) => (v) =>
    vacio(v) || v === 'http://localhost:' + puerto || v === 'http://127.0.0.1:' + puerto;
  // M2: con el mock local no valida el token, pero el backend necesita poder emitirlo.
  // Los mocks locales escuchan en 8082/8088/8089, no en 3002/3008.
  fijar(root, 'M2_URL', 'http://127.0.0.1:8082', (v) =>
    vacio(v) || v === 'http://localhost:3002' || urlLocal(8082)(v));
  fijar(root, 'M3_URL', 'http://127.0.0.1:3003', urlLocal(3003));
  // Por defecto se usa el mock local (3004). Si se configura el M4 real en
  // otro puerto, se respeta el valor elegido: solo se completa si está vacío.
  fijar(root, 'M4_URL', 'http://127.0.0.1:3004', vacio);
  fijar(root, 'M6_URL', 'http://127.0.0.1:3006', urlLocal(3006));
  fijar(root, 'M7_URL', 'http://127.0.0.1:3007', urlLocal(3007));
  fijar(root, 'M8_URL', 'http://127.0.0.1:8088', (v) =>
    vacio(v) || v === 'http://localhost:3008' || urlLocal(8088)(v));
  fijar(root, 'M9_URL', 'http://127.0.0.1:8089', urlLocal(8089));
  fijar(root, 'M2_MODO_TOKENS', 'hs256', vacio);
  fijar(root, 'M2_CLAVE_TOKENS', 'clave-desarrollo-m2-2026', vacio);
  fijar(root, 'M2_EMISOR_TOKENS', 'm1-identidad', vacio);
  fijar(root, 'M2_AUDIENCIA_TOKENS', 'm2-clientes', vacio);
  fijar(root, 'M2_CAMPO_ROLES', 'roles', vacio);
  fijar(root, 'M5_SERVICE_SUB', 'm5-solicitudes', vacio);
  fijar(root, 'M6_RABBITMQ_URL', 'amqp://m6:m6@localhost:5672', vacio);

  // Rutas del contrato v1.5.3. Si el .env local conserva una ruta legacy de los
  // mocks viejos, se migra; una ruta distinta elegida a mano se respeta.
  fijar(root, 'M3_RUTA_ENVIAR_OFERTAS', '/api/v1/solicitudes/ofertas/lotes', (v) =>
    vacio(v) || v === '/api/v1/integration/m5/offers' || v === '/offers');
  // El OpenAPI declara /conductores/{id_conductor}/estado; M5 usa esta variante
  // con /api/v1 y {id}. El mock acepta las dos.
  fijar(root, 'M3_RUTA_ESTADO_CONDUCTOR', '/api/v1/conductores/{id}/estado', (v) =>
    vacio(v) || v === '/api/v1/integration/drivers/dispatch-info' ||
    v === '/conductores/{id_conductor}/estado' || v === '/conductores/{id}/estado');
  quitar(root, 'M3_RUTA_CONDUCTOR_DETALLE');
  fijar(root, 'M4_RUTA_BUSCAR', '/api/v1/conductores/cercanos', (v) =>
    vacio(v) || v === '/conductores/cercanos');
  fijar(root, 'M4_RUTA_ESTIMACION', '/api/v1/rutas/estimacion', (v) =>
    vacio(v) || v === '/rutas/estimacion');
  fijar(root, 'M4_RUTA_RESERVAR', '/api/v1/conductores/{id}/reserva', (v) =>
    vacio(v) || v === '/reserva' || v === '/api/v1/reserva');
  fijar(root, 'M4_RUTA_LIBERAR', '/api/v1/conductores/{id}/reserva', (v) =>
    vacio(v) || v === '/api/v1/liberacion' || v === '/liberar' || v === '/api/v1/liberar');
  fijar(root, 'M6_RUTA_CREAR_VIAJE', '/api/v1/trips', (v) =>
    vacio(v) || v === '/trips');
  fijar(root, 'M7_RUTA_ESTIMACION', '/api/v1/tarifas/estimaciones', (v) =>
    vacio(v) || v === '/tarifas/estimaciones');

  fijar(front, 'FRONT_PORT', '3005', vacio);
  fijar(front, 'API_URL', 'http://127.0.0.1:3001', (v) =>
    vacio(v) || v === 'http://localhost:3001' || v === 'http://127.0.0.1:3001');
  fijar(front, 'INTERNAL_API_TOKEN', token, (v) => v !== token);
  fijar(front, 'KEYCLOAK_URL', 'http://localhost:8081');
  fijar(front, 'KEYCLOAK_REALM', 'ds-2026-realm');
  fijar(front, 'KEYCLOAK_CLIENT_ID', 'grupo-04');

  fs.writeFileSync('.env', root.join('\n').replace(/\n+$/, '') + '\n');
  fs.writeFileSync('front/.env', front.join('\n').replace(/\n+$/, '') + '\n');
}

// Falla temprano y con un mensaje accionable si el backend no podría arrancar.
function validarConfiguracion() {
  const lineas = fs.readFileSync('.env', 'utf8').split(/\r?\n/);
  const obtener = (k) => {
    const encontrada = lineas.find((l) => l.startsWith(k + '='));
    return encontrada ? encontrada.slice(k.length + 1).trim() : '';
  };
  const obligatorias = ['KEYCLOAK_URL', 'KEYCLOAK_REALM', 'JWT_AUDIENCE', 'INTERNAL_API_TOKEN'];
  const faltantes = obligatorias.filter((k) => !obtener(k));
  if (faltantes.length > 0) {
    throw new Error(
      'Faltan variables obligatorias en .env: ' + faltantes.join(', ') + '. ' +
      'Revisá .env.example o volvé a ejecutar este arranque para regenerarlas.'
    );
  }
  if (obtener('INTERNAL_API_TOKEN').length < 32) {
    throw new Error('INTERNAL_API_TOKEN debe tener al menos 32 caracteres.');
  }
  if (!obtener('M3_RUTA_ENVIAR_OFERTAS') || !obtener('M4_RUTA_BUSCAR') || !obtener('M6_RUTA_CREAR_VIAJE')) {
    throw new Error('Faltan rutas de integración en .env (M3, M4 o M6). Revisá .env.example.');
  }
}

// Verifica Docker Desktop y levanta los contenedores de MySQL y Keycloak en el puerto 8081.
function asegurarDocker() {
  try {
    execSync('docker info', { stdio: 'ignore' });
  } catch {
    throw new Error('Docker Desktop no esta en ejecucion. Abrilo e intenta nuevamente.');
  }

  execSync('docker compose -f bd/docker-compose.yml up -d', { stdio: 'inherit' });

  let existeKc = false;
  try {
    const nombre = execSync('docker ps -a --filter "name=^/keycloak$" --format "{{.Names}}"', {
      encoding: 'utf8',
    }).trim();
    existeKc = nombre === 'keycloak';
  } catch {}

  if (existeKc) {
    let puertoMapeado = '';
    try {
      puertoMapeado = execSync('docker port keycloak 8080', { encoding: 'utf8' });
    } catch {}
    let entorno = '';
    try {
      entorno = execSync('docker inspect keycloak --format "{{range .Config.Env}}{{println .}}{{end}}"', { encoding: 'utf8' });
    } catch {}
    if (!puertoMapeado.includes('8081')) {
      console.log('  - Recreando contenedor Keycloak en el puerto 8081...');
      execSync('docker rm -f keycloak', { stdio: 'ignore' });
      existeKc = false;
    } else if (!entorno.includes('KC_HOSTNAME=http://localhost:8081')) {
      // Contenedor viejo sin issuer fijo: se recrea. El realm y los usuarios se vuelven a crear abajo.
      console.log('  - Recreando contenedor Keycloak con issuer fijo (KC_HOSTNAME=http://localhost:8081)...');
      execSync('docker rm -f keycloak', { stdio: 'ignore' });
      existeKc = false;
    }
  }

  if (existeKc) {
    execSync('docker start keycloak', { stdio: 'ignore' });
    console.log('  - Contenedor Keycloak iniciado en http://localhost:8081');
  } else {
    console.log('  - Creando contenedor Keycloak en http://localhost:8081 (primera vez)...');
    execSync(
      DOCKER_RUN_KEYCLOAK,
      { stdio: 'inherit' }
    );
  }
}

// Genera el cliente Prisma y aplica el esquema en MySQL con reintentos hasta que esté listo.
async function sincronizarPrisma() {
  execSync('npm run db:generate', { stdio: 'inherit' });
  for (let i = 1; i <= 15; i++) {
    try {
      execSync('npm run db:push', { stdio: 'inherit' });
      return;
    } catch {
      console.log('  - Esperando a que MySQL termine de iniciar (' + i + '/15)...');
      await sleep(3000);
    }
  }
  throw new Error('No se pudo conectar con MySQL despues de 15 intentos.');
}

// Configura el realm ds-2026-realm, los roles y los usuarios de prueba en Keycloak.
async function configurarKeycloak() {
  const base = 'http://127.0.0.1:8081';
  const esperarMaster = async () => {
    for (let i = 1; i <= 30; i++) {
      try {
        const res = await fetch(base + '/realms/master');
        if (res.ok) return true;
      } catch {}
      console.log('  - Esperando Keycloak (' + i + '/30)...');
      await sleep(2000);
    }
    return false;
  };

  if (!(await esperarMaster())) {
    throw new Error('Keycloak no respondio en ' + base + ' despues de 60 segundos.');
  }

  const pedirToken = () =>
    fetch(base + '/realms/master/protocol/openid-connect/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'client_id=admin-cli&username=admin&password=Admin123!&grant_type=password',
    });

  let tokenRes = await pedirToken();
  if (tokenRes.status === 401) {
    console.log('  - Recreando contenedor Keycloak para sincronizar credenciales admin...');
    execSync('docker rm -f keycloak', { stdio: 'ignore' });
    execSync(
      DOCKER_RUN_KEYCLOAK,
      { stdio: 'inherit' }
    );
    if (!(await esperarMaster())) {
      throw new Error('Keycloak no respondio tras recrear el contenedor.');
    }
    tokenRes = await pedirToken();
  }

  if (!tokenRes.ok) {
    throw new Error('No se pudo autenticar contra Keycloak (' + tokenRes.status + '): ' + (await tokenRes.text()));
  }

  const tokenData = await tokenRes.json();
  const headers = {
    Authorization: 'Bearer ' + tokenData.access_token,
    'Content-Type': 'application/json',
  };

  const realmRes = await fetch(base + '/admin/realms/ds-2026-realm', { headers });
  if (realmRes.status === 404) {
    const crearRealm = await fetch(base + '/admin/realms', {
      method: 'POST',
      headers,
      body: JSON.stringify({ realm: 'ds-2026-realm', enabled: true }),
    });
    if (!crearRealm.ok) {
      throw new Error('No se pudo crear el realm ds-2026-realm (' + crearRealm.status + '): ' + (await crearRealm.text()));
    }
  } else if (!realmRes.ok) {
    throw new Error('Error consultando realm ds-2026-realm (' + realmRes.status + ')');
  }

  for (const rol of ['clientes-be', 'solicitud-be']) {
    const rolCheck = await fetch(base + '/admin/realms/ds-2026-realm/roles/' + rol, { headers });
    if (rolCheck.status === 404) {
      const crearRol = await fetch(base + '/admin/realms/ds-2026-realm/roles', {
        method: 'POST',
        headers,
        body: JSON.stringify({ name: rol }),
      });
      if (!crearRol.ok && crearRol.status !== 409) {
        throw new Error('No se pudo crear el rol ' + rol + ' (' + crearRol.status + ')');
      }
    }
  }

  const clientRes = await fetch(base + '/admin/realms/ds-2026-realm/clients?clientId=grupo-04', { headers });
  const clients = await clientRes.json();
  if (Array.isArray(clients) && clients.length === 0) {
    const crearCliente = await fetch(base + '/admin/realms/ds-2026-realm/clients', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        clientId: 'grupo-04',
        enabled: true,
        publicClient: true,
        standardFlowEnabled: true,
        directAccessGrantsEnabled: true,
        redirectUris: ['http://localhost:3005/*'],
        webOrigins: ['http://localhost:3005'],
        attributes: { 'pkce.code.challenge.method': 'S256' },
      }),
    });
    if (!crearCliente.ok && crearCliente.status !== 409) {
      throw new Error('No se pudo crear el cliente grupo-04 (' + crearCliente.status + ')');
    }
  }

  // Garantiza que los access tokens incluyan `aud=m5-g04`, que el backend valida (C-02).
  const asegurarAudiencia = async () => {
    const nombreScope = 'm5-audience';
    const mapper = {
      name: 'm5-g04-audience',
      protocol: 'openid-connect',
      protocolMapper: 'oidc-audience-mapper',
      config: {
        'included.custom.audience': 'm5-g04',
        'access.token.claim': 'true',
        'id.token.claim': 'false',
        'introspection.token.claim': 'true',
        'userinfo.token.claim': 'false',
      },
    };

    const scopesRes = await fetch(base + '/admin/realms/ds-2026-realm/client-scopes', { headers });
    if (!scopesRes.ok) {
      throw new Error('No se pudieron listar los client scopes (' + scopesRes.status + ')');
    }
    let scopes = await scopesRes.json();
    let scope = Array.isArray(scopes) ? scopes.find((s) => s.name === nombreScope) : null;

    if (!scope) {
      const crear = await fetch(base + '/admin/realms/ds-2026-realm/client-scopes', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: nombreScope,
          protocol: 'openid-connect',
          attributes: { 'include.in.token.scope': 'true' },
          protocolMappers: [mapper],
        }),
      });
      if (!crear.ok && crear.status !== 409) {
        throw new Error('No se pudo crear el client scope ' + nombreScope + ' (' + crear.status + ')');
      }
      const recarga = await fetch(base + '/admin/realms/ds-2026-realm/client-scopes', { headers });
      scopes = await recarga.json();
      scope = Array.isArray(scopes) ? scopes.find((s) => s.name === nombreScope) : null;
    } else {
      const detalle = await fetch(base + '/admin/realms/ds-2026-realm/client-scopes/' + scope.id, { headers });
      const completo = detalle.ok ? await detalle.json() : scope;
      const mappers = Array.isArray(completo.protocolMappers) ? completo.protocolMappers : [];
      if (!mappers.some((m) => m.name === mapper.name)) {
        const actualizar = await fetch(base + '/admin/realms/ds-2026-realm/client-scopes/' + scope.id, {
          method: 'PUT',
          headers,
          body: JSON.stringify({ ...completo, protocolMappers: [...mappers, mapper] }),
        });
        if (!actualizar.ok) {
          throw new Error('No se pudo actualizar el client scope ' + nombreScope + ' (' + actualizar.status + ')');
        }
      }
    }

    if (!scope || !scope.id) {
      throw new Error('El client scope ' + nombreScope + ' no quedó disponible.');
    }

    // Como default del realm aplica a grupo-04 y al cliente de servicio de M3.
    const defaultsRes = await fetch(base + '/admin/realms/ds-2026-realm/default-default-client-scopes', { headers });
    const defaults = defaultsRes.ok ? await defaultsRes.json() : [];
    const yaAsignado = Array.isArray(defaults) && defaults.some((s) => s.id === scope.id);
    if (!yaAsignado) {
      const asignar = await fetch(
        base + '/admin/realms/ds-2026-realm/default-default-client-scopes/' + scope.id,
        { method: 'PUT', headers }
      );
      if (!asignar.ok) {
        throw new Error('No se pudo asignar el client scope ' + nombreScope + ' (' + asignar.status + ')');
      }
    }

    // Refuerzo para clientes que ya existían antes de crear el scope.
    for (const clientId of ['grupo-04', 'm3-mock-client']) {
      const cliRes = await fetch(
        base + '/admin/realms/ds-2026-realm/clients?clientId=' + clientId,
        { headers }
      );
      if (!cliRes.ok) continue;
      const lista = await cliRes.json();
      const cliente = Array.isArray(lista) ? lista[0] : null;
      if (!cliente || !cliente.id) continue;
      const actualesRes = await fetch(
        base + '/admin/realms/ds-2026-realm/clients/' + cliente.id + '/default-client-scopes',
        { headers }
      );
      const actuales = actualesRes.ok ? await actualesRes.json() : [];
      if (Array.isArray(actuales) && actuales.some((s) => s.id === scope.id)) continue;
      await fetch(
        base + '/admin/realms/ds-2026-realm/clients/' + cliente.id + '/default-client-scopes/' + scope.id,
        { method: 'PUT', headers }
      );
    }
  };

  await asegurarAudiencia();

  const crearUsuario = async (username, password, rol) => {
    const uRes = await fetch(base + '/admin/realms/ds-2026-realm/users?username=' + username + '&exact=true', { headers });
    let users = await uRes.json();
    if (!Array.isArray(users) || users.length === 0) {
      const crearUsr = await fetch(base + '/admin/realms/ds-2026-realm/users', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          username,
          email: username + '@test.com',
          firstName: username,
          lastName: 'Demo',
          enabled: true,
          emailVerified: true,
          requiredActions: [],
          credentials: [{ type: 'password', value: password, temporary: false }],
        }),
      });
      if (!crearUsr.ok && crearUsr.status !== 409) {
        throw new Error('No se pudo crear el usuario ' + username + ' (' + crearUsr.status + ')');
      }
      const uRes2 = await fetch(base + '/admin/realms/ds-2026-realm/users?username=' + username + '&exact=true', { headers });
      users = await uRes2.json();
    }

    const userId = users[0] && users[0].id;
    const rolObj = await (await fetch(base + '/admin/realms/ds-2026-realm/roles/' + rol, { headers })).json();

    if (userId && rolObj && rolObj.id) {
      await fetch(base + '/admin/realms/ds-2026-realm/users/' + userId + '/role-mappings/realm', {
        method: 'POST',
        headers,
        body: JSON.stringify([rolObj]),
      });
    }
  };

  await crearUsuario('cliente', 'cliente123', 'clientes-be');
  await crearUsuario('operador', 'operador123', 'solicitud-be');

  const verificarRealm = await fetch(base + '/realms/ds-2026-realm');
  if (!verificarRealm.ok) {
    throw new Error('El realm ds-2026-realm no quedo disponible (' + verificarRealm.status + ').');
  }
  console.log('  - Realm ds-2026-realm, cliente grupo-04 y usuarios verificados.');
}

// Abre una nueva ventana de consola en Windows ejecutando el comando indicado.
function abrirConsola(titulo, comando, variablesEntorno = {}) {
  const child = spawn('cmd.exe', ['/c', 'start', titulo, 'cmd.exe', '/k', comando], {
    cwd: ROOT_DIR,
    detached: true,
    stdio: 'ignore',
    // Fija el puerto en el proceso hijo: un PORT heredado del entorno tiene
    // prioridad sobre el .env y puede hacer que dos servicios usen el mismo puerto.
    env: { ...process.env, ...variablesEntorno },
  });
  child.unref();
}

// Levanta los mocks M2-M9 si no están escuchando. Así el backend M5 nunca
// arranca sin M7 (tarifas) ni M8 (eventos), aunque se inicie desde este script.
async function asegurarMocks() {
  const m7 = await verificarHttp(3007, '/');
  const m8 = await verificarHttp(8088, '/');
  if (m7 && m8) {
    console.log('  - Mocks M2-M9 ya están respondiendo.');
    return;
  }

  console.log('  - Iniciando mocks M2-M9...');
  abrirConsola('M5 - Mocks (M2-M9)', 'node levantar-mocks.js');
  for (let i = 1; i <= 30; i++) {
    if ((await verificarHttp(3007, '/')) && (await verificarHttp(8088, '/'))) {
      console.log('  - Mocks M2-M9 respondiendo.');
      return;
    }
    await sleep(1000);
  }
  throw new Error('Los mocks M2-M9 no respondieron en 30 segundos.');
}

// Si los mocks ya corren con otro modo de M3 (simulado o real), se cierran para relanzarlos con el correcto.
async function reiniciarMocksSiCambioM3() {
  let modoActual = null;
  try {
    const r = await fetch('http://127.0.0.1:3999/estado', { signal: AbortSignal.timeout(1500) });
    if (r.ok) modoActual = (await r.json()).m3 || 'simulado';
  } catch {}
  const modoPedido = USAR_M3_REAL ? 'real' : 'simulado';
  if (modoActual && modoActual !== modoPedido) {
    console.log(`  - Los mocks corren con M3 ${modoActual}; se reinician con M3 ${modoPedido}.`);
    liberarPuertos([3999]);
    await sleep(1500);
  }
  if (!USAR_M3_REAL) {
    try {
      const corriendo = execSync('docker ps --filter "name=^/m5-m3-app$" --format "{{.Names}}"', { encoding: 'utf8' }).trim();
      if (corriendo) {
        console.log('  ! M3 real (m5-m3-app) sigue corriendo y ocupa el puerto 3003: el mock de M3 no va a poder arrancar.');
        console.log('    Detenelo con: docker compose -f compose.m3.yaml stop   (o arrancá con: arrancar-todo.bat m3)');
      }
    } catch {}
  }
}

// Realiza una petición HTTP GET simple para verificar disponibilidad.
function verificarHttp(puerto, ruta) {
  return new Promise((resolve) => {
    const req = http.get({ hostname: '127.0.0.1', port: puerto, path: ruta, timeout: 1500 }, (res) => {
      res.resume();
      resolve(res.statusCode >= 200 && res.statusCode < 500);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
  });
}

(async () => {
  try {
    console.log('==================================================');
    console.log('  M5 - Solicitudes y Despacho : Inicio Completo');
    console.log('==================================================');
    console.log('Directorio raiz: ' + ROOT_DIR + '\n');

    console.log('[1/7] Liberando puertos previos (3000, 3001 y 3005)...');
    liberarPuertos([3000, 3001, 3005]);

    console.log('[2/7] Sincronizando archivos .env...');
    sincronizarEnv();
    validarConfiguracion();

    console.log('[3/7] Verificando dependencias Node.js...');
    if (!fs.existsSync('node_modules')) execSync('npm install', { stdio: 'inherit' });
    if (!fs.existsSync('front/node_modules')) execSync('npm --prefix front install', { stdio: 'inherit' });

    console.log('[4/7] Iniciando MySQL y Keycloak en Docker...');
    asegurarDocker();

    console.log('[5/7] Generando Prisma y sincronizando MySQL...');
    await sincronizarPrisma();

    console.log('[6/7] Configurando realm, roles y usuarios en Keycloak...');
    await configurarKeycloak();

    if (USAR_M3_REAL) {
      console.log('[6.2/7] Modo M3 real: configurando Keycloak para M3-02...');
      const { configurarKeycloakM3, ENTORNO_M5_CON_M3 } = require('./integracion-m3');
      await configurarKeycloakM3();
      // Las consolas que se abren después heredan estas variables; dotenv y --env-file no las pisan.
      Object.assign(process.env, ENTORNO_M5_CON_M3);
    }
    await reiniciarMocksSiCambioM3();

    console.log('[6.5/7] Verificando mocks M2-M9 (M7 tarifas y M8 eventos)...');
    await asegurarMocks();

    console.log('[7/7] Iniciando Backend M5 (3001) y Frontend BFF (3005)...');
    abrirConsola('M5 - Backend (3001)', 'node src/main.js', { PORT: '3001' });
    abrirConsola('M5 - Frontend BFF (3005)', 'node --env-file=front/.env front/servidor.js', { FRONT_PORT: '3005' });

    let okBack = false;
    let okFront = false;
    // El backend abre la consola antes de conectar MySQL y Keycloak; en una
    // primera ejecución puede tardar bastante más que 15 segundos.
    const intentosSalud = 60;
    for (let i = 1; i <= intentosSalud; i++) {
      okBack = await verificarHttp(3001, '/health');
      // /api/health del BFF consulta al backend; no hacerlo hasta que M5 esté listo evita un ECONNREFUSED transitorio.
      okFront = okBack && await verificarHttp(3005, '/api/health');
      if (okBack && okFront) {
        console.log('  - Backend (3001) y Frontend BFF (3005) respondiendo correctamente.');
        break;
      }
      if (i === 1 || i % 5 === 0) {
        console.log('  - Esperando servicios (' + i + '/' + intentosSalud + '): ' +
          (!okBack ? 'falta backend 3001' : 'backend OK') + ', ' +
          (!okFront ? 'falta frontend 3005' : 'frontend OK'));
      }
      await sleep(1000);
    }

    if (!okBack || !okFront) {
      const caidos = [
        !okBack ? 'Backend M5 (3001)' : null,
        !okFront ? 'Frontend BFF (3005)' : null,
      ].filter(Boolean).join(' y ');
      throw new Error(
        'No respondió ' + caidos + ' después de ' + intentosSalud + ' segundos. ' +
        'Abrí la consola "M5 - Backend (3001)" y revisá el error real (por ejemplo, MySQL/Keycloak ' +
        'no disponibles o JWT_AUDIENCE vacío). El mensaje ECONNREFUSED del frontend significa que el ' +
        'backend no está escuchando; no es un problema de los mocks.'
      );
    }

    console.log('\n==================================================');
    console.log('  Servicios iniciados');
    console.log('==================================================');
    console.log('- Frontend / BFF : http://localhost:3005');
    console.log('- Backend API M5 : http://localhost:3001/health');
    console.log('- Keycloak       : http://localhost:8081 (admin / Admin123!)');
    console.log('- Usuario Cliente: cliente / cliente123');
    console.log('- Usuario Gestor : operador / operador123');
    if (USAR_M3_REAL) {
      console.log('- M3 real       : http://localhost:3003 (conductor m3-driver / m3-driver-123)');
      console.log('                  se levanta en la consola "M3 - Conductores y Vehiculos (3003)"');
    }
    console.log('==================================================\n');

    if (USAR_M3_REAL) {
      abrirConsola('M3 - Conductores y Vehiculos (3003)', 'node integracion-m3.js');
    }
  } catch (err) {
    console.error('\n[ERROR] ' + err.message);
    process.exitCode = 1;
  }
})();