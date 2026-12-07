# M3 — Conductores y Vehículos

## Abrir la aplicación

1. Abrí Docker y dejalo funcionando.
2. Abrí una terminal en esta carpeta y ejecutá:

   ```bash
   bash scripts/defensa.sh iniciar
   ```

3. Cuando termine, entrá a [http://localhost:3003](http://localhost:3003) y elegí **Ingresar M3**.
4. Para entrar como conductor, usá:
   - **Usuario:** `m3-driver`
   - **Contraseña:** `m3-driver-123`

La primera vez necesitás Git e Internet y puede tardar unos minutos. El comando inicia M1, M3 y M4 juntos.

## Abrir M4

1. Iniciá sesión como conductor en M3, como se explica arriba.
2. Abrí [http://localhost:8040](http://localhost:8040) en el mismo navegador.
3. Si no aparece tu sesión, recargá la página de M4.

En M4 podés ver el mapa y la ubicación del conductor enviada desde M3.

## Puertos locales

| Servicio | Dirección | Puerto |
| --- | --- | --- |
| M3 — aplicación | [http://localhost:3003](http://localhost:3003) | `3003` |
| M4 — interfaz | [http://localhost:8040](http://localhost:8040) | `8040` |
| M4 — servidor | http://localhost:8004 | `8004` |
| M1 — inicio de sesión | http://localhost:8080 | `8080` |

## Cerrar la aplicación

En la terminal, ejecutá:

```bash
bash scripts/defensa.sh parar
```
