@echo off
cd /d "%~dp0"
docker compose -f compose.m3.yaml up -d > reiniciar-m3.log 2>&1
echo FIN codigo=%errorlevel% >> reiniciar-m3.log
