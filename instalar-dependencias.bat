@echo off
cd /d "%~dp0"
echo Instalando dependencias de M5 (npm install)...
call npm.cmd install > instalar.log 2>&1
echo FIN npm install codigo=%errorlevel% >> instalar.log
type instalar.log
