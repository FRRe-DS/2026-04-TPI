# Mocks locales de M2–M9

`levantar-mocks.js` simula los módulos externos de M5 con las rutas y los
cuerpos del contrato `docs/openapi-m5-actualizado-v1.5.3.yml`. El backend y el
frontend no se modifican para acomodar al mock.

## Arranque

Con Docker, MySQL y Keycloak ya iniciados:

```powershell
node levantar-mocks.js
```

El script también configura `m3-mock-client` en Keycloak para que su token
incluya el scope `m5:offers:respond` y `aud=m5-g04`. Si Keycloak todavía no
está listo, espera hasta 3 minutos y sigue intentando en segundo plano.

Puertos:

| Módulo | URL local |
|---|---|
| M2 | `http://127.0.0.1:8082` |
| M3 | `http://127.0.0.1:3003` |
| M4 | `http://127.0.0.1:3004` |
| M6 | `http://127.0.0.1:3006` |
| M7 | `http://127.0.0.1:3007` |
| M8 | `http://127.0.0.1:8088` |
| M9 | `http://127.0.0.1:8089` |
| Control del mock | `http://127.0.0.1:3999` |

## Escenarios

Se pueden fijar en `.env` o en la consola antes de arrancar:

| Variable | Valores | Efecto |
|---|---|---|
| `MOCK_M3_MODO` | `aceptar` (default), `rechazar`, `silencio`, `alternar`, `vencer` | Qué hace M3 con cada lote de ofertas |
| `MOCK_M3_DEMORA_MS` | número (default `1500`) | Espera antes de responder |
| `MOCK_M4_SIN_CONDUCTORES` | `1` | `/conductores/cercanos` devuelve la lista vacía |
| `MOCK_M4_CONFLICTO` | `1` | La próxima reserva de M4 responde `409` una sola vez |
| `MOCK_M2_ESTADO` | `ACTIVO`, `BLOQUEADO`, `404` | Respuesta de estado de cuenta de M2 |
| `MOCK_CONTROL_PORT` | número (default `3999`) | Puerto del servidor de control |

Comportamiento de M3:

- `aceptar`: responde `aceptado` por la primera oferta del lote. M5 cierra las
  ofertas hermanas; así se evita ruido de `409`.
- `rechazar`: responde `rechazado` por todas las ofertas del lote.
- `silencio`: no responde; las ofertas vencen por el job de M5.
- `alternar`: un lote acepta y el siguiente rechaza.
- `vencer`: espera hasta después de `vence_en` y responde `aceptado`; M5 debe
  devolver `410` y liberar al conductor.

Los lotes se deduplican por `solicitud_id` + `oferta_id`, igual que M3. Los
cambios de configuración aplican a los lotes nuevos; para descartar los
temporizadores pendientes usá `POST /reset`.

## Matriz de estados del frontend

| Estado esperado | Cómo dispararlo | Resultado |
|---|---|---|
| `buscando` | `MOCK_M3_MODO=silencio` o demora alta | Queda “Buscando conductor” |
| `asignada` | `MOCK_M3_MODO=aceptar` | Primer conductor acepta; M6 crea el viaje |
| `sin_disponibilidad` | `MOCK_M4_SIN_CONDUCTORES=1` | La lista de M4 llega vacía de inmediato |
| `sin_disponibilidad` | `MOCK_M3_MODO=rechazar` | Se agotan las tandas y candidatos |
| `cancelada` | `silencio` + cancelar desde el front | “Viaje cancelado” |
| oferta vencida | `MOCK_M3_MODO=vencer` | M5 marca `410`, libera y avanza |
| conflicto de reserva | `MOCK_M4_CONFLICTO=1` | M5 omite ese conductor y prueba el siguiente |

## Control en caliente

`GET /estado` muestra la configuración, lotes recibidos, ofertas respondidas,
temporizadores pendientes, conductores reservados, viajes creados y las últimas
decisiones de M3.

```powershell
Invoke-RestMethod http://127.0.0.1:3999/estado
```

Cambiar el modo sin reiniciar:

```powershell
Invoke-RestMethod -Method Post http://127.0.0.1:3999/config `
  -ContentType 'application/json' `
  -Body '{"m3Modo":"rechazar","m3DemoraMs":1000}'
```

```powershell
# Sin conductores en M4
Invoke-RestMethod -Method Post http://127.0.0.1:3999/config `
  -ContentType 'application/json' `
  -Body '{"m4SinConductores":true}'
```

```powershell
# Limpiar temporizadores, decisiones y reservas
Invoke-RestMethod -Method Post http://127.0.0.1:3999/reset
```

## Rutas del contrato que expone el mock

- M2: `GET /api/v1/clientes/{clienteId}/estado-cuenta`
- M3: `POST /api/v1/solicitudes/ofertas/lotes`
- M3: `GET /conductores/{id_conductor}/estado` y, por compatibilidad con la
  configuración local de M5, `GET /api/v1/conductores/{id}/estado`
- M4: `GET /conductores/cercanos`
- M4: `GET /rutas/estimacion`
- M4: `POST /reserva`
- M4: `POST /api/v1/liberacion`
- M6: `POST /api/v1/trips` (idempotente por `requestId`)
- M7: `POST /api/v1/tarifas/estimaciones`
- M8: `POST /api/v1/eventos`
- M9: `POST /reservas/{reservaId}/despacho`

## `ECONNREFUSED` en `/health`

El error del frontend:

```text
No se pudo contactar la API M5 en http://127.0.0.1:3001/health: ECONNREFUSED
```

significa que el **backend M5 no está escuchando en 3001**, no que falle un
mock. Revisá la consola `M5 - Backend (3001)`. Las causas habituales son MySQL
o Keycloak sin estar listos, `JWT_AUDIENCE` vacío o un error de Prisma. El
arranque `node iniciar-servidor.js` ahora valida esas variables antes de lanzar
y espera hasta 60 segundos a que backend y frontend respondan.
