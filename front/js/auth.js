(() => {
  const pgRols = {
    '/ventana-de-solicitud.html': 'clientes-be',
    '/viaje-activo.html': 'clientes-be',
    '/solicitudes.html': 'solicitud-be',
    '/mapa.html': 'solicitud-be',
    '/simulacion.html': 'solicitud-be',
    '/conductores.html': 'solicitud-be'
  };
  const hmRol = {
    'clientes-be': '/ventana-de-solicitud.html',
    'solicitud-be': '/solicitudes.html'
  };
  const lnkRol = { cliente: 'clientes-be', encargado: 'solicitud-be' };
  const tripKey = 'viajeActivo';
  const curPath = location.pathname === '/' ? '/ventana-de-solicitud.html' : location.pathname;
  const reqRol = pgRols[curPath];
  const natFetch = window.fetch.bind(window);

  if (reqRol) document.documentElement.style.visibility = 'hidden';

  function waitDom() {
    return document.readyState === 'loading'
      ? new Promise(res => document.addEventListener('DOMContentLoaded', res, { once: true }))
      : Promise.resolve();
  }

  window.fetch = async (inp, opts = {}) => {
    const reqUrl = typeof inp === 'string' ? inp : inp.url;
    if (!reqUrl.includes('/api/')) return natFetch(inp, opts);

    await window.authReady;
    await window.keycloak.updateToken(30);
    const hdrs = new Headers(opts.headers || (inp instanceof Request ? inp.headers : undefined));
    hdrs.set('Authorization', `Bearer ${window.keycloak.token}`);
    return natFetch(inp, { ...opts, headers: hdrs });
  };

  function logout() {
    try { sessionStorage.removeItem(tripKey); } catch {}
    window.keycloak.logout();
  }

  async function showMsg(ttl, lns, wLog) {
    await waitDom();
    document.documentElement.style.visibility = '';
    const main = document.createElement('main');
    main.style.cssText = 'font:16px sans-serif;padding:3rem';
    const h1 = document.createElement('h1');
    h1.textContent = ttl;
    main.appendChild(h1);
    for (const ln of lns) {
      const p = document.createElement('p');
      p.textContent = ln;
      main.appendChild(p);
    }
    if (wLog) {
      const btn = document.createElement('button');
      btn.textContent = 'Cerrar sesión';
      btn.addEventListener('click', logout);
      main.appendChild(btn);
    }
    document.body.replaceChildren(main);
  }

  window.authReady = (async () => {
    const cfgRes = await natFetch('/auth-config.json');
    if (!cfgRes.ok) throw new Error('No se pudo obtener la configuración de autenticación.');
    const cfg = await cfgRes.json();
    if (!cfg.url || !cfg.realm || !cfg.clientId) {
      throw new Error('Falta configurar KEYCLOAK_URL, KEYCLOAK_REALM o KEYCLOAK_CLIENT_ID.');
    }

    const { default: Keycloak } = await import('/node_modules/keycloak-js/lib/keycloak.js');
    const kc = new Keycloak({ url: cfg.url, realm: cfg.realm, clientId: cfg.clientId });
    window.keycloak = kc;
    await kc.init({ onLoad: 'login-required', pkceMethod: 'S256', checkLoginIframe: false });

    const rols = kc.realmAccess?.roles || [];
    const hasCli = rols.includes('clientes-be');
    const hasMgr = rols.includes('solicitud-be');
    if (!hasCli && !hasMgr) {
      await showMsg('Sin permiso asignado', ['Tu usuario no tiene asignado un rol habilitado para el módulo 5.'], true);
      return;
    }

    const rol = reqRol && rols.includes(reqRol)
      ? reqRol
      : hasCli ? 'clientes-be' : 'solicitud-be';

    if (reqRol && !rols.includes(reqRol)) {
      location.replace(hmRol[rol]);
      return;
    }

    await waitDom();
    document.querySelectorAll('[data-role-link]').forEach(lnk => {
      const ndRol = lnkRol[lnk.dataset.roleLink];
      if (!ndRol || ndRol !== rol) lnk.remove();
    });
    document.querySelectorAll('[data-home-link]').forEach(lnk => {
      lnk.setAttribute('href', hmRol[rol]);
    });
    document.querySelectorAll('[data-logout]').forEach(btn => btn.addEventListener('click', logout));
    window.authRole = rol;
    document.documentElement.style.visibility = '';
  })().catch(async err => {
    console.error('Error de autenticación:', err);
    await showMsg('Error de autenticación', [
      String(err.message || err),
      'Verificá la configuración del Keycloak central y recargá.'
    ], false);
    throw err;
  });
})();