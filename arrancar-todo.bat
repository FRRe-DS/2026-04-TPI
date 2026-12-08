@echo off
setlocal
cd /d "%~dp0"

REM Modo M3 real: "arrancar-todo.bat m3" usa M3-02 (Docker) en lugar del mock de M3.
set "M4_M3_BASE_URL="
if /i "%~1"=="m3" (
  set "USAR_M3_REAL=1"
  REM M4-14 consulta a M3 por el puente de integracion-m3.js, que agrega el token de servicio.
  set "M4_M3_BASE_URL=http://127.0.0.1:3013/api/v1"
  echo [INFO] Modo M3 real: se usa M3-02 en lugar del mock de M3.
)

node iniciar-servidor.js

set "M4_DIR=%~dp0M4-14"

if not exist "%M4_DIR%\dist\index.js" (
  echo [INFO] M4-14 no esta compilado. Compilando...
  pushd "%M4_DIR%"
  if not exist node_modules call npm install
  call npm run build
  popd
)

if not exist "%M4_DIR%\dist\index.js" (
  echo [AVISO] No se pudo compilar M4-14. Revisa "npm install" y "npm run build" en M4-14.
  exit /b 1
)

echo Iniciando M4-14 (Ubicacion y Disponibilidad) en http://localhost:3000 ...
pushd "%M4_DIR%"
REM Forzamos PORT: si la consola hereda PORT=3001, M4 se quedaria con el puerto de M5.
if defined M4_M3_BASE_URL (
  start "M4 - Ubicacion y Disponibilidad (3000)" cmd /k "set PORT=3000&& set M3_BASE_URL=%M4_M3_BASE_URL%&& node --env-file-if-exists=.env dist\index.js"
) else (
  start "M4 - Ubicacion y Disponibilidad (3000)" cmd /k "set PORT=3000&& node --env-file-if-exists=.env dist\index.js"
)
popd

echo Esperando a que M4-14 responda...
set "M4_LISTO="
for /l %%i in (1,1,30) do (
  powershell -NoProfile -Command "try { $r = Invoke-WebRequest -UseBasicParsing -TimeoutSec 1 http://127.0.0.1:3000/health/live; if ($r.StatusCode -eq 200) { exit 0 } else { exit 1 } } catch { exit 1 }" >nul 2>&1
  if not errorlevel 1 (
    set "M4_LISTO=1"
    goto :abrirFront
  )
  timeout /t 1 /nobreak >nul
)

:abrirFront
if defined M4_LISTO (
  echo Abriendo el front de M4-14 en http://localhost:3000/mapa.html
  start "" "http://localhost:3000/mapa.html"
) else (
  echo [AVISO] M4-14 no respondio en 30 segundos. Revisa la consola "M4 - Ubicacion y Disponibilidad (3000)".
)
endlocal
