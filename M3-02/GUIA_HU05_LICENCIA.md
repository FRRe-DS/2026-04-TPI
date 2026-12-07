# HU-05: registrar la licencia del conductor

La licencia se registra como una **nueva revisión pendiente** (`PENDING`). La revisión anterior permanece en el historial, pero deja de ser la actual (`current`). No se borra.

## Recorrido desde la pantalla

1. [driver-documents.html](src/main/resources/templates/driver-documents.html) muestra el formulario, sus errores y el historial. Envía el número, las fechas, los servicios y la versión del conductor.
2. [DriverLicenseWebController.submit](src/main/java/ar/edu/utn/frre/m3/adapter/web/DriverLicenseWebController.java) recibe los datos en `DriverLicenseForm`, valida el formulario y llama al caso de uso. Si hay un error, vuelve a mostrar lo ingresado.
3. [RegisterDriverLicenseService.register](src/main/java/ar/edu/utn/frre/m3/application/usecase/RegisterDriverLicenseService.java) coordina el registro y la conservación del historial dentro de una transacción.
4. [Document.createPendingLicense](src/main/java/ar/edu/utn/frre/m3/domain/Document.java) crea el documento de dominio: exige un número y al menos un servicio, y lo deja pendiente y actual.
5. [DocumentRepository](src/main/java/ar/edu/utn/frre/m3/application/port/DocumentRepository.java) es el puerto que necesita la aplicación para consultar y guardar documentos.
6. [DocumentPersistenceAdapter.save](src/main/java/ar/edu/utn/frre/m3/adapter/persistence/DocumentPersistenceAdapter.java) convierte el documento a una entidad y lo guarda. La tabla `documents` contiene las revisiones; `document_service_types` relaciona cada documento con sus servicios.

El controlador trabaja con fechas sin hora (`LocalDate`). Las convierte a instantes (`Instant`) usando la zona de Buenos Aires. Para incluir todo el día de vencimiento elegido, guarda como límite el comienzo del día siguiente: ese límite es **exclusivo**. Por eso el historial muestra “Válida hasta (exclusivo)”.

## Qué hace el servicio

Dentro de `register`, el orden es importante:

1. **Bloquea al conductor** durante la transacción. Así, dos renovaciones simultáneas no calculan la misma revisión.
2. Si la solicitud de la API trae una clave de idempotencia, busca si ya fue procesada. Un reintento igual devuelve el documento guardado; la misma clave con otros datos produce un conflicto.
3. Para una solicitud nueva, compara la versión esperada con la versión actual del conductor.
4. Busca la licencia actual y calcula la próxima revisión. Si no hay actual, usa la revisión más alta del historial más uno; si el historial está vacío, empieza en 1.
5. Crea la nueva licencia con `PENDING` y `current = true`. Si había una anterior, la marca `current = false` y la guarda sin borrarla.
6. Devuelve al conductor a revisión si corresponde, incrementa su versión y guarda el conductor y la nueva licencia. Si el conductor está suspendido, **continúa suspendido**: cargar un documento no levanta la suspensión.
7. Si se recibió una clave de idempotencia, guarda el identificador del nuevo documento para reconocer un reintento.

La transacción agrupa los cambios: si ocurre un error, la operación no debe dejar una renovación a medias. El adaptador usa `saveAndFlush` para enviar primero el cambio de la revisión anterior a PostgreSQL, antes de insertar la nueva. Esto permite respetar el índice que admite una sola licencia actual por conductor; el `flush` no confirma la transacción por sí solo.

## Versión e idempotencia

- **Formulario web:** al abrir la pantalla se guarda `expectedVersion` en un campo oculto. Al enviar, el servicio compara esa versión con la actual y rechaza el cambio si son distintas. Este formulario no envía una `Idempotency-Key`.
- **API REST:** [DriverLicenseRestController.submit](src/main/java/ar/edu/utn/frre/m3/adapter/rest/DriverLicenseRestController.java) exige `If-Match` con la versión e `Idempotency-Key` con una clave de entre 16 y 128 caracteres. Calcula un resumen de los datos para reconocer si un reintento es igual.
- **Orden de las comprobaciones:** la API busca primero un reintento ya procesado. Así puede devolver el mismo documento aunque la versión haya aumentado con la primera solicitud. Para un pedido nuevo, sí valida la versión.

Una revisión **actual** es la última registrada; no significa necesariamente que esté aprobada o vigente. Su estado de revisión y su fecha de vencimiento se verifican por separado.

## Preguntas para explicar el flujo

**¿Por qué no se borra la licencia anterior?** Para conservar el historial de revisiones y poder consultar qué se presentó antes.

**¿Para qué sirve la versión?** Para detectar que el conductor cambió desde que se abrió el formulario o se consultó la API, y evitar guardar sobre datos desactualizados.

**¿Para qué sirve la clave de idempotencia?** Para que un reintento del mismo POST de la API no cree otra revisión. Si se reutiliza con datos distintos, se informa un conflicto.

**¿Una licencia nueva queda aprobada?** No. Nace en `PENDING` y debe ser revisada. Una suspensión existente del conductor se mantiene.
