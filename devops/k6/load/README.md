# Verificar la asignación real en M5, no solo la creación por HTTP

El ejecutor solo contabiliza un éxito si obtiene un `201` de una creación nueva, encuentra ofertas reales elegibles, confirma la aceptación y verifica que la solicitud quedó asignada al conductor seleccionado. Use el binario independiente de **k6 v2.4.0**, la versión fijada en CI. La prueba funcional E2E existente no cambia. Ejecute los comandos en Bash desde la raíz del repositorio.

**Resultado local del 29 de noviembre de 2026 (UTC):** G04 verificó la asignación persistida en 1/1 solicitudes con 1 VU y en 5/5 con 5 VU. En la carrera separada, la aceptación ganadora devolvió `200`, la rival `409` y el `GET` final confirmó que la asignación ganadora quedó guardada. Consulte la [bitácora](../../bitacora.md#29112026---pruebas-básicas-de-carga-contra-m5-local) para ver las referencias a la evidencia externa.

**Escenarios de carga A-D (29/11/2026):** los resultados de 50, 100, 500 y 1000 VU están en [`reportes/`](reportes/README.md) y el procedimiento para repetirlos, en [`local/`](local/README.md).

**Alcance:** se realizaron verificaciones sintéticas de contrato y pruebas básicas contra M5 en un entorno local aislado, sin escenarios de alta carga. La infraestructura, el despliegue y la validación en la nube exigida por el punto 5 de la consigna (página 7) quedan fuera del alcance de este trabajo.

Para reproducir las verificaciones sintéticas sin M5 ni WireMock, ejecute `K6_BIN=/absolute/path/to/k6 python -B devops/k6/load/test_contract.py` (Python 3.10 o posterior). La prueba escucha en un puerto efímero de `127.0.0.1`, usa datos de prueba desechables y no ejecuta perfiles de alta carga.

## 1. Preparar los datos de prueba locales

Requisitos: una aplicación local accesible por la interfaz de bucle local, una base de datos de prueba dedicada y limpia, y una instancia privada de WireMock que pueda servir las reglas generadas para la prueba de carga. Restablezca el entorno aislado a su estado inicial antes de cada ejecución; el ejecutor no aprovisiona ni restablece servicios.

```bash
# Use un área de trabajo existente fuera del repositorio, accesible solo para su propietario, y un subdirectorio nuevo y vacío.
umask 077
export RUN_ROOT=/absolute/private/workspace/g04-smoke-1
mkdir -m 700 "$RUN_ROOT"
export KEYCLOAK_ISSUER='http://127.0.0.1:8089/realms/ds-2026-realm'
export KEYCLOAK_AUDIENCE=m5-g04
# Use un entorno con Python 3.10 o posterior, PyJWT y cryptography.
python -B devops/k6/load/prepare_fixtures.py --output "$RUN_ROOT" --count 1000 --seed m5-comparable-v1
```

La **aplicación** debe poder acceder al emisor, que debe ser coherente con la configuración de autenticación y el JWKS simulado. La instancia privada de WireMock debe servir las reglas generadas en `$RUN_ROOT/wiremock/mappings` en lugar de las predeterminadas, con las plantillas de respuesta habilitadas. Use credenciales de prueba desechables. No use un realm real de Keycloak, una base de datos compartida ni dependencias de producción. Mantenga `fixtures.json` en privado: no lo exponga mediante WireMock ni lo publique. Los tokens caducan al cabo de una hora; los tokens nuevos requieren su JWKS correspondiente. Tenga en cuenta la caché de la aplicación.

**Artefactos privados:** use un directorio con permisos POSIX `0700` y `umask 077` para todos los archivos de la ejecución. En Windows nativo, verifique que la ACL heredada del directorio externo restrinja el acceso a quien ejecuta la prueba; `chmod` y `umask` no aplican las ACL de NTFS. Se recomienda usar WSL y ubicar el directorio privado dentro del directorio personal de Linux, no en `/mnt/c`. Mantenga los datos de prueba, registros y resúmenes fuera del repositorio; las reglas de exclusión son solo una protección adicional.

La semilla reproduce los mismos UUID de 1.000 clientes, las mismas coordenadas y los mismos UUID de 2.000 conductores, pero no la clave RSA ni los tokens. Cada usuario virtual (VU) recibe un conjunto fijo de datos; M4 identifica sus coordenadas de origen, distintas para cada VU, y devuelve los dos candidatos correspondientes. El simulador existente de M3 conserva el UUID compartido del vehículo: esto simula una dependencia, no valida la capacidad de la flota. No ejecute la prueba E2E existente con estos simuladores exclusivos de la prueba de carga.

## 2. Ejecutar un escenario independiente a la vez

Una vez que `/health/ready` confirme que la aplicación está lista y que la base de datos esté vacía, registre el **SHA de la aplicación en ejecución**, no solo el de la copia local del repositorio, y use un identificador único para los artefactos. El script no puede verificar el SHA por sí solo.

Solo se acepta un origen con `http://` o `https://` explícito en `127.0.0.1` o `[::1]`, sin nombre de host, ruta ni barra final. En una sesión nueva de Bash, elimine la configuración de proxy y de k6 heredada del entorno. No pase opciones de entorno que oculten o sustituyan la configuración de proxy del proceso. La inicialización rechaza variables de proxy, cambios efectivos en la resolución de hosts, TLS inseguro, consultas AIA de TLS y cambios en la configuración de redirecciones o del ritmo de ejecución.

```bash
unset HTTP_PROXY HTTPS_PROXY ALL_PROXY http_proxy https_proxy all_proxy no_proxy SSLKEYLOGFILE
for name in "${!K6_@}"; do unset "$name"; done
export NO_PROXY='127.0.0.1,::1'
printf '{}\n' > "$RUN_ROOT/k6-config.json"
k6 version  # Verifique que sea v2.4.0.
export BASE_URL=http://127.0.0.1:3001
export M5_COMMIT='<SHA completo de la aplicación en ejecución>' RUN_ID=g04-smoke-1
export FIXTURES_FILE="$RUN_ROOT/fixtures.json" SUMMARY_PATH="$RUN_ROOT/summary.json"
PROFILE=smoke TARGET_VUS=1 k6 run --config "$RUN_ROOT/k6-config.json" \
  --no-usage-report --summary-mode=compact --new-machine-readable-summary=false devops/k6/load/runner.js
# Serie temporal opcional de métricas sin procesar, una entrada por línea: agregue --out "json=$RUN_ROOT/timeline.json"
```

Mantenga estas opciones en cada ejecución: `--new-machine-readable-summary=false` selecciona el formato anterior que recibe `handleSummary`; `--summary-mode=compact` mantiene habilitados los resúmenes. No sobrescriba la configuración de los escenarios ni use `--no-setup`, `--no-thresholds`, etiquetas de sistema adicionales o depuración HTTP.

La prueba básica (`smoke`) ejecuta una iteración por VU y solo admite 1 o 5 VU. Exija el código de salida 0 **y** `strictPassed: true`. En un entorno separado y restablecido, repita el comando con `PROFILE=race TARGET_VUS=1`, solo en G04: se prueban exactamente dos ofertas pendientes distintas en un mismo lote HTTP. Debe haber un único `200 ACCEPTED` válido con `tripId` no vacío y exactamente un `409`; luego, `GET` verifica qué asignación quedó guardada. Un `410` es un fallo, no el resultado esperado para la oferta que pierde la carrera.

Orden de ejecución: prueba básica de 1 VU → prueba básica de 5 VU → prueba de carrera separada en G04 → 50 → 100 → 500 → 1000 VU. Revise y restablezca el entorno entre escenarios: guarde el resumen, revise los fallos y la telemetría disponible, espere un intervalo fijo y documentado para que termine el trabajo pendiente y tome una instantánea de solo lectura de la base de datos. Luego confirme que el estado inicial esté limpio y defina un nuevo directorio, identificador y rutas para los artefactos. No aumente la carga si falla la asignación o si la saturación compromete la estabilidad. Ejecute G04 y G13 por separado para evitar la competencia por recursos. La carga predeterminada sigue un modelo de ciclo cerrado: 1 minuto de aumento, 5 minutos de carga sostenida y 1 minuto de descenso, más un plazo acotado para que terminen las iteraciones en curso.

No ejecute escenarios de alta carga como parte de estas verificaciones. Cada escenario local de más de 5 VU que se autorice por separado requiere su propio valor exacto de `ALLOW_HIGH_LOAD` (`BASE_URL@TARGET_VUS`). El limitador de G04 permite 120 solicitudes por minuto por IP de forma predeterminada; como k6 envía todo desde una sola IP, en los escenarios de carga se sube en la app local con `RATE_LIMIT_MAX` (y, si hace falta, `RATE_LIMIT_VENTANA_MS`), acordado con G04. Registre el valor usado en cada corrida. No lo cambie en otro entorno ni lo desactive. Registre los `429` por separado: informe las tasas efectivas de solicitudes e iteraciones y la proporción de respuestas `429`; el objetivo de VU no representa por sí solo la capacidad. No se reintenta la creación ni la aceptación; las consultas periódicas `GET` se detienen ante un estado inesperado. Si el flujo falla y se conoce el ID, se intenta consultar el estado una sola vez, salvo que ya se haya consultado durante la verificación.

Con el adaptador actual de G04, k6 no lee `PREFLIGHT_SUMMARY`: las pruebas básicas previas son un paso operativo, no una validación automática de ese archivo.

| Parámetro | Valor predeterminado o interpretación |
|---|---|
| `HTTP_TIMEOUT_MS`, `OFFER_WAIT_MS`, `OFFER_POLL_MS` | 2000, 8000, 500; en las consultas periódicas, el tiempo máximo de cada solicitud no supera el tiempo restante. |
| `THINK_MIN_S`, `THINK_MAX_S` | 2 y 5 segundos; la pausa previa a la aceptación se elige con distribución uniforme y se incluye en la latencia del flujo. |
| `MIN_ITERATION_S` | 2 segundos (enteros entre 1 y 30); k6 regula la duración de todas las iteraciones completadas, incluidas las que reciben un `429` rápido. El tiempo de espera adicional no se incluye en `m5_flow_ms`. |
| `MAX_HTTP_ERROR_RATE`, `MAX_FLOW_P95_MS`, `MIN_VERIFIED_RATE` | Umbrales de análisis opcionales, solo para carga. La latencia incluye los flujos que finalizaron con error, y la tasa de verificación se calcula sobre los flujos finalizados. |
| `SUMMARY_PATH` | Indique una ruta absoluta y privada. Si no se especifica, se usa `m5-g04-<RUN_ID>.json` en el mismo directorio que el archivo indicado por la ruta absoluta `FIXTURES_FILE`. |

## 3. Revisar los resultados locales

**Estado actual:** las pruebas básicas de G04 verifican el flujo con 1 y 5 VU, no la capacidad bajo alta carga. La comparación sigue pendiente: en G13 no se observaron ofertas con 1 VU y no se ejecutó la prueba con 5 VU.

Registre el ID de ejecución, las revisiones de la aplicación y del ejecutor, la versión exacta de k6, el estado inicial y cómo se restableció, los intervalos UTC de ejecución y de espera posterior, la carga efectiva, los resultados de negocio, los percentiles del flujo y de HTTP y las categorías de errores. `verified/201` es la proporción de éxitos de negocio observada por el cliente. Informe además `verified/attempted`, ofertas por `201`, aceptaciones por `201` y flujos interrumpidos. Ni `observed_pending` ni `unknown` representan trabajo pendiente en la base de datos. Después del intervalo fijo de espera, ejecute esta consulta de solo lectura en la base de datos aislada de G04: `SELECT LOWER(estado) AS state, COUNT(*) AS n FROM Solicitud GROUP BY LOWER(estado);` Registre por separado los estados pendientes y `buscando` (incluido `pendiente_asignacion` si aparece), junto con la hora UTC de la instantánea. Las proporciones con denominador cero se registran como nulas, no como cero.

Si OTel ya está activo en el entorno local, abra Grafana en `http://localhost:3000` (Explore o Drilldown), seleccione `m5-g04` y limite la vista al intervalo UTC de la ejecución. Revise las series disponibles de HTTP, CPU y memoria, además de las trazas y los registros muestreados. La instrumentación OTel de negocio de G04 está en `devops/metricas`, no en la versión de referencia de `main`. Marque las señales que falten como no disponibles, sin sustituirlas por cifras.

Use las trazas y los registros muestreados de la aplicación y de OTel en el mismo intervalo UTC. Las solicitudes llevan un ID de traza por flujo, un ID de span en `traceparent` y un `X-Request-Id` únicos por solicitud, además de `X-Load-Run-Id`. Los perfiles estrictos muestran IDs para ilustrar la correlación. Durante la carga, correlacione las trazas y los registros del servicio mediante los encabezados recibidos o la instrumentación, y confirme la coincidencia con el intervalo UTC de la ejecución aislada. G04 registra `reqId` después del limitador, así que para algunas solicitudes rechazadas puede haber evidencia solo en k6 o en el punto de entrada. Verifique la propagación real antes de afirmar que existe correlación de extremo a extremo: G13 genera IDs nuevos para las solicitudes a M4. No agregue IDs ni URL como etiquetas de métricas. Mantenga en privado los datos sin procesar y oculte la información sensible de los registros, las URL y los identificadores antes de publicarlos.
