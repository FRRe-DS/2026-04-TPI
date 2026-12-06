// Mapa de conductores de M4 dentro del front de M5. Misma lógica que el mapa.html de M4-14,
// pero los datos llegan por el BFF (GET /api/mapa/conductores), con el token del encargado.
(() => {
  const $ = (id) => document.getElementById(id);
  const INTERVALO_MS = 2000;
  const marcadores = new Map();
  const visibles = { AUTO: true, MOTO: true };
  let mapa = null;
  let centrado = false;
  let ultimos = [];

  function aviso(texto, tipo = 'error') {
    const n = $('notice');
    if (!texto) { n.className = 'notice'; n.textContent = ''; return; }
    n.className = `notice visible ${tipo}`;
    n.textContent = texto;
  }

  function icono(tipo) {
    const auto = tipo === 'AUTO';
    return L.divIcon({
      className: '',
      html: `<div class="marcador ${auto ? 'auto' : 'moto'}"></div>`,
      iconSize: auto ? [18, 29] : [11, 24],
      iconAnchor: auto ? [9, 14] : [5, 12],
    });
  }

  function dibujar(conductores) {
    let autos = 0;
    let motos = 0;
    const actuales = new Set();

    for (const c of conductores) {
      const id = String(c.conductor_id);
      const tipo = String(c.tipo_vehiculo || '').toUpperCase();
      const lat = Number(c.latitud);
      const lon = Number(c.longitud);
      if (!['AUTO', 'MOTO'].includes(tipo) || !Number.isFinite(lat) || !Number.isFinite(lon) ||
          lat < -90 || lat > 90 || lon < -180 || lon > 180) continue;

      actuales.add(id);
      if (tipo === 'AUTO') autos += 1; else motos += 1;

      let dato = marcadores.get(id);
      if (!dato) {
        const marker = L.marker([lat, lon], { icon: icono(tipo), title: `${tipo} · ${id}` });
        marker.bindTooltip(`${tipo === 'AUTO' ? 'Auto' : 'Moto'} · ${id.slice(0, 8)}…`);
        dato = { tipo, marker };
        marcadores.set(id, dato);
      }
      dato.marker.setLatLng([lat, lon]);
      if (dato.tipo !== tipo) { dato.tipo = tipo; dato.marker.setIcon(icono(tipo)); }

      const visible = visibles[tipo];
      if (visible && !mapa.hasLayer(dato.marker)) dato.marker.addTo(mapa);
      if (!visible && mapa.hasLayer(dato.marker)) mapa.removeLayer(dato.marker);

      if (!centrado) { mapa.setView([lat, lon], 14); centrado = true; }
    }

    for (const [id, dato] of marcadores) {
      if (!actuales.has(id)) { mapa.removeLayer(dato.marker); marcadores.delete(id); }
    }

    $('total').textContent = autos + motos;
    $('autos').textContent = autos;
    $('motos').textContent = motos;
  }

  async function actualizar() {
    try {
      const r = await fetch('/api/mapa/conductores', { cache: 'no-store' });
      const datos = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(datos.error || `HTTP ${r.status}`);
      ultimos = Array.isArray(datos.conductores) ? datos.conductores : [];
      dibujar(ultimos);
      $('actualizado').textContent = `Actualizado ${new Date().toLocaleTimeString('es-AR')}`;
      aviso(ultimos.length === 0 ? 'M4 no informa conductores disponibles en este momento.' : '', 'info');
    } catch (error) {
      $('actualizado').textContent = 'Sin conexión con M4';
      aviso(`${error.message} Si M4 no está levantado, arrancalo con arrancar-todo.bat (puerto 3000).`);
    }
  }

  (async () => {
    await window.authReady;
    if (window.authRole !== 'solicitud-be' || typeof L === 'undefined') return;

    mapa = L.map('mapa', { minZoom: 3, maxZoom: 16 }).setView([-27.451, -58.986], 14);
    L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}', {
      minZoom: 3, maxZoom: 16, attribution: '&copy; Esri',
    }).addTo(mapa);

    document.querySelectorAll('.filter-button').forEach((boton) => {
      boton.addEventListener('click', () => {
        const tipo = boton.dataset.tipo;
        visibles[tipo] = !visibles[tipo];
        boton.classList.toggle('activo', visibles[tipo]);
        boton.setAttribute('aria-pressed', String(visibles[tipo]));
        dibujar(ultimos);
      });
    });

    await actualizar();
    setInterval(actualizar, INTERVALO_MS);
  })().catch((error) => console.error('No se pudo iniciar el mapa:', error));
})();
