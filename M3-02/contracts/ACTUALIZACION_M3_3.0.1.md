# Contrato de M3 y actualización local

La aplicación se actualizó con los cambios de `main` del grupo 2, incluyendo el contrato M3 3.0.1. La referencia es el [PR 22 de contratos](https://github.com/FRRe-DS/2026-TPI/pull/22), que seguía abierto cuando se consultó el 02/12/2026. La copia está en [reference/m3-contrato-3.0.1.yaml](reference/m3-contrato-3.0.1.yaml) y la especificación de la aplicación en [openapi.yaml](openapi.yaml).

Los cambios incluyen la transición a OCUPADO, la recepción de ofertas por lote y las calificaciones. El código para recorrer es:

```text
DriverStateContractController → UpdateDriverStateService → PostgreSQL / M4
SolicitudesContractController → DriverOfferService.receiveBatch → driver_offers
CalificacionesContractController → DriverRatingService.rate → driver_ratings
CalificacionesContractController → CustomerRatingService.rateFromContract → customer_ratings
```

La calificación de cliente de la API recibe los identificadores de viaje y cliente sin consultar M6. El formulario local de la demo utiliza un proveedor de contexto de viaje de prueba. La demostración principal de integración usa M4; no hace falta levantar M5 ni M6.

La migración compartida `V11__contrato_m3_3_0_1.sql` agrega el tipo de vehículo de las ofertas y amplía columnas existentes. No hay dos migraciones V11.

## M4 del grupo 3

La copia local está en `../M4-GRUPO-3` y se descargó en la revisión `7038a80c75afbe0a2261d4ff552b2b41b7444a74`. Para preparar otra computadora, desde la carpeta que contiene `APLICACION`:

```bash
git clone https://github.com/FRRe-DS/2026-03-TPI.git M4-GRUPO-3
cd APLICACION
bash scripts/defensa.sh preparar
```

El script aplica `integracion/m4-frontend.patch` sobre la copia de M4 si todavía no está aplicada, y se detiene si hay cambios incompatibles para no sobrescribirlos. Docker construye M3, M4 y el frontend desde sus carpetas locales. La interfaz M3 se abre en `http://localhost:3003`, la interfaz M4 en `http://localhost:8040` y el backend M4 en `http://localhost:8004/docs`. `bash scripts/defensa.sh estado` consulta los servicios; `bash scripts/defensa.sh logs` muestra los envíos de estado y ubicación de M3 y las respuestas de M4. `bash scripts/defensa.sh parar` los detiene sin borrar las bases.

La integración local se comprobó enviando ubicación y cambiando la disponibilidad de un conductor de prueba: M4 confirmó ambos cambios y la búsqueda lo excluyó y volvió a incluir. Los resultados de las 518 pruebas del 01/12 corresponden a la versión anterior, antes de integrar los cambios de GitHub.
