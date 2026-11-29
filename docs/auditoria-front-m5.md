# Auditoría de incoherencias del front (M5)

- **Fecha:** 2026-11-28
- **Alcance:** solo lectura de `front/` (HTML, CSS, JS y `servidor.js`). **No se modificó ningún archivo del front.**
- **Pregunta original:** *¿Una vez que el cliente pide un viaje no puede volver a la pantalla de inicio?*

## Resumen ejecutivo

Sí. Después de crear una solicitud, el cliente queda **bloqueado en `viaje-activo.html`**. No es un problema visual: es un bloqueo de navegación producido por una guardia incondicional en `ventana-de-solicitud.js`, sumado a que la pantalla de viaje activo no tiene ningún enlace hacia el inicio.

El caso más grave es la cancelación: el botón **intenta** volver al inicio, pero el viaje cancelado sigue en `sessionStorage`, por lo que la guardia lo devuelve a `viaje-activo.html`. Es un bucle de redirección.

---

## 1. Bloqueo de retorno al inicio (prioridad alta)

La pantalla de inicio es `/ventana-de-solicitud.html`; el servidor la sirve también en `/` (`front/servidor.js:109-111`). El flujo se cierra con estas tres piezas:

| Archivo / línea | Comportamiento |
|---|---|
| `front/js/ventana-de-solicitud.js:2-5` | Si existe `sessionStorage.viajeActivo`, ejecuta `location.replace("/viaje-activo.html")` de forma incondicional. |
| `front/js/ventana-de-solicitud.js:266-267` | Al crear la solicitud guarda el viaje en `sessionStorage` y redirige a `viaje-activo.html`. |
| `front/viaje-activo.html:11` | El único elemento con apariencia de "inicio" es `<a class="brand" href="#">`. No hay enlace a `/ventana-de-solicitud.html`. |

Además, `front/js/viaje-activo.js:90-92` cancela explícitamente cualquier click hacia `/ventana-de-solicitud.html`. Hoy es código muerto (en esa página no existe tal enlace), pero confirma que la intención implementada era impedir el retorno.

### El bucle de la cancelación

En `front/js/viaje-activo.js:94-107`:

1. Se envía `POST /api/solicitudes/:id/cancelar`.
2. Se llama a `mostrarSolicitud(solicitud)` con el estado `cancelada`.
3. `mostrarSolicitud()` **vuelve a escribir** el viaje en `sessionStorage` (`front/js/viaje-activo.js:65`).
4. Después de 900 ms se redirige a `/ventana-de-solicitud.html` (`línea 107`).
5. La guardia de `ventana-de-solicitud.js:2-5` lo devuelve a `viaje-activo.html`.

**Resultado:** cancelar no permite pedir un viaje nuevo ni volver al inicio.

### Estados finales sin salida

`estadosFinales = { asignada, sin_disponibilidad, cancelada }` (`front/js/viaje-activo.js:23`). En esos casos la única acción es ocultar el botón "Cancelar viaje" (`línea 64`):

- No se limpia `sessionStorage`.
- No se muestra un botón "Nueva solicitud" / "Volver al inicio".
- Se detiene el sondeo (`línea 83`), pero la pantalla queda congelada en un viaje terminado.

---

## 2. SessionStorage sin ciclo de vida (prioridad media/alta)

- `front/js/auth.js:124-126` configura el logout pero **no borra** `viajeActivo`. Si otra persona inicia sesión en la misma pestaña, `viaje-activo.html` muestra primero los datos del viaje anterior; recién falla el sondeo cuando el servidor valida la titularidad (`front/servidor.js:417`).
- `sessionStorage` es por pestaña. Abrir una pestaña nueva en `/ventana-de-solicitud.html` no ve el viaje activo y permite crear otro, mientras la pestaña original sigue sondeando. El estado no es consistente entre pestañas.

---

## 3. Textos que se contradicen al cargar (prioridad baja)

- `front/viaje-activo.html:14-17` arranca con *"Buscando conductor"* y badge *"Pendiente"*.
- `front/js/viaje-activo.js:17` traduce `pendiente` como *"Solicitud recibida"* y lo sobrescribe en cuanto corre `mostrarSolicitud()` (`línea 68`).

Hay un cambio de texto breve pero visible: dos nombres distintos para el mismo estado.

---

## 4. Roles y enlaces (prioridad media)

- `front/js/auth.js:72-73` resuelve el rol con `['solicitud-be', 'clientes-be'].find(...)`. Un usuario con **ambos** roles se trata como encargado: se lo redirige a `/solicitudes.html` y se le eliminan los enlaces `data-role-link="cliente"`, aunque `front/servidor.js:357` sí le permitiría crear solicitudes.
- `front/solicitudes.html:13`: el brand dice `aria-label="Bajer inicio"` y apunta a `/ventana-de-solicitud.html`, pero **no lleva** `data-role-link`. Al encargado se le queda el enlace visible y `auth.js:104-113` lo devuelve a `/solicitudes.html`. Enlace que no cumple lo que anuncia.
- `front/ventana-de-solicitud.html:13`: brand con `aria-label="Bajer inicio"` y `href="#"`, sin navegación real (aunque ya es la página de inicio, el `href` es engañoso).

---

## 5. Módulo administrador inconsistente (prioridad baja)

- Existen `front/ventana-administrador.html`, `front/js/administrador.js` y `front/css/administrador.css` con una UI completa.
- Pero `front/js/auth.js:90-101` siempre reemplaza el body por *"Ventana no habilitada"* y `front/servidor.js:329-333` devuelve 403 para `/api/admin/*`.
- En consecuencia, `front/js/administrador.js:9` llama a un endpoint que nunca devuelve datos: es código muerto.
- `pageRoles` (`front/js/auth.js:3-7`) no incluye la página de administración; un usuario sin roles ve *"Sin permiso asignado"* (`línea 76`) antes que el mensaje de "no habilitada".
- La navegación dentro de `ventana-administrador.html:11` lleva a páginas a las que ese usuario sería redirigido de vuelta.

---

## 6. Detalles menores / riesgos a validar

- `front/ventana-de-solicitud.html:130`: botón de logout con estilo inline `position:fixed`, fuera del layout, a diferencia de las otras páginas donde está integrado en header/sidebar.
- `front/servidor.js:410` solo acepta IDs con formato UUID (`[0-9a-f-]{36}`). Si la API devuelve otro formato, el `GET` cae en `staticFile` y `front/js/viaje-activo.js:79` intenta `response.json()` sobre un `text/plain`, generando un error confuso.
- `front/.env.example:2` usa `API_URL=http://localhost:3001`, mientras `front/servidor.js:11` tiene como valor por defecto `http://localhost:3000`. No es una incoherencia funcional si el `.env` real está configurado, pero conviene alinear el ejemplo.

---

## 7. Plan de corrección propuesto

1. **Definir el fin del ciclo de vida del viaje:** en `mostrarSolicitud()`, cuando el estado pertenezca a `estadosFinales`, borrar `viajeActivo` y mostrar un botón *"Nueva solicitud / Volver al inicio"`, en lugar de solo ocultar *"Cancelar viaje"*.
2. **Arreglar la cancelación:** ejecutar `sessionStorage.removeItem("viajeActivo")` antes de redirigir en `viaje-activo.js:107`, sin depender del `setTimeout`.
3. **Suavizar la guardia** de `ventana-de-solicitud.js:2-5`: redirigir solo si el viaje sigue activo; o no redirigir automáticamente y ofrecer un enlace *"Ver mi viaje activo"*.
4. **Poner un enlace real** en `viaje-activo.html` hacia `/ventana-de-solicitud.html` y eliminar el `preventDefault` de `viaje-activo.js:90-92`.
5. **Limpiar el storage en logout** (`auth.js:124-126`) o guardar el `sub` del dueño junto al viaje y validarlo al cargar desde `sessionStorage`.
6. **Unificar los textos** del HTML inicial con la tabla `estados` del JS.
7. **Alinear roles:** decidir si la administración se habilita o se retiran sus archivos y enlaces; definir la prioridad cuando un usuario tiene ambos roles.
8. **Corregir el brand** de `solicitudes.html` (marcarlo `data-role-link` o llevarlo a una página accesible para el encargado).
9. **Confirmar el formato de ID** devuelto por la API frente a la regex de `servidor.js:410`.

## 8. Preguntas abiertas

- ¿El viaje debe seguir visible después de `asignada` o `sin_disponibilidad`, o debe liberarse automáticamente para permitir uno nuevo?
- ¿Un usuario con los dos roles (`clientes-be` y `solicitud-be`) debe poder pedir viajes y además administrar solicitudes?
- ¿Se descarta definitivamente el módulo de administración de usuarios o se va a habilitar?
