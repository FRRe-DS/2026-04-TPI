variable "project_name" {
  description = "Nombre base del proyecto (solo minúsculas y números, sin guiones largos)."
  type        = string
  default     = "m3drivers"
}

variable "environment" {
  description = "Nombre del entorno (ej. dev, staging, prod)."
  type        = string
  default     = "prod"
}

variable "location" {
  description = "Región de Azure donde se desplegarán los recursos."
  type        = string
  default     = "brazilsouth"
}

variable "postgres_location" {
  description = "Región opcional exclusiva para PostgreSQL Flexible Server (si es null, usa `location`)."
  type        = string
  default     = null
}

variable "postgres_admin_username" {
  description = "Usuario administrador de Azure Database for PostgreSQL."
  type        = string
  default     = "m3admin"
}

variable "postgres_admin_password" {
  description = "Contraseña del administrador de PostgreSQL (mín. 8 caracteres, mayúsculas, minúsculas y números)."
  type        = string
  sensitive   = true
}

variable "postgres_sku_name" {
  description = "SKU de Azure PostgreSQL Flexible Server."
  type        = string
  default     = "B_Standard_B1ms"
}

variable "keycloak_admin_username" {
  description = "Usuario administrador inicial de Keycloak."
  type        = string
  default     = "admin"
}

variable "keycloak_admin_password" {
  description = "Contraseña del administrador inicial de Keycloak."
  type        = string
  sensitive   = true
}

variable "keycloak_image" {
  description = "Imagen Docker de Keycloak a desplegar."
  type        = string
  default     = "quay.io/keycloak/keycloak:26.0.7"
}

variable "keycloak_realm_name" {
  description = "Nombre del realm de Keycloak usado por M3."
  type        = string
  default     = "ds-2025-realm"
}

variable "m3_image_name" {
  description = "Nombre del repositorio de la imagen de M3 en ACR."
  type        = string
  default     = "m3-drivers-vehicles"
}

variable "m3_image_tag" {
  description = "Tag inicial de la imagen de M3 en ACR."
  type        = string
  default     = "latest"
}

variable "oidc_audience" {
  description = "Audiencia esperada en los tokens JWT emitidos por Keycloak."
  type        = string
  default     = "account"
}

variable "m4_base_url" {
  description = "URL base del microservicio M4 (Disponibilidad)."
  type        = string
  default     = "http://localhost:4004"
}

variable "m5_base_url" {
  description = "URL base del microservicio M5 (Ofertas)."
  type        = string
  default     = "http://localhost:5005"
}

variable "m6_base_url" {
  description = "URL base del microservicio M6 (Viajes)."
  type        = string
  default     = "http://localhost:6006"
}

variable "m4_worker_enabled" {
  description = "Habilita el worker de outbox hacia M4."
  type        = bool
  default     = true
}

variable "location_simulator_enabled" {
  description = "Habilita el simulador periódico de ubicación hacia M4."
  type        = bool
  default     = false
}

variable "otel_enabled" {
  description = "Habilita el OpenTelemetry Java Agent en M3 para exportar trazas, métricas y logs por OTLP (ej. Grafana Cloud)."
  type        = bool
  default     = false
}

variable "otel_service_name" {
  description = "Nombre del servicio reportado a OpenTelemetry / Grafana Cloud."
  type        = string
  default     = "m3-drivers-vehicles"
}

variable "otel_exporter_otlp_endpoint" {
  description = "Endpoint base OTLP HTTP/protobuf (ej. https://otlp-gateway-prod-sa-east-1.grafana.net/otlp)."
  type        = string
  default     = ""
}

variable "otel_exporter_otlp_headers" {
  description = "Header OTLP URL-encoded para Grafana Cloud (ej. Authorization=Basic%20<BASE64>)."
  type        = string
  default     = ""
  sensitive   = true
}

variable "otel_metric_export_interval" {
  description = "Intervalo de exportación de métricas OTLP en milisegundos."
  type        = number
  default     = 30000
}

variable "otel_traces_sampler" {
  description = "Estrategia de muestreo de trazas de OpenTelemetry."
  type        = string
  default     = "parentbased_always_on"
}

variable "tags" {
  description = "Etiquetas comunes aplicadas a todos los recursos de Azure."
  type        = map(string)
  default = {
    project    = "tpi-m3-drivers-vehicles"
    managed_by = "terraform"
  }
}
