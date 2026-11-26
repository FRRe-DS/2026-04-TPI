# Ciclo de vida de una solicitud en M5

Este documento recorre el flujo de una solicitud inmediata desde el ingreso del cliente hasta la búsqueda, asignación y creación del viaje en M6. También describe qué muestra el panel y qué información persiste M5.

## 1. Inicio de sesión y permisos

1. Al abrir el frontend, `front/js/auth.js` obtiene la configuración de Keycloak y ejecuta el inicio de sesión obligatorio con PKCE S256.
2. Keycloak autentica al usuario y entrega el token de acceso. Antes de cada llamada a `/api/`, el frontend renueva el token si está próximo a vencer y lo envía como `Authorization: Bearer`.
3. El servidor del frontend (`front/servidor.js`) valida la firma RS256 usando las claves públicas JWKS del realm, comprueba los claims y revisa `realm_access.roles`.
4. El rol `clientes-be` habilita las pantallas del cliente; `solicitud-be` habilita la consulta operativa de solicitudes. Si el usuario no tiene un rol admitido, se le niega el acceso o se lo redirige a la pantalla de su rol.
5. La administración de usuarios no está habilitada en M5: `/api/admin/` responde 403 y la ventana de administrador informa que no está disponible. Las cuentas y sus roles se administran fuera de M5, en Keycloak.

## 2. Selección del viaje y estimación

1. El cliente entra a `ventana-de-solicitud.html`, elige **Auto** o **Moto** y marca en el mapa el origen y el destino.
2. Cuando ambos puntos están definidos, el frontend envía `POST /api/solicitudes/estimacion`. Agrupa cambios rápidos y espera brevemente antes de consultar, para no estimar cada clic intermedio.
3. El BFF exige el rol `clientes-be` y reenvía la petición al backend M5 mediante el token interno compartido.
4. El backend consulta a M4 la distancia y duración estimadas para las coordenadas y el tipo de vehículo.
5. Con esos datos, M5 pide a M7 la estimación de tarifa y devuelve el total y la moneda al frontend. Esta estimación se muestra como orientativa; todavía no crea ni guarda una solicitud.

Si no se obtiene una estimación válida, el botón de creación permanece deshabilitado y se muestra el error recibido.

## 3. Creación y persistencia de la solicitud

1. Al pulsar **Crear solicitud**, el frontend envía `POST /api/solicitudes/inmediata` con origen, destino, tipo de vehículo, `tipoActivacion: "Inmediata"` y una `Idempotency-Key` UUID.
2. El BFF vuelve a autenticar al cliente y toma su identificador de Keycloak (`sub`). El cliente no puede elegir el `clienteId` del cuerpo para suplantar otra identidad.
3. El backend consulta M2 en `GET /api/v1/clientes/{clienteId}/estado-cuenta`. Solo continúa si la cuenta está `ACTIVO`. Si M2 no encuentra el perfil, M5 responde que falta el perfil; si está bloqueado, no crea la solicitud.
4. M5 valida las coordenadas y vuelve a pedir la estimación a M4 y M7. No confía en un precio enviado por el navegador.
5. En una transacción de MySQL, Prisma guarda la solicitud, su clave idempotente y el evento inicial. Entre los datos principales quedan:
   - identificador de solicitud y `clienteId` (el `sub` de Keycloak);
   - latitud y longitud de origen y destino;
   - tipo de vehículo y tipo de activación;
   - costo y moneda estimados;
   - `requestIdM6`, número de intento, estado inicial y fecha de creación.
6. Una solicitud nueva responde `201 Created` con sus datos y `Location`. Si se repite la misma clave con los mismos datos, M5 recupera la solicitud existente; si se reutiliza con datos distintos, responde conflicto.
7. Después de guardar, el backend inicia el despacho sin hacer esperar a que termine toda la búsqueda. El frontend guarda temporalmente la solicitud en `sessionStorage` y navega a `viaje-activo.html`.

## 4. Qué muestra “Viaje activo”

`front/js/viaje-activo.js` carga la solicitud desde `sessionStorage`. Si no hay datos válidos, vuelve a `ventana-de-solicitud.html`.

La pantalla muestra el estado, origen, destino, cliente, identificador de solicitud, vehículo, conductor, costo, moneda y fecha de creación. Cada cuatro segundos consulta `GET /api/solicitudes/{solicitudId}` para reflejar los cambios persistidos por M5. El BFF comprueba que la solicitud pertenezca al `sub` autenticado.

Los estados que presenta la pantalla incluyen:

| Estado | Significado |
|---|---|
| `pendiente` | Solicitud recibida, todavía sin resultado visible de búsqueda. |
| `buscando` | M5 está buscando y ofreciendo el viaje a conductores. |
| `asignada` | Un conductor ganó y M5 confirmó la asignación. |
| `sin_disponibilidad` | No quedan candidatos o se agotó el plazo de búsqueda. |
| `cancelada` | La solicitud fue cancelada. |

El cliente puede cancelar mientras la solicitud todavía está pendiente de asignación. M5 verifica que sea el titular, cambia el estado de forma condicional, cierra la búsqueda, cancela ofertas pendientes y pide a M4 liberar las reservas temporales. Una solicitud ya asignada no se cancela por este endpoint de M5.

## 5. Búsqueda y ofertas a conductores

El flujo de despacho está implementado principalmente en `src/ofertas/despacho.js`:

1. M5 solicita candidatos a M4 con las coordenadas de origen y el tipo de vehículo, hasta un límite de 100. M4 decide el radio de búsqueda.
2. Si M4 falla o devuelve una respuesta inválida, M5 reintenta la consulta hasta tres veces con espera creciente. Una lista vacía válida sí significa que no hay candidatos; un error de M4 no se interpreta como una lista vacía.
3. M5 normaliza la respuesta, descarta conductores inválidos o de otro tipo de vehículo y ordena los candidatos por distancia, del más cercano al más lejano. Guarda la lista para administrar reservas y tandas.
4. M5 procesa tandas de hasta tres conductores. Antes de enviar una oferta, reserva cada conductor individualmente en M4. Si M4 responde conflicto porque ya está reservado, M5 lo omite y prueba con el siguiente.
5. Con las reservas obtenidas, M5 guarda las ofertas y eventos en una transacción y luego envía cada oferta a M3. M3 es quien entrega la oferta al conductor.
6. Por configuración predeterminada, la siguiente tanda se habilita a los 20 segundos; cada oferta vence a los 30 segundos y la búsqueda tiene un plazo máximo de 180 segundos. Los trabajos de tandas y vencimientos consultan la base periódicamente, por lo que pueden continuar después de reiniciar el proceso.
7. Si el conductor rechaza o vence una oferta, M5 registra el resultado, libera la reserva en M4 y adelanta la próxima tanda cuando ya no quedan ofertas pendientes. Si se agotan candidatos o el plazo, la búsqueda termina sin disponibilidad.

Estos valores se pueden cambiar mediante las variables de entorno de despacho. Los detalles de cada llamada externa están en [`integracion.md`](./integracion.md).

## 6. Respuesta del conductor y asignación única

1. M3 informa la aceptación o el rechazo a M5 mediante `POST /api/v1/offers/{offerId}/driver-response`.
2. M5 valida el JWT del emisor, el permiso configurado para responder ofertas, el identificador de oferta y que el conductor de la respuesta sea el asignado a esa oferta. También exige una `Idempotency-Key` UUID.
3. Ante un rechazo, M5 registra el evento, marca la oferta como rechazada y libera al conductor en M4. Si la tanda quedó resuelta, adelanta la búsqueda.
4. Ante una aceptación, una transacción de MySQL intenta cambiar la solicitud a `asignada` solo si continúa en `buscando`. En esa misma transacción acepta la oferta, cancela las ofertas hermanas, cierra la búsqueda y registra los eventos. La actualización condicional es la que decide carreras: solo un conductor puede ganar.
5. Después del commit, M5 consulta a M3 los datos del vehículo seleccionado, guarda el vehículo y solicita a M6 la creación del viaje con cliente, conductor, vehículo, tipo de vehículo y coordenadas. El `requestIdM6` y la clave idempotente protegen los reintentos.
6. M5 guarda el `tripId` que responde M6 y, si M8 está configurado, encola los eventos de viaje para notificación. También libera las reservas temporales restantes en M4 y, cuando corresponde, notifica a M9 el resultado de una reserva.

Los efectos externos ocurren después de confirmar la asignación en la base. Si falla la comunicación con M6, la asignación no se deshace automáticamente; M5 informa que no pudo confirmar el viaje para que el emisor pueda reintentar.

## 7. Reservas y cancelaciones notificadas por M6

Las solicitudes originadas en una reserva llegan desde M9 a `POST /solicitudes/desde-reserva`, con autenticación de servicio. M5 valida el cliente en M2, registra la activación como una solicitud de tipo `Reserva` y usa el mismo proceso de despacho. `reservaId` hace que una repetición no active dos veces la misma reserva.

Si M6 publica un evento de viaje cancelado en RabbitMQ y `M6_RABBITMQ_URL` está configurada, M5 verifica y deduplica el evento. Cuando el mensaje indica que debe haber redespacho, limpia la asignación anterior, incrementa el intento y vuelve a buscar con un nuevo `requestIdM6`; si no, deja la solicitud cancelada.

## 8. Pantalla de solicitudes operativas

Con el rol `solicitud-be`, el usuario entra a `solicitudes.html`. El frontend pide `GET /api/solicitudes/pendientes`, muestra las solicitudes guardadas y permite filtrar por texto/estado. La acción **Eliminar** llama a `DELETE /api/solicitudes/{id}`.

Aunque existe una página de administrador en los archivos del frontend, el código actual la bloquea porque M5 no tiene un rol administrador habilitado.

## 9. Nota importante sobre el estado de búsqueda

Hay una discrepancia en la implementación actual que conviene resolver antes de presentar la asignación como un flujo confirmado de extremo a extremo:

- Al crear una solicitud, `src/main.js` la persiste con estado `pendiente` y llama a `despacharSolicitud`.
- La implementación de asignación solo permite ganar si la solicitud está en estado `buscando`.
- Existe el método de persistencia `solicitudes.iniciarBusqueda`, que cambia `pendiente` a `buscando`, pero no encontré una llamada a ese método en el flujo de creación o en `iniciarDespacho`.

Por eso, el documento describe la lógica de tandas y asignación que está implementada, pero no afirma que la transición completa desde el alta hasta la aceptación funcione como se espera sin corregir o verificar ese cambio de estado. La vista previa muestra código persistido y hace polling, pero no sustituye esta comprobación.

## Referencias del código

- [`front/js/auth.js`](./front/js/auth.js): ingreso a Keycloak, renovación del token y control de roles del frontend.
- [`front/servidor.js`](./front/servidor.js): BFF, verificación de JWT, permisos por rol y llamadas al backend.
- [`front/js/ventana-de-solicitud.js`](./front/js/ventana-de-solicitud.js) y [`front/js/viaje-activo.js`](./front/js/viaje-activo.js): selección de puntos, estimación, creación, consulta y cancelación desde el cliente.
- [`src/main.js`](./src/main.js): API M5, persistencia, validación de M2, estimación y arranque de trabajos.
- [`src/busqueda/busquedaService.js`](./src/busqueda/busquedaService.js) y [`src/busqueda/ranking.js`](./src/busqueda/ranking.js): consulta, normalización y orden de candidatos.
- [`src/ofertas/despacho.js`](./src/ofertas/despacho.js) y [`src/ofertas/jobTandas.js`](./src/ofertas/jobTandas.js): despacho inicial y tandas siguientes.
- [`src/asignacion/procesarAceptacion.js`](./src/asignacion/procesarAceptacion.js), [`src/asignacion/procesarCancelacion.js`](./src/asignacion/procesarCancelacion.js) y [`src/respuesta/rutas.js`](./src/respuesta/rutas.js): aceptación, cancelación y respuestas de M3.
- [`bd/prisma/schema.prisma`](./bd/prisma/schema.prisma): modelos persistidos por M5.
- [`docs/keycloak.md`](./docs/keycloak.md) y [`integracion.md`](./integracion.md): roles y detalles de integración.
