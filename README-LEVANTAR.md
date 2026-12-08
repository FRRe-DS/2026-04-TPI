# Cómo levantar el entorno de M5 (Solicitud y Despacho)

Guía para arrancar, usar y apagar todo el entorno local en Windows. Hay dos modos:

- **Con mocks** (por defecto): M5 real + M4 real (`M4-14`) + módulos simulados (M2, M3, M6, M7, M8 y M9).
- **Con M3 real**: igual que el anterior, pero M3 es el de `M3-02` (Conductores y Vehículos), corriendo en Docker.

Detalle técnico de la integración con M3: [`docs/m3.md`](docs/m3.md). Manual paso a paso sin scripts:
[`docs/LEVANTAR-MANUAL.md`](docs/LEVANTAR-MANUAL.md).

---

## 1. Requisitos

- **Docker Desktop** abierto y funcionando.
- **Node.js** 24 o superior.
- **Internet** la primera vez (descarga de imágenes y compilación de M3 con Maven dentro de Docker).
- **El puerto 3306 libre.** Si tenés MySQL instalado en Windows, detené su servicio antes de arrancar
  (Win + R → `services.msc` → servicio de MySQL → **Detener**). Si no, el MySQL de M5 no puede levantar.
- Puertos libres: 3000, 3001, 3003, 3004, 3005, 3006, 3007, 3013, 3306, 3999, 5672, 6379, 8081, 8082,
  8088, 8089 y 15672.

## 2. Instalar dependencias (primera vez y después de cada `git pull`)

Doble clic en **`instalar-dependencias.bat`** (o `npm install` en la raíz). El arranque solo instala si no
existe `node_modules`, así que después de un pull que agregue paquetes hay que correrlo a mano.
`front/` y `M4-14/` se instalan solos la primera vez.

## 3. Arrancar

| Modo | Cómo | Qué abre |
|---|---|---|
| Con mocks | doble clic en **`arrancar-todo.bat`** | consolas de Backend (3001), Front (3005), Mocks y M4 (3000) |
| Con M3 real | doble clic en **`arrancar-m3.bat`** (= `arrancar-todo.bat m3`) | lo mismo + consola **M3 - Conductores y Vehiculos (3003)** |

- El arranque crea o actualiza los `.env`, levanta MySQL, Redis, RabbitMQ y Keycloak en Docker, sincroniza
  la base y configura Keycloak (realm, roles, clientes y usuarios).
- **Modo M3:** la primera vez M3 se compila dentro de Docker y puede tardar varios minutos. Está listo cuando
  su consola dice «M3 listo». **Dejá esa consola abierta**: ahí corre el puente M4 → M3.
- `arrancar-m3.bat` guarda la salida en `arranque-m3.log`; la consola de M3 en `integracion-m3.log`.

## 4. Direcciones

| Servicio | Dirección |
|---|---|
| **Front de M5** (punto de entrada) | <http://localhost:3005> |
| Backend de M5 (salud) | <http://localhost:3001/health> |
| App del conductor (M3 real) | <http://localhost:3003> |
| M4-14 (API y mapa propio) | <http://localhost:3000> |
| Keycloak (consola de administración) | <http://localhost:8081> |
| RabbitMQ (consola) | <http://localhost:15672> |
| Control de los mocks | <http://127.0.0.1:3999/estado> |

Pantallas del front de M5 (arriba a la derecha cada una indica qué módulo muestra):

| Pantalla | Rol | Módulo |
|---|---|---|
| `/ventana-de-solicitud.html` — pedir viaje | cliente | M5 |
| `/viaje-activo.html` — seguimiento y cancelación | cliente | M5 |
| `/solicitudes.html` — solicitudes creadas | encargado | M5 |
| `/conductores.html` — conductores y vehículos | encargado | M3 (solo con M3 real) |
| `/mapa.html` — mapa de conductores | encargado | M4 |
| `/simulacion.html` — escenarios de los mocks | encargado | Mocks |

## 5. Usuarios

| Usuario | Clave | Para qué |
|---|---|---|
| `cliente` | `cliente123` | Front de M5 como cliente: pedir y cancelar viajes |
| `operador` | `operador123` | Front de M5 como encargado: solicitudes, conductores, mapa y simulación |
| `m3-driver` | `m3-driver-123` | App de M3 como conductor (María Demo, Toyota Corolla, AUTO) |
| `m3-operator` | `m3-operator-local` | App de M3 como operador |
| `admin` | `Admin123!` | Consola de Keycloak |

**Importante:** M5 y M3 usan el mismo Keycloak. Si en un navegador ya iniciaste sesión con un usuario,
Keycloak puede reutilizarlo en la otra app sin pedir clave. Usá **una ventana de incógnito para M3** y la
ventana normal para M5 (y otra ventana o navegador si querés tener cliente y operador a la vez).

## 6. Probar

### Con mocks

1. En <http://localhost:3005>, entrá como `cliente` y pedí un viaje.
2. El mock de M3 acepta solo la primera oferta: el viaje queda `asignada` en unos segundos.
3. Como `operador`, en **Simulación de módulos** podés cambiar cómo responde M3 (rechazar, no responder,
   responder tarde) y volver a pedir un viaje para ver cada caso.

### Con M3 real

1. **Incógnito:** <http://localhost:3003> como `m3-driver` → **Disponibilidad** → ponerse disponible.
2. **Normal:** <http://localhost:3005/conductores.html> como `operador`: María Demo figura `DISPONIBLE` y
   aparece en **Mapa de conductores**.
3. Cerrá sesión y entrá como `cliente`. Pedí un viaje **en auto** cerca del centro de Resistencia
   (el único conductor de prueba es de auto).
4. **Incógnito:** en M3, **Pedidos** → aparece la oferta → **Aceptar**. Hay unos 30 segundos antes de que
   venza.
5. La solicitud pasa a `asignada` en M5 y el viaje aparece en **Viaje actual** de M3.

## 7. Apagar

Doble clic en **`detener-todo.bat`**. Detiene los procesos de Node del entorno (backend, front, mocks, M4 y
puente M4 → M3) y los contenedores (M3, Keycloak, MySQL, Redis y RabbitMQ). **No borra datos.** Las ventanas
de consola que queden abiertas se pueden cerrar. Si detuviste el MySQL de Windows, podés volver a iniciarlo.

## 8. Problemas comunes

| Síntoma | Causa | Solución |
|---|---|---|
| `ports are not available ... 3306` | MySQL de Windows usando el puerto | Detener su servicio (ver Requisitos) |
| `Los mocks M2-M9 no respondieron` o `Cannot find module 'redis'` | Dependencias desactualizadas | `instalar-dependencias.bat` |
| M3 responde 403 en `/ui/...` | Sesión con el usuario equivocado o token viejo | Cerrar sesión en M3 (o incógnito) y entrar como `m3-driver` |
| Al aceptar en M3: «la oferta ya no está vigente» | La oferta venció (≈30 s) | Pedir un viaje nuevo y aceptarlo a tiempo |
| No aparece el botón Aceptar en M3 | M3 arrancado sin `compose.m3.yaml` actual | `reiniciar-m3.bat` |
| Keycloak se recreó y se perdieron cambios manuales | El contenedor viejo no tenía el issuer fijo (`KC_HOSTNAME`) | Es una sola vez; el arranque recrea realm y usuarios |
| El mock de M3 no arranca en modo normal | M3 real sigue ocupando el 3003 | `detener-todo.bat` y volver a arrancar |

Utilidades: `reiniciar-m3.bat` recrea el contenedor de M3 con la configuración actual;
`configurar-keycloak-m3.bat` vuelve a aplicar la configuración de Keycloak para M3 (log en `keycloak-m3.log`).
