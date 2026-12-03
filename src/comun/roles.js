const ROLES = Object.freeze({
  CLIENTE: "CLIENTE",
  CONDUCTOR: "CONDUCTOR",
  OPERADOR: "OPERADOR",
  ADMINISTRADOR: "ADMINISTRADOR",
});

const ALIAS_ROLES = Object.freeze({
  "CLIENTES-BE": ROLES.CLIENTE,
  "SOLICITUD-BE": ROLES.OPERADOR,
  SERVICE: "SERVICIO",
});

function normalizarRol(rol) {
  if (typeof rol !== "string") return null;
  const lim = rol.trim().toUpperCase();
  return ALIAS_ROLES[lim] || lim;
}

module.exports = { ROLES, normalizarRol };