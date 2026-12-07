output "resource_group_name" {
  description = "Nombre del Resource Group en Azure."
  value       = azurerm_resource_group.main.name
}

output "acr_name" {
  description = "Nombre del Azure Container Registry."
  value       = azurerm_container_registry.main.name
}

output "acr_login_server" {
  description = "Servidor de login del ACR (para docker push)."
  value       = azurerm_container_registry.main.login_server
}

output "m3_app_name" {
  description = "Nombre del Container App de M3."
  value       = azurerm_container_app.m3.name
}

output "m3_url" {
  description = "URL pública HTTPS del microservicio M3."
  value       = local.m3_url
}

output "keycloak_app_name" {
  description = "Nombre del Container App de Keycloak."
  value       = azurerm_container_app.keycloak.name
}

output "keycloak_url" {
  description = "URL pública HTTPS de la consola de Keycloak."
  value       = local.keycloak_url
}

output "keycloak_realm_url" {
  description = "URL del issuer OIDC del realm en Keycloak."
  value       = local.keycloak_realm_url
}

output "postgres_fqdn" {
  description = "FQDN del servidor Azure PostgreSQL Flexible Server."
  value       = azurerm_postgresql_flexible_server.main.fqdn
}
