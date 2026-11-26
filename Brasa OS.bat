@echo off
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0escanear.ps1"
set "PAGINA=file:///%~dp0index.html"
set "OPCIONES=--start-fullscreen --user-data-dir=%LOCALAPPDATA%\BrasaOS"
for %%B in (
  "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"
  "%ProgramFiles%\Microsoft\Edge\Application\msedge.exe"
  "%ProgramFiles%\BraveSoftware\Brave-Browser\Application\brave.exe"
  "%LocalAppData%\BraveSoftware\Brave-Browser\Application\brave.exe"
  "%ProgramFiles%\Google\Chrome\Application\chrome.exe"
  "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"
) do (
  if exist %%B (
    start "" %%B --app="%PAGINA%" %OPCIONES%
    exit /b
  )
)
echo No encontre Edge, Brave ni Chrome.
pause
