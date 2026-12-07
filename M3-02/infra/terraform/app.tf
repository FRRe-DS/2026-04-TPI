resource "azurerm_container_app" "m3" {
  name                         = local.m3_app_name
  container_app_environment_id = azurerm_container_app_environment.main.id
  resource_group_name          = azurerm_resource_group.main.name
  revision_mode                = "Single"
  tags                         = local.common_tags

  identity {
    type         = "UserAssigned"
    identity_ids = [azurerm_user_assigned_identity.acr_pull.id]
  }

  registry {
    server   = azurerm_container_registry.main.login_server
    identity = azurerm_user_assigned_identity.acr_pull.id
  }

  secret {
    name  = "postgres-password"
    value = var.postgres_admin_password
  }

  dynamic "secret" {
    for_each = var.otel_enabled && trimspace(var.otel_exporter_otlp_headers) != "" ? [1] : []
    content {
      name  = "otel-otlp-headers"
      value = var.otel_exporter_otlp_headers
    }
  }

  ingress {
    external_enabled = true
    target_port      = 3003
    transport        = "http"

    traffic_weight {
      latest_revision = true
      percentage      = 100
    }
  }

  template {
    # Mantener 1 réplica mientras las sesiones Thymeleaf estén en memoria
    # y los workers @Scheduled no utilicen bloqueo distribuido.
    min_replicas = 1
    max_replicas = 1

    container {
      name   = "m3-app"
      image  = "${azurerm_container_registry.main.login_server}/${var.m3_image_name}:${var.m3_image_tag}"
      cpu    = 0.5
      memory = "1Gi"

      env {
        name  = "SPRING_PROFILES_ACTIVE"
        value = "production"
      }

      env {
        name  = "SERVER_PORT"
        value = "3003"
      }

      env {
        name  = "SESSION_COOKIE_SECURE"
        value = "true"
      }

      env {
        name  = "SPRING_DATASOURCE_URL"
        value = "jdbc:postgresql://${azurerm_postgresql_flexible_server.main.fqdn}:5432/${azurerm_postgresql_flexible_server_database.m3.name}?sslmode=require"
      }

      env {
        name  = "SPRING_DATASOURCE_USERNAME"
        value = var.postgres_admin_username
      }

      env {
        name        = "SPRING_DATASOURCE_PASSWORD"
        secret_name = "postgres-password"
      }

      env {
        name  = "OIDC_ISSUER"
        value = local.keycloak_realm_url
      }

      env {
        name  = "OIDC_JWKS_URI"
        value = "${local.keycloak_realm_url}/protocol/openid-connect/certs"
      }

      env {
        name  = "OIDC_AUTH_URI"
        value = "${local.keycloak_realm_url}/protocol/openid-connect/auth"
      }

      env {
        name  = "OIDC_TOKEN_URI"
        value = "${local.keycloak_realm_url}/protocol/openid-connect/token"
      }

      env {
        name  = "OIDC_USERINFO_URI"
        value = "${local.keycloak_realm_url}/protocol/openid-connect/userinfo"
      }

      env {
        name  = "OIDC_WEB_CLIENT_ID"
        value = "m3-web-client"
      }

      env {
        name  = "OIDC_AUDIENCE"
        value = var.oidc_audience
      }

      env {
        name  = "M4_BASE_URL"
        value = var.m4_base_url
      }

      env {
        name  = "M5_BASE_URL"
        value = var.m5_base_url
      }

      env {
        name  = "M6_BASE_URL"
        value = var.m6_base_url
      }

      env {
        name  = "M4_WORKER_ENABLED"
        value = tostring(var.m4_worker_enabled)
      }

      env {
        name  = "LOCATION_SIMULATOR_ENABLED"
        value = tostring(var.location_simulator_enabled)
      }

      dynamic "env" {
        for_each = var.otel_enabled ? {
          JAVA_TOOL_OPTIONS           = "-javaagent:/opt/otel/opentelemetry-javaagent.jar"
          OTEL_SERVICE_NAME           = var.otel_service_name
          OTEL_RESOURCE_ATTRIBUTES    = "service.namespace=utn-frre,service.version=0.2.0,deployment.environment.name=${var.environment}"
          OTEL_EXPORTER_OTLP_ENDPOINT = var.otel_exporter_otlp_endpoint
          OTEL_EXPORTER_OTLP_PROTOCOL = "http/protobuf"
          OTEL_TRACES_EXPORTER        = "otlp"
          OTEL_METRICS_EXPORTER       = "otlp"
          OTEL_LOGS_EXPORTER          = "otlp"
          OTEL_METRIC_EXPORT_INTERVAL = tostring(var.otel_metric_export_interval)
          OTEL_TRACES_SAMPLER         = var.otel_traces_sampler
          LOGGING_PATTERN_LEVEL       = "%5p [trace_id=%X{trace_id} span_id=%X{span_id}]"
        } : {}
        content {
          name  = env.key
          value = env.value
        }
      }

      dynamic "env" {
        for_each = var.otel_enabled && trimspace(var.otel_exporter_otlp_headers) != "" ? [1] : []
        content {
          name        = "OTEL_EXPORTER_OTLP_HEADERS"
          secret_name = "otel-otlp-headers"
        }
      }

      startup_probe {
        transport               = "HTTP"
        port                    = 3003
        path                    = "/health/live"
        initial_delay           = 15
        interval_seconds        = 10
        timeout                 = 5
        failure_count_threshold = 15
      }

      liveness_probe {
        transport               = "HTTP"
        port                    = 3003
        path                    = "/health/live"
        interval_seconds        = 30
        timeout                 = 5
        failure_count_threshold = 3
      }

      readiness_probe {
        transport               = "HTTP"
        port                    = 3003
        path                    = "/health/ready"
        interval_seconds        = 15
        timeout                 = 5
        failure_count_threshold = 3
      }
    }
  }

  lifecycle {
    # Permite que GitHub Actions actualice el tag de la imagen mediante
    # `az containerapp update` sin que Terraform revierta el despliegue.
    ignore_changes = [
      template[0].container[0].image,
    ]

    precondition {
      condition     = !var.otel_enabled || (trimspace(var.otel_exporter_otlp_endpoint) != "" && trimspace(var.otel_exporter_otlp_headers) != "")
      error_message = "Cuando otel_enabled es true, debes configurar otel_exporter_otlp_endpoint y otel_exporter_otlp_headers."
    }
  }

  depends_on = [
    azurerm_role_assignment.acr_pull,
    azurerm_postgresql_flexible_server_firewall_rule.allow_azure_services,
    azurerm_postgresql_flexible_server_database.m3,
    azurerm_container_app.keycloak,
  ]
}
