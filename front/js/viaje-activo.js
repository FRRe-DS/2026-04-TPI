(() => {
  const raw = sessionStorage.getItem("viajeActivo");
  if (!raw) {
    location.replace("/ventana-de-solicitud.html");
    return;
  }

  let sol;
  try { sol = JSON.parse(raw); } catch {
    sessionStorage.removeItem("viajeActivo");
    location.replace("/ventana-de-solicitud.html");
    return;
  }

  const $ = id => document.getElementById(id);
  const estMap = {
    pendiente: { titulo: "Solicitud recibida", detalle: "Estamos preparando la búsqueda de un conductor." },
    buscando: { titulo: "Buscando conductor", detalle: "Estamos buscando un conductor para tu viaje." },
    asignada: { titulo: "Conductor asignado", detalle: "Tu solicitud ya tiene un conductor asignado." },
    sin_disponibilidad: { titulo: "No encontramos conductor", detalle: "No hay conductores disponibles para este recorrido." },
    cancelada: { titulo: "Viaje cancelado", detalle: "La solicitud fue cancelada." }
  };
  const estFin = new Set(["asignada", "sin_disponibilidad", "cancelada"]);

  function fmtPto(val) {
    return val && Number.isFinite(Number(val.lat)) && Number.isFinite(Number(val.lng))
      ? `${Number(val.lat).toFixed(5)}, ${Number(val.lng).toFixed(5)}`
      : "—";
  }

  function fmtCst(val, mon) {
    if (val == null || !Number.isFinite(Number(val))) return "A definir";
    try {
      return new Intl.NumberFormat("es-AR", {
        style: "currency",
        currency: mon || "ARS"
      }).format(Number(val));
    } catch {
      return `${mon || "ARS"} ${val}`;
    }
  }

  function mostrarSol(act) {
    sol = { ...sol, ...act };
    const est = String(sol.estado || "buscando").toLowerCase();
    const msg = estMap[est] || { titulo: est, detalle: "Estado actualizado por el backend." };
    $("trip-heading").textContent = msg.titulo;
    $("trip-message").textContent = msg.detalle;
    $("trip-status").textContent = msg.titulo;
    $("trip-origin").textContent = fmtPto(sol.origen);
    $("trip-destination").textContent = fmtPto(sol.destino);
    $("trip-client").textContent = sol.clienteNombre || "Cliente";
    $("trip-id").textContent = sol.solicitudId || "—";
    $("trip-vehicle").textContent = sol.tipoVehiculo === "AUTO"
      ? "Auto"
      : sol.tipoVehiculo === "MOTO" ? "Moto" : sol.tipoVehiculo || "—";
    $("trip-vehicle-id").textContent = sol.vehiculo_id || "Sin asignar";
    $("trip-driver").textContent = sol.conductorId || "Sin asignar";
    $("trip-cost").textContent = fmtCst(sol.costo, sol.moneda);
    $("trip-created").textContent = sol.creadaEn
      ? new Date(sol.creadaEn).toLocaleString("es-AR")
      : "—";
    const esFin = estFin.has(est);
    $("cancel-trip").hidden = esFin;
    $("new-request").hidden = !esFin;
    if (esFin) {
      sessionStorage.removeItem("viajeActivo");
    } else {
      sessionStorage.setItem("viajeActivo", JSON.stringify(sol));
    }
  }

  mostrarSol(sol);

  let snd;
  async function actEst() {
    if (!sol.solicitudId) return;
    try {
      const res = await fetch(`/api/solicitudes/${encodeURIComponent(sol.solicitudId)}`, {
        headers: { Accept: "application/json" },
        cache: "no-store"
      });
      const dat = await res.json();
      if (!res.ok) throw new Error(dat.error || `Error HTTP ${res.status}`);
      const act = dat.solicitud || dat;
      mostrarSol({ ...act, clienteNombre: sol.clienteNombre });
      if (estFin.has(String(act.estado || "").toLowerCase())) clearInterval(snd);
    } catch (err) {
      console.warn("No se pudo actualizar el estado de la solicitud:", err.message);
    }
  }
  snd = setInterval(actEst, 4000);
  if (estFin.has(String(sol.estado || "").toLowerCase())) clearInterval(snd);

  $("cancel-trip").addEventListener("click", async evt => {
    const btn = evt.currentTarget;
    btn.disabled = true;
    btn.textContent = "Cancelando…";
    try {
      const res = await fetch(`/api/solicitudes/${encodeURIComponent(sol.solicitudId)}/cancelar`, { method: "POST" });
      const dat = await res.json();
      if (!res.ok) throw new Error(dat.error || "No se pudo cancelar el viaje.");
      sol = dat.solicitud || dat;
      mostrarSol(sol);
      clearInterval(snd);
      $("feedback").textContent = "El viaje fue cancelado.";
      btn.textContent = "Viaje cancelado";
      $("new-request").hidden = false;
    } catch (err) {
      $("feedback").textContent = err.message;
      btn.disabled = false;
      btn.textContent = "Cancelar viaje";
    }
  });
})();