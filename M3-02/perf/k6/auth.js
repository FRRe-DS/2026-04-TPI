import http from "k6/http";
import { fail } from "k6";

/**
 * Obtiene un JWT real desde Keycloak una sola vez en setup() para no medir
 * al servidor de identidad dentro de la latencia de la API de M3.
 * Soporta tanto cliente publico (m3-web-client local) como confidencial (Cloud).
 */
export function obtenerToken(cfg) {
  if (cfg.accessToken) {
    return cfg.accessToken;
  }

  if (!cfg.password) {
    fail(
      "Faltan credenciales para Keycloak: configure K6_PASSWORD (o K6_ACCESS_TOKEN)."
    );
  }

  const tokenUrl = `${cfg.keycloakUrl}/realms/${cfg.realm}/protocol/openid-connect/token`;
  const payload = {
    grant_type: "password",
    client_id: cfg.clientId,
    username: cfg.username,
    password: cfg.password,
  };
  if (cfg.clientSecret) {
    payload.client_secret = cfg.clientSecret;
  }

  const respuesta = http.post(tokenUrl, payload, {
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    tags: { name: "POST /openid-connect/token" },
    timeout: "20s",
  });

  if (respuesta.status !== 200) {
    fail(
      `Keycloak rechazo el password grant (${respuesta.status}): ${respuesta.body}`
    );
  }

  const cuerpo = respuesta.json();
  if (!cuerpo || !cuerpo.access_token) {
    fail("Keycloak respondio 200 pero no incluyo access_token.");
  }

  return cuerpo.access_token;
}
