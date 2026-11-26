# Diagnostico de Brasa OS. Ejecutalo con Brasa OS abierta (usa Diagnostico.bat).
$dir = Split-Path -Parent $MyInvocation.MyCommand.Path
function Ok($t)  { Write-Host "[OK]    $t" -ForegroundColor Green }
function Mal($t) { Write-Host "[FALLA] $t" -ForegroundColor Red }
Write-Host "Carpeta: $dir"
foreach ($f in 'index.html','detectados.js','lista.json','servidor.ps1','abrir.ps1','escanear.ps1') {
  if (Test-Path (Join-Path $dir $f)) { Ok "existe $f" } else { Mal "falta $f" }
}
$puerto = $null; $token = $null
$det = Join-Path $dir 'detectados.js'
if (Test-Path $det) {
  $t = Get-Content $det -Raw
  if ($t -match 'BRASA_PORT = (\d+)') { $puerto = $Matches[1] }
  if ($t -match 'BRASA_TOKEN = "([0-9a-f]+)"') { $token = $Matches[1] }
}
if ($puerto) { Ok "detectados.js tiene el puerto $puerto" } else { Mal "detectados.js no tiene puerto: el ayudante no arranco al escanear. Abre con Brasa OS.bat" }
$sv = Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -like '*servidor.ps1*' }
if ($sv) { Ok "servidor.ps1 esta en ejecucion" } else { Mal "servidor.ps1 NO esta en ejecucion (se cierra solo si Brasa OS no esta abierta)" }
if ($puerto -and $token) {
  try { $r = Invoke-WebRequest -UseBasicParsing "http://127.0.0.1:$puerto/ping?t=$token" -TimeoutSec 4; Ok "el ayudante responde (HTTP $($r.StatusCode))" }
  catch { Mal ("el ayudante no responde: " + $_.Exception.Message) }
}
$l = Join-Path $dir 'abrir.log'
if (Test-Path $l) { Write-Host ""; Write-Host "--- ultimas lineas de abrir.log ---"; Get-Content $l -Tail 15 } else { Write-Host ""; Write-Host "abrir.log todavia no existe" }
Write-Host ""
