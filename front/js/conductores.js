// Conductores de M3 real dentro del front de M5 (GET /api/m3/conductores, vía el BFF).
(() => {
  const $ = (id) => document.getElementById(id);
  const INTERVALO_MS = 5000;

  function aviso(texto, tipo = 'error') {
    const n = $('notice');
    if (!texto) { n.className = 'notice'; n.textContent = ''; return; }
    n.className = `notice visible ${tipo}`;
    n.textContent = texto;
  }

  function celda(texto, clase) {
    const td = document.createElement('td');
    if (clase) {
      const span = document.createElement('span');
      span.className = clase;
      span.textContent = texto;
      td.append(span);
    } else {
      td.textContent = texto;
    }
    return td;
  }

  const CLASE_ESTADO = { DISPONIBLE: 'status asignada', CONECTADO: 'status buscando', OCUPADO: 'status pendiente', DESCONECTADO: 'status cancelada' };

  function pintar(conductores) {
    const filas = conductores.map((c) => {
      const tr = document.createElement('tr');
      const nombre = [c.nombre, c.apellido].filter(Boolean).join(' ') || 'Sin nombre';
      const td = document.createElement('td');
      const n = document.createElement('span');
      n.className = 'request-id';
      n.textContent = nombre;
      const id = document.createElement('span');
      id.className = 'request-client';
      id.textContent = c.id;
      td.append(n, id);
      const vehiculo = (c.vehiculos || []).find((v) => v.id === c.id_vehiculo_activo);
      const ubicacion = Number.isFinite(c.latitud) && Number.isFinite(c.longitud)
        ? `${c.latitud.toFixed(5)}, ${c.longitud.toFixed(5)}${c.fecha_act_ubic ? ' · ' + new Date(c.fecha_act_ubic).toLocaleTimeString('es-AR') : ''}`
        : 'Sin ubicación';
      tr.append(
        td,
        celda(c.habilitacion || '—', c.habilitacion === 'APROBADA' ? 'status asignada' : 'status pendiente'),
        celda(c.estado || '—', CLASE_ESTADO[c.estado] || 'status'),
        celda(vehiculo ? `${vehiculo.tipo} · ${vehiculo.marca || ''} ${vehiculo.modelo || ''} · ${vehiculo.patente || ''}`.replace(/\s+/g, ' ') : 'Sin vehículo activo'),
        celda(ubicacion)
      );
      return tr;
    });
    $('conductores-body').replaceChildren(...filas);
    $('total').textContent = conductores.length;
    $('habilitados').textContent = conductores.filter((c) => c.habilitacion === 'APROBADA').length;
    $('disponibles').textContent = conductores.filter((c) => c.estado === 'DISPONIBLE').length;
    $('shown-count').textContent = `${conductores.length} conductor${conductores.length === 1 ? '' : 'es'}`;
  }

  async function actualizar() {
    try {
      const r = await fetch('/api/m3/conductores', { cache: 'no-store' });
      const datos = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(datos.error || `HTTP ${r.status}`);
      pintar(datos.conductores || []);
      $('caption').textContent = `Actualizado ${new Date().toLocaleTimeString('es-AR')}`;
      aviso('');
    } catch (error) {
      $('caption').textContent = 'Sin datos de M3';
      aviso(error.message);
    }
  }

  (async () => {
    await window.authReady;
    if (window.authRole !== 'solicitud-be') return;
    try {
      const estado = await (await fetch('/api/m3/estado', { cache: 'no-store' })).json();
      if (estado.front_url) $('abrir-m3').href = estado.front_url;
      if (!estado.configurado) aviso('M3 real no está activo: este entorno usa el mock de M3. Arrancá con «arrancar-todo.bat m3» para usar M3-02.', 'info');
      else if (!estado.disponible) aviso('M3 todavía no responde en el puerto 3003. La primera vez tarda varios minutos en compilarse.', 'info');
    } catch {}
    $('refresh-button').addEventListener('click', actualizar);
    await actualizar();
    setInterval(actualizar, INTERVALO_MS);
  })().catch((error) => console.error('No se pudo iniciar la pantalla de conductores:', error));
})();
