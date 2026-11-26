# Abre juegos y programas desde Brasa OS.
# Espera a que aparezca la ventana del juego y entonces minimiza Brasa OS y le baja la prioridad.
# Si algo falla, queda escrito en abrir.log (en esta misma carpeta).
param($u)
$dir = Split-Path -Parent $MyInvocation.MyCommand.Path
$log = Join-Path $dir "abrir.log"
function Log($m) { try { Add-Content $log ("{0}  {1}" -f (Get-Date -Format s), $m) } catch {} }
if ((Test-Path $log) -and ((Get-Item $log).Length -gt 100000)) { Remove-Item $log -Force -ErrorAction SilentlyContinue }

Log "recibido: $u"
try {
  $id = ($u -replace '^brasa://','').Trim('/')
  $url = $null; $ruta = $null; $argumentos = $null
  if ($id -like 'u/*') {
    $url = [uri]::UnescapeDataString($id.Substring(2))
    if ($url -notmatch '^(steam|com\.epicgames\.launcher|ms-settings):') { Log "URL no permitida: $url"; exit }
  } else {
    $lista = @(Get-Content (Join-Path $dir "lista.json") -Raw | ConvertFrom-Json)
    $item = $lista | Where-Object { $_.id -eq $id } | Select-Object -First 1
    if (-not $item) { Log "id no encontrado: $id (vuelve a abrir con Brasa OS.bat para escanear)"; exit }
    $url = $item.url; $ruta = $item.path; $argumentos = $item.args
  }

  Add-Type -Namespace W -Name U -MemberDefinition '[DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c); [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);'
  $ign = 'powershell|pwsh|conhost|cmd|WindowsTerminal|explorer|dwm|SearchHost|SearchApp|StartMenuExperienceHost|ShellExperienceHost|TextInputHost|LockApp'
  function Ventanas { Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 -and $_.ProcessName -notmatch $ign } | ForEach-Object { "$($_.Id):$($_.MainWindowHandle)" } }
  function Brasa { Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -like '*Brasa OS*' } }
  function Prioridad($p) {
    Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -like '*BrasaOS*' -and $_.Name -match 'msedge|brave|chrome' } | ForEach-Object {
      try { (Get-Process -Id $_.ProcessId -ErrorAction Stop).PriorityClass = $p } catch {}
    }
  }

  $antes = @(Ventanas)
  if ($url) { Log "abriendo URL: $url"; Start-Process $url }
  elseif ($ruta -and (Test-Path $ruta)) {
    Log "abriendo: $ruta $argumentos"
    if ($argumentos) { Start-Process $ruta -ArgumentList $argumentos } else { Start-Process $ruta }
  } else { Log "no existe: $ruta"; exit }

  # Esperar a que aparezca la ventana del juego o programa (hasta 2 minutos)
  $nuevas = @()
  for ($i = 0; $i -lt 240; $i++) {
    Start-Sleep -Milliseconds 500
    $nuevas = @(Ventanas | Where-Object { $antes -notcontains $_ })
    if ($nuevas.Count -gt 0) { break }
  }
  if ($nuevas.Count -eq 0) { Log "no aparecio ninguna ventana nueva"; exit }
  Start-Sleep -Seconds 1

  $b = @(Brasa)
  if ($b.Count -eq 0) { exit }
  $b | ForEach-Object { [void][W.U]::ShowWindow($_.MainWindowHandle, 6) }
  Prioridad 'BelowNormal'
  Log "ventana detectada, Brasa OS minimizada"

  Start-Sleep -Seconds 3
  for ($i = 0; $i -lt 10800; $i++) {
    Start-Sleep -Seconds 2
    $b = @(Brasa)
    if ($b.Count -eq 0) { break }
    if (-not [W.U]::IsIconic($b[0].MainWindowHandle)) { Prioridad 'Normal'; break }
  }
} catch { Log ("ERROR: " + $_.Exception.Message) }
