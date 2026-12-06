// Muestra el nombre del encargado en el encabezado de las pantallas de encargado.
(() => {
  const $ = (id) => document.getElementById(id);
  (async () => {
    try {
      await window.authReady;
      if (!window.keycloak) return;
      const perfil = await window.keycloak.loadUserProfile();
      const nombre = [perfil.firstName, perfil.lastName].filter(Boolean).join(' ').trim() ||
        perfil.username || window.keycloak.tokenParsed?.preferred_username || 'Encargado';
      $('client-name').textContent = nombre;
      $('client-avatar').textContent = nombre.split(/\s+/).filter(Boolean).slice(0, 2)
        .map((p) => p[0].toLocaleUpperCase('es-AR')).join('') || 'EN';
    } catch {
      $('client-name').textContent = 'Encargado';
    }
  })();
})();
