@echo off
cd /d "%~dp0"
node iniciar-servidor.js
if exist "..\2026-14-TPI\dist\index.js" (
  start "M4 - Ubicacion y Disponibilidad (3000)" cmd /k "cd /d ..\2026-14-TPI && node --env-file-if-exists=.env dist\index.js"
) else (
  echo [AVISO] M4 real no esta compilado en ..\2026-14-TPI. Ejecuta "npm install" y "npm run build" alli.
)
