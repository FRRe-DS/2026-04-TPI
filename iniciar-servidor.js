const fs = require('node:fs');
const crypto = require('node:crypto');
const http = require('node:http');
const { execSync, spawn } = require('node:child_process');

const ROOT_DIR = __dirname;
process.chdir(ROOT_DIR);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
  // M2: con el mock local no valida el token, pero el backend necesita poder emitirlo.
  // Los mocks locales escuchan en 8082/8088/8089, no en 3002/3008.
  fijar(root, 'M2_URL', 'http://localhost:8082', (v) => v === 'http://localhost:3002' || vacio(v));
  fijar(root, 'M8_URL', 'http://localhost:8088', (v) => v === 'http://localhost:3008' || vacio(v));
  fijar(root, 'M9_URL', 'http://localhost:8089', vacio);
  fijar(root, 'M2_MODO_TOKENS', 'hs256', vacio);
  fijar(root, 'M2_CLAVE_TOKENS', 'clave-desarrollo-m2-2026', vacio);
  fijar(root, 'M2_EMISOR_TOKENS', 'm1-identidad', vacio);
  fijar(root, 'M2_AUDIENCIA_TOKENS', 'm2-clientes', vacio);
  fijar(root, 'M2_CAMPO_ROLES', 'roles', vacio);
  fijar(root, 'M5_SERVICE_SUB', 'm5-solicitudes', vacio);
  fijar(root, 'M6_RABBITMQ_URL', 'amqp://m6:m6@localhost:5672', vacio);

  fijar(front, 'FRONT_PORT', '3005', vacio);
  fijar(front, 'API_URL', 'http://localhost:3001');
  fijar(front, 'INTERNAL_API_TOKEN', token, (v) => v !== token);
  fijar(front, 'KEYCLOAK_URL', 'http://localhost:8081');
  fijar(front, 'KEYCLOAK_REALM', 'ds-2026-realm');
  fijar(front, 'KEYCLOAK_CLIENT_ID', 'grupo-04');

  fs.writeFileSync('.env', root.join('\n').replace(/\n+$/, '') + '\n');
  fs.writeFileSync('front/.env', front.join('\n').replace(/\n+$/, '') + '\n');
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
    if (!puertoMapeado.includes('8081')) {
      console.log('  - Recreando contenedor Keycloak en el puerto 8081...');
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
      'docker run -d --name keycloak -p 127.0.0.1:8081:8080 -e KC_BOOTSTRAP_ADMIN_USERNAME=admin -e KC_BOOTSTRAP_ADMIN_PASSWORD=Admin123! quay.io/keycloak/keycloak:26.8.1 start-dev',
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
      'docker run -d --name keycloak -p 127.0.0.1:8081:8080 -e KC_BOOTSTRAP_ADMIN_USERNAME=admin -e KC_BOOTSTRAP_ADMIN_PASSWORD=Admin123! quay.io/keycloak/keycloak:26.8.1 start-dev',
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
function abrirConsola(titulo, comando) {
  const child = spawn('cmd.exe', ['/c', 'start', titulo, 'cmd.exe', '/k', comando], {
    cwd: ROOT_DIR,
    detached: true,
    stdio: 'ignore',
  });
  child.unref();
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

    console.log('[1/7] Liberando puertos previos (3001 y 3005)...');
    liberarPuertos([3001, 3005]);

    console.log('[2/7] Sincronizando archivos .env...');
    sincronizarEnv();

    console.log('[3/7] Verificando dependencias Node.js...');
    if (!fs.existsSync('node_modules')) execSync('npm install', { stdio: 'inherit' });
    if (!fs.existsSync('front/node_modules')) execSync('npm --prefix front install', { stdio: 'inherit' });

    console.log('[4/7] Iniciando MySQL y Keycloak en Docker...');
    asegurarDocker();

    console.log('[5/7] Generando Prisma y sincronizando MySQL...');
    await sincronizarPrisma();

    console.log('[6/7] Configurando realm, roles y usuarios en Keycloak...');
    await configurarKeycloak();

    console.log('[7/7] Iniciando Backend M5 (3001) y Frontend BFF (3005)...');
    abrirConsola('M5 - Backend (3001)', 'node src/main.js');
    abrirConsola('M5 - Frontend BFF (3005)', 'node --env-file=front/.env front/servidor.js');

    for (let i = 0; i < 15; i++) {
      const okBack = await verificarHttp(3001, '/health');
      const okFront = await verificarHttp(3005, '/api/health');
      if (okBack && okFront) {
        console.log('  - Backend (3001) y Frontend BFF (3005) respondiendo correctamente.');
        break;
      }
      await sleep(1000);
    }

    console.log('\n==================================================');
    console.log('  Servicios iniciados');
    console.log('==================================================');
    console.log('- Frontend / BFF : http://localhost:3005');
    console.log('- Backend API M5 : http://localhost:3001/health');
    console.log('- Keycloak       : http://localhost:8081 (admin / Admin123!)');
    console.log('- Usuario Cliente: cliente / cliente123');
    console.log('- Usuario Gestor : operador / operador123');
    console.log('==================================================\n');
  } catch (err) {
    console.error('\n[ERROR] ' + err.message);
    process.exitCode = 1;
  }
})();