@echo off
cd /d "%~dp0"
start "" /b node levantar-mocks.js
node iniciar-servidor.js
