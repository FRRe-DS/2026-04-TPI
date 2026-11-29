// =============================================================================
// AUTENTICACIÓN DEL NAVEGADOR (login con Keycloak)
// =============================================================================
// Se carga en todas las páginas antes del JavaScript propio. Expone:
//   window.authReady: promesa que termina cuando Keycloak validó la sesión.
//   window.keycloak: instancia autenticada de Keycloak.
//   window.authRole: rol de la página actual.
// También agrega el token a las llamadas /api/ y configura navegación/logout.
// =============================================================================

(() => {
  const pageRoles = {
    '/ventana-de-solicitud.html': 'clientes-be',
    '/viaje-activo.html': 'clientes-be',
    '/solicitudes.html': 'solicitud-be'
  };
  const homeByRole = {
    'clientes-be': '/ventana-de-solicitud.html',
    'solicitud-be': '/solicitudes.html'
  };
  const roleOfLink = { cliente: 'clientes-be', encargado: 'solicitud-be' };
  const ACTIVE_TRIP_KEY = 'viajeActivo';
  const path = location.pathname === '/' ? '/ventana-de-solicitud.html' : location.pathname;
  const requiredRole = pageRoles[path];
  const nativeFetch = window.fetch.bind(window);

  window.fetch = async (input, options = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    if (!url.includes('/api/')) return nativeFetch(input, options);

    await window.authReady;
    await window.keycloak.updateToken(30);
    const headers = new Headers(options.headers || (input instanceof Request ? input.headers : undefined));
    headers.set('Authorization', `Bearer ${window.keycloak.token}`);
    return nativeFetch(input, { ...options, headers });
  };

  function logout() {
    try { sessionStorage.removeItem(ACTIVE_TRIP_KEY); } catch { /* El logout no debe bloquearse. */ }
    window.keycloak.logout();
  }

  function showMessage(title, lines, withLogout) {
    const main = document.createElement('main');
    main.style.cssText = 'font:16px sans-serif;padding:3rem';
    const heading = document.createElement('h1');
    heading.textContent = title;
    main.appendChild(heading);
    for (const line of lines) {
      const paragraph = document.createElement('p');
      paragraph.textContent = line;
      main.appendChild(paragraph);
    }
    if (withLogout) {
      const button = document.createElement('button');
      button.textContent = 'Cerrar sesión';
      button.addEventListener('click', logout);
      main.appendChild(button);
    }
    document.body.replaceChildren(main);
  }

  window.authReady = (async () => {
    const configResponse = await nativeFetch('/auth-config.json');
    if (!configResponse.ok) throw new Error('No se pudo obtener la configuración de autenticación.');
    const config = await configResponse.json();
    if (!config.url || !config.realm || !config.clientId) {
      throw new Error('Falta configurar KEYCLOAK_URL, KEYCLOAK_REALM o KEYCLOAK_CLIENT_ID.');
    }

    const { default: Keycloak } = await import('/node_modules/keycloak-js/lib/keycloak.js');
    const keycloak = new Keycloak({ url: config.url, realm: config.realm, clientId: config.clientId });
    window.keycloak = keycloak;
    await keycloak.init({ onLoad: 'login-required', pkceMethod: 'S256', checkLoginIframe: false });

    const roles = keycloak.realmAccess?.roles || [];
    const hasClient = roles.includes('clientes-be');
    const hasManager = roles.includes('solicitud-be');
    if (!hasClient && !hasManager) {
      showMessage('Sin permiso asignado', ['Tu usuario no tiene asignado un rol habilitado para el módulo 5.'], true);
      return;
    }

    // Si posee ambos roles, se respeta el rol requerido por la página visitada.
    // Si solo posee uno, ese rol determina su pantalla de inicio.
    const role = requiredRole && roles.includes(requiredRole)
      ? requiredRole
      : hasClient ? 'clientes-be' : 'solicitud-be';

    if (requiredRole && !roles.includes(requiredRole)) {
      location.replace(homeByRole[role]);
      return;
    }

    document.querySelectorAll('[data-role-link]').forEach(link => {
      const neededRole = roleOfLink[link.dataset.roleLink];
      if (!neededRole || !roles.includes(neededRole)) link.remove();
    });
    document.querySelectorAll('[data-home-link]').forEach(link => {
      link.setAttribute('href', homeByRole[role]);
    });
    document.querySelectorAll('[data-logout]').forEach(button => button.addEventListener('click', logout));
    window.authRole = role;
  })().catch(error => {
    console.error('Error de autenticación:', error);
    showMessage('Error de autenticación', [
      String(error.message || error),
      'Verificá la configuración del Keycloak central y recargá.'
    ], false);
    throw error;
  });
})();
