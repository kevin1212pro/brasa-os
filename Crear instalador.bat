@echo off
cd /d "%~dp0"
where npm >nul 2>nul
if errorlevel 1 call :nodo
where npm >nul 2>nul
if errorlevel 1 goto :sinnodo
if not exist node_modules (
  echo Preparando por primera vez, puede tardar unos minutos...
  call npm install
  if errorlevel 1 goto :fallo
)
call npm run build
if exist dist\*.exe (
  echo.
  echo LISTO. El instalador esta en la carpeta dist: ese unico archivo .exe es lo que le das a los usuarios.
  start "" "%~dp0dist"
) else goto :fallo
pause
exit /b 0

:nodo
echo Falta Node.js (se necesita una sola vez para crear el instalador). Instalando...
winget install -e --id OpenJS.NodeJS.LTS --accept-package-agreements --accept-source-agreements
set "PATH=%PATH%;%ProgramFiles%\nodejs"
goto :eof

:sinnodo
echo.
echo No se pudo instalar Node.js solo. Instalalo desde la pagina que se abre (boton LTS),
echo y despues vuelve a abrir este archivo.
start https://nodejs.org
pause
exit /b 1

:fallo
echo.
echo No se genero el instalador. Mira el error de arriba.
echo Mientras tanto puedes usar dist\win-unpacked\"Brasa OS.exe"
pause
exit /b 1
