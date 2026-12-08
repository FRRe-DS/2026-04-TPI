@echo off
REM Arranca todo el entorno con M3 real (M3-02). Equivale a: arrancar-todo.bat m3
REM La salida queda tambien en arranque-m3.log.
cd /d "%~dp0"
echo Arrancando en modo M3 real... la salida se guarda en arranque-m3.log
call "%~dp0arrancar-todo.bat" m3 > arranque-m3.log 2>&1
type arranque-m3.log
pause
