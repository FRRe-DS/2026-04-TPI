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
echo Iniciando contenedores existentes (si ya estan corriendo no hace nada)...
docker start despacho_db >nul 2>&1
docker start keycloak >nul 2>&1

REM Mocks M2-M9 (levantar-mocks.js ya avisa si el puerto estaba ocupado).
echo Iniciando mocks M2-M9...
start "M5 - Mocks (M2-M9)" cmd /k node levantar-mocks.js

REM Backend M5 y Frontend BFF en ventanas separadas.
echo Iniciando backend y frontend...
start "M5 - Backend (3001)" cmd /k node src/main.js
start "M5 - Frontend BFF (3005)" cmd /k node --env-file=front/.env front/servidor.js

echo.
echo Servicios lanzados:
echo   Frontend / BFF : http://localhost:3005
echo   Backend API M5 : http://localhost:3001/health
echo   Keycloak       : http://localhost:8081
echo   Mysql          : localhost:3306
echo.
pause
