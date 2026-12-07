# Infraestructura Azure con Terraform — M3 (Conductores y Vehículos)

Este directorio aprovisiona el entorno completo de **M3** en Azure sin modificar el funcionamiento local (`local`, `demo` ni `compose.yaml`).

## Recursos que crea Terraform

- **Resource Group** (`rg-<project>-<env>`)
- **Log Analytics Workspace** para logs de contenedores
- **Azure Container Registry (ACR)** (SKU Basic, autenticación mediante Managed Identity `AcrPull`)
- **Azure Database for PostgreSQL – Flexible Server** (PostgreSQL 16, SKU `B_Standard_B1ms`) con dos bases:
  - `m3_db` (para el microservicio M3, migrado automáticamente por Flyway)
  - `keycloak_db` (para persistencia de Keycloak)
- **Azure Storage Account + File Share** para montar el archivo `realm-m3-azure.json` generado dinámicamente con la URL HTTPS real de M3
- **Azure Container Apps Environment** con dos Container Apps (1 réplica cada uno, HTTPS automático):
  - `ca-<project>-<env>-keycloak`: Keycloak 26 con importación automática del realm `ds-2025-realm`
  - `ca-<project>-<env>-app`: Microservicio M3 con perfil `SPRING_PROFILES_ACTIVE=production`, probes en `/health/live` y `/health/ready`

---

## Prerrequisitos

- [Terraform](https://developer.hashicorp.com/terraform/install) >= 1.6
- [Azure CLI](https://learn.microsoft.com/es-es/cli/azure/install-azure-cli) (`az`)
- Docker (para el primer push de imagen al ACR)
- Una suscripción activa de Azure (`az login`)

---

## Despliegue inicial paso a paso

### 1. Autenticarse en Azure y elegir suscripción

```bash
az login
az account show
# Si tenés más de una suscripción:
# az account set --subscription "<SUBSCRIPTION_ID>"
```

### 2. Configurar variables

```bash
cd infra/terraform
cp terraform.tfvars.example terraform.tfvars
```

Editá `infra/terraform/terraform.tfvars` (está ignorado por git) y reemplazá las contraseñas `postgres_admin_password` y `keycloak_admin_password`.

### 3. Inicializar Terraform y crear primero el ACR

Como el Container App de M3 descarga su imagen desde el ACR, en el primer despliegue creamos primero el registro y subimos la imagen inicial:

```bash
terraform init
terraform apply -target=azurerm_container_registry.main
```

### 4. Construir y subir la imagen inicial de M3 al ACR

Desde la raíz del repositorio:

```bash
ACR_NAME=$(terraform -chdir=infra/terraform output -raw acr_name)
ACR_SERVER=$(terraform -chdir=infra/terraform output -raw acr_login_server)

az acr login --name "$ACR_NAME"
docker build -t "${ACR_SERVER}/m3-drivers-vehicles:latest" .
docker push "${ACR_SERVER}/m3-drivers-vehicles:latest"
```

*(Alternativa sin Docker local: `az acr build --registry "$ACR_NAME" --image m3-drivers-vehicles:latest .`)*

### 5. Aplicar el resto de la infraestructura

```bash
cd infra/terraform
terraform plan
terraform apply
```

Al finalizar, Terraform mostrará las URLs HTTPS listas para usar:

```bash
terraform output m3_url
terraform output keycloak_url
```

> **Nota sobre el primer arranque de Keycloak**: la primera vez que inicia Keycloak 26 conectado a PostgreSQL realiza la migración inicial de su esquema y la importación del realm `ds-2025-realm`, lo que puede demorar entre 1 y 3 minutos.

---

## Configuración de GitHub Actions (`.github/workflows/deploy-azure.yml`)

El workflow se ejecuta manualmente desde **Actions → Deploy · M3 a Azure Container Apps → Run workflow** (podés agregar `push: branches: [main]` si querés despliegue automático en cada push).

### Secrets requeridos en GitHub (`Settings → Secrets and variables → Actions → Secrets`)

- `AZURE_CLIENT_ID`: Application (client) ID de la App Registration / Managed Identity con OIDC federado para tu repo.
- `AZURE_TENANT_ID`: Tenant ID de Microsoft Entra ID.
- `AZURE_SUBSCRIPTION_ID`: ID de tu suscripción de Azure.

*(Asegurate de otorgarle a esa identidad los roles `AcrPush` sobre el ACR y `Contributor` sobre el Resource Group.)*

### Variables requeridas en GitHub (`Settings → Secrets and variables → Actions → Variables`)

Obtené los valores directamente con `terraform output`:

- `AZURE_RESOURCE_GROUP` → `terraform output -raw resource_group_name`
- `AZURE_ACR_NAME` → `terraform output -raw acr_name`
- `AZURE_ACR_LOGIN_SERVER` → `terraform output -raw acr_login_server`
- `AZURE_M3_APP_NAME` → `terraform output -raw m3_app_name`
- `AZURE_M3_IMAGE_NAME` → `m3-drivers-vehicles` *(opcional)*

---

## Observabilidad en Azure (Grafana Cloud vía OpenTelemetry)

El Container App de M3 puede exportar trazas, métricas (HTTP, JVM e histogramas de negocio) y logs directamente a **Grafana Cloud** activando el OpenTelemetry Java Agent embebido en la imagen (`main`):

1. Asegurate de que la imagen publicada en ACR corresponda a `main` (donde el `Dockerfile` incluye `/opt/otel/opentelemetry-javaagent.jar`).
2. En `infra/terraform/terraform.tfvars`, agregá:

```hcl
otel_enabled                = true
otel_service_name           = "m3-drivers-vehicles"
otel_exporter_otlp_endpoint = "https://otlp-gateway-prod-sa-east-1.grafana.net/otlp"
otel_exporter_otlp_headers  = "Authorization=Basic%20<BASE64_INSTANCE_ID_Y_TOKEN>"
```

3. Aplicá los cambios con `terraform apply`. Terraform crea el secret `otel-otlp-headers` en Azure Container Apps e inyecta las variables `JAVA_TOOL_OPTIONS` y `OTEL_*` en `ca-<project>-<env>-app`.

*(Nota: sin OpenTelemetry Collector aparte, el gauge SQL `m3.drivers.available` no se exporta; el resto de trazas, métricas y logs sí llegan directo a Grafana Cloud.)*

---

## Eliminar el entorno (evitar costos)

Cuando no necesites el entorno activo en Azure:

```bash
cd infra/terraform
terraform destroy
```
