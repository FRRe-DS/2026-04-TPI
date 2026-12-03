# Levantar M5 manualmente para probar

Guía para arrancar **M5 – Solicitudes y Despacho** sin `arrancar-todo.bat`, en Windows con PowerShell y Docker Desktop. Probada con Node 24.

> En PowerShell, `npm` puede fallar con *"la ejecución de scripts está deshabilitada"* porque intenta usar `npm.ps1`.
> En esta guía se usa **`npm.cmd`**. Si trabajás en `cmd.exe`, `npm` funciona igual.

**Orden resumido:** Docker → Keycloak → mocks → M4 real → backend → frontend.

## Requisitos

- Node.js **20.6 o superior** (el front se arranca con `--env-file`).
- Docker Desktop iniciado.
- Puertos libres: 3000, 3001, 3005, 3306, 5672, 6379, 8081, 8082, 8088, 8089, 3003, 3004, 3006, 3007 y 3999.
- Haber ejecutado la sección 3 al menos una vez.

---

## 1. Qué se levanta

| Componente | Puerto | Proceso |
|---|---|---|
| MySQL | 3306 | contenedor `despacho_db` |
| RabbitMQ | 5672 / 15672 | contenedor `despacho_rabbitmq` |
| Redis | 6379 | contenedor `despacho_redis` |
| Keycloak | 8081 | contenedor `keycloak` |
| Mocks M2, M3, M6–M9 + control | 8082, 3003, 3006, 3007, 8088, 8089, 3999 | `node levantar-mocks.js` |
| M4 real (incluido en `M4-14/`) | 3000 | `cd M4-14` y `npm.cmd start` |
| Mock alternativo de M4 | 3004 | `node levantar-mocks.js` (misma terminal que los mocks) |
| Backend M5 | 3001 | `npm.cmd start` |
| Frontend / BFF | 3005 | `node --env-file=front/.env front/servidor.js` |

El frontend no es un servidor de desarrollo: es un BFF que sirve los HTML/JS de `front/` y valida los JWT contra Keycloak.

---

## 2. Los tres archivos `.env`

| Archivo | Quién lo lee | Para qué |
|---|---|---|
| `.env` (raíz) | Backend y Prisma | **El principal.** DB, Keycloak, URLs de M2–M9, tokens internos, Redis. |
| `front/.env` | BFF (`--env-file`) y el backend como respaldo | Puerto del front, `API_URL`, Keycloak y `INTERNAL_API_TOKEN`. |
| `bd/.env` | Solo si ejecutás algo dentro de `bd/` | Prisma desde `bd/` y la API legacy. **El backend no lo lee.** |

Podés tomar los valores de `.env.example`, `front/.env.example` y `bd/.env.example`. Lo que **sí o sí** tiene que coincidir:

- `INTERNAL_API_TOKEN` de `.env` **=** el de `front/.env` (mínimo 32 caracteres). Si no coincide, el backend responde 401 al BFF.
- `KEYCLOAK_URL=http://localhost:8081` y `KEYCLOAK_REALM=ds-2026-realm` en `.env` y en `front/.env`.
- `JWT_AUDIENCE=m5-g04`.
- Con los mocks locales: `M2_MODO_TOKENS=hs256` y `M2_CLAVE_TOKENS` con valor.
- Cliente M2M: `M5_SERVICE_CLIENT_ID=m3-mock-client` y `M5_SERVICE_CLIENT_SECRET=m3-mock-secret` (lo crea `levantar-mocks.js`).
- M4: `M4_URL=http://127.0.0.1:3000` con el M4 real de `M4-14/`, o `M4_URL=http://127.0.0.1:3004` con el mock. Las rutas `/api/v1/...` de `.env.example` sirven para ambos.

> Los `.env` están en `.gitignore`. No los subas al repo.

---

## 3. Primera vez (una sola vez)

### 3.1 Dependencias

Desde la raíz:

```powershell
npm.cmd install
cd front
npm.cmd install
cd ..
cd M4-14
npm.cmd install
npm.cmd run build
cd ..
```

### 3.2 Contenedores

```powershell
docker compose -f bd/docker-compose.yml up -d
```

Eso crea/levanta MySQL, RabbitMQ y Redis (no Keycloak).

Keycloak:

```powershell
docker start keycloak
```

Si el contenedor todavía no existe:

```powershell
docker run -d --name keycloak `
  -p 127.0.0.1:8081:8080 `
  -e KC_BOOTSTRAP_ADMIN_USERNAME=admin `
  -e KC_BOOTSTRAP_ADMIN_PASSWORD=Admin123! `
  quay.io/keycloak/keycloak:26.8.1 start-dev
```

> **Importante:** el puerto publicado debe ser **8081**. Si lo levantás en 8080 (como dice el `readmeParaLevantarBD.txt` viejo), el login no valida.

Comprobar que Keycloak responde:

```powershell
curl.exe -s -o NUL -w "%{http_code}" http://localhost:8081/realms/master
```

Tiene que devolver `200`.

### 3.3 Crear realm, usuarios y base

```powershell
node iniciar-servidor.js
```

Ese script hace todo esto:

1. Libera los puertos 3001 y 3005.
2. Sincroniza `.env` y `front/.env` (incluido el `INTERNAL_API_TOKEN`) y crea `bd/.env` si falta.
3. Verifica/instala dependencias.
4. Levanta MySQL y Keycloak.
5. Ejecuta Prisma generate/push.
6. Configura en Keycloak el realm `ds-2026-realm`, los roles `clientes-be` y `solicitud-be`, el cliente `grupo-04`, el audience `m5-g04` y los usuarios de prueba.
7. Abre el backend y el frontend en consolas separadas.

Es idempotente: se puede volver a ejecutar si algo se desconfigura.

> **Ojo:** `iniciar-servidor.js` **no** levanta los mocks. Después del bootstrap, cerrá las dos consolas que abrió y seguí con el arranque manual de la sección 4 (así los mocks quedan visibles y controlás el orden).

Usuarios creados:

| Usuario | Contraseña | Rol |
|---|---|---|
| `cliente` | `cliente123` | `clientes-be` |
| `operador` | `operador123` | `solicitud-be` |

Consola de administración de Keycloak: <http://localhost:8081> (`admin` / `Admin123!`).

Si preferís configurar Keycloak a mano, seguí `docs/keycloak.md`.

---

## 4. Arranque manual (día a día)

Abrí **cinco terminales** en la raíz del repo.

### Terminal 1 — Infraestructura

```powershell
docker compose -f bd/docker-compose.yml up -d
docker start keycloak
```

### Terminal 2 — Mocks M2, M3, M6–M9

```powershell
node levantar-mocks.js
```

Tiene que quedar corriendo y mostrar:

```text
M2 escuchando en http://127.0.0.1:8082
M3 escuchando en http://127.0.0.1:3003
M4 escuchando en http://127.0.0.1:3004
M6 escuchando en http://127.0.0.1:3006
M7 escuchando en http://127.0.0.1:3007
M8 escuchando en http://127.0.0.1:8088
M9 escuchando en http://127.0.0.1:8089
Control escuchando en http://127.0.0.1:3999
```

El script también crea el cliente `m3-mock-client` en Keycloak (con `aud=m5-g04`). Si Keycloak todavía no está listo, reintenta en segundo plano hasta 3 minutos.

### Terminal 3 — Backend

```powershell
npm.cmd start
```

Esperá el mensaje:

```text
{"level":30,...,"puerto":3001,"msg":"API backend M5 iniciada"}
```

Queda escuchando en <http://localhost:3001>.

Si el esquema de Prisma cambió (o hiciste una instalación limpia), antes ejecutá:

```powershell
npm.cmd run db:generate
npm.cmd run db:push
```

### Terminal 4 — Frontend / BFF

```powershell
node --env-file=front/.env front/servidor.js
```

Esperá:

```text
Frontend M5: http://localhost:3005
```

Abrí el navegador en <http://localhost:3005>.

> Usá `localhost`, no mezcles con `127.0.0.1` para Keycloak. El claim `iss` del token tiene que coincidir con `KEYCLOAK_URL`, y `front/servidor.js` rechaza el token con *"El token no pertenece al Realm configurado"* si no coincide.

---

## 5. Verificación rápida

```powershell
curl.exe -s http://localhost:3001/health
# {"estado":"ok"}

curl.exe -s http://localhost:3005/api/health
# {"estado":"ok","modulo":"M5","api":{"estado":"ok"}}
```

En el navegador, `http://localhost:3005` redirige al login de Keycloak.

---

## 6. Prueba funcional de punta a punta

### Por la interfaz

1. Entrá con `cliente` / `cliente123`.
2. Elegí origen y destino en el mapa.
3. Pedí la estimación: debe devolver un total en ARS.
4. Creá la solicitud inmediata.
5. Con `MOCK_M3_MODO=aceptar` (default), en ~1,5 s el estado pasa a **asignada** y se crea el viaje en M6.
6. Para ver el lado del operador, entrá con `operador` / `operador123`: `/solicitudes.html` lista las solicitudes (rol `solicitud-be`).

### Por API (PowerShell)

```powershell
# 1) Token de Keycloak para el cliente de prueba
$body = @{
  client_id = 'grupo-04'
  username  = 'cliente'
  password  = 'cliente123'
  grant_type = 'password'
}
$r = Invoke-RestMethod -Method Post `
  -Uri 'http://localhost:8081/realms/ds-2026-realm/protocol/openid-connect/token' `
  -Body $body -ContentType 'application/x-www-form-urlencoded'
$h = @{ Authorization = "Bearer $($r.access_token)" }

# 2) Estimación (a través del BFF)
Invoke-RestMethod -Method Post -Uri 'http://localhost:3005/api/solicitudes/estimacion' `
  -Headers $h -ContentType 'application/json' `
  -Body (@{ origen=@{lat=-31.42;lng=-64.18}; destino=@{lat=-31.40;lng=-64.20}; tipoVehiculo='AUTO' } | ConvertTo-Json)

# 3) Crear solicitud
$creada = Invoke-RestMethod -Method Post -Uri 'http://localhost:3005/api/solicitudes/inmediata' `
  -Headers $h -ContentType 'application/json' `
  -Body (@{ origen=@{lat=-31.42;lng=-64.18}; destino=@{lat=-31.40;lng=-64.20}; tipoVehiculo='AUTO' } | ConvertTo-Json)
$creada | ConvertTo-Json -Depth 6

# 4) Consultar el estado (repetir hasta ver "asignada")
Start-Sleep -Seconds 4
Invoke-RestMethod -Uri "http://localhost:3005/api/solicitudes/$($creada.solicitud.solicitudId)" -Headers $h | ConvertTo-Json -Depth 6
```

> El paso 3 crea una solicitud real en MySQL. Si querés una base limpia, ver la sección 9.

---

## 7. Escenarios de prueba con los mocks

Se pueden cambiar en caliente, sin reiniciar:

```powershell
# Ver configuración, lotes, reservas y decisiones
Invoke-RestMethod http://127.0.0.1:3999/estado | ConvertTo-Json -Depth 6

# Que M3 rechace todas las ofertas
Invoke-RestMethod -Method Post http://127.0.0.1:3999/config `
  -ContentType 'application/json' -Body '{"m3Modo":"rechazar"}'

# Que M4 no devuelva conductores
Invoke-RestMethod -Method Post http://127.0.0.1:3999/config `
  -ContentType 'application/json' -Body '{"m4SinConductores":true}'

# Volver a aceptar
Invoke-RestMethod -Method Post http://127.0.0.1:3999/config `
  -ContentType 'application/json' -Body '{"m3Modo":"aceptar","m4SinConductores":false}'

# Limpiar temporizadores, decisiones y reservas del mock
Invoke-RestMethod -Method Post http://127.0.0.1:3999/reset
```

| Estado esperado | Configuración |
|---|---|
| `asignada` | `m3Modo=aceptar` |
| `buscando` | `m3Modo=silencio` o demora alta |
| `sin_disponibilidad` | `m3Modo=rechazar` o `m4SinConductores=true` |
| Oferta vencida (410) | `m3Modo=vencer` |
| Conflicto de reserva | `m4Conflicto=true` |

También se pueden fijar antes de arrancar en `.env` (`MOCK_M3_MODO`, `MOCK_M4_SIN_CONDUCTORES`, etc.). El detalle está en `docs/mocks.md`.

---

## 8. Detener todo

`Ctrl+C` en cada terminal (mocks, backend, front).

Si quedaron procesos colgados:

```powershell
$ports = 3001,3005,3999,8082,3003,3004,3006,3007,8088,8089
Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue |
  Where-Object { $_.LocalPort -in $ports } |
  Select-Object -ExpandProperty OwningProcess -Unique |
  ForEach-Object { Stop-Process -Id $_ -Force }
```

Contenedores (sin borrar datos):

```powershell
docker compose -f bd/docker-compose.yml stop
docker stop keycloak
```

> No uses `docker compose down` si querés conservar los datos: el servicio de MySQL no tiene volumen y se pierde la base.

---

## 9. Base limpia (opcional)

Para borrar solicitudes, ofertas y eventos y dejar el esquema vacío:

```powershell
npm.cmd run db:push -- --force-reset
```

Es **destructivo**. Después reiniciá el backend.

---

## 10. Problemas comunes

| Síntoma | Causa probable | Solución |
|---|---|---|
| `npm` falla con *"ejecución de scripts deshabilitada"* | PowerShell bloquea `npm.ps1` | Usar `npm.cmd` o `cmd /c npm ...` |
| *"El token no pertenece al Realm configurado"* | El token se pidió por `127.0.0.1` y se valida contra `localhost` (o al revés) | Usar siempre `http://localhost:8081` y abrir el front por `http://localhost:3005` |
| 401 al llamar al backend desde el BFF | `INTERNAL_API_TOKEN` distinto entre `.env` y `front/.env` | Igualarlos (o correr `node iniciar-servidor.js`, que los sincroniza) |
| *"Keycloak respondió HTTP 401 al pedir token M2M"* | Cliente de servicio inexistente o secret incorrecto | Con mocks: `M5_SERVICE_CLIENT_ID=m3-mock-client` y `M5_SERVICE_CLIENT_SECRET=m3-mock-secret`, y tener `levantar-mocks.js` corriendo |
| *"No se pudo contactar la API M5 ... ECONNREFUSED"* | El backend no está escuchando en 3001 | Revisar la terminal 3 (MySQL, Keycloak o Prisma) |
| `ECONNREFUSED 127.0.0.1:8088` en el log | El mock de M8 no está levantado | Arrancar `node levantar-mocks.js`; los eventos se reintentan |
| `EADDRINUSE` en 3001/3005 | Quedó un proceso anterior | Ver sección 8 |
| `EADDRINUSE` en 8082/3003/… | Quedaron mocks viejos | Ver sección 8 |
| Login redirige mal o *"Invalid parameter: redirect_uri"* | El cliente `grupo-04` no tiene `http://localhost:3005/*` | Correr `node iniciar-servidor.js` o configurarlo en Keycloak |
| Keycloak responde en 8080 pero la app no lo encuentra | Contenedor publicado en el puerto viejo | Recrearlo publicando **8081** |
| *"Falta M2_CLAVE_TOKENS"* al crear una solicitud | `M2_MODO_TOKENS=hs256` sin clave | Definir `M2_CLAVE_TOKENS` en `.env` |
| `Cannot find module 'redis'` | Falta una dependencia declarada | `npm.cmd install` |
| `Cannot find module '.prisma/client'` | Cliente Prisma no generado | `npm.cmd run db:generate` |
| El front no carga el login (`keycloak.js`) | Falta `front/node_modules` | `cd front; npm.cmd install` |

---

## 11. Notas

- `arrancar-rapido.bat` es una alternativa una vez que todo está configurado: abre una consola por servicio y permite ver los errores. Requiere `.env`, `front/.env`, dependencias y esquema ya listos.
- No ejecutes `npm audit fix --force`: puede cambiar versiones y romper el proyecto.
- Los mocks no son servicios reales: viven solo mientras corre `node levantar-mocks.js`.
- Para pruebas con otros módulos reales, reemplazá las URLs `M2_URL`–`M9_URL` y las credenciales de servicio en `.env`.
