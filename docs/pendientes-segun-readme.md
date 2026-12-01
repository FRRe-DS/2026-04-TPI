# Pendientes, correcciones y limpieza de M5 según `docs/README.md`

- **Fecha:** 2026-11-30
- **Base de análisis:** `docs/README.md` (enunciado general del TPI 2026) contrastado con el estado actual del repositorio.
- **Alcance:** solo documentación. No se modificó código.
- **Nota:** este documento resume hallazgos observables en el repo; algunos puntos requieren validación con el contrato vigente, otros módulos o la cátedra antes de implementar cambios.

## Contexto

`docs/README.md` define el escenario completo de la plataforma y los requerimientos de todos los módulos. Este repositorio implementa **M5: Solicitud y Despacho** (Grupo 4), responsable de solicitudes inmediatas o activadas por reserva, candidatos, ofertas y asignación única, con integraciones clave con M2, M3, M4, M6, M9.

## 1. Falta hacer

### 1.1 Funcionalidad y contrato M5

| Tema | Qué falta | Referencia README | Evidencia en repo | Prioridad |
|---|---|---|---|---|
| Cobertura completa RF-5.x | Verificar cierre end-to-end de RF-5.1 a RF-5.9 contra el contrato vigente, incluyendo casos límite de negocio y errores esperados. | RF-5.1..RF-5.9 | `src/main.js`, `src/asignacion/`, `src/ofertas/`, `src/respuesta/`; existen auditorías previas en `docs/comparacion-src-openapi-a.md` y `docs/diferencias-openapi-v1.5.3.md`. | Alta |
| Contrato OpenAPI publicado/actualizado | Mantener un OpenAPI M5 claro como fuente de verdad y alineado con la implementación real. `README.md` del repo referencia `docs/openapi-a.yml`, pero ese archivo no existe. | RNF-03, RF-5.x | `README.md` menciona `docs/openapi-a.yml`; en `docs/` existe `openapi-m5-actualizado-v1.5.3.yml`. | Alta |
| Catálogo de eventos | Documentar eventos asíncronos publicados/consumidos por M5 (RabbitMQ/M8/M6/M9) en un catálogo común. | RNF-03, RNF-10 | Hay integraciones en `src/integraciones/m6Consumer.js`, `m6Cancelaciones.js`, `m8Outbox.js`, `jobViajesPendientes.js`; falta confirmar catálogo formal. | Media |
| Pruebas de integración distribuida / E2E | Completar pruebas distribuidas y E2E según etapa del TP. | RNF-07 | Hay tests unitarios/integración locales; `devops/k6/e2e.js` y carga existen, pero dependen de mocks/entorno. | Media |
| Resiliencia observable ante externos | Asegurar comportamiento explícito ante caídas/demoras de M2/M3/M4/M6/M7/M8/M9, con métricas/logs y pruebas. | RNF-13, RNF-14, Dominio | Hay cliente HTTP con timeout/reintentos y outbox/job; revisar cobertura de todos los flujos críticos. | Alta |
| Idempotencia end-to-end | Confirmar idempotencia en todos los puntos críticos: activación por reserva, aceptación, creación de viaje, notificaciones, consumo de eventos. | RNF-09, RF-5.2, RF-5.6 | Hay claves idempotentes y deduplicación en varias rutas; revisar consistencia total y pruebas contra MySQL real. | Alta |
| Concurrencia real en MySQL | Validar doble asignación/aceptación-cancelación concurrente contra MySQL real, no solo fakes. | RNF-08, RF-5.6 | `docs/contrato-interno-m5.md` indica limitación: fakes con mutex son más estrictos; falta prueba real. | Alta |

### 1.2 Requerimientos no funcionales transversales

| Tema | Qué falta | Referencia README | Evidencia en repo | Prioridad |
|---|---|---|---|---|
| Propiedad de datos | Confirmar que M5 no accede a datos internos de otros módulos fuera de APIs/eventos. | RNF-05 | Arquitectura parece orientada a clientes HTTP/repositorios propios; revisar cualquier acceso directo o supuesto compartido. | Alta |
| Contenedores reproducibles | Verificar imagen Docker, compose y dependencias reproducibles/versionadas para M5 y su stack local. | RNF-04 | Existe `Dockerfile` y `bd/docker-compose.yml`; falta validar reproducibilidad completa y peso/optimización de imagen. | Media |
| Configuración y secretos | Completar saneamiento de configuración: secretos fuera del repo, rotación de secretos expuestos, ejemplos sin valores reales sensibles. | RNF-06 | `.env.example` contiene un valor realista de `INTERNAL_API_TOKEN`; `front/.env` está trackeado en git. | Alta |
| Seguridad | Revisar controles de autenticación/autorización, validación, CORS/rate limit, exposición de endpoints internos y hardening para etapas posteriores. | RNF-12 | Hay JWT, token interno, validación y rate limit en `src/main.js`; falta revisión integral de seguridad. | Alta |
| Salud y diagnóstico | Asegurar health checks, logs estructurados y correlación por solicitud/viaje/reserva en todos los flujos relevantes. | RNF-14 | Existen `/health`, `/health/ready`, logger y request id; validar cobertura en jobs/integraciones. | Media |
| Automatización CI | Estabilizar pipeline y quality gates; atender hallazgos reportados por DevOps. | RNF-17 | `.github/workflows/ci.yml`, docs DevOps; `docs/devops.md` reporta pendientes como secreto en `.env.example` y riesgos operativos. | Media |
| Documentación operativa | Mantener README/diagramas/decisiones/procedimientos alineados con el estado real. | RNF-20 | Hay varios docs, pero también desalineaciones: `README.md` raíz referencia `openapi-a.yml` inexistente. | Media |

## 2. Corregir

### 2.1 Contrato y comportamiento HTTP

| Problema | Corrección sugerida | Evidencia | Prioridad |
|---|---|---|---|
| Referencia a OpenAPI inexistente | Actualizar `README.md` para apuntar al contrato vigente (`docs/openapi-m5-actualizado-v1.5.3.yml`) o restaurar el nombre esperado por el proceso. | `README.md:30` referencia `docs/openapi-a.yml`; archivo no está en `docs/`. | Alta |
| Rutas/errores heredados de auditorías previas | Revisar si siguen vigentes las diferencias señaladas en auditorías antiguas antes de tomar decisiones: formato `problem+json`, códigos `502`, campos de `Solicitud`, eventos de auditoría, alias de rutas. | `docs/comparacion-src-openapi-a.md`, `docs/diferencias-openapi-v1.5.3.md`, `src/main.js`. | Alta |
| Uso de `502` en estimaciones/alta | Confirmar si `502` es el código deseado o si debe normalizarse según contrato/catálogo de errores. `docs/README.md` pide errores consistentes. | `src/main.js:488,636,692,787` devuelve `502` en casos de dependencia inválida. | Media |
| Estado `PENDIENTE_ASIGNACION` en cancelación | Verificar si `PENDIENTE_ASIGNACION` es estado válido del dominio/contrato. No está en `src/comun/estados.js`; puede ser legado o inconsistencia. | `src/main.js:867`; `src/comun/estados.js` no lo define. | Media |
| Endpoint DELETE fuera del contrato público | Eliminar, proteger o documentar explícitamente `DELETE /api/v1/solicitudes/:id`. Hoy es administrativo y no forma parte del contrato público. | `src/main.js:887-900`; `docs/comparacion-src-openapi-a.md`. | Media |
| Campos internos expuestos en `Solicitud` | Decidir si la API debe exponer solo el contrato público o también campos internos para BFF. Evitar ambigüedad de contrato. | `mapSolicitud` en `src/main.js:113-148` mezcla formato interno y snake_case. | Media |

### 2.2 Seguridad y configuración

| Problema | Corrección sugerida | Evidencia | Prioridad |
|---|---|---|---|
| Secreto en `.env.example` | Reemplazar por placeholder y **rotar** el secreto real, porque el valor ya quedó en historial git. | `.env.example` contiene `INTERNAL_API_TOKEN` con valor concreto; `docs/devops.md` lo señala como pendiente. | Crítica |
| `front/.env` trackeado | Remover `front/.env` del control de versiones, dejar solo `.env.example`, y rotar credenciales/tokens si correspondiera. | `git ls-files` incluye `front/.env`. | Crítica |
| Artefactos de entorno | Revisar `.gitignore` y políticas para evitar que `.env`, dumps, tokens o exports vuelvan a entrar. | Existe `.gitignore`, pero `front/.env` ya está trackeado. | Alta |

### 2.3 Implementación y mantenibilidad

| Problema | Corrección sugerida | Evidencia | Prioridad |
|---|---|---|---|
| Código legacy de cliente M3/M4 | Confirmar si `src/clientes/ClienteM3M4.js` sigue siendo necesario; si no, retirarlo o aislarlo claramente. | `src/clientes/ClienteM3M4.js`; usado por `src/busqueda/busquedaService.js` como fallback. | Media |
| `cacheOfertas` noop | Implementar integración real con Redis/caché o eliminar la abstracción si no se usa. RNF-11 exige caché/TTL cuando corresponda. | `src/main.js:459` define `cacheOfertas.eliminar` vacío. | Media |
| Inconsistencias de documentación interna | Unificar README raíz, docs de contrato, devops y guías de levantado. Hoy hay información superpuesta y parcialmente vieja. | `README.md`, `readmeParaLevantarBD.txt`, `docs/comparacion-src-openapi-a.md`, `docs/diferencias-openapi-v1.5.3.md`. | Media |
| Pruebas con naming/estilo mixto | Normalizar ubicación y convención de tests. Mantener los tests útiles, pero evitar duplicados o archivos fuera de convención. | `tests/TestSolicitud.js`, `src/busqueda/ranking.test.js`, `src/busqueda/integracion.test.js`. | Baja |

### 2.4 Front/BFF y UX

| Problema | Corrección sugerida | Evidencia | Prioridad |
|---|---|---|---|
| Bloqueo de navegación tras pedir viaje | Corregir ciclo de vida de `viajeActivo` para permitir volver/iniciar nueva solicitud en estados finales. | `docs/auditoria-front-m5.md` detalla bloqueo y bucle en cancelación. | Alta |
| Roles/enlaces inconsistentes | Definir comportamiento para usuarios con ambos roles y limpiar enlaces/módulos no habilitados. | `docs/auditoria-front-m5.md`. | Media |
| Módulo admin muerto/inconsistente | Habilitarlo correctamente o retirarlo para evitar superficie confusa. | `docs/auditoria-front-m5.md`, `front/ventana-administrador.html`, `front/js/administrador.js`. | Baja |

## 3. Quitar o revisar para retirar

> “Quitar” debe entenderse como eliminar, mover fuera del entregable, o justificar explícitamente su permanencia. Antes de borrar, confirmar que no lo usa CI, devops, scripts o documentación vigente.

| Elemento | Motivo para quitar/revisar | Evidencia | Acción sugerida |
|---|---|---|---|
| `front/node_modules/` trackeado | No debe versionarse; infla el repo y genera ruido/dif diffs. | `git ls-files` incluye `front/node_modules/**`. | Quitar del repo y mantener ignorado. |
| `front/.env` trackeado | Archivo de entorno local; riesgo de filtración de configuración/secrets. | `git ls-files` incluye `front/.env`. | Quitar del repo, dejar `.env.example`. |
| Secreto real en `.env.example` | Ejemplo no debe contener credenciales reales. | `.env.example` línea con `INTERNAL_API_TOKEN` concreto. | Reemplazar por placeholder y rotar. |
| `docs/prueba.js` | Archivo de prueba/manual scratch, no aporta al entregable. | `docs/prueba.js` contiene código de ejemplo/comentarios didácticos. | Quitar o mover a material descartable fuera de `docs/`. |
| `docs/openapi-a.yml` faltante / referencia rota | La referencia actual apunta a un contrato inexistente. | `README.md` lo menciona; no existe en `docs/`. | Eliminar referencia obsoleta o reemplazar por el archivo vigente. |
| `DIV.md` | Nota de planificación interna; útil temporalmente, pero no es documentación de producto/contrato. | `DIV.md` en raíz con división de tareas. | Mover a issue tracker/wiki o eliminar antes de entrega. |
| `src/clientes/ClienteM3M4.js` si queda sin uso real | Cliente legacy con rutas viejas; puede confundir sobre el contrato actual. | `src/clientes/ClienteM3M4.js`, fallback en `busquedaService.js`. | Retirar tras confirmar que no se usa. |
| `bd/index.js` como API vieja | El README ya advierte no usarlo para el flujo principal; mantenerlo puede inducir arranques incorrectos. | `README.md` indica que no se debe iniciar para el frontend. | Quitar o marcar claramente como deprecated/dev-only. |
| Endpoints/aliases no contractuales sin justificación | Superficie extra dificulta mantener RNF-03 y seguridad. | `DELETE /api/v1/solicitudes/:id`, alias en raíz, rutas legacy mencionadas en docs. | Retirar o documentar como compatibilidad temporal. |
| Documentos de auditoría duplicados/desactualizados | Pueden ser útiles, pero si contradicen el estado actual generan confusión. | `docs/comparacion-src-openapi-a.md` y `docs/diferencias-openapi-v1.5.3.md` tienen hallazgos de fechas distintas. | Consolidar en un estado único vigente. |

## 4. Recomendación de orden de ataque

1. **Seguridad/configuración:** retirar `front/.env` del repo, sanear `.env.example`, rotar secretos expuestos.
2. **Contrato M5:** definir fuente de verdad OpenAPI y alinear rutas, errores, estados y eventos.
3. **Concurrencia e idempotencia:** pruebas reales en MySQL para RF-5.6, RF-5.2 y reintentos.
4. **Integraciones externas:** validar M2/M3/M4/M6/M7/M8/M9 con timeout/reintento/fallo explícito.
5. **Limpieza:** sacar `node_modules` trackeados, archivos scratch y docs obsoletas.
6. **Front/BFF:** corregir flujo de viaje activo y permisos/roles.

## 5. Criterio de cierre

Se puede considerar alineado con `docs/README.md` cuando:

- Los RF-5.1 a RF-5.9 estén implementados y probados según contrato vigente.
- Los RNF críticos de M5 estén cubiertos: contratos, propiedad de datos, secretos, concurrencia, idempotencia, resiliencia, observabilidad y documentación.
- No haya secretos/artefactos locales trackeados.
- El OpenAPI y la documentación operativa reflejen el comportamiento real del servicio.
