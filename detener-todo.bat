@echo off
REM Detiene todo el entorno local: procesos Node de M5, mocks, M4-14 y puente M4->M3,
REM y los contenedores de Docker (M3, Keycloak, MySQL, Redis y RabbitMQ). No borra datos.
setlocal
cd /d "%~dp0"
echo Deteniendo el entorno de M5... (detalle en detener-todo.log)
(
echo === Procesos Node en los puertos del entorno ===
powershell -NoProfile -ExecutionPolicy Bypass -Command "$puertos = 3000,3001,3004,3005,3006,3007,3013,3999,8082,8088,8089; Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { $puertos -contains $_.LocalPort } | ForEach-Object { $p = Get-Process -Id $_.OwningProcess -ErrorAction SilentlyContinue; if ($p -and $p.ProcessName -eq 'node') { Write-Output ('Puerto ' + $_.LocalPort + ': se detiene node PID ' + $p.Id); Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue } }"
echo === M3 real ===
docker compose -f compose.m3.yaml stop
echo === Keycloak ===
docker stop keycloak
echo === MySQL, Redis y RabbitMQ de M5 ===
docker compose -f bd/docker-compose.yml stop
echo === Contenedores que siguen corriendo ===
docker ps --format "table {{.Names}}\t{{.Status}}"
) > detener-todo.log 2>&1
type detener-todo.log
echo.
echo Listo. Las ventanas de consola que quedaron abiertas se pueden cerrar.
endlocal
