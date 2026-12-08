@echo off
cd /d "%~dp0"
node integracion-m3.js --keycloak > keycloak-m3.log 2>&1
echo FIN codigo=%errorlevel% >> keycloak-m3.log
