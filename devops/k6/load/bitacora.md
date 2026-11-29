# Bitácora de pruebas locales — k6 M5

## Pruebas básicas contra M5 local

El **29 de noviembre de 2026 (UTC)**, G04 (`91bf3ad`) aprobó las pruebas básicas con 1 y 5 VU y la carrera separada. G13 (`3e74159`) siguió sin generar ofertas con 1 VU después de corregir la coincidencia con M4; no se ejecutó con 5 VU.

| Grupo | Resultado final | Corridas en la segunda serie |
|---|---|---|
| G04 | 1/1 asignaciones persistidas con 1 VU y 5/5 con 5 VU. En la carrera, la aceptación ganadora devolvió `200`, la rival `409` y el `GET` final confirmó que la asignación ganadora quedó guardada. | `g04-smoke-1-receta-ci`, `g04-smoke-5`, `g04-race-1` |
| G13 | M4 devolvió `200` con la regla corregida. Ambas corridas con 1 VU fallaron en `poll/no_eligible_offers` (0/1 comprobaciones por corrida). MySQL registró una solicitud en `buscando` y cero ofertas en cada corrida. No hubo `PATCH` de aceptación ni verificación final. | `g13-smoke-1`, `g13-smoke-1-diag` |

En la primera serie, el diagnóstico de G13 registró un `404` en la consulta de conductores cercanos: WireMock no encontró una regla de M4 que coincidiera con las coordenadas. La corrección de los datos de prueba eliminó ese `404`, pero la evidencia no permite determinar por qué siguieron sin generarse ofertas.

**Evidencia externa:** los archivos JSON y los registros locales sanitizados se conservan fuera del repositorio. Los informes se identifican por su ruta relativa a la colección de evidencia: `m5-local-20261129-a6f209/RESULTADOS.md` (primera serie) y `m5-local-20261129-repeat-c72b8e/RESULTADOS.md` (segunda serie). Los IDs de la tabla corresponden a subcarpetas de la segunda serie.

No se ejecutaron escenarios de alta carga. Los resultados no miden capacidad ni constituyen evidencia de la validación en la nube exigida por el punto 5 de la consigna (página 7).

## Verificación sintética del contrato

El 29 de noviembre de 2026 se ejecutó `python -B devops/k6/load/test_contract.py` en la rama `devops/load` de ambos repositorios, con Python 3.13.5 y el binario oficial k6 v2.4.0 para Windows amd64, verificado por SHA-256. El servidor sintético escuchó exclusivamente en `127.0.0.1` y usó datos de prueba desechables.

| Alcance | Resultado observado |
|---|---|
| Ambos | No se siguieron redirecciones. Con 1 VU, se obtuvieron tres respuestas `429` consecutivas con intervalos de aproximadamente 1 s entre solicitudes. Las ofertas vacías, los destinos no permitidos, las opciones inseguras y los datos de prueba fuera de los límites produjeron los fallos esperados. |
| G04 | En el escenario sintético se verificó la asignación al conductor correcto. Un `201` y una aceptación no bastaron cuando la solicitud seguía pendiente o estaba asignada a otro conductor. En la prueba de carrera, un `409` fue el resultado esperado para la oferta perdedora; un `410` se consideró un fallo. |
| G13 | La aceptación y la lectura de ofertas no permitieron verificar el estado de la solicitud. `k6 inspect` rechazó la configuración de más de 5 VU tanto sin archivo de verificación previa como con un archivo inválido o con el formato esperado. |
