@echo off
setlocal
cd /d "%~dp0"

echo ==================================================
echo   M5 - Arranque rapido (dependencias ya instaladas)
echo ==================================================
echo.

REM Verificaciones minimas: esto asume que arrancar-todo.bat ya se ejecuto una vez.
if not exist node_modules (
  echo [ERROR] Falta la carpeta node_modules. Ejecuta arrancar-todo.bat una vez primero.
  pause
  exit /b 1
)
if not exist front\node_modules (
  echo [ERROR] Falta front\node_modules. Ejecuta arrancar-todo.bat una vez primero.
  pause
  exit /b 1
)
if not exist .env (
  echo [ERROR] Falta el archivo .env. Ejecuta arrancar-todo.bat una vez primero.
  pause
  exit /b 1
)
if not exist front\.env (
  echo [ERROR] Falta front\.env. Ejecuta arrancar-todo.bat una vez primero.
  pause
  exit /b 1
)

REM Docker: solo inicia contenedores ya creados. No ejecuta compose up ni docker run.
docker info >nul 2>&1
if errorlevel 1 (
  echo [ERROR] Docker Desktop no esta en ejecucion. Abrilo e intenta nuevamente.
  pause
  exit /b 1
)
echo Iniciando contenedores (MySQL, Redis y RabbitMQ)...
docker compose -f bd/docker-compose.yml up -d
docker ps -a --filter "name=^/keycloak$" --format "{{.Names}}" | findstr /x "keycloak" >nul
if errorlevel 1 (
  echo Creando contenedor Keycloak en 8081...
  docker run -d --name keycloak -p 127.0.0.1:8081:8080 -e KC_BOOTSTRAP_ADMIN_USERNAME=admin -e KC_BOOTSTRAP_ADMIN_PASSWORD=Admin123! quay.io/keycloak/keycloak:26.8.1 start-dev
) else (
  docker start keycloak >nul 2>&1
)

REM Mocks M2-M9 (levantar-mocks.js ya avisa si el puerto estaba ocupado).
echo Iniciando mocks M2-M9...
start "M5 - Mocks (M2-M9)" cmd /k node levantar-mocks.js

REM M4 real incluido en M4-14. M5 lo usa en 3000; el mock de M4 queda en 3004.
if exist "M4-14\dist\index.js" (
  echo Iniciando M4-14...
  pushd "M4-14"
  REM Forzamos PORT: si la consola hereda PORT=3001, M4 se quedaria con el puerto de M5.
  start "M4 - Ubicacion y Disponibilidad (3000)" cmd /k "set PORT=3000&& node --env-file-if-exists=.env dist\index.js"
  popd
) else (
  echo [AVISO] M4-14 no esta compilado. Ejecuta "npm install" y "npm run build" dentro de M4-14.
)

REM Backend M5 y Frontend BFF en ventanas separadas.
echo Iniciando backend y frontend...
start "M5 - Backend (3001)" cmd /k "set PORT=3001&& node src/main.js"
start "M5 - Frontend BFF (3005)" cmd /k "set FRONT_PORT=3005&& node --env-file=front/.env front/servidor.js"

echo.
echo Servicios lanzados:
echo   Frontend / BFF : http://localhost:3005
echo   Backend API M5 : http://localhost:3001/health
echo   M4-14 front    : http://localhost:3000/mapa.html
echo   Keycloak       : http://localhost:8081
echo   Mysql          : localhost:3306
echo.
pause
