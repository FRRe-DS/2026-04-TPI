resource "random_string" "suffix" {
  length  = 6
  upper   = false
  special = false
}

locals {
  name_prefix = "${var.project_name}-${var.environment}"
  unique_alnum = lower(
    replace("${var.project_name}${var.environment}${random_string.suffix.result}", "/[^a-z0-9]/", "")
  )

  m3_app_name       = "ca-${local.name_prefix}-app"
  keycloak_app_name = "ca-${local.name_prefix}-keycloak"

  m3_fqdn            = "${local.m3_app_name}.${azurerm_container_app_environment.main.default_domain}"
  keycloak_fqdn      = "${local.keycloak_app_name}.${azurerm_container_app_environment.main.default_domain}"
  m3_url             = "https://${local.m3_fqdn}"
  keycloak_url       = "https://${local.keycloak_fqdn}"
  keycloak_realm_url = "${local.keycloak_url}/realms/${var.keycloak_realm_name}"

  common_tags = merge(var.tags, {
    environment = var.environment
  })
}

resource "azurerm_resource_group" "main" {
  name     = "rg-${local.name_prefix}"
  location = var.location
  tags     = local.common_tags
}

resource "azurerm_log_analytics_workspace" "main" {
  name                = "law-${local.name_prefix}-${random_string.suffix.result}"
  location            = azurerm_resource_group.main.location
  resource_group_name = azurerm_resource_group.main.name
  sku                 = "PerGB2018"
  retention_in_days   = 30
  tags                = local.common_tags
}

resource "azurerm_container_registry" "main" {
  name                = substr("acr${local.unique_alnum}", 0, 50)
  resource_group_name = azurerm_resource_group.main.name
  location            = azurerm_resource_group.main.location
  sku                 = "Basic"
  admin_enabled       = false
  tags                = local.common_tags
}

resource "azurerm_user_assigned_identity" "acr_pull" {
  name                = "id-${local.name_prefix}-acrpull"
  resource_group_name = azurerm_resource_group.main.name
  location            = azurerm_resource_group.main.location
  tags                = local.common_tags
}

resource "azurerm_role_assignment" "acr_pull" {
  scope                = azurerm_container_registry.main.id
  role_definition_name = "AcrPull"
  principal_id         = azurerm_user_assigned_identity.acr_pull.principal_id
}

resource "azurerm_container_app_environment" "main" {
  name                       = "cae-${local.name_prefix}"
  location                   = azurerm_resource_group.main.location
  resource_group_name        = azurerm_resource_group.main.name
  log_analytics_workspace_id = azurerm_log_analytics_workspace.main.id
  tags                       = local.common_tags
}
