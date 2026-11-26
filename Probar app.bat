@echo off
cd /d "%~dp0"
where npm >nul 2>nul
if errorlevel 1 (
  echo Falta Node.js. Instalando...
  winget install -e --id OpenJS.NodeJS.LTS --accept-package-agreements --accept-source-agreements
  set "PATH=%PATH%;%ProgramFiles%\nodejs"
)
where npm >nul 2>nul
if errorlevel 1 (
  echo No se pudo instalar Node.js solo. Instalalo desde nodejs.org ^(boton LTS^) y vuelve a abrir este archivo.
  start https://nodejs.org
  pause
  exit /b 1
)
if not exist node_modules call npm install
call npm start
