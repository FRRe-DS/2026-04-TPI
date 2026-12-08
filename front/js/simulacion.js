// Panel de control de los módulos simulados (levantar-mocks.js), vía el BFF de M5.
(() => {
  const $ = (id) => document.getElementById(id);
  const INTERVALO_MS = 3000;
  let editando = false;

  function aviso(texto, tipo = 'error') {
    const n = $('notice');
    if (!texto) { n.className = 'notice'; n.textContent = ''; return; }
    n.className = `notice visible ${tipo}`;
    n.textContent = texto;
  }

  async function llamar(ruta, opciones = {}) {
    const r = await fetch(ruta, { cache: 'no-store', ...opciones, headers: { 'Content-Type': 'application/json', ...(opciones.headers || {}) } });
    const datos = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(datos.error || `HTTP ${r.status}`);
    return datos;
  }

  function corto(id) {
    return id ? `${String(id).slice(0, 8)}…` : '—';
  }

  function pintar(estado) {
    const cfg = estado.config || {};
    const m3Real = estado.m3 === 'real';
    $('m3-real-aviso').classList.toggle('visible', m3Real);
    $('m3Modo').disabled = m3Real;
    $('m3DemoraMs').disabled = m3Real;
    if (!editando) {
      $('m3Modo').value = cfg.m3Modo ?? 'aceptar';
      $('m3DemoraMs').value = cfg.m3DemoraMs ?? 0;
      $('m2Estado').value = cfg.m2Estado ?? 'ACTIVO';
      $('m4SinConductores').checked = Boolean(cfg.m4SinConductores);
      $('m4Conflicto').checked = Boolean(cfg.m4Conflicto);
    }
    $('lotes').textContent = estado.lotesRecibidos ?? 0;
    $('respondidas').textContent = estado.ofertasRespondidas ?? 0;
    $('viajes').textContent = estado.viajesCreados ?? 0;
    $('reservados').textContent = Array.isArray(estado.reservados) ? estado.reservados.length : 0;

    const lista = $('decisiones');
    const decisiones = Array.isArray(estado.ultimasDecisiones) ? estado.ultimasDecisiones : [];
    lista.replaceChildren(...decisiones.map((d) => {
      const li = document.createElement('li');
      const badge = document.createElement('span');
      badge.className = `badge ${d.respuesta === 'aceptado' ? 'aceptado' : 'rechazado'}`;
      badge.textContent = d.respuesta || '—';
      const texto = document.createElement('span');
      
      const sol = document.createElement('code');
      sol.textContent = `solicitud ${corto(d.solicitudId)}`;
      const of = document.createElement('code');
      of.textContent = ` · oferta ${corto(d.ofertaId)} · conductor ${corto(d.conductorId)}`;
      texto.append(sol, of);
      const http = document.createElement('span');
      const ok = Number(d.http) >= 200 && Number(d.http) < 300;
      http.className = ok ? 'http-ok' : 'http-err';
      http.textContent = `HTTP ${d.http ?? '—'}`;
      http.title = d.en ? new Date(d.en).toLocaleString('es-AR') : '';
      li.append(badge, texto, http);
      return li;
    }));
    $('decisiones-caption').textContent = decisiones.length
      ? `Las ${decisiones.length} más recientes (M5 contesta 200, 409 o 410 según el contrato).`
      : 'Todavía no hubo respuestas. Creá una solicitud para ver el despacho.';
  }

  async function refrescar() {
    try {
      pintar(await llamar('/api/simulacion/estado'));
      if ($('notice').classList.contains('error')) aviso('');
    } catch (error) {
      aviso(`${error.message} Levantá los mocks con: node levantar-mocks.js`);
    }
  }

  (async () => {
    await window.authReady;
    if (window.authRole !== 'solicitud-be') return;

    const form = $('config-form');
    form.addEventListener('focusin', () => { editando = true; });
    form.addEventListener('focusout', () => { setTimeout(() => { editando = form.contains(document.activeElement); }, 0); });

    form.addEventListener('submit', async (evento) => {
      evento.preventDefault();
      try {
        const respuesta = await llamar('/api/simulacion/config', {
          method: 'POST',
          body: JSON.stringify({
            m3Modo: $('m3Modo').value,
            m3DemoraMs: Number($('m3DemoraMs').value || 0),
            m2Estado: $('m2Estado').value,
            m4SinConductores: $('m4SinConductores').checked,
            m4Conflicto: $('m4Conflicto').checked,
          }),
        });
        editando = false;
        pintar(respuesta.estado || {});
        aviso('Escenario aplicado. Afecta a los próximos lotes de ofertas.', 'success');
      } catch (error) {
        aviso(error.message);
      }
    });

    $('reset-button').addEventListener('click', async () => {
      try {
        const respuesta = await llamar('/api/simulacion/reset', { method: 'POST' });
        editando = false;
        pintar(respuesta.estado || {});
        aviso('Mocks reiniciados: se descartaron las respuestas pendientes y los contadores.', 'success');
      } catch (error) {
        aviso(error.message);
      }
    });

    $('refresh-button').addEventListener('click', refrescar);
    await refrescar();
    setInterval(refrescar, INTERVALO_MS);
  })().catch((error) => console.error('No se pudo iniciar el panel de simulación:', error));
})();
