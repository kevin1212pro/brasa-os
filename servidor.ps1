# Ayudante local de Brasa OS: recibe pedidos de la app (solo desde este PC) y abre juegos/programas.
# No pide permisos al navegador ni permisos de administrador. Se cierra solo cuando Brasa OS se cierra.
param($puerto, $token)
$dir = Split-Path -Parent $MyInvocation.MyCommand.Path
$log = Join-Path $dir "abrir.log"
function Log($m) { try { Add-Content $log ("{0}  [servidor] {1}" -f (Get-Date -Format s), $m) } catch {} }

$srv = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, [int]$puerto)
try { $srv.Start() } catch { Log ("no pudo iniciar: " + $_.Exception.Message); exit }
Log "escuchando en 127.0.0.1:$puerto"

$gif = [Convert]::FromBase64String('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7')
$sinBrasa = -5
$ultimo = Get-Date

while ($true) {
  if (-not $srv.Pending()) {
    Start-Sleep -Milliseconds 100
    if (((Get-Date) - $ultimo).TotalSeconds -ge 3) {
      $ultimo = Get-Date
      $vive = Get-CimInstance Win32_Process -Filter "Name='msedge.exe' or Name='brave.exe' or Name='chrome.exe'" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -like '*BrasaOS*' }
      if ($vive) { $sinBrasa = 0 } else { $sinBrasa++ }
      if ($sinBrasa -ge 5) { Log "Brasa OS cerrada, servidor termina"; break }
    }
    continue
  }
  $cl = $srv.AcceptTcpClient()
  try {
    $cl.ReceiveTimeout = 2000
    $st = $cl.GetStream()
    $buf = New-Object byte[] 4096
    $n = $st.Read($buf, 0, $buf.Length)
    if ($n -gt 0) {
      $req = [Text.Encoding]::ASCII.GetString($buf, 0, $n)
      $linea = ($req -split "`r?`n")[0]
      $ruta = [regex]::Match($linea, '^GET\s+(\S+)').Groups[1].Value
      $q = @{}
      if ($ruta -match '\?(.*)$') {
        $Matches[1].Split('&') | ForEach-Object { $kv = $_.Split('=', 2); if ($kv.Count -eq 2) { $q[$kv[0]] = [uri]::UnescapeDataString($kv[1]) } }
      }
      $ok = ($q['t'] -eq $token)
      $codigo = '403 Forbidden'
      if ($ok -and $ruta -like '/ping*') { $codigo = '200 OK' }
      elseif ($ok -and $ruta -like '/abrir*' -and $q['v'] -match '^[A-Za-z0-9._~%/\-]+$') {
        Log ("pedido: " + $q['v'])
        Start-Process powershell.exe -WindowStyle Hidden -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-File',('"' + (Join-Path $dir 'abrir.ps1') + '"'),("brasa://" + $q['v']))
        $codigo = '200 OK'
      } else { Log "pedido rechazado: $ruta" }
      $cab = "HTTP/1.1 $codigo`r`nContent-Type: image/gif`r`nContent-Length: $($gif.Length)`r`nCache-Control: no-store`r`nConnection: close`r`n`r`n"
      $hb = [Text.Encoding]::ASCII.GetBytes($cab)
      $st.Write($hb, 0, $hb.Length)
      if ($codigo -eq '200 OK') { $st.Write($gif, 0, $gif.Length) }
      $st.Flush()
    }
  } catch { Log ("error: " + $_.Exception.Message) }
  try { $cl.Close() } catch {}
}
$srv.Stop()
